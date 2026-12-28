package br.com.radiorp;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import android.text.InputType;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.InputMethodManager;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.SeekBar;
import android.widget.TextView;
import android.widget.Toast;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Consumer;
import java.util.function.IntConsumer;
import org.json.JSONObject;

/** As telas do app. São montadas aqui mesmo, sem arquivos de layout. */
public final class Tela extends Activity {
  static final int FUNDO = 0xff13161a, PAINEL = 0xff1a1e23, ALTO = 0xff232930, LINHA = 0xff303842;
  static final int TEXTO = 0xffe7eaec, APAGADO = 0xff9aa5af, ESCURO = 0xff14171b;
  static final int TX = 0xffff5a3c, RX = 0xff3ecf8e, OCUP = 0xfff5b731, PERIGO = 0xffff6b6b;
  private static final int CHEIO = ViewGroup.LayoutParams.MATCH_PARENT, CABE = ViewGroup.LayoutParams.WRAP_CONTENT;
  private static final String[] STATUS = {"disponivel", "patrulha", "ocorrencia", "fora"};
  private static final String[] NOMES_STATUS = {"Disponível", "Em patrulha", "Em ocorrência", "Fora de serviço"};

  private Central central;
  private final Handler mao = new Handler(Looper.getMainLooper());
  private final Runnable atualizar = this::atualizar;
  private String montada = "";
  private String extra = ""; // "config", "convite", "senha", "painel…" ou "fichas…", por cima da tela da fase
  private Painel painel;
  private Fichas fichas;

  // Partes vivas da tela do rádio
  private TextView visorCanal, visorEstado, visorQuem, sinal, falar;
  private LinearLayout visor, avisos, lista;
  private String listaPronta = "";

  static int dp(Context c, float v) {
    return Math.round(v * c.getResources().getDisplayMetrics().density);
  }
  int dp(float v) {
    return dp(this, v);
  }
  static GradientDrawable fundo(Context c, int cor, float raio, int borda) {
    GradientDrawable g = new GradientDrawable();
    g.setColor(cor);
    g.setCornerRadius(dp(c, raio));
    if (borda != 0) g.setStroke(dp(c, 1), borda);
    return g;
  }
  static int corDe(Central.Estado e) {
    switch (e) {
      case TRANSMITINDO: return TX;
      case RECEBENDO: return RX;
      case OCUPADO: return OCUP;
      default: return ALTO;
    }
  }

  // ------------------------------------------------------------ Vida da tela
  @Override
  protected void onCreate(Bundle b) {
    super.onCreate(b);
    setVolumeControlStream(AudioManager.STREAM_MUSIC);
    central = Central.de(this);
    if (b != null) extra = b.getString("extra", "");
  }
  @Override
  protected void onSaveInstanceState(Bundle b) {
    super.onSaveInstanceState(b);
    b.putString("extra", extra);
  }
  @Override
  protected void onStart() {
    super.onStart();
    central.acompanhar(atualizar);
    central.mostrarAvisosEm(t -> Toast.makeText(this, t, Toast.LENGTH_LONG).show());
    central.procurarVersao();
    if (central.fase == Central.Fase.DENTRO) Servico.ligar(this);
    montada = ""; // permissões podem ter mudado enquanto o app estava atrás
    atualizar();
    mao.post(segundo);
  }
  @Override
  protected void onStop() {
    super.onStop();
    central.largar(atualizar);
    central.mostrarAvisosEm(null);
    central.soltar("tela");
    mao.removeCallbacks(segundo);
  }
  private final Runnable segundo = new Runnable() {
    @Override
    public void run() {
      if (central.tx == Central.Tx.TRANSMITINDO) pintarFalar();
      mao.postDelayed(this, 500);
    }
  };
  @Override
  public void onBackPressed() {
    if (painel != null) irPara(painel.voltar());
    else if (fichas != null) irPara(fichas.voltar());
    else if (!extra.isEmpty()) irPara("");
    else moveTaskToBack(true); // o rádio continua ligado
  }
  void irPara(String x) {
    extra = x;
    fecharTeclado();
    atualizar();
  }
  /** Como irPara, mas monta de novo mesmo que a tela seja a mesma. */
  void abrir(String x) {
    montada = "";
    irPara(x);
  }
  /** Busca os dados de novo, se a pessoa ainda estiver nesta tela. */
  void recarregarSe(String x) {
    if (extra.equals(x)) abrir(x);
  }
  private void fecharTeclado() {
    View v = getCurrentFocus();
    if (v != null) getSystemService(InputMethodManager.class).hideSoftInputFromWindow(v.getWindowToken(), 0);
  }

  private void pedirPermissoes() {
    List<String> p = new ArrayList<>();
    p.add(Manifest.permission.RECORD_AUDIO);
    if (Build.VERSION.SDK_INT >= 33) p.add("android.permission.POST_NOTIFICATIONS");
    requestPermissions(p.toArray(new String[0]), 1);
  }
  @Override
  public void onRequestPermissionsResult(int n, String[] p, int[] r) {
    // Negou de vez: o Android não pergunta mais, e o caminho é a tela de permissões do app.
    if (!central.podeGravar() && !shouldShowRequestPermissionRationale(Manifest.permission.RECORD_AUDIO)) abrirDetalhes();
    if (central.fase == Central.Fase.DENTRO) Servico.ligar(this);
    montada = "";
    atualizar();
  }
  private void abrirDetalhes() {
    startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getPackageName(), null)));
  }
  private void pedirFlutuante() {
    Toast.makeText(this, "Ache \"Rádio RP\" e ligue a permissão.", Toast.LENGTH_LONG).show();
    startActivity(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.fromParts("package", getPackageName(), null)));
  }

  private void atualizar() {
    if (central.fase != Central.Fase.DENTRO && extra.equals("config")) extra = "";
    if (extra.startsWith("painel") && (central.fase != Central.Fase.DENTRO || !Painel.podeAbrir(central.eu))) extra = "";
    if (extra.startsWith("fichas") && (central.fase != Central.Fase.DENTRO || !Fichas.podeAbrir(central.eu))) extra = "";
    if (central.fase != Central.Fase.LOGIN && extra.equals("convite")) extra = "";
    String quer = central.fase + "/" + extra + (central.fase == Central.Fase.ABRINDO ? central.semServidor : "");
    if (!quer.equals(montada)) {
      montada = quer;
      visor = null;
      painel = null;
      fichas = null;
      setContentView(montar());
    }
    if (painel != null) painel.conferir();
    if (visor != null) pintarRadio();
  }
  private View montar() {
    if (extra.equals("config")) return telaConfig();
    if (extra.equals("senha")) return telaSenha(false);
    if (extra.startsWith("painel")) {
      painel = new Painel(this, central, extra);
      return painel.montar();
    }
    if (extra.startsWith("fichas")) {
      fichas = new Fichas(this, central, extra);
      return fichas.montar();
    }
    switch (central.fase) {
      case LOGIN: return telaLogin(extra.equals("convite"));
      case TROCAR_SENHA: return telaSenha(true);
      case SEM_CORP: return telaSemCorp();
      case DENTRO: return telaRadio();
      case PAUSADO: return telaPausado();
      default: return telaAbrindo();
    }
  }

  // ------------------------------------------------------------ Peças
  LinearLayout caixa(int orientacao) {
    LinearLayout l = new LinearLayout(this);
    l.setOrientation(orientacao);
    return l;
  }
  LinearLayout.LayoutParams medida(int l, int a, float peso, int margemAcima) {
    LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(l, a, peso);
    p.topMargin = dp(margemAcima);
    return p;
  }
  TextView texto(String t, float tam, int cor) {
    TextView v = new TextView(this);
    v.setText(t);
    v.setTextSize(tam);
    v.setTextColor(cor);
    return v;
  }
  TextView titulo(String t) {
    TextView v = texto(t, 22, TEXTO);
    v.setTypeface(Typeface.DEFAULT_BOLD);
    return v;
  }
  Button botao(String t, boolean forte, Runnable f) {
    Button b = new Button(this);
    b.setText(t);
    b.setAllCaps(false);
    b.setTextSize(15);
    b.setTextColor(forte ? ESCURO : TEXTO);
    b.setBackground(fundo(this, forte ? TEXTO : ALTO, 8, forte ? 0 : LINHA));
    b.setStateListAnimator(null);
    b.setMinHeight(dp(48));
    b.setPadding(dp(14), 0, dp(14), 0);
    b.setOnClickListener(v -> f.run());
    return b;
  }
  EditText campo(LinearLayout l, String rotulo, String valor, String exemplo, int tipo) {
    TextView r = texto(rotulo, 14, TEXTO);
    l.addView(r, medida(CHEIO, CABE, 0, 14));
    EditText e = new EditText(this);
    e.setInputType(tipo);
    if ((tipo & InputType.TYPE_TEXT_VARIATION_PASSWORD) != 0) e.setTypeface(Typeface.DEFAULT);
    e.setText(valor);
    e.setHint(exemplo);
    e.setHintTextColor(0xff6f7a85);
    e.setTextColor(TEXTO);
    e.setTextSize(16);
    e.setSingleLine();
    e.setId(View.generateViewId());
    r.setLabelFor(e.getId());
    e.setBackground(fundo(this, FUNDO, 8, LINHA));
    e.setPadding(dp(12), dp(12), dp(12), dp(12));
    l.addView(e, medida(CHEIO, CABE, 0, 5));
    return e;
  }
  static final int NORMAL = InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS;
  private static final int NOME = InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_WORDS;
  private static final int MAIUSCULO = NORMAL | InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS;
  private static final int SENHA = InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD;

  View pagina(LinearLayout conteudo) {
    conteudo.setPadding(dp(20), dp(24), dp(20), dp(24));
    ScrollView s = new ScrollView(this);
    s.setBackgroundColor(FUNDO);
    s.setFillViewport(true);
    s.addView(conteudo);
    return s;
  }
  /** Botão que envia, mostra o erro embaixo e não deixa apertar duas vezes. */
  void enviar(LinearLayout l, String t, Consumer<Consumer<String>> f) {
    TextView erro = texto("", 14, PERIGO);
    Button b = botao(t, true, () -> {});
    b.setOnClickListener(v -> {
      fecharTeclado();
      erro.setText("");
      b.setEnabled(false);
      b.setAlpha(0.6f);
      f.accept(m -> {
        erro.setText(m);
        b.setEnabled(true);
        b.setAlpha(1);
      });
    });
    l.addView(erro, medida(CHEIO, CABE, 0, 12));
    l.addView(b, medida(CHEIO, CABE, 0, 6));
  }

  // ------------------------------------------------------------ Conta
  private View telaAbrindo() {
    LinearLayout l = caixa(LinearLayout.VERTICAL);
    l.setGravity(Gravity.CENTER);
    l.addView(titulo("Rádio RP"), medida(CABE, CABE, 0, 0));
    l.addView(texto(central.semServidor ? "Sem resposta do servidor. Tentando de novo…" : "Conectando…", 15, APAGADO), medida(CABE, CABE, 0, 10));
    if (central.semServidor) l.addView(botao("Entrar com outra conta", false, central::irParaLogin), medida(CABE, CABE, 0, 20));
    return pagina(l);
  }
  private View telaPausado() {
    LinearLayout l = caixa(LinearLayout.VERTICAL);
    l.setGravity(Gravity.CENTER);
    l.addView(titulo("Rádio desligado"), medida(CABE, CABE, 0, 0));
    TextView t = texto("Você não está ouvindo nem falando. Sua conta continua guardada.", 15, APAGADO);
    t.setGravity(Gravity.CENTER);
    l.addView(t, medida(CABE, CABE, 0, 10));
    l.addView(botao("Ligar o rádio", true, central::voltar), medida(CHEIO, CABE, 0, 24));
    l.addView(botao("Sair da conta", false, central::sair), medida(CHEIO, CABE, 0, 10));
    return pagina(l);
  }

  private View telaLogin(boolean convite) {
    LinearLayout l = caixa(LinearLayout.VERTICAL);
    l.addView(titulo("Rádio RP"), medida(CABE, CABE, 0, 0));
    LinearLayout abas = caixa(LinearLayout.HORIZONTAL);
    abas.addView(botao("Entrar", !convite, () -> irPara("")), medida(0, CABE, 1, 0));
    LinearLayout.LayoutParams p = medida(0, CABE, 1, 0);
    p.leftMargin = dp(8);
    abas.addView(botao("Tenho um convite", convite, () -> irPara("convite")), p);
    l.addView(abas, medida(CHEIO, CABE, 0, 16));

    EditText codigo = convite ? campo(l, "Código de convite", "", "ABCD-EFGH-JKMN", MAIUSCULO) : null;
    EditText nome = convite ? campo(l, "Nome de RP", "", "", NOME) : null;
    EditText ident = convite ? campo(l, "Identificação", "", "PM-023", MAIUSCULO) : null;
    EditText usuario = campo(l, "Usuário", convite ? "" : central.config.getString("ultimoUsuario", ""), "", NORMAL);
    EditText senha = campo(l, convite ? "Senha (pelo menos 8 caracteres)" : "Senha", "", "", SENHA);
    EditText repetir = convite ? campo(l, "Repita a senha", "", "", SENHA) : null;
    CheckBox manter = new CheckBox(this);
    manter.setText("Manter conectado neste celular");
    manter.setTextColor(TEXTO);
    manter.setTextSize(15);
    manter.setChecked(true);
    l.addView(manter, medida(CHEIO, CABE, 0, 12));

    enviar(l, convite ? "Criar conta e entrar" : "Entrar no rádio", falhou -> {
      JSONObject d = Central.obj("usuario", usuario.getText().toString().trim(), "senha", senha.getText().toString(), "manter", manter.isChecked());
      if (!convite) {
        central.abrirSessao("/api/entrar", d, falhou);
        return;
      }
      if (!senha.getText().toString().equals(repetir.getText().toString())) {
        falhou.accept("As duas senhas estão diferentes. Digite de novo.");
        return;
      }
      try {
        d.put("codigo", codigo.getText().toString().trim()).put("nomeRp", nome.getText().toString().trim()).put("ident", ident.getText().toString().trim());
      } catch (org.json.JSONException e) {
        falhou.accept("Confira os campos e tente de novo.");
        return;
      }
      central.abrirSessao("/api/cadastro", d, falhou);
    });
    l.addView(texto(convite ? "Peça o código ao administrador da sua corporação." : "Esqueceu a senha? O administrador da sua corporação pode gerar uma temporária.", 13, APAGADO), medida(CHEIO, CABE, 0, 14));
    TextView avancado = texto("Configurações avançadas", 14, APAGADO);
    avancado.setPadding(0, dp(12), 0, dp(12));
    avancado.setOnClickListener(v -> mudarServidor());
    l.addView(avancado, medida(CHEIO, CABE, 0, 6));
    return pagina(l);
  }
  private void mudarServidor() {
    LinearLayout l = caixa(LinearLayout.VERTICAL);
    l.setPadding(dp(20), 0, dp(20), 0);
    EditText e = campo(l, "Endereço do servidor. Só mude se o administrador pedir.", central.servidor(), "", NORMAL | InputType.TYPE_TEXT_VARIATION_URI);
    new AlertDialog.Builder(this)
        .setTitle("Configurações avançadas")
        .setView(l)
        .setPositiveButton("Salvar", (d, n) -> {
          try {
            central.config.edit().putString("servidor", Http.normalizar(e.getText().toString())).apply();
          } catch (Http.Erro x) {
            Toast.makeText(this, x.getMessage(), Toast.LENGTH_LONG).show();
          }
        })
        .setNeutralButton("Usar o padrão", (d, n) -> central.config.edit().remove("servidor").apply())
        .setNegativeButton("Cancelar", null)
        .show();
  }

  private View telaSenha(boolean temporaria) {
    LinearLayout l = caixa(LinearLayout.VERTICAL);
    l.addView(titulo(temporaria ? "Crie sua senha" : "Trocar senha"));
    if (temporaria) l.addView(texto("Você entrou com uma senha temporária. Escolha uma senha só sua para continuar.", 15, APAGADO), medida(CHEIO, CABE, 0, 8));
    EditText atual = campo(l, temporaria ? "Senha temporária" : "Senha atual", "", "", SENHA);
    EditText nova = campo(l, "Nova senha (pelo menos 8 caracteres)", "", "", SENHA);
    EditText repetir = campo(l, "Repita a nova senha", "", "", SENHA);
    enviar(l, "Salvar nova senha", falhou -> {
      if (!nova.getText().toString().equals(repetir.getText().toString())) falhou.accept("As duas senhas novas estão diferentes. Digite de novo.");
      else central.trocarSenha(atual.getText().toString(), nova.getText().toString(), () -> irPara(""), falhou);
    });
    l.addView(temporaria ? botao("Voltar para o login", false, central::sair) : botao("Cancelar", false, () -> irPara("config")), medida(CHEIO, CABE, 0, 10));
    return pagina(l);
  }
  private View telaSemCorp() {
    LinearLayout l = caixa(LinearLayout.VERTICAL);
    l.addView(titulo("Você está sem corporação"));
    l.addView(texto("Sua conta continua ativa. Para voltar ao rádio, use um código de convite.", 15, APAGADO), medida(CHEIO, CABE, 0, 8));
    EditText codigo = campo(l, "Código de convite", "", "ABCD-EFGH-JKMN", MAIUSCULO);
    EditText ident = campo(l, "Identificação", Central.texto(central.eu, "ident"), "", MAIUSCULO);
    enviar(l, "Entrar na corporação", falhou -> central.usarConvite(codigo.getText().toString().trim(), ident.getText().toString().trim(), falhou));
    l.addView(botao("Sair desta conta", false, central::sair), medida(CHEIO, CABE, 0, 10));
    return pagina(l);
  }

  // ------------------------------------------------------------ Rádio
  @SuppressLint("ClickableViewAccessibility")
  private View telaRadio() {
    boolean deitado = getResources().getConfiguration().orientation == android.content.res.Configuration.ORIENTATION_LANDSCAPE;
    LinearLayout tudo = caixa(LinearLayout.VERTICAL);
    tudo.setBackgroundColor(FUNDO);

    LinearLayout topo = caixa(LinearLayout.HORIZONTAL);
    topo.setGravity(Gravity.CENTER_VERTICAL);
    topo.setBackgroundColor(PAINEL);
    topo.setPadding(dp(16), dp(6), dp(8), dp(6));
    LinearLayout nomes = caixa(LinearLayout.VERTICAL);
    TextView marca = texto(Central.texto(central.eu, "ident") + " " + Central.texto(central.eu, "nomeRp"), 16, TEXTO);
    marca.setTypeface(Typeface.DEFAULT_BOLD);
    marca.setSingleLine();
    marca.setEllipsize(TextUtils.TruncateAt.END);
    nomes.addView(marca);
    sinal = texto("", 12, APAGADO);
    nomes.addView(sinal);
    topo.addView(nomes, medida(0, CABE, 1, 0));
    if (Painel.podeAbrir(central.eu)) topo.addView(botao("Painel", false, () -> irPara("painel")));
    LinearLayout.LayoutParams aoLado = medida(CABE, CABE, 0, 0);
    aoLado.leftMargin = dp(8);
    topo.addView(botao("Configurações", false, () -> irPara("config")), aoLado);
    tudo.addView(topo, medida(CHEIO, CABE, 0, 0));

    LinearLayout meio = caixa(deitado ? LinearLayout.HORIZONTAL : LinearLayout.VERTICAL);
    tudo.addView(meio, medida(CHEIO, 0, 1, 0));

    visor = caixa(LinearLayout.VERTICAL);
    visor.setPadding(dp(18), dp(14), dp(18), dp(14));
    visorCanal = texto("", 14, TEXTO);
    visorEstado = texto("", 32, TEXTO);
    visorEstado.setTypeface(Typeface.create("sans-serif-condensed", Typeface.BOLD));
    visorQuem = texto("", 15, TEXTO);
    visor.addView(visorCanal);
    visor.addView(visorEstado);
    visor.addView(visorQuem);

    falar = texto("", 20, TEXTO);
    falar.setGravity(Gravity.CENTER);
    falar.setTypeface(Typeface.DEFAULT_BOLD);
    falar.setContentDescription("Segure para falar");
    falar.setOnTouchListener((v, e) -> {
      int a = e.getActionMasked();
      if (a == MotionEvent.ACTION_DOWN) central.apertar("tela");
      if (a == MotionEvent.ACTION_UP || a == MotionEvent.ACTION_CANCEL) central.soltar("tela");
      return true;
    });

    TextView emergencia = texto("EMERGÊNCIA: segure 1 segundo", 14, PERIGO);
    emergencia.setGravity(Gravity.CENTER);
    emergencia.setTypeface(Typeface.DEFAULT_BOLD);
    emergencia.setBackground(fundo(this, PAINEL, 10, PERIGO));
    Runnable acionar = () -> {
      emergencia.setText("EMERGÊNCIA: segure 1 segundo");
      central.emergencia();
    };
    emergencia.setOnTouchListener((v, e) -> {
      int a = e.getActionMasked();
      if (a == MotionEvent.ACTION_DOWN) {
        emergencia.setText("Continue segurando…");
        mao.postDelayed(acionar, 1_000);
      }
      if (a == MotionEvent.ACTION_UP || a == MotionEvent.ACTION_CANCEL) {
        mao.removeCallbacks(acionar);
        emergencia.setText("EMERGÊNCIA: segure 1 segundo");
      }
      return true;
    });

    ScrollView rola = new ScrollView(this);
    LinearLayout dentro = caixa(LinearLayout.VERTICAL);
    dentro.setPadding(dp(14), dp(6), dp(14), dp(14));
    avisos = caixa(LinearLayout.VERTICAL);
    lista = caixa(LinearLayout.VERTICAL);
    listaPronta = "";
    dentro.addView(avisos);
    if (Fichas.podeAbrir(central.eu)) dentro.addView(botao("Fichas, prisões e multas", false, () -> irPara("fichas")), medida(CHEIO, CABE, 0, 10));
    dentro.addView(lista);
    rola.addView(dentro);

    LinearLayout comando = caixa(LinearLayout.VERTICAL);
    comando.setPadding(dp(14), dp(10), dp(14), dp(14));
    if (deitado) {
      meio.addView(rola, medida(0, CHEIO, 1, 0));
      comando.addView(visor, medida(CHEIO, CABE, 0, 0));
      comando.addView(falar, medida(CHEIO, 0, 1, 10));
      comando.addView(emergencia, medida(CHEIO, dp(44), 0, 10));
      meio.addView(comando, medida(0, CHEIO, 1, 0));
    } else {
      LinearLayout.LayoutParams p = medida(CHEIO, CABE, 0, 12);
      p.leftMargin = p.rightMargin = dp(14);
      meio.addView(visor, p);
      meio.addView(rola, medida(CHEIO, 0, 1, 0));
      comando.addView(falar, medida(CHEIO, dp(108), 0, 0));
      comando.addView(emergencia, medida(CHEIO, dp(46), 0, 10));
      meio.addView(comando, medida(CHEIO, CABE, 0, 0));
    }
    return tudo;
  }

  static String pessoa(JSONObject p) {
    return Central.texto(p, "ident") + " " + Central.texto(p, "nomeRp");
  }
  private static String origem(JSONObject p) {
    String a = Central.texto(p, "patente");
    String b = Central.texto(p, "corpSigla");
    return a.isEmpty() || b.isEmpty() ? (a + b).isEmpty() ? "Sem corporação" : a + b : a + " · " + b;
  }

  private void pintarFalar() {
    Central.Estado e = central.estado();
    long s = (SystemClock.elapsedRealtime() - central.txDesde) / 1000;
    falar.setText(e == Central.Estado.TRANSMITINDO
        ? central.avisoTempo ? "Encerra em " + Math.max(0, 60 - s) + " s" : "No ar há " + s + " s\nsolte para encerrar"
        : central.tx == Central.Tx.PEDINDO ? "…" : "SEGURE PARA FALAR");
    boolean colorido = e == Central.Estado.TRANSMITINDO;
    falar.setTextColor(colorido ? ESCURO : TEXTO);
    falar.setBackground(fundo(this, colorido ? TX : ALTO, 16, colorido ? 0 : LINHA));
  }

  private void pintarRadio() {
    Central.Estado e = central.estado();
    JSONObject c = central.canal(central.principal);
    JSONObject vez = central.vez();
    sinal.setText(!central.ligado ? "Sem conexão" : central.latencia < 0 ? "Conectado"
        : (central.latencia < 250 ? "Conexão ótima" : central.latencia < 500 ? "Conexão boa" : "Conexão fraca") + " · " + central.latencia + " ms");
    boolean colorido = e == Central.Estado.TRANSMITINDO || e == Central.Estado.RECEBENDO || e == Central.Estado.OCUPADO;
    visor.setBackground(fundo(this, colorido ? corDe(e) : PAINEL, 14, colorido ? 0 : LINHA));
    for (TextView t : new TextView[] {visorCanal, visorEstado, visorQuem}) t.setTextColor(colorido ? ESCURO : TEXTO);
    visorCanal.setText(c == null ? "Nenhum canal" : c.optString("nome"));
    String palavra, quem;
    switch (e) {
      case SEM_CONEXAO: palavra = "SEM CONEXÃO"; quem = "Reconectando sozinho. Você volta ao mesmo canal."; break;
      case SEM_CANAL: palavra = "ESCOLHA UM CANAL"; quem = "Toque em um canal da lista para ouvir e falar."; break;
      case TRANSMITINDO: palavra = "TRANSMITINDO"; quem = "Todos no canal estão ouvindo você."; break;
      case OCUPADO: palavra = "OCUPADO"; quem = "Tente em seguida."; break;
      case RECEBENDO: palavra = "RECEBENDO"; quem = ""; break;
      default: palavra = "LIVRE"; quem = c != null && !c.optBoolean("podeFalar") ? "Você pode ouvir, mas não falar, neste canal." : "O canal está livre para falar.";
    }
    if (vez != null && (e == Central.Estado.RECEBENDO || e == Central.Estado.OCUPADO)) quem = pessoa(vez) + "\n" + origem(vez);
    visorEstado.setText(palavra);
    visorQuem.setText(quem);
    pintarFalar();

    StringBuilder chave = new StringBuilder(central.principal + "" + central.secundarios + central.status + central.versaoNova + central.podeGravar() + Flutuante.permitido(this));
    for (JSONObject x : central.canais) chave.append(x);
    if (chave.toString().equals(listaPronta)) return;
    listaPronta = chave.toString();
    pintarAvisos();
    pintarLista();
  }

  private void aviso(String t, int cor, String acao, Runnable f) {
    LinearLayout l = caixa(LinearLayout.VERTICAL);
    l.setBackground(fundo(this, PAINEL, 10, cor));
    l.setPadding(dp(14), dp(12), dp(14), dp(12));
    l.addView(texto(t, 15, TEXTO));
    if (acao != null) l.addView(botao(acao, true, f), medida(CHEIO, CABE, 0, 10));
    avisos.addView(l, medida(CHEIO, CABE, 0, 10));
  }
  private void pintarAvisos() {
    avisos.removeAllViews();
    for (long id : central.escutados()) {
      JSONObject c = central.canal(id);
      for (JSONObject em : Central.objetos(c, "emergencias"))
        aviso("EMERGÊNCIA: " + pessoa(em) + "\n" + c.optString("nome") + " · " + origem(em), PERIGO,
            em.optBoolean("podeEncerrar") ? "Encerrar emergência" : null, () -> central.encerrarEmergencia(id, em.optLong("id")));
    }
    if (!central.podeGravar()) aviso("Libere o microfone para poder falar no rádio.", OCUP, "Liberar microfone", this::pedirPermissoes);
    if (central.config.getBoolean("flutuante", true) && !Flutuante.permitido(this))
      aviso("Para falar sem sair do jogo, libere o botão que fica por cima dele.", OCUP, "Liberar botão flutuante", this::pedirFlutuante);
    if (central.versaoNova != null) aviso("Saiu a versão " + central.versaoNova + " do rádio.", RX, "Baixar atualização", () -> startActivity(central.baixarVersao()));
  }

  private void pintarLista() {
    lista.removeAllViews();
    lista.addView(secao("Canais"));
    if (central.canais.isEmpty())
      lista.addView(texto(central.ligado ? "Nenhum canal liberado. Peça ao administrador da sua corporação." : "Conectando ao servidor…", 14, APAGADO), medida(CHEIO, CABE, 0, 4));
    for (JSONObject c : central.canais) {
      long id = c.optLong("id");
      boolean atual = id == central.principal;
      boolean escuta = central.secundarios.contains(id);
      LinearLayout linha = caixa(LinearLayout.HORIZONTAL);
      linha.setGravity(Gravity.CENTER_VERTICAL);
      linha.setBackground(fundo(this, atual ? ALTO : PAINEL, 10, atual ? RX : LINHA));
      linha.setPadding(dp(14), dp(10), dp(8), dp(10));
      linha.setMinimumHeight(dp(56));
      LinearLayout t = caixa(LinearLayout.VERTICAL);
      TextView nome = texto(c.optString("nome") + (c.optBoolean("podeFalar") ? "" : " (só ouvir)"), 16, TEXTO);
      nome.setTypeface(Typeface.DEFAULT_BOLD);
      t.addView(nome);
      JSONObject vez = c.optJSONObject("vez");
      boolean alerta = !Central.objetos(c, "emergencias").isEmpty();
      List<String> siglas = new ArrayList<>();
      for (int i = 0; c.optJSONArray("siglas") != null && i < c.optJSONArray("siglas").length(); i++) siglas.add(c.optJSONArray("siglas").optString(i));
      t.addView(texto((alerta ? "EMERGÊNCIA" : vez != null ? Central.texto(vez, "ident") + " falando" : TextUtils.join(" + ", siglas)) + " · " + c.optInt("pessoas") + " no canal",
          13, alerta ? PERIGO : vez != null ? RX : APAGADO));
      linha.addView(t, medida(0, CABE, 1, 0));
      if (atual) linha.addView(botao("Sair", false, () -> central.escolherPrincipal(0)));
      else {
        linha.setOnClickListener(v -> central.escolherPrincipal(id));
        Button b = botao(escuta ? "Ouvindo" : "Ouvir", false, () -> central.alternarSecundario(id));
        b.setContentDescription((escuta ? "Parar de ouvir " : "Ouvir também ") + c.optString("nome"));
        if (escuta) b.setTextColor(RX);
        linha.addView(b);
      }
      lista.addView(linha, medida(CHEIO, CABE, 0, 8));
    }

    JSONObject c = central.canal(central.principal);
    if (c == null) return;
    lista.addView(secao("No canal"));
    int meu = 0;
    for (int i = 0; i < STATUS.length; i++) if (STATUS[i].equals(central.status)) meu = i;
    int marcado = meu;
    lista.addView(botao("Meu status: " + NOMES_STATUS[meu], false, () -> new AlertDialog.Builder(this)
        .setTitle("Meu status")
        .setSingleChoiceItems(NOMES_STATUS, marcado, (d, n) -> {
          central.mudarStatus(STATUS[n]);
          d.dismiss();
        })
        .show()), medida(CHEIO, CABE, 0, 4));
    for (JSONObject m : Central.objetos(c, "membros")) {
      String s = "";
      for (int i = 0; i < STATUS.length; i++) if (STATUS[i].equals(m.optString("status"))) s = NOMES_STATUS[i];
      lista.addView(texto(pessoa(m) + (m.optBoolean("secundario") ? " (só escutando)" : ""), 15, TEXTO), medida(CHEIO, CABE, 0, 10));
      lista.addView(texto(origem(m) + " · " + s, 13, APAGADO));
    }
  }
  TextView secao(String t) {
    TextView v = texto(t, 17, TEXTO);
    v.setTypeface(Typeface.DEFAULT_BOLD);
    v.setPadding(0, dp(16), 0, dp(2));
    return v;
  }

  // ------------------------------------------------------------ Configurações
  private void regua(LinearLayout l, String nome, String unidade, int min, int max, int valor, IntConsumer mudar) {
    TextView t = texto(nome + ": " + valor + unidade, 15, TEXTO);
    l.addView(t, medida(CHEIO, CABE, 0, 18));
    SeekBar s = new SeekBar(this);
    s.setMax((max - min) / 5);
    s.setProgress((valor - min) / 5);
    s.setContentDescription(nome);
    s.setPadding(dp(16), dp(10), dp(16), dp(10));
    s.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
      @Override
      public void onProgressChanged(SeekBar b, int n, boolean pessoa) {
        t.setText(nome + ": " + (min + n * 5) + unidade);
        if (pessoa) mudar.accept(min + n * 5);
      }
      @Override
      public void onStartTrackingTouch(SeekBar b) {}
      @Override
      public void onStopTrackingTouch(SeekBar b) {}
    });
    l.addView(s, medida(CHEIO, CABE, 0, 2));
  }
  private void mostrarLicencas() {
    try (java.util.Scanner s = new java.util.Scanner(getResources().openRawResource(R.raw.licencas), "UTF-8").useDelimiter("\\A")) {
      new AlertDialog.Builder(this).setTitle("Licenças").setMessage(s.next()).setPositiveButton("Fechar", null).show();
    }
  }
  private View telaConfig() {
    LinearLayout l = caixa(LinearLayout.VERTICAL);
    l.addView(botao("Voltar para o rádio", false, () -> irPara("")), medida(CHEIO, CABE, 0, 0));

    l.addView(secao("Botão por cima do jogo"));
    CheckBox f = new CheckBox(this);
    f.setText("Mostrar o botão flutuante");
    f.setTextColor(TEXTO);
    f.setTextSize(15);
    f.setChecked(central.config.getBoolean("flutuante", true) && Flutuante.permitido(this));
    f.setOnCheckedChangeListener((v, sim) -> {
      central.configurar("flutuante", sim);
      if (sim && !Flutuante.permitido(this)) pedirFlutuante();
    });
    l.addView(f, medida(CHEIO, CABE, 0, 4));
    l.addView(texto("Segure o círculo para falar. Para mudar de lugar, arraste a etiqueta que fica em cima dele.", 13, APAGADO));
    regua(l, "Tamanho", "", 60, 140, central.config.getInt("tamanhoBotao", 84) / 5 * 5, v -> central.configurar("tamanhoBotao", v));
    regua(l, "Visibilidade", "%", 30, 100, central.config.getInt("opacidadeBotao", 85), v -> central.configurar("opacidadeBotao", v));

    l.addView(secao("Som"));
    regua(l, "Volume das vozes", "%", 0, 200, central.config.getInt("volume", 100), v -> central.configurar("volume", v));
    regua(l, "Volume dos bipes", "%", 0, 100, central.config.getInt("volumeSons", 60), v -> central.configurar("volumeSons", v));
    for (long id : central.escutados()) {
      JSONObject c = central.canal(id);
      if (c != null) regua(l, "Canal " + c.optString("nome"), "%", 0, 200, central.volumeCanal(id), v -> central.configurar("volumeCanal" + id, v));
    }
    CheckBox e = new CheckBox(this);
    e.setText("Deixar as vozes com som de rádio");
    e.setTextColor(TEXTO);
    e.setTextSize(15);
    e.setChecked(central.config.getBoolean("efeito", true));
    e.setOnCheckedChangeListener((v, sim) -> central.configurar("efeito", sim));
    l.addView(e, medida(CHEIO, CABE, 0, 18));
    l.addView(texto("Muda só o que você ouve.", 13, APAGADO));
    regua(l, "Intensidade do som de rádio", "%", 0, 100, central.config.getInt("intensidade", 50), v -> central.configurar("intensidade", v));
    l.addView(texto("Nenhum áudio é gravado, nem neste celular nem no servidor. O microfone só abre enquanto você segura o botão de falar.", 13, APAGADO), medida(CHEIO, CABE, 0, 12));

    l.addView(secao("Se o rádio cair sozinho"));
    l.addView(texto("Alguns celulares fecham apps para economizar bateria. Abra os detalhes do app, entre em Bateria e escolha \"Sem restrições\".", 14, APAGADO));
    l.addView(botao("Abrir detalhes do app", false, this::abrirDetalhes), medida(CHEIO, CABE, 0, 10));

    l.addView(secao("Conta"));
    if (Painel.podeAbrir(central.eu))
      l.addView(texto("Membros, convites e senhas temporárias ficam no botão Painel, na tela do rádio. Para criar canais e contas, use o Rádio RP no computador.", 14, APAGADO));
    l.addView(botao("Trocar senha", false, () -> irPara("senha")), medida(CHEIO, CABE, 0, 10));
    Button sair = botao("Sair da conta", false, central::sair);
    sair.setTextColor(PERIGO);
    l.addView(sair, medida(CHEIO, CABE, 0, 10));
    TextView v = texto("Rádio RP " + central.versao(), 13, APAGADO);
    v.setGravity(Gravity.CENTER);
    l.addView(v, medida(CHEIO, CABE, 0, 20));
    l.addView(botao("Licenças", false, this::mostrarLicencas), medida(CHEIO, CABE, 0, 10));
    return pagina(l);
  }
}
