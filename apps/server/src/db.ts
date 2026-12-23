/** Cada item é uma versão do banco. Nunca edite um item já publicado: acrescente outro no fim. */
const MIGRACOES: string[] = [
  `
  CREATE TABLE corporacoes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nome TEXT NOT NULL COLLATE NOCASE UNIQUE,
    sigla TEXT NOT NULL COLLATE NOCASE UNIQUE,
    cor TEXT NOT NULL,
    logo TEXT,
    ativa INTEGER NOT NULL DEFAULT 1,
    criada_em INTEGER NOT NULL
  );
  CREATE TABLE patentes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    corp_id INTEGER NOT NULL REFERENCES corporacoes(id) ON DELETE CASCADE,
    nome TEXT NOT NULL COLLATE NOCASE,
    posicao INTEGER NOT NULL,
    UNIQUE (corp_id, nome)
  );
  CREATE TABLE usuarios (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    usuario TEXT NOT NULL COLLATE NOCASE UNIQUE,
    senha_hash TEXT NOT NULL,
    nome_rp TEXT NOT NULL,
    ident TEXT NOT NULL COLLATE NOCASE,
    papel TEXT NOT NULL CHECK (papel IN ('geral','admin_corp','membro')),
    corp_id INTEGER REFERENCES corporacoes(id) ON DELETE SET NULL,
    patente_id INTEGER REFERENCES patentes(id) ON DELETE SET NULL,
    suspenso INTEGER NOT NULL DEFAULT 0,
    trocar_senha INTEGER NOT NULL DEFAULT 0,
    criado_em INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX usuarios_ident ON usuarios (corp_id, ident) WHERE corp_id IS NOT NULL;
  CREATE TABLE canais (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nome TEXT NOT NULL COLLATE NOCASE,
    integrado INTEGER NOT NULL DEFAULT 0,
    criado_em INTEGER NOT NULL
  );
  CREATE TABLE canal_corporacoes (
    canal_id INTEGER NOT NULL REFERENCES canais(id) ON DELETE CASCADE,
    corp_id INTEGER NOT NULL REFERENCES corporacoes(id) ON DELETE CASCADE,
    PRIMARY KEY (canal_id, corp_id)
  );
  CREATE TABLE canal_permissoes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    canal_id INTEGER NOT NULL REFERENCES canais(id) ON DELETE CASCADE,
    corp_id INTEGER NOT NULL REFERENCES corporacoes(id) ON DELETE CASCADE,
    patente_id INTEGER REFERENCES patentes(id) ON DELETE CASCADE,
    usuario_id INTEGER REFERENCES usuarios(id) ON DELETE CASCADE,
    ouvir INTEGER NOT NULL,
    falar INTEGER NOT NULL,
    CHECK (patente_id IS NULL OR usuario_id IS NULL)
  );
  CREATE INDEX canal_permissoes_canal ON canal_permissoes (canal_id);
  CREATE TABLE convites (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    codigo TEXT NOT NULL UNIQUE,
    corp_id INTEGER NOT NULL REFERENCES corporacoes(id) ON DELETE CASCADE,
    patente_id INTEGER REFERENCES patentes(id) ON DELETE SET NULL,
    limite_usos INTEGER NOT NULL,
    usos INTEGER NOT NULL DEFAULT 0,
    expira_em INTEGER NOT NULL,
    revogado INTEGER NOT NULL DEFAULT 0,
    criado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    criado_em INTEGER NOT NULL
  );
  CREATE TABLE sessoes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    manter INTEGER NOT NULL,
    criada_em INTEGER NOT NULL,
    expira_em INTEGER NOT NULL
  );
  CREATE TABLE registro (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    em INTEGER NOT NULL,
    autor_id INTEGER,
    autor TEXT NOT NULL,
    corp_id INTEGER,
    acao TEXT NOT NULL,
    alvo TEXT NOT NULL DEFAULT '',
    detalhes TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX registro_corp ON registro (corp_id, id);
  `,
  `
  CREATE TABLE tentativas (
    chave TEXT PRIMARY KEY,
    n INTEGER NOT NULL,
    ate INTEGER NOT NULL
  );
  `,
];

export type Valor = string | number | null;

/** O mínimo que o rádio precisa de um SQLite: o da Cloudflare (worker.ts) ou o do Node (testes). */
export interface Motor {
  todos(sql: string, p: Valor[]): unknown[];
  /** Roda vários comandos de uma vez, sem parâmetros. */
  lote(sql: string): void;
  transacao<T>(fn: () => T): T;
}

export class Banco {
  constructor(private motor: Motor) {
    motor.lote('CREATE TABLE IF NOT EXISTS versao (n INTEGER NOT NULL)');
    const versao = this.versao;
    if (versao > MIGRACOES.length) throw new Error('O banco é de uma versão mais nova do servidor. Atualize o servidor.');
    for (let i = versao; i < MIGRACOES.length; i++)
      this.transacao(() => {
        motor.lote(MIGRACOES[i]);
        motor.lote(`DELETE FROM versao; INSERT INTO versao (n) VALUES (${i + 1});`);
      });
  }
  get versao() {
    return this.um<{ n: number }>('SELECT n FROM versao')?.n ?? 0;
  }

  um<T>(sql: string, ...p: Valor[]): T | undefined {
    return this.motor.todos(sql, p)[0] as T | undefined;
  }
  todos<T>(sql: string, ...p: Valor[]): T[] {
    return this.motor.todos(sql, p) as T[];
  }
  exec(sql: string, ...p: Valor[]): void {
    this.motor.todos(sql, p);
  }
  /** Insere e devolve o número da linha nova. */
  inserir(sql: string, ...p: Valor[]): number {
    return Number(this.um<{ id: number }>(`${sql} RETURNING id`, ...p)!.id);
  }
  transacao<T>(fn: () => T): T {
    return this.motor.transacao(fn);
  }
}
