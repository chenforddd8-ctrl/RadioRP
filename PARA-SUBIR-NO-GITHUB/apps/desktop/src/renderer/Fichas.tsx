import { useState } from 'react';
import { Search } from 'lucide-react';
import type { Cidadao, Ficha } from '@radio/shared';
import { ErroApi, central } from './central';
import { Carregar, Dialogo, Formulario, Texto, Vazio, useDados } from './ui';
import { dataHora } from './PainelCorp';

// Fichas criminais, prisões e multas, que ficam no bot do Discord. O app só fala com o nosso servidor, e é ele que
// fala com o bot. A versão Android é Fichas.java: mudou em um, mude no outro.

const api = central.api.bind(central);
const meses = (n: number) => `${n} ${n === 1 ? 'mês' : 'meses'}`;
const dinheiro = (v: number) => `$ ${v.toLocaleString('pt-BR')}`;
const so = (t: string) => t.replace(/\D/g, '');
/** Nestes erros não dá para saber se o bot chegou a registrar. */
const INCERTOS = ['REDE', 'ERRO', 'BOT_FORA', 'BOT_ERRO', 'BOT_FORMATO'];

/** O mesmo "pedido" vale até a janela fechar: enviar de novo não repete o registro. */
function Lancar({ tipo, cidadao, fechar }: { tipo: 'prisoes' | 'multas'; cidadao: Cidadao; fechar: () => void }) {
  const prisao = tipo === 'prisoes';
  const [pedido] = useState(() => crypto.randomUUID());
  const [motivo, setMotivo] = useState('');
  const [medida, setMedida] = useState('');
  // Se o bot pode ter registrado, reenviar tem que ser igual: mudar os campos não mudaria o que já está lá.
  const [travado, setTravado] = useState(false);
  return (
    <Dialogo titulo={`${prisao ? 'Prender' : 'Multar'} ${cidadao.nome}`} fechar={fechar}>
      <Formulario
        texto={prisao ? 'Registrar prisão' : 'Aplicar multa'}
        cancelar={fechar}
        enviar={async () => {
          if (!medida) throw new Error(prisao ? 'Informe os meses, só com números.' : 'Informe o valor, só com números e sem centavos.');
          try {
            await api('POST', `/api/fichas/${tipo}`, { pedido, cidadaoId: cidadao.id, motivo, [prisao ? 'meses' : 'valor']: Number(medida) });
          } catch (e) {
            if (e instanceof ErroApi && INCERTOS.includes(e.codigo)) setTravado(true);
            throw e;
          }
          central.avisar(prisao ? 'Prisão registrada.' : 'Multa aplicada.', 'ok');
          fechar();
        }}
      >
        <Texto rotulo="Motivo" valor={motivo} mudar={(v) => travado || setMotivo(v)} max={500} auto />
        <Texto rotulo={prisao ? 'Meses de prisão' : 'Valor da multa'} valor={medida} mudar={(v) => travado || setMedida(so(v))} max={10} />
      </Formulario>
    </Dialogo>
  );
}

function VerFicha({ id, voltar }: { id: string; voltar: () => void }) {
  const ficha = useDados<Ficha>(`/api/fichas/${id}`);
  const [lancar, setLancar] = useState<'prisoes' | 'multas' | null>(null);
  return (
    <>
      <button className="link" onClick={voltar}>
        ← Voltar para a busca
      </button>
      <Carregar de={ficha}>
        {({ cidadao, prisoes, multas }) => (
          <>
            <h1>{cidadao.nome}</h1>
            <p className="linha-acoes">
              {cidadao.documento} {cidadao.procurado && <span className="selo ruim">Procurado</span>}
            </p>
            <div className="linha-acoes">
              <button className="botao forte" onClick={() => setLancar('prisoes')}>
                Prender
              </button>
              <button className="botao forte" onClick={() => setLancar('multas')}>
                Multar
              </button>
            </div>
            <h3>Prisões ({prisoes.length})</h3>
            <Lista vazio="Nenhuma prisão" medida="Pena" linhas={prisoes.map((p) => ({ ...p, medida: meses(p.meses) }))} />
            <h3>Multas ({multas.length})</h3>
            <Lista
              vazio="Nenhuma multa"
              medida="Valor"
              linhas={multas.map((m) => ({ ...m, medida: dinheiro(m.valor), selo: m.paga === null ? undefined : m.paga ? 'Paga' : 'Em aberto' }))}
            />
            {lancar && (
              <Lancar
                tipo={lancar}
                cidadao={cidadao}
                fechar={() => {
                  setLancar(null);
                  void ficha.recarregar();
                }}
              />
            )}
          </>
        )}
      </Carregar>
    </>
  );
}

function Lista({ linhas, vazio, medida }: { linhas: { id: string; em: number; motivo: string; oficial: string; medida: string; selo?: string }[]; vazio: string; medida: string }) {
  if (!linhas.length) return <Vazio titulo={vazio} />;
  return (
    <table>
      <thead>
        <tr>
          <th>Quando</th>
          <th>{medida}</th>
          <th>Motivo</th>
          <th>Oficial</th>
        </tr>
      </thead>
      <tbody>
        {linhas.map((l) => (
          <tr key={l.id}>
            <td className="nowrap">{dataHora(l.em)}</td>
            <td className="nowrap">
              {l.medida} {l.selo && <span className={`selo ${l.selo === 'Paga' ? 'bom' : 'ruim'}`}>{l.selo}</span>}
            </td>
            <td>{l.motivo}</td>
            <td>{l.oficial}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Achados({ busca, abrir }: { busca: string; abrir: (id: string) => void }) {
  const achados = useDados<Cidadao[]>(`/api/fichas?busca=${encodeURIComponent(busca)}`);
  return (
    <Carregar de={achados}>
      {(lista) =>
        lista.length ? (
          <table>
            <tbody>
              {lista.map((c) => (
                <tr key={c.id}>
                  <td>
                    {c.nome} {c.procurado && <span className="selo ruim">Procurado</span>}
                    {c.documento && <small>{c.documento}</small>}
                  </td>
                  <td className="botoes">
                    <button className="botao" aria-label={`Abrir a ficha de ${c.nome}`} onClick={() => abrir(c.id)}>
                      Abrir ficha
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Vazio titulo="Ninguém encontrado">Confira o nome ou o documento.</Vazio>
        )
      }
    </Carregar>
  );
}

export function Fichas() {
  const [texto, setTexto] = useState('');
  const [busca, setBusca] = useState('');
  const [id, setId] = useState<string | null>(null);
  if (id)
    return (
      <div className="pagina">
        <VerFicha id={id} voltar={() => setId(null)} />
      </div>
    );
  const curta = texto.trim().length < 2;
  return (
    <div className="pagina">
      <h1>Fichas</h1>
      <p className="nota">As fichas, prisões e multas são as mesmas do Discord. Cada ficha aberta fica no registro, com o seu nome.</p>
      <form
        className="ferramentas"
        onSubmit={(e) => {
          e.preventDefault();
          if (!curta) setBusca(texto.trim());
        }}
      >
        <input type="search" autoFocus maxLength={60} placeholder="Nome ou documento do cidadão" aria-label="Buscar cidadão" value={texto} onChange={(e) => setTexto(e.target.value)} />
        <button className="botao forte" disabled={curta}>
          <Search size={16} /> Buscar
        </button>
      </form>
      {busca && <Achados busca={busca} abrir={setId} />}
    </div>
  );
}
