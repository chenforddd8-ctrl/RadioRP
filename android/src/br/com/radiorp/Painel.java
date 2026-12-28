package br.com.radiorp;

import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.pm.ActivityInfo;
import android.graphics.Typeface;
import android.os.PersistableBundle;
import android.text.Editable;
import android.text.InputFilter;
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
import java.util.function.Consumer;
import java.util.function.IntConsumer;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * O painel de administração no celular: membros, convites, canais, patentes e registro, como no PC.
 * Corporações, contas novas, canais integrados e backup só existem no PC. Quem decide o que cada um pode fazer é o servidor.
 */
final class Painel {
  private static final int CHEIO = LinearLayout.LayoutParams.MATCH_PARENT, CABE = LinearLayout.LayoutParams.WRAP_CONTENT;
  private static final int[] HORAS = {1, 24, 168, 720};
  private static final String[] NOMES_HORAS = {"1 hora", "1 dia", "7 dias", "30 dias"};

  private final Tela tela;
  private final Central central;
  private final boolean geral;
  private long corp; // 0: o Administrador Geral ainda vai escolher
  private long canal; // o canal aberto, na aba "canal"
  private String aba = "membros";
  private LinearLayout lista;
  private String busca = "";
  private int pedido; // só a resposta do pedido mais novo vai para a tela
  private int visto;
  private List<JSONObject> patentes = new ArrayList<>();

  /** Onde: "painel", "painel:membros:3" (a aba e a corporação) ou "painel:canal:3:7" (as permissões do canal 7). */
  Painel(Tela tela, Central central, String onde) {
    this.tela = tela;
    this.central = central;
    geral = "geral".equals(Central.texto(central.eu, "papel"));
    corp = geral ? 0 : central.eu.optLong("corpId");
    String[] p = onde.split(":");
    if (p.length >= 3) {
      aba = p[1];
      if (geral) corp = Long.parseLong(p[2]);
      if (p.length == 4) canal = Long.parseLong(p[3]);
    }
  }

  static boolean podeAbrir(JSONObject eu) {
    String p = Central.texto(eu, "papel");
    return p.equals("geral") || p.equals("admin_corp");
  }
  /** Para onde vai o botão de voltar: canais, lista de corporações ou rádio. */
  String voltar() {
    if (canal != 0) return "painel:canais:" + corp;
    return geral && corp != 0 ? "painel" : "";
  }
  /** Alguém mudou algo, aqui ou em outro aparelho. */
  void conferir() {
    // Quem está lendo o registro antigo não volta para o começo.
    if (visto != central.painel && !lendoAntigas) carregar();
  }

  View montar() {
    LinearLayout l = tela.caixa(LinearLayout.VERTICAL);
    boolean escolher = corp == 0;
    l.addView(tela.botao(canal != 0 ? "Voltar aos canais" : voltar().isEmpty() ? "Voltar para o rádio" : "Voltar às corporações", false, () -> tela.irPara(voltar())), tela.medida(CHEIO, CABE, 0, 0));
    TextView t = tela.titulo(escolher ? "Corporações" : "Painel");
    l.addView(t, tela.medida(CHEIO, CABE, 0, 18));
    if (canal != 0) t.setText("Canal");
    else if (!escolher) {
      central.api("GET", "/api/corps", null, r -> {
        for (JSONObject c : Central.objetos(r, "lista")) if (c.optLong("id") == corp) t.setText(c.optString("nome"));
      }, e -> {});
      l.addView(lado(botaoAba("Membros", "membros"), botaoAba("Convites", "convites"), botaoAba("Canais", "canais")), tela.medida(CHEIO, CABE, 0, 14));
      l.addView(lado(botaoAba("Patentes", "patentes"), botaoAba("Registro", "registro")), tela.medida(CHEIO, CABE, 0, 8));
      switch (aba) {
        case "convites": novoConvite(l); break;
        case "canais": novoNome(l, "Novo canal", "Nome do canal", "Criar canal", "/api/canais", nome -> Central.obj("nome", nome, "corpIds", new JSONArray().put(corp), "integrado", false)); break;
        case "patentes": novoNome(l, "Nova patente", "Nome da patente", "Criar patente", "/api/corps/" + corp + "/patentes", nome -> Central.obj("nome", nome)); break;
        case "registro": filtroRegistro(l); break;
        default: campoBusca(l);
      }
    }
    titulo = t;
    lista = tela.caixa(LinearLayout.VERTICAL);
    lista.addView(nota("Carregando…"));
    l.addView(lista, tela.medida(CHEIO, CABE, 0, 8));
    if (geral && canal == 0) l.addView(nota("Corporações, contas novas, canais integrados e backup são feitos no Rádio RP do computador."), tela.medida(CHEIO, CABE, 0, 24));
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
    if (aba.equals("registro")) {
      lendoAntigas = false;
      buscar(n, caminhoRegistro(0), r -> pintarRegistro(r, true));
      return;
    }
    if (aba.equals("canais")) {
      buscar(n, base + "/canais", this::pintarCanais);
      return;
    }
    // As patentes vêm antes, porque as outras listas mostram o nome delas.
    buscar(n, base + "/patentes", p -> {
      patentes = p;
      switch (aba) {
        case "patentes": pintarPatentes(p); break;
        case "convites": buscar(n, base + "/convites", this::pintarConvites); break;
        case "canal":
          buscar(n, base + "/membros", m -> {
            membros = m;
            buscar(n, base + "/canais", this::pintarCanal);
          });
          break;
        default: buscar(n, base + "/membros", this::pintarMembros);
      }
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
      l.addView(lado(descrito("Editar " + Tela.pessoa(u), tela.botao("Editar", false, () -> editarMembro(u))),
          descrito("Mais opções de " + Tela.pessoa(u), tela.botao("Mais opções", false, () -> opcoesMembro(u, suspenso)))), tela.medida(CHEIO, CABE, 0, 10));
    } else if (u.optLong("id") == central.euId()) {
      l.addView(descrito("Editar " + Tela.pessoa(u), tela.botao("Editar", false, () -> editarMembro(u))), tela.medida(CHEIO, CABE, 0, 10));
    }
    return l;
  }
  private void opcoesMembro(JSONObject u, boolean suspenso) {
    String nome = Central.texto(u, "nomeRp"), caminho = "/api/usuarios/" + u.optLong("id");
    Opcoes o = new Opcoes(Tela.pessoa(u));
    o.por("Nova senha", false, () -> confirmar("Gerar senha temporária?", "A senha atual de " + nome + " deixa de funcionar e a pessoa é desconectada.", "Gerar senha", () -> gerarSenha(u)));
    if (suspenso) o.por("Reativar", false, () -> mandar("PATCH", caminho, Central.obj("suspenso", false)));
    else o.por("Suspender", false, () -> confirmar("Suspender " + nome + "?", "A pessoa é desconectada na hora e não consegue entrar até você reativar.", "Suspender",
        () -> mandar("PATCH", caminho, Central.obj("suspenso", true))));
    o.por("Remover da corporação", false, () -> confirmar("Remover " + nome + " da corporação?",
        "A pessoa perde o áudio e os canais na hora. A conta continua existindo e pode voltar com um novo convite.", "Remover", () -> mandar("POST", caminho + "/remover", new JSONObject())));
    o.mostrar();
  }
  private void editarMembro(JSONObject u) {
    LinearLayout l = tela.caixa(LinearLayout.VERTICAL);
    EditText nome = limitado(tela.campo(l, "Nome de RP", Central.texto(u, "nomeRp"), "", Tela.NOME), 40);
    EditText ident = limitado(tela.campo(l, "Identificação", Central.texto(u, "ident"), "", Tela.MAIUSCULO), 16);
    long[] pat = {u.optLong("patenteId")};
    l.addView(botaoPatente("Patente: ", pat), tela.medida(CHEIO, CABE, 0, 14));
    formulario("Editar " + Tela.pessoa(u), l, "Salvar", (fechar, falhou) -> central.api("PATCH", "/api/usuarios/" + u.optLong("id"),
        Central.obj("nomeRp", nome.getText().toString().trim(), "ident", ident.getText().toString().trim(), "patenteId", ouNulo(pat[0])), r -> fechar.run(), e -> falhou.accept(e.getMessage())));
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
  private final long[] patente = {0};
  private void novoConvite(LinearLayout l) {
    l.addView(tela.secao("Novo convite"));
    Button[] b = new Button[1];
    b[0] = tela.botao("Vale por: " + NOMES_HORAS[horas], false, () -> escolher("Vale por", NOMES_HORAS, horas, n -> {
      horas = n;
      b[0].setText("Vale por: " + NOMES_HORAS[n]);
    }));
    l.addView(b[0], tela.medida(CHEIO, CABE, 0, 6));
    l.addView(botaoPatente("Entra com a patente: ", patente), tela.medida(CHEIO, CABE, 0, 8));
    EditText usos = tela.campo(l, "Quantas pessoas podem usar", "1", "", InputType.TYPE_CLASS_NUMBER);
    tela.enviar(l, "Gerar convite", falhou -> {
      int n;
      try {
        n = Integer.parseInt(usos.getText().toString().trim());
      } catch (NumberFormatException e) {
        falhou.accept("Informe quantas pessoas podem usar, de 1 a 500.");
        return;
      }
      JSONObject d = Central.obj("validadeHoras", HORAS[horas], "limiteUsos", n, "patenteId", ouNulo(patente[0]));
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

  // ------------------------------------------------------------ Canais
  private static final String[] NIVEIS = {"Ouvir e falar", "Só ouvir", "Sem acesso"};
  private static int nivelDe(JSONObject r) {
    return r.optBoolean("falar") ? 0 : r.optBoolean("ouvir") ? 1 : 2;
  }
  private void pintarCanais(List<JSONObject> canais) {
    lista.removeAllViews();
    lista.addView(nota("Todos os membros começam podendo ouvir e falar. Toque em Permissões para limitar."));
    if (canais.isEmpty()) lista.addView(nota("Nenhum canal ainda. Crie o primeiro acima."), tela.medida(CHEIO, CABE, 0, 12));
    for (JSONObject c : canais) {
      String nome = c.optString("nome");
      LinearLayout l = cartao();
      l.addView(negrito(nome, 16));
      if (c.optBoolean("integrado")) l.addView(tela.texto("Integrado com outras corporações. Só o Administrador Geral muda, pelo computador.", 13, Tela.APAGADO));
      else l.addView(lado(descrito("Permissões de " + nome, tela.botao("Permissões", false, () -> tela.irPara("painel:canal:" + corp + ":" + c.optLong("id")))),
          descrito("Mais opções de " + nome, tela.botao("Mais opções", false, () -> opcoesCanal(c)))), tela.medida(CHEIO, CABE, 0, 10));
      lista.addView(l, tela.medida(CHEIO, CABE, 0, 8));
    }
  }
  private void opcoesCanal(JSONObject c) {
    String nome = c.optString("nome"), caminho = "/api/canais/" + c.optLong("id");
    Opcoes o = new Opcoes(nome);
    o.por("Renomear", false, () -> renomear("Renomear canal", nome, caminho));
    o.por("Excluir", false, () -> confirmar("Excluir o canal " + nome + "?", "Quem estiver nele sai na hora. Não dá para desfazer.", "Excluir canal", () -> mandar("DELETE", caminho, null)));
    o.mostrar();
  }
  private void pintarCanal(List<JSONObject> canais) {
    JSONObject c = null;
    for (JSONObject x : canais) if (x.optLong("id") == canal) c = x;
    lista.removeAllViews();
    if (c == null || c.optBoolean("integrado")) {
      lista.addView(nota("Este canal não existe mais. Volte aos canais."));
      return;
    }
    titulo.setText(c.optString("nome"));
    List<JSONObject> regras = Central.objetos(c, "regras");
    JSONObject todos = Central.obj("corpId", corp, "patenteId", JSONObject.NULL, "usuarioId", JSONObject.NULL, "ouvir", false, "falar", false);
    List<JSONObject> excecoes = new ArrayList<>();
    for (JSONObject r : regras) {
      if (r.optLong("patenteId") == 0 && r.optLong("usuarioId") == 0) todos = r;
      else excecoes.add(r);
    }
    lista.addView(negrito("Quem pode usar", 17));
    lista.addView(nota("Toque para mudar; vale na hora. A regra mais específica vence: pessoa, depois patente, depois todos. Administradores da corporação sempre usam os canais dela."), tela.medida(CHEIO, CABE, 0, 4));
    lista.addView(botaoRegra("Todos os membros", todos, regras, false), tela.medida(CHEIO, CABE, 0, 14));
    if (!excecoes.isEmpty()) lista.addView(tela.secao("Exceções"));
    for (JSONObject r : excecoes) lista.addView(botaoRegra(nomeRegra(r), r, regras, true), tela.medida(CHEIO, CABE, 0, 8));
    lista.addView(tela.botao("Adicionar exceção", true, () -> novaExcecao(regras)), tela.medida(CHEIO, CABE, 0, 18));
  }
  private String nomeRegra(JSONObject r) {
    if (r.optLong("patenteId") != 0) return "Patente " + nomePatente(r.optLong("patenteId"));
    for (JSONObject m : membros) if (m.optLong("id") == r.optLong("usuarioId")) return Tela.pessoa(m);
    return "Pessoa";
  }
  private Button botaoRegra(String nome, JSONObject r, List<JSONObject> regras, boolean tirar) {
    return tela.botao(nome + ": " + NIVEIS[nivelDe(r)], false, () -> escolherNivel(nome, r, regras, tirar));
  }
  private void escolherNivel(String nome, JSONObject r, List<JSONObject> regras, boolean tirar) {
    Opcoes o = new Opcoes(nome);
    for (int i = 0; i < NIVEIS.length; i++) {
      int n = i;
      o.por(NIVEIS[i], regras.contains(r) && nivelDe(r) == i, () -> gravarRegras(regras, r,
          Central.obj("corpId", corp, "patenteId", ouNulo(r.optLong("patenteId")), "usuarioId", ouNulo(r.optLong("usuarioId")), "ouvir", n < 2, "falar", n == 0)));
    }
    if (tirar) o.por("Tirar esta exceção", false, () -> gravarRegras(regras, r, null));
    o.mostrar();
  }
  private void gravarRegras(List<JSONObject> regras, JSONObject velha, JSONObject nova) {
    JSONArray a = new JSONArray();
    for (JSONObject r : regras) if (r != velha) a.put(r);
    if (nova != null) a.put(nova);
    mandar("PATCH", "/api/canais/" + canal, Central.obj("regras", a));
  }
  private void novaExcecao(List<JSONObject> regras) {
    List<String> nomes = new ArrayList<>();
    List<JSONObject> novas = new ArrayList<>();
    for (JSONObject p : patentes) candidata(regras, novas, nomes, "patenteId", p.optLong("id"));
    for (JSONObject m : membros) candidata(regras, novas, nomes, "usuarioId", m.optLong("id"));
    if (novas.isEmpty()) {
      avisar("Não há mais patentes nem pessoas para adicionar.");
      return;
    }
    new AlertDialog.Builder(tela).setTitle("Exceção para quem?")
        .setItems(nomes.toArray(new String[0]), (d, n) -> escolherNivel(nomes.get(n), novas.get(n), regras, false))
        .setNegativeButton("Voltar", null).show();
  }
  private void candidata(List<JSONObject> regras, List<JSONObject> novas, List<String> nomes, String tipo, long id) {
    for (JSONObject r : regras) if (r.optLong(tipo) == id) return;
    JSONObject r = Central.obj(tipo, id);
    novas.add(r);
    nomes.add(nomeRegra(r));
  }

  // ------------------------------------------------------------ Patentes
  private boolean movendo;
  private void pintarPatentes(List<JSONObject> l) {
    movendo = false;
    lista.removeAllViews();
    if (l.isEmpty()) lista.addView(nota("Nenhuma patente ainda. Crie a primeira acima, por exemplo \"Capitão\"."));
    else lista.addView(nota("Da mais alta para a mais baixa. Use as setas para mudar a ordem."));
    for (int i = 0; i < l.size(); i++) {
      int n = i;
      JSONObject p = l.get(i);
      String nome = p.optString("nome"), caminho = "/api/patentes/" + p.optLong("id");
      LinearLayout c = cartao();
      c.addView(negrito(nome, 16));
      Button sobe = descrito("Subir " + nome, tela.botao("▲", false, () -> mover(l, n, -1)));
      Button desce = descrito("Descer " + nome, tela.botao("▼", false, () -> mover(l, n, 1)));
      desligar(sobe, i == 0);
      desligar(desce, i == l.size() - 1);
      c.addView(lado(sobe, desce, descrito("Mais opções de " + nome, tela.botao("Opções", false, () -> {
        Opcoes o = new Opcoes(nome);
        o.por("Renomear", false, () -> renomear("Renomear patente", nome, caminho));
        o.por("Excluir", false, () -> confirmar("Excluir a patente " + nome + "?", "Quem tem esta patente fica sem patente, e as permissões de canal ligadas a ela somem.", "Excluir patente",
            () -> mandar("DELETE", caminho, null)));
        o.mostrar();
      }))), tela.medida(CHEIO, CABE, 0, 10));
      lista.addView(c, tela.medida(CHEIO, CABE, 0, 8));
    }
  }
  private static void desligar(Button b, boolean sim) {
    b.setEnabled(!sim);
    b.setAlpha(sim ? 0.4f : 1);
  }
  private void mover(List<JSONObject> l, int i, int d) {
    if (movendo) return; // a lista na tela ainda é a antiga
    movendo = true;
    List<JSONObject> nova = new ArrayList<>(l);
    java.util.Collections.swap(nova, i, i + d);
    JSONArray ids = new JSONArray();
    for (JSONObject p : nova) ids.put(p.optLong("id"));
    mandar("PUT", "/api/corps/" + corp + "/patentes/ordem", Central.obj("ids", ids));
  }

  // ------------------------------------------------------------ Registro
  private static final String[] FILTROS = {"tudo", "prisoes", "multas", "fichas", "emergencias", "painel"};
  private static final String[] NOMES_FILTROS = {"Tudo", "Prisões", "Multas", "Fichas abertas", "Emergências", "Contas, convites e painéis"};
  private int filtro;
  private boolean lendoAntigas;
  private void filtroRegistro(LinearLayout l) {
    EditText e = limitado(tela.campo(l, "Buscar por quem fez, em quem ou motivo", "", "", Tela.NORMAL), 60);
    Button[] b = new Button[1];
    b[0] = tela.botao("Mostrar: " + NOMES_FILTROS[filtro], false, () -> escolher("Mostrar", NOMES_FILTROS, filtro, n -> {
      filtro = n;
      b[0].setText("Mostrar: " + NOMES_FILTROS[n]);
      busca = e.getText().toString().trim();
      carregar();
    }));
    l.addView(b[0], tela.medida(CHEIO, CABE, 0, 8));
    l.addView(tela.botao("Buscar", true, () -> {
      busca = e.getText().toString().trim();
      carregar();
    }), tela.medida(CHEIO, CABE, 0, 8));
  }
  private String caminhoRegistro(long antes) {
    return "/api/corps/" + corp + "/registro?tipo=" + FILTROS[filtro] + "&busca=" + android.net.Uri.encode(busca) + (antes == 0 ? "" : "&antes=" + antes);
  }
  private void pintarRegistro(List<JSONObject> l, boolean primeira) {
    if (primeira) {
      lista.removeAllViews();
      if (l.isEmpty()) lista.addView(nota(filtro == 0 && busca.isEmpty() ? "Nada registrado ainda." : "Nada encontrado. Mude a busca ou o filtro."));
    }
    for (JSONObject r : l) {
      LinearLayout c = cartao();
      c.addView(negrito(r.optString("acao"), 15));
      String alvo = Central.texto(r, "alvo"), detalhes = Central.texto(r, "detalhes");
      if (!alvo.isEmpty()) c.addView(tela.texto(alvo, 14, Tela.TEXTO));
      if (!detalhes.isEmpty()) c.addView(tela.texto(detalhes, 13, Tela.APAGADO));
      c.addView(tela.texto("Por " + Central.texto(r, "autor") + " · " + dataHora(r.optLong("em")), 13, Tela.APAGADO), tela.medida(CHEIO, CABE, 0, 4));
      lista.addView(c, tela.medida(CHEIO, CABE, 0, 8));
    }
    if (l.size() < 100) return;
    Button[] b = new Button[1];
    b[0] = tela.botao("Mostrar mais antigas", false, () -> {
      b[0].setEnabled(false);
      lendoAntigas = true;
      int n = pedido;
      central.api("GET", caminhoRegistro(l.get(l.size() - 1).optLong("id")), null, r -> {
        if (n != pedido) return;
        lista.removeView(b[0]);
        pintarRegistro(Central.objetos(r, "lista"), false);
      }, e -> {
        b[0].setEnabled(true);
        avisar(e.getMessage());
      });
    });
    lista.addView(b[0], tela.medida(CHEIO, CABE, 0, 12));
  }

  // ------------------------------------------------------------ Peças
  private TextView titulo;
  private Button botaoAba(String nome, String qual) {
    return tela.botao(nome, aba.equals(qual), () -> tela.irPara("painel:" + qual + ":" + corp));
  }
  /** Botões lado a lado, do mesmo tamanho. */
  private LinearLayout lado(Button... botoes) {
    LinearLayout l = tela.caixa(LinearLayout.HORIZONTAL);
    for (int i = 0; i < botoes.length; i++) {
      botoes[i].setPadding(tela.dp(4), 0, tela.dp(4), 0);
      LinearLayout.LayoutParams p = tela.medida(0, CABE, 1, 0);
      if (i > 0) p.leftMargin = tela.dp(8);
      l.addView(botoes[i], p);
    }
    return l;
  }
  private static Button descrito(String descricao, Button b) {
    b.setContentDescription(descricao);
    return b;
  }
  private static EditText limitado(EditText e, int letras) {
    e.setFilters(new InputFilter[] {new InputFilter.LengthFilter(letras)});
    return e;
  }
  private static Object ouNulo(long id) {
    return id == 0 ? JSONObject.NULL : (Object) id;
  }
  private Button botaoPatente(String rotulo, long[] escolhida) {
    Button[] b = new Button[1];
    b[0] = tela.botao(rotulo + nomePatente(escolhida[0]), false, () -> {
      List<JSONObject> opcoes = patentes;
      String[] nomes = new String[opcoes.size() + 1];
      nomes[0] = "Sem patente";
      int marcada = 0;
      for (int i = 0; i < opcoes.size(); i++) {
        nomes[i + 1] = opcoes.get(i).optString("nome");
        if (opcoes.get(i).optLong("id") == escolhida[0]) marcada = i + 1;
      }
      escolher("Patente", nomes, marcada, n -> {
        escolhida[0] = n == 0 ? 0 : opcoes.get(n - 1).optLong("id");
        b[0].setText(rotulo + nomes[n]);
      });
    });
    return b[0];
  }
  /** Campo no alto da página que cria um canal ou uma patente. */
  private void novoNome(LinearLayout l, String secao, String rotulo, String botao, String caminho, java.util.function.Function<String, JSONObject> dados) {
    l.addView(tela.secao(secao));
    EditText e = limitado(tela.campo(l, rotulo, "", "", Tela.NOME), 40);
    tela.enviar(l, botao, falhou -> central.api("POST", caminho, dados.apply(e.getText().toString().trim()), r -> {
      falhou.accept(""); // libera o botão de novo
      e.setText("");
      carregar();
    }, x -> falhou.accept(x.getMessage())));
  }
  private void renomear(String titulo, String nome, String caminho) {
    LinearLayout l = tela.caixa(LinearLayout.VERTICAL);
    EditText e = limitado(tela.campo(l, "Nome", nome, "", Tela.NOME), 40);
    formulario(titulo, l, "Salvar", (fechar, falhou) -> central.api("PATCH", caminho, Central.obj("nome", e.getText().toString().trim()), r -> fechar.run(), x -> falhou.accept(x.getMessage())));
  }
  private interface Envio {
    void enviar(Runnable fechar, Consumer<String> falhou);
  }
  /** Janela com campos. Se o servidor recusar, ela continua aberta com o motivo. */
  private void formulario(String titulo, LinearLayout l, String botao, Envio f) {
    AlertDialog[] j = new AlertDialog[1];
    tela.enviar(l, botao, falhou -> f.enviar(() -> {
      if (!fechada()) j[0].dismiss();
      carregar();
    }, falhou));
    l.setPadding(tela.dp(24), 0, tela.dp(24), tela.dp(8));
    android.widget.ScrollView s = new android.widget.ScrollView(tela);
    s.addView(l);
    j[0] = new AlertDialog.Builder(tela).setTitle(titulo).setView(s).setNegativeButton("Voltar", null).show();
  }
  /** Muda algo no servidor e mostra a lista nova. */
  private void mandar(String metodo, String caminho, JSONObject corpo) {
    central.api(metodo, caminho, corpo, r -> carregar(), e -> {
      avisar(e.getMessage());
      carregar();
    });
  }
  /** Janela com uma lista de botões; qualquer um fecha a janela. */
  private final class Opcoes {
    private final LinearLayout l = tela.caixa(LinearLayout.VERTICAL);
    private final String titulo;
    private AlertDialog janela;

    Opcoes(String titulo) {
      this.titulo = titulo;
      l.setPadding(tela.dp(24), tela.dp(8), tela.dp(24), 0);
    }
    void por(String nome, boolean marcado, Runnable f) {
      l.addView(tela.botao(nome, marcado, () -> {
        janela.dismiss();
        f.run();
      }), tela.medida(CHEIO, CABE, 0, 8));
    }
    void mostrar() {
      android.widget.ScrollView s = new android.widget.ScrollView(tela); // celular deitado ou letra grande
      s.addView(l);
      janela = new AlertDialog.Builder(tela).setTitle(titulo).setView(s).setNegativeButton("Voltar", null).show();
    }
  }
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
