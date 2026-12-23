import { useState } from 'react';
import { Plus } from 'lucide-react';
import { NOMES_PAPEL, type CopiaBanco, type Corporacao, type Papel, type Usuario } from '@radio/shared';
import { central, useCentral } from './central';
import { Campo, Carregar, Confirmar, Dialogo, Escolha, Formulario, Texto, Vazio, useDados, type PedidoConfirmacao } from './ui';
import { Canais, PainelCorp, RegistroAcoes, SenhaGerada } from './PainelCorp';

const api = central.api.bind(central);
const PAPEIS = Object.entries(NOMES_PAPEL) as [Papel, string][];

/** Reduz a imagem escolhida para 128 px e devolve em PNG. */
async function lerLogo(f: File): Promise<string> {
  const img = await createImageBitmap(f).catch(() => {
    throw new Error('Não consegui abrir esta imagem. Use um arquivo PNG, JPG ou WebP.');
  });
  const e = Math.min(1, 128 / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.width * e));
  c.height = Math.max(1, Math.round(img.height * e));
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/png');
}

function EditorCorp({ corp, fechar }: { corp: Corporacao | null; fechar: () => void }) {
  const [nome, setNome] = useState(corp?.nome ?? '');
  const [sigla, setSigla] = useState(corp?.sigla ?? '');
  const [cor, setCor] = useState(corp?.cor ?? '#4C8DFF');
  const [logo, setLogo] = useState<string | null>(corp?.logo ?? null);
  return (
    <Dialogo titulo={corp ? `Editar ${corp.nome}` : 'Nova corporação'} fechar={fechar}>
      <Formulario
        texto={corp ? 'Salvar' : 'Criar corporação'}
        cancelar={fechar}
        enviar={async () => {
          await api(corp ? 'PATCH' : 'POST', corp ? `/api/corps/${corp.id}` : '/api/corps', { nome, sigla, cor, logo });
          fechar();
        }}
      >
        <Texto rotulo="Nome" valor={nome} mudar={setNome} max={60} auto />
        <div className="dupla">
          <Texto rotulo="Sigla" valor={sigla} mudar={setSigla} max={8} exemplo="PM" />
          <Campo rotulo="Cor de destaque">{(id) => <input id={id} type="color" value={cor} onChange={(e) => setCor(e.target.value)} />}</Campo>
        </div>
        <Campo rotulo="Logo (opcional)" dica="Não use brasões ou logotipos oficiais reais.">
          {(id) => (
            <div className="linha-acoes">
              {logo && <img className="logo" src={logo} alt="Logo atual" />}
              <input
                id={id}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) lerLogo(f).then(setLogo, (x: Error) => central.avisar(x.message, 'erro'));
                }}
              />
              {logo && (
                <button type="button" className="botao" onClick={() => setLogo(null)}>
                  Tirar
                </button>
              )}
            </div>
          )}
        </Campo>
      </Formulario>
    </Dialogo>
  );
}

function Corporacoes({ abrir }: { abrir: (id: number) => void }) {
  const corps = useDados<Corporacao[]>('/api/corps');
  const [editor, setEditor] = useState<{ corp: Corporacao | null } | null>(null);
  const [confirmar, setConfirmar] = useState<PedidoConfirmacao | null>(null);
  return (
    <>
      <div className="ferramentas">
        <button className="botao forte" onClick={() => setEditor({ corp: null })}>
          <Plus size={16} /> Nova corporação
        </button>
      </div>
      <Carregar de={corps}>
        {(lista) =>
          lista.length ? (
            <table>
              <thead>
                <tr>
                  <th>Corporação</th>
                  <th>Membros</th>
                  <th>Situação</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {lista.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <span className="origem grande">
                        <i style={{ background: c.cor }} /> {c.nome} ({c.sigla})
                      </span>
                    </td>
                    <td>{c.membros}</td>
                    <td>{c.ativa ? <span className="selo bom">Ativa</span> : <span className="selo ruim">Desativada</span>}</td>
                    <td className="botoes">
                      <button className="botao" onClick={() => abrir(c.id)}>
                        Abrir painel
                      </button>
                      <button className="botao" onClick={() => setEditor({ corp: c })}>
                        Editar
                      </button>
                      <button
                        className="botao"
                        onClick={() =>
                          c.ativa
                            ? setConfirmar({
                                titulo: `Desativar ${c.nome}?`,
                                texto: 'Todos os membros são desconectados e não conseguem entrar até você reativar. Nada é apagado.',
                                botao: 'Desativar',
                                fazer: () => api('PATCH', `/api/corps/${c.id}`, { ativa: false }),
                              })
                            : void api('PATCH', `/api/corps/${c.id}`, { ativa: true }).catch((e: Error) => central.avisar(e.message, 'erro'))
                        }
                      >
                        {c.ativa ? 'Desativar' : 'Reativar'}
                      </button>
                      <button
                        className="botao perigo"
                        onClick={() =>
                          setConfirmar({
                            titulo: `Excluir ${c.nome}?`,
                            texto: `Os canais, patentes e convites dela são apagados, e ${c.membros} pessoa(s) ficam sem corporação. Não dá para desfazer.`,
                            botao: 'Excluir corporação',
                            fazer: () => api('DELETE', `/api/corps/${c.id}`),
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
          ) : (
            <Vazio titulo="Nenhuma corporação ainda">Crie a primeira. Depois, em Usuários, crie a pessoa que vai administrá-la.</Vazio>
          )
        }
      </Carregar>
      {editor && <EditorCorp {...editor} fechar={() => setEditor(null)} />}
      {confirmar && <Confirmar pedido={confirmar} fechar={() => setConfirmar(null)} />}
    </>
  );
}

function EditorUsuario({ u, corps, fechar, criou }: { u: Usuario | null; corps: Corporacao[]; fechar: () => void; criou: (nome: string, senha: string) => void }) {
  const [usuario, setUsuario] = useState('');
  const [nomeRp, setNome] = useState(u?.nomeRp ?? '');
  const [ident, setIdent] = useState(u?.ident ?? '');
  const [papel, setPapel] = useState<Papel>(u?.papel ?? 'membro');
  const [corp, setCorp] = useState(String(u?.corpId ?? ''));
  return (
    <Dialogo titulo={u ? `Editar ${u.ident}` : 'Novo usuário'} fechar={fechar}>
      <Formulario
        texto={u ? 'Salvar' : 'Criar usuário'}
        cancelar={fechar}
        enviar={async () => {
          const d = { nomeRp, ident, papel, corpId: corp ? Number(corp) : null };
          if (u) await api('PATCH', `/api/usuarios/${u.id}`, d);
          else criou(nomeRp, (await api<{ senhaTemporaria: string }>('POST', '/api/usuarios', { ...d, usuario })).senhaTemporaria);
          fechar();
        }}
      >
        {!u && <Texto rotulo="Usuário (para entrar)" valor={usuario} mudar={setUsuario} max={24} auto dica="Letras sem acento, números, ponto e hífen." />}
        <Texto rotulo="Nome de RP" valor={nomeRp} mudar={setNome} max={40} />
        <Texto rotulo="Identificação" valor={ident} mudar={setIdent} max={16} />
        <Escolha rotulo="Papel" valor={papel} mudar={(v) => setPapel(v as Papel)} opcoes={PAPEIS} />
        <Escolha rotulo="Corporação" valor={corp} mudar={setCorp} opcoes={[['', 'Nenhuma'], ...corps.map((c): [string, string] => [String(c.id), c.nome])]} dica="Trocar de corporação zera a patente." />
      </Formulario>
    </Dialogo>
  );
}

function Usuarios({ corps }: { corps: Corporacao[] }) {
  const { eu } = useCentral();
  const usuarios = useDados<Usuario[]>('/api/usuarios');
  const [busca, setBusca] = useState('');
  const [so, setSo] = useState<'todos' | 'admins'>('todos');
  const [editor, setEditor] = useState<{ u: Usuario | null } | null>(null);
  const [confirmar, setConfirmar] = useState<PedidoConfirmacao | null>(null);
  const [senha, setSenha] = useState<{ nome: string; senha: string } | null>(null);
  const corp = (id: number | null) => corps.find((c) => c.id === id)?.sigla ?? 'Nenhuma';
  return (
    <>
      <div className="ferramentas">
        <input type="search" placeholder="Buscar por nome, usuário ou identificação" aria-label="Buscar usuário" value={busca} onChange={(e) => setBusca(e.target.value)} />
        <select aria-label="Filtrar" value={so} onChange={(e) => setSo(e.target.value as typeof so)}>
          <option value="todos">Todos</option>
          <option value="admins">Só administradores</option>
        </select>
        <button className="botao forte" onClick={() => setEditor({ u: null })}>
          <Plus size={16} /> Novo usuário
        </button>
      </div>
      <Carregar de={usuarios}>
        {(todos) => {
          const lista = todos.filter((u) => (so === 'todos' || u.papel !== 'membro') && `${u.nomeRp} ${u.ident} ${u.usuario}`.toLowerCase().includes(busca.toLowerCase()));
          if (!lista.length) return <Vazio titulo="Ninguém encontrado">Mude a busca ou o filtro.</Vazio>;
          return (
            <table>
              <thead>
                <tr>
                  <th>Usuário</th>
                  <th>Papel</th>
                  <th>Corporação</th>
                  <th>Situação</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {lista.map((u) => (
                  <tr key={u.id}>
                    <td>
                      <b className="ident">{u.ident}</b> {u.nomeRp}
                      <small>{u.usuario}</small>
                    </td>
                    <td>{NOMES_PAPEL[u.papel]}</td>
                    <td>{corp(u.corpId)}</td>
                    <td>{u.suspenso ? <span className="selo ruim">Suspenso</span> : u.online ? <span className="selo bom">No rádio</span> : <span className="selo">Fora do ar</span>}</td>
                    <td className="botoes">
                      <button className="botao" onClick={() => setEditor({ u })}>
                        Editar
                      </button>
                      {u.id !== eu?.id && (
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
                                titulo: `Excluir a conta de ${u.nomeRp}?`,
                                texto: 'A conta é apagada de vez e a pessoa é desconectada. Não dá para desfazer.',
                                botao: 'Excluir conta',
                                fazer: () => api('DELETE', `/api/usuarios/${u.id}`),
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
          );
        }}
      </Carregar>
      {editor && <EditorUsuario {...editor} corps={corps} fechar={() => setEditor(null)} criou={(nome, s) => setSenha({ nome, senha: s })} />}
      {confirmar && <Confirmar pedido={confirmar} fechar={() => setConfirmar(null)} />}
      {senha && <SenhaGerada {...senha} fechar={() => setSenha(null)} />}
    </>
  );
}

function Backup() {
  const [confirmar, setConfirmar] = useState<PedidoConfirmacao | null>(null);
  const baixar = async () => {
    const c = await api<CopiaBanco>('GET', '/api/backup');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(c)], { type: 'application/json' }));
    a.download = `radio-rp-backup-${new Date(c.em).toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  };
  const escolher = async (f: File) => {
    let c: CopiaBanco;
    try {
      c = JSON.parse(await f.text());
      if (c.formato !== 'radio-rp') throw new Error();
    } catch {
      return central.avisar('Este arquivo não é um backup do Rádio RP.', 'erro');
    }
    setConfirmar({
      titulo: 'Restaurar este backup?',
      texto: `Tudo volta a ser como em ${new Date(c.em).toLocaleString('pt-BR')}. O que foi criado depois disso é apagado, e todos precisam entrar de novo. Não dá para desfazer.`,
      botao: 'Restaurar',
      fazer: () => api('POST', '/api/backup', c),
    });
  };
  return (
    <>
      <p>Guarda contas, corporações, patentes, canais, convites e o registro. Baixe um de vez em quando e guarde em lugar seguro: o arquivo tem os dados de todas as contas.</p>
      <div className="linha-acoes">
        <button className="botao forte" onClick={() => void baixar().catch((e: Error) => central.avisar(e.message, 'erro'))}>
          Baixar backup
        </button>
      </div>
      <Campo rotulo="Restaurar de um arquivo">
        {(id) => (
          <input
            id={id}
            type="file"
            accept="application/json,.json"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void escolher(f);
            }}
          />
        )}
      </Campo>
      {confirmar && <Confirmar pedido={confirmar} fechar={() => setConfirmar(null)} />}
    </>
  );
}

function BotDiscord() {
  const bot = useDados<{ situacao: 'desligado' | 'ok' | 'erro'; texto: string }>('/api/fichas/bot');
  const [testando, setTestando] = useState(false);
  return (
    <>
      <p>As fichas criminais, prisões e multas ficam no bot do Discord. Enquanto ele não estiver ligado ao rádio, a tela Fichas não aparece para ninguém.</p>
      <Carregar de={bot}>
        {(b) => (
          <p className="linha-acoes">
            <span className={`selo ${b.situacao === 'ok' ? 'bom' : 'ruim'}`}>{b.situacao === 'ok' ? 'Funcionando' : b.situacao === 'erro' ? 'Com problema' : 'Desligado'}</span> {b.texto}
          </p>
        )}
      </Carregar>
      <button className="botao" disabled={testando} onClick={() => (setTestando(true), void bot.recarregar().finally(() => setTestando(false)))}>
        {testando ? 'Testando…' : 'Testar conexão'}
      </button>
    </>
  );
}

type Aba = 'corps' | 'usuarios' | 'canais' | 'registro' | 'bot' | 'backup';
export function PainelGeral() {
  const [aba, setAba] = useState<Aba>('corps');
  const [corpId, setCorpId] = useState<number | null>(null);
  const corps = useDados<Corporacao[]>('/api/corps').dados ?? [];
  if (corpId && corps.some((c) => c.id === corpId)) return <PainelCorp corpId={corpId} voltar={() => setCorpId(null)} />;
  const abas: [Aba, string][] = [['corps', 'Corporações'], ['usuarios', 'Usuários e administradores'], ['canais', 'Canais'], ['registro', 'Registro geral'], ['bot', 'Bot do Discord'], ['backup', 'Backup']];
  return (
    <div className="pagina">
      <h1>Painel geral</h1>
      <div className="abas" role="tablist">
        {abas.map(([id, n]) => (
          <button key={id} role="tab" aria-selected={aba === id} onClick={() => setAba(id)}>
            {n}
          </button>
        ))}
      </div>
      {aba === 'corps' && <Corporacoes abrir={setCorpId} />}
      {aba === 'usuarios' && <Usuarios corps={corps} />}
      {aba === 'canais' && <Canais caminho="/api/canais" corps={corps} geral />}
      {aba === 'registro' && <RegistroAcoes caminho="/api/registro" />}
      {aba === 'bot' && <BotDiscord />}
      {aba === 'backup' && <Backup />}
    </div>
  );
}
