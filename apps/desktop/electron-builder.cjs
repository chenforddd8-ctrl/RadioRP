// O GitHub informa "dono/repositorio" nesta variável. Sem ela, o instalador sai sem atualização automática.
const [owner, repo] = (process.env.GITHUB_REPOSITORY || '').split('/');

module.exports = {
  appId: 'br.radiorp.desktop',
  productName: 'Radio RP',
  directories: { output: 'instalador', buildResources: 'build' },
  electronVersion: require('./package.json').devDependencies.electron,
  npmRebuild: false, // as bibliotecas nativas já vêm prontas para o Windows
  asar: true,
  asarUnpack: ['**/*.node'],
  files: [
    'dist/**',
    'package.json',
    '!**/node_modules/koffi/{src,vendor,doc}/**',
    '!**/node_modules/koffi/build/koffi/!(win32_x64)/**',
    '!**/node_modules/uiohook-napi/{src,libuiohook}/**',
    '!**/node_modules/uiohook-napi/prebuilds/!(win32-x64)/**',
  ],
  electronLanguages: ['pt-BR', 'en-US'],
  win: { target: [{ target: 'nsis', arch: ['x64'] }], icon: 'build/icone.ico' },
  nsis: {
    oneClick: false,
    perMachine: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: 'Radio RP',
    installerLanguages: ['pt_BR'],
    language: '1046',
    artifactName: 'Radio-RP-Instalador.${ext}', // nome fixo: o botão de baixar do README depende dele
  },
  publish: owner && repo ? [{ provider: 'github', owner, repo, releaseType: 'release' }] : null,
};
