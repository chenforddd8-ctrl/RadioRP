package br.com.radiorp;

/** Deixa a voz com som de rádio: corta graves e agudos e satura um pouco. As mesmas contas do PC (apps/desktop/src/renderer/audio.ts). */
final class Efeito {
  /** Os ajustes, já calculados. Um só serve para todas as vozes. */
  static final class Ajuste {
    private final double[] alta;
    private final double[] baixa;
    private final double forca;
    private final double ganho;

    /** Intensidade de 0 a 100. */
    Ajuste(int intensidade) {
      double i = intensidade / 100.0;
      alta = filtro(true, 150 + i * 350, 0.7 + i * 0.6);
      baixa = filtro(false, 6_000 - i * 3_400, 0.7 + i * 0.9);
      forca = 1 + i * 9;
      ganho = (1 - i * 0.35) / Math.tanh(forca);
    }
    /** Filtro de segunda ordem, com a ressonância em decibéis, como nos navegadores. Devolve b0, b1, b2, a1 e a2. */
    private static double[] filtro(boolean passaAlta, double hz, double q) {
      double w = 2 * Math.PI * hz / 48_000;
      double alfa = Math.sin(w) / (2 * Math.pow(10, q / 20));
      double c = Math.cos(w);
      double a0 = 1 + alfa;
      double b1 = passaAlta ? -(1 + c) : 1 - c;
      double b0 = Math.abs(b1) / 2;
      return new double[] {b0 / a0, b1 / a0, b0 / a0, -2 * c / a0, (1 - alfa) / a0};
    }
  }

  // Memória dos filtros: cada voz tem a sua.
  private final double[] m1 = new double[2];
  private final double[] m2 = new double[2];

  /** Uma amostra, de -32768 a 32767. */
  float passar(float x, Ajuste a) {
    double y = passo(m2, a.baixa, passo(m1, a.alta, x / 32_768.0));
    return (float) (Math.tanh(Math.max(-1, Math.min(1, y)) * a.forca) * a.ganho * 32_768);
  }
  private static double passo(double[] m, double[] f, double x) {
    double y = f[0] * x + m[0];
    m[0] = f[1] * x - f[3] * y + m[1];
    m[1] = f[2] * x - f[4] * y;
    return y;
  }
}
