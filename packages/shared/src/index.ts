import { z } from 'zod';

// ---------------------------------------------------------------- Constantes
export const MAX_SECUNDARIOS = 3;
export const TEMPO_MAX_FALA_MS = 60_000;
export const AVISO_FALA_MS = 50_000;
/** Quem transmite avisa o servidor a cada segundo; sem aviso por este tempo, perde a vez. */
export const KEEPALIVE_MS = 1_000;
export const KEEPALIVE_LIMITE_MS = 4_000;

export type Papel = 'geral' | 'admin_corp' | 'membro';
export const NOMES_PAPEL: Record<Papel, string> = {
  geral: 'Administrador Geral',
  admin_corp: 'Administrador da Corporação',
  membro: 'Membro',
};

export const STATUS = ['disponivel', 'patrulha', 'ocorrencia', 'fora'] as const;
export type Status = (typeof STATUS)[number];
export const NOMES_STATUS: Record<Status, string> = {
  disponivel: 'Disponível',
  patrulha: 'Em patrulha',
  ocorrencia: 'Em ocorrência',
  fora: 'Fora de serviço',
};

// ---------------------------------------------------------------- Validações
const texto = (nome: string, min: number, max: number) =>
  z
    .string({ error: `${nome}: preencha este campo.` })
    .trim()
    .min(min, min === 1 ? `${nome}: preencha este campo.` : `${nome}: use pelo menos ${min} caracteres.`)
    .max(max, `${nome}: use no máximo ${max} caracteres.`);

export const zId = z.number().int().positive();
export const zUsuario = z
  .string({ error: 'Usuário: preencha este campo.' })
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9._-]{3,24}$/, 'Usuário: use de 3 a 24 letras sem acento, números, ponto, hífen ou sublinhado.');
export const zSenha = z
  .string({ error: 'Senha: preencha este campo.' })
  .min(8, 'Senha: use pelo menos 8 caracteres.')
  .max(128, 'Senha: use no máximo 128 caracteres.');
export const zNomeRp = texto('Nome de RP', 2, 40);
export const zIdent = texto('Identificação', 1, 16);
export const zStatus = z.enum(STATUS);
const zPapel = z.enum(['geral', 'admin_corp', 'membro']);

export const esqLogin = z.object({
  usuario: z.string().trim().toLowerCase().min(1, 'Informe o usuário.').max(64),
  senha: z.string().min(1, 'Informe a senha.').max(256),
  manter: z.boolean().default(false),
});
export const esqCadastro = z.object({
  codigo: z.string().trim().toUpperCase().min(4, 'Informe o código de convite.').max(32),
  usuario: zUsuario,
  senha: zSenha,
  nomeRp: zNomeRp,
  ident: zIdent,
  manter: z.boolean().default(false),
});
/** Criação do Administrador Geral pelo dono do servidor. */
export const esqGeral = z.object({
  codigo: z.string().trim().min(1, 'Informe o código do servidor.').max(256),
  usuario: zUsuario,
  senha: zSenha,
  nomeRp: zNomeRp,
  ident: zIdent,
});
export const esqBackup = z.object({
  formato: z.literal('radio-rp', { error: 'Este arquivo não é um backup do Rádio RP.' }),
  versao: z.number().int().positive(),
  em: z.number(),
  tabelas: z.record(z.string(), z.array(z.record(z.string(), z.union([z.string(), z.number(), z.null()])))),
});
export const esqUsarConvite = z.object({
  codigo: z.string().trim().toUpperCase().min(4, 'Informe o código de convite.').max(32),
  ident: zIdent.optional(),
});
export const esqTrocarSenha = z.object({ atual: z.string().min(1, 'Informe a senha atual.').max(256), nova: zSenha });

const zLogo = z
  .string()
  .max(280_000, 'Logo: use uma imagem de até 200 KB.')
  .regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/, 'Logo: use uma imagem PNG, JPG ou WebP.')
  .nullable();
export const esqCorp = z.object({
  nome: texto('Nome', 2, 60),
  sigla: texto('Sigla', 1, 8),
  cor: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Cor: escolha uma cor válida.'),
  logo: zLogo.optional(),
});
export const esqCorpEditar = esqCorp.partial().extend({ ativa: z.boolean().optional() });

export const esqUsuarioCriar = z.object({
  usuario: zUsuario,
  nomeRp: zNomeRp,
  ident: zIdent,
  papel: zPapel,
  corpId: zId.nullable(),
});
export const esqUsuarioEditar = z.object({
  nomeRp: zNomeRp.optional(),
  ident: zIdent.optional(),
  patenteId: zId.nullable().optional(),
  suspenso: z.boolean().optional(),
  papel: zPapel.optional(),
  corpId: zId.nullable().optional(),
});

export const esqConvite = z.object({
  validadeHoras: z.number().int().min(1, 'Validade: mínimo de 1 hora.').max(24 * 90, 'Validade: máximo de 90 dias.'),
  limiteUsos: z.number().int().min(1, 'Usos: mínimo de 1.').max(500, 'Usos: máximo de 500.'),
  patenteId: zId.nullable().optional(),
});
export const esqPatente = z.object({ nome: texto('Patente', 1, 40) });
export const esqOrdem = z.object({ ids: z.array(zId).max(200) });

export const esqRegra = z
  .object({
    corpId: zId,
    patenteId: zId.nullable(),
    usuarioId: zId.nullable(),
    ouvir: z.boolean(),
    falar: z.boolean(),
  })
  .refine((r) => !(r.patenteId && r.usuarioId), 'Cada regra vale para uma patente ou para uma pessoa, não para as duas.')
  .refine((r) => r.ouvir || !r.falar, 'Para falar em um canal, a pessoa também precisa poder ouvir.');
export const esqCanalCriar = z.object({
  nome: texto('Nome do canal', 1, 40),
  corpIds: z.array(zId).min(1, 'Escolha pelo menos uma corporação.').max(50),
  integrado: z.boolean().default(false),
});
export const esqCanalEditar = z.object({
  nome: texto('Nome do canal', 1, 40).optional(),
  corpIds: z.array(zId).min(1, 'Escolha pelo menos uma corporação.').max(50).optional(),
  regras: z.array(esqRegra).max(500).optional(),
});

// Fichas, prisões e multas, que ficam no bot do Discord
/** Só letras, números, hífen e sublinhado: o número vai dentro do endereço chamado no bot. */
export const zCidadaoId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, 'Este cidadão não é válido. Busque de novo.');
export const esqBusca = z.object({ busca: texto('Busca', 2, 60) });
const registroPolicial = {
  /** Gerado pelo app uma vez por formulário. Enviar de novo com o mesmo número não repete a prisão nem a multa. */
  pedido: z.uuid('O pedido não é válido. Abra o formulário de novo.'),
  cidadaoId: zCidadaoId,
  motivo: texto('Motivo', 3, 500),
};
export const esqPrisao = z.object({
  ...registroPolicial,
  meses: z.number({ error: 'Meses: informe um número.' }).int('Meses: use um número inteiro.').min(1, 'Meses: mínimo de 1.').max(9_999, 'Meses: máximo de 9999.'),
});
export const esqMulta = z.object({
  ...registroPolicial,
  valor: z.number({ error: 'Valor: informe um número.' }).int('Valor: use um número inteiro, sem centavos.').min(1, 'Valor: mínimo de 1.').max(1_000_000_000, 'Valor: alto demais.'),
});

// Eventos da conexão ao vivo
export const esqEntrar = z.object({
  principal: zId.nullable(),
  secundarios: z.array(zId).max(MAX_SECUNDARIOS, `Escute no máximo ${MAX_SECUNDARIOS} canais secundários.`),
});
export const esqVazio = z.object({});
export const esqCanalRef = z.object({ canalId: zId });
export const esqStatus = z.object({ status: zStatus });
export const esqEncerrarEmergencia = z.object({ canalId: zId, usuarioId: zId });

// ---------------------------------------------------------------- Tipos
export interface Corporacao {
  id: number;
  nome: string;
  sigla: string;
  cor: string;
  logo: string | null;
  ativa: boolean;
  membros?: number;
}
export interface Patente {
  id: number;
  corpId: number;
  nome: string;
  posicao: number;
}
export interface Usuario {
  id: number;
  usuario: string;
  nomeRp: string;
  ident: string;
  papel: Papel;
  corpId: number | null;
  patenteId: number | null;
  suspenso: boolean;
  trocarSenha: boolean;
  online?: boolean;
}
export interface Eu extends Usuario {
  corp: Corporacao | null;
  patente: string | null;
  /** O bot está ligado e a pessoa pode usar as fichas. */
  fichas: boolean;
}
export interface Cidadao {
  id: string;
  nome: string;
  documento: string | null;
  procurado: boolean;
}
export interface Prisao {
  id: string;
  em: number;
  motivo: string;
  meses: number;
  oficial: string;
}
export interface Multa {
  id: string;
  em: number;
  motivo: string;
  valor: number;
  oficial: string;
  paga: boolean | null;
}
export interface Ficha {
  cidadao: Cidadao;
  prisoes: Prisao[];
  multas: Multa[];
}
export type CopiaBanco = z.infer<typeof esqBackup>;
export type Regra = z.infer<typeof esqRegra>;
export interface CanalAdmin {
  id: number;
  nome: string;
  integrado: boolean;
  corpIds: number[];
  regras: Regra[];
}
export interface Convite {
  id: number;
  codigo: string;
  corpId: number;
  patenteId: number | null;
  limiteUsos: number;
  usos: number;
  expiraEm: number;
  revogado: boolean;
}
/** Filtros do registro de ações. O que não é ficha, prisão, multa nem emergência cai em "painel". */
export const NOMES_FILTRO_REGISTRO = {
  tudo: 'Tudo',
  prisoes: 'Prisões',
  multas: 'Multas',
  fichas: 'Fichas abertas',
  emergencias: 'Emergências',
  painel: 'Contas, convites e painéis',
} as const;
export type FiltroRegistro = keyof typeof NOMES_FILTRO_REGISTRO;
export interface Registro {
  id: number;
  em: number;
  autor: string;
  acao: string;
  alvo: string;
  detalhes: string;
}

/** Identificação de uma pessoa como aparece no rádio. */
export interface Pessoa {
  id: number;
  nomeRp: string;
  ident: string;
  patente: string | null;
  corpId: number | null;
  corpSigla: string | null;
  corpCor: string | null;
}
export interface MembroOnline extends Pessoa {
  status: Status;
  secundario: boolean;
}
export interface Vez extends Pessoa {
  desde: number;
  emergencia: boolean;
}
export interface Emergencia extends Pessoa {
  desde: number;
  podeEncerrar?: boolean;
}
export interface CanalRadio {
  id: number;
  nome: string;
  integrado: boolean;
  siglas: string[];
  podeFalar: boolean;
  pessoas: number;
  vez: Vez | null;
  emergencias: Emergencia[];
  /** Só vem preenchido nos canais em que a pessoa está. */
  membros: MembroOnline[];
}
export interface AcessoVoz {
  canalId: number;
  podeFalar: boolean;
}
export type Resposta<T = object> = ({ ok: true } & T) | { ok: false; codigo: string; erro: string };

export type MotivoFim = 'soltou' | 'tempo' | 'emergencia' | 'conexao' | 'permissao' | 'saiu';

export interface EventosServidor {
  canais: (c: CanalRadio[]) => void;
  /** Mudança de vez: evento pequeno, enviado na hora. */
  vez: (d: { canalId: number; vez: Vez | null }) => void;
  eu: (e: Eu) => void;
  'vez:perdida': (d: { canalId: number; motivo: MotivoFim }) => void;
  'vez:aviso': (d: { canalId: number; restamMs: number }) => void;
  emergencia: (d: { canalId: number; pessoa: Emergencia }) => void;
  /** O acesso mudou: o app deve sair dos canais que não estão mais na lista. */
  'radio:acesso': (d: { principal: number | null; secundarios: number[]; motivo: string }) => void;
  'sessao:fim': (d: { codigo: string; motivo: string }) => void;
  'painel:mudou': () => void;
}
export interface EventosCliente {
  /** Mede o tempo de ida e volta até o servidor. */
  'radio:ping': (d: object, cb: (r: Resposta) => void) => void;
  'radio:entrar': (
    d: z.infer<typeof esqEntrar>,
    cb: (r: Resposta<{ principal: number | null; secundarios: number[]; acessos: AcessoVoz[] }>) => void,
  ) => void;
  'vez:pedir': (d: { canalId: number }, cb: (r: Resposta<{ maxMs: number }>) => void) => void;
  'vez:soltar': (d: { canalId: number }) => void;
  'vez:viva': (d: { canalId: number }) => void;
  'status:mudar': (d: { status: Status }, cb: (r: Resposta) => void) => void;
  'emergencia:iniciar': (d: { canalId: number }, cb: (r: Resposta) => void) => void;
  'emergencia:encerrar': (d: { canalId: number; usuarioId: number }, cb: (r: Resposta) => void) => void;
}
