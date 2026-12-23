import { useEffect, useState } from 'react';
import { Building2, Download, FileText, LogOut, Minus, PictureInPicture2, RadioTower, Settings, ShieldCheck, Square, X } from 'lucide-react';
import { central, useCentral } from './central';
import { Avisos } from './ui';
import { Login, SemCorporacao, TrocarSenha } from './Entrada';
import { Compacto, Radio } from './Radio';
import { PainelCorp } from './PainelCorp';
import { PainelGeral } from './PainelGeral';
import { Fichas } from './Fichas';
import { Configuracoes } from './Configuracoes';

type Aba = 'radio' | 'fichas' | 'corp' | 'geral' | 'config';

export function App() {
  const e = useCentral();
  const [aba, setAba] = useState<Aba>('radio');
  const [compacto, setCompacto] = useState(false);
  const dentro = e.fase === 'dentro';
  const papel = e.eu?.papel;
  const fichas = !!e.eu?.fichas;

  const mudarCompacto = (l: boolean) => {
    setCompacto(l);
    void window.radio.compacto(l);
  };
  // Ao sair da conta, volta para a janela normal.
  useEffect(() => {
    if (!dentro) {
      setAba('radio');
      mudarCompacto(false);
    }
  }, [dentro]);
  useEffect(() => {
    if ((aba === 'geral' && papel !== 'geral') || (aba === 'corp' && papel !== 'admin_corp') || (aba === 'fichas' && !fichas)) setAba('radio');
  }, [aba, papel, fichas]);

  const cor = e.eu?.corp?.cor;
  const estilo = cor ? ({ '--corp': cor } as React.CSSProperties) : undefined;
  if (dentro && compacto)
    return (
      <div className="app" style={estilo}>
        <Compacto expandir={() => mudarCompacto(false)} />
      </div>
    );

  const abas: [Aba, string, typeof RadioTower][] = [['radio', 'Rádio', RadioTower]];
  if (fichas) abas.push(['fichas', 'Fichas', FileText]);
  if (papel === 'admin_corp') abas.push(['corp', 'Corporação', Building2]);
  if (papel === 'geral') abas.push(['geral', 'Painel geral', ShieldCheck]);
  abas.push(['config', 'Configurações', Settings]);

  return (
    <div className="app" style={estilo}>
      <header className="barra">
        <div className="marca">
          <RadioTower size={18} />
          <span>Rádio RP</span>
          {window.radio.info.perfil && <em>perfil {window.radio.info.perfil}</em>}
        </div>
        {dentro && (
          <nav aria-label="Telas">
            {abas.map(([id, nome, Icone]) => (
              <button key={id} aria-current={aba === id ? 'page' : undefined} onClick={() => setAba(id)}>
                <Icone size={16} /> {nome}
              </button>
            ))}
          </nav>
        )}
        <div className="direita">
          {dentro && (
            <>
              <button className="icone" onClick={() => mudarCompacto(true)} title="Modo compacto (janela pequena sobre o jogo)" aria-label="Modo compacto">
                <PictureInPicture2 size={17} />
              </button>
              <button className="icone" onClick={() => void central.sair()} title="Sair da conta" aria-label="Sair da conta">
                <LogOut size={17} />
              </button>
              <i />
            </>
          )}
          <button className="icone" onClick={() => window.radio.janela('minimizar')} aria-label="Minimizar">
            <Minus size={17} />
          </button>
          <button className="icone" onClick={() => window.radio.janela('maximizar')} aria-label="Maximizar">
            <Square size={13} />
          </button>
          <button className="icone fechar" onClick={() => window.radio.janela('fechar')} aria-label="Fechar">
            <X size={18} />
          </button>
        </div>
      </header>

      {e.atualizacao.fase === 'pronta' && (
        <div className="faixa">
          <Download size={16} /> A versão {e.atualizacao.versao} está pronta.
          <button className="botao" onClick={() => window.radio.instalarAtualizacao()}>
            Reiniciar e atualizar
          </button>
        </div>
      )}

      <main>
        {e.fase === 'abrindo' && (
          <div className="centro">
            {e.semServidor ? (
              <div className="cartao">
                <h1>Sem conexão com o servidor</h1>
                <p>Confira sua internet. Vou continuar tentando e entro sozinho assim que o servidor responder.</p>
                <div className="acoes">
                  <button className="botao" onClick={() => central.irParaLogin()}>
                    Trocar conta ou servidor
                  </button>
                </div>
              </div>
            ) : (
              <p className="carregando">Abrindo…</p>
            )}
          </div>
        )}
        {e.fase === 'login' && <Login />}
        {e.fase === 'trocarSenha' && <TrocarSenha />}
        {e.fase === 'semCorp' && <SemCorporacao />}
        {dentro && aba === 'radio' && <Radio abrirConfig={() => setAba('config')} abrirPainel={() => setAba(papel === 'geral' ? 'geral' : 'corp')} />}
        {dentro && aba === 'fichas' && fichas && <Fichas />}
        {dentro && aba === 'corp' && e.eu?.corpId && <PainelCorp corpId={e.eu.corpId} />}
        {dentro && aba === 'geral' && <PainelGeral />}
        {dentro && aba === 'config' && <Configuracoes />}
      </main>
      <Avisos />
    </div>
  );
}
