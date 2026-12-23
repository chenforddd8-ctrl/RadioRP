import { ConnectionQuality, ConnectionState, Room, RoomEvent, Track } from 'livekit-client';
import type { AcessoVoz } from '@radio/shared';
import type { Audio } from './audio';

interface Sala {
  room: Room;
  principal: boolean;
  publicando: boolean;
}
const idDe = (identidade: string) => Number(identidade.replace('u-', ''));

/** Conexões de voz com o LiveKit: uma sala por canal. Só a do canal principal publica áudio. */
export class Voz {
  private salas = new Map<number, Sala>();

  constructor(
    private audio: Audio,
    private ao: {
      mudou: () => void;
      /** Uma sala caiu de vez; é preciso pedir um acesso novo ao servidor. */
      caiu: () => void;
      detentor: (canalId: number) => number | null;
    },
  ) {}

  conectada(canalId: number) {
    return this.salas.get(canalId)?.room.state === ConnectionState.Connected;
  }
  prontaParaFalar(canalId: number) {
    return this.conectada(canalId) && !!this.salas.get(canalId)?.publicando;
  }
  qualidade(canalId: number): ConnectionQuality {
    return this.salas.get(canalId)?.room.localParticipant.connectionQuality ?? ConnectionQuality.Unknown;
  }

  /** Deixa conectadas exatamente as salas da lista. Rejeita se alguma não conectar. */
  async sincronizar(principal: number | null, acessos: AcessoVoz[]) {
    for (const [id, s] of [...this.salas]) {
      const a = acessos.find((x) => x.canalId === id);
      const viva = s.room.state !== ConnectionState.Disconnected;
      if (!a || !viva || s.principal !== (id === principal)) await this.sair(id);
    }
    await Promise.all(acessos.filter((a) => !this.salas.has(a.canalId)).map((a) => this.entrar(a, a.canalId === principal)));
    this.ao.mudou();
  }

  private async entrar(a: AcessoVoz, principal: boolean) {
    const room = new Room({
      stopLocalTrackOnUnpublish: true,
      disconnectOnPageLeave: true,
      publishDefaults: { dtx: true, red: true, audioPreset: { maxBitrate: 32_000 }, stopMicTrackOnMute: false },
    });
    const s: Sala = { room, principal, publicando: false };
    this.salas.set(a.canalId, s);
    const valida = () => this.salas.get(a.canalId) === s;

    room
      .on(RoomEvent.TrackSubscribed, (t, _pub, p) => {
        if (t.kind !== Track.Kind.Audio || !valida()) return;
        this.audio.adicionarVoz(a.canalId, idDe(p.identity), t.mediaStreamTrack);
        this.audio.liberarVoz(a.canalId, this.ao.detentor(a.canalId));
      })
      .on(RoomEvent.TrackUnsubscribed, (_t, _pub, p) => valida() && this.audio.removerVoz(a.canalId, idDe(p.identity)))
      .on(RoomEvent.ParticipantDisconnected, (p) => valida() && this.audio.removerVoz(a.canalId, idDe(p.identity)))
      .on(RoomEvent.ParticipantPermissionsChanged, (_ant, p) => {
        if (p === room.localParticipant && valida()) void this.publicar(s).catch(() => {});
      })
      .on(RoomEvent.ConnectionQualityChanged, (_q, p) => p === room.localParticipant && this.ao.mudou())
      .on(RoomEvent.ConnectionStateChanged, () => valida() && this.ao.mudou())
      .on(RoomEvent.Disconnected, () => {
        if (!valida()) return;
        this.salas.delete(a.canalId);
        this.audio.removerCanal(a.canalId);
        this.ao.mudou();
        this.ao.caiu();
      });

    try {
      await room.connect(a.url, a.token, { autoSubscribe: true });
      if (valida()) await this.publicar(s);
    } catch (e) {
      if (valida()) this.salas.delete(a.canalId);
      this.audio.removerCanal(a.canalId);
      await room.disconnect();
      throw e;
    }
  }

  private async publicar(s: Sala) {
    const p = s.room.localParticipant;
    const pode = s.principal && !!p.permissions?.canPublish;
    if (pode && p.trackPublications.size === 0) {
      await p.publishTrack(this.audio.faixaTransmissao(), { source: Track.Source.Microphone, name: 'radio' });
      s.publicando = true;
    } else if (!pode) {
      s.publicando = false;
      for (const pub of [...p.trackPublications.values()]) if (pub.track) await p.unpublishTrack(pub.track);
    }
    this.ao.mudou();
  }

  async sair(canalId: number) {
    const s = this.salas.get(canalId);
    if (!s) return;
    this.salas.delete(canalId); // antes de desconectar, para não ser tratado como queda
    this.audio.removerCanal(canalId);
    await s.room.disconnect();
  }
  async sairDeTudo() {
    await Promise.all([...this.salas.keys()].map((id) => this.sair(id)));
    this.ao.mudou();
  }
}
