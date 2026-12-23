package br.com.radiorp;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;

/** Contas com pacotes Opus (RFC 6716). */
final class Opus {
  private Opus() {}

  /**
   * O Android entrega pedaços de 20 ms. Juntar dois em um de 40 ms corta pela metade as mensagens
   * enviadas, que é o que o servidor espera. Devolve null se os dois não puderem ficar juntos.
   */
  static byte[] juntar(byte[] a, byte[] b) {
    if (a.length < 2 || b.length < 2 || (a[0] & 3) != 0 || a[0] != b[0]) return null;
    int na = a.length - 1;
    int nb = b.length - 1;
    if (na == nb) {
      byte[] r = new byte[1 + na + nb];
      r[0] = (byte) (a[0] | 1);
      System.arraycopy(a, 1, r, 1, na);
      System.arraycopy(b, 1, r, 1 + na, nb);
      return r;
    }
    int c = na < 252 ? 1 : 2;
    byte[] r = new byte[1 + c + na + nb];
    r[0] = (byte) (a[0] | 2);
    if (c == 1) r[1] = (byte) na;
    else {
      int p = 252 + (na & 3);
      r[1] = (byte) p;
      r[2] = (byte) ((na - p) >> 2);
    }
    System.arraycopy(a, 1, r, 1 + c, na);
    System.arraycopy(b, 1, r, 1 + c + na, nb);
    return r;
  }

  /** Cabeçalho que o decodificador do Android pede antes do primeiro pedaço: 1 canal, 48 kHz. */
  static byte[] cabecalho() {
    ByteBuffer b = ByteBuffer.allocate(19).order(ByteOrder.LITTLE_ENDIAN);
    b.put("OpusHead".getBytes(StandardCharsets.US_ASCII)).put((byte) 1).put((byte) 1).putShort((short) 0).putInt(48_000).putShort((short) 0).put((byte) 0);
    return b.array();
  }
}
