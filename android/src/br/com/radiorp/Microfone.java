package br.com.radiorp;

import android.annotation.SuppressLint;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaCodec;
import android.media.MediaCodecInfo;
import android.media.MediaFormat;
import android.media.MediaRecorder;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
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
  /** Lê 20 ms de som. Nos testes, é trocado por um som gerado. */
  interface Fonte {
    boolean ler(short[] d);
    void fechar();
  }

  static final int TAXA = 48_000;
  static final int BLOCO = 960;
  /** Só para o teste automático, no emulador, que não tem microfone. */
  static volatile Fonte fonteDeTeste;

  private final Executor principal;
  private final Destino destino;
  private volatile boolean parar;
  private boolean inicio = true;
  private byte[] guardado;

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
    MediaCodec c = null;
    try {
      c = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_OPUS);
      MediaFormat f = MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_OPUS, TAXA, 1);
      f.setInteger(MediaFormat.KEY_BIT_RATE, 24_000);
      f.setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, BLOCO * 2);
      c.configure(f, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);
      c.start();
      fonte = fonteDeTeste != null ? fonteDeTeste : new DoAparelho();
      if (!parar) principal.execute(destino::abriu);
      short[] d = new short[BLOCO];
      long n = 0;
      while (!parar) {
        if (!fonte.ler(d)) throw new IllegalStateException("microfone");
        int i = c.dequeueInputBuffer(100_000);
        if (i >= 0) {
          ByteBuffer b = c.getInputBuffer(i);
          b.clear();
          b.order(ByteOrder.nativeOrder()).asShortBuffer().put(d);
          c.queueInputBuffer(i, 0, BLOCO * 2, n * 20_000, 0);
          n++;
        }
        recolher(c, 0, false);
      }
      // O microfone fecha primeiro; depois sai o finzinho que já tinha sido captado.
      fonte.fechar();
      fonte = null;
      int i = c.dequeueInputBuffer(100_000);
      if (i >= 0) {
        c.queueInputBuffer(i, 0, 0, n * 20_000, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
        recolher(c, 100_000, true);
      }
      if (guardado != null) mandar(guardado);
    } catch (Exception e) {
      android.util.Log.w("RadioRP", "microfone", e);
      falhou = true;
    } finally {
      if (fonte != null) fonte.fechar();
      if (c != null) c.release();
      boolean f = falhou;
      principal.execute(() -> destino.fim(f));
    }
  }

  private void recolher(MediaCodec c, long esperaUs, boolean ateOFim) {
    MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
    for (;;) {
      int o = c.dequeueOutputBuffer(info, esperaUs);
      if (o == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) continue;
      if (o < 0) return;
      boolean fim = (info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0;
      if (info.size > 0 && (info.flags & MediaCodec.BUFFER_FLAG_CODEC_CONFIG) == 0) {
        byte[] p = new byte[info.size];
        ByteBuffer b = c.getOutputBuffer(o);
        b.position(info.offset);
        b.get(p);
        juntar(p);
      }
      c.releaseOutputBuffer(o, false);
      if (fim && ateOFim) return;
    }
  }
  private void juntar(byte[] p) {
    if (guardado == null) {
      guardado = p;
      return;
    }
    byte[] dois = Opus.juntar(guardado, p);
    if (dois != null) {
      mandar(dois);
      guardado = null;
    } else {
      mandar(guardado);
      guardado = p;
    }
  }
  private void mandar(byte[] p) {
    boolean i = inicio;
    inicio = false;
    principal.execute(() -> destino.pedaco(i, p));
  }

  private static final class DoAparelho implements Fonte {
    private final AudioRecord r;

    @SuppressLint("MissingPermission") // conferida em Central antes de pedir a vez
    DoAparelho() {
      int min = AudioRecord.getMinBufferSize(TAXA, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
      // "Comunicação por voz" tira o eco do jogo e tem preferência se o jogo também estiver usando o microfone.
      r = new AudioRecord(MediaRecorder.AudioSource.VOICE_COMMUNICATION, TAXA, AudioFormat.CHANNEL_IN_MONO,
          AudioFormat.ENCODING_PCM_16BIT, Math.max(min, BLOCO * 2 * 10));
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
