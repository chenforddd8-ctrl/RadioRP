/**
 * Todo o som do app passa por aqui: microfone (com o portão do PTT), vozes recebidas,
 * efeito de rádio e os sinais sonoros, que são sintetizados na hora. Nada é gravado.
 */
export type Som = 'inicio' | 'fim' | 'ocupado' | 'aviso' | 'emergencia' | 'recebendo';

interface CanalAudio {
  entrada: GainNode;
  passaAlta: BiquadFilterNode;
  passaBaixa: BiquadFilterNode;
  distorcao: WaveShaperNode;
  volume: GainNode;
  vozes: Map<number, Voz>;
}
/** Uma voz chegando: os pedaços são decodificados e tocados em fila, um colado no outro. */
interface Voz {
  decodificador: AudioDecoder | null;
  portao: GainNode;
  /** Quando o próximo pedaço deve tocar, no relógio do som. */
  proximo: number;
  fila: Set<AudioBufferSourceNode>;
  pedacos: number;
}
/** Folga antes de tocar, para a internet poder oscilar sem picotar a fala. */
const FOLGA_S = 0.14;
/** Se a fila passar disto, os pedaços novos são pulados até ela esvaziar. */
const ATRASO_MAX_S = 1;

export class Audio {
  readonly ctx = new AudioContext({ latencyHint: 'interactive', sampleRate: 48_000 });
  private mestre = this.ctx.createGain();
  private medidorSaida = this.ctx.createAnalyser();
  private sons = this.ctx.createGain();
  private canais = new Map<number, CanalAudio>();

  private portaoMic = this.ctx.createGain();
  private medidorMic = this.ctx.createAnalyser();
  private saidaMic = this.ctx.createMediaStreamDestination();
  private micStream: MediaStream | null = null;
  private micFonte: MediaStreamAudioSourceNode | null = null;
  private pedidoMic = 0;
  private escutaTeste = this.ctx.createGain();

  private efeito = { ligado: true, intensidade: 50 };
  private amostras = new Float32Array(1024);
  aoPerderMicrofone: () => void = () => {};

  constructor() {
    const limite = this.ctx.createDynamicsCompressor(); // evita estouro quando várias coisas tocam juntas
    limite.threshold.value = -6;
    limite.ratio.value = 12;
    this.mestre.connect(this.medidorSaida);
    this.medidorSaida.fftSize = 1024;
    this.mestre.connect(limite);
    this.sons.connect(limite);
    limite.connect(this.ctx.destination);

    this.saidaMic.channelCount = 1;
    this.saidaMic.channelCountMode = 'explicit';
    this.medidorMic.fftSize = 1024;
    this.portaoMic.gain.value = 0;
    this.portaoMic.connect(this.saidaMic);
    this.escutaTeste.gain.value = 0;
    this.escutaTeste.connect(this.ctx.destination);
  }

  // ---------------------------------------------------------------- Microfone
  /** Faixa que vai para a rede. Fora do PTT ela só carrega silêncio. */
  faixaTransmissao(): MediaStreamTrack {
    return this.saidaMic.stream.getAudioTracks()[0];
  }
  get microfonePronto() {
    return this.micStream?.getAudioTracks()[0]?.readyState === 'live';
  }
  async abrirMicrofone(deviceId: string): Promise<void> {
    const pedido = ++this.pedidoMic;
    const opcoes = { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 };
    let s: MediaStream;
    try {
      s = await navigator.mediaDevices.getUserMedia({ audio: { ...opcoes, ...(deviceId && { deviceId: { exact: deviceId } }) } });
    } catch (e) {
      // O microfone escolhido foi desconectado: usa o padrão do Windows.
      if (!deviceId || !['OverconstrainedError', 'NotFoundError'].includes((e as Error).name)) throw e;
      s = await navigator.mediaDevices.getUserMedia({ audio: opcoes });
    }
    if (pedido !== this.pedidoMic) return s.getTracks().forEach((t) => t.stop());
    this.fecharMicrofone();
    this.micStream = s;
    const faixa = s.getAudioTracks()[0];
    faixa.enabled = false;
    faixa.onended = () => {
      if (this.micStream === s) this.aoPerderMicrofone();
    };
    this.micFonte = this.ctx.createMediaStreamSource(s);
    this.micFonte.connect(this.medidorMic);
    this.micFonte.connect(this.portaoMic);
    this.atualizarFaixa();
  }
  fecharMicrofone() {
    this.micFonte?.disconnect();
    this.micFonte = null;
    this.micStream?.getTracks().forEach((t) => ((t.onended = null), t.stop()));
    this.micStream = null;
  }
  private transmitindo = false;
  private testando = false;
  private atualizarFaixa() {
    const f = this.micStream?.getAudioTracks()[0];
    // Trava dupla: além do portão fechado, a própria captura fica desligada fora do PTT e do teste.
    if (f) f.enabled = this.transmitindo || this.testando;
  }
  transmitir(ligado: boolean) {
    this.transmitindo = ligado;
    this.atualizarFaixa();
    const g = this.portaoMic.gain;
    const t = this.ctx.currentTime;
    g.cancelScheduledValues(t);
    if (ligado) g.setTargetAtTime(1, t, 0.004);
    else g.setValueAtTime(0, t);
  }
  /** Teste local: mede o microfone e, se pedido, devolve a voz no próprio fone. Não vai para a rede. */
  testar(ligado: boolean, ouvir: boolean) {
    this.testando = ligado;
    this.atualizarFaixa();
    this.escutaTeste.gain.value = ligado && ouvir ? 1 : 0;
    if (!this.micFonte) return;
    try {
      this.micFonte.disconnect(this.escutaTeste);
    } catch {
      /* ainda não estava ligado */
    }
    if (ligado && ouvir) this.micFonte.connect(this.escutaTeste);
  }
  private nivel(a: AnalyserNode) {
    a.getFloatTimeDomainData(this.amostras);
    let s = 0;
    for (const x of this.amostras) s += x * x;
    const db = 20 * Math.log10(Math.sqrt(s / this.amostras.length) + 1e-7);
    return Math.max(0, Math.min(1, (db + 60) / 50)); // -60 dB = vazio, -10 dB = cheio
  }
  nivelMicrofone = () => this.nivel(this.medidorMic);
  nivelRecebido = () => this.nivel(this.medidorSaida);

  // ---------------------------------------------------------------- Vozes recebidas
  private canal(id: number): CanalAudio {
    let c = this.canais.get(id);
    if (c) return c;
    const x = this.ctx;
    c = {
      entrada: x.createGain(),
      passaAlta: x.createBiquadFilter(),
      passaBaixa: x.createBiquadFilter(),
      distorcao: x.createWaveShaper(),
      volume: x.createGain(),
      vozes: new Map(),
    };
    c.passaAlta.type = 'highpass';
    c.passaBaixa.type = 'lowpass';
    c.distorcao.oversample = '2x';
    c.volume.connect(this.mestre);
    this.canais.set(id, c);
    this.ligarEfeito(c);
    return c;
  }
  private ligarEfeito(c: CanalAudio) {
    for (const n of [c.entrada, c.passaAlta, c.passaBaixa, c.distorcao]) n.disconnect();
    if (!this.efeito.ligado) {
      c.entrada.connect(c.volume);
      return;
    }
    const i = this.efeito.intensidade / 100;
    c.passaAlta.frequency.value = 150 + i * 350;
    c.passaAlta.Q.value = 0.7 + i * 0.6;
    c.passaBaixa.frequency.value = 6000 - i * 3400;
    c.passaBaixa.Q.value = 0.7 + i * 0.9;
    const forca = 1 + i * 9;
    const curva = new Float32Array(1025);
    for (let k = 0; k < curva.length; k++) curva[k] = Math.tanh(((k / 512) - 1) * forca) / Math.tanh(forca) * (1 - i * 0.35);
    c.distorcao.curve = curva;
    c.entrada.connect(c.passaAlta).connect(c.passaBaixa).connect(c.distorcao).connect(c.volume);
  }
  definirEfeito(ligado: boolean, intensidade: number) {
    this.efeito = { ligado, intensidade };
    for (const c of this.canais.values()) this.ligarEfeito(c);
  }
  receberVoz(canalId: number, usuarioId: number, inicio: boolean, som: Uint8Array) {
    const c = this.canal(canalId);
    let v = c.vozes.get(usuarioId);
    if (!v) {
      const portao = this.ctx.createGain();
      portao.connect(c.entrada);
      v = { decodificador: null, portao, proximo: 0, fila: new Set(), pedacos: 0 };
      c.vozes.set(usuarioId, v);
    }
    if (inicio || v.decodificador?.state !== 'configured') this.novoDecodificador(v);
    v.decodificador!.decode(new EncodedAudioChunk({ type: 'key', timestamp: v.pedacos++ * 40_000, data: som }));
  }
  private novoDecodificador(v: Voz) {
    // O anterior ainda pode ter o fim da fala passada para entregar.
    const velho = v.decodificador;
    if (velho?.state === 'configured') void velho.flush().then(() => velho.close(), () => {});
    v.decodificador = new AudioDecoder({ output: (d) => this.enfileirar(v, d), error: () => {} });
    v.decodificador.configure({ codec: 'opus', sampleRate: 48_000, numberOfChannels: 1 });
  }
  private enfileirar(v: Voz, d: AudioData) {
    const b = this.ctx.createBuffer(1, d.numberOfFrames, d.sampleRate);
    d.copyTo(b.getChannelData(0), { planeIndex: 0, format: 'f32-planar' });
    d.close();
    const agora = this.ctx.currentTime;
    if (v.proximo < agora + 0.005) v.proximo = agora + FOLGA_S;
    if (v.proximo - agora > ATRASO_MAX_S) return;
    const f = this.ctx.createBufferSource();
    f.buffer = b;
    f.connect(v.portao);
    f.onended = () => void v.fila.delete(f);
    f.start(v.proximo);
    v.proximo += b.duration;
    v.fila.add(f);
  }
  private calar(v: Voz) {
    for (const f of v.fila) (f.stop(), f.disconnect());
    v.fila.clear();
    v.proximo = 0;
  }
  /** Quanto falta tocar do que já chegou neste canal, em segundos. */
  restante(canalId: number): number {
    let r = 0;
    for (const v of this.canais.get(canalId)?.vozes.values() ?? []) r = Math.max(r, v.proximo - this.ctx.currentTime);
    return r;
  }
  private removerVoz(canalId: number, usuarioId: number) {
    const v = this.canais.get(canalId)?.vozes.get(usuarioId);
    if (!v) return;
    this.calar(v);
    if (v.decodificador && v.decodificador.state !== 'closed') v.decodificador.close();
    v.portao.disconnect();
    this.canais.get(canalId)!.vozes.delete(usuarioId);
  }
  /** Desmonta os canais que não estão na lista. */
  manterCanais(ids: number[]) {
    for (const id of [...this.canais.keys()]) if (!ids.includes(id)) this.removerCanal(id);
  }
  removerCanal(canalId: number) {
    const c = this.canais.get(canalId);
    if (!c) return;
    for (const u of [...c.vozes.keys()]) this.removerVoz(canalId, u);
    for (const n of [c.entrada, c.passaAlta, c.passaBaixa, c.distorcao, c.volume]) n.disconnect();
    this.canais.delete(canalId);
  }
  /** Só quem o servidor confirmou é ouvido. Quando a vez passa para outra pessoa, a anterior é cortada na hora. */
  liberarVoz(canalId: number, detentor: number | null) {
    if (detentor === null) return; // quem terminou de falar: o que já chegou toca até o fim
    for (const [uid] of [...(this.canais.get(canalId)?.vozes ?? [])]) if (uid !== detentor) this.removerVoz(canalId, uid);
  }

  // ---------------------------------------------------------------- Volumes e saída
  definirVolume(v: number) {
    this.mestre.gain.value = v / 100;
  }
  definirVolumeSons(v: number) {
    this.sons.gain.value = v / 100;
  }
  definirVolumeCanal(canalId: number, v: number) {
    this.canal(canalId).volume.gain.value = v / 100;
  }
  async definirSaida(deviceId: string) {
    const c = this.ctx as AudioContext & { setSinkId(id: string): Promise<void> };
    try {
      await c.setSinkId(deviceId);
    } catch {
      await c.setSinkId(''); // saída desconectada: volta para a padrão
    }
  }

  // ---------------------------------------------------------------- Sinais sonoros (sintetizados)
  private atrasoSom = 0;
  private tom(freq: number, inicio: number, dur: number, vol = 0.3, tipo: OscillatorType = 'sine', ate = freq) {
    const t = this.ctx.currentTime + this.atrasoSom + inicio;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = tipo;
    o.frequency.setValueAtTime(freq, t);
    if (ate !== freq) o.frequency.linearRampToValueAtTime(ate, t + dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.008);
    g.gain.setValueAtTime(vol, t + dur - 0.012);
    g.gain.linearRampToValueAtTime(0, t + dur);
    o.connect(g).connect(this.sons);
    o.start(t);
    o.stop(t + dur + 0.02);
  }
  /** 910 Hz com um pouco do terceiro harmônico, que dá o timbre de alto-falante pequeno. */
  private bipeDeRadio(inicio: number, dur: number, vol: number) {
    this.tom(910, inicio, dur, vol);
    this.tom(2730, inicio, dur, vol * 0.45);
  }
  tocar(s: Som, atraso = 0) {
    void this.ctx.resume();
    this.atrasoSom = atraso;
    switch (s) {
      case 'inicio':
        // Três toques curtos, como um rádio de verdade ao liberar a fala.
        this.bipeDeRadio(0, 0.045, 0.3);
        this.bipeDeRadio(0.06, 0.04, 0.3);
        this.bipeDeRadio(0.115, 0.06, 0.3);
        break;
      case 'fim':
        this.tom(1250, 0, 0.05, 0.22);
        this.tom(820, 0.055, 0.07, 0.22);
        break;
      case 'recebendo':
        // Um toque só, para ninguém confundir com a própria vez de falar.
        this.bipeDeRadio(0, 0.09, 0.18);
        break;
      case 'ocupado':
        for (const i of [0, 1, 2]) this.tom(420, i * 0.13, 0.09, 0.28, 'square');
        break;
      case 'aviso':
        this.tom(1800, 0, 0.06, 0.25);
        this.tom(1800, 0.12, 0.06, 0.25);
        break;
      case 'emergencia':
        for (let i = 0; i < 4; i++) {
          this.tom(700, i * 0.44, 0.21, 0.4, 'triangle', 1500);
          this.tom(1500, i * 0.44 + 0.22, 0.21, 0.4, 'triangle', 700);
        }
        break;
    }
  }
}
