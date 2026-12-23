package br.com.radiorp;

import android.annotation.SuppressLint;
import android.content.Context;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.provider.Settings;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.widget.LinearLayout;
import android.widget.TextView;
import org.json.JSONObject;

/** Botão de falar por cima do jogo. Segurar o círculo fala; arrastar a etiqueta de cima muda de lugar. */
final class Flutuante {
  private final Context ctx;
  private final Central central;
  private final WindowManager janelas;
  private final WindowManager.LayoutParams p;
  private LinearLayout caixa;
  private TextView etiqueta;
  private TextView botao;
  private int tamanho;

  Flutuante(Context c, Central central) {
    this.ctx = c;
    this.central = central;
    janelas = c.getSystemService(WindowManager.class);
    // Sem foco e com toques divididos: o jogo continua recebendo os outros dedos.
    p = new WindowManager.LayoutParams(
        WindowManager.LayoutParams.WRAP_CONTENT,
        WindowManager.LayoutParams.WRAP_CONTENT,
        WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
        WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL
            | WindowManager.LayoutParams.FLAG_SPLIT_TOUCH | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
        PixelFormat.TRANSLUCENT);
    p.gravity = Gravity.TOP | Gravity.START;
    p.setTitle("Rádio RP");
  }

  static boolean permitido(Context c) {
    return Settings.canDrawOverlays(c);
  }

  void atualizar() {
    if (!central.config.getBoolean("flutuante", true) || !permitido(ctx)) {
      esconder();
      return;
    }
    if (caixa == null) mostrar();
    int novo = central.config.getInt("tamanhoBotao", 84);
    if (novo != tamanho) {
      tamanho = novo;
      botao.setLayoutParams(new LinearLayout.LayoutParams(Tela.dp(ctx, novo), Tela.dp(ctx, novo)));
      botao.setTextSize(novo / 6f);
      etiqueta.setMaxWidth(Tela.dp(ctx, Math.max(novo, 96) + 30));
    }
    caixa.setAlpha(central.config.getInt("opacidadeBotao", 85) / 100f);
    pintar();
  }

  @SuppressLint("ClickableViewAccessibility")
  private void mostrar() {
    tamanho = 0;
    caixa = new LinearLayout(ctx);
    caixa.setOrientation(LinearLayout.VERTICAL);
    caixa.setGravity(Gravity.CENTER_HORIZONTAL);
    etiqueta = new TextView(ctx);
    etiqueta.setTextColor(Tela.TEXTO);
    etiqueta.setTextSize(12);
    etiqueta.setSingleLine();
    etiqueta.setEllipsize(TextUtils.TruncateAt.END);
    etiqueta.setGravity(Gravity.CENTER);
    etiqueta.setPadding(Tela.dp(ctx, 10), Tela.dp(ctx, 6), Tela.dp(ctx, 10), Tela.dp(ctx, 6));
    etiqueta.setBackground(Tela.fundo(ctx, Color.argb(225, 26, 30, 35), 14, 0));
    LinearLayout.LayoutParams le = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
    le.bottomMargin = Tela.dp(ctx, 4);
    caixa.addView(etiqueta, le);
    botao = new TextView(ctx);
    botao.setGravity(Gravity.CENTER);
    botao.setTypeface(Typeface.DEFAULT_BOLD);
    botao.setContentDescription("Segure para falar no rádio");
    caixa.addView(botao);
    botao.setOnTouchListener((v, e) -> {
      switch (e.getActionMasked()) {
        case MotionEvent.ACTION_DOWN:
          central.apertar("flutuante");
          return true;
        case MotionEvent.ACTION_UP:
        case MotionEvent.ACTION_CANCEL:
          central.soltar("flutuante");
          return true;
        default:
          return true;
      }
    });
    etiqueta.setOnTouchListener(new View.OnTouchListener() {
      private float dx;
      private float dy;

      @Override
      public boolean onTouch(View v, MotionEvent e) {
        switch (e.getActionMasked()) {
          case MotionEvent.ACTION_DOWN:
            dx = p.x - e.getRawX();
            dy = p.y - e.getRawY();
            return true;
          case MotionEvent.ACTION_MOVE:
            p.x = (int) (e.getRawX() + dx);
            p.y = (int) (e.getRawY() + dy);
            caber();
            janelas.updateViewLayout(caixa, p);
            return true;
          case MotionEvent.ACTION_UP: {
            Rect t = tela();
            central.config.edit().putFloat("botaoX", p.x / (float) t.width()).putFloat("botaoY", p.y / (float) t.height()).apply();
            return true;
          }
          default:
            return true;
        }
      }
    });
    posicionar();
    try {
      janelas.addView(caixa, p);
    } catch (WindowManager.BadTokenException e) {
      caixa = null; // a permissão foi retirada neste instante
    }
  }

  private Rect tela() {
    android.util.DisplayMetrics m = new android.util.DisplayMetrics();
    janelas.getDefaultDisplay().getRealMetrics(m);
    return new Rect(0, 0, m.widthPixels, m.heightPixels);
  }
  /** A posição é guardada em proporção da tela, para continuar no lugar ao girar o celular. */
  private void posicionar() {
    Rect t = tela();
    p.x = (int) (central.config.getFloat("botaoX", 0.04f) * t.width());
    p.y = (int) (central.config.getFloat("botaoY", 0.3f) * t.height());
    caber();
  }
  private void caber() {
    Rect t = tela();
    int l = caixa != null && caixa.getWidth() > 0 ? caixa.getWidth() : Tela.dp(ctx, 90);
    int a = caixa != null && caixa.getHeight() > 0 ? caixa.getHeight() : Tela.dp(ctx, 120);
    p.x = Math.max(0, Math.min(p.x, t.width() - l));
    p.y = Math.max(0, Math.min(p.y, t.height() - a));
  }
  void telaMudou() {
    if (caixa == null) return;
    posicionar();
    janelas.updateViewLayout(caixa, p);
  }

  private void pintar() {
    if (caixa == null) return;
    Central.Estado e = central.estado();
    JSONObject c = central.canal(central.principal);
    String t = c == null ? "Sem canal" : c.optString("nome");
    if (e == Central.Estado.RECEBENDO) t = Central.texto(central.vez(), "ident") + " " + Central.texto(central.vez(), "nomeRp");
    if (e == Central.Estado.SEM_CONEXAO) t = "Sem conexão";
    for (long id : central.escutados()) if (!Central.objetos(central.canal(id), "emergencias").isEmpty()) t = "EMERGÊNCIA";
    etiqueta.setText("✥ " + t);
    etiqueta.setTextColor(t.equals("EMERGÊNCIA") ? Tela.PERIGO : Tela.TEXTO);
    botao.setText(e == Central.Estado.TRANSMITINDO ? "NO AR" : e == Central.Estado.OCUPADO ? "OCUPADO" : central.tx == Central.Tx.PEDINDO ? "…" : "FALAR");
    int cor = Tela.corDe(e);
    botao.setTextColor(e == Central.Estado.LIVRE || e == Central.Estado.SEM_CANAL || e == Central.Estado.SEM_CONEXAO ? Tela.TEXTO : Tela.ESCURO);
    GradientDrawable g = new GradientDrawable();
    g.setShape(GradientDrawable.OVAL);
    g.setColor(cor);
    g.setStroke(Tela.dp(ctx, 3), e == Central.Estado.LIVRE ? Tela.RX : Color.argb(90, 255, 255, 255));
    botao.setBackground(g);
  }

  void esconder() {
    central.soltar("flutuante");
    if (caixa != null) janelas.removeView(caixa);
    caixa = null;
  }
}
