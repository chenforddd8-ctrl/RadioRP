import { useState } from 'react';
import { ArrowDown, ArrowUp, Link2, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { NOMES_FILTRO_REGISTRO, NOMES_PAPEL, type CanalAdmin, type Convite, type Corporacao, type Patente, type Registro, type Regra, type Usuario } from '@radio/shared';
import { central, useCentral } from './central';
import { Carregar, Confirmar, Copiavel, Dialogo, Escolha, Formulario, Texto, Vazio, useDados, type PedidoConfirmacao } from './ui';

const api = central.api.bind(central);
export const dataHora = (ms: number) => new Date(ms).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

export function SenhaGerada({ nome, senha, fechar }: { nome: string; senha: string; fechar: () => void }) {
  return (
    <Dialogo titulo="Senha temporária" fechar={fechar}>
      <p>
        Envie esta senha para <strong>{nome}</strong>. Ela só aparece agora e precisa ser trocada no primeiro acesso.
      </p>
      <Copiavel texto={senha} />
      <div className="acoes">
        <button className="botao forte" onClick={fechar}>
          Pronto
        </button>
      </div>
    </Dialogo>
  );
}

// ---------------------------------------------------------------- Membros
function EditarMembro({ u, patentes, fechar }: { u: Usuario; patentes: Patente[]; fechar: () => void }) {
  const [nomeRp, setNome] = useState(u.nomeRp);
  const [ident, setIdent] = useState(u.ident);
  const [pat, setPat] = useState(String(u.patenteId ?? ''));
  return (
    <Dialogo titulo={`Editar ${u.ident}`} fechar={fechar}>
      <Formulario
        texto="Salvar"
        cancelar={fechar}
        enviar={async () => {
          await api('PATCH', `/api/usuarios/${u.id}`, { nomeRp, ident, patenteId: pat ? Number(pat) : null });
          fechar();
        }}
      >
        <Texto rotulo="Nome de RP" valor={nomeRp} mudar={setNome} max={40} auto />
        <Texto rotulo="Identificação" valor={ident} mudar={setIdent} max={16} />
        <Escolha rotulo="Patente" valor={pat} mudar={setPat} opcoes={[['', 'Sem patente'], ...patentes.map((p): [string, string] => [String(p.id), p.nome])]} />
      </Formulario>
    </Dialogo>
  );
}
function Membros({ corpId, irConvites }: { corpId: number; irConvites: () => void }) {
  const { eu } = useCentral();
  const membros = useDados<Usuario[]>(`/api/corps/${corpId}/membros`);
  const patentes = useDados<Patente[]>(`/api/corps/${corpId}/patentes`);
  const [editar, setEditar] = useState<Usuario | null>(null);
  const [confirmar, setConfirmar] = useState<PedidoConfirmacao | null>(null);
  const [senha, setSenha] = useState<{ nome: string; senha: string } | null>(null);
  const [busca, setBusca] = useState('');
  const nomePat = (id: number | null) => patentes.dados?.find((p) => p.id === id)?.nome ?? 'Sem patente';
  return (
    <>
      <div className="ferramentas">
        <input type="search" placeholder="Buscar por nome ou identificação" aria-label="Buscar membro" value={busca} onChange={(e) => setBusca(e.target.value)} />
        <button className="botao forte" onClick={irConvites}>
          <Plus size={16} /> Convidar
        </button>
      </div>
      <Carregar de={membros}>
        {(lista) => {
          const f = lista.filter((u) => `${u.nomeRp} ${u.ident} ${u.usuario}`.toLowerCase().includes(busca.toLowerCase()));
          if (!lista.length) return <Vazio titulo="Ainda não há membros">Gere um convite e envie o código para as pessoas entrarem.</Vazio>;
          if (!f.length) return <Vazio titulo="Ninguém encontrado">Confira a busca.</Vazio>;
          return (
            <table>
              <thead>
                <tr>
                  <th>Membro</th>
                  <th>Patente</th>
                  <th>Situação</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {f.map((u) => {
                  const outroAdmin = u.papel !== 'membro' && eu?.papel !== 'geral' && u.id !== eu?.id;
                  const proprio = u.id === eu?.id;
                  return (
                    <tr key={u.id}>
                      <td>
                        <b className="ident">{u.ident}</b> {u.nomeRp}
                        <small>
                          {u.usuario}
                          {u.papel !== 'membro' && ` · ${NOMES_PAPEL[u.papel]}`}
                        </small>
                      </td>
                      <td>{nomePat(u.patenteId)}</td>
                      <td>{u.suspenso ? <span className="selo ruim">Suspenso</span> : u.online ? <span className="selo bom">No rádio</span> : <span className="selo">Fora do ar</span>}</td>
                      <td className="botoes">
                        {!outroAdmin && (
                          <button className="botao" onClick={() => setEditar(u)}>
                            Editar
                          </button>
                        )}
                        {!outroAdmin && !proprio && (
                          <>
                            <button
                              className="botao"
                              onClick={() =>
                                setConfirmar({
                                  titulo: 'Gerar senha temporária?',
                                  texto: `A senha atual de ${u.nomeRp} deixa de funcionar e a pessoa é desconectada.`,
                                  botao: 'Gerar senha',
                                  fazer: async () => setSenha({ nome: u.nomeRp, senha: (await api<{ senhaTemporaria: string }>('POST', `/api/usuarios/${u.id}/senha-temporaria`, {})).senhaTemporaria }),
                                })
                              }
                            >
                              Nova senha
                            </button>
                            <button
                              className="botao"
                              onClick={() =>
                                u.suspenso
                                  ? void api('PATCH', `/api/usuarios/${u.id}`, { suspenso: false }).catch((e: Error) => central.avisar(e.message, 'erro'))
                                  : setConfirmar({
                                      titulo: `Suspender ${u.nomeRp}?`,
                                      texto: 'A pessoa é desconectada na hora e não consegue entrar até você reativar.',
                                      botao: 'Suspender',
                                      fazer: () => api('PATCH', `/api/usuarios/${u.id}`, { suspenso: true }),
                                    })
                              }
                            >
                              {u.suspenso ? 'Reativar' : 'Suspender'}
                            </button>
                            <button
                              className="botao perigo"
                              onClick={() =>
                                setConfirmar({
                                  titulo: `Remover ${u.nomeRp} da corporação?`,
                                  texto: 'A pessoa perde o áudio e os canais na hora. A conta continua existindo e pode voltar com um novo convite.',
                                  botao: 'Remover',
                                  fazer: () => api('POST', `/api/usuarios/${u.id}/remover`, {}),
                                })
                              }
                            >
                              Remover
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          );
        }}
      </Carregar>
      {editar && <EditarMembro u={editar} patentes={patentes.dados ?? []} fechar={() => setEditar(null)} />}
      {confirmar && <Confirmar pedido={confirmar} fechar={() => setConfirmar(null)} />}
      {senha && <SenhaGerada {...senha} fechar={() => setSenha(null)} />}
    </>
  );
}

// ---------------------------------------------------------------- Convites
export function Convites({ corpId }: { corpId: number }) {
  const convites = useDados<Convite[]>(`/api/corps/${corpId}/convites`);
  const patentes = useDados<Patente[]>(`/api/corps/${corpId}/patentes`);
  const [horas, setHoras] = useState('168');
  const [usos, setUsos] = useState('1');
  const [pat, setPat] = useState('');
  const [confirmar, setConfirmar] = useState<PedidoConfirmacao | null>(null);
  const situacao = (c: Convite) => (c.revogado ? 'Cancelado' : c.expiraEm < Date.now() ? 'Vencido' : c.usos >= c.limiteUsos ? 'Esgotado' : 'Ativo');
  return (
    <>
      <div className="bloco emlinha">
        <Formulario
          texto="Gerar convite"
          enviar={async () => {
            await api('POST', `/api/corps/${corpId}/convites`, { validadeHoras: Number(horas), limiteUsos: Number(usos), patenteId: pat ? Number(pat) : null });
            await convites.recarregar();
          }}
        >
          <Escolha rotulo="Vale por" valor={horas} mudar={setHoras} opcoes={[['1', '1 hora'], ['24', '1 dia'], ['168', '7 dias'], ['720', '30 dias']]} />
          <Texto rotulo="Quantas pessoas podem usar" tipo="number" valor={usos} mudar={setUsos} />
          <Escolha rotulo="Entra com a patente" valor={pat} mudar={setPat} opcoes={[['', 'Sem patente'], ...(patentes.dados ?? []).map((p): [string, string] => [String(p.id), p.nome])]} />
        </Formulario>
      </div>
      <Carregar de={convites}>
        {(lista) =>
          lista.length ? (
            <table>
              <thead>
                <tr>
                  <th>Código</th>
                  <th>Usos</th>
                  <th>Vale até</th>
                  <th>Situação</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {lista.map((c) => {
                  const s = situacao(c);
                  return (
                    <tr key={c.id} className={s === 'Ativo' ? '' : 'apagada'}>
                      <td>{s === 'Ativo' ? <Copiavel texto={c.codigo} /> : <code>{c.codigo}</code>}</td>
                      <td>
                        {c.usos} de {c.limiteUsos}
                      </td>
                      <td>{dataHora(c.expiraEm)}</td>
                      <td>
                        <span className={`selo ${s === 'Ativo' ? 'bom' : ''}`}>{s}</span>
                      </td>
                      <td className="botoes">
                        {s === 'Ativo' && (
                          <button
                            className="botao perigo"
                            onClick={() =>
                              setConfirmar({
                                titulo: 'Cancelar convite?',
                                texto: `O código ${c.codigo} deixa de funcionar. Quem já entrou continua na corporação.`,
                                botao: 'Cancelar convite',
                                fazer: async () => {
                                  await api('POST', `/api/convites/${c.id}/revogar`, {});
                                  await convites.recarregar();
                                },
                              })
                            }
                          >
                            Cancelar convite
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <Vazio titulo="Nenhum convite ainda">Gere um convite acima e envie o código para quem vai entrar.</Vazio>
          )
        }
      </Carregar>
      {confirmar && <Confirmar pedido={confirmar} fechar={() => setConfirmar(null)} />}
    </>
  );
}

// ---------------------------------------------------------------- Canais e permissões
type Nivel = 'falar' | 'ouvir' | 'nada';
const NIVEIS: [Nivel, string][] = [['falar', 'Ouvir e falar'], ['ouvir', 'Só ouvir'], ['nada', 'Sem acesso']];
const nivelDe = (r: Regra): Nivel => (r.falar ? 'falar' : r.ouvir ? 'ouvir' : 'nada');

function RegrasCorp({ corp, regras, mudar }: { corp: Corporacao; regras: Regra[]; mudar: (r: Regra[]) => void }) {
  const patentes = useDados<Patente[]>(`/api/corps/${corp.id}/patentes`).dados ?? [];
  const membros = useDados<Usuario[]>(`/api/corps/${corp.id}/membros`).dados ?? [];
  const minhas = regras.filter((r) => r.corpId === corp.id);
  const base = minhas.find((r) => !r.patenteId && !r.usuarioId) ?? { corpId: corp.id, patenteId: null, usuarioId: null, ouvir: false, falar: false };
  const excecoes = minhas.filter((r) => r.patenteId || r.usuarioId);
  const igual = (a: Regra, b: Regra) => a.corpId === b.corpId && a.patenteId === b.patenteId && a.usuarioId === b.usuarioId;
  const por = (r: Regra, n: Nivel) => mudar([...regras.filter((x) => !igual(x, r)), { ...r, ouvir: n !== 'nada', falar: n === 'falar' }]);
  const nome = (r: Regra) => {
    if (r.patenteId) return `Patente: ${patentes.find((p) => p.id === r.patenteId)?.nome ?? '…'}`;
    const u = membros.find((m) => m.id === r.usuarioId);
    return u ? `${u.ident} ${u.nomeRp}` : '…';
  };
  const Nivel = ({ r, rotulo }: { r: Regra; rotulo: string }) => (
    <select aria-label={`Acesso de ${rotulo}`} value={nivelDe(r)} onChange={(e) => por(r, e.target.value as Nivel)}>
      {NIVEIS.map(([v, n]) => (
        <option key={v} value={v}>
          {n}
        </option>
      ))}
    </select>
  );
  return (
    <fieldset>
      <legend>
        <i style={{ background: corp.cor }} /> {corp.nome}
      </legend>
      <div className="regra">
        <span>Todos os membros</span>
        <Nivel r={base} rotulo="todos os membros" />
      </div>
      {excecoes.map((r) => (
        <div className="regra" key={`${r.patenteId}-${r.usuarioId}`}>
          <span>{nome(r)}</span>
          <Nivel r={r} rotulo={nome(r)} />
          <button type="button" className="icone" aria-label={`Tirar exceção de ${nome(r)}`} onClick={() => mudar(regras.filter((x) => !igual(x, r)))}>
            <Trash2 size={15} />
          </button>
        </div>
      ))}
      <select
        aria-label="Adicionar exceção"
        value=""
        onChange={(e) => {
          const [t, id] = e.target.value.split(':');
          por({ corpId: corp.id, patenteId: t === 'p' ? Number(id) : null, usuarioId: t === 'u' ? Number(id) : null, ouvir: true, falar: true }, 'falar');
        }}
      >
        <option value="">+ Adicionar exceção para uma patente ou pessoa</option>
        <optgroup label="Patentes">
          {patentes.filter((p) => !excecoes.some((r) => r.patenteId === p.id)).map((p) => (
            <option key={p.id} value={`p:${p.id}`}>
              {p.nome}
            </option>
          ))}
        </optgroup>
        <optgroup label="Pessoas">
          {membros.filter((m) => !excecoes.some((r) => r.usuarioId === m.id)).map((m) => (
            <option key={m.id} value={`u:${m.id}`}>
              {m.ident} {m.nomeRp}
            </option>
          ))}
        </optgroup>
      </select>
    </fieldset>
  );
}

function EditorCanal({ canal, corps, integrado, fechar }: { canal: CanalAdmin | null; corps: Corporacao[]; integrado: boolean; fechar: () => void }) {
  const [nome, setNome] = useState(canal?.nome ?? '');
  const [ids, setIds] = useState<number[]>(canal?.corpIds ?? (integrado ? [] : corps.slice(0, 1).map((c) => c.id)));
  const [regras, setRegras] = useState<Regra[]>(canal?.regras ?? []);
  const alternar = (id: number) => {
    if (ids.includes(id)) {
      setIds(ids.filter((x) => x !== id));
      setRegras(regras.filter((r) => r.corpId !== id));
    } else {
      setIds([...ids, id]);
      setRegras([...regras, { corpId: id, patenteId: null, usuarioId: null, ouvir: true, falar: true }]);
    }
  };
  return (
    <Dialogo largo titulo={canal ? `Editar canal ${canal.nome}` : integrado ? 'Novo canal integrado' : 'Novo canal'} fechar={fechar}>
      <Formulario
        texto={canal ? 'Salvar' : 'Criar canal'}
        cancelar={fechar}
        enviar={async () => {
          if (canal) await api('PATCH', `/api/canais/${canal.id}`, { nome, corpIds: ids, regras });
          else await api('POST', '/api/canais', { nome, corpIds: ids, integrado });
          fechar();
        }}
      >
        <Texto rotulo="Nome do canal" valor={nome} mudar={setNome} max={40} auto />
        {integrado && (
          <fieldset>
            <legend>Corporações que usam este canal</legend>
            {corps.map((c) => (
              <label className="marcar" key={c.id}>
                <input type="checkbox" checked={ids.includes(c.id)} onChange={() => alternar(c.id)} />
                <span>
                  {c.nome} ({c.sigla})
                </span>
              </label>
            ))}
          </fieldset>
        )}
        {!integrado && !canal && corps.length > 1 && (
          <Escolha rotulo="Corporação" valor={ids[0]} mudar={(v) => setIds([Number(v)])} opcoes={corps.map((c): [number, string] => [c.id, c.nome])} />
        )}
        {canal ? (
          <>
            <h3>Quem pode usar</h3>
            <p className="nota">A regra mais específica vence: pessoa, depois patente, depois todos. Administradores da corporação sempre usam os canais próprios.</p>
            {corps.filter((c) => ids.includes(c.id)).map((c) => (
              <RegrasCorp key={c.id} corp={c} regras={regras} mudar={setRegras} />
            ))}
          </>
        ) : (
          <p className="nota">Todos os membros começam podendo ouvir e falar. Depois de criar, clique em Editar para limitar.</p>
        )}
      </Formulario>
    </Dialogo>
  );
}

export function Canais({ caminho, corps, geral }: { caminho: string; corps: Corporacao[]; geral?: boolean }) {
  const canais = useDados<CanalAdmin[]>(caminho);
  const [editor, setEditor] = useState<{ canal: CanalAdmin | null; integrado: boolean } | null>(null);
  const [confirmar, setConfirmar] = useState<PedidoConfirmacao | null>(null);
  const sigla = (id: number) => corps.find((c) => c.id === id)?.sigla ?? '';
  return (
    <>
      <div className="ferramentas">
        <button className="botao forte" disabled={!corps.length} onClick={() => setEditor({ canal: null, integrado: false })}>
          <Plus size={16} /> Novo canal
        </button>
        {geral && (
          <button className="botao" disabled={corps.length < 2} onClick={() => setEditor({ canal: null, integrado: true })}>
            <Link2 size={16} /> Novo canal integrado
          </button>
        )}
      </div>
      <Carregar de={canais}>
        {(lista) =>
          lista.length ? (
            <table>
              <thead>
                <tr>
                  <th>Canal</th>
                  <th>Corporações</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {lista.map((c) => (
                  <tr key={c.id}>
                    <td>
                      {c.nome} {c.integrado && <span className="selo">Integrado</span>}
                    </td>
                    <td>{c.integrado && !geral ? 'Compartilhado com outras' : c.corpIds.map(sigla).join(' + ')}</td>
                    <td className="botoes">
                      {c.integrado && !geral ? (
                        <small>Administrado pelo Administrador Geral</small>
                      ) : (
                        <>
                          <button className="botao" onClick={() => setEditor({ canal: c, integrado: c.integrado })}>
                            <Pencil size={14} /> Editar
                          </button>
                          <button
                            className="botao perigo"
                            onClick={() =>
                              setConfirmar({
                                titulo: `Excluir o canal ${c.nome}?`,
                                texto: 'Quem estiver nele sai na hora. Não dá para desfazer.',
                                botao: 'Excluir canal',
                                fazer: () => api('DELETE', `/api/canais/${c.id}`),
                              })
                            }
                          >
                            Excluir
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Vazio titulo="Nenhum canal ainda">{corps.length ? 'Crie o primeiro canal para as pessoas conversarem.' : 'Crie uma corporação antes de criar canais.'}</Vazio>
          )
        }
      </Carregar>
      {editor && <EditorCanal {...editor} corps={corps} fechar={() => setEditor(null)} />}
      {confirmar && <Confirmar pedido={confirmar} fechar={() => setConfirmar(null)} />}
    </>
  );
}

// ---------------------------------------------------------------- Patentes
function Patentes({ corpId }: { corpId: number }) {
  const patentes = useDados<Patente[]>(`/api/corps/${corpId}/patentes`);
  const [nome, setNome] = useState('');
  const [editar, setEditar] = useState<Patente | null>(null);
  const [novoNome, setNovoNome] = useState('');
  const [confirmar, setConfirmar] = useState<PedidoConfirmacao | null>(null);
  const mover = async (lista: Patente[], i: number, d: number) => {
    const ids = lista.map((p) => p.id);
    [ids[i], ids[i + d]] = [ids[i + d], ids[i]];
    await api('PUT', `/api/corps/${corpId}/patentes/ordem`, { ids }).catch((e: Error) => central.avisar(e.message, 'erro'));
    await patentes.recarregar();
  };
  return (
    <>
      <div className="bloco emlinha">
        <Formulario
          texto="Criar patente"
          enviar={async () => {
            await api('POST', `/api/corps/${corpId}/patentes`, { nome });
            setNome('');
            await patentes.recarregar();
          }}
        >
          <Texto rotulo="Nome da patente" valor={nome} mudar={setNome} max={40} />
        </Formulario>
      </div>
      <Carregar de={patentes}>
        {(lista) =>
          lista.length ? (
            <>
              <p className="nota">Da mais alta para a mais baixa. Use as setas para mudar a ordem.</p>
              <table>
                <tbody>
                  {lista.map((p, i) => (
                    <tr key={p.id}>
                      <td className="ordem">
                        <button className="icone" disabled={!i} onClick={() => void mover(lista, i, -1)} aria-label={`Subir ${p.nome}`}>
                          <ArrowUp size={16} />
                        </button>
                        <button className="icone" disabled={i === lista.length - 1} onClick={() => void mover(lista, i, 1)} aria-label={`Descer ${p.nome}`}>
                          <ArrowDown size={16} />
                        </button>
                      </td>
                      <td>{p.nome}</td>
                      <td className="botoes">
                        <button className="botao" onClick={() => (setEditar(p), setNovoNome(p.nome))}>
                          Renomear
                        </button>
                        <button
                          className="botao perigo"
                          onClick={() =>
                            setConfirmar({
                              titulo: `Excluir a patente ${p.nome}?`,
                              texto: 'Quem tem esta patente fica sem patente, e as permissões de canal ligadas a ela somem.',
                              botao: 'Excluir patente',
                              fazer: async () => {
                                await api('DELETE', `/api/patentes/${p.id}`);
                                await patentes.recarregar();
                              },
                            })
                          }
                        >
                          Excluir
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          ) : (
            <Vazio titulo="Nenhuma patente ainda">Crie a primeira acima, por exemplo “Capitão”.</Vazio>
          )
        }
      </Carregar>
      {editar && (
        <Dialogo titulo="Renomear patente" fechar={() => setEditar(null)}>
          <Formulario
            texto="Salvar"
            cancelar={() => setEditar(null)}
            enviar={async () => {
              await api('PATCH', `/api/patentes/${editar.id}`, { nome: novoNome });
              setEditar(null);
              await patentes.recarregar();
            }}
          >
            <Texto rotulo="Nome" valor={novoNome} mudar={setNovoNome} max={40} auto />
          </Formulario>
        </Dialogo>
      )}
      {confirmar && <Confirmar pedido={confirmar} fechar={() => setConfirmar(null)} />}
    </>
  );
}

// ---------------------------------------------------------------- Registro de ações
export function RegistroAcoes({ caminho }: { caminho: string }) {
  const [texto, setTexto] = useState('');
  const [busca, setBusca] = useState('');
  const [tipo, setTipo] = useState('tudo');
  const filtro = new URLSearchParams({ tipo, busca }).toString();
  return (
    <>
      <form
        className="ferramentas"
        onSubmit={(e) => {
          e.preventDefault();
          setBusca(texto.trim());
        }}
      >
        <input type="search" maxLength={60} placeholder="Buscar por quem fez, em quem ou motivo" aria-label="Buscar no registro" value={texto} onChange={(e) => (setTexto(e.target.value), e.target.value || setBusca(''))} />
        <select aria-label="Filtrar o registro" value={tipo} onChange={(e) => setTipo(e.target.value)}>
          {Object.entries(NOMES_FILTRO_REGISTRO).map(([v, n]) => (
            <option key={v} value={v}>
              {n}
            </option>
          ))}
        </select>
        <button className="botao">
          <Search size={16} /> Buscar
        </button>
      </form>
      <ListaRegistro key={caminho + filtro} caminho={`${caminho}?${filtro}`} filtrado={tipo !== 'tudo' || !!busca} />
    </>
  );
}
function ListaRegistro({ caminho, filtrado }: { caminho: string; filtrado: boolean }) {
  const primeira = useDados<Registro[]>(caminho);
  const [mais, setMais] = useState<Registro[]>([]);
  const [acabou, setAcabou] = useState(false);
  return (
    <Carregar de={primeira}>
      {(lista) => {
        const ultimo = lista.at(-1)?.id ?? 0;
        const tudo = [...lista, ...mais.filter((m) => m.id < ultimo)];
        if (!tudo.length && filtrado) return <Vazio titulo="Nada encontrado">Mude a busca ou o filtro.</Vazio>;
        if (!tudo.length) return <Vazio titulo="Nada registrado ainda">As ações dos administradores aparecem aqui.</Vazio>;
        return (
          <>
            <table>
              <thead>
                <tr>
                  <th>Quando</th>
                  <th>Quem</th>
                  <th>O quê</th>
                  <th>Em quem ou no quê</th>
                </tr>
              </thead>
              <tbody>
                {tudo.map((r) => (
                  <tr key={r.id}>
                    <td className="nowrap">{dataHora(r.em)}</td>
                    <td>{r.autor}</td>
                    <td>{r.acao}</td>
                    <td>
                      {r.alvo}
                      {r.detalhes && <small>{r.detalhes}</small>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!acabou && tudo.length >= 100 && (
              <button
                className="botao"
                onClick={() =>
                  void api<Registro[]>('GET', `${caminho}&antes=${tudo.at(-1)!.id}`).then(
                    (r) => (setMais([...mais, ...r]), setAcabou(r.length < 100)),
                    (e: Error) => central.avisar(e.message, 'erro'),
                  )
                }
              >
                Mostrar mais antigas
              </button>
            )}
          </>
        );
      }}
    </Carregar>
  );
}

type Aba = 'membros' | 'convites' | 'canais' | 'patentes' | 'registro';
export function PainelCorp({ corpId, voltar }: { corpId: number; voltar?: () => void }) {
  const [aba, setAba] = useState<Aba>('membros');
  const corp = useDados<Corporacao[]>('/api/corps').dados?.find((c) => c.id === corpId);
  const abas: [Aba, string][] = [['membros', 'Membros'], ['convites', 'Convites'], ['canais', 'Canais'], ['patentes', 'Patentes'], ['registro', 'Registro de ações']];
  return (
    <div className="pagina">
      {voltar && (
        <button className="link" onClick={voltar}>
          ← Voltar às corporações
        </button>
      )}
      <h1 className="titulo-corp">
        {corp?.logo ? <img src={corp.logo} alt="" /> : corp && <i style={{ background: corp.cor }} />}
        {corp?.nome ?? 'Corporação'}
      </h1>
      <div className="abas" role="tablist">
        {abas.map(([id, n]) => (
          <button key={id} role="tab" aria-selected={aba === id} onClick={() => setAba(id)}>
            {n}
          </button>
        ))}
      </div>
      {aba === 'membros' && <Membros corpId={corpId} irConvites={() => setAba('convites')} />}
      {aba === 'convites' && <Convites corpId={corpId} />}
      {aba === 'canais' && corp && <Canais caminho={`/api/corps/${corpId}/canais`} corps={[corp]} />}
      {aba === 'patentes' && <Patentes corpId={corpId} />}
      {aba === 'registro' && <RegistroAcoes caminho={`/api/corps/${corpId}/registro`} />}
    </div>
  );
}
