import type { EventosServidor } from '@radio/shared';

/** Um WebSocket visto pelo rádio, seja o da Cloudflare ou o dos testes. */
export interface Fio {
  enviar(d: string | Uint8Array): void;
  fechar(): void;
}

/** Uma conexão aberta: conta mensagens (contra abuso) e sabe quando deu sinal de vida pela última vez. */
export class Linha {
  visto = Date.now();
  aberta = true;
  private creditos = 60;
  private creditosVoz = 100;
  private ultimo = Date.now();

  constructor(private fio: Fio) {}

  emit<E extends keyof EventosServidor>(evento: E, dados?: Parameters<EventosServidor[E]>[0]) {
    this.bruto(JSON.stringify([evento, dados ?? null]));
  }
  bruto(d: string | Uint8Array) {
    if (!this.aberta) return;
    try {
      this.fio.enviar(d);
    } catch {
      /* caiu neste instante; o aviso de fechamento vem em seguida */
    }
  }
  /** Eventos: 20 por segundo. Voz: 40 pedaços por segundo (o app manda 25). */
  permitir(voz: boolean): boolean {
    const t = Date.now();
    const s = (t - this.ultimo) / 1000;
    this.ultimo = this.visto = t;
    this.creditos = Math.min(60, this.creditos + s * 20);
    this.creditosVoz = Math.min(100, this.creditosVoz + s * 40);
    if (voz ? this.creditosVoz < 1 : this.creditos < 1) return false;
    if (voz) this.creditosVoz--;
    else this.creditos--;
    return true;
  }
  fechar() {
    if (!this.aberta) return;
    this.aberta = false;
    try {
      this.fio.fechar();
    } catch {
      /* já estava fechado */
    }
  }
}
