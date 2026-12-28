import { z } from 'zod';
import {
  NOMES_PAPEL,
  esqBackup,
  esqBusca,
  esqGeral,
  esqCadastro,
  esqCanalCriar,
  esqCanalEditar,
  esqConvite,
  esqCorp,
  esqCorpEditar,
  esqLogin,
  esqMulta,
  esqOrdem,
  esqPatente,
  esqPrisao,
  esqTrocarSenha,
  esqUsarConvite,
  esqUsuarioCriar,
  esqUsuarioEditar,
  zCidadaoId,
  type CanalAdmin,
  type FiltroRegistro,
  NOMES_FILTRO_REGISTRO,
  type Registro,
  type Regra,
  type Usuario,
} from '@radio/shared';
import { Banco, type Motor } from './db';
import { Bot, type ConfigBot } from './bot';
import { Contas, Limitador, codigoAleatorio, codigoConvite } from './contas';
import { Dados, Erro, exigirCorp, exigirGeral, invalido, naoAchei, podeFichas, proibido } from './dados';
import { Rotas, type Pedido } from './http';
import { Radio } from './radio';
import { gerarHash } from './senha';

export interface Opcoes {
  motor: Motor;
  /** Segredo que permite criar o primeiro Administrador Geral. Vazio: função desligada. */
  codigoAdmin: string;
  /** Endereço e chave da API do bot do Discord. Sem eles, as fichas ficam desligadas e escondidas. */
  bot?: ConfigBot;
}

const zParam = z.object({ id: z.coerce.number().int().positive() });
const zPagina = z.object({
  antes: z.coerce.number().int().positive().optional(),
  busca: z.string().trim().max(60).optional(),
  tipo: z.enum(Object.keys(NOMES_FILTRO_REGISTRO) as [FiltroRegistro, ...FiltroRegistro[]]).optional(),
});
const ACOES_DO_FILTRO: Record<Exclude<FiltroRegistro, 'tudo' | 'painel'>, string[]> = {
  prisoes: ['Registrou prisão'],
  multas: ['Aplicou multa'],
  fichas: ['Abriu ficha'],
  emergencias: ['Acionou emergência', 'Encerrou emergência'],
};
const semAcento = (t: string) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
/** O mesmo que semAcento, dentro do SQLite: o lower() dele só conhece letras sem acento. */
const COM_ACENTO = [...'áàâãéêíóôõúüçÁÀÂÃÉÊÍÓÔÕÚÜÇ'];
const TEXTO_REG = COM_ACENTO.reduce((sql, c) => `replace(${sql}, '${c}', '${semAcento(c)}')`, "autor || ' ' || acao || ' ' || alvo || ' ' || detalhes");
const nomeDe = (u: Usuario) => `${u.ident} ${u.nomeRp}`;

export function criarApp(op: Opcoes) {
  const app = new Rotas();
  const db = new Banco(op.motor);
  const bot = new Bot(op.bot ?? { url: '', chave: '' });
  const dados = new Dados(db, bot.ligado);
  const contas = new Contas(dados, op.codigoAdmin);
  const radio = new Radio(dados, contas);

  const sessao = (req: Pedido) => contas.autenticar(req.token);
  /** Usuário autenticado e com a senha em dia. */
  const quem = (req: Pedido) => {
    const { usuario } = sessao(req);
    if (usuario.trocarSenha) throw new Erro(403, 'TROCAR_SENHA', 'Troque a senha temporária para continuar.');
    return usuario;
  };
  const idDe = (req: Pedido) => zParam.parse(req.params).id;
  const comOnline = (u: Usuario): Usuario => ({ ...u, online: radio.online(u.id) });

  // ------------------------------------------------------------ Conta
  app.get('/api/saude', async () => ({ ok: true, servico: 'radio-rp', temAdministrador: dados.totalGeraisAtivos() > 0 }));

  app.post('/api/administrador-geral', async (req) => {
    const r = await contas.criarGeral(esqGeral.parse(req.body), req.ip);
    radio.reconciliar();
    return { token: r.token, eu: dados.eu(r.usuario) };
  });

  app.post('/api/entrar', async (req) => {
    const d = esqLogin.parse(req.body);
    const r = await contas.entrar(d.usuario, d.senha, d.manter, req.ip);
    return { token: r.token, eu: dados.eu(r.usuario) };
  });
  app.post('/api/cadastro', async (req) => {
    const r = await contas.cadastrar(esqCadastro.parse(req.body), req.ip);
    radio.reconciliar();
    return { token: r.token, eu: dados.eu(r.usuario) };
  });
  app.post('/api/sair', async (req) => {
    const s = sessao(req);
    db.exec('DELETE FROM sessoes WHERE id = ?', s.sessaoId);
    radio.reconciliar();
    return {};
  });
  app.get('/api/eu', async (req) => dados.eu(sessao(req).usuario));
  app.post('/api/senha', async (req) => {
    const s = sessao(req);
    const d = esqTrocarSenha.parse(req.body);
    await contas.trocarSenha(s.usuario, s.sessaoId, d.atual, d.nova, req.ip);
    radio.reconciliar();
    return dados.eu(dados.usuario(s.usuario.id)!);
  });
  app.post('/api/convite/usar', async (req) => {
    const u = quem(req);
    const d = esqUsarConvite.parse(req.body);
    contas.usarConvite(u, d.codigo, d.ident, req.ip);
    radio.reconciliar();
    return dados.eu(dados.usuario(u.id)!);
  });

  // ------------------------------------------------------------ Corporações
  app.get('/api/corps', async (req) => {
    const u = quem(req);
    if (u.papel === 'geral') return dados.corps();
    return dados.corps().filter((c) => c.id === u.corpId);
  });
  app.post('/api/corps', async (req) => {
    const u = quem(req);
    exigirGeral(u);
    const d = esqCorp.parse(req.body);
    const id = db.inserir(
      'INSERT INTO corporacoes (nome, sigla, cor, logo, criada_em) VALUES (?,?,?,?,?)',
      d.nome, d.sigla, d.cor, d.logo ?? null, Date.now(),
    );
    dados.registrar(u, id, 'Criou corporação', d.nome);
    radio.reconciliar();
    return dados.corp(id);
  });
  app.patch('/api/corps/:id', async (req) => {
    const u = quem(req);
    exigirGeral(u);
    const c = dados.corp(idDe(req));
    if (!c) throw naoAchei('Esta corporação');
    const d = { ...c, ...esqCorpEditar.parse(req.body) };
    db.exec(
      'UPDATE corporacoes SET nome = ?, sigla = ?, cor = ?, logo = ?, ativa = ? WHERE id = ?',
      d.nome, d.sigla, d.cor, d.logo ?? null, d.ativa ? 1 : 0, c.id,
    );
    const acao = d.ativa === c.ativa ? 'Editou corporação' : d.ativa ? 'Reativou corporação' : 'Desativou corporação';
    dados.registrar(u, c.id, acao, d.nome);
    radio.reconciliar();
    return dados.corp(c.id);
  });
  app.delete('/api/corps/:id', async (req) => {
    const u = quem(req);
    exigirGeral(u);
    const c = dados.corp(idDe(req));
    if (!c) throw naoAchei('Esta corporação');
    db.transacao(() => {
      db.exec(`DELETE FROM canais WHERE integrado = 0 AND id IN (SELECT canal_id FROM canal_corporacoes WHERE corp_id = ?)`, c.id);
      db.exec(`UPDATE usuarios SET papel = 'membro' WHERE corp_id = ? AND papel = 'admin_corp'`, c.id);
      db.exec('DELETE FROM corporacoes WHERE id = ?', c.id);
      dados.registrar(u, null, 'Excluiu corporação', c.nome);
    });
    radio.reconciliar();
    return {};
  });

  // ------------------------------------------------------------ Usuários
  app.get('/api/usuarios', async (req) => {
    exigirGeral(quem(req));
    return dados.usuarios().map(comOnline);
  });
  app.get('/api/corps/:id/membros', async (req) => {
    const id = idDe(req);
    exigirCorp(quem(req), id);
    return dados.usuarios(id).map(comOnline);
  });
  app.post('/api/usuarios', async (req) => {
    const u = quem(req);
    exigirGeral(u);
    const d = esqUsuarioCriar.parse(req.body);
    if (d.corpId && !dados.corp(d.corpId)) throw naoAchei('Esta corporação');
    if (d.papel !== 'geral' && !d.corpId) throw invalido('Escolha a corporação desta pessoa.');
    contas.exigirLivres(d.usuario, d.ident, d.corpId);
    const senha = codigoAleatorio(10);
    const h = gerarHash(senha);
    const id = db.inserir(
      `INSERT INTO usuarios (usuario, senha_hash, nome_rp, ident, papel, corp_id, trocar_senha, criado_em) VALUES (?,?,?,?,?,?,1,?)`,
      d.usuario, h, d.nomeRp, d.ident, d.papel, d.corpId, Date.now(),
    );
    dados.registrar(u, d.corpId, 'Criou usuário', `${d.ident} ${d.nomeRp}`, NOMES_PAPEL[d.papel]);
    radio.reconciliar();
    return { usuario: dados.usuario(id), senhaTemporaria: senha };
  });

  /** Busca a pessoa e confere se quem pede pode mexer nela. */
  const alvoDe = (ator: Usuario, id: number, proprio = false): Usuario => {
    const alvo = dados.usuario(id);
    if (ator.papel === 'geral') {
      if (!alvo) throw naoAchei('Este usuário');
      return alvo;
    }
    if (ator.papel !== 'admin_corp') throw proibido();
    // Mesma resposta para "não existe" e "é de outra corporação", para não revelar nada.
    if (!alvo || !ator.corpId || alvo.corpId !== ator.corpId) throw proibido('Esta pessoa não faz parte da sua corporação.');
    if (alvo.papel !== 'membro' && !(proprio && alvo.id === ator.id))
      throw proibido('Somente o Administrador Geral pode alterar outro administrador.');
    return alvo;
  };
  const protegerUltimoGeral = (alvo: Usuario) => {
    if (alvo.papel === 'geral' && !alvo.suspenso && dados.totalGeraisAtivos() <= 1)
      throw invalido('Este é o último Administrador Geral ativo. Nomeie outro antes de continuar.');
  };

  app.patch('/api/usuarios/:id', async (req) => {
    const ator = quem(req);
    const d = esqUsuarioEditar.parse(req.body);
    const alvo = alvoDe(ator, idDe(req), true);
    if (ator.papel !== 'geral' && (d.papel !== undefined || d.corpId !== undefined))
      throw proibido('Somente o Administrador Geral pode mudar o papel ou a corporação de alguém.');
    if (alvo.id === ator.id && d.suspenso) throw invalido('Você não pode suspender a própria conta.');

    const corpId = d.corpId === undefined ? alvo.corpId : d.corpId;
    if (corpId && !dados.corp(corpId)) throw naoAchei('Esta corporação');
    const mudouCorp = corpId !== alvo.corpId;
    // Ao trocar de corporação, o cargo de administrador não vai junto.
    const papel = d.papel ?? (mudouCorp && alvo.papel === 'admin_corp' ? 'membro' : alvo.papel);
    if (papel === 'admin_corp' && !corpId) throw invalido('Escolha a corporação que esta pessoa vai administrar.');
    const suspenso = d.suspenso ?? alvo.suspenso;
    if (papel !== 'geral' || suspenso) protegerUltimoGeral(alvo);
    const patenteId = d.patenteId !== undefined ? d.patenteId : mudouCorp ? null : alvo.patenteId;
    if (patenteId && dados.patente(patenteId)?.corpId !== corpId) throw invalido('Esta patente não é da corporação da pessoa.');
    const nomeRp = d.nomeRp ?? alvo.nomeRp;
    const ident = d.ident ?? alvo.ident;
    contas.exigirLivres(null, ident, corpId, alvo.id);

    db.transacao(() => {
      db.exec(
        'UPDATE usuarios SET nome_rp = ?, ident = ?, papel = ?, corp_id = ?, patente_id = ?, suspenso = ? WHERE id = ?',
        nomeRp, ident, papel, corpId, patenteId, suspenso ? 1 : 0, alvo.id,
      );
      if (mudouCorp) db.exec('DELETE FROM canal_permissoes WHERE usuario_id = ?', alvo.id);
      const reg = (acao: string, detalhes = '') => dados.registrar(ator, corpId ?? alvo.corpId, acao, `${ident} ${nomeRp}`, detalhes);
      if (papel !== alvo.papel) reg('Mudou o papel', `${NOMES_PAPEL[alvo.papel]} → ${NOMES_PAPEL[papel]}`);
      if (mudouCorp) reg('Mudou de corporação', `${alvo.corpId ? dados.corp(alvo.corpId)?.nome : 'Nenhuma'} → ${corpId ? dados.corp(corpId)?.nome : 'Nenhuma'}`);
      if (suspenso !== alvo.suspenso) reg(suspenso ? 'Suspendeu membro' : 'Reativou membro');
      if (nomeRp !== alvo.nomeRp || ident !== alvo.ident) reg('Editou dados', `Antes: ${nomeDe(alvo)}`);
      if (patenteId !== alvo.patenteId) reg('Mudou a patente', patenteId ? dados.patente(patenteId)!.nome : 'Sem patente');
    });
    radio.reconciliar();
    if (suspenso) contas.encerrarSessoes(alvo.id);
    return comOnline(dados.usuario(alvo.id)!);
  });

  app.post('/api/usuarios/:id/senha-temporaria', async (req) => {
    const ator = quem(req);
    const alvo = alvoDe(ator, idDe(req));
    if (alvo.id === ator.id) throw invalido('Para a sua própria conta, use "Trocar senha" nas configurações.');
    const senha = codigoAleatorio(10);
    const h = gerarHash(senha);
    db.exec('UPDATE usuarios SET senha_hash = ?, trocar_senha = 1 WHERE id = ?', h, alvo.id);
    dados.registrar(ator, alvo.corpId, 'Gerou senha temporária', nomeDe(alvo));
    radio.reconciliar();
    contas.encerrarSessoes(alvo.id);
    return { senhaTemporaria: senha };
  });

  app.post('/api/usuarios/:id/remover', async (req) => {
    const ator = quem(req);
    const alvo = alvoDe(ator, idDe(req));
    if (!alvo.corpId) throw invalido('Esta pessoa já não está em nenhuma corporação.');
    db.transacao(() => {
      const papel = alvo.papel === 'admin_corp' ? 'membro' : alvo.papel;
      db.exec('UPDATE usuarios SET corp_id = NULL, patente_id = NULL, papel = ? WHERE id = ?', papel, alvo.id);
      db.exec('DELETE FROM canal_permissoes WHERE usuario_id = ?', alvo.id);
      dados.registrar(ator, alvo.corpId, 'Removeu da corporação', nomeDe(alvo));
    });
    radio.reconciliar();
    return {};
  });

  app.delete('/api/usuarios/:id', async (req) => {
    const ator = quem(req);
    exigirGeral(ator);
    const alvo = alvoDe(ator, idDe(req));
    if (alvo.id === ator.id) throw invalido('Você não pode excluir a própria conta.');
    protegerUltimoGeral(alvo);
    db.exec('DELETE FROM usuarios WHERE id = ?', alvo.id);
    dados.registrar(ator, alvo.corpId, 'Excluiu usuário', nomeDe(alvo));
    radio.derrubar(alvo.id, 'EXCLUIDA', 'Sua conta foi excluída pelo Administrador Geral.');
    radio.reconciliar();
    return {};
  });

  // ------------------------------------------------------------ Convites
  app.get('/api/corps/:id/convites', async (req) => {
    const id = idDe(req);
    exigirCorp(quem(req), id);
    return dados.convites(id);
  });
  app.post('/api/corps/:id/convites', async (req) => {
    const u = quem(req);
    const id = idDe(req);
    exigirCorp(u, id);
    if (!dados.corp(id)) throw naoAchei('Esta corporação');
    const d = esqConvite.parse(req.body);
    if (d.patenteId && dados.patente(d.patenteId)?.corpId !== id) throw invalido('Esta patente não é desta corporação.');
    const codigo = codigoConvite();
    const agora = Date.now();
    const convite = db.inserir(
      'INSERT INTO convites (codigo, corp_id, patente_id, limite_usos, expira_em, criado_por, criado_em) VALUES (?,?,?,?,?,?,?)',
      codigo, id, d.patenteId ?? null, d.limiteUsos, agora + d.validadeHoras * 3_600_000, u.id, agora,
    );
    dados.registrar(u, id, 'Gerou convite', codigo, `${d.limiteUsos} uso(s), ${d.validadeHoras} h`);
    return dados.convites(id).find((c) => c.id === convite);
  });
  app.post('/api/convites/:id/revogar', async (req) => {
    const u = quem(req);
    const c = db.um<{ id: number; corp_id: number; codigo: string }>('SELECT id, corp_id, codigo FROM convites WHERE id = ?', idDe(req));
    if (!c) throw u.papel === 'geral' ? naoAchei('Este convite') : proibido();
    exigirCorp(u, c.corp_id);
    db.exec('UPDATE convites SET revogado = 1 WHERE id = ?', c.id);
    dados.registrar(u, c.corp_id, 'Cancelou convite', c.codigo);
    return {};
  });

  // ------------------------------------------------------------ Patentes
  app.get('/api/corps/:id/patentes', async (req) => {
    const id = idDe(req);
    exigirCorp(quem(req), id);
    return dados.patentes(id);
  });
  app.post('/api/corps/:id/patentes', async (req) => {
    const u = quem(req);
    const id = idDe(req);
    exigirCorp(u, id);
    if (!dados.corp(id)) throw naoAchei('Esta corporação');
    const d = esqPatente.parse(req.body);
    const pos = db.um<{ p: number }>('SELECT COALESCE(MAX(posicao), 0) + 1 p FROM patentes WHERE corp_id = ?', id)!.p;
    const nova = db.inserir('INSERT INTO patentes (corp_id, nome, posicao) VALUES (?,?,?)', id, d.nome, pos);
    dados.registrar(u, id, 'Criou patente', d.nome);
    return dados.patente(nova);
  });
  app.put('/api/corps/:id/patentes/ordem', async (req) => {
    const u = quem(req);
    const id = idDe(req);
    exigirCorp(u, id);
    const { ids } = esqOrdem.parse(req.body);
    const atuais = new Set(dados.patentes(id).map((p) => p.id));
    if (ids.length !== atuais.size || new Set(ids).size !== ids.length || !ids.every((x) => atuais.has(x)))
      throw invalido('A lista de patentes mudou. Atualize a tela e tente de novo.');
    db.transacao(() => ids.forEach((p, i) => db.exec('UPDATE patentes SET posicao = ? WHERE id = ?', i + 1, p)));
    dados.registrar(u, id, 'Reordenou patentes');
    return dados.patentes(id);
  });
  const patenteDe = (u: Usuario, id: number) => {
    const p = dados.patente(id);
    if (!p) throw u.papel === 'geral' ? naoAchei('Esta patente') : proibido();
    exigirCorp(u, p.corpId);
    return p;
  };
  app.patch('/api/patentes/:id', async (req) => {
    const u = quem(req);
    const p = patenteDe(u, idDe(req));
    const d = esqPatente.parse(req.body);
    db.exec('UPDATE patentes SET nome = ? WHERE id = ?', d.nome, p.id);
    dados.registrar(u, p.corpId, 'Renomeou patente', d.nome, `Antes: ${p.nome}`);
    radio.reconciliar();
    return dados.patente(p.id);
  });
  app.delete('/api/patentes/:id', async (req) => {
    const u = quem(req);
    const p = patenteDe(u, idDe(req));
    db.exec('DELETE FROM patentes WHERE id = ?', p.id);
    dados.registrar(u, p.corpId, 'Excluiu patente', p.nome);
    radio.reconciliar();
    return {};
  });

  // ------------------------------------------------------------ Canais
  const canalEditavel = (u: Usuario, id: number): CanalAdmin => {
    const c = dados.canal(id);
    if (u.papel === 'geral') {
      if (!c) throw naoAchei('Este canal');
      return c;
    }
    if (!c || !c.corpIds.includes(u.corpId ?? 0)) throw proibido('Este canal não é da sua corporação.');
    if (c.integrado) throw proibido('Canais integrados são administrados pelo Administrador Geral.');
    exigirCorp(u, c.corpIds[0]);
    return c;
  };
  const conferirCorps = (corpIds: number[], integrado: boolean) => {
    const ids = [...new Set(corpIds)];
    if (integrado && ids.length < 2) throw invalido('Um canal integrado precisa de pelo menos duas corporações.');
    if (!integrado && ids.length !== 1) throw invalido('Um canal comum pertence a uma única corporação. Para mais de uma, crie um canal integrado.');
    if (!ids.every((id) => dados.corp(id))) throw naoAchei('Uma das corporações');
    return ids;
  };
  const conferirRegras = (regras: Regra[], corpIds: number[]) => {
    const vistas = new Set<string>();
    for (const r of regras) {
      if (!corpIds.includes(r.corpId)) throw invalido('Há uma regra para uma corporação que não está neste canal.');
      if (r.patenteId && dados.patente(r.patenteId)?.corpId !== r.corpId) throw invalido('Há uma regra com patente de outra corporação.');
      if (r.usuarioId && dados.usuario(r.usuarioId)?.corpId !== r.corpId) throw invalido('Há uma regra para uma pessoa de outra corporação.');
      const chave = `${r.corpId}|${r.patenteId}|${r.usuarioId}`;
      if (vistas.has(chave)) throw invalido('Há duas regras para a mesma pessoa ou patente. Deixe só uma.');
      vistas.add(chave);
    }
  };
  const padrao = (corpId: number): Regra => ({ corpId, patenteId: null, usuarioId: null, ouvir: true, falar: true });
  const gravarCorps = (canalId: number, ids: number[]) => {
    db.exec('DELETE FROM canal_corporacoes WHERE canal_id = ?', canalId);
    ids.forEach((c) => db.exec('INSERT INTO canal_corporacoes (canal_id, corp_id) VALUES (?,?)', canalId, c));
  };

  app.get('/api/canais', async (req) => {
    exigirGeral(quem(req));
    return dados.canais();
  });
  app.get('/api/corps/:id/canais', async (req) => {
    const u = quem(req);
    const id = idDe(req);
    exigirCorp(u, id);
    return dados
      .canais()
      .filter((c) => c.corpIds.includes(id))
      // Em canal integrado, o administrador não enxerga a configuração das outras corporações.
      .map((c) => (u.papel === 'geral' ? c : { ...c, corpIds: [id], regras: c.regras.filter((r) => r.corpId === id) }));
  });
  app.post('/api/canais', async (req) => {
    const u = quem(req);
    const d = esqCanalCriar.parse(req.body);
    if (d.integrado) exigirGeral(u);
    d.corpIds.forEach((id) => exigirCorp(u, id));
    const ids = conferirCorps(d.corpIds, d.integrado);
    const id = db.transacao(() => {
      const canalId = db.inserir('INSERT INTO canais (nome, integrado, criado_em) VALUES (?,?,?)', d.nome, d.integrado ? 1 : 0, Date.now());
      gravarCorps(canalId, ids);
      dados.gravarRegras(canalId, ids.map(padrao));
      dados.registrar(u, d.integrado ? null : ids[0], d.integrado ? 'Criou canal integrado' : 'Criou canal', d.nome);
      return canalId;
    });
    radio.reconciliar();
    return dados.canal(id);
  });
  app.patch('/api/canais/:id', async (req) => {
    const u = quem(req);
    const c = canalEditavel(u, idDe(req));
    const d = esqCanalEditar.parse(req.body);
    if (d.corpIds && !c.integrado && (d.corpIds.length !== 1 || d.corpIds[0] !== c.corpIds[0]))
      throw invalido('Um canal comum não pode mudar de corporação. Crie um canal integrado.');
    const ids = d.corpIds && c.integrado ? conferirCorps(d.corpIds, true) : c.corpIds;
    const regras = d.regras ?? c.regras.filter((r) => ids.includes(r.corpId));
    if (!d.regras) for (const id of ids) if (!c.corpIds.includes(id)) regras.push(padrao(id));
    conferirRegras(regras, ids);
    db.transacao(() => {
      if (d.nome) db.exec('UPDATE canais SET nome = ? WHERE id = ?', d.nome, c.id);
      gravarCorps(c.id, ids);
      dados.gravarRegras(c.id, regras);
      dados.registrar(u, c.integrado ? null : ids[0], d.regras ? 'Mudou permissões do canal' : 'Editou canal', d.nome ?? c.nome);
    });
    radio.reconciliar();
    return dados.canal(c.id);
  });
  app.delete('/api/canais/:id', async (req) => {
    const u = quem(req);
    const c = canalEditavel(u, idDe(req));
    db.exec('DELETE FROM canais WHERE id = ?', c.id);
    dados.registrar(u, c.integrado ? null : c.corpIds[0], 'Excluiu canal', c.nome);
    radio.reconciliar();
    return {};
  });

  // ------------------------------------------------------------ Fichas, prisões e multas (bot do Discord)
  const consultas = new Limitador(db, 'fichas', 60, 60_000);
  const lancamentos = new Limitador(db, 'lancamentos', 15, 60_000);
  /** Prisões e multas já anotadas no registro: reenviar o mesmo pedido não anota duas vezes. */
  const anotados = new Set<string>();
  const policial = (req: Pedido, limite: Limitador) => {
    const u = quem(req);
    if (!podeFichas(u)) throw proibido('Entre em uma corporação para usar as fichas.');
    limite.verificar(String(u.id));
    limite.falhou(String(u.id)); // aqui conta todo uso, e não só os erros
    return u;
  };
  app.get('/api/fichas/bot', async (req) => {
    exigirGeral(quem(req));
    if (!bot.ligado) return { situacao: 'desligado', texto: bot.problema };
    try {
      await bot.testar();
      return { situacao: 'ok', texto: 'O bot respondeu. Fichas, prisões e multas estão funcionando.' };
    } catch (e) {
      if (!(e instanceof Erro)) throw e;
      return { situacao: 'erro', texto: e.message };
    }
  });
  app.get('/api/fichas', async (req) => {
    policial(req, consultas);
    return bot.buscar(esqBusca.parse(req.query).busca);
  });
  /** Reabrir a mesma ficha em seguida, ou ela recarregar depois de uma prisão, não anota de novo. */
  const abertas = new Map<string, number>();
  app.get('/api/fichas/:id', async (req) => {
    const u = policial(req, consultas);
    const f = await bot.ficha(zCidadaoId.parse(req.params.id));
    const agora = Date.now();
    for (const [k, em] of abertas) if (agora - em > 10 * 60_000) abertas.delete(k);
    const chave = `${u.id}:${f.cidadao.id}`;
    if (!abertas.has(chave)) {
      abertas.set(chave, agora);
      dados.registrar(u, u.corpId, 'Abriu ficha', f.cidadao.nome, f.cidadao.documento ?? '');
    }
    return f;
  });
  const lancar = async (u: Usuario, tipo: 'prisoes' | 'multas', d: { pedido: string; cidadaoId: string; motivo: string }, acao: string, medida: string) => {
    const r = await bot.registrar(tipo, d, dados.eu(u));
    if (!anotados.has(d.pedido)) {
      anotados.add(d.pedido);
      dados.registrar(u, u.corpId, acao, r.cidadao || `Cidadão ${d.cidadaoId}`, `${medida}. ${d.motivo}`);
    }
    return { id: r.id };
  };
  app.post('/api/fichas/prisoes', async (req) => {
    const u = policial(req, lancamentos);
    const d = esqPrisao.parse(req.body);
    return lancar(u, 'prisoes', d, 'Registrou prisão', `${d.meses} ${d.meses === 1 ? 'mês' : 'meses'}`);
  });
  app.post('/api/fichas/multas', async (req) => {
    const u = policial(req, lancamentos);
    const d = esqMulta.parse(req.body);
    return lancar(u, 'multas', d, 'Aplicou multa', `$ ${d.valor}`);
  });

  // ------------------------------------------------------------ Registro de ações
  const listarRegistro = (query: unknown, corpId: number | null) => {
    const { antes, busca, tipo = 'tudo' } = zPagina.parse(query);
    const onde = ['id < ?'];
    const valores: (string | number)[] = [antes ?? Number.MAX_SAFE_INTEGER];
    if (corpId !== null) (onde.push('corp_id = ?'), valores.push(corpId));
    if (tipo !== 'tudo') {
      const acoes = tipo === 'painel' ? Object.values(ACOES_DO_FILTRO).flat() : ACOES_DO_FILTRO[tipo];
      onde.push(`acao ${tipo === 'painel' ? 'NOT ' : ''}IN (${acoes.map(() => '?').join(',')})`);
      valores.push(...acoes);
    }
    if (busca) (onde.push(`instr(lower(${TEXTO_REG}), ?) > 0`), valores.push(semAcento(busca)));
    return db.todos<Registro>(`SELECT id, em, autor, acao, alvo, detalhes FROM registro WHERE ${onde.join(' AND ')} ORDER BY id DESC LIMIT 100`, ...valores);
  };
  app.get('/api/registro', async (req) => {
    exigirGeral(quem(req));
    return listarRegistro(req.query, null);
  });
  app.get('/api/corps/:id/registro', async (req) => {
    const id = idDe(req);
    exigirCorp(quem(req), id);
    return listarRegistro(req.query, id);
  });

  // ------------------------------------------------------------ Backup
  app.get('/api/backup', async (req) => {
    const u = quem(req);
    exigirGeral(u);
    dados.registrar(u, null, 'Baixou um backup');
    return dados.exportar();
  });
  app.post(
    '/api/backup',
    async (req) => {
      const u = quem(req);
      exigirGeral(u);
      dados.importar(esqBackup.parse(req.body));
      dados.registrar(u, null, 'Restaurou um backup');
      radio.reconciliar();
      return {};
    },
    20 * 1024 * 1024,
  );

  return { app, db, dados, contas, radio };
}
