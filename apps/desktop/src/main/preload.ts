import { contextBridge, ipcRenderer } from 'electron';
import type { Ponte } from '../ponte';

const arg = (nome: string) => process.argv.find((a) => a.startsWith(`--${nome}=`))?.slice(nome.length + 3) ?? '';

const ponte: Ponte = {
  info: {
    versao: arg('radio-versao'),
    servidorPadrao: decodeURIComponent(arg('radio-servidor')),
    perfil: decodeURIComponent(arg('radio-perfil')),
  },
  config: {
    ler: () => ipcRenderer.invoke('config:ler'),
    gravar: (c) => ipcRenderer.invoke('config:gravar', c),
  },
  sessao: {
    ler: () => ipcRenderer.invoke('sessao:ler'),
    gravar: (t) => ipcRenderer.invoke('sessao:gravar', t),
    limpar: () => ipcRenderer.invoke('sessao:limpar'),
  },
  aoPtt: (cb) => void ipcRenderer.on('ptt', (_e, p: boolean) => cb(p)),
  capturarTecla: () => ipcRenderer.invoke('tecla:capturar'),
  teclaGlobalFunciona: () => ipcRenderer.invoke('tecla:funciona'),
  compacto: (l) => ipcRenderer.invoke('janela:compacto', l),
  janela: (a) => ipcRenderer.send('janela:acao', a),
  estado: (t, tx) => ipcRenderer.send('estado', t, tx),
  abrirPrivacidadeMicrofone: () => ipcRenderer.send('privacidade'),
  aoAtualizar: (cb) => void ipcRenderer.on('atualizacao', (_e, s) => cb(s)),
  instalarAtualizacao: () => ipcRenderer.send('atualizacao:instalar'),
};
contextBridge.exposeInMainWorld('radio', ponte);
