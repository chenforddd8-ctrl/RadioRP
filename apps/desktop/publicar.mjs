// Roda no GitHub (Publicar versão), depois que o instalador foi gerado. Envia um arquivo por vez e,
// em versão nova, só a deixa visível quando tudo chegou. Pode ser rodado de novo se algo falhar.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const repo = process.env.GITHUB_REPOSITORY;
const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
const tag = `v${version}`;
const gh = (...args) => execFileSync('gh', [...args, '--repo', repo], { stdio: 'inherit' });

// O latest.yml vai por último: é ele que avisa os apps de que há versão nova.
const arquivos = ['Radio-RP-Instalador.exe', 'Radio-RP-Instalador.exe.blockmap', 'latest.yml'].map((n) => `instalador/${n}`);
const falta = arquivos.filter((a) => !existsSync(a));
if (!repo || falta.length) throw new Error(repo ? `Não foi gerado: ${falta.join(', ')}` : 'Este comando só roda no GitHub.');

let existe = true;
try {
  gh('release', 'view', tag);
} catch {
  existe = false;
}
if (!existe) gh('release', 'create', tag, '--draft', '--title', `Rádio RP ${version}`, '--notes', 'Baixe **Radio-RP-Instalador.exe**. Quem já tem o app recebe esta versão sozinho.', '--target', process.env.GITHUB_SHA);
for (const a of arquivos) gh('release', 'upload', tag, a, '--clobber');
gh('release', 'edit', tag, '--draft=false', '--latest', '--title', `Rádio RP ${version}`);
console.log(`Publicado: ${tag}`);
