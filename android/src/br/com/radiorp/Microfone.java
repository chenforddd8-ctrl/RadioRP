package br.com.radiorp;

import android.annotation.SuppressLint;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import java.util.concurrent.Executor;

/** Uma transmissão: abre o microfone, comprime em Opus e entrega pedaços de 40 ms. Fecha tudo ao terminar. */
final class Microfone extends Thread {
  interface Destino {
    /** O microfone abriu de verdade; a partir daqui a voz está saindo. */
    void abriu();
    void pedaco(boolean inicio, byte[] som);
    /** Sempre chamado uma vez, depois do último pedaço. */
    void fim(boolean falhou);
  }
  /** Lê 40 ms de som. Nos testes, é trocado por um som gerado. */
  interface Fonte {
    boolean ler(short[] d);
    void fechar();
  }

  static final int TAXA = Opus.TAXA;
  static final int BLOCO = Opus.PEDACO;
  /** Só para o teste automático, no emulador, que não tem microfone. */
  static volatile Fonte fonteDeTeste;

  private final Executor principal;
  private final Destino destino;
  private volatile boolean parar;

  Microfone(Executor principal, Destino destino) {
    super("radio-microfone");
    this.principal = principal;
    this.destino = destino;
  }

  void terminar() {
    parar = true;
  }

  @Override
  public void run() {
    android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_URGENT_AUDIO);
    boolean falhou = false;
    Fonte fonte = null;
    try {
      Opus.Compressor c = new Opus.Compressor();
      fonte = fonteDeTeste != null ? fonteDeTeste : new DoAparelho();
      if (!parar) principal.execute(destino::abriu);
      short[] d = new short[BLOCO];
      boolean inicio = true;
      // Ao soltar, o pedaço que já estava sendo captado ainda sai inteiro.
      while (!parar) {
        if (!fonte.ler(d)) throw new IllegalStateException("microfone");
        byte[] p = c.comprimir(d);
        boolean i = inicio;
        inicio = false;
        principal.execute(() -> destino.pedaco(i, p));
      }
    } catch (Exception e) {
      android.util.Log.w("RadioRP", "microfone", e);
      falhou = true;
    } finally {
      if (fonte != null) fonte.fechar();
      boolean f = falhou;
      principal.execute(() -> destino.fim(f));
    }
  }
  private static final class DoAparelho implements Fonte {
    private final AudioRecord r;

    @SuppressLint("MissingPermission") // conferida em Central antes de pedir a vez
    DoAparelho() {
      int min = AudioRecord.getMinBufferSize(TAXA, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
      // "Comunicação por voz" tira o eco do jogo e tem preferência se o jogo também estiver usando o microfone.
      r = new AudioRecord(MediaRecorder.AudioSource.VOICE_COMMUNICATION, TAXA, AudioFormat.CHANNEL_IN_MONO,
          AudioFormat.ENCODING_PCM_16BIT, Math.max(min, BLOCO * 2 * 25));
      if (r.getState() == AudioRecord.STATE_INITIALIZED) r.startRecording();
      if (r.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING) {
        r.release();
        throw new IllegalStateException("microfone em uso");
      }
    }
    @Override
    public boolean ler(short[] d) {
      int n = 0;
      while (n < d.length) {
        int k = r.read(d, n, d.length - n);
        if (k <= 0) return false;
        n += k;
      }
      return true;
    }
    @Override
    public void fechar() {
      try {
        r.stop();
      } catch (IllegalStateException e) {
        // Já parado.
      }
      r.release();
    }
  }
}
