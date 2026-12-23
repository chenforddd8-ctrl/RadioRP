import type { Banco } from './db';
import { gerarHash } from './contas';
import type { Dados } from './dados';

/** Dados de exemplo. Existe só para testar no próprio PC e se recusa a rodar em produção. */
export const SENHA_EXEMPLO = 'teste1234';

export async function semear(db: Banco, dados: Dados) {
  if (process.env.NODE_ENV === 'production') throw new Error('Os dados de exemplo não podem ser criados em produção.');
  if (dados.usuarios().length) {
    console.log('O banco já tem dados; nada foi criado.');
    return;
  }
  const h = await gerarHash(SENHA_EXEMPLO);
  const agora = Date.now();
  db.transacao(() => {
    const usuario = (login: string, nome: string, ident: string, papel: string, corp: number | null, pat: number | null) =>
      db.exec(
        'INSERT INTO usuarios (usuario, senha_hash, nome_rp, ident, papel, corp_id, patente_id, criado_em) VALUES (?,?,?,?,?,?,?,?)',
        login, h, nome, ident, papel, corp, pat, agora,
      ).id;
    usuario('geral', 'Central', 'ADM-001', 'geral', null, null);

    const corps = [
      { nome: 'Polícia Militar', sigla: 'PM', cor: '#4C8DFF', pats: ['Capitão', 'Sargento', 'Soldado'], login: 'pm', nomes: ['Rocha', 'Almeida', 'Duarte'] },
      { nome: 'Polícia Civil', sigla: 'PC', cor: '#E0A43A', pats: ['Delegado', 'Inspetor', 'Investigador'], login: 'pc', nomes: ['Nogueira', 'Teles', 'Prado'] },
      { nome: 'PRF', sigla: 'PRF', cor: '#3FBF8F', pats: ['Inspetor-Chefe', 'Inspetor', 'Agente'], login: 'prf', nomes: ['Batista', 'Moraes', 'Leal'] },
    ];
    const ids: number[] = [];
    for (const c of corps) {
      const corp = db.exec('INSERT INTO corporacoes (nome, sigla, cor, criada_em) VALUES (?,?,?,?)', c.nome, c.sigla, c.cor, agora).id;
      ids.push(corp);
      const pats = c.pats.map((p, i) => db.exec('INSERT INTO patentes (corp_id, nome, posicao) VALUES (?,?,?)', corp, p, i + 1).id);
      usuario(`admin.${c.login}`, c.nomes[0], `${c.sigla}-001`, 'admin_corp', corp, pats[0]);
      usuario(`${c.login}1`, c.nomes[1], `${c.sigla}-023`, 'membro', corp, pats[1]);
      usuario(`${c.login}2`, c.nomes[2], `${c.sigla}-042`, 'membro', corp, pats[2]);
      for (const nome of ['Geral', 'Operações', 'Ocorrências']) canal(nome, [corp], false);
    }
    canal('Integração', ids, true);

    function canal(nome: string, corpIds: number[], integrado: boolean) {
      const id = db.exec('INSERT INTO canais (nome, integrado, criado_em) VALUES (?,?,?)', nome, integrado ? 1 : 0, agora).id;
      for (const c of corpIds) db.exec('INSERT INTO canal_corporacoes (canal_id, corp_id) VALUES (?,?)', id, c);
      dados.gravarRegras(id, corpIds.map((corpId) => ({ corpId, patenteId: null, usuarioId: null, ouvir: true, falar: true })));
    }
  });
  dados.registrar(null, null, 'Criou dados de exemplo');
  console.log(`Dados de exemplo criados. Senha de todos: ${SENHA_EXEMPLO}`);
}