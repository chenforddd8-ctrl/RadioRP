import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { CheckCircle2, CircleAlert, Copy, Info, X } from 'lucide-react';
import { central, useCentral } from './central';

export function Campo({ rotulo, dica, children }: { rotulo: string; dica?: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="campo">
      <label htmlFor={id}>{rotulo}</label>
      {children(id)}
      {dica && <small>{dica}</small>}
    </div>
  );
}
export function Texto(p: {
  rotulo: string;
  valor: string;
  mudar: (v: string) => void;
  dica?: string;
  tipo?: string;
  max?: number;
  auto?: boolean;
  completar?: string;
  exemplo?: string;
}) {
  return (
    <Campo rotulo={p.rotulo} dica={p.dica}>
      {(id) => (
        <input
          id={id}
          type={p.tipo ?? 'text'}
          value={p.valor}
          maxLength={p.max ?? 128}
          autoFocus={p.auto}
          autoComplete={p.completar ?? 'off'}
          placeholder={p.exemplo}
          onChange={(e) => p.mudar(e.target.value)}
        />
      )}
    </Campo>
  );
}
export function Escolha<T extends string | number>(p: {
  rotulo: string;
  valor: T;
  mudar: (v: string) => void;
  opcoes: [T, string][];
  dica?: string;
}) {
  return (
    <Campo rotulo={p.rotulo} dica={p.dica}>
      {(id) => (
        <select id={id} value={p.valor} onChange={(e) => p.mudar(e.target.value)}>
          {p.opcoes.map(([v, n]) => (
            <option key={v} value={v}>
              {n}
            </option>
          ))}
        </select>
      )}
    </Campo>
  );
}
export function Marcar(p: { rotulo: string; valor: boolean; mudar: (v: boolean) => void; dica?: string }) {
  return (
    <label className="marcar">
      <input type="checkbox" checked={p.valor} onChange={(e) => p.mudar(e.target.checked)} />
      <span>
        {p.rotulo}
        {p.dica && <small>{p.dica}</small>}
      </span>
    </label>
  );
}
export function Deslizante(p: { rotulo: string; valor: number; mudar: (v: number) => void; max?: number; inativo?: boolean }) {
  return (
    <Campo rotulo={`${p.rotulo}: ${p.valor}%`}>
      {(id) => (
        <input id={id} type="range" min={0} max={p.max ?? 100} step={5} value={p.valor} disabled={p.inativo} onChange={(e) => p.mudar(Number(e.target.value))} />
      )}
    </Campo>
  );
}

/** Formulário que mostra o erro no lugar certo e impede envio duplo. */
export function Formulario({ enviar, texto, children, cancelar }: { enviar: () => Promise<unknown>; texto: string; children: ReactNode; cancelar?: () => void }) {
  const [erro, setErro] = useState('');
  const [indo, setIndo] = useState(false);
  const ir = async (e: FormEvent) => {
    e.preventDefault();
    if (indo) return;
    setErro('');
    setIndo(true);
    try {
      await enviar();
    } catch (x) {
      setErro((x as Error).message);
    } finally {
      setIndo(false);
    }
  };
  return (
    <form onSubmit={ir} noValidate>
      {children}
      {erro && (
        <p className="erro" role="alert">
          <CircleAlert size={16} /> {erro}
        </p>
      )}
      <div className="acoes">
        {cancelar && (
          <button type="button" className="botao" onClick={cancelar}>
            Cancelar
          </button>
        )}
        <button className="botao forte" disabled={indo}>
          {indo ? 'Aguarde…' : texto}
        </button>
      </div>
    </form>
  );
}

export function Dialogo({ titulo, fechar, children, largo }: { titulo: string; fechar: () => void; children: ReactNode; largo?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} className={largo ? 'largo' : ''} aria-labelledby={id} onCancel={(e) => (e.preventDefault(), fechar())}>
      <header>
        <h2 id={id}>{titulo}</h2>
        <button className="icone" onClick={fechar} aria-label="Fechar">
          <X size={18} />
        </button>
      </header>
      {children}
    </dialog>
  );
}
export interface PedidoConfirmacao {
  titulo: string;
  texto: string;
  botao: string;
  fazer: () => Promise<unknown>;
}
export function Confirmar({ pedido, fechar }: { pedido: PedidoConfirmacao; fechar: () => void }) {
  return (
    <Dialogo titulo={pedido.titulo} fechar={fechar}>
      <Formulario
        texto={pedido.botao}
        cancelar={fechar}
        enviar={async () => {
          await pedido.fazer();
          fechar();
        }}
      >
        <p>{pedido.texto}</p>
      </Formulario>
    </Dialogo>
  );
}
export function Copiavel({ texto }: { texto: string }) {
  const [ok, setOk] = useState(false);
  return (
    <button
      type="button"
      className="copiavel"
      onClick={() =>
        void navigator.clipboard.writeText(texto).then(
          () => (setOk(true), setTimeout(() => setOk(false), 1500)),
          () => central.avisar('Não foi possível copiar. Selecione o texto e use Ctrl+C.', 'erro'),
        )
      }
    >
      <code>{texto}</code>
      {ok ? <CheckCircle2 size={16} /> : <Copy size={16} />}
      <span>{ok ? 'Copiado' : 'Copiar'}</span>
    </button>
  );
}

export function Vazio({ titulo, children }: { titulo: string; children?: ReactNode }) {
  return (
    <div className="vazio">
      <strong>{titulo}</strong>
      {children && <p>{children}</p>}
    </div>
  );
}

export function Avisos() {
  const { avisos } = useCentral();
  return (
    <div className="avisos" role="status" aria-live="polite">
      {avisos.map((a) => (
        <div key={a.id} className={`aviso ${a.tipo}`}>
          {a.tipo === 'erro' ? <CircleAlert size={18} /> : a.tipo === 'ok' ? <CheckCircle2 size={18} /> : <Info size={18} />}
          <span>{a.texto}</span>
          <button className="icone" onClick={() => central.fecharAviso(a.id)} aria-label="Fechar aviso">
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}

/** Busca dados da API e atualiza quando algo muda nos painéis. */
export function useDados<T>(caminho: string | null) {
  const { painel } = useCentral();
  const [dados, setDados] = useState<T | null>(null);
  const [erro, setErro] = useState('');
  const atual = useRef(caminho);
  const recarregar = useCallback(async () => {
    atual.current = caminho;
    if (!caminho) return;
    try {
      const d = await central.api<T>('GET', caminho);
      if (atual.current === caminho) (setDados(d), setErro(''));
    } catch (e) {
      if (atual.current === caminho) setErro((e as Error).message);
    }
  }, [caminho]);
  useEffect(() => setDados(null), [caminho]);
  useEffect(() => void recarregar(), [recarregar, painel]);
  return { dados, erro, recarregar };
}
export function Carregar<T>({ de, children }: { de: { dados: T | null; erro: string; recarregar: () => void }; children: (d: T) => ReactNode }) {
  if (de.dados) return <>{children(de.dados)}</>;
  if (de.erro)
    return (
      <Vazio titulo="Não foi possível carregar">
        {de.erro}{' '}
        <button className="botao" onClick={de.recarregar}>
          Tentar de novo
        </button>
      </Vazio>
    );
  return <p className="carregando">Carregando…</p>;
}

/** Medidor de nível desenhado direto no elemento, sem redesenhar a tela a cada quadro. */
export function Medidor({ ler, rotulo, id }: { ler: () => number; rotulo: string; id?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const t = setInterval(() => {
      const n = ler();
      if (!ref.current) return;
      ref.current.style.setProperty('--nivel', String(n));
      ref.current.dataset.nivel = n.toFixed(3);
    }, 60);
    return () => clearInterval(t);
  }, [ler]);
  return <div ref={ref} id={id} className="medidor" role="img" aria-label={rotulo} />;
}
