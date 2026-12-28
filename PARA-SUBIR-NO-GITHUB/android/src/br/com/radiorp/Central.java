package br.com.radiorp;

import android.Manifest;
import android.annotation.SuppressLint;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * O estado do rádio e tudo o que muda nele, no mesmo desenho de apps/desktop/src/renderer/central.ts.
 * Vive enquanto o processo viver, com a tela aberta ou não. Só a linha principal mexe aqui.
 */
final class Central implements Linha.Ouvinte {
  enum Fase { ABRINDO, LOGIN, TROCAR_SENHA, SEM_CORP, DENTRO, PAUSADO }
  enum Tx { NADA, PEDINDO, TRANSMITINDO, OCUPADO }
  enum Estado { LIVRE, TRANSMITINDO, RECEBENDO, OCUPADO, SEM_CONEXAO, SEM_CANAL }

  static final int MAX_SECUNDARIOS = 3;
  private static final int FALA_MAX_MS = 60_000;

  @SuppressLint("StaticFieldLeak") // guarda só o contexto do aplicativo
  private static Central unica;
  static Central de(Context c) {
    if (unica == null) unica = new Central(c.getApplicationContext());
    return unica;
  }

  final Context ctx;
  final SharedPreferences config;
  final Saida saida = new Saida();
  private final Handler mao = new Handler(Looper.getMainLooper());
  private final ExecutorService rede = Executors.newCachedThreadPool();
  private final Set<Runnable> ouvintes = new LinkedHashSet<>();
  private Consumer<String> mostrarAviso;

  Fase fase = Fase.ABRINDO;
  boolean semServidor;
  JSONObject eu;
  List<JSONObject> canais = new ArrayList<>();
  long principal;
  List<Long> secundarios = new ArrayList<>();
  boolean ligado;
  boolean entrando;
  Tx tx = Tx.NADA;
  long txDesde;
  boolean avisoTempo;
  String status = "disponivel";
  int latencia = -1;
  String versaoNova;
  int painel; // aumenta quando algo mudou nos painéis

  private String token;
  private Linha linha;
  private final Set<Long> dentro = new HashSet<>();
  private final Map<Long, Long> ultimaVez = new HashMap<>();

  private Central(Context c) {
    ctx = c;
    config = c.getSharedPreferences("radio", Context.MODE_PRIVATE);
    saida.definirVolume(config.getInt("volume", 100));
    saida.definirVolumeSons(config.getInt("volumeSons", 60));
    aplicarEfeito();
    token = config.getString("token", null);
    if (token == null) fase = Fase.LOGIN;
    else retomar();
  }

  // ------------------------------------------------------------ Quem acompanha
  void acompanhar(Runnable r) {
    ouvintes.add(r);
  }
  void largar(Runnable r) {
    ouvintes.remove(r);
  }
  void mostrarAvisosEm(Consumer<String> f) {
    mostrarAviso = f;
  }
  private final Runnable avisarTodos = () -> {
    for (Runnable r : new ArrayList<>(ouvintes)) r.run();
  };
  private void mudou() {
    mao.removeCallbacks(avisarTodos);
    mao.post(avisarTodos);
  }
  private void avisar(String texto) {
    if (texto == null || texto.isEmpty()) return;
    android.util.Log.i("RadioRP", "aviso: " + texto);
    if (mostrarAviso != null) mostrarAviso.accept(texto);
    else android.widget.Toast.makeText(ctx, texto, android.widget.Toast.LENGTH_LONG).show();
  }

  static JSONObject obj(Object... p) {
    JSONObject o = new JSONObject();
    try {
      for (int i = 0; i < p.length; i += 2) o.put((String) p[i], p[i + 1]);
    } catch (JSONException e) {
      throw new IllegalArgumentException(e);
    }
    return o;
  }
  static String texto(JSONObject o, String k) {
    return o == null || o.isNull(k) ? "" : o.optString(k);
  }

  // ------------------------------------------------------------ Conta
  String servidor() {
    return config.getString("servidor", ctx.getString(R.string.servidor_padrao));
  }
  /** Faz o pedido fora da linha principal e responde nela. */
  void api(String metodo, String caminho, JSONObject corpo, Consumer<JSONObject> ok, Consumer<Http.Erro> erro) {
    String t = token;
    String s = servidor();
    rede.execute(() -> {
      try {
        JSONObject r = Http.pedir(Http.normalizar(s), t, metodo, caminho, corpo);
        mao.post(() -> ok.accept(r));
      } catch (Http.Erro e) {
        mao.post(() -> {
          if (e.status == 401 && t != null && t.equals(token) && (e.codigo.equals("SESSAO") || e.codigo.equals("SUSPENSO") || e.codigo.equals("CORP_INATIVA")))
            encerrar(e.getMessage());
          else erro.accept(e);
        });
      }
    });
  }

  private void retomar() {
    String t = token;
    api("GET", "/api/eu", null, this::definirEu, e -> {
      if (fase != Fase.ABRINDO || t == null || !t.equals(token)) return;
      if (e.codigo.equals("REDE")) {
        semServidor = true;
        mudou();
        mao.postDelayed(() -> {
          if (fase == Fase.ABRINDO) retomar();
        }, 4_000);
        return;
      }
      irParaLogin();
      avisar(e.getMessage());
    });
  }
  void irParaLogin() {
    token = null;
    fase = Fase.LOGIN;
    semServidor = false;
    mudou();
  }

  /** Serve para entrar e para o cadastro com convite. */
  void abrirSessao(String caminho, JSONObject dados, Consumer<String> falhou) {
    token = null;
    api("POST", caminho, dados, r -> {
      token = r.optString("token");
      eu = r.optJSONObject("eu");
      SharedPreferences.Editor e = config.edit().putString("ultimoUsuario", texto(eu, "usuario"));
      if (dados.optBoolean("manter")) e.putString("token", token);
      else e.remove("token");
      e.apply();
      definirEu(eu);
    }, e -> falhou.accept(e.getMessage()));
  }
  void trocarSenha(String atual, String nova, Runnable ok, Consumer<String> falhou) {
    api("POST", "/api/senha", obj("atual", atual, "nova", nova), r -> {
      definirEu(r);
      avisar("Senha alterada.");
      ok.run();
    }, e -> falhou.accept(e.getMessage()));
  }
  void usarConvite(String codigo, String ident, Consumer<String> falhou) {
    api("POST", "/api/convite/usar", obj("codigo", codigo, "ident", ident), this::definirEu, e -> falhou.accept(e.getMessage()));
  }

  private void definirEu(JSONObject novo) {
    eu = novo;
    semServidor = false;
    if (novo.optBoolean("trocarSenha")) {
      desligar();
      fase = Fase.TROCAR_SENHA;
    } else if (novo.isNull("corpId") && !"geral".equals(novo.optString("papel"))) {
      desligar();
      fase = Fase.SEM_CORP;
    } else if (fase != Fase.DENTRO && fase != Fase.PAUSADO) {
      fase = Fase.DENTRO;
      ligar();
    }
    mudou();
  }
  void sair() {
    desligar();
    api("POST", "/api/sair", new JSONObject(), r -> {}, e -> {});
    encerrar("");
  }
  private void encerrar(String motivo) {
    token = null;
    config.edit().remove("token").apply();
    fecharConta(motivo);
  }
  private void fecharConta(String motivo) {
    desligar();
    fase = Fase.LOGIN;
    eu = null;
    canais = new ArrayList<>();
    principal = 0;
    secundarios = new ArrayList<>();
    avisar(motivo);
    mudou();
  }
  /** "Sair do rádio", na notificação: desconecta e para de gastar bateria, sem sair da conta. */
  void pausar() {
    if (fase != Fase.DENTRO) return;
    desligar();
    fase = Fase.PAUSADO;
    mudou();
  }
  void voltar() {
    if (fase != Fase.PAUSADO) return;
    fase = Fase.DENTRO;
    ligar();
    mudou();
  }

  // ------------------------------------------------------------ Conexão
  private void ligar() {
    desligar();
    try {
      linha = new Linha(Http.normalizar(servidor()), token, mao::post, this);
    } catch (Http.Erro e) {
      avisar(e.getMessage());
      return;
    }
    linha.abrir();
    Thread aquece = new Thread(Opus::aquecer, "radio-aquece");
    aquece.setPriority(Thread.MIN_PRIORITY);
    aquece.start();
    mao.postDelayed(medir, 3_000);
    Servico.ligar(ctx);
  }
  private void desligar() {
    mao.removeCallbacks(medir);
    mao.removeCallbacks(repetir);
    cortar();
    Linha l = linha;
    linha = null;
    if (l != null) l.encerrar();
    dentro.clear();
    ultimaVez.clear();
    saida.manterCanais(new ArrayList<>());
    ligado = false;
    entrando = false;
    latencia = -1;
    mudou();
  }
  /** Sinal de vida e tempo de resposta. O servidor dá a conexão como perdida depois de 10 s sem nada. */
  private final Runnable medir = new Runnable() {
    @Override
    public void run() {
      Linha l = linha;
      if (l == null) return;
      mao.postDelayed(this, 3_000);
      if (!ligado) return;
      long t = SystemClock.elapsedRealtime();
      l.pedir("radio:ping", new JSONObject(), 4_000, r -> {
        if (linha != l || !ligado) return;
        if (r == null) {
          l.reiniciar();
          return;
        }
        latencia = (int) (SystemClock.elapsedRealtime() - t);
        mudou();
      });
    }
  };

  @Override
  public void conectou() {
    ligado = true;
    // Primeira conexão usa os últimos canais guardados; reconexão volta aos mesmos.
    if (principal != 0 || !secundarios.isEmpty()) entrarCanais(principal, secundarios, true);
    else entrarCanais(config.getLong("principal", 0), lista(config.getString("secundarios", "")), true);
    mudou();
  }
  @Override
  public void caiu() {
    dentro.clear();
    cortar();
    ligado = false;
    latencia = -1;
    mudou();
  }
  @Override
  public void recusada(String codigo, String erro) {
    if (codigo.equals("TROCAR_SENHA")) {
      desligar();
      fase = Fase.TROCAR_SENHA;
      mudou();
    } else encerrar(erro);
  }
  @Override
  public void voz(long canal, long pessoa, boolean inicio, byte[] som) {
    // Segunda conferência: só toca se for mesmo de quem está com a vez, em um canal que estou escutando.
    if (escutados().contains(canal) && ultimaVez.getOrDefault(canal, -1L) == pessoa && pessoa != euId()) saida.receber(canal, pessoa, som);
  }
  @Override
  public void evento(String nome, Object dados) {
    JSONObject d = dados instanceof JSONObject ? (JSONObject) dados : new JSONObject();
    switch (nome) {
      case "eu":
        definirEu(d);
        break;
      case "canais": {
        List<JSONObject> novos = new ArrayList<>();
        JSONArray a = (JSONArray) dados;
        for (int i = 0; i < a.length(); i++) novos.add(a.optJSONObject(i));
        canais = novos;
        for (JSONObject c : canais)
          for (JSONObject m : objetos(c, "membros")) if (m.optLong("id") == euId()) status = m.optString("status", status);
        conferirVez();
        break;
      }
      case "vez": {
        JSONObject c = canal(d.optLong("canalId"));
        if (c == null) break;
        try {
          c.put("vez", d.isNull("vez") ? JSONObject.NULL : d.opt("vez"));
        } catch (JSONException e) {
          break;
        }
        conferirVez();
        break;
      }
      case "vez:perdida":
        if (d.optLong("canalId") != principal || tx != Tx.TRANSMITINDO) break;
        cortar();
        saida.tocar(Saida.Som.OCUPADO, 0);
        avisar(motivoFim(d.optString("motivo")));
        break;
      case "vez:aviso":
        if (tx != Tx.TRANSMITINDO) break;
        avisoTempo = true;
        saida.tocar(Saida.Som.AVISO, 0);
        break;
      case "painel:mudou":
        painel++;
        break;
      case "emergencia":
        saida.tocar(Saida.Som.EMERGENCIA, 0);
        break;
      case "radio:acesso": {
        avisar(texto(d, "motivo"));
        long p = d.isNull("principal") ? 0 : d.optLong("principal");
        if (p != principal) cortar();
        entrarCanais(p, numeros(d.optJSONArray("secundarios")), true);
        break;
      }
      case "sessao:fim":
        // Conta aberta em outro aparelho: a sessão guardada continua valendo.
        if (texto(d, "codigo").equals("SUBSTITUIDA")) {
          desligar();
          fase = Fase.PAUSADO;
          avisar(texto(d, "motivo"));
        } else encerrar(texto(d, "motivo"));
        break;
      default:
    }
    mudou();
  }
  private static String motivoFim(String m) {
    switch (m) {
      case "tempo": return "Limite de 60 segundos atingido. Solte e aperte de novo para continuar.";
      case "emergencia": return "Uma emergência assumiu o canal.";
      case "conexao": return "Sua transmissão foi encerrada por falha na conexão.";
      case "permissao": return "Você perdeu a permissão de falar neste canal.";
      default: return "";
    }
  }

  // ------------------------------------------------------------ Canais
  long euId() {
    return eu == null ? 0 : eu.optLong("id");
  }
  JSONObject canal(long id) {
    for (JSONObject c : canais) if (c.optLong("id") == id) return c;
    return null;
  }
  List<Long> escutados() {
    List<Long> l = new ArrayList<>(secundarios);
    if (principal != 0) l.add(0, principal);
    return l;
  }
  static List<JSONObject> objetos(JSONObject o, String k) {
    List<JSONObject> l = new ArrayList<>();
    JSONArray a = o == null ? null : o.optJSONArray(k);
    for (int i = 0; a != null && i < a.length(); i++) l.add(a.optJSONObject(i));
    return l;
  }
  private static List<Long> numeros(JSONArray a) {
    List<Long> l = new ArrayList<>();
    for (int i = 0; a != null && i < a.length(); i++) l.add(a.optLong(i));
    return l;
  }
  private static List<Long> lista(String s) {
    List<Long> l = new ArrayList<>();
    for (String x : s.split(",")) if (!x.isEmpty()) l.add(Long.parseLong(x));
    return l;
  }
  private static String juntar(List<Long> l) {
    StringBuilder b = new StringBuilder();
    for (long x : l) b.append(b.length() == 0 ? "" : ",").append(x);
    return b.toString();
  }

  /** Compara quem está com a vez agora e antes: corta a voz de quem perdeu, e toca os bipes. */
  private void conferirVez() {
    for (long id : escutados()) {
      JSONObject c = canal(id);
      JSONObject vez = c == null ? null : c.optJSONObject("vez");
      long agora = vez == null ? -1 : vez.optLong("id");
      Long guardada = ultimaVez.put(id, agora);
      long antes = guardada == null ? -1 : guardada;
      if (agora == antes) continue;
      saida.liberar(id, agora);
      if (agora != -1 && agora != euId()) saida.tocar(Saida.Som.RECEBENDO, 0);
      if (agora == -1 && antes != euId()) saida.tocar(Saida.Som.FIM, saida.restante(id));
    }
  }

  private int pedidoCanais;
  private final Runnable repetir = () -> entrarCanais(principal, secundarios, true);

  private void entrarCanais(long p, List<Long> sec, boolean automatico) {
    Linha l = linha;
    if (l == null || !ligado) return;
    mao.removeCallbacks(repetir);
    int pedido = ++pedidoCanais;
    if (p != principal) cortar();
    entrando = true;
    mudou();
    List<Long> s = new ArrayList<>(sec);
    l.pedir("radio:entrar", obj("principal", p == 0 ? JSONObject.NULL : p, "secundarios", new JSONArray(s)), 8_000, r -> {
      if (pedido != pedidoCanais || linha != l) return;
      entrando = false;
      mudou();
      if (r == null) {
        if (ligado) mao.postDelayed(repetir, 2_000);
        return;
      }
      if (!r.optBoolean("ok")) {
        if (!automatico) avisar(texto(r, "erro"));
        // O canal guardado não existe mais ou deixou de ser permitido: segue sem ele.
        else if (p != 0) entrarCanais(0, s, true);
        return;
      }
      principal = r.isNull("principal") ? 0 : r.optLong("principal");
      secundarios = numeros(r.optJSONArray("secundarios"));
      config.edit().putLong("principal", principal).putString("secundarios", juntar(secundarios)).apply();
      dentro.clear();
      for (JSONObject a : objetos(r, "acessos")) dentro.add(a.optLong("canalId"));
      ultimaVez.keySet().retainAll(escutados());
      saida.manterCanais(escutados());
      for (long id : escutados()) saida.definirVolumeCanal(id, volumeCanal(id));
      conferirVez();
      if ((!dentro.contains(principal)) && (tx == Tx.PEDINDO || tx == Tx.TRANSMITINDO)) cortar();
    });
  }
  void escolherPrincipal(long id) {
    List<Long> s = new ArrayList<>(secundarios);
    s.remove(id);
    entrarCanais(id, s, false);
  }
  void alternarSecundario(long id) {
    if (id == principal) return;
    List<Long> s = new ArrayList<>(secundarios);
    if (!s.remove(id)) {
      if (s.size() >= MAX_SECUNDARIOS) {
        avisar("Você pode escutar no máximo " + MAX_SECUNDARIOS + " canais além do seu. Desligue um deles antes.");
        return;
      }
      s.add(id);
    }
    entrarCanais(principal, s, false);
  }
  int volumeCanal(long id) {
    return config.getInt("volumeCanal" + id, 100);
  }

  // ------------------------------------------------------------ Falar
  private final Set<String> origens = new HashSet<>();
  private int tentativa;
  private Microfone microfone; // continua preenchido até o último pedaço sair
  private boolean depoisDeSoltar;

  void apertar(String origem) {
    boolean primeira = origens.isEmpty();
    origens.add(origem);
    if (primeira) pedirVez();
  }
  void soltar(String origem) {
    if (!origens.remove(origem) || !origens.isEmpty()) return;
    boolean falava = tx == Tx.TRANSMITINDO;
    cortar();
    if (falava) saida.tocar(Saida.Som.FIM, 0);
  }

  private final Runnable batimento = new Runnable() {
    @Override
    public void run() {
      if (linha == null || principal == 0) return;
      linha.mandar("vez:viva", obj("canalId", principal));
      mao.postDelayed(this, 1_000);
    }
  };
  private final Runnable limite = this::cortar;
  private final Runnable fimOcupado = () -> {
    if (tx == Tx.OCUPADO) tx = Tx.NADA;
    mudou();
  };

  /** Fecha o microfone na hora e devolve a vez. Pode ser chamado a qualquer momento. */
  private void cortar() {
    tentativa++;
    mao.removeCallbacks(batimento);
    mao.removeCallbacks(limite);
    if (tx != Tx.TRANSMITINDO && tx != Tx.PEDINDO) return;
    // Com o microfone aberto, a vez só é devolvida em fim(), depois que o finzinho já captado foi enviado.
    if (microfone != null) microfone.terminar();
    else if (linha != null) linha.mandar("vez:soltar", obj("canalId", principal));
    depoisDeSoltar = false;
    tx = Tx.NADA;
    avisoTempo = false;
    mudou();
  }
  private void recusar(String t) {
    saida.tocar(Saida.Som.OCUPADO, 0);
    avisar(t);
    tx = Tx.OCUPADO;
    mao.removeCallbacks(fimOcupado);
    mao.postDelayed(fimOcupado, 1_200);
    mudou();
  }
  boolean podeGravar() {
    return ctx.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
  }

  private void pedirVez() {
    Linha l = linha;
    long canalId = principal;
    if (fase != Fase.DENTRO) return;
    if (canalId == 0) {
      recusar("Entre em um canal antes de falar.");
      return;
    }
    if (l == null || !ligado) {
      recusar("");
      return;
    }
    JSONObject c = canal(canalId);
    if (c == null || !c.optBoolean("podeFalar")) {
      recusar("Você só pode ouvir neste canal.");
      return;
    }
    if (!podeGravar()) {
      recusar("Libere o microfone para poder falar. Abra o app do rádio.");
      return;
    }
    if (!dentro.contains(canalId)) {
      recusar("A voz ainda está conectando. Tente em alguns segundos.");
      return;
    }
    mao.removeCallbacks(fimOcupado);
    tx = Tx.PEDINDO;
    mudou();
    if (microfone != null) {
      depoisDeSoltar = true; // a fala anterior ainda está saindo; fim() chama de novo
      return;
    }
    int minha = ++tentativa;
    l.pedir("vez:pedir", obj("canalId", canalId), 3_000, r -> {
      if (minha != tentativa) return; // soltou antes da resposta; cortar() já devolveu a vez
      if (r == null) {
        l.mandar("vez:soltar", obj("canalId", canalId));
        recusar("O servidor demorou a responder. Tente de novo.");
      } else if (!r.optBoolean("ok")) recusar(texto(r, "codigo").equals("OCUPADO") ? "" : texto(r, "erro"));
      else transmitir(l, canalId);
    });
  }

  private void transmitir(Linha l, long canalId) {
    Microfone[] este = new Microfone[1];
    este[0] = new Microfone(mao::post, new Microfone.Destino() {
      @Override
      public void abriu() {
        if (microfone != este[0] || tx != Tx.PEDINDO) return;
        saida.tocar(Saida.Som.INICIO, 0);
        tx = Tx.TRANSMITINDO;
        txDesde = SystemClock.elapsedRealtime();
        avisoTempo = false;
        mudou();
      }
      @Override
      public void pedaco(boolean inicio, byte[] som) {
        l.mandarVoz(canalId, inicio, som);
      }
      @Override
      public void fim(boolean falhou) {
        microfone = null;
        l.mandar("vez:soltar", obj("canalId", canalId));
        if (depoisDeSoltar) {
          depoisDeSoltar = false;
          if (!origens.isEmpty()) pedirVez();
        } else if (falhou && (tx == Tx.PEDINDO || tx == Tx.TRANSMITINDO)) {
          tx = Tx.NADA;
          cortar();
          recusar("Não consegui usar o microfone. Outro app pode estar com ele.");
        }
      }
    });
    microfone = este[0];
    microfone.start();
    mao.postDelayed(batimento, 1_000);
    // Última trava, caso o aviso do servidor não chegue.
    mao.postDelayed(limite, FALA_MAX_MS + 500);
  }

  Estado estado() {
    if (!ligado || (principal != 0 && !dentro.contains(principal))) return Estado.SEM_CONEXAO;
    if (principal == 0) return Estado.SEM_CANAL;
    if (tx == Tx.TRANSMITINDO) return Estado.TRANSMITINDO;
    if (tx == Tx.OCUPADO) return Estado.OCUPADO;
    JSONObject v = vez();
    return v != null && v.optLong("id") != euId() ? Estado.RECEBENDO : Estado.LIVRE;
  }
  JSONObject vez() {
    JSONObject c = canal(principal);
    return c == null ? null : c.optJSONObject("vez");
  }

  // ------------------------------------------------------------ Emergência e status
  private void pedirSimples(String evento, JSONObject dados) {
    if (linha == null || !ligado) {
      avisar("Sem conexão com o servidor.");
      return;
    }
    linha.pedir(evento, dados, 5_000, r -> {
      if (r == null) avisar("O servidor não respondeu. Tente de novo.");
      else if (!r.optBoolean("ok")) avisar(texto(r, "erro"));
    });
  }
  void emergencia() {
    if (principal == 0) avisar("Entre em um canal antes de acionar a emergência.");
    else pedirSimples("emergencia:iniciar", obj("canalId", principal));
  }
  void encerrarEmergencia(long canalId, long usuarioId) {
    pedirSimples("emergencia:encerrar", obj("canalId", canalId, "usuarioId", usuarioId));
  }
  void mudarStatus(String s) {
    if (s.equals(status)) return;
    status = s;
    pedirSimples("status:mudar", obj("status", s));
  }

  // ------------------------------------------------------------ Configurações e versão nova
  void configurar(String chave, int v) {
    config.edit().putInt(chave, v).apply();
    if (chave.equals("volume")) saida.definirVolume(v);
    if (chave.equals("volumeSons")) saida.definirVolumeSons(v);
    if (chave.startsWith("volumeCanal")) saida.definirVolumeCanal(Long.parseLong(chave.substring(11)), v);
    if (chave.equals("intensidade")) aplicarEfeito();
    mudou();
  }
  void configurar(String chave, boolean v) {
    config.edit().putBoolean(chave, v).apply();
    if (chave.equals("efeito")) aplicarEfeito();
    mudou();
  }
  private void aplicarEfeito() {
    saida.definirEfeito(config.getBoolean("efeito", true), config.getInt("intensidade", 50));
  }

  String versao() {
    try {
      return ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0).versionName;
    } catch (PackageManager.NameNotFoundException e) {
      return "0.0.0";
    }
  }
  private long procurouEm = -1;
  /** O Android não deixa um APK se atualizar sozinho: o app avisa e abre o download. */
  void procurarVersao() {
    long t = SystemClock.elapsedRealtime();
    if (procurouEm >= 0 && t - procurouEm < 3_600_000) return;
    procurouEm = t;
    rede.execute(() -> {
      try {
        JSONObject r = Http.pedir("https://api.github.com", null, "GET", "/repos/" + ctx.getString(R.string.repositorio) + "/releases/latest", null);
        String v = r.optString("tag_name").replaceFirst("^v", "");
        boolean temApk = false;
        for (JSONObject a : objetos(r, "assets")) temApk |= a.optString("name").equals("Radio-RP.apk");
        if (temApk && maior(v, versao())) mao.post(() -> {
          versaoNova = v;
          mudou();
        });
      } catch (Http.Erro e) {
        // Sem internet ou GitHub fora do ar: tenta na próxima vez que o app abrir.
        mao.post(() -> procurouEm = -1);
      }
    });
  }
  static boolean maior(String a, String b) {
    if (!a.matches("\\d+\\.\\d+\\.\\d+") || !b.matches("\\d+\\.\\d+\\.\\d+")) return false;
    String[] x = a.split("\\.");
    String[] y = b.split("\\.");
    for (int i = 0; i < 3; i++) {
      int d = Integer.compare(Integer.parseInt(x[i]), Integer.parseInt(y[i]));
      if (d != 0) return d > 0;
    }
    return false;
  }
  Intent baixarVersao() {
    return new Intent(Intent.ACTION_VIEW, android.net.Uri.parse("https://github.com/" + ctx.getString(R.string.repositorio) + "/releases/latest/download/Radio-RP.apk"))
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
  }
}
