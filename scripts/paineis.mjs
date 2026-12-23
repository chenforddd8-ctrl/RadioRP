// Percorre os painéis clicando como uma pessoa faria. Uso: node scripts/paineis.mjs
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { LOCAL, subir } from './servicos.mjs';
import { abrirApp } from './janela.mjs';

const FOTOS = process.env.FOTOS || join(LOCAL, 'fotos');
rmSync(join(LOCAL, 'paineis'), { recursive: true, force: true });
mkdirSync(join(LOCAL, 'paineis'), { recursive: true });
mkdirSync(FOTOS, { recursive: true });
const s = await subir({ banco: join(LOCAL, 'paineis', 'dados') });
const j = await abrirApp('teste-p', { servidor: 'http://192.168.99.99:1' }).catch(async (e) => (await s.parar(), Promise.reject(e)));
const { p } = j;
const foto = (n) => p.screenshot({ path: join(FOTOS, `${n}.png`) });
const botao = (n) => p.getByRole('button', { name: n, exact: true });
const aba = (n) => p.getByRole('tab', { name: n, exact: true }).click();
const dialogo = () => p.getByRole('dialog');
let passo = '';
const etapa = (n) => ((passo = n), console.log(`..    ${n}`));
let falhou = false;
try {
  etapa('Erro claro com endereço inválido e correção em Configurações avançadas');
  await p.getByText('Configurações avançadas').click();
  await p.getByLabel('Endereço do servidor').fill('http://radio.exemplo.com');
  await p.getByLabel('Usuário').fill('geral');
  await p.getByLabel('Senha').fill('teste1234');
  await botao('Entrar no rádio').click();
  await p.getByText('Use um endereço que comece com https://').waitFor();
  await foto('login');
  await p.getByLabel('Endereço do servidor').fill('http://localhost:3000');
  await botao('Entrar no rádio').click();

  etapa('Administrador Geral cria corporação');
  await botao('Painel geral').click();
  await botao('Nova corporação').click();
  await dialogo().getByLabel('Nome', { exact: true }).fill('Guarda Municipal');
  await dialogo().getByLabel('Sigla').fill('GM');
  await botao('Criar corporação').click();
  await p.getByRole('cell', { name: 'Guarda Municipal (GM)' }).waitFor();
  await foto('painel-geral');

  etapa('Cria o usuário que vai administrar e recebe a senha temporária');
  await aba('Usuários e administradores');
  await botao('Novo usuário').click();
  await dialogo().getByLabel('Usuário (para entrar)').fill('gm.chefe');
  await dialogo().getByLabel('Nome de RP').fill('Souza');
  await dialogo().getByLabel('Identificação').fill('GM-001');
  await dialogo().getByLabel('Papel').selectOption('admin_corp');
  await dialogo().getByLabel('Corporação').selectOption({ label: 'Guarda Municipal' });
  await botao('Criar usuário').click();
  const senha = await p.locator('dialog .copiavel code').innerText();
  await botao('Pronto').click();

  etapa('Cria canal integrado entre duas corporações');
  await aba('Canais');
  await botao('Novo canal integrado').click();
  await dialogo().getByLabel('Nome do canal').fill('Apoio Conjunto');
  await dialogo().getByLabel('Guarda Municipal (GM)').check();
  await dialogo().getByLabel('Polícia Militar (PM)').check();
  await botao('Criar canal').click();
  await p.getByRole('cell', { name: 'Apoio Conjunto Integrado' }).waitFor();
  await aba('Registro geral');
  await p.getByRole('cell', { name: 'Criou canal integrado' }).waitFor();
  await foto('registro');

  etapa('Administrador entra com a senha temporária e é obrigado a trocar');
  await botao('Sair da conta').click();
  await p.getByLabel('Usuário').fill('gm.chefe');
  await p.getByLabel('Senha').fill(senha);
  await botao('Entrar no rádio').click();
  await p.getByLabel('Senha temporária').fill(senha);
  await p.getByLabel('Nova senha', { exact: true }).fill('minha-senha-9');
  await p.getByLabel('Repita a nova senha').fill('minha-senha-9');
  await botao('Salvar nova senha').click();

  etapa('Cria patente, canal e convite');
  await botao('Corporação').click();
  await aba('Patentes');
  for (const n of ['Agente', 'Inspetor']) {
    await p.getByLabel('Nome da patente').fill(n);
    await botao('Criar patente').click();
    await p.getByRole('cell', { name: n, exact: true }).waitFor();
  }
  await botao('Subir Inspetor').click();
  await p.waitForFunction(() => document.querySelector('tbody tr td:nth-child(2)')?.textContent === 'Inspetor');
  await aba('Canais');
  await botao('Novo canal').click();
  await dialogo().getByLabel('Nome do canal').fill('Rondas');
  await botao('Criar canal').click();
  await p.getByRole('cell', { name: 'Rondas' }).waitFor();
  await aba('Convites');
  await p.getByLabel('Entra com a patente').selectOption({ label: 'Agente' });
  await botao('Gerar convite').click();
  const codigo = await p.locator('td .copiavel code').innerText();
  await foto('convites');

  etapa('Membro se cadastra com o convite e entra no canal');
  await botao('Sair da conta').click();
  await p.getByRole('tab', { name: 'Tenho um convite' }).click();
  await p.getByLabel('Código de convite').fill(codigo);
  await p.getByLabel('Nome de RP').fill('Farias');
  await p.getByLabel('Identificação').fill('GM-010');
  await p.getByLabel('Usuário').fill('farias');
  await p.getByLabel('Senha', { exact: true }).fill('senha-farias-1');
  await p.getByLabel('Repita a senha').fill('senha-farias-1');
  await botao('Criar conta e entrar').click();
  await p.locator('.canal .entrar').filter({ hasText: 'Rondas' }).click();
  await p.locator('.membros').getByText('Farias').waitFor();
  await p.locator('.membros').getByText('Agente').waitFor();
  if (await botao('Corporação').count()) throw new Error('membro não deveria ver o painel');
  if (!/[^\x20-\x7e]/.test(readFileSync(join(j.pasta, 'sessao.bin'), 'latin1'))) throw new Error('a sessão guardada não está cifrada');

  etapa('Configurações: teste de microfone mostra nível');
  await botao('Configurações').click();
  await botao('Testar microfone').click();
  await p.waitForFunction(() => Number(document.querySelector('#nivel-mic')?.dataset.nivel) > 0.2);
  await foto('configuracoes');

  etapa('Administrador limita o canal para só ouvir, com exceção para uma patente');
  await botao('Sair da conta').click();
  await p.getByLabel('Usuário').fill('gm.chefe');
  await p.getByLabel('Senha').fill('minha-senha-9');
  await botao('Entrar no rádio').click();
  await botao('Corporação').click();
  await foto('membros');
  await aba('Canais');
  await p.getByRole('row', { name: /Rondas/ }).getByRole('button', { name: 'Editar' }).click();
  await p.getByLabel('Acesso de todos os membros').selectOption('ouvir');
  await p.getByLabel('Adicionar exceção').selectOption({ label: 'Inspetor' });
  await p.getByLabel('Acesso de Patente: Inspetor').waitFor();
  await foto('permissoes');
  await botao('Salvar').click();
  await dialogo().waitFor({ state: 'detached' });

  etapa('Dono do servidor cria outro Administrador Geral com o código, baixa e restaura um backup');
  await botao('Sair da conta').click();
  await p.getByText('Configurações avançadas').click();
  await botao('Sou o dono do servidor').click();
  await p.getByLabel('Código do servidor').fill('codigo-de-teste-local');
  await p.getByLabel('Nome de RP').fill('Dono');
  await p.getByLabel('Usuário').fill('dono');
  await p.getByLabel('Senha', { exact: true }).fill('senha-do-dono');
  await p.getByLabel('Repita a senha').fill('senha-do-dono');
  await botao('Salvar e entrar').click();
  await botao('Painel geral').click();
  await aba('Backup');
  const copia = join(LOCAL, 'paineis', 'backup.json');
  await j.app.evaluate(({ session }, destino) => session.defaultSession.once('will-download', (_e, i) => i.setSavePath(destino)), copia);
  await botao('Baixar backup').click();
  for (let i = 0; i < 100 && !existsSync(copia); i++) await new Promise((r) => setTimeout(r, 50));
  await new Promise((r) => setTimeout(r, 300));
  await p.getByLabel('Restaurar de um arquivo').setInputFiles(copia);
  await foto('backup');
  await botao('Restaurar').click();
  await p.getByLabel('Usuário').fill('gm.chefe');
  await p.getByLabel('Senha').fill('minha-senha-9');
  await botao('Entrar no rádio').click();
  await botao('Corporação').click();

  etapa('Remove o membro com confirmação e consulta o registro');
  await aba('Membros');
  await p.getByRole('row', { name: /Farias/ }).getByRole('button', { name: 'Remover' }).click();
  await dialogo().getByRole('button', { name: 'Remover' }).click();
  await p.getByRole('row', { name: /Farias/ }).waitFor({ state: 'detached' });
  await aba('Registro de ações');
  await p.getByRole('cell', { name: 'Mudou permissões do canal' }).waitFor();
  await p.getByRole('cell', { name: 'Removeu da corporação' }).waitFor();
  console.log('\nTodos os passos passaram');
} catch (e) {
  falhou = true;
  await foto('falha').catch(() => {});
  console.log(`FALHA em "${passo}": ${e.message.split('\n').slice(0, 6).join('\n   ')}`);
} finally {
  await j.fechar();
  await s.parar();
}
process.exit(falhou ? 1 : 0);
