import { AccessToken, RoomServiceClient, TrackSource } from 'livekit-server-sdk';

/** O que o rádio precisa do servidor de voz. Nos testes automáticos é trocado por um simulador. */
export interface Midia {
  urlPublica: string;
  token(canalId: number, usuarioId: number, nome: string, falar: boolean): Promise<string>;
  /** Tira a pessoa da sala de voz na hora e invalida o acesso que ela tinha. */
  remover(canalId: number, usuarioId: number): Promise<void>;
  permitirFala(canalId: number, usuarioId: number, falar: boolean): Promise<void>;
}

const sala = (canalId: number) => `canal-${canalId}`;
const identidade = (usuarioId: number) => `u-${usuarioId}`;

export class MidiaLiveKit implements Midia {
  private api: RoomServiceClient;
  constructor(
    readonly urlPublica: string,
    urlInterna: string,
    private chave: string,
    private segredo: string,
    private log: (m: string, e: unknown) => void,
  ) {
    this.api = new RoomServiceClient(urlInterna, chave, segredo);
  }

  async token(canalId: number, usuarioId: number, nome: string, falar: boolean) {
    // Prazo curto: o token só serve para entrar na sala. Depois disso o LiveKit cuida da conexão.
    const t = new AccessToken(this.chave, this.segredo, { identity: identidade(usuarioId), name: nome, ttl: '2m' });
    t.addGrant({
      roomJoin: true,
      room: sala(canalId),
      canSubscribe: true,
      canPublish: falar,
      canPublishSources: [TrackSource.MICROPHONE],
      canPublishData: false,
      canUpdateOwnMetadata: false,
    });
    return t.toJwt();
  }

  private async tentar(oque: string, fn: () => Promise<unknown>) {
    for (let i = 0; i < 3; i++) {
      try {
        await fn();
        return;
      } catch (e) {
        const x = e as { status?: number; code?: string };
        if (x.status === 404 || x.code === 'not_found') return; // já não estava na sala
        if (i === 2) this.log(`LiveKit: falha ao ${oque}`, e);
        else await new Promise((r) => setTimeout(r, 200 * (i + 1)));
      }
    }
  }
  remover(canalId: number, usuarioId: number) {
    return this.tentar('remover participante', () =>
      this.api.removeParticipant(sala(canalId), identidade(usuarioId), { revokeTokenTs: BigInt(Math.floor(Date.now() / 1000)) }),
    );
  }
  permitirFala(canalId: number, usuarioId: number, falar: boolean) {
    return this.tentar('mudar permissão', () =>
      this.api.updateParticipant(sala(canalId), identidade(usuarioId), {
        permission: {
          canSubscribe: true,
          canPublish: falar,
          canPublishSources: [TrackSource.MICROPHONE],
          canPublishData: false,
        },
      }),
    );
  }
}
