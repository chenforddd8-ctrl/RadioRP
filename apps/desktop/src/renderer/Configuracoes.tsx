import { useEffect, useState } from 'react';
import { CircleAlert, ShieldCheck } from 'lucide-react';
import { central, useCentral } from './central';
import { Deslizante, Dialogo, Escolha, Marcar, Medidor } from './ui';
import { TrocarSenha } from './Entrada';

function useAparelhos() {
  const [lista, setLista] = useState<MediaDeviceInfo[]>([]);
  const { microfone } = useCentral();
  useEffect(() => {
    const ler = () => void navigator.mediaDevices.enumerateDevices().then(setLista);
    ler();
    navigator.mediaDevices.addEventListener('devicechange', ler);
    return () => navigator.mediaDevices.removeEventListener('devicechange', ler);
  }, [microfone]);
  const opcoes = (tipo: MediaDeviceKind, atual: string): [string, string][] => {
    const itens = lista
      .filter((d) => d.kind === tipo && d.deviceId && !['default', 'communications'].includes(d.deviceId))
      .map((d): [string, string] => [d.deviceId, d.label || 'Aparelho sem nome']);
    if (atual && !itens.some(([id]) => id === atual)) itens.push([atual, 'Aparelho desconectado (usando o padrão)']);
    return [['', 'Padrão do Windows'], ...itens];
  };
  return opcoes;
}

export function Configuracoes() {
  const { config: c, microfone, teclaGlobal } = useCentral();
  const opcoes = useAparelhos();
  const [testando, setTestando] = useState(false);
  const [ouvir, setOuvir] = useState(false);
  const [capturando, setCapturando] = useState(false);
  const [senha, setSenha] = useState(false);
  const mudar = central.configurar.bind(central);

  useEffect(() => {
    central.audio.testar(testando, ouvir);
    return () => central.audio.testar(false, false);
  }, [testando, ouvir, microfone]);

  const capturar = async () => {
    setCapturando(true);
    const t = await window.radio.capturarTecla();
    setCapturando(false);
    if (t) void mudar({ ptt: t });
  };

  return (
    <div className="pagina">
      <h1>Configurações</h1>
      <div className="grade">
        <section className="bloco">
          <h2>Microfone</h2>
          {microfone === 'bloqueado' && (
            <p className="erro">
              <CircleAlert size={16} /> O Windows está bloqueando o microfone.
              <button className="botao" onClick={() => window.radio.abrirPrivacidadeMicrofone()}>
                Abrir permissões do Windows
              </button>
            </p>
          )}
          {(microfone === 'ausente' || microfone === 'erro') && (
            <p className="erro">
              <CircleAlert size={16} />
              {microfone === 'ausente' ? 'Nenhum microfone encontrado. Conecte um e tente de novo.' : 'Outro programa pode estar usando o microfone. Feche-o e tente de novo.'}
            </p>
          )}
          {microfone !== 'ok' && (
            <button className="botao" onClick={() => void central.abrirMicrofone()}>
              Tentar de novo
            </button>
          )}
          <Escolha rotulo="Aparelho" valor={c.microfone} opcoes={opcoes('audioinput', c.microfone)} mudar={(v) => void mudar({ microfone: v })} />
          <div className="linha-acoes">
            <button className="botao" disabled={microfone !== 'ok'} onClick={() => setTestando(!testando)}>
              {testando ? 'Parar teste' : 'Testar microfone'}
            </button>
            {testando && <Marcar rotulo="Ouvir minha voz" valor={ouvir} mudar={setOuvir} />}
          </div>
          {testando && (
            <>
              <Medidor id="nivel-mic" ler={central.audio.nivelMicrofone} rotulo="Nível do microfone" />
              <p className="nota">Fale normalmente: a barra deve passar da metade. O teste não é transmitido para ninguém.</p>
            </>
          )}
        </section>

        <section className="bloco">
          <h2>Som</h2>
          <Escolha rotulo="Saída (fone ou caixa)" valor={c.saida} opcoes={opcoes('audiooutput', c.saida)} mudar={(v) => void mudar({ saida: v })} />
          <Deslizante rotulo="Volume das vozes" max={200} valor={c.volume} mudar={(volume) => void mudar({ volume })} />
          <Deslizante rotulo="Volume dos sinais sonoros" valor={c.volumeSons} mudar={(volumeSons) => void mudar({ volumeSons })} />
          <button className="botao" onClick={() => central.audio.tocar('inicio')}>
            Ouvir o bipe
          </button>
        </section>

        <section className="bloco">
          <h2>Tecla de falar</h2>
          <p>
            Tecla atual: <kbd>{c.ptt.nome}</kbd>
          </p>
          <button className="botao" onClick={() => void capturar()} disabled={!teclaGlobal}>
            Trocar tecla
          </button>
          {!teclaGlobal && (
            <p className="erro">
              <CircleAlert size={16} /> A tecla global não pôde ser ativada. Feche e abra o app de novo. O botão da tela continua funcionando.
            </p>
          )}
          <p className="nota">Funciona com o jogo na frente e não bloqueia a tecla para ele. Se o jogo roda como administrador, abra o Rádio RP como administrador também.</p>
        </section>

        <section className="bloco">
          <h2>Efeito de rádio</h2>
          <Marcar rotulo="Deixar as vozes com som de rádio" valor={c.efeito} mudar={(efeito) => void mudar({ efeito })} dica="Muda só o que você ouve." />
          <Deslizante rotulo="Intensidade" valor={c.intensidade} inativo={!c.efeito} mudar={(intensidade) => void mudar({ intensidade })} />
        </section>

        <section className="bloco">
          <h2>Aplicativo</h2>
          <Marcar rotulo="Iniciar com o Windows" valor={c.iniciarComWindows} mudar={(iniciarComWindows) => void mudar({ iniciarComWindows })} />
          <Marcar rotulo="Ao fechar, continuar perto do relógio" valor={c.bandeja} mudar={(bandeja) => void mudar({ bandeja })} dica="Para sair de vez, clique com o botão direito no ícone perto do relógio." />
          <button className="botao" onClick={() => setSenha(true)}>
            Trocar senha
          </button>
          <p className="nota">Versão {window.radio.info.versao}</p>
        </section>

        <section className="bloco">
          <h2>
            <ShieldCheck size={18} /> Privacidade
          </h2>
          <p>
            <strong>Nenhum áudio é gravado</strong>, nem neste computador nem no servidor. O microfone só transmite enquanto você segura a tecla ou o botão de falar.
          </p>
        </section>
      </div>

      {capturando && (
        <Dialogo titulo="Trocar tecla de falar" fechar={() => {}}>
          <p>Aperte a tecla que você quer usar, ou o botão do meio ou lateral do mouse.</p>
          <p className="nota">Aperte Esc para cancelar.</p>
        </Dialogo>
      )}
      {senha && (
        <Dialogo titulo="Trocar senha" fechar={() => setSenha(false)}>
          <TrocarSenha aoTerminar={() => setSenha(false)} />
        </Dialogo>
      )}
    </div>
  );
}
