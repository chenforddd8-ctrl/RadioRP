package br.com.radiorp;

import java.util.Arrays;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.locks.LockSupport;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Roda no computador as partes do app que não dependem do Android: conta, conexão e formato da voz.
 * Quem fala com ele do outro lado é o código do app de PC. Veja testar.mjs.
 */
public final class TesteLinha {
  static final ExecutorService principal = Executors.newSingleThreadExecutor();
  static Linha linha;
  static long canal;
  static int recebidos;
  static int quedas;

  static void diz(String s) {
    System.out.println(s);
    System.out.flush();
  }
  static void confere(boolean ok, String o) {
    if (!ok) {
      diz("FALHA " + o);
      System.exit(1);
    }
  }
  static JSONObject d(String k, Object v) {
    return new JSONObject().put(k, v);
  }

  public static void main(String[] a) throws Exception {
    opus();
    confere(Http.normalizar(" radio.exemplo.com/ ").equals("https://radio.exemplo.com"), "endereço sem https");
    try {
      Http.normalizar("http://radio.exemplo.com");
      confere(false, "aceitou endereço sem criptografia");
    } catch (Http.Erro e) {
      // Era o esperado.
    }
    String base = Http.normalizar(a[0]);
    if (a.length > 1) {
      // Só confere a conexão segura com o servidor de verdade: uma conta inválida tem que ser recusada.
      new Linha(base, "conta-invalida", principal, new Ouvinte()).abrir();
      Thread.sleep(15_000);
      confere(false, "o servidor não respondeu");
    }
    try {
      Http.pedir(base, null, "POST", "/api/entrar", d("usuario", "pm1").put("senha", "errada-12345"));
      confere(false, "aceitou senha errada");
    } catch (Http.Erro e) {
      confere(e.status == 401 && !e.getMessage().isEmpty(), "erro de senha: " + e.getMessage());
    }
    JSONObject r = Http.pedir(base, null, "POST", "/api/entrar", d("usuario", "pm1").put("senha", "teste1234").put("manter", true));
    linha = new Linha(base, r.getString("token"), principal, new Ouvinte());
    principal.execute(linha::abrir);
    new Thread(() -> {
      for (;;) {
        try {
          Thread.sleep(3_000);
        } catch (InterruptedException e) {
          return;
        }
        principal.execute(() -> linha.pedir("radio:ping", new JSONObject(), 4_000, x -> {}));
      }
    }).start();
    // Os comandos vêm do testar.mjs.
    try (java.util.Scanner s = new java.util.Scanner(System.in)) {
      while (s.hasNextLine()) {
        String c = s.nextLine().trim();
        if (c.equals("falar")) principal.execute(TesteLinha::falar);
        if (c.equals("cair")) principal.execute(linha::reiniciar);
        if (c.equals("sair")) break;
      }
    }
    principal.submit(linha::encerrar).get();
    principal.shutdown();
    confere(principal.awaitTermination(3, TimeUnit.SECONDS), "encerrar");
    diz("FIM");
    System.exit(0);
  }

  static void falar() {
    linha.pedir("vez:pedir", d("canalId", canal), 3_000, r -> {
      diz("VEZ " + (r == null ? "SEM RESPOSTA" : r.optBoolean("ok") ? "OK" : r.optString("codigo")));
      if (r == null || !r.optBoolean("ok")) return;
      new Thread(() -> {
        for (int i = 0; i < 50; i++) {
          byte[] som = new byte[120];
          Arrays.fill(som, (byte) i);
          boolean inicio = i == 0;
          principal.execute(() -> linha.mandarVoz(canal, inicio, som));
          LockSupport.parkNanos(40_000_000);
        }
        principal.execute(() -> linha.mandar("vez:soltar", d("canalId", canal)));
      }).start();
    });
  }

  static final class Ouvinte implements Linha.Ouvinte {
    @Override
    public void conectou() {
      diz("CONECTOU");
      linha.pedir("radio:entrar", new JSONObject().put("principal", JSONObject.NULL).put("secundarios", new JSONArray()), 5_000, r -> confere(r != null && r.optBoolean("ok"), "entrar sem canal"));
    }
    @Override
    public void caiu() {
      diz("CAIU " + ++quedas);
    }
    @Override
    public void recusada(String codigo, String erro) {
      diz("RECUSADA " + codigo);
      System.exit(0);
    }
    @Override
    public void evento(String nome, Object dados) {
      if (!nome.equals("canais")) return;
      JSONArray l = (JSONArray) dados;
      for (int i = 0; i < l.length(); i++) {
        JSONObject c = l.getJSONObject(i);
        if (!c.getString("nome").equals("Geral")) continue;
        boolean novo = canal != c.getLong("id") || c.getJSONArray("membros").length() == 0;
        canal = c.getLong("id");
        if (novo)
          linha.pedir("radio:entrar", new JSONObject().put("principal", canal).put("secundarios", new JSONArray()), 5_000, r -> {
            confere(r != null && r.optBoolean("ok"), "entrar no canal");
            diz("DENTRO " + canal);
          });
      }
    }
    @Override
    public void voz(long c, long pessoa, boolean inicio, byte[] som) {
      confere(c == canal && inicio == (recebidos == 0) && som.length == 90 && som[0] == (byte) recebidos, "voz recebida fora de ordem ou diferente");
      if (++recebidos == 50) {
        recebidos = 0;
        diz("OUVIU 50 DE " + pessoa);
      }
    }
  }

  /** Confere a junção de pedaços lendo de volta como manda a norma. */
  static void opus() {
    int[][] tamanhos = {{60, 60}, {60, 61}, {251, 10}, {252, 10}, {300, 299}, {1, 700}, {700, 1}};
    for (int[] t : tamanhos) {
      byte[] a = new byte[t[0] + 1];
      byte[] b = new byte[t[1] + 1];
      Arrays.fill(a, (byte) 7);
      Arrays.fill(b, (byte) 9);
      a[0] = b[0] = (byte) 0x78;
      byte[] r = Opus.juntar(a, b);
      int codigo = r[0] & 3;
      int p = 1;
      int n;
      if (codigo == 1) n = (r.length - 1) / 2;
      else {
        n = r[p++] & 255;
        if (n >= 252) n += 4 * (r[p++] & 255);
      }
      confere((r[0] & 0xfc) == 0x78 && n == t[0] && r.length - p - n == t[1] && r[p] == 7 && r[p + n - 1] == 7 && r[p + n] == 9 && r[r.length - 1] == 9, "junção " + t[0] + "+" + t[1]);
    }
    confere(Opus.juntar(new byte[] {8, 1}, new byte[] {16, 1}) == null, "junção de tipos diferentes");
  }
}
