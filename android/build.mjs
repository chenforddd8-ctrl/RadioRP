// Monta o APK direto com as ferramentas do Android SDK, sem Gradle. A única biblioteca é a que comprime a voz.
// Precisa de ANDROID_HOME, JAVA_HOME e RADIO_SERVER_URL. Uso: node android/build.mjs 1.0.2
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';

const AQUI = import.meta.dirname;
const FORA = join(AQUI, 'dist');
const OPUS = 'lib/concentus-1.0.2.jar'; // comprime a voz; licença em res/raw/licencas.txt
const MIN = '29';
const ALVO = '34';
const win = process.platform === 'win32';

const versao = process.argv[2] ?? '0.0.1';
const v = /^(\d+)\.(\d+)\.(\d+)$/.exec(versao)?.slice(1).map(Number);
if (!v || v[1] > 999 || v[2] > 999) throw new Error('Informe a versão com três números, por exemplo 1.0.2');
const servidor = (process.env.RADIO_SERVER_URL ?? '').trim().replace(/\/+$/, '');
if (!/^https?:\/\/[A-Za-z0-9.:-]+$/.test(servidor)) throw new Error('Falta RADIO_SERVER_URL, por exemplo https://radiorp.seu-nome.workers.dev');
const repositorio = process.env.GITHUB_REPOSITORY || 'chenforddd8-ctrl/RadioRP';

const sdk = process.env.ANDROID_HOME;
const java = process.env.JAVA_HOME;
if (!sdk || !java) throw new Error('Faltam ANDROID_HOME e JAVA_HOME.');
const numero = (n) => Number(/\d+/.exec(n)?.[0] ?? 0);
const recente = (pasta, filtro) => {
  const l = readdirSync(join(sdk, pasta)).filter(filtro).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  if (!l.length) throw new Error(`Nada que sirva em ${pasta}`);
  return join(sdk, pasta, l.at(-1));
};
const androidJar = join(recente('platforms', (n) => /^android-\d+$/.test(n) && numero(n) >= 34), 'android.jar');
const ferr = recente('build-tools', (n) => /^\d+\.\d+\.\d+$/.test(n) && numero(n) >= 34);
const exe = (n) => (win ? `${n}.exe` : n);
const rodar = (prog, args) => execFileSync(prog, args, { cwd: AQUI, stdio: 'inherit' });
const jdk = (n, args) => rodar(join(java, 'bin', exe(n)), args);
const arquivos = (p) => readdirSync(join(AQUI, p), { recursive: true }).map((n) => `${p}/${n.replaceAll('\\', '/')}`);

// Daqui em diante os caminhos do projeto são relativos: as ferramentas falham com acento no caminho completo.
rmSync(FORA, { recursive: true, force: true });
for (const p of ['res/values', 'gerado', 'classes', 'dex']) mkdirSync(join(FORA, p), { recursive: true });
writeFileSync(
  join(FORA, 'res/values/gerado.xml'),
  `<resources><string name="servidor_padrao">${servidor}</string><string name="repositorio">${repositorio}</string></resources>`,
);
// O APK de teste leva junto a Prova, que usa o app sozinha no celular virtual.
const teste = !!process.env.APK_DE_TESTE;
const manifesto = readFileSync(join(AQUI, 'AndroidManifest.xml'), 'utf8');
writeFileSync(join(FORA, 'AndroidManifest.xml'), teste ? manifesto.replace('</manifest>', '<instrumentation android:name=".Prova" android:targetPackage="br.com.radiorp" /></manifest>') : manifesto);
rodar(join(ferr, exe('aapt2')), ['compile', '--dir', 'res', '-o', 'dist/res1.zip']);
rodar(join(ferr, exe('aapt2')), ['compile', '--dir', 'dist/res', '-o', 'dist/res2.zip']);
rodar(join(ferr, exe('aapt2')), [
  'link', '-I', androidJar, '--manifest', 'dist/AndroidManifest.xml', '--java', 'dist/gerado', '-o', 'dist/base.apk', '--auto-add-overlay',
  '--min-sdk-version', MIN, '--target-sdk-version', ALVO,
  '--version-code', String(v[0] * 1_000_000 + v[1] * 1_000 + v[2]), '--version-name', versao,
  'dist/res1.zip', 'dist/res2.zip',
]);

const fontes = ['src', 'dist/gerado'].flatMap(arquivos).filter((n) => n.endsWith('.java'));
if (teste) fontes.push('teste/Prova.java');
jdk('javac', ['--release', '11', '-encoding', 'UTF-8', '-Xlint:all,-options,-deprecation,-serial', '-cp', [androidJar, OPUS].join(delimiter), '-d', 'dist/classes', ...fontes]);
const classes = arquivos('dist/classes').filter((n) => n.endsWith('.class'));
jdk('java', ['-cp', join(ferr, 'lib/d8.jar'), 'com.android.tools.r8.D8', '--release', '--lib', androidJar, '--min-api', MIN, '--output', 'dist/dex', OPUS, ...classes]);
jdk('jar', ['uf', 'dist/base.apk', '-C', 'dist/dex', 'classes.dex']);
rodar(join(ferr, exe('zipalign')), ['-f', '-p', '4', 'dist/base.apk', 'dist/alinhado.apk']);

// O Android só aceita atualizar um app se a versão nova tiver a mesma assinatura da instalada.
const chave = join(FORA, 'chave.p12');
let senha = 'so-para-teste';
if (process.env.ANDROID_CHAVE) {
  const c = JSON.parse(Buffer.from(process.env.ANDROID_CHAVE.trim(), 'base64').toString());
  writeFileSync(chave, Buffer.from(c.arquivo, 'base64'));
  senha = c.senha;
} else {
  if (process.env.GITHUB_ACTIONS && !process.env.APK_DE_TESTE) throw new Error('Falta o segredo ANDROID_CHAVE.');
  const guardada = join(AQUI, 'chave-de-teste.p12');
  if (!existsSync(guardada))
    jdk('keytool', ['-genkeypair', '-keystore', 'chave-de-teste.p12', '-storetype', 'PKCS12', '-storepass', senha, '-alias', 'radio', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10000', '-dname', 'CN=Radio RP teste']);
  copyFileSync(guardada, chave);
}
execFileSync(
  join(java, 'bin', exe('java')),
  ['-jar', join(ferr, 'lib/apksigner.jar'), 'sign', '--ks', 'dist/chave.p12', '--ks-type', 'PKCS12', '--ks-pass', 'env:SENHA_DA_CHAVE', '--out', 'dist/Radio-RP.apk', 'dist/alinhado.apk'],
  { cwd: AQUI, stdio: 'inherit', env: { ...process.env, SENHA_DA_CHAVE: senha } },
);
rmSync(chave);
jdk('java', ['-jar', join(ferr, 'lib/apksigner.jar'), 'verify', '--min-sdk-version', MIN, 'dist/Radio-RP.apk']);
console.log(`APK pronto: android/dist/Radio-RP.apk, versão ${versao}, servidor ${servidor}, ${Math.round(readFileSync(join(FORA, 'Radio-RP.apk')).length / 1024)} KB`);
