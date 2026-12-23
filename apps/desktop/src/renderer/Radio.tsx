import { useEffect, useRef, useState } from 'react';
import { ConnectionQuality } from 'livekit-client';
import {
  AudioLines, Ear, EarOff, Hand, Link2, Lock, Maximize2, Mic, MicOff, Radio as IconeRadio, Siren, Users, Volume2, WifiOff, type LucideIcon,
} from 'lucide-react';
import { NOMES_STATUS, STATUS, type CanalRadio, type Pessoa, type Status } from '@radio/shared';
import { central, estadoRadio, useCentral, type EstadoRadio } from './central';
import { Medidor, Vazio } from './ui';

export const ESTADOS: Record<EstadoRadio, { classe: string; Icone: LucideIcon; dica: string }> = {
  LIVRE: { classe: 'livre', Icone: IconeRadio, dica: 'O canal está livre para falar.' },
  TRANSMITINDO: { classe: 'transmitindo', Icone: Mic, dica: 'Todos no canal estão ouvindo você.' },
  RECEBENDO: { classe: 'recebendo', Icone: AudioLines, dica: 'Espere terminar para falar.' },
  OCUPADO: { classe: 'ocupado', Icone: Hand, dica: 'Outra pessoa está falando. Tente em seguida.' },
  'SEM CONEXÃO': { classe: 'semconexao', Icone: WifiOff, dica: 'Reconectando sozinho. Você volta ao mesmo canal.' },
};

const Identidade = ({ p }: { p: Pessoa }) => (
  <>
    <b className="ident">{p.ident}</b> {p.nomeRp}
  </>
);
const Origem = ({ p }: { p: Pessoa }) => (
  <span className="origem">
    <i style={{ background: p.corpCor ?? 'var(--apagado)' }} />
    {[p.patente, p.corpSigla].filter(Boolean).join(' · ') || 'Sem corporação'}
  </span>
);

function ItemCanal({ c }: { c: CanalRadio }) {
  const { principal, secundarios, config } = useCentral();
  const atual = c.id === principal;
  const escuta = secundarios.includes(c.id);
  return (
    <li className={`canal ${atual ? 'atual' : ''} ${c.emergencias.length ? 'alerta' : ''}`}>
      <button className="entrar" onClick={() => !atual && void central.escolherPrincipal(c.id)} aria-current={atual || undefined}>
        <span className="nome">
          {c.nome}
          {c.integrado && <Link2 size={13} aria-label="Canal integrado" />}
          {!c.podeFalar && <Lock size={12} aria-label="Só ouvir" />}
        </span>
        <span className="detalhe">
          {c.emergencias.length ? (
            <strong className="txt-alerta">EMERGÊNCIA</strong>
          ) : c.vez ? (
            <span className="txt-voz">
              <AudioLines size={13} /> {c.vez.ident} falando
            </span>
          ) : (
            c.siglas.join(' + ')
          )}
        </span>
      </button>
      <span className="pessoas" title={`${c.pessoas} pessoa(s) no canal`}>
        <Users size={13} /> {c.pessoas}
      </span>
      {!atual && (
        <button
          className={`icone escuta ${escuta ? 'ligada' : ''}`}
          aria-pressed={escuta}
          title={escuta ? 'Parar de escutar este canal' : 'Escutar também este canal'}
          aria-label={escuta ? `Parar de escutar ${c.nome}` : `Escutar também ${c.nome}`}
          onClick={() => central.alternarSecundario(c.id)}
        >
          {escuta ? <Ear size={16} /> : <EarOff size={16} />}
        </button>
      )}
      {(atual || escuta) && (
        <label className="volcanal">
          <Volume2 size={13} />
          <input
            type="range"
            min={0}
            max={200}
            step={5}
            value={config.volumesCanais[c.id] ?? 100}
            aria-label={`Volume de ${c.nome}`}
            onChange={(e) => central.volumeCanal(c.id, Number(e.target.value))}
          />
        </label>
      )}
    </li>
  );
}

function BotaoFalar({ estado, tecla }: { estado: EstadoRadio; tecla: string }) {
  const { avisoTempo, txDesde } = useCentral();
  const [seg, setSeg] = useState(0);
  const tx = estado === 'TRANSMITINDO';
  useEffect(() => {
    if (!tx) return setSeg(0);
    const t = setInterval(() => setSeg(Math.floor((Date.now() - txDesde) / 1000)), 200);
    return () => clearInterval(t);
  }, [tx, txDesde]);
  const soltar = () => central.soltar('botao');
  const soltarEspaco = () => central.soltar('espaco');
  // Trocar de tela com o botão apertado também solta.
  useEffect(() => () => (soltar(), soltarEspaco()), []);
  return (
    <button
      className={`falar ${ESTADOS[estado].classe} ${avisoTempo ? 'acabando' : ''}`}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        central.apertar('botao');
      }}
      onPointerUp={soltar}
      onPointerCancel={soltar}
      onLostPointerCapture={soltar}
      onKeyDown={(e) => {
        if (e.key === ' ' && !e.repeat) (e.preventDefault(), central.apertar('espaco'));
      }}
      onKeyUp={(e) => e.key === ' ' && soltarEspaco()}
      onBlur={soltarEspaco}
      onContextMenu={(e) => e.preventDefault()}
    >
      <Mic size={26} />
      <span>
        {tx ? (avisoTempo ? `Encerra em ${Math.max(0, 60 - seg)} s` : `No ar há ${seg} s`) : 'Segure para falar'}
        <small>{tx ? 'Solte para encerrar' : `ou segure ${tecla}`}</small>
      </span>
    </button>
  );
}

function BotaoEmergencia() {
  const [segurando, setSegurando] = useState(false);
  const relogio = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const parar = () => {
    clearTimeout(relogio.current);
    setSegurando(false);
  };
  useEffect(() => () => clearTimeout(relogio.current), []);
  const comecar = () => {
    clearTimeout(relogio.current);
    setSegurando(true);
    relogio.current = setTimeout(() => {
      setSegurando(false);
      central.emergencia();
    }, 1000);
  };
  return (
    <button
      className={`emergencia ${segurando ? 'segurando' : ''}`}
      onPointerDown={(e) => e.button === 0 && comecar()}
      onPointerUp={parar}
      onPointerLeave={parar}
      onPointerCancel={parar}
      onKeyDown={(e) => e.key === ' ' && !e.repeat && (e.preventDefault(), comecar())}
      onKeyUp={parar}
      onBlur={parar}
    >
      <Siren size={20} />
      <span>
        EMERGÊNCIA <small>{segurando ? 'Continue segurando…' : 'Segure por 1 segundo'}</small>
      </span>
    </button>
  );
}

function Emergencias({ canais }: { canais: CanalRadio[] }) {
  return (
    <>
      {canais.flatMap((c) =>
        c.emergencias.map((em) => (
          <div key={`${c.id}-${em.id}`} className="faixa-emergencia" role="alert">
            <Siren size={22} />
            <div>
              <strong>
                EMERGÊNCIA: <Identidade p={em} />
              </strong>
              <span>
                {c.nome} · <Origem p={em} />
              </span>
            </div>
            {em.podeEncerrar && (
              <button className="botao" onClick={() => central.encerrarEmergencia(c.id, em.id)}>
                Encerrar
              </button>
            )}
          </div>
        )),
      )}
    </>
  );
}

const QUALIDADE: Record<string, [string, number]> = {
  [ConnectionQuality.Excellent]: ['Conexão ótima', 3],
  [ConnectionQuality.Good]: ['Conexão boa', 2],
  [ConnectionQuality.Poor]: ['Conexão fraca', 1],
  [ConnectionQuality.Lost]: ['Conexão perdida', 0],
};
const MIC = {
  abrindo: 'Abrindo microfone…',
  ok: 'Microfone pronto',
  bloqueado: 'Microfone bloqueado no Windows',
  ausente: 'Nenhum microfone encontrado',
  erro: 'Microfone em uso ou com defeito',
};

export function Radio({ abrirConfig, abrirPainel }: { abrirConfig: () => void; abrirPainel: () => void }) {
  const e = useCentral();
  const estado = estadoRadio(e);
  const { classe, Icone, dica } = ESTADOS[estado];
  const canal = e.canais.find((c) => c.id === e.principal);
  const vez = canal?.vez ?? null;
  const escutados = e.canais.filter((c) => c.id === e.principal || e.secundarios.includes(c.id));
  const administra = e.eu?.papel !== 'membro';
  const [rotulo, barras] = !e.ligado || !e.vozOk ? [e.ligado ? 'Voz desligada' : 'Sem conexão', 0] : (QUALIDADE[e.qualidade] ?? ['Conectado', 2]);

  return (
    <div className="radio">
      <section className="coluna" aria-label="Canais">
        <h2>Canais</h2>
        {e.canais.length ? (
          <ul>
            {e.canais.map((c) => (
              <ItemCanal key={c.id} c={c} />
            ))}
          </ul>
        ) : e.ligado ? (
          <Vazio titulo="Nenhum canal liberado">
            {administra ? 'Crie o primeiro canal no painel.' : 'Peça ao administrador da sua corporação para liberar um canal para você.'}
            {administra && (
              <button className="botao" onClick={abrirPainel}>
                Abrir painel
              </button>
            )}
          </Vazio>
        ) : (
          <p className="carregando">Conectando ao servidor…</p>
        )}
      </section>

      <section className="meio" aria-label="Canal atual">
        <Emergencias canais={escutados} />
        <div className={`visor ${canal || !e.ligado ? classe : 'livre'}`} data-estado={canal || !e.ligado ? estado : 'SEM CANAL'}>
          <div className="topo">
            <span>{canal ? canal.nome : 'Nenhum canal'}</span>
            <span>{canal?.siglas.join(' + ')}</span>
          </div>
          {canal || !e.ligado ? (
            <>
              <div className="palavra">
                <Icone size={44} strokeWidth={2.2} />
                <span>{estado}</span>
              </div>
              {vez && estado !== 'SEM CONEXÃO' ? (
                <div className="quem">
                  <strong>
                    <Identidade p={vez} />
                  </strong>
                  <Origem p={vez} />
                </div>
              ) : (
                <div className="quem apagada">{canal && !canal.podeFalar && estado === 'LIVRE' ? 'Você pode ouvir, mas não falar, neste canal.' : dica}</div>
              )}
              <Medidor id="nivel-recebido" ler={central.audio.nivelRecebido} rotulo="Nível do áudio recebido" />
            </>
          ) : (
            <div className="quem apagada escolha">Escolha um canal na lista à esquerda para começar a ouvir e falar.</div>
          )}
        </div>
        <div className="comandos">
          <BotaoFalar estado={estado} tecla={e.config.ptt.nome} />
          <BotaoEmergencia />
        </div>
        {canal && (
          <button className="link" onClick={() => void central.escolherPrincipal(null)}>
            Sair do canal
          </button>
        )}
      </section>

      <section className="coluna" aria-label="Membros no canal">
        <h2>No canal</h2>
        <label className="meustatus">
          Meu status
          <select value={e.status} disabled={!e.ligado} onChange={(x) => central.mudarStatus(x.target.value as Status)}>
            {STATUS.map((s) => (
              <option key={s} value={s}>
                {NOMES_STATUS[s]}
              </option>
            ))}
          </select>
        </label>
        {canal ? (
          <ul className="membros">
            {canal.membros.map((m) => (
              <li key={m.id} className={`${vez?.id === m.id ? 'falando' : ''} ${canal.emergencias.some((x) => x.id === m.id) ? 'alerta' : ''}`}>
                <span className="linha">
                  <Identidade p={m} />
                  {m.secundario && <Ear size={13} aria-label="Só escutando" />}
                </span>
                <Origem p={m} />
                <span className={`status ${m.status}`}>{NOMES_STATUS[m.status]}</span>
              </li>
            ))}
          </ul>
        ) : (
          <Vazio titulo="Ninguém para mostrar">Entre em um canal para ver quem está nele.</Vazio>
        )}
      </section>

      <footer className="rodape">
        <button onClick={abrirConfig} className={e.microfone === 'ok' || e.microfone === 'abrindo' ? '' : 'problema'}>
          {e.microfone === 'ok' ? <Mic size={15} /> : <MicOff size={15} />} {MIC[e.microfone]}
        </button>
        <label>
          <Volume2 size={15} /> Volume
          <input type="range" min={0} max={200} step={5} value={e.config.volume} aria-label="Volume geral" onChange={(x) => void central.configurar({ volume: Number(x.target.value) })} />
          {e.config.volume}%
        </label>
        <button onClick={abrirConfig} className={e.teclaGlobal ? '' : 'problema'}>
          Falar: <kbd>{e.config.ptt.nome}</kbd>
        </button>
        <span className="sinal" data-voz={e.vozOk}>
          <span className="barras" data-n={barras} aria-hidden>
            <i />
            <i />
            <i />
          </span>
          {rotulo}
          {e.latencia !== null && ` · ${e.latencia} ms`}
        </span>
      </footer>
    </div>
  );
}

export function Compacto({ expandir }: { expandir: () => void }) {
  const e = useCentral();
  const estado = estadoRadio(e);
  const { classe, Icone } = ESTADOS[estado];
  const canal = e.canais.find((c) => c.id === e.principal);
  const vez = canal?.vez;
  const em = e.canais.filter((c) => c.id === e.principal || e.secundarios.includes(c.id)).flatMap((c) => c.emergencias)[0];
  return (
    <div className={`compacto ${classe}`} data-estado={estado}>
      <div className="topo">
        <span className="nome">{canal?.nome ?? 'Nenhum canal'}</span>
        <span>
          <Users size={12} /> {canal?.pessoas ?? 0}
        </span>
        <button className="icone" onClick={expandir} aria-label="Voltar ao tamanho normal" title="Voltar ao tamanho normal">
          <Maximize2 size={14} />
        </button>
      </div>
      <div className="palavra">
        <Icone size={26} strokeWidth={2.4} />
        <span>{estado}</span>
      </div>
      <div className="quem">
        {em ? (
          <strong className="txt-alerta">
            <Siren size={14} /> EMERGÊNCIA: <Identidade p={em} />
          </strong>
        ) : vez ? (
          <>
            <strong>
              <Identidade p={vez} />
            </strong>
            <Origem p={vez} />
          </>
        ) : (
          <span className="apagada">Segure {e.config.ptt.nome} para falar</span>
        )}
      </div>
    </div>
  );
}
