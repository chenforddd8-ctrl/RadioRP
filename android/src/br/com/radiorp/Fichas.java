package br.com.radiorp;

import android.app.AlertDialog;
import android.content.pm.ActivityInfo;
import android.graphics.Typeface;
import android.text.InputType;
import android.view.View;
import android.view.WindowManager;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import java.text.DateFormat;
import java.text.NumberFormat;
import java.util.Arrays;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import org.json.JSONObject;

/**
 * Fichas criminais, prisões e multas, que ficam no bot do Discord. O app só fala com o nosso servidor, e é ele que
 * fala com o bot. É a versão Android de apps/desktop/src/renderer/Fichas.tsx: mudou em um, mude no outro.
 */
final class Fichas {
  private static final int CHEIO = LinearLayout.LayoutParams.MATCH_PARENT, CABE = LinearLayout.LayoutParams.WRAP_CONTENT;
  private static final Locale BR = new Locale("pt", "BR");
  /** Nestes erros não dá para saber se o bot chegou a registrar. */
  private static final List<String> INCERTOS = Arrays.asList("REDE", "ERRO", "BOT_FORA", "BOT_ERRO", "BOT_FORMATO");

  private final Tela tela;
  private final Central central;
  private final String onde;
  private final String id; // vazio: a tela de busca
  private final String busca;
  private LinearLayout corpo;

  /** Onde: "fichas", "fichas:b:joão" (busca) ou "fichas:f:123:joão" (ficha aberta a partir da busca). */
  Fichas(Tela tela, Central central, String onde) {
    this.tela = tela;
    this.central = central;
    this.onde = onde;
    String[] p = onde.split(":", 4);
    if (onde.startsWith("fichas:f:") && p.length == 4) {
      id = p[2];
      busca = p[3];
    } else {
      id = "";
      busca = onde.startsWith("fichas:b:") ? onde.substring(9) : "";
    }
  }

  static boolean podeAbrir(JSONObject eu) {
    return eu != null && eu.optBoolean("fichas");
  }
  private String telaBusca() {
    return busca.isEmpty() ? "fichas" : "fichas:b:" + busca;
  }
  /** Para onde vai o botão de voltar: busca ou rádio. */
  String voltar() {
    return id.isEmpty() ? "" : telaBusca();
  }

  View montar() {
    LinearLayout l = tela.caixa(LinearLayout.VERTICAL);
    l.addView(tela.botao(id.isEmpty() ? "Voltar para o rádio" : "Voltar para a busca", false, () -> tela.irPara(voltar())), tela.medida(CHEIO, CABE, 0, 0));
    if (id.isEmpty()) {
      l.addView(tela.titulo("Fichas"), tela.medida(CHEIO, CABE, 0, 18));
      EditText e = tela.campo(l, "Nome ou documento do cidadão", busca, "", Tela.NORMAL);
      tela.enviar(l, "Buscar", falhou -> {
        String t = e.getText().toString().trim();
        if (t.length() < 2) falhou.accept("Escreva pelo menos 2 letras.");
        else tela.abrir("fichas:b:" + t);
      });
    }
    corpo = tela.caixa(LinearLayout.VERTICAL);
    l.addView(corpo, tela.medida(CHEIO, CABE, 0, 12));
    carregar();
    return tela.pagina(l);
  }

  private void carregar() {
    corpo.removeAllViews();
    if (id.isEmpty() && busca.isEmpty()) {
      corpo.addView(nota("As fichas, prisões e multas são as mesmas do Discord. Cada ficha aberta fica no registro, com o seu nome."));
      return;
    }
    corpo.addView(nota("Carregando…"));
    if (id.isEmpty()) central.api("GET", "/api/fichas?busca=" + android.net.Uri.encode(busca), null, r -> pintarBusca(Central.objetos(r, "lista")), this::falhou);
    else central.api("GET", "/api/fichas/" + id, null, this::pintarFicha, this::falhou);
  }
  private void falhou(Http.Erro e) {
    corpo.removeAllViews();
    corpo.addView(tela.texto(e.getMessage(), 15, Tela.PERIGO), tela.medida(CHEIO, CABE, 0, 8));
    corpo.addView(tela.botao("Tentar de novo", false, this::carregar), tela.medida(CHEIO, CABE, 0, 12));
  }

  private void pintarBusca(List<JSONObject> achados) {
    corpo.removeAllViews();
    if (achados.isEmpty()) corpo.addView(nota("Ninguém encontrado. Confira o nome ou o documento."));
    for (JSONObject c : achados) {
      String doc = Central.texto(c, "documento");
      String t = c.optString("nome") + (doc.isEmpty() ? "" : " · " + doc) + (c.optBoolean("procurado") ? " · PROCURADO" : "");
      corpo.addView(tela.botao(t, false, () -> tela.irPara("fichas:f:" + c.optString("id") + ":" + busca)), tela.medida(CHEIO, CABE, 0, 8));
    }
  }

  private void pintarFicha(JSONObject f) {
    corpo.removeAllViews();
    JSONObject c = f.optJSONObject("cidadao");
    if (c == null) return;
    corpo.addView(tela.titulo(c.optString("nome")));
    String doc = Central.texto(c, "documento");
    if (!doc.isEmpty()) corpo.addView(nota(doc));
    if (c.optBoolean("procurado")) corpo.addView(negrito("PROCURADO", Tela.PERIGO), tela.medida(CHEIO, CABE, 0, 4));

    LinearLayout b = tela.caixa(LinearLayout.HORIZONTAL);
    b.addView(tela.botao("Prender", true, () -> lancar(c, true)), tela.medida(0, CABE, 1, 0));
    LinearLayout.LayoutParams p = tela.medida(0, CABE, 1, 0);
    p.leftMargin = tela.dp(8);
    b.addView(tela.botao("Multar", true, () -> lancar(c, false)), p);
    corpo.addView(b, tela.medida(CHEIO, CABE, 0, 16));

    List<JSONObject> prisoes = Central.objetos(f, "prisoes"), multas = Central.objetos(f, "multas");
    corpo.addView(tela.secao("Prisões (" + prisoes.size() + ")"));
    if (prisoes.isEmpty()) corpo.addView(nota("Nenhuma prisão."));
    for (JSONObject x : prisoes) corpo.addView(cartao(x, meses(x.optLong("meses"))), tela.medida(CHEIO, CABE, 0, 8));
    corpo.addView(tela.secao("Multas (" + multas.size() + ")"));
    if (multas.isEmpty()) corpo.addView(nota("Nenhuma multa."));
    for (JSONObject x : multas)
      corpo.addView(cartao(x, dinheiro(x.optDouble("valor")) + (x.isNull("paga") ? "" : x.optBoolean("paga") ? " · paga" : " · em aberto")), tela.medida(CHEIO, CABE, 0, 8));
  }
  private View cartao(JSONObject x, String medida) {
    LinearLayout l = tela.caixa(LinearLayout.VERTICAL);
    l.setBackground(Tela.fundo(tela, Tela.PAINEL, 10, Tela.LINHA));
    l.setPadding(tela.dp(14), tela.dp(12), tela.dp(14), tela.dp(12));
    l.addView(negrito(medida, Tela.TEXTO));
    String motivo = Central.texto(x, "motivo"), oficial = Central.texto(x, "oficial");
    if (!motivo.isEmpty()) l.addView(tela.texto(motivo, 15, Tela.TEXTO), tela.medida(CHEIO, CABE, 0, 2));
    String quando = DateFormat.getDateTimeInstance(DateFormat.SHORT, DateFormat.SHORT, BR).format(new Date(x.optLong("em")));
    l.addView(nota(quando + (oficial.isEmpty() ? "" : " · " + oficial)), tela.medida(CHEIO, CABE, 0, 4));
    return l;
  }

  /** Prender ou multar. O mesmo "pedido" vale até a janela fechar: enviar de novo não repete o registro. */
  private void lancar(JSONObject cidadao, boolean prisao) {
    String pedido = UUID.randomUUID().toString();
    LinearLayout l = tela.caixa(LinearLayout.VERTICAL);
    l.setPadding(tela.dp(24), 0, tela.dp(24), tela.dp(8));
    EditText motivo = tela.campo(l, "Motivo", "", "", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
    EditText medida = tela.campo(l, prisao ? "Meses de prisão" : "Valor da multa", "", "", InputType.TYPE_CLASS_NUMBER);
    ScrollView rola = new ScrollView(tela);
    rola.addView(l);
    // Girar o celular fecharia a janela e perderia o que foi escrito.
    tela.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_LOCKED);
    AlertDialog janela = new AlertDialog.Builder(tela)
        .setTitle((prisao ? "Prender " : "Multar ") + cidadao.optString("nome"))
        .setView(rola)
        .setCancelable(false)
        .setNegativeButton("Cancelar", null)
        .setOnDismissListener(d -> {
          tela.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
          if (!fechada()) tela.recarregarSe(onde);
        })
        .create();
    tela.enviar(l, prisao ? "Registrar prisão" : "Aplicar multa", falhou -> {
      long n;
      try {
        n = Long.parseLong(medida.getText().toString().trim());
      } catch (NumberFormatException e) {
        falhou.accept(prisao ? "Informe os meses, só com números." : "Informe o valor, só com números e sem centavos.");
        return;
      }
      JSONObject d = Central.obj("pedido", pedido, "cidadaoId", id, "motivo", motivo.getText().toString().trim(), prisao ? "meses" : "valor", n);
      central.api("POST", prisao ? "/api/fichas/prisoes" : "/api/fichas/multas", d, r -> {
        Toast.makeText(tela.getApplicationContext(), prisao ? "Prisão registrada." : "Multa aplicada.", Toast.LENGTH_LONG).show();
        if (!fechada()) janela.dismiss();
      }, e -> {
        // Se o bot pode ter registrado, reenviar tem que ser igual: mudar os campos não mudaria o que já está lá.
        if (INCERTOS.contains(e.codigo)) {
          motivo.setEnabled(false);
          medida.setEnabled(false);
        }
        falhou.accept(e.getMessage());
      });
    });
    janela.show();
    if (janela.getWindow() != null) janela.getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
  }

  // ------------------------------------------------------------ Peças
  private static String meses(long n) {
    return n + (n == 1 ? " mês" : " meses");
  }
  private static String dinheiro(double v) {
    return "$ " + NumberFormat.getNumberInstance(BR).format(v);
  }
  private TextView nota(String t) {
    return tela.texto(t, 14, Tela.APAGADO);
  }
  private TextView negrito(String t, int cor) {
    TextView v = tela.texto(t, 16, cor);
    v.setTypeface(Typeface.DEFAULT_BOLD);
    return v;
  }
  /** Se a tela já fechou, mexer na janela derruba o app. */
  private boolean fechada() {
    return tela.isFinishing() || tela.isDestroyed();
  }
}
