import type { Audio } from './audio';

/** Existe no Chromium, mas ainda não nos tipos do TypeScript. */
declare class MediaStreamTrackProcessor {
  constructor(op: { track: MediaStreamTrack });
  readonly readable: ReadableStream<AudioData>;
}

/** Transforma o microfone em pedacinhos de 40 ms de som comprimido (Opus), só enquanto a pessoa está com a vez. */
export class Transmissor {
  private codificador: AudioEncoder | null = null;
  private falando = false;
  private inicio = false;
  private enviar: (inicio: boolean, som: Uint8Array) => void = () => {};

  constructor(
    audio: Audio,
    private aoFalhar: () => void,
  ) {
    void this.ler(new MediaStreamTrackProcessor({ track: audio.faixaTransmissao() }).readable.getReader());
  }

  private async ler(leitor: ReadableStreamDefaultReader<AudioData>) {
    for (;;) {
      const { value, done } = await leitor.read();
      if (done) return;
      try {
        if (this.falando && this.codificador?.state === 'configured') this.codificador.encode(value);
      } finally {
        value.close();
      }
    }
  }

  comecar(enviar: (inicio: boolean, som: Uint8Array) => void) {
    this.enviar = enviar;
    this.inicio = true;
    this.codificador?.close();
    const c = new AudioEncoder({
      output: (p) => {
        if (this.codificador !== c) return;
        const som = new Uint8Array(p.byteLength);
        p.copyTo(som);
        this.enviar(this.inicio, som);
        this.inicio = false;
      },
      error: () => {
        if (this.codificador !== c) return;
        this.codificador = null;
        this.falando = false;
        this.aoFalhar();
      },
    });
    this.codificador = c;
    c.configure({
      codec: 'opus',
      sampleRate: 48_000,
      numberOfChannels: 1,
      bitrate: 24_000,
      opus: { frameDuration: 40_000, application: 'voip', signal: 'voice' },
    } as AudioEncoderConfig);
    this.falando = true;
  }

  /** Para na hora. A promessa termina quando o último pedaço já captado foi enviado. */
  async terminar() {
    this.falando = false;
    const c = this.codificador;
    if (c?.state !== 'configured') return;
    await c.flush().catch(() => {});
    if (this.codificador === c) this.codificador = null;
    if ((c.state as string) !== 'closed') c.close();
  }
}
