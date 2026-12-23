import {
  BrowserWindow, Menu, Tray, app, ipcMain, nativeImage, net, powerMonitor, protocol, safeStorage, screen, session, shell,
  type IpcMainEvent, type IpcMainInvokeEvent,
} from 'electron';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, normalize, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { autoUpdater } from 'electron-updater';
import type { Config, EstadoAtualizacao, Tecla } from '../ponte';
import { TeclaGlobal } from './tecla';

declare const __SERVIDOR_PADRAO__: string;
const ORIGEM = 'app://radio';
const RAIZ = join(__dirname, 'renderer');

// ---------------------------------------------------------------- Perfil (permite abrir duas janelas para teste)
const perfil = (process.argv.find((a) => a.startsWith('--perfil='))?.slice(9) ?? '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 20);
app.setName('Radio RP');
app.setPath('userData', join(app.getPath('appData'), perfil ? `Radio RP - ${perfil}` : 'Radio RP'));
mkdirSync(app.getPath('userData'), { recursive: true });
app.setAppUserModelId('br.radiorp.desktop');

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
// O áudio precisa seguir normal com o jogo na frente e a janela escondida.
app.commandLine.appendSwitch('disable-background-timer-throttling');
// A tela é simples: desenhar pelo processador deixa a placa de vídeo livre para o jogo
// e evita falhas de drivers antigos.
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');

if (!app.requestSingleInstanceLock()) app.exit(0);

// ---------------------------------------------------------------- Configurações
const ARQ_CONFIG = join(app.getPath('userData'), 'config.json');
const ARQ_SESSAO = join(app.getPath('userData'), 'sessao.bin');
const PADRAO: Config = {
  servidor: '',
  ptt: { tipo: 'tecla', codigo: 58, nome: 'Caps Lock' },
  microfone: '',
  saida: '',
  volume: 100,
  volumeSons: 60,
  volumesCanais: {},
  efeito: true,
  intensidade: 50,
  iniciarComWindows: false,
  bandeja: true,
  ultimoUsuario: '',
  ultimoPrincipal: null,
  ultimosSecundarios: [],
};
interface Posicoes {
  normal?: Electron.Rectangle;
  compacta?: { x: number; y: number };
}
let posicoes: Posicoes = {};
let config: Config = PADRAO;

const num = (v: unknown, min: number, max: number, p: number) => (typeof v === 'number' && v >= min && v <= max ? v : p);
const texto = (v: unknown, p: string) => (typeof v === 'string' && v.length <= 300 ? v : p);
const booleano = (v: unknown, p: boolean) => (typeof v === 'boolean' ? v : p);
function limpar(n: Partial<Config>, base: Config): Config {
  const t = n.ptt as Tecla | undefined;
  const pttOk = t && (t.tipo === 'tecla' || t.tipo === 'mouse') && Number.isInteger(t.codigo) && typeof t.nome === 'string';
  return {
    servidor: texto(n.servidor, base.servidor),
    ptt: pttOk ? { tipo: t.tipo, codigo: t.codigo, nome: t.nome.slice(0, 40) } : base.ptt,
    microfone: texto(n.microfone, base.microfone),
    saida: texto(n.saida, base.saida),
    volume: num(n.volume, 0, 200, base.volume),
    volumeSons: num(n.volumeSons, 0, 100, base.volumeSons),
    volumesCanais:
      n.volumesCanais && typeof n.volumesCanais === 'object'
        ? Object.fromEntries(Object.entries(n.volumesCanais).slice(0, 200).map(([k, v]) => [k, num(v, 0, 200, 100)]))
        : base.volumesCanais,
    efeito: booleano(n.efeito, base.efeito),
    intensidade: num(n.intensidade, 0, 100, base.intensidade),
    iniciarComWindows: booleano(n.iniciarComWindows, base.iniciarComWindows),
    bandeja: booleano(n.bandeja, base.bandeja),
    ultimoUsuario: texto(n.ultimoUsuario, base.ultimoUsuario),
    ultimoPrincipal: n.ultimoPrincipal === undefined ? base.ultimoPrincipal : Number.isInteger(n.ultimoPrincipal) ? n.ultimoPrincipal : null,
    ultimosSecundarios: Array.isArray(n.ultimosSecundarios)
      ? n.ultimosSecundarios.filter((x) => Number.isInteger(x)).slice(0, 3)
      : base.ultimosSecundarios,
  };
}
function lerConfig() {
  try {
    const j = JSON.parse(readFileSync(ARQ_CONFIG, 'utf8'));
    config = limpar(j.config ?? {}, PADRAO);
    posicoes = j.posicoes ?? {};
  } catch {
    config = PADRAO; // primeira vez, ou arquivo danificado
  }
}
function gravarArquivo() {
  writeFileSync(`${ARQ_CONFIG}.tmp`, JSON.stringify({ config, posicoes }, null, 2));
  renameSync(`${ARQ_CONFIG}.tmp`, ARQ_CONFIG);
}

// ---------------------------------------------------------------- Janela
let janela: BrowserWindow | null = null;
let bandeja: Tray | null = null;
let saindo = false;
let compacta = false;
const icone = (n: string) => nativeImage.createFromPath(join(__dirname, 'icones', n));
const TAM_COMPACTO = { width: 340, height: 168 };

const tecla = new TeclaGlobal((p) => janela?.webContents.send('ptt', p));

/** Garante que a janela não reabra fora da tela (ex.: monitor desconectado). */
function dentroDaTela(r: Electron.Rectangle): boolean {
  return screen.getAllDisplays().some(({ workArea: w }) => r.x + 60 < w.x + w.width && r.x + r.width - 60 > w.x && r.y >= w.y - 10 && r.y + 40 < w.y + w.height);
}

function criarJanela() {
  const salva = posicoes.normal && dentroDaTela(posicoes.normal) ? posicoes.normal : { width: 1180, height: 740 };
  janela = new BrowserWindow({
    ...salva,
    minWidth: 960,
    minHeight: 620,
    show: false,
    frame: false,
    backgroundColor: '#13161a',
    title: 'Radio RP',
    icon: icone('icone.png'),
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      backgroundThrottling: false,
      autoplayPolicy: 'no-user-gesture-required',
      spellcheck: false,
      additionalArguments: [
        `--radio-versao=${app.getVersion()}`,
        `--radio-servidor=${encodeURIComponent(__SERVIDOR_PADRAO__)}`,
        `--radio-perfil=${encodeURIComponent(perfil)}`,
      ],
    },
  });
  janela.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  janela.webContents.on('will-navigate', (e) => e.preventDefault());
  janela.webContents.on('will-attach-webview', (e) => e.preventDefault());
  janela.webContents.on('render-process-gone', (_e, d) => {
    if (d.reason !== 'clean-exit' && !saindo) janela?.webContents.reload();
  });
  janela.once('ready-to-show', () => {
    if (!process.argv.includes('--oculto')) janela?.show();
  });
  const guardar = () => {
    if (!janela || janela.isMinimized() || janela.isMaximized()) return;
    const b = janela.getBounds();
    if (compacta) posicoes.compacta = { x: b.x, y: b.y };
    else posicoes.normal = b;
  };
  janela.on('moved', guardar);
  janela.on('resized', guardar);
  janela.on('close', (e) => {
    try {
      gravarArquivo();
    } catch (erro) {
      console.error('Não foi possível gravar as configurações:', erro);
    }
    if (!saindo && config.bandeja) {
      e.preventDefault();
      janela?.hide();
    }
  });
  janela.on('closed', () => {
    janela = null;
    app.quit();
  });
  void janela.loadURL(`${ORIGEM}/index.html`);
}
function mostrar() {
  if (!janela) return;
  if (janela.isMinimized()) janela.restore();
  janela.show();
  janela.focus();
}
function modoCompacto(ligar: boolean) {
  if (!janela || ligar === compacta) return;
  if (ligar) {
    if (janela.isMaximized()) janela.unmaximize();
    posicoes.normal = janela.getBounds();
    compacta = true;
    janela.setMinimumSize(TAM_COMPACTO.width, TAM_COMPACTO.height);
    const area = screen.getDisplayMatching(janela.getBounds()).workArea;
    let destino = { x: area.x + area.width - TAM_COMPACTO.width - 16, y: area.y + 16, ...TAM_COMPACTO };
    if (posicoes.compacta && dentroDaTela({ ...posicoes.compacta, ...TAM_COMPACTO })) destino = { ...posicoes.compacta, ...TAM_COMPACTO };
    janela.setBounds(destino);
    janela.setResizable(false);
    // "screen-saver" é o nível que fica acima de jogos em janela sem bordas.
    janela.setAlwaysOnTop(true, 'screen-saver');
  } else {
    compacta = false;
    janela.setAlwaysOnTop(false);
    janela.setResizable(true);
    if (posicoes.normal) janela.setBounds(posicoes.normal);
    janela.setMinimumSize(960, 620);
  }
}

function criarBandeja() {
  bandeja = new Tray(icone('bandeja.png'));
  bandeja.setToolTip('Radio RP');
  bandeja.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Abrir o rádio', click: mostrar },
      { type: 'separator' },
      { label: 'Sair', click: () => { saindo = true; app.quit(); } },
    ]),
  );
  bandeja.on('click', mostrar);
}

function aplicarInicio() {
  if (app.isPackaged && !perfil) app.setLoginItemSettings({ openAtLogin: config.iniciarComWindows, args: ['--oculto'] });
}

// ---------------------------------------------------------------- Conversa com a janela
const confiavel = (e: IpcMainEvent | IpcMainInvokeEvent) =>
  e.sender === janela?.webContents && e.senderFrame === janela.webContents.mainFrame && !!e.senderFrame?.url.startsWith(`${ORIGEM}/`);
function atender(canal: string, fn: (arg: never) => unknown) {
  ipcMain.handle(canal, (e, a) => {
    if (!confiavel(e)) throw new Error('Origem não permitida');
    return fn(a as never);
  });
}
function escutar(canal: string, fn: (...a: never[]) => void) {
  ipcMain.on(canal, (e, ...a) => {
    if (confiavel(e)) fn(...(a as never[]));
  });
}

function registrarIpc() {
  atender('config:ler', () => config);
  atender('config:gravar', (n: Partial<Config>) => {
    const antes = config;
    config = limpar(n && typeof n === 'object' ? n : {}, config);
    gravarArquivo();
    if (antes.ptt.codigo !== config.ptt.codigo || antes.ptt.tipo !== config.ptt.tipo) tecla.definir(config.ptt);
    if (antes.iniciarComWindows !== config.iniciarComWindows) aplicarInicio();
    return config;
  });
  atender('sessao:ler', () => {
    try {
      return safeStorage.decryptString(readFileSync(ARQ_SESSAO));
    } catch {
      return null;
    }
  });
  atender('sessao:gravar', (t: string) => {
    if (typeof t !== 'string' || t.length > 200 || !safeStorage.isEncryptionAvailable()) return false;
    writeFileSync(ARQ_SESSAO, safeStorage.encryptString(t));
    return true;
  });
  atender('sessao:limpar', () => rmSync(ARQ_SESSAO, { force: true }));
  atender('tecla:capturar', () => tecla.capturar());
  atender('tecla:funciona', () => tecla.funciona);
  atender('janela:compacto', (l: boolean) => modoCompacto(!!l));
  escutar('janela:acao', (a: string) => {
    if (a === 'minimizar') janela?.minimize();
    if (a === 'maximizar') janela?.isMaximized() ? janela.unmaximize() : janela?.maximize();
    if (a === 'fechar') janela?.close();
  });
  escutar('estado', (t: string, tx: boolean) => {
    bandeja?.setToolTip(`Radio RP: ${String(t).slice(0, 80)}`);
    bandeja?.setImage(icone(tx ? 'bandeja-tx.png' : 'bandeja.png'));
  });
  escutar('privacidade', () => void shell.openExternal('ms-settings:privacy-microphone'));
  escutar('atualizacao:instalar', () => {
    saindo = true;
    autoUpdater.quitAndInstall(true, true);
  });
}

// ---------------------------------------------------------------- Atualizações pelo GitHub
function iniciarAtualizacoes() {
  // O arquivo só existe quando o instalador foi gerado com um repositório do GitHub configurado.
  if (!app.isPackaged || perfil || !existsSync(join(process.resourcesPath, 'app-update.yml'))) return;
  const enviar = (e: EstadoAtualizacao) => janela?.webContents.send('atualizacao', e);
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('update-available', () => enviar({ fase: 'baixando' }));
  autoUpdater.on('update-downloaded', (i) => enviar({ fase: 'pronta', versao: i.version }));
  autoUpdater.on('error', (e) => console.error('Atualização:', e.message));
  const conferir = () => void autoUpdater.checkForUpdates().catch(() => {});
  setTimeout(conferir, 5_000);
  setInterval(conferir, 2 * 60 * 60_000);
}

// ---------------------------------------------------------------- Início
app.on('second-instance', mostrar);
app.on('before-quit', () => (saindo = true));
app.on('will-quit', () => tecla.parar());
app.on('window-all-closed', () => app.quit());

void app.whenReady().then(() => {
  lerConfig();
  Menu.setApplicationMenu(null);
  protocol.handle('app', (req) => {
    const u = new URL(req.url);
    const arquivo = normalize(join(RAIZ, decodeURIComponent(u.pathname)));
    if (u.host !== 'radio' || !arquivo.startsWith(RAIZ + sep)) return new Response('Não encontrado', { status: 404 });
    return net.fetch(pathToFileURL(arquivo).toString());
  });
  // Da janela, só o microfone é liberado. Câmera, notificações, localização etc. são negados.
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((wc, permissao, responder, det) => {
    const tipos = (det as Electron.MediaAccessPermissionRequest).mediaTypes ?? [];
    responder(wc === janela?.webContents && permissao === 'media' && !tipos.includes('video'));
  });
  ses.setPermissionCheckHandler((_wc, permissao, origem) => origem.startsWith(ORIGEM) && ['media', 'speaker-selection'].includes(permissao));

  registrarIpc();
  criarJanela();
  criarBandeja();
  aplicarInicio();
  tecla.definir(config.ptt);
  tecla.iniciar();
  powerMonitor.on('lock-screen', () => tecla.subir());
  powerMonitor.on('suspend', () => tecla.subir());
  iniciarAtualizacoes();
});
