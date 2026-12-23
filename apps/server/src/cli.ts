import { createInterface } from 'node:readline';
import { existsSync } from 'node:fs';
import { zIdent, zNomeRp, zSenha, zUsuario } from '@radio/shared';
import type { ZodType } from 'zod';
import { Banco } from './db';
import { codigoAleatorio, gerarHash } from './contas';
import { Dados } from './dados';
import { semear } from './exemplo';

const caminho = process.env.BANCO ?? './dados/radio.db';
const [comando, ...args] = process.argv.slice(2);

const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
const linhas = rl[Symbol.asyncIterator]();
async function perguntar(texto: string, oculto = false): Promise<string> {
  process.stdout.write(texto);
  const interno = rl as unknown as { _writeToOutput: (s: string) => void };
  const original = interno._writeToOutput;
  if (oculto) interno._writeToOutput = () => {};
  const { value, done } = await linhas.next();
  interno._writeToOutput = original;
  if (oculto) process.stdout.write('\n');
  if (done) throw new Error('Cancelado.');
  return value;
}
async function pedir(texto: string, esquema: ZodType<string>, oculto = false): Promise<string> {
  for (;;) {
    const r = esquema.safeParse(await perguntar(texto, oculto));
    if (r.success) return r.data;
    console.log(`  ${r.error.issues[0].message}`);
  }
}

async function criarAdmin(db: Banco, dados: Dados) {
  console.log('\nCriar Administrador Geral\n(a senha não aparece enquanto você digita)\n');
  const usuario = await pedir('Usuário para entrar: ', zUsuario);
  if (dados.senhaDe(usuario)) throw new Error('Este usuário já existe. Escolha outro.');
  const nome = await pedir('Nome de RP: ', zNomeRp);
  const ident = await pedir('Identificação (ex.: ADM-001): ', zIdent);
  const senha = await pedir('Senha (mínimo 8 caracteres): ', zSenha, true);
  if ((await perguntar('Repita a senha: ', true)) !== senha) throw new Error('As senhas são diferentes. Rode o comando de novo.');
  db.exec(
    `INSERT INTO usuarios (usuario, senha_hash, nome_rp, ident, papel, criado_em) VALUES (?,?,?,?,'geral',?)`,
    usuario, await gerarHash(senha), nome, ident, Date.now(),
  );
  dados.registrar(null, null, 'Criou Administrador Geral', `${ident} ${nome}`);
  console.log(`\nPronto! Abra o app e entre com o usuário "${usuario}".`);
}

async function main() {
  if (comando === 'backup') {
    const destino = args[0] ?? `./dados/backup-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.db`;
    if (existsSync(destino)) throw new Error('Já existe um arquivo com esse nome.');
    const db = new Banco(caminho);
    db.raw.prepare('VACUUM INTO ?').run(destino);
    db.fechar();
    console.log(`Backup salvo em ${destino}`);
    return;
  }
  if (!['criar-admin', 'redefinir-senha', 'exemplo'].includes(comando)) {
    console.log('Comandos: criar-admin | redefinir-senha <usuario> | backup [arquivo] | exemplo (só desenvolvimento)');
    process.exitCode = 1;
    return;
  }
  const db = new Banco(caminho);
  const dados = new Dados(db);
  try {
    if (comando === 'criar-admin') await criarAdmin(db, dados);
    if (comando === 'redefinir-senha') {
      const u = dados.senhaDe(args[0] ?? '');
      if (!u) throw new Error('Usuário não encontrado. Uso: redefinir-senha <usuario>');
      const senha = codigoAleatorio(10);
      db.exec('UPDATE usuarios SET senha_hash = ?, trocar_senha = 1, suspenso = 0 WHERE id = ?', await gerarHash(senha), u.id);
      db.exec('DELETE FROM sessoes WHERE usuario_id = ?', u.id);
      dados.registrar(null, null, 'Redefiniu senha pelo servidor', args[0]);
      console.log(`Senha temporária: ${senha}\nEla precisa ser trocada no primeiro acesso.`);
    }
    if (comando === 'exemplo') await semear(db, dados);
  } finally {
    db.fechar();
  }
}

main()
  .catch((e: Error) => {
    console.error(`\nErro: ${e.message}`);
    process.exitCode = 1;
  })
  .finally(() => rl.close());