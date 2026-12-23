import { AVISO_FALA_MS, KEEPALIVE_LIMITE_MS, TEMPO_MAX_FALA_MS, type MotivoFim } from '@radio/shared';

export interface DetentorVez {
  usuarioId: number;
  desde: number;
  emergencia: boolean;
}
interface Interno extends DetentorVez {
  vivo: number;
  avisou: boolean;
}

/**
 * Controle da vez: no máximo uma pessoa por canal.
 * Não depende de rede nem de relógio real, para poder ser testado com precisão.
 */
export class ControleVez {
  private canais = new Map<number, Interno>();

  constructor(
    private ao: {
      mudou: (canalId: number) => void;
      perdeu: (canalId: number, usuarioId: number, motivo: MotivoFim) => void;
      aviso: (canalId: number, usuarioId: number) => void;
    },
    private agora: () => number = Date.now,
  ) {}

  atual(canalId: number): DetentorVez | null {
    return this.canais.get(canalId) ?? null;
  }

  /** Retorna true se a pessoa ficou com a vez. */
  pedir(canalId: number, usuarioId: number, emergencia: boolean): boolean {
    const t = this.agora();
    const atual = this.canais.get(canalId);
    if (atual?.usuarioId === usuarioId) {
      atual.vivo = t;
      atual.emergencia ||= emergencia;
      return true;
    }
    if (atual && !(emergencia && !atual.emergencia)) return false;
    this.canais.set(canalId, { usuarioId, desde: t, emergencia, vivo: t, avisou: false });
    if (atual) this.ao.perdeu(canalId, atual.usuarioId, 'emergencia');
    this.ao.mudou(canalId);
    return true;
  }

  viva(canalId: number, usuarioId: number) {
    const a = this.canais.get(canalId);
    if (a?.usuarioId === usuarioId) a.vivo = this.agora();
  }

  soltar(canalId: number, usuarioId: number, motivo: MotivoFim = 'soltou') {
    const a = this.canais.get(canalId);
    if (a?.usuarioId !== usuarioId) return;
    this.canais.delete(canalId);
    if (motivo !== 'soltou') this.ao.perdeu(canalId, usuarioId, motivo);
    this.ao.mudou(canalId);
  }

  soltarTudo(usuarioId: number, motivo: MotivoFim) {
    for (const [c, a] of [...this.canais]) if (a.usuarioId === usuarioId) this.soltar(c, usuarioId, motivo);
  }

  /** Chamado várias vezes por segundo: aplica o limite de tempo e derruba quem parou de responder. */
  conferir() {
    const t = this.agora();
    for (const [canalId, a] of [...this.canais]) {
      if (t - a.desde >= TEMPO_MAX_FALA_MS) this.soltar(canalId, a.usuarioId, 'tempo');
      else if (t - a.vivo >= KEEPALIVE_LIMITE_MS) this.soltar(canalId, a.usuarioId, 'conexao');
      else if (!a.avisou && t - a.desde >= AVISO_FALA_MS) {
        a.avisou = true;
        this.ao.aviso(canalId, a.usuarioId);
      }
    }
  }
}
