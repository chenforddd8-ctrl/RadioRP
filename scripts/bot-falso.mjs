// Um bot de mentira, com a mesma API combinada em docs/API-DO-BOT.md. Serve para testar neste PC e como exemplo
// para quem for programar a API de verdade. Tudo fica na memória e some ao fechar.
// Para rodar sozinho: node scripts/bot-falso.mjs
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

export const CHAVE_DE_TESTE = 'chave-de-teste-local';

export async function subirBotFalso(porta = 0) {
  const cidadaos = [
    { id: '900000000000000001', nome: 'João Pereira', documento: 'RG 1001', procurado: false },
    { id: '900000000000000002', nome: 'Maria Souza', documento: 'RG 1002', procurado: true },
    { id: '900000000000000003', nome: 'Carlos Pereira', documento: null, procurado: false },
  ];
  const prisoes = [{ id: 'P1', cidadaoId: '900000000000000002', em: '2026-12-01T20:30:00.000Z', motivo: 'Roubo a loja', meses: 30, oficial: 'PM-023 Almeida' }];
  const multas = [{ id: 'M1', cidadaoId: '900000000000000001', em: '2026-12-05T18:00:00.000Z', motivo: 'Avanço de sinal', valor: 500, oficial: 'PRF-023 Moraes', paga: false }];
  /** Resposta dada a cada "pedido": se ele chegar de novo, a resposta é a mesma e nada se repete. */
  const feitos = new Map();
  /** Tudo o que chegou, para os testes conferirem. */
  const recebidos = [];
  /** Os testes usam para simular defeitos: devolva { status, corpo } ou nada. */
  const controle = { defeito: null };

  const semAcento = (t) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const responder = (metodo, url, corpo) => {
    const partes = url.pathname.split('/').filter(Boolean);
    if (metodo === 'GET' && url.pathname === '/saude') return [200, { ok: true }];
    if (metodo === 'GET' && url.pathname === '/cidadaos') {
      const b = semAcento(url.searchParams.get('busca') ?? '');
      return [200, { cidadaos: cidadaos.filter((c) => semAcento(`${c.nome} ${c.documento ?? ''} ${c.id}`).includes(b)) }];
    }
    if (metodo === 'GET' && partes.length === 3 && partes[0] === 'cidadaos' && partes[2] === 'ficha') {
      const cidadao = cidadaos.find((c) => c.id === partes[1]);
      if (!cidadao) return [404, { erro: 'Cidadão não encontrado.' }];
      const dele = (l) => l.filter((x) => x.cidadaoId === cidadao.id);
      return [200, { cidadao, prisoes: dele(prisoes), multas: dele(multas) }];
    }
    if (metodo === 'POST' && ['/prisoes', '/multas'].includes(url.pathname)) {
      if (feitos.has(corpo.pedido)) return [200, feitos.get(corpo.pedido)];
      const cidadao = cidadaos.find((c) => c.id === corpo.cidadaoId);
      if (!cidadao) return [404, { erro: 'Cidadão não encontrado.' }];
      const prisao = url.pathname === '/prisoes';
      const lista = prisao ? prisoes : multas;
      const id = `${prisao ? 'P' : 'M'}${lista.length + 1}`;
      const item = { id, cidadaoId: cidadao.id, em: new Date().toISOString(), motivo: corpo.motivo, oficial: `${corpo.oficial.identificacao} ${corpo.oficial.nome}` };
      lista.push(prisao ? { ...item, meses: corpo.meses } : { ...item, valor: corpo.valor, paga: false });
      // O bot de verdade publica a mensagem no canal do Discord aqui.
      const resposta = { id, cidadao: cidadao.nome };
      feitos.set(corpo.pedido, resposta);
      return [201, resposta];
    }
    return [404, { erro: 'Endereço não encontrado.' }];
  };

  const http = createServer(async (req, res) => {
    const partes = [];
    for await (const p of req) partes.push(p);
    let status;
    let saida;
    try {
      const corpo = partes.length ? JSON.parse(Buffer.concat(partes).toString()) : undefined;
      recebidos.push({ metodo: req.method, url: req.url, autorizacao: req.headers.authorization, corpo });
      const defeito = controle.defeito?.(req);
      if (defeito) [status, saida] = [defeito.status, defeito.corpo];
      else if (req.headers.authorization !== `Bearer ${CHAVE_DE_TESTE}`) [status, saida] = [401, { erro: 'Chave errada.' }];
      else [status, saida] = responder(req.method, new URL(req.url, 'http://bot'), corpo);
    } catch {
      [status, saida] = [400, { erro: 'O pedido não é um JSON válido.' }];
    }
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' }).end(typeof saida === 'string' ? saida : JSON.stringify(saida));
  });
  await new Promise((ok, erro) => http.once('error', erro).listen(porta, '127.0.0.1', ok));
  http.unref(); // não segura aberto o processo de quem chamou
  return {
    url: `http://127.0.0.1:${http.address().port}`,
    chave: CHAVE_DE_TESTE,
    prisoes,
    multas,
    recebidos,
    controle,
    parar: () => new Promise((ok) => (http.close(ok), http.closeAllConnections())),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const b = await subirBotFalso(3001);
  setInterval(() => {}, 60_000);
  console.log(`Bot de mentira em ${b.url}\nChave: ${b.chave}`);
}
