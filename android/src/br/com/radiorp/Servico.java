package br.com.radiorp;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.content.res.Configuration;
import android.graphics.drawable.Icon;
import android.os.IBinder;
import android.os.PowerManager;
import org.json.JSONObject;

/** Mantém o rádio vivo com o jogo na frente: segura a notificação, a conexão acordada e o botão flutuante. */
public final class Servico extends Service {
  private static final String CANAL = "radio";
  private static final String PAUSAR = "br.com.radiorp.PAUSAR";
  private Central central;
  private Flutuante flutuante;
  private PowerManager.WakeLock acordado;
  private String ultimo = "";
  private final Runnable atualizar = this::atualizar;

  static void ligar(Context c) {
    try {
      c.startForegroundService(new Intent(c, Servico.class));
    } catch (IllegalStateException e) {
      // O Android só deixa começar com o app aberto. A tela chama de novo quando abrir.
      android.util.Log.w("RadioRP", "serviço", e);
    }
  }

  @Override
  public void onCreate() {
    central = Central.de(this);
    NotificationChannel n = new NotificationChannel(CANAL, "Rádio ligado", NotificationManager.IMPORTANCE_LOW);
    n.setShowBadge(false);
    getSystemService(NotificationManager.class).createNotificationChannel(n);
    acordado = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "RadioRP:conexao");
    acordado.setReferenceCounted(false);
    flutuante = new Flutuante(this, central);
    central.acompanhar(atualizar);
  }

  @Override
  public int onStartCommand(Intent i, int flags, int id) {
    int tipo = ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK;
    // O tipo "microfone" só é aceito depois que a pessoa libera o microfone.
    if (central.podeGravar()) tipo |= ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
    startForeground(1, notificacao(), tipo);
    if (i != null && PAUSAR.equals(i.getAction())) central.pausar();
    atualizar();
    return START_NOT_STICKY;
  }

  private void atualizar() {
    if (central.fase != Central.Fase.DENTRO) {
      stopForeground(STOP_FOREGROUND_REMOVE);
      stopSelf();
      return;
    }
    if (!acordado.isHeld()) acordado.acquire();
    flutuante.atualizar();
    String t = titulo() + "|" + detalhe();
    if (t.equals(ultimo)) return;
    ultimo = t;
    getSystemService(NotificationManager.class).notify(1, notificacao());
  }

  private String titulo() {
    JSONObject c = central.canal(central.principal);
    return c == null ? "Rádio RP" : c.optString("nome");
  }
  private String detalhe() {
    switch (central.estado()) {
      case SEM_CONEXAO: return "Sem conexão. Reconectando sozinho…";
      case SEM_CANAL: return "Escolha um canal";
      case TRANSMITINDO: return "Você está falando";
      case RECEBENDO: return Central.texto(central.vez(), "ident") + " " + Central.texto(central.vez(), "nomeRp") + " falando";
      default: return "Canal livre";
    }
  }
  private Notification notificacao() {
    PendingIntent abrir = PendingIntent.getActivity(this, 0, new Intent(this, Tela.class), PendingIntent.FLAG_IMMUTABLE);
    PendingIntent pausar = PendingIntent.getService(this, 1, new Intent(this, Servico.class).setAction(PAUSAR), PendingIntent.FLAG_IMMUTABLE);
    return new Notification.Builder(this, CANAL)
        .setSmallIcon(R.drawable.notificacao)
        .setContentTitle(titulo())
        .setContentText(detalhe())
        .setContentIntent(abrir)
        .setOngoing(true)
        .setOnlyAlertOnce(true)
        .addAction(new Notification.Action.Builder(Icon.createWithResource(this, R.drawable.notificacao), "Sair do rádio", pausar).build())
        .build();
  }

  @Override
  public void onConfigurationChanged(Configuration c) {
    super.onConfigurationChanged(c);
    flutuante.telaMudou();
  }
  @Override
  public void onDestroy() {
    central.largar(atualizar);
    flutuante.esconder();
    if (acordado.isHeld()) acordado.release();
  }
  @Override
  public IBinder onBind(Intent i) {
    return null;
  }
}
