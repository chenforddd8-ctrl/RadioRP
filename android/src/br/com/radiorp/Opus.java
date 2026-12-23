package br.com.radiorp;

import io.github.jaredmdobson.concentus.OpusApplication;
import io.github.jaredmdobson.concentus.OpusDecoder;
import io.github.jaredmdobson.concentus.OpusEncoder;
import io.github.jaredmdobson.concentus.OpusException;
import io.github.jaredmdobson.concentus.OpusSignal;
import java.util.Arrays;

/**
 * Comprime e abre a voz, no mesmo formato do app de PC. Vai dentro do app porque nem todo Android traz
 * o compressor Opus: o próprio Android 10 pode vir sem ele.
 */
final class Opus {
  static final int TAXA = 48_000;
  /** 40 ms, o pedaço que sai de cada vez. */
  static final int PEDACO = 1_920;
  private static final int MAIOR = 5_760; // 120 ms, o maior pedaço que o formato permite

  private Opus() {}

  private static boolean quente;
  /** Os primeiros pedaços são os mais lentos, porque o Android ainda não otimizou o código. Gasta isso antes da primeira fala. */
  static synchronized void aquecer() {
    if (quente) return;
    quente = true;
    try {
      Compressor c = new Compressor();
      Leitor l = new Leitor();
      java.util.Random r = new java.util.Random(1);
      short[] d = new short[PEDACO];
      for (int p = 0; p < 75; p++) {
        for (int i = 0; i < d.length; i++) d[i] = (short) (6_000 * Math.sin((p * d.length + i) * 0.02) * (p % 5) / 4 + r.nextInt(400));
        l.abrir(c.comprimir(d));
      }
    } catch (OpusException e) {
      quente = false;
    }
  }

  static final class Compressor {
    private final OpusEncoder c;
    private final byte[] saida = new byte[1_275];

    Compressor() throws OpusException {
      c = new OpusEncoder(TAXA, 1, OpusApplication.OPUS_APPLICATION_VOIP);
      c.setBitrate(24_000);
      c.setSignalType(OpusSignal.OPUS_SIGNAL_VOICE);
      c.setComplexity(2); // leve o bastante para celular fraco
    }
    byte[] comprimir(short[] som) throws OpusException {
      return Arrays.copyOf(saida, c.encode(som, 0, PEDACO, saida, 0, saida.length));
    }
  }

  static final class Leitor {
    private final OpusDecoder d;
    private final short[] saida = new short[MAIOR];

    Leitor() throws OpusException {
      d = new OpusDecoder(TAXA, 1);
    }
    short[] abrir(byte[] pedaco) throws OpusException {
      return Arrays.copyOf(saida, d.decode(pedaco, 0, pedaco.length, saida, 0, MAIOR, false));
    }
  }
}