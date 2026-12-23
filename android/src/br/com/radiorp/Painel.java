package br.com.radiorp;

import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.pm.ActivityInfo;
import android.graphics.Typeface;
import android.os.PersistableBundle;
import android.text.Editable;
import android.text.InputType;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import java.text.DateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.function.IntConsumer;
import org.json.JSONObject;

/**
 * O painel de administração no celular: membros, senha temporária e convites.
 * Canais, patentes, contas e backup só existem no PC. Quem decide o que cada um pode fazer é o servidor.
 */
final class Painel {
  private static final int CHEIO = LinearLayout.LayoutParams.MATCH_PARENT, CABE = LinearLayout.LayoutParams.WRAP_CONTENT;
  private static final int[] HORAS = {1, 24, 168, 720};
  private static final String[] NOMES_HORAS = {"1 hora", "1 dia", "7 dias", "30 dias"};

  private final Tela tela;
  private final Central central;
  private final boolean geral;
  private long corp; // 0: o Administrador Geral ainda vai escolher
  private String aba = "membros";
  private LinearLayout lista;
  private String busca = "";
  private int pedido; // só a resposta do pedido mais novo vai para a tela
  private int visto;
  private List<JSONObject> patentes = new ArrayList<>();

  /** Onde: "painel" ou "painel:membros:3" (a aba e a corporação). */
  Painel(Tela tela, Central central, String onde) {
    this.tela = tela;
    this.central = central;
    geral = "geral".equals(Central.texto(central.eu, "papel"));
    corp = geral ? 0 : central.eu.optLong("corpId");
    String[] p = onde.split(":");
    if (p.length == 3) {
      aba = p[1];
      if (geral) corp = Long.parseLong(p[2]);
    }
  }

  static boolean podeAbrir(JSONObject eu) {
    String p = Central.texto(eu, "papel");
    return p.equals("geral") || p.equals("admin_corp");
  }
  /** Para onde vai o botão de voltar: lista de corporações ou rádio. */
  String voltar() {
    return geral && corp != 0 ? "painel" : "";
  }
  /** Alguém mudou algo, aqui ou em outro aparelho. */
  void conferir() {
    if (visto != central.painel) carregar();
  }

  View montar() {
    LinearLayout l = tela.caixa(LinearLayout.VERTICAL);
    boolean escolher = corp == 0;
    l.addView(tela.botao(voltar().isEmpty() ? "Voltar para o rádio" : "Voltar às corporações", false, () -> tela.irPara(voltar())), tela.medida(CHEIO, CABE, 0, 0));
    TextView t = tela.titulo(escolher ? "Corporações" : "Painel");
    l.addView(t, tela.medida(CHEIO, CABE, 0, 18));
    if (!escolher) {
      central.api("GET", "/api/corps", null, r -> {
        for (JSONObject c : Central.objetos(r, "lista")) if (c.optLong("id") == corp) t.setText(c.optString("nome"));
      }, e -> {});
      LinearLayout abas = tela.caixa(LinearLayout.HORIZONTAL);
      abas.addView(tela.botao("Membros", aba.equals("membros"), () -> tela.irPara("painel:membros:" + corp)), tela.medida(0, CABE, 1, 0));
      LinearLayout.LayoutParams p = tela.medida(0, CABE, 1, 0);
      p.leftMargin = tela.dp(8);
      abas.addView(tela.botao("Convites", aba.equals("convites"), () -> tela.irPara("painel:convites:" + corp)), p);
      l.addView(abas, tela.medida(CHEIO, CABE, 0, 14));
      if (aba.equals("convites")) novoConvite(l);
      else campoBusca(l);
    }
    lista = tela.caixa(LinearLayout.VERTICAL);
    lista.addView(nota("Carregando…"));
    l.addView(lista, tela.medida(CHEIO, CABE, 0, 8));
    l.addView(nota("Canais, patentes e outras mudanças são feitos no Rádio RP do computador."), tela.medida(CHEIO, CABE, 0, 24));
    carregar();
    return tela.pagina(l);
  }

  private void carregar() {
    visto = central.painel;
    int n = ++pedido;
    String base = "/api/corps/" + corp;
    if (corp == 0) {
      buscar(n, "/api/corps", this::pintarCorps);
      return;
    }
    // As patentes vêm antes, porque a lista de membros mostra o nome delas.
    buscar(n, base + "/patentes", p -> {
      patentes = p;
      if (aba.equals("convites")) buscar(n, base + "/convites", this::pintarConvites);
      else buscar(n, base + "/membros", this::pintarMembros);
    });
  }
  private void buscar(int n, String caminho, java.util.function.Consumer<List<JSONObject>> ok) {
    central.api("GET", caminho, null, r -> {
      if (n == pedido) ok.accept(Central.objetos(r, "lista"));
    }, e -> {
      if (n != pedido) return;
      lista.removeAllViews();
      lista.addView(tela.texto(e.getMessage(), 15, Tela.PERIGO), tela.medida(CHEIO, CABE, 0, 8));
      lista.addView(tela.botao("Tentar de novo", false, this::carregar), tela.medida(CHEIO, CABE, 0, 12));
    });
  }

  // ------------------------------------------------------------ Corporações
  private void pintarCorps(List<JSONObject> corps) {
    lista.removeAllViews();
    if (corps.isEmpty()) lista.addView(nota("Nenhuma corporação ainda. Crie a primeira no computador."));
    for (JSONObject c : corps)
      lista.addView(tela.botao(c.optString("nome") + (c.optBoolean("ativa", true) ? "" : " (desativada)"), false, () -> tela.irPara("painel:membros:" + c.optLong("id"))), tela.medida(CHEIO, CABE, 0, 8));
  }

  // ------------------------------------------------------------ Membros
  private List<JSONObject> membros = new ArrayList<>();
  private void campoBusca(LinearLayout l) {
    EditText e = tela.campo(l, "Buscar por nome ou identificação", busca, "", Tela.NORMAL);
    e.addTextChangedListener(new TextWatcher() {
      @Override
      public void beforeTextChanged(CharSequence s, int i, int n, int d) {}
      @Override
      public void onTextChanged(CharSequence s, int i, int a, int n) {}
      @Override
      public void afterTextChanged(Editable s) {
        busca = s.toString().trim();
        if (!membros.isEmpty()) pintarMembros(membros);
      }
    });
  }
  private void pintarMembros(List<JSONObject> todos) {
    membros = todos;
    lista.removeAllViews();
    String b = busca.toLowerCase(Locale.ROOT);
    int achados = 0;
    for (JSONObject u : todos) {
      if (!(Tela.pessoa(u) + " " + u.optString("usuario")).toLowerCase(Locale.ROOT).contains(b)) continue;
      achados++;
      lista.addView(cartaoMembro(u), tela.medida(CHEIO, CABE, 0, 8));
    }
    if (todos.isEmpty()) lista.addView(nota("Ainda não há membros. Gere um convite e envie o código para as pessoas entrarem."));
    else if (achados == 0) lista.addView(nota("Ninguém encontrado. Confira a busca."));
  }
  private View cartaoMembro(JSONObject u) {
    boolean suspenso = u.optBoolean("suspenso"), online = u.optBoolean("online");
    boolean membro = "membro".equals(u.optString("papel"));
    LinearLayout l = cartao();
    l.addView(negrito(Tela.pessoa(u), 16));
    l.addView(tela.texto(u.optString("usuario") + " · " + nomePatente(u.optLong("patenteId")) + (membro ? "" : " · Administrador"), 13, Tela.APAGADO));
    l.addView(tela.texto(suspenso ? "Suspenso" : online ? "No rádio" : "Fora do ar", 13, suspenso ? Tela.PERIGO : online ? Tela.RX : Tela.APAGADO));
    // O administrador da corporação não mexe em outro administrador; a própria senha se troca nas configurações.
    if (u.optLong("id") != central.euId() && (membro || geral)) {
      Button s = tela.botao("Nova senha", false, () -> confirmar("Gerar senha temporária?",
          "A senha atual de " + Central.texto(u, "nomeRp") + " deixa de funcionar e a pessoa é desconectada.", "Gerar senha", () -> gerarSenha(u)));
      s.setContentDescription("Nova senha para " + Tela.pessoa(u));
      l.addView(s, tela.medida(CHEIO, CABE, 0, 10));
    }
    return l;
  }
  private void gerarSenha(JSONObject u) {
    // A senha só aparece uma vez: girar o celular fecharia o aviso e ela se perderia.
    tela.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_LOCKED);
    central.api("POST", "/api/usuarios/" + u.optLong("id") + "/senha-temporaria", new JSONObject(), r -> {
      if (fechada()) return;
      String senha = r.optString("senhaTemporaria");
      LinearLayout l = tela.caixa(LinearLayout.VERTICAL);
      l.setPadding(tela.dp(24), tela.dp(8), tela.dp(24), 0);
      l.addView(tela.texto("Envie esta senha para " + Central.texto(u, "nomeRp") + ". Ela só aparece agora e precisa ser trocada no primeiro acesso.", 15, Tela.TEXTO));
      l.addView(codigo(senha), tela.medida(CHEIO, CABE, 0, 14));
      l.addView(tela.botao("Copiar senha", true, () -> copiar(senha, true)), tela.medida(CHEIO, CABE, 0, 14));
      new AlertDialog.Builder(tela)
          .setTitle("Senha temporária")
          .setView(l)
          .setCancelable(false) // um toque fora não pode apagar a senha
          .setPositiveButton("Pronto", null)
          .setOnDismissListener(d -> soltarGiro())
          .show();
    }, e -> {
      soltarGiro();
      avisar(e.getMessage());
    });
  }
  private void soltarGiro() {
    tela.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
  }

  // ------------------------------------------------------------ Convites
  private int horas = 2;
  private long patente;
  private void novoConvite(LinearLayout l) {
    l.addView(tela.secao("Novo convite"));
    Button[] b = new Button[2];
    b[0] = tela.botao("Vale por: " + NOMES_HORAS[horas], false, () -> escolher("Vale por", NOMES_HORAS, horas, n -> {
      horas = n;
      b[0].setText("Vale por: " + NOMES_HORAS[n]);
    }));
    l.addView(b[0], tela.medida(CHEIO, CABE, 0, 6));
    b[1] = tela.botao("Entra com a patente: Sem patente", false, () -> {
      String[] nomes = new String[patentes.size() + 1];
      nomes[0] = "Sem patente";
      int marcada = 0;
      List<JSONObject> opcoes = patentes;
      for (int i = 0; i < opcoes.size(); i++) {
        nomes[i + 1] = opcoes.get(i).optString("nome");
        if (opcoes.get(i).optLong("id") == patente) marcada = i + 1;
      }
      escolher("Entra com a patente", nomes, marcada, n -> {
        patente = n == 0 ? 0 : opcoes.get(n - 1).optLong("id");
        b[1].setText("Entra com a patente: " + nomes[n]);
      });
    });
    l.addView(b[1], tela.medida(CHEIO, CABE, 0, 8));
    EditText usos = tela.campo(l, "Quantas pessoas podem usar", "1", "", InputType.TYPE_CLASS_NUMBER);
    tela.enviar(l, "Gerar convite", falhou -> {
      int n;
      try {
        n = Integer.parseInt(usos.getText().toString().trim());
      } catch (NumberFormatException e) {
        falhou.accept("Informe quantas pessoas podem usar, de 1 a 500.");
        return;
      }
      JSONObject d = Central.obj("validadeHoras", HORAS[horas], "limiteUsos", n, "patenteId", patente == 0 ? JSONObject.NULL : (Object) patente);
      central.api("POST", "/api/corps/" + corp + "/convites", d, r -> {
        falhou.accept(""); // libera o botão de novo
        copiar(r.optString("codigo"), false);
        carregar();
      }, e -> falhou.accept(e.getMessage()));
    });
    l.addView(tela.secao("Convites"));
  }
  private void pintarConvites(List<JSONObject> convites) {
    lista.removeAllViews();
    if (convites.isEmpty()) lista.addView(nota("Nenhum convite ainda. Gere um acima e envie o código para quem vai entrar."));
    for (JSONObject c : convites) {
      String cod = c.optString("codigo");
      String s = c.optBoolean("revogado") ? "Cancelado" : c.optLong("expiraEm") < System.currentTimeMillis() ? "Vencido"
          : c.optInt("usos") >= c.optInt("limiteUsos") ? "Esgotado" : "Ativo";
      boolean ativo = s.equals("Ativo");
      LinearLayout l = cartao();
      if (!ativo) l.setAlpha(0.6f);
      l.addView(codigo(cod));
      l.addView(tela.texto(s + " · " + c.optInt("usos") + " de " + c.optInt("limiteUsos") + " usos", 14, ativo ? Tela.RX : Tela.APAGADO), tela.medida(CHEIO, CABE, 0, 4));
      l.addView(tela.texto("Vale até " + dataHora(c.optLong("expiraEm")), 13, Tela.APAGADO));
      if (ativo) {
        LinearLayout b = tela.caixa(LinearLayout.HORIZONTAL);
        Button copiar = tela.botao("Copiar", false, () -> copiar(cod, false));
        copiar.setContentDescription("Copiar o convite " + cod);
        b.addView(copiar, tela.medida(0, CABE, 1, 0));
        Button cancelar = tela.botao("Cancelar convite", false, () -> confirmar("Cancelar convite?",
            "O código " + cod + " deixa de funcionar. Quem já entrou continua na corporação.", "Cancelar convite",
            () -> central.api("POST", "/api/convites/" + c.optLong("id") + "/revogar", new JSONObject(), r -> carregar(), e -> avisar(e.getMessage()))));
        cancelar.setTextColor(Tela.PERIGO);
        LinearLayout.LayoutParams p = tela.medida(0, CABE, 1, 0);
        p.leftMargin = tela.dp(8);
        b.addView(cancelar, p);
        l.addView(b, tela.medida(CHEIO, CABE, 0, 10));
      }
      lista.addView(l, tela.medida(CHEIO, CABE, 0, 8));
    }
  }

  // ------------------------------------------------------------ Peças
  private String nomePatente(long id) {
    for (JSONObject p : patentes) if (p.optLong("id") == id) return p.optString("nome");
    return "Sem patente";
  }
  private static String dataHora(long ms) {
    return DateFormat.getDateTimeInstance(DateFormat.SHORT, DateFormat.SHORT, new Locale("pt", "BR")).format(new Date(ms));
  }
  private LinearLayout cartao() {
    LinearLayout l = tela.caixa(LinearLayout.VERTICAL);
    l.setBackground(Tela.fundo(tela, Tela.PAINEL, 10, Tela.LINHA));
    l.setPadding(tela.dp(14), tela.dp(12), tela.dp(14), tela.dp(12));
    return l;
  }
  private TextView nota(String t) {
    return tela.texto(t, 14, Tela.APAGADO);
  }
  private TextView negrito(String t, float tam) {
    TextView v = tela.texto(t, tam, Tela.TEXTO);
    v.setTypeface(Typeface.DEFAULT_BOLD);
    return v;
  }
  private TextView codigo(String t) {
    TextView v = tela.texto(t, 20, Tela.TEXTO);
    v.setTypeface(Typeface.MONOSPACE, Typeface.BOLD);
    v.setGravity(Gravity.START);
    v.setTextIsSelectable(true);
    return v;
  }
  /** Se a tela já fechou, abrir um aviso nela derruba o app. */
  private boolean fechada() {
    return tela.isFinishing() || tela.isDestroyed();
  }
  private void avisar(String t) {
    Toast.makeText(tela.getApplicationContext(), t, Toast.LENGTH_LONG).show();
  }
  private void copiar(String t, boolean secreto) {
    ClipData d = ClipData.newPlainText("Rádio RP", t);
    if (secreto) {
      PersistableBundle b = new PersistableBundle();
      b.putBoolean("android.content.extra.IS_SENSITIVE", true); // Android 13+: não mostra a senha na prévia
      d.getDescription().setExtras(b);
    }
    tela.getSystemService(ClipboardManager.class).setPrimaryClip(d);
    avisar(secreto ? "Senha copiada." : "Código copiado: " + t);
  }
  private void escolher(String titulo, String[] nomes, int marcado, IntConsumer f) {
    new AlertDialog.Builder(tela).setTitle(titulo).setSingleChoiceItems(nomes, marcado, (d, n) -> {
      f.accept(n);
      d.dismiss();
    }).show();
  }
  private void confirmar(String titulo, String texto, String botao, Runnable f) {
    new AlertDialog.Builder(tela).setTitle(titulo).setMessage(texto).setPositiveButton(botao, (d, n) -> f.run()).setNegativeButton("Voltar", null).show();
  }
}
