/** Contrato entre a janela (sem privilégios) e o processo principal do Electron. */
export interface Tecla {
  tipo: 'tecla' | 'mouse';
  codigo: number;
  nome: string;
}
export interface Config {
  servidor: string;
  ptt: Tecla;
  microfone: string;
  saida: string;
  volume: number;
  volumeSons: number;
  volumesCanais: Record<string, number>;
  efeito: boolean;
  intensidade: number;
  iniciarComWindows: boolean;
  bandeja: boolean;
  ultimoUsuario: string;
  ultimoPrincipal: number | null;
  ultimosSecundarios: number[];
}
export type EstadoAtualizacao = { fase: 'nenhuma' } | { fase: 'baixando' } | { fase: 'pronta'; versao: string };

export interface Ponte {
  info: { versao: string; servidorPadrao: string; perfil: string };
  config: { ler(): Promise<Config>; gravar(c: Partial<Config>): Promise<Config> };
  sessao: { ler(): Promise<string | null>; gravar(token: string): Promise<boolean>; limpar(): Promise<void> };
  aoPtt(cb: (pressionada: boolean) => void): void;
  /** Espera a próxima tecla ou botão do mouse. Esc cancela e retorna null. */
  capturarTecla(): Promise<Tecla | null>;
  teclaGlobalFunciona(): Promise<boolean>;
  compacto(ligado: boolean): Promise<void>;
  janela(acao: 'minimizar' | 'maximizar' | 'fechar'): void;
  estado(texto: string, transmitindo: boolean): void;
  abrirPrivacidadeMicrofone(): void;
  aoAtualizar(cb: (e: EstadoAtualizacao) => void): void;
  instalarAtualizacao(): void;
}
declare global {
  interface Window {
    radio: Ponte;
  }
}
