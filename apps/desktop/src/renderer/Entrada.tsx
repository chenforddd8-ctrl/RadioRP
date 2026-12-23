import { useState } from 'react';
import type { Eu } from '@radio/shared';
import { central, normalizarServidor, useCentral } from './central';
import { Formulario, Marcar, Texto } from './ui';

function Servidor({ dono }: { dono: () => void }) {
  const { config } = useCentral();
  return (
    <details className="avancado">
      <summary>Configurações avançadas</summary>
      <Texto
        rotulo="Endereço do servidor"
        valor={config.servidor}
        mudar={(servidor) => void central.configurar({ servidor })}
        dica="Só mude se o administrador pedir."
        exemplo="https://radiorp.seu-nome.workers.dev"
      />
      <button type="button" className="botao" onClick={() => void central.configurar({ servidor: window.radio.info.servidorPadrao })}>
        Usar o endereço padrão
      </button>{' '}
      <button type="button" className="botao" onClick={dono}>
        Sou o dono do servidor
      </button>
    </details>
  );
}

function DonoDoServidor({ voltar }: { voltar: () => void }) {
  const [codigo, setCodigo] = useState('');
  const [usuario, setUsuario] = useState('');
  const [nomeRp, setNomeRp] = useState('');
  const [ident, setIdent] = useState('ADM-001');
  const [senha, setSenha] = useState('');
  const [repetir, setRepetir] = useState('');
  return (
    <div className="centro">
      <div className="cartao">
        <h1>Administrador Geral</h1>
        <p>Para quem criou o servidor. Cria a sua conta ou, se ela já existe, troca a senha.</p>
        <Formulario
          texto="Salvar e entrar"
          cancelar={voltar}
          enviar={async () => {
            if (senha !== repetir) throw new Error('As duas senhas estão diferentes. Digite de novo.');
            await central.criarGeral({ codigo, usuario, senha, nomeRp, ident });
          }}
        >
          <Texto rotulo="Código do servidor" valor={codigo} mudar={setCodigo} tipo="password" max={256} auto dica="É o segredo CODIGO_ADMIN que você criou na Cloudflare." />
          <div className="dupla">
            <Texto rotulo="Nome de RP" valor={nomeRp} mudar={setNomeRp} max={40} />
            <Texto rotulo="Identificação" valor={ident} mudar={setIdent} max={16} />
          </div>
          <Texto rotulo="Usuário" valor={usuario} mudar={setUsuario} max={24} dica="Letras sem acento, números, ponto e hífen." />
          <Texto rotulo="Senha" valor={senha} mudar={setSenha} tipo="password" dica="Pelo menos 8 caracteres." />
          <Texto rotulo="Repita a senha" valor={repetir} mudar={setRepetir} tipo="password" />
        </Formulario>
      </div>
    </div>
  );
}

export function Login() {
  const { config } = useCentral();
  const [dono, setDono] = useState(false);
  const [cadastro, setCadastro] = useState(false);
  const [usuario, setUsuario] = useState(config.ultimoUsuario);
  const [senha, setSenha] = useState('');
  const [repetir, setRepetir] = useState('');
  const [codigo, setCodigo] = useState('');
  const [nomeRp, setNomeRp] = useState('');
  const [ident, setIdent] = useState('');
  const [manter, setManter] = useState(true);

  const enviar = async () => {
    void central.configurar({ servidor: normalizarServidor(central.ler().config.servidor) });
    if (!cadastro) return central.entrar({ usuario, senha, manter });
    if (senha !== repetir) throw new Error('As duas senhas estão diferentes. Digite de novo.');
    return central.cadastrar({ codigo, usuario, senha, nomeRp, ident, manter });
  };
  if (dono) return <DonoDoServidor voltar={() => setDono(false)} />;
  return (
    <div className="centro">
      <div className="cartao">
        <div className="alternar" role="tablist">
          <button role="tab" aria-selected={!cadastro} onClick={() => setCadastro(false)}>
            Entrar
          </button>
          <button role="tab" aria-selected={cadastro} onClick={() => setCadastro(true)}>
            Tenho um convite
          </button>
        </div>
        <Formulario key={String(cadastro)} enviar={enviar} texto={cadastro ? 'Criar conta e entrar' : 'Entrar no rádio'}>
          {cadastro && (
            <Texto rotulo="Código de convite" valor={codigo} mudar={setCodigo} auto exemplo="ABCD-EFGH-JKMN" dica="Peça ao administrador da sua corporação." />
          )}
          {cadastro && (
            <div className="dupla">
              <Texto rotulo="Nome de RP" valor={nomeRp} mudar={setNomeRp} max={40} />
              <Texto rotulo="Identificação" valor={ident} mudar={setIdent} max={16} exemplo="PM-023" />
            </div>
          )}
          <Texto rotulo="Usuário" valor={usuario} mudar={setUsuario} max={24} completar="username" />
          <Texto rotulo="Senha" valor={senha} mudar={setSenha} tipo="password" completar={cadastro ? 'new-password' : 'current-password'} dica={cadastro ? 'Pelo menos 8 caracteres.' : undefined} />
          {cadastro && <Texto rotulo="Repita a senha" valor={repetir} mudar={setRepetir} tipo="password" completar="new-password" />}
          <Marcar rotulo="Manter conectado neste computador" valor={manter} mudar={setManter} />
          <Servidor dono={() => setDono(true)} />
        </Formulario>
        {!cadastro && <p className="nota">Esqueceu a senha? O administrador da sua corporação pode gerar uma temporária.</p>}
      </div>
    </div>
  );
}

export function TrocarSenha({ aoTerminar }: { aoTerminar?: () => void }) {
  const [atual, setAtual] = useState('');
  const [nova, setNova] = useState('');
  const [repetir, setRepetir] = useState('');
  const form = (
    <Formulario
      texto="Salvar nova senha"
      cancelar={aoTerminar}
      enviar={async () => {
        if (nova !== repetir) throw new Error('As duas senhas novas estão diferentes. Digite de novo.');
        await central.definirEu(await central.api<Eu>('POST', '/api/senha', { atual, nova }));
        central.avisar('Senha alterada.', 'ok');
        aoTerminar?.();
      }}
    >
      <Texto rotulo={aoTerminar ? 'Senha atual' : 'Senha temporária'} valor={atual} mudar={setAtual} tipo="password" auto />
      <Texto rotulo="Nova senha" valor={nova} mudar={setNova} tipo="password" dica="Pelo menos 8 caracteres." />
      <Texto rotulo="Repita a nova senha" valor={repetir} mudar={setRepetir} tipo="password" />
    </Formulario>
  );
  if (aoTerminar) return form;
  return (
    <div className="centro">
      <div className="cartao">
        <h1>Crie sua senha</h1>
        <p>Você entrou com uma senha temporária. Escolha uma senha só sua para continuar.</p>
        {form}
        <p className="nota">
          <button className="link" onClick={() => void central.sair()}>
            Voltar para o login
          </button>
        </p>
      </div>
    </div>
  );
}

export function SemCorporacao() {
  const { eu } = useCentral();
  const [codigo, setCodigo] = useState('');
  const [ident, setIdent] = useState(eu?.ident ?? '');
  return (
    <div className="centro">
      <div className="cartao">
        <h1>Você está sem corporação</h1>
        <p>Sua conta continua ativa, mas não faz parte de nenhuma corporação. Para voltar ao rádio, use um código de convite.</p>
        <Formulario
          texto="Entrar na corporação"
          enviar={async () => central.definirEu(await central.api<Eu>('POST', '/api/convite/usar', { codigo, ident }))}
        >
          <Texto rotulo="Código de convite" valor={codigo} mudar={setCodigo} auto exemplo="ABCD-EFGH-JKMN" />
          <Texto rotulo="Identificação" valor={ident} mudar={setIdent} max={16} />
        </Formulario>
        <p className="nota">
          <button className="link" onClick={() => void central.sair()}>
            Sair desta conta
          </button>
        </p>
      </div>
    </div>
  );
}
