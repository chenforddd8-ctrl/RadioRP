# Rádio RP

Rádio comunicador para Windows, feito para roleplay policial em jogos. É ficção: não se conecta a rádios nem a sistemas reais da polícia. Nenhum áudio é gravado.

O sistema tem duas partes:

- **O app**, que cada jogador instala no PC.
- **O servidor**, que fica ligado na internet e une todo mundo. Sem ele, o app não conversa com ninguém.

## Por onde começar

| Quero… | Vá para |
|---|---|
| Só ver funcionando no meu PC | [Parte 1](#parte-1-testar-no-seu-pc) |
| Colocar no ar para o pessoal | Partes [2](#parte-2-colocar-o-projeto-no-github), [3](#parte-3-servidor-na-internet) e [4](#parte-4-publicar-o-app-para-o-pessoal-baixar), nesta ordem |
| Lançar uma atualização | [Parte 5](#parte-5-lançar-atualizações) |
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
**Por que público?** O app das pessoas precisa baixar as atualizações sem senha. O projeto não contém segredos: as senhas do servidor ficam só no servidor. Nunca envie o arquivo `.env`; ele já está na lista de ignorados.

Anote o endereço do seu projeto. Ele fica assim: `https://github.com/chenforddd8-ctrl/RadioRP`

---

## Parte 3: Servidor na internet

### 3.1 Contratar o servidor (VPS)

Contrate um VPS em qualquer empresa conhecida, com:

- Sistema **Ubuntu 24.04**
- 2 processadores e 2 GB de memória (1 GB funciona para grupos pequenos)
- **IP público próprio** (IPv4)
- Localização no **Brasil**, para a voz não atrasar

Hospedagem de site comum não serve. Ao final, a empresa informa o **endereço IP** e a **senha** do servidor.

### 3.2 Domínio

O HTTPS precisa de um domínio. Compre um (por exemplo no <https://registro.br>) e, no painel de DNS dele, crie:

| Tipo | Nome | Valor |
|---|---|---|
| A | `radio` | o IP do seu servidor |

Seu endereço será `radio.seudominio.com`. A mudança pode levar de minutos a algumas horas. Se usar Cloudflare, deixe a nuvem **cinza** (somente DNS), senão a voz não passa. Não crie registro AAAA.

### 3.3 Abrir as portas

O instalador abre as portas dentro do servidor. Muitas empresas têm **outro firewall no site delas**, e você precisa liberar lá também:

| Porta | Tipo | Para quê |
|---|---|---|
| 22 | TCP | Você acessar o servidor |
| 80 e 443 | TCP | HTTPS, contas e conexão |
| 443 | UDP | HTTPS mais rápido (opcional) |
| 7882 a 7892 | **UDP** | Voz (o mais importante) |
| 7881 | TCP | Voz em redes que bloqueiam UDP |
| 3478 | **UDP** | TURN: ajuda redes restritas |
| 5349 | TCP | TURN com criptografia |

Não libere as portas 3000 e 7880.

### 3.4 Instalar

No Windows, abra o **PowerShell** e entre no servidor, trocando pelo seu IP:

```
ssh root@IP-DO-SERVIDOR
```

Digite `yes` se ele perguntar e depois a senha, que não aparece enquanto você digita. Em seguida cole, uma linha por vez, trocando pelo endereço do seu projeto:

```
apt-get update && apt-get install -y git
git clone https://github.com/chenforddd8-ctrl/RadioRP.git /opt/radio-rp
cd /opt/radio-rp
sudo bash deploy/radio.sh instalar
```

Ele pergunta o domínio, cria os segredos, instala o Docker, configura o firewall e liga tudo. Espere a mensagem **PRONTO!**. Para conferir, abra `https://radio.seudominio.com/api/saude` no navegador: deve aparecer `"ok":true`.

### 3.5 Criar o Administrador Geral

```
sudo bash deploy/radio.sh admin
```

Escolha usuário, nome, identificação e senha. Não existe senha padrão.

---

## Parte 4: Publicar o app para o pessoal baixar

### 4.1 Informar o endereço do servidor (só uma vez)

No site do GitHub, dentro do seu projeto:

1. **Settings > Secrets and variables > Actions**, aba **Variables**.
2. **New repository variable**.
3. Nome: `RADIO_SERVER_URL`. Valor: `https://radio.seudominio.com`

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

1. Entre no app com a conta do Administrador Geral.
2. Em **Painel geral**, crie uma corporação.
3. Em **Usuários e administradores**, crie a pessoa que vai administrá-la, com o papel **Administrador da Corporação**. Envie a ela a senha temporária que aparece.
4. Essa pessoa entra, abre **Corporação > Canais**, cria os canais e depois, em **Convites**, gera os códigos.
5. Os membros abrem o app, clicam em **Tenho um convite** e se cadastram.

Prefere gerar o instalador no seu PC? Dê dois cliques em **GERAR-INSTALADOR.cmd** e informe o endereço do servidor. Esse instalador funciona, mas **não se atualiza sozinho**.

---

## Parte 5: Lançar atualizações

**Do app:**

1. No site do projeto, use **Add file > Upload files**, arraste os arquivos alterados mantendo as pastas e clique em **Commit changes**.
2. No GitHub, vá em **Actions > Publicar versão > Run workflow** e use um número **maior** que o anterior (`1.0.1`, `1.0.2`…).

O app de cada pessoa procura versões novas ao abrir e a cada 2 horas, baixa sozinho e mostra o botão **Reiniciar e atualizar**. Se ela não clicar, a atualização entra quando fechar o app.

**Do servidor:**

```
cd /opt/radio-rp
sudo bash deploy/radio.sh atualizar
```

Ele faz um backup antes. As pessoas ficam desconectadas por alguns segundos e voltam sozinhas. Quando mudar as duas partes, atualize **primeiro o servidor**.

---

## Backup e outros comandos

Todos dentro do servidor, na pasta `/opt/radio-rp`:

| O quê | Comando |
|---|---|
| Backup agora | `sudo bash deploy/radio.sh backup` |
| Restaurar um backup | `sudo bash deploy/radio.sh restaurar deploy/backups/ARQUIVO.db` |
| Ver se está ligado | `sudo bash deploy/radio.sh status` |
| Ver mensagens de erro | `sudo bash deploy/radio.sh registros` |
| Senha nova para quem ficou de fora | `sudo bash deploy/radio.sh senha USUARIO` |

Um backup automático é feito todo dia e os 14 mais novos ficam guardados. Eles estão **no próprio servidor**: de vez em quando, copie um para o seu PC, pelo PowerShell do Windows:

```
scp "root@IP-DO-SERVIDOR:/opt/radio-rp/deploy/backups/*.db" .
```

Guarde também uma cópia de `/opt/radio-rp/deploy/.env`, em lugar seguro.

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

### Entra na conta, mas aparece SEM CONEXÃO ou "Voz desligada"
O HTTPS funciona, mas a voz não passa. Confira no site da empresa do servidor se as portas **7882 a 7892 UDP** e **7881 TCP** estão liberadas. Se usa Cloudflare, a nuvem precisa estar cinza.

### "Não consegui falar com o servidor"
1. Abra `https://radio.seudominio.com/api/saude` no navegador.
2. Se não abrir, rode no servidor `sudo bash deploy/radio.sh status` e `registros`.
3. Se abrir, confira o endereço no app, em **Configurações avançadas** na tela de login.

### O HTTPS não fica pronto na instalação
Quase sempre é o domínio que ainda não aponta para o IP, ou a porta 80 fechada no site da empresa. Corrija, espere alguns minutos e rode o comando `instalar` de novo.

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

- `apps/server`: Fastify, Socket.IO e SQLite (`node:sqlite`), com migrações em `src/db.ts`.
- `apps/desktop`: Electron, React e Vite. A janela não tem privilégios; o que ela pode pedir está em `src/ponte.ts`.
- `packages/shared`: tipos e validações (zod) usados pelos dois lados.
- `deploy`: Docker Compose com servidor, LiveKit e Caddy.

| Comando | O que faz |
|---|---|
| `npm test` | Testes de permissões, convites e controle da vez |
| `npm run typecheck` | Confere os tipos |
| `npm run build` | Compila tudo (necessário antes dos testes abaixo) |
| `npm run e2e` | Duas janelas reais, com voz real e microfone simulado (só Windows) |
| `node scripts/paineis.mjs` | Percorre os painéis clicando |
| `node scripts/expulsao.mjs` | Prova que o servidor corta a voz de quem perdeu acesso |

O áudio só toca nos apps depois que o servidor confirma quem tem a vez. Os acessos de voz valem 2 minutos, para uma sala só, e são cancelados quando a permissão cai.
