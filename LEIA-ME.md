# Rádio RP

Rádio comunicador para Windows, feito para roleplay policial em jogos. É ficção: não se conecta a rádios nem a sistemas reais da polícia. Nenhum áudio é gravado.

O sistema tem duas partes:

- **O app**, que cada jogador instala no PC ou no celular Android.
- **O servidor**, que fica ligado na internet e une todo mundo. Ele roda de graça na Cloudflare, sem cartão e sem deixar nenhum PC ligado.

## Por onde começar

| Quero… | Vá para |
|---|---|
| Só ver funcionando no meu PC | [Parte 1](#parte-1-testar-no-seu-pc) |
| Colocar no ar para o pessoal | Partes [2](#parte-2-colocar-o-projeto-no-github), [3](#parte-3-servidor-na-internet) e [4](#parte-4-publicar-o-app-para-o-pessoal-baixar), nesta ordem |
| Lançar uma atualização | [Parte 5](#parte-5-lançar-atualizações) |
| Ligar o bot de prisões e multas | [Parte 6](#parte-6-ligar-o-bot-do-discord) |
| Resolver um problema | [Problemas comuns](#problemas-comuns) |

---

## Parte 1: Testar no seu PC

1. Copie a pasta do projeto para um lugar curto, como `C:\RadioRP`. O Windows falha com caminhos muito longos.
2. Dê dois cliques em **TESTAR-NESTE-PC.cmd**.
   Na primeira vez ele baixa o que precisa, e isso leva alguns minutos. Nada é instalado no Windows.
3. Duas janelas do app se abrem. Entre com uma conta em cada uma. A senha de todas é `teste1234`:
   - `pm1` e `pm2`: membros da Polícia Militar
   - `pc1` e `prf1`: membros da Polícia Civil e da PRF
   - `admin.pm`: administrador da Polícia Militar
   - `geral`: Administrador Geral
4. Em cada janela, clique no canal **Geral**.
5. Em uma janela, segure o botão **Segure para falar**. A outra mostra **RECEBENDO** e toca sua voz.

Use fone para não dar eco. As duas janelas usam a mesma tecla (Caps Lock); troque a de uma delas em **Configurações**. Para encerrar, feche as duas janelas.

Quem já tem o Node.js 26 pode usar `npm ci` e depois `npm run local`.

---

## Parte 2: Colocar o projeto no GitHub

O GitHub guarda o projeto, gera o instalador e entrega as atualizações. É gratuito.

1. Crie uma conta em <https://github.com>.
2. Em <https://github.com/new>, crie o projeto `RadioRP` como **Public**.
3. Clique em **uploading an existing file**, arraste o conteúdo da pasta do projeto e clique em **Commit changes**.
4. O site **ignora arquivos cujo nome começa com ponto**. O único indispensável é o que gera o instalador: use **Add file > Create new file**, escreva o nome `.github/workflows/publicar.yml` e cole o conteúdo do mesmo arquivo da sua pasta.

Envie a pasta limpa, sem ter rodado o teste nela: o teste cria milhares de arquivos.

**Por que público?** O app das pessoas precisa baixar as atualizações sem senha. O projeto não contém segredos: o código do servidor fica guardado só na Cloudflare.

Anote o endereço do seu projeto. Ele fica assim: `https://github.com/chenforddd8-ctrl/RadioRP`

---

## Parte 3: Servidor na internet

O servidor usa o plano **Free** da Cloudflare. Não é preciso cartão, domínio nem programa instalado.

### 3.1 Ligar a Cloudflare ao GitHub

1. Entre em <https://dash.cloudflare.com> e abra **Workers & Pages** (pode estar dentro de **Compute**).
2. Clique em **Create application** e escolha **GitHub**.
3. Autorize a Cloudflare no GitHub. Pode liberar só o projeto **RadioRP**.
4. Escolha o projeto **RadioRP**.
5. Confira os campos:

| Campo | Valor |
|---|---|
| Nome do projeto | `radiorp` (exatamente assim, minúsculo) |
| Build command | deixe vazio |
| Deploy command | `npx wrangler deploy` |

6. Clique em **Save and Deploy** e espere terminar com sucesso. Leva alguns minutos.

No final aparece o endereço do servidor, parecido com `https://radiorp.seu-nome.workers.dev`. **Anote.** Ao abrir no navegador, ele deve dizer "Servidor do Rádio RP no ar".

### 3.2 Criar o código do servidor

É a senha mestra do dono. Com ela você cria a conta de Administrador Geral.

1. No projeto **radiorp**, na Cloudflare, abra **Settings > Variables and Secrets** e clique em **Add**.
2. Tipo: **Secret**. Nome: `CODIGO_ADMIN`. Valor: uma frase só sua, com **12 caracteres ou mais**.
3. Clique em **Deploy** e guarde o código em lugar seguro. Não mande para ninguém.

A conta em si você cria dentro do app, no passo [4.4](#44-primeiro-uso).

### 3.3 Quanto cabe de graça

São cerca de **20 horas de fala por dia**, somando todos os canais. Só conta o tempo em que alguém está com a tecla apertada; ouvir não conta. Se um dia passar do limite, o rádio para e volta às 21h (horário de Brasília). Não vem cobrança. Os limites são da Cloudflare e podem mudar.

O servidor grátis costuma ficar nos Estados Unidos. A voz chega com um pequeno atraso, em geral menos de meio segundo.

---

## Parte 4: Publicar o app para o pessoal baixar

### 4.1 Informar o endereço do servidor (só uma vez)

No site do GitHub, dentro do seu projeto:

1. **Settings > Secrets and variables > Actions**, aba **Variables**.
2. **New repository variable**.
3. Nome: `RADIO_SERVER_URL`. Valor: o endereço que você anotou, como `https://radiorp.seu-nome.workers.dev`

### 4.2 Gerar e publicar

1. Abra a aba **Actions**. Se o GitHub pedir, ative.
2. À esquerda, clique em **Publicar versão** e depois em **Run workflow**.
3. Digite a versão, por exemplo `1.0.0`, e confirme.
4. Espere o sinal verde (cerca de 10 minutos).

O GitHub testa o projeto, gera o instalador com o endereço do seu servidor e publica.

### 4.3 Enviar para as pessoas

Mande o link do projeto. O botão verde da página baixa sempre a versão mais nova:

```
https://github.com/chenforddd8-ctrl/RadioRP
```

A pessoa baixa **Radio-RP-Instalador.exe** e instala. O Windows vai mostrar um aviso; veja [SmartScreen](#o-windows-protegeu-o-computador-smartscreen).

### 4.4 Primeiro uso

1. Abra o app. Na tela de entrada, vá em **Configurações avançadas > Sou o dono do servidor**, digite o código `CODIGO_ADMIN` e crie sua conta de Administrador Geral.
2. Em **Painel geral**, crie uma corporação.
3. Em **Usuários e administradores**, crie a pessoa que vai administrá-la, com o papel **Administrador da Corporação**. Envie a ela a senha temporária que aparece.
4. Essa pessoa entra, abre **Corporação > Canais**, cria os canais e depois, em **Convites**, gera os códigos.
5. Os membros abrem o app, clicam em **Tenho um convite** e se cadastram.

### 4.5 App de Android (só uma vez)

1. Crie o segredo da assinatura: **Settings > Secrets and variables > Actions > New repository secret**. Nome: `ANDROID_CHAVE`. Valor: todo o conteúdo do arquivo `CHAVE-DO-ANDROID.txt`.
2. Abra **Actions > Publicar Android > Run workflow**. O GitHub testa o app em dois celulares virtuais e coloca o `Radio-RP.apk` na versão mais nova.

Daqui em diante ele roda sozinho depois de cada **Publicar versão**.

**Guarde o arquivo da chave e nunca envie para o GitHub.** Sem ele, quem já instalou não consegue atualizar: teria que desinstalar e instalar de novo. No celular, o administrador da corporação faz tudo o que faz no PC: membros, convites, canais, patentes e registro. Corporações, contas novas, canais integrados e backup continuam sendo no PC.

Prefere gerar o instalador no seu PC? Dê dois cliques em **GERAR-INSTALADOR.cmd** e informe o endereço do servidor. Esse instalador funciona, mas **não se atualiza sozinho**.

---

## Parte 5: Lançar atualizações

**Do app:**

1. No site do projeto, use **Add file > Upload files**, arraste os arquivos alterados mantendo as pastas e clique em **Commit changes**.
2. No GitHub, vá em **Actions > Publicar versão > Run workflow** e use um número **maior** que o anterior (`1.0.1`, `1.0.2`…).

O app de cada pessoa procura versões novas ao abrir e a cada 2 horas, baixa sozinho e mostra o botão **Reiniciar e atualizar**. Se ela não clicar, a atualização entra quando fechar o app.

**Do servidor:** não precisa fazer nada. Quando os arquivos mudam no GitHub, a Cloudflare atualiza sozinha em alguns minutos. Quem estiver conectado cai por alguns segundos e volta sozinho.

---

## Parte 6: Ligar o bot do Discord

Com o bot ligado, qualquer membro de qualquer corporação vê as fichas criminais e registra prisões e multas pelo app, no PC e no celular. Tudo fica no bot e aparece no Discord. Enquanto ele não estiver ligado, a tela **Fichas** não aparece para ninguém.

1. Mande para quem desenvolve o bot o guia [docs/API-DO-BOT.md](docs/API-DO-BOT.md). Peça de volta, **em particular**, o endereço e a chave da API.
2. Na Cloudflare, abra o projeto **radiorp > Settings > Variables and Secrets** e clique em **Add**.
3. Crie os dois itens abaixo, ambos com o tipo **Secret**. Com outro tipo, eles somem na próxima atualização do servidor.

| Nome | Valor |
|---|---|
| `BOT_API_URL` | O endereço da API, começando com `https://` |
| `BOT_API_CHAVE` | A chave da API, com 16 caracteres ou mais |

4. Clique em **Deploy**. No app do PC, com a conta do Administrador Geral, abra **Painel geral > Bot do Discord**. Deve aparecer **Funcionando**; se não, o texto ao lado diz o que corrigir.
5. Quem já estava com o app aberto precisa fechar e abrir de novo para ver a tela **Fichas**.

Para desligar, apague os dois segredos.

---

## Backup e senha perdida

- **Baixar backup:** no app, com a conta do Administrador Geral, abra **Painel geral > Backup > Baixar backup**. Não é automático: baixe de vez em quando. Guarde em lugar seguro, porque o arquivo tem os dados de todas as contas.
- **Restaurar:** na mesma tela, escolha o arquivo. O que foi criado depois daquele backup é apagado.
- **Membro esqueceu a senha:** o administrador gera uma senha temporária no painel.
- **Você esqueceu a sua:** use **Sou o dono do servidor** de novo, com o mesmo usuário e uma senha nova.

Não apague o projeto **radiorp** na Cloudflare: as contas e os canais ficam dentro dele.

---

## Problemas comuns

### Microfone bloqueado
Se o rodapé mostrar **Microfone bloqueado no Windows**, abra **Configurações** no app e clique em **Abrir permissões do Windows**. Ligue "Acesso ao microfone" e "Permitir que aplicativos da área de trabalho acessem o microfone". Volte e clique em **Tentar de novo**.

### O Windows protegeu o computador (SmartScreen)
Aparece porque o instalador não tem assinatura digital, que é paga. Clique em **Mais informações > Executar assim mesmo**. Baixe sempre do link oficial do seu GitHub. Para o aviso sumir, é preciso comprar um certificado de assinatura de código.

### A tecla de falar não funciona dentro do jogo
Se o jogo (ou o FiveM) roda **como administrador**, o Windows esconde as teclas dos outros programas. Feche o Rádio RP pelo ícone perto do relógio, clique nele com o botão direito e escolha **Executar como administrador**. Para deixar fixo: **Propriedades > Compatibilidade > Executar este programa como administrador**.

### O Caps Lock fica ligando e desligando
É normal: o app não bloqueia a tecla. Se incomodar, escolha outra em **Configurações**, como um botão lateral do mouse.

### O modo compacto some atrás do jogo
Coloque o jogo em **janela sem bordas**. Em tela cheia exclusiva, nenhum programa comum consegue ficar por cima.

### "Não consegui falar com o servidor" ou SEM CONEXÃO
1. Abra o endereço do servidor com `/api/saude` no final. Deve aparecer `"ok":true`.
2. Se não abrir, entre na Cloudflare, abra o projeto **radiorp** e veja em **Deployments** se a última publicação deu certo.
3. Se todos caíram ao mesmo tempo, pode ser o limite diário. Ele volta às 21h.
4. Se abrir, confira o endereço no app, em **Configurações avançadas** na tela de entrada.

### A publicação falhou na Cloudflare
O nome do projeto precisa ser `radiorp`, igual ao do arquivo `wrangler.jsonc`. Se for outro, crie o projeto de novo com o nome certo.

### O app diz que a criação do Administrador Geral está desligada
Falta o segredo `CODIGO_ADMIN`, ou ele tem menos de 12 caracteres. Veja o passo [3.2](#32-criar-o-código-do-servidor).

### A atualização não chega
O número da versão precisa ser maior, o projeto precisa ser público e a pessoa precisa ter instalado pelo link do GitHub.

---

## Como testar entre duas casas

Este é o teste que só você consegue fazer. Depois da Parte 4:

1. Instale o app no seu PC e no de um amigo, em **outra casa**.
2. Entrem no mesmo canal e falem um de cada vez. Confiram se as palavras chegam inteiras.
3. Apertem a tecla juntos: um transmite, o outro vê **OCUPADO**.
4. Com o jogo aberto, segurem e soltem a tecla de falar.
5. Desligue o Wi-Fi por 20 segundos e ligue de novo: o app deve voltar sozinho ao canal.
6. Repita com um dos PCs na internet do celular, que costuma ser a rede mais difícil.

---

## Para quem programa

- `apps/server`: um Cloudflare Worker com um Durable Object, que guarda o banco (SQLite) e repassa a voz por WebSocket. As migrações ficam em `src/db.ts`.
- `apps/desktop`: Electron, React e Vite. A janela não tem privilégios; o que ela pode pedir está em `src/ponte.ts`.
- `android`: app nativo em Java. A única biblioteca é a Concentus, que comprime a voz. `build.mjs` monta o APK, `testar.mjs` conversa com a conexão do PC e `celular.mjs` usa o app em um celular virtual.
- `packages/shared`: tipos, validações (zod) e o cliente da conexão, usados pelos dois lados.
- `wrangler.jsonc`: configuração da Cloudflare.
- `docs/API-DO-BOT.md`: a API que o bot do Discord precisa ter. `scripts/bot-falso.mjs` é um bot de mentira para os testes.

| Comando | O que faz |
|---|---|
| `npm test` | Testes de permissões, convites, controle da vez, voz e backup |
| `npm run typecheck` | Confere os tipos |
| `npm run build` | Compila tudo (necessário antes dos testes abaixo) |
| `npm run e2e` | Duas janelas reais, com voz real e microfone simulado (só Windows) |
| `node scripts/paineis.mjs` | Percorre os painéis clicando |

O servidor só repassa a voz de quem está com a vez, e só para quem está no canal com permissão de ouvir. A voz passa comprimida (Opus) e nunca é gravada.
