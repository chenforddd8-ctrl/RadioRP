import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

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
];

type Valor = string | number | null;

export class Banco {
  readonly raw: DatabaseSync;

  constructor(caminho: string) {
    if (caminho !== ':memory:') mkdirSync(dirname(caminho), { recursive: true });
    this.raw = new DatabaseSync(caminho);
    this.raw.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    this.migrar();
  }

  private migrar() {
    const versao = this.um<{ user_version: number }>('PRAGMA user_version')!.user_version;
    if (versao > MIGRACOES.length) throw new Error('O banco é de uma versão mais nova do servidor. Atualize o servidor.');
    for (let i = versao; i < MIGRACOES.length; i++) {
      this.transacao(() => {
        this.raw.exec(MIGRACOES[i]);
        this.raw.exec(`PRAGMA user_version = ${i + 1}`);
      });
    }
  }

  um<T>(sql: string, ...p: Valor[]): T | undefined {
    return this.raw.prepare(sql).get(...p) as T | undefined;
  }
  todos<T>(sql: string, ...p: Valor[]): T[] {
    return this.raw.prepare(sql).all(...p) as T[];
  }
  exec(sql: string, ...p: Valor[]): { id: number; mudou: number } {
    const r = this.raw.prepare(sql).run(...p);
    return { id: Number(r.lastInsertRowid), mudou: Number(r.changes) };
  }
  transacao<T>(fn: () => T): T {
    this.raw.exec('BEGIN IMMEDIATE');
    try {
      const r = fn();
      this.raw.exec('COMMIT');
      return r;
    } catch (e) {
      this.raw.exec('ROLLBACK');
      throw e;
    }
  }
  get aberto() {
    return this.raw.isOpen;
  }
  fechar() {
    this.raw.close();
  }
}
