package br.com.radiorp;

import android.accessibilityservice.AccessibilityServiceInfo;
import android.app.Activity;
import android.app.Instrumentation;
import android.app.UiAutomation;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Rect;
import android.os.Bundle;
import android.os.ParcelFileDescriptor;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.util.function.BooleanSupplier;
import org.json.JSONObject;

/**
 * Usa o app em um celular virtual, com o servidor no computador e uma pessoa no "PC" que repete tudo o que ouve.
 * Só entra no APK de teste. Veja celular.mjs.
 */
public final class Prova extends Instrumentation {
  private final StringBuilder relato = new StringBuilder();
  private Central c;
  private UiAutomation ui;

  @Override
  public void onCreate(Bundle b) {
    super.onCreate(b);
    start();
  }

  @Override
  public void onStart() {
    Bundle r = new Bundle();
    int codigo = Activity.RESULT_OK;
    try {
      provar();
      relato.append("TUDO CERTO\n");
    } catch (Throwable e) {
      codigo = Activity.RESULT_CANCELED;
      relato.append("FALHA ").append(e).append('\n');
      if (c != null) relato.append("estado: fase=").append(c.fase).append(" ligado=").append(c.ligado).append(" canal=").append(c.principal).append(" tx=").append(c.tx).append(" ").append(c.estado()).append('\n');
      for (StackTraceElement s : e.getStackTrace()) if (s.getClassName().startsWith("br.com")) relato.append("  em ").append(s).append('\n');
      foto("falha");
    }
    for (java.util.Map.Entry<String, Bitmap> f : guardadas.entrySet()) gravar(f.getKey(), f.getValue());
    r.putString("stream", relato.toString());
    finish(codigo, r);
  }

  private void provar() throws Exception {
    ui = getUiAutomation();
    AccessibilityServiceInfo i = ui.getServiceInfo();
    i.flags |= AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS;
    ui.setServiceInfo(i);
    getTargetContext().getSharedPreferences("radio", 0).edit().clear().putString("servidor", "http://10.0.2.2:3000").commit();
    getTargetContext().startActivity(new Intent(getTargetContext(), Tela.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    runOnMainSync(() -> c = Central.de(getTargetContext()));
    espera(() -> c.fase == Central.Fase.LOGIN, "pedir a conta");
    esperaNa("Entrar no rádio", true);
    foto("1-entrada");

    String[] erro = {null};
    runOnMainSync(() -> c.abrirSessao("/api/entrar", dados("errada-1234"), m -> erro[0] = m));
    espera(() -> erro[0] != null, "recusar senha errada");
    runOnMainSync(() -> c.abrirSessao("/api/entrar", dados("teste1234"), m -> erro[0] = "erro ao entrar: " + m));
    espera(() -> c.ligado && !c.canais.isEmpty(), "entrar e receber os canais; " + erro[0]);
    runOnMainSync(() -> {
      for (JSONObject x : c.canais) if (x.optString("nome").equals("Geral")) c.escolherPrincipal(x.optLong("id"));
    });
    espera(() -> c.estado() == Central.Estado.LIVRE, "entrar no canal");
    Thread.sleep(800);
    foto("2-radio");
    ok("Entra na conta e no canal");

    // Daqui em diante o app fica atrás, como com um jogo aberto.
    comando("input keyevent KEYCODE_HOME");
    esperaNa("Segure para falar no rádio", true);
    Thread.sleep(1_500);
    Rect b = no("Segure para falar no rádio");
    foto("3-flutuante");
    ok("Botão flutuante aparece por cima dos outros apps");

    Microfone.fonteDeTeste = new Som();
    // Anota tudo desde antes de falar: a resposta vem logo depois, e o celular virtual é lento.
    Medidor m = new Medidor(c);
    m.start();
    segurar(b, 5_000);
    espera(() -> c.tx == Central.Tx.TRANSMITINDO, "transmitir pelo botão flutuante");
    fotoRapida("4-falando");
    espera(() -> c.tx == Central.Tx.NADA, "parar ao soltar");
    ok("Segurar fala, soltar para");

    // A pessoa do PC repete o que ouviu. Se o som voltar certo, comprimir, enviar, receber e tocar funcionam.
    espera(() -> m.recebeu && c.estado() == Central.Estado.LIVRE && c.saida.restante(c.principal) == 0, "ouvir a resposta inteira");
    Thread.sleep(300);
    m.parar = true;
    m.join();
    relato.append("NO AR ").append(m.noAr).append(" ms\n");
    if (m.pico < 0.3f || m.pico > 0.9f || m.comSom < m.noAr / 2) throw new IllegalStateException("som que voltou: pico " + m.pico + ", " + m.comSom + " ms de " + m.noAr);
    ok("A voz do celular vai ao PC, volta e toca (pico " + m.pico + ", " + m.comSom + " ms)");
    Microfone.fonteDeTeste = null;
    segurar(b, 1_500);
    espera(() -> c.tx == Central.Tx.TRANSMITINDO, "abrir o microfone de verdade com o app atrás");
    espera(() -> c.tx == Central.Tx.NADA, "fechar o microfone");
    ok("O microfone do aparelho abre com o app atrás");

    runOnMainSync(c::pausar);
    espera(() -> !c.ligado, "desligar pela notificação");
    esperaNa("Segure para falar no rádio", false);
    ok("Sair do rádio desliga tudo");
    provarPainel();
    provarFichas();
  }

  /** Um membro da PRF busca uma pessoa e registra uma prisão no bot de mentira. */
  private void provarFichas() throws Exception {
    runOnMainSync(c::sair);
    espera(() -> c.fase == Central.Fase.LOGIN, "sair antes das fichas");
    String[] erro = {null};
    runOnMainSync(() -> c.abrirSessao("/api/entrar", dados("prf1", "teste1234"), m -> erro[0] = m));
    espera(() -> c.ligado && !c.canais.isEmpty(), "entrar para ver as fichas; " + erro[0]);
    tocar("Fichas, prisões e multas");
    escrever("maria");
    tocar("Buscar");
    tocar("Maria Souza · RG 1002 · PROCURADO");
    esperaNa("Prisões (1)", true);
    foto("8-ficha");
    tocar("Prender");
    esperaNa("Prender Maria Souza", true);
    escrever("Fuga da polícia", "45");
    foto("9-prender");
    tocar("Registrar prisão");
    esperaNa("Prisões (2)", true);
    esperaNa("45 meses", true);
    ok("Um membro abre a ficha e registra uma prisão");
  }
  /** Preenche os campos da janela da frente, na ordem em que aparecem. */
  private void escrever(String... textos) throws InterruptedException {
    long fim = System.currentTimeMillis() + 30_000;
    while (System.currentTimeMillis() < fim) {
      for (AccessibilityWindowInfo w : ui.getWindows()) {
        java.util.List<AccessibilityNodeInfo> campos = new java.util.ArrayList<>();
        // O teclado também é uma janela, e pode ter campos dele.
        if (w.getType() == AccessibilityWindowInfo.TYPE_APPLICATION) acharCampos(w.getRoot(), campos);
        if (campos.size() != textos.length) continue;
        for (int i = 0; i < textos.length; i++) {
          Bundle b = new Bundle();
          b.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, textos[i]);
          if (!campos.get(i).performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, b)) throw new IllegalStateException("não deu para escrever: " + textos[i]);
        }
        Thread.sleep(300);
        return;
      }
      Thread.sleep(200);
    }
    throw new IllegalStateException("não achei os campos para escrever: " + String.join(", ", textos));
  }
  private static void acharCampos(AccessibilityNodeInfo n, java.util.List<AccessibilityNodeInfo> r) {
    if (n == null) return;
    if (n.isEditable()) r.add(n);
    for (int i = 0; i < n.getChildCount(); i++) acharCampos(n.getChild(i), r);
  }

  /** O administrador da PM gera um convite e uma senha temporária; o pm1 entra com ela. */
  private void provarPainel() throws Exception {
    runOnMainSync(c::sair);
    espera(() -> c.fase == Central.Fase.LOGIN, "sair da conta");
    String[] erro = {null};
    runOnMainSync(() -> c.abrirSessao("/api/entrar", dados("admin.pm", "teste1234"), m -> erro[0] = m));
    espera(() -> c.ligado && !c.canais.isEmpty(), "entrar como administrador; " + erro[0]);
    getTargetContext().startActivity(new Intent(getTargetContext(), Tela.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    tocar("Painel");
    esperaNa("PM-023 Almeida", true);
    foto("5-painel-membros");
    tocar("Convites");
    esperaNa("Nenhum convite ainda. Gere um acima e envie o código para quem vai entrar.", true);
    tocar("Gerar convite");
    esperaNa("Ativo · 0 de 1 usos", true);
    Thread.sleep(500);
    foto("6-painel-convites");
    tocar("Cancelar convite");
    esperaNa("Cancelar convite?", true);
    // Na tela de trás há um botão com o mesmo nome; vale o da janela da frente.
    tocar("Cancelar convite");
    esperaNa("Cancelado · 0 de 1 usos", true);
    ok("O administrador gera e cancela um convite");

    tocar("Patentes");
    esperaNa("Sargento", true);
    escrever("Cabo");
    tocar("Criar patente");
    tocar("Subir Cabo");
    tocar("Mais opções de Cabo");
    tocar("Renomear");
    esperaNa("Renomear patente", true);
    escrever("Cabo Novo");
    tocar("Salvar");
    esperaNa("Subir Cabo Novo", true);
    foto("10-painel-patentes");
    ok("O administrador cria, move e renomeia uma patente");

    tocar("Canais");
    esperaNa("Permissões de Geral", true);
    escrever("Tático");
    tocar("Criar canal");
    tocar("Permissões de Tático");
    tocar("Todos os membros: Ouvir e falar");
    tocar("Só ouvir");
    esperaNa("Todos os membros: Só ouvir", true);
    foto("11-painel-canal");
    tocar("Voltar aos canais");
    tocar("Mais opções de Tático");
    tocar("Excluir");
    tocar("Excluir canal");
    esperaNa("Permissões de Tático", false);
    ok("O administrador cria, limita e exclui um canal");

    tocar("Registro");
    esperaNa("Excluiu canal", true);
    foto("12-painel-registro");
    ok("O administrador consulta o registro");

    tocar("Membros");
    tocar("Mais opções de PM-023 Almeida");
    tocar("Nova senha");
    tocar("Gerar senha");
    esperaNa("Copiar senha", true);
    foto("7-painel-senha");
    String[] senha = {null};
    for (AccessibilityWindowInfo w : ui.getWindows()) acharSenha(w.getRoot(), senha);
    if (senha[0] == null) throw new IllegalStateException("a senha temporária não apareceu");
    tocar("Pronto");
    runOnMainSync(c::sair);
    espera(() -> c.fase == Central.Fase.LOGIN, "sair do administrador");
    runOnMainSync(() -> c.abrirSessao("/api/entrar", dados("pm1", senha[0]), m -> erro[0] = m));
    espera(() -> c.fase == Central.Fase.TROCAR_SENHA, "entrar com a senha temporária");
    ok("O administrador gera uma senha temporária e ela funciona");
  }
  private static void acharSenha(AccessibilityNodeInfo n, String[] r) {
    if (n == null) return;
    if (n.getText() != null && n.getText().toString().matches("[A-Z2-9]{10}")) r[0] = n.getText().toString();
    for (int i = 0; i < n.getChildCount(); i++) acharSenha(n.getChild(i), r);
  }
  /** Toca pelo nome, mesmo que seja preciso rolar a tela. A janela da frente vem primeiro. */
  private void tocar(String t) throws InterruptedException {
    long fim = System.currentTimeMillis() + 30_000;
    while (System.currentTimeMillis() < fim) {
      for (AccessibilityWindowInfo w : ui.getWindows()) {
        AccessibilityNodeInfo n = botao(w.getRoot(), t);
        if (n != null && n.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
          Thread.sleep(600);
          return;
        }
      }
      Thread.sleep(200);
    }
    throw new IllegalStateException("não deu para tocar em: " + t);
  }
  private static AccessibilityNodeInfo botao(AccessibilityNodeInfo n, String t) {
    if (n == null) return null;
    if (n.isClickable() && (t.equalsIgnoreCase(String.valueOf(n.getText())) || t.equalsIgnoreCase(String.valueOf(n.getContentDescription())))) return n;
    for (int i = 0; i < n.getChildCount(); i++) {
      AccessibilityNodeInfo r = botao(n.getChild(i), t);
      if (r != null) return r;
    }
    return null;
  }

  private static JSONObject dados(String senha) {
    return dados("pm1", senha);
  }
  private static JSONObject dados(String usuario, String senha) {
    return Central.obj("usuario", usuario, "senha", senha, "manter", true);
  }
  private void ok(String s) {
    relato.append("OK    ").append(s).append('\n');
  }
  private void espera(BooleanSupplier f, String o) throws InterruptedException {
    long fim = System.currentTimeMillis() + 20_000;
    boolean[] r = {false};
    for (;;) {
      runOnMainSync(() -> r[0] = f.getAsBoolean());
      if (r[0]) return;
      if (System.currentTimeMillis() > fim) throw new IllegalStateException("não aconteceu: " + o);
      Thread.sleep(40);
    }
  }
  /** Fora da linha principal: é ela que responde o que há na tela do app. */
  private void esperaNa(String texto, boolean presente) throws InterruptedException {
    long fim = System.currentTimeMillis() + 30_000;
    while ((no(texto) != null) != presente) {
      if (System.currentTimeMillis() > fim) {
        StringBuilder b = new StringBuilder();
        for (AccessibilityWindowInfo w : ui.getWindows()) {
          b.append(" [").append(w.getTitle()).append(": ");
          listar(w.getRoot(), b);
          b.append(']');
        }
        throw new IllegalStateException((presente ? "não apareceu: " : "não sumiu: ") + texto + ". Na tela:" + b);
      }
      Thread.sleep(200);
    }
  }
  private static void listar(AccessibilityNodeInfo n, StringBuilder b) {
    if (n == null || b.length() > 900) return;
    if (n.getText() != null) b.append(n.getText()).append(" | ");
    for (int i = 0; i < n.getChildCount(); i++) listar(n.getChild(i), b);
  }
  private void segurar(Rect b, int ms) {
    new Thread(() -> comando("input swipe " + b.centerX() + " " + b.centerY() + " " + b.centerX() + " " + b.centerY() + " " + ms)).start();
  }
  private void comando(String s) {
    try (ParcelFileDescriptor p = ui.executeShellCommand(s); FileInputStream i = new FileInputStream(p.getFileDescriptor())) {
      byte[] d = new byte[4_096];
      while (i.read(d) > 0) ;
    } catch (java.io.IOException e) {
      throw new IllegalStateException(e);
    }
  }
  /** Procura em todas as janelas pelo texto ou pela descrição. */
  private Rect no(String t) {
    for (AccessibilityWindowInfo w : ui.getWindows()) {
      Rect r = no(w.getRoot(), t);
      if (r != null) return r;
    }
    return null;
  }
  private static Rect no(AccessibilityNodeInfo n, String t) {
    if (n == null) return null;
    if (t.contentEquals(n.getText() == null ? "" : n.getText()) || t.contentEquals(n.getContentDescription() == null ? "" : n.getContentDescription())) {
      Rect r = new Rect();
      n.getBoundsInScreen(r);
      return r;
    }
    for (int i = 0; i < n.getChildCount(); i++) {
      Rect r = no(n.getChild(i), t);
      if (r != null) return r;
    }
    return null;
  }
  private void foto(String nome) {
    gravar(nome, ui.takeScreenshot());
  }
  private void gravar(String nome, Bitmap b) {
    try (FileOutputStream f = new FileOutputStream(new File(getTargetContext().getExternalFilesDir(null), nome + ".png"))) {
      if (b != null) b.compress(Bitmap.CompressFormat.PNG, 100, f);
    } catch (Exception e) {
      relato.append("foto ").append(nome).append(": ").append(e).append('\n');
    }
  }

  private final java.util.Map<String, Bitmap> guardadas = new java.util.LinkedHashMap<>();
  /** Só captura; gravar o arquivo demora e fica para o fim. */
  private void fotoRapida(String nome) {
    Bitmap b = ui.takeScreenshot();
    if (b != null) guardadas.put(nome, b);
  }

  /** Acompanha o rádio a cada 10 ms, fora da linha principal. */
  private static final class Medidor extends Thread {
    private final Central c;
    volatile boolean parar;
    volatile boolean recebeu;
    volatile long noAr;
    volatile long comSom;
    volatile float pico;

    Medidor(Central c) {
      this.c = c;
    }
    @Override
    public void run() {
      long antes = System.nanoTime();
      long ar = 0;
      long som = 0;
      while (!parar) {
        java.util.concurrent.locks.LockSupport.parkNanos(10_000_000);
        long t = System.nanoTime();
        if (c.tx == Central.Tx.TRANSMITINDO) ar += t - antes;
        float n = c.saida.nivel;
        if (n > 0.2f) {
          som += t - antes;
          recebeu = true;
        }
        pico = Math.max(pico, n);
        antes = t;
      }
      noAr = ar / 1_000_000;
      comSom = som / 1_000_000;
    }
  }

  /** Um tom de 440 Hz no lugar do microfone, no ritmo certo. */
  private static final class Som implements Microfone.Fonte {
    private int n;
    private long inicio;

    @Override
    public boolean ler(short[] d) {
      if (n == 0) inicio = System.nanoTime();
      for (int k = 0; k < d.length; k++, n++) d[k] = (short) (Math.sin(2 * Math.PI * 440 * n / Microfone.TAXA) * 16_000);
      long falta = inicio + n * 1_000_000_000L / Microfone.TAXA - System.nanoTime();
      if (falta > 0) java.util.concurrent.locks.LockSupport.parkNanos(falta);
      return true;
    }
    @Override
    public void fechar() {}
  }
}
