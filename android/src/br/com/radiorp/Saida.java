package br.com.radiorp;

import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioTrack;
import io.github.jaredmdobson.concentus.OpusException;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Tudo o que sai no alto-falante: as vozes recebidas e os bipes, misturados em uma saída só. */
final class Saida {
  enum Som { INICIO, FIM, RECEBENDO, OCUPADO, AVISO, EMERGENCIA }

  private static final int TAXA = 48_000;
  private static final int BLOCO = 960;
  /** Folga antes de tocar, para a internet poder oscilar sem picotar a fala. */
  private static final int FOLGA = TAXA * 14 / 100;
  /** Se a fila passar disto, os pedaços novos são pulados até ela esvaziar. */
  private static final int ATRASO_MAX = TAXA;

  private static final class Voz {
    final long canal;
    final long pessoa;
    Opus.Leitor leitor; // só a linha "decodifica" mexe
    final ArrayDeque<short[]> fila = new ArrayDeque<>();
    final Efeito efeito = new Efeito();
    int pos;
    int amostras;
    boolean tocando;
    boolean acabou;
    boolean cortada;

    Voz(long canal, long pessoa) {
      this.canal = canal;
      this.pessoa = pessoa;
    }
  }
  private static final class Bipe {
    final short[] d;
    int pos; // negativo: ainda esperando

    Bipe(short[] d, int espera) {
      this.d = d;
      this.pos = -espera;
    }
  }

  private final Object trava = new Object();
  private final ExecutorService decodifica = Executors.newSingleThreadExecutor();
  private final List<Voz> vozes = new ArrayList<>();
  private final List<Bipe> bipes = new ArrayList<>();
  private final Map<Long, Float> volumes = new HashMap<>();
  private float volume = 1;
  private float volumeSons = 0.6f;
  /** Som de rádio nas vozes. Nulo: desligado. */
  private Efeito.Ajuste ajuste = new Efeito.Ajuste(50);
  /** Pico do último bloco de voz tocado, de 0 a 1. */
  volatile float nivel;

  Saida() {
    Thread t = new Thread(this::tocarSempre, "radio-saida");
    t.setDaemon(true);
    t.start();
  }

  void definirVolume(int v) {
    synchronized (trava) {
      volume = v / 100f;
    }
  }
  void definirVolumeSons(int v) {
    synchronized (trava) {
      volumeSons = v / 100f;
    }
  }
  void definirEfeito(boolean ligado, int intensidade) {
    Efeito.Ajuste a = ligado ? new Efeito.Ajuste(intensidade) : null;
    synchronized (trava) {
      ajuste = a;
    }
  }
  void definirVolumeCanal(long canal, int v) {
    synchronized (trava) {
      volumes.put(canal, v / 100f);
    }
  }

  // ------------------------------------------------------------ Vozes
  void receber(long canal, long pessoa, byte[] som) {
    Voz v;
    synchronized (trava) {
      v = achar(canal, pessoa);
      if (v == null) vozes.add(v = new Voz(canal, pessoa));
    }
    Voz quem = v;
    decodifica.execute(() -> {
      synchronized (trava) {
        if (quem.cortada) return;
        quem.acabou = false;
      }
      try {
        if (quem.leitor == null) quem.leitor = new Opus.Leitor();
        short[] d = quem.leitor.abrir(som);
        synchronized (trava) {
          if (quem.cortada || quem.amostras >= ATRASO_MAX) return;
          quem.fila.add(d);
          quem.amostras += d.length;
          trava.notifyAll();
        }
      } catch (OpusException | RuntimeException e) {
        // Pedaço estragado: segue com o próximo, e com o leitor limpo.
        android.util.Log.w("RadioRP", "voz recebida", e);
        quem.leitor = null;
      }    });
  }
  private Voz achar(long canal, long pessoa) {
    for (Voz v : vozes) if (v.canal == canal && v.pessoa == pessoa) return v;
    return null;
  }

  /** Quando a vez passa para outra pessoa, a anterior é cortada na hora. Sem ninguém (-1), o que já chegou toca até o fim. */
  void liberar(long canal, long pessoa) {
    synchronized (trava) {
      for (Iterator<Voz> i = vozes.iterator(); i.hasNext(); ) {
        Voz v = i.next();
        if (v.canal != canal) continue;
        if (pessoa == -1) decodifica.execute(() -> terminar(v));
        else if (v.pessoa != pessoa) {
          i.remove();
          cortar(v);
        }
      }
    }
  }
  /** Desmonta os canais que não estão na lista. */
  void manterCanais(List<Long> canais) {
    synchronized (trava) {
      for (Iterator<Voz> i = vozes.iterator(); i.hasNext(); ) {
        Voz v = i.next();
        if (canais.contains(v.canal)) continue;
        i.remove();
        cortar(v);
      }
    }
  }
  private void cortar(Voz v) {
    v.cortada = true;
    v.fila.clear();
  }
  private void terminar(Voz v) {
    v.leitor = null; // a próxima fala começa do zero, como no PC
    synchronized (trava) {
      v.acabou = true;
      trava.notifyAll();
    }
  }  /** Quanto falta tocar do que já chegou neste canal, em milissegundos. */
  int restante(long canal) {
    int r = 0;
    synchronized (trava) {
      for (Voz v : vozes) if (v.canal == canal) r = Math.max(r, v.amostras);
    }
    return r / 48;
  }

  // ------------------------------------------------------------ Mistura
  private boolean temSom() {
    if (!bipes.isEmpty()) return true;
    for (Voz v : vozes) if (v.amostras > 0) return true;
    return false;
  }

  private void tocarSempre() {
    android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_URGENT_AUDIO);
    AudioTrack t = null;
    float[] soma = new float[BLOCO];
    short[] pronto = new short[BLOCO];
    int parado = 0;
    for (;;) {
      Arrays.fill(soma, 0);
      synchronized (trava) {
        if (temSom()) parado = 0;
        else if (++parado > 50) {
          // Um segundo sem nada: desliga a saída para não gastar bateria.
          if (t != null) {
            t.pause();
            t.flush();
          }
          nivel = 0;
          while (!temSom()) {
            try {
              trava.wait();
            } catch (InterruptedException e) {
              return;
            }
          }
          parado = 0;
        }
        misturar(soma);
      }
      for (int i = 0; i < BLOCO; i++) pronto[i] = (short) Math.max(-32_768, Math.min(32_767, soma[i]));
      try {
        if (t == null) t = novaSaida();
        if (t.getPlayState() != AudioTrack.PLAYSTATE_PLAYING) t.play();
        if (t.write(pronto, 0, BLOCO) < 0) throw new IllegalStateException("saída de som");
      } catch (RuntimeException e) {
        // Fone desconectado ou som reiniciado pelo sistema: abre outra saída.
        if (t != null) t.release();
        t = null;
        try {
          Thread.sleep(20);
        } catch (InterruptedException x) {
          return;
        }
      }
    }
  }
  private static AudioTrack novaSaida() {
    int min = AudioTrack.getMinBufferSize(TAXA, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT);
    return new AudioTrack.Builder()
        .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
        .setAudioFormat(new AudioFormat.Builder().setSampleRate(TAXA).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).setEncoding(AudioFormat.ENCODING_PCM_16BIT).build())
        .setTransferMode(AudioTrack.MODE_STREAM)
        .setBufferSizeInBytes(Math.max(min, BLOCO * 2 * 3))
        .build();
  }

  private void misturar(float[] soma) {
    float pico = 0;
    for (Voz v : vozes) {
      if (!v.tocando && (v.amostras >= FOLGA || (v.acabou && v.amostras > 0))) v.tocando = true;
      if (!v.tocando) continue;
      float g = volume * volumes.getOrDefault(v.canal, 1f);
      int i = 0;
      while (i < BLOCO && !v.fila.isEmpty()) {
        short[] d = v.fila.peek();
        while (i < BLOCO && v.pos < d.length) {
          float x = d[v.pos++];
          x = (ajuste == null ? x : v.efeito.passar(x, ajuste)) * g;
          pico = Math.max(pico, Math.abs(x));
          soma[i++] += x;
        }
        if (v.pos >= d.length) {
          v.fila.poll();
          v.pos = 0;
        }
      }
      v.amostras -= i;
      if (v.fila.isEmpty()) {
        v.amostras = 0;
        v.tocando = false; // acabou, ou faltou som: junta a folga de novo antes de continuar
      }
    }
    nivel = Math.min(1, pico / 32_768);
    for (Iterator<Bipe> k = bipes.iterator(); k.hasNext(); ) {
      Bipe b = k.next();
      for (int i = 0; i < BLOCO; i++, b.pos++) if (b.pos >= 0 && b.pos < b.d.length) soma[i] += b.d[b.pos] * volumeSons;
      if (b.pos >= b.d.length) k.remove();
    }
  }

  // ------------------------------------------------------------ Bipes
  void tocar(Som s, int atrasoMs) {
    short[] d;
    switch (s) {
      // Três toques curtos, como um rádio de verdade ao liberar a fala.
      case INICIO: d = bipesDeRadio(45, 15, 40, 15, 60); break;
      case FIM: d = tons(660, 55, 440, 70); break;
      // Um toque só, para ninguém confundir com a própria vez de falar.
      case RECEBENDO: d = bipesDeRadio(90); break;
      case OCUPADO: d = tons(330, 90, 0, 50, 330, 90, 0, 50, 330, 90); break;
      case AVISO: d = tons(990, 70, 0, 60, 990, 70); break;
      default: d = tons(950, 170, 640, 170, 950, 170, 640, 170, 950, 170, 640, 170); break;
    }
    synchronized (trava) {
      bipes.add(new Bipe(d, atrasoMs * 48));
      trava.notifyAll();
    }
  }
  /** Durações (ms) de toque e silêncio, alternadas: 910 Hz com um pouco do terceiro harmônico, igual no PC. */
  private static short[] bipesDeRadio(int... ms) {
    int[] base = new int[ms.length * 2];
    int[] brilho = new int[ms.length * 2];
    for (int i = 0; i < ms.length; i++) {
      base[i * 2] = i % 2 == 0 ? 910 : 0;
      brilho[i * 2] = base[i * 2] * 3;
      base[i * 2 + 1] = brilho[i * 2 + 1] = ms[i];
    }
    short[] d = tons(base);
    short[] b = tons(brilho);
    for (int i = 0; i < d.length; i++) d[i] += (short) (b[i] * 0.45);
    return d;
  }
  /** Pares de frequência (Hz) e duração (ms). Frequência zero é silêncio. */
  private static short[] tons(int... p) {
    int total = 0;
    for (int i = 1; i < p.length; i += 2) total += p[i] * 48;
    short[] d = new short[total];
    int k = 0;
    for (int i = 0; i < p.length; i += 2) {
      int n = p[i + 1] * 48;
      for (int j = 0; j < n; j++, k++) {
        double borda = Math.min(1, Math.min(j, n - j) / 240.0); // 5 ms de entrada e saída, para não estalar
        d[k] = (short) (Math.sin(2 * Math.PI * p[i] * j / TAXA) * 11_000 * borda);
      }
    }
    return d;
  }
}
