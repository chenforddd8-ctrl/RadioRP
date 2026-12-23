# API do bot para o Rádio RP

Para quem desenvolve o bot de prisões e multas do Discord. Com esta API, o app do Rádio RP mostra as fichas criminais e registra prisões e multas que aparecem no Discord.

```
App (PC e Android)  →  Servidor do Rádio RP  →  API do bot  →  Discord
```

Só o servidor do rádio chama a sua API. Ele já conferiu quem é a pessoa e se ela faz parte de uma corporação. O bot continua sendo o dono dos dados: o rádio não guarda cópia das fichas.

## O que a API precisa ter

- **HTTPS com um nome de domínio**, em qualquer hospedagem. Endereço só com IP não funciona: o servidor do rádio roda na Cloudflare, que bloqueia. O endereço pode ter um caminho, como `https://bot.exemplo.com/radio`.
- **Uma chave secreta** de 16 caracteres ou mais, criada por você. Prefira 40 ou mais, aleatórios. Ela vem em todo pedido:
  ```
  Authorization: Bearer SUA_CHAVE
  ```
  Sem a chave certa, responda `401`.
- **Resposta em até 8 segundos**, em JSON (UTF-8). Redirecionamentos não são seguidos.

Entregue o endereço e a chave para o dono do servidor **em particular**. Não poste em canal do Discord nem coloque no GitHub.

## Regras dos dados

- **IDs são sempre texto** (`"900000000000000001"`), nunca número. Os IDs do Discord são grandes demais e perderiam os últimos dígitos. Use só letras, números, `-` e `_`, com até 64 caracteres.
- **Datas** em ISO 8601 com fuso, como `"2026-12-05T18:00:00.000Z"`, ou em milissegundos desde 1970.
- **Valores e meses** são números, sem aspas.

## Os cinco endereços

### 1. `GET /saude`

Serve para o botão "Testar conexão" do app.

```json
{ "ok": true }
```

### 2. `GET /cidadaos?busca=joao`

Procura por parte do nome, do documento ou do ID. Ignore maiúsculas e acentos. O app mostra até 25 resultados. Se não achar ninguém, devolva a lista vazia.

```json
{
  "cidadaos": [
    { "id": "900000000000000001", "nome": "João Pereira", "documento": "RG 1001", "procurado": false }
  ]
}
```

`documento` e `procurado` são opcionais.

### 3. `GET /cidadaos/{id}/ficha`

```json
{
  "cidadao": { "id": "900000000000000001", "nome": "João Pereira", "documento": "RG 1001", "procurado": false },
  "prisoes": [
    { "id": "P1", "em": "2026-12-01T20:30:00.000Z", "motivo": "Roubo a loja", "meses": 30, "oficial": "PM-023 Almeida" }
  ],
  "multas": [
    { "id": "M1", "em": "2026-12-05T18:00:00.000Z", "motivo": "Avanço de sinal", "valor": 500, "oficial": "PRF-023 Moraes", "paga": false }
  ]
}
```

- Mande as listas mesmo vazias (`[]`).
- `paga` é opcional. Sem ele, o app não mostra se foi paga.
- O app mostra as 100 mais novas de cada lista.

### 4. `POST /prisoes`

O bot registra a prisão e publica no Discord. O que chega:

```json
{
  "pedido": "3f0c9c52-7d0e-4c43-9a53-0f3f1c9d2b11",
  "cidadaoId": "900000000000000001",
  "motivo": "Direção perigosa",
  "meses": 15,
  "oficial": {
    "nome": "Almeida",
    "identificacao": "PM-023",
    "patente": "Sargento",
    "corporacao": "Polícia Militar",
    "sigla": "PM"
  }
}
```

`patente`, `corporacao` e `sigla` podem vir como `null`. `meses` vai de 1 a 9999 e `motivo` tem de 3 a 500 letras.

Resposta (`201`):

```json
{ "id": "P2", "cidadao": "João Pereira" }
```

`cidadao` é o nome da pessoa, opcional. Ele aparece no registro de ações do rádio.

### 5. `POST /multas`

Igual a `/prisoes`, com `valor` no lugar de `meses`. É um número inteiro, de 1 a 1000000000.

## O `pedido` não pode se repetir

Se a internet cair no meio, o app envia **o mesmo pedido de novo, com o mesmo `pedido`**. Guarde esse número no banco junto com a prisão ou multa. Se ele já existir, **não registre de novo**: devolva a mesma resposta da primeira vez. Sem isso, uma pessoa pode ser presa duas vezes.

Garanta isso com um índice único no banco, e não só com uma consulta antes de gravar, porque dois pedidos podem chegar juntos.

## Publicar no Discord com segurança

- O `motivo` é texto livre, escrito por um jogador. Envie as mensagens com as menções desligadas (`allowedMentions: { parse: [] }` no discord.js, `AllowedMentions.none()` no discord.py), para ninguém usar isso para marcar `@everyone`.
- Nas consultas ao banco, passe a busca e os textos como parâmetros, nunca colados dentro do SQL.
- Grave primeiro e publique depois. Se a mensagem do Discord falhar, a prisão continua valendo.

## Erros

Use o código HTTP certo e explique em português no campo `erro`. **Nos erros 4xx, esse texto aparece para o jogador.**

```json
{ "erro": "Este cidadão já está preso." }
```

| Código | Quando usar | O que o app mostra |
|---|---|---|
| `400`, `409` ou `422` | O pedido não pode ser feito | O seu texto |
| `401` | Chave errada | Um aviso para chamar o Administrador Geral |
| `404` | O cidadão não existe | O seu texto |
| `429` | Pedidos demais | "O bot está ocupado" |
| `500` ou mais | Defeito no bot | "O bot teve um problema" |

Cada pessoa pode fazer até 60 consultas e 15 lançamentos por minuto; o servidor do rádio já limita isso.

## O que não precisa fazer

O app sempre pede a ficha na hora. Uma prisão feita no Discord aparece no app quando alguém abrir a ficha de novo, sem que o bot precise avisar o rádio.

## Exemplo pronto

[`scripts/bot-falso.mjs`](../scripts/bot-falso.mjs) é um bot de mentira com esta API completa, sem o Discord. Com o Node.js instalado, rode `node scripts/bot-falso.mjs`; ele mostra o endereço e a chave de teste. Compare as respostas dele com as suas:

```
curl -H "Authorization: Bearer SUA_CHAVE" "https://SEU_ENDERECO/cidadaos?busca=joao"
curl -H "Authorization: Bearer SUA_CHAVE" "https://SEU_ENDERECO/cidadaos/ID/ficha"
```

## Conferência antes de entregar

- [ ] Sem a chave, tudo responde `401`.
- [ ] Os IDs chegam entre aspas.
- [ ] O mesmo `pedido` enviado duas vezes cria uma prisão só, e uma mensagem só no Discord.
- [ ] Um cidadão que não existe responde `404` com o campo `erro`.
- [ ] Um motivo com `@everyone` não marca ninguém.
