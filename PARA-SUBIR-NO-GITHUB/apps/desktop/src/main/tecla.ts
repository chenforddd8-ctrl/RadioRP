import koffi from 'koffi';
import { UiohookKey, uIOhook } from 'uiohook-napi';
import type { Tecla } from '../ponte';

const NOMES: Record<string, string> = {
  CapsLock: 'Caps Lock', Space: 'Espaço', Ctrl: 'Ctrl esquerdo', CtrlRight: 'Ctrl direito', Alt: 'Alt esquerdo',
  AltRight: 'Alt Gr', Shift: 'Shift esquerdo', ShiftRight: 'Shift direito', Meta: 'Windows esquerda', MetaRight: 'Windows direita',
  ArrowUp: 'Seta para cima', ArrowDown: 'Seta para baixo', ArrowLeft: 'Seta para a esquerda', ArrowRight: 'Seta para a direita',
  PageUp: 'Page Up', PageDown: 'Page Down', Insert: 'Insert', Delete: 'Delete', PrintScreen: 'Print Screen',
  NumLock: 'Num Lock', ScrollLock: 'Scroll Lock', Backquote: 'Aspas (ao lado do 1)', Tab: 'Tab', Enter: 'Enter',
};
const porCodigo = new Map(Object.entries(UiohookKey).map(([nome, codigo]) => [codigo as number, nome]));
const nomeTecla = (codigo: number) => {
  const n = porCodigo.get(codigo);
  if (!n) return `Tecla ${codigo}`;
  return NOMES[n] ?? n.replace(/^Numpad/, 'Numérico ');
};
const nomeMouse = (b: number) => (b === 3 ? 'Botão do meio do mouse' : `Botão lateral ${b - 3} do mouse`);

const user32 = koffi.load('user32.dll');
const GetAsyncKeyState = user32.func('short __stdcall GetAsyncKeyState(int vKey)') as (vk: number) => number;
const MapVirtualKeyW = user32.func('uint32_t __stdcall MapVirtualKeyW(uint32_t code, uint32_t type)') as (c: number, t: number) => number;

/** Código da tecla no Windows, para perguntar diretamente se ela ainda está abaixada. */
function codigoWindows(t: Tecla): number {
  if (t.tipo === 'mouse') return ({ 3: 0x04, 4: 0x05, 5: 0x06 } as Record<number, number>)[t.codigo] ?? 0;
  const f = /^F(1[3-9]|2[0-4])$/.exec(porCodigo.get(t.codigo) ?? '');
  if (f) return 0x70 + Number(f[1]) - 1;
  const estendida = t.codigo > 0xff;
  return MapVirtualKeyW(estendida ? 0xe000 | (t.codigo & 0xff) : t.codigo, 3 /* MAPVK_VSC_TO_VK_EX */);
}
const abaixada = (vk: number) => (GetAsyncKeyState(vk) & 0x8000) !== 0;

/**
 * Escuta a tecla de falar em qualquer programa, sem bloqueá-la para o jogo.
 * Só a tecla escolhida é observada; as demais são ignoradas e nada é guardado.
 */
export class TeclaGlobal {
  funciona = false;
  private atual: Tecla = { tipo: 'tecla', codigo: UiohookKey.CapsLock, nome: 'Caps Lock' };
  private pressionada = false;
  private vigia: NodeJS.Timeout | null = null;
  private captura: ((t: Tecla | null) => void) | null = null;

  constructor(private avisar: (pressionada: boolean) => void) {
    uIOhook.on('keydown', (e) => {
      if (this.captura) {
        this.concluir(e.keycode === UiohookKey.Escape ? null : { tipo: 'tecla', codigo: e.keycode, nome: nomeTecla(e.keycode) });
      } else if (this.atual.tipo === 'tecla' && e.keycode === this.atual.codigo) this.descer();
    });
    uIOhook.on('keyup', (e) => {
      if (this.atual.tipo === 'tecla' && e.keycode === this.atual.codigo) this.subir();
    });
    uIOhook.on('mousedown', (e) => {
      const b = Number(e.button);
      if (this.captura) {
        // Botões esquerdo e direito ficam de fora: são usados o tempo todo.
        if (b >= 3 && b <= 5) this.concluir({ tipo: 'mouse', codigo: b, nome: nomeMouse(b) });
      } else if (this.atual.tipo === 'mouse' && b === this.atual.codigo) this.descer();
    });
    uIOhook.on('mouseup', (e) => {
      if (this.atual.tipo === 'mouse' && Number(e.button) === this.atual.codigo) this.subir();
    });
  }

  iniciar() {
    try {
      uIOhook.start();
      this.funciona = true;
    } catch (e) {
      console.error('Tecla global indisponível:', e);
    }
  }
  parar() {
    this.subir();
    if (this.funciona) uIOhook.stop();
    this.funciona = false;
  }
  definir(t: Tecla) {
    this.subir();
    this.atual = t;
  }
  capturar(): Promise<Tecla | null> {
    this.captura?.(null);
    this.subir();
    return new Promise((ok) => (this.captura = ok));
  }
  private concluir(t: Tecla | null) {
    const c = this.captura;
    this.captura = null;
    c?.(t);
  }

  private descer() {
    if (this.pressionada) return; // repetição automática do teclado
    this.pressionada = true;
    this.avisar(true);
    // Segurança: se o Windows não entregar o "soltar" (ex.: tela de bloqueio), descobre perguntando
    // a cada 100 ms se a tecla segue abaixada. Só vale depois que uma leitura confirmar que o código está certo.
    // A primeira não basta: às vezes o aviso de "apertou" chega antes de o Windows marcar a tecla como abaixada.
    const vk = codigoWindows(this.atual);
    if (vk) {
      let confirmada = abaixada(vk);
      let falhas = 0;
      this.vigia = setInterval(() => {
        const sim = abaixada(vk);
        confirmada ||= sim;
        falhas = sim ? 0 : falhas + 1;
        if (confirmada && falhas >= 2) this.subir();
      }, 100);
    }
  }
  /** Encerra a transmissão pela tecla. Também usado quando o PC bloqueia ou suspende. */
  subir() {
    if (this.vigia) clearInterval(this.vigia);
    this.vigia = null;
    if (!this.pressionada) return;
    this.pressionada = false;
    this.avisar(false);
  }
}
