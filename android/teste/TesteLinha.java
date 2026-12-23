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
    Opus.aquecer();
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

  /** Comprime e abre um tom de 440 Hz: tem que voltar com o mesmo tom e o mesmo volume. */
  static void opus() throws Exception {
    Opus.Compressor c = new Opus.Compressor();
    Opus.Leitor l = new Opus.Leitor();
    int bytes = 0;
    int subidas = 0;
    double soma = 0;
    long t = System.nanoTime();
    for (int p = 0; p < 75; p++) {
      short[] d = new short[Opus.PEDACO];
      for (int i = 0; i < d.length; i++) d[i] = (short) (16_000 * Math.sin(2 * Math.PI * 440 * (p * d.length + i) / Opus.TAXA));
      byte[] b = c.comprimir(d);
      bytes += b.length;
      short[] v = l.abrir(b);
      confere(v.length == Opus.PEDACO && b.length < 1_275, "tamanho do pedaço");
      if (p < 25) continue;
      for (int i = 1; i < v.length; i++) {
        if (v[i - 1] < 0 && v[i] >= 0) subidas++;
        soma += (double) v[i] * v[i];
      }
    }
    double volume = Math.sqrt(soma / (50 * (Opus.PEDACO - 1))) * Math.sqrt(2);
    diz("OPUS " + bytes * 8 / 3 + " bits/s, " + subidas / 2 + " Hz, volume " + Math.round(volume) + ", " + (System.nanoTime() - t) / 75_000 + " us por pedaço");
    confere(Math.abs(subidas / 2 - 440) < 6 && volume > 12_000 && volume < 20_000 && bytes * 8 / 3 < 40_000, "som diferente depois de comprimir");
  }
}
