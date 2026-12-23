# 💣 Bombarena — Bomberman multiplayer (2 a 4 jogadores)

Um Bomberman **multiplayer online** que roda inteiro no navegador: você cria uma sala, manda o link para os amigos (ou adiciona bots) e joga de 2 a 4 jogadores, sem instalar nada e sem criar conta. Feito para partidas rápidas entre amigos — hospedagem gratuita no **Render**.

- **Servidor autoritativo nas regras** (bombas, chamas, power-ups, placar) em Node.js + WebSocket (`ws`) — sem build step, sem banco de dados. A **movimentação dos jogadores humanos é feita no cliente, por pixel** (simulada a 60 fps, dá para parar entre uma casa e outra) e validada pelo servidor; os bots são simulados no servidor. A **bomba é validada e plantada pelo servidor** na hora em que o pedido chega (e a explosão também é do servidor), enquanto o cliente **antecipa localmente o desenho, o som e o cooldown** — então mesmo com ping alto (ex.: São Paulo → Virgínia) a bomba aparece e o botão já conta o recarregamento sem esperar a resposta.
- **Cliente** em HTML/CSS/Canvas 2D puro, com sons e trilha em **OGG** (`sons/ogg/`, WebAudio) — nenhum asset externo.
- **Apelido na primeira visita**: um modal pede o nome antes de tudo (fica salvo no navegador); depois ele aparece na barra superior ao lado de som/ajuda e basta clicar para trocar.
- **Menu principal com dois botões**: **Criar Sala** (abre o modal de configurações da sala antes de criar) e **Entrar em sala** — este último traz o campo de código e a lista de salas (com estados PÚBLICA, CÓDIGO, PRIVADA, EM JOGO), recarregada sozinha a cada 30 s ou pelo botão **Recarregar** (só o ícone gira), além de uma seção separada **Ao vivo** para assistir a partidas em andamento.
- **Configurações da sala em um único modal**: visibilidade **🌐 Pública** / **🔗 Código** / **🔒 Privada** (entra só com autorização do anfitrião, via aviso de aceitar/recusar), além dos interruptores **permitir espectadores** e **permitir entrada de novos jogadores**. O mesmo modal abre a sala no menu e, no lobby, pelo botão **⚙ Configurações da sala** (só o anfitrião muda).
- **Espectador**: qualquer pessoa de fora pode assistir a partidas em andamento (públicas e por código direto; privadas com autorização do anfitrião), sem ocupar vaga e sem controles de jogo.
- **Salas por código/link** (código de 4 caracteres, até 4 jogadores por sala).
- **Bots com 3 níveis de dificuldade** — **Fácil**, **Médio** e **Difícil** — cada um com **arte própria** (um robô diferente para cada nível). Os bots desviam de bombas e chamas, buscam power-ups, quebram tijolos e cercam inimigos; a dificuldade muda o ritmo, a rapidez para decidir e a chance de erro na fuga. O anfitrião coloca um bot **clicando numa vaga livre** do lobby (e escolhe o nível no seletor); bot nenhum ocupa vaga de gente. **Veja os níveis abaixo.**
- **Reconexão**: se a internet cair durante a partida, dá para voltar à mesma partida em até ~25 s. Na sala de espera (lobby), sair ou desconectar libera a vaga na hora.
- **Eventos da arena**: depois de 30 s as paredes fixas começam a sumir (cada uma chacoalha por 1 s antes e solta um VFX de desmanche); a partir de 60 s a arena fecha em anéis — **1 bloco de cada lado** (esquerda, direita, cima e baixo) a cada 10 s — até sobrar um quadrado central de 5×5. A área que será restringida (o próximo anel) só aparece marcada de vermelho nos **10 s anteriores** ao fechamento, ficando cada vez mais vermelha até virar parede; nos **últimos 3 s** ela **pisca suavemente e acelera o pisca** até o fechamento.
- **Sons e trilha em OGG**: os 17 efeitos e a música `bombarena_partida.ogg` ficam em `sons/ogg/` (com fontes e documentação em `sons/`). A música toca em loop só durante a partida (jogando e entre rodadas) e para quando alguém vence; o campeão ouve `jogo_vitoria.ogg` em loop e os demais ouvem `jogo_derrota.ogg`. O botão 🔊/🔇 alterna tudo, com sons próprios ao ligar e desligar. O ganho da música é **0,25** (mais alto que nas versões anteriores).
- **Convite por link** (`/?sala=XXXX`): a tela já vem com o código e só pede o apelido, com botões para voltar ao início ou criar a própria sala.
- **Sair com aviso (e com o “voltar” do celular)**: os botões **🚪 Sair** (da sala ou da partida/transmissão), o gesto de **voltar** do celular e o botão **voltar** do navegador abrem o **mesmo modal de confirmação** (“Sair da sala/partida/transmissão?”) com **Ficar** e **Sair** — para não sair sem querer. Confirmando, você volta ao menu e o endereço fica limpo (`/`).
- **Botão de bomba também no computador**: o mesmo círculo grande do celular fica ao lado da arena (ou tecla `Espaço`/`Enter`); ele **afunda ao ser pressionado** e **só planta a bomba ao soltar** (segurar não solta várias; sem bombas prontas ele **escurece** e o escurecimento some em sentido **anti-horário** até a bomba ficar pronta de novo, com um **número no canto inferior direito** indicando quantas bombas estão prontas). A tecla `E` **não** planta bomba.
- **Prévia do link (Open Graph/Twitter)**: ao compartilhar o endereço no WhatsApp, Discord, Telegram etc., aparece a capa **BOMBARENA — Bora jogar?** (`public/og/bombarena-og.jpg`, 1200×630, gerada a partir de `public/og/bombarena.png`, a arte nova de 1672×941; as metatags usam `?v=2` para driblar o cache das redes).
- **Tela cheia**: botão **⛶** na barra superior; no celular o jogo abre em tela cheia sozinho ao criar/entrar numa sala (Android e navegadores de desktop com Fullscreen API). No iPhone, o `manifest.webmanifest` + “Adicionar à Tela de Início” abrem sem a barra do Safari.
- **Computador**: os cards dos jogadores ficam numa coluna à esquerda, altos e com avatar, nome, vitórias, status e poderes; no celular o HUD fica compacto no topo (o nome do jogador sempre inteiro, o selo “Você” vira destaque dourado e o placar vira `0/3` na linha de status) e o **joystick analógico** e o botão de bomba ficam embaixo (ou nas laterais, em paisagem).
- **Versão visível**: a marca no topo mostra `vX.Y.Z · commit` (lido de `/healthz`), atualizada a cada commit.

---

## 🎮 Como jogar

### Regras

- Cada rodada começa com um mapa novo. Bombas explodem após **~2,2 s** e soltam chamas em cruz.
- As chamas param em paredes de pedra, **destroem tijolos** e são bloqueadas por eles. Você pode ficar parado em cima da sua bomba, mas não consegue entrar numa casa que já tem outra bomba.
- Uma explosão que atinge outra bomba detona a vizinha **na hora** (reação em cadeia).
- Tijolos destruídos podem revelar **power-ups**:
  - 🔥 **+alcance** — chamas mais longas;
  - 💣 **+bomba** — pode plantar mais bombas ao mesmo tempo;
  - ⚡ **+velocidade** — anda mais rápido.
- Chamas posteriores queimam power-ups que ainda não foram coletados.
- **Eventos da arena** (para as rodadas não ficarem eternas):
  - a partir de **30 s**, uma parede fixa interna (pilar de pedra) some a cada **2,5 s** — ela chacoalha por **1 s** (cada vez mais forte, com rachaduras e poeira) antes de se desmanchar com um VFX de estilhaços; abre novas rotas e pode esconder quem está atrás dela;
  - a partir de **60 s**, a área jogável começa a **fechar em anéis**: a cada **10 s** vira parede **1 bloco de cada lado** (uma coluna à esquerda, uma à direita, uma linha em cima e uma embaixo; no último anel só as colunas que faltam), até sobrar só o quadrado central de **5×5** (colunas 5–9 × linhas 4–8); o próximo anel a fechar (a área que será restringida) **só aparece marcado de vermelho 10 s antes** de virar parede, com listras de perigo, ficando **cada vez mais vermelho** até o fechamento; nos **últimos 3 s** ele **pisca de forma suave** (brilho, contorno e faixas) com o pisca **acelerando progressivamente** até a remoção;
  - casas fechadas viram parede de pedra na hora: bombas, chamas e power-ups são limpos e **quem estiver nelas é esmagado** (a morte conta como normal);
  - o HUD mostra a contagem até a próxima parede sumir e até a arena começar a fechar.
- Último jogador vivo vence a rodada e ganha 1 ponto. **Primeiro a 3 vitórias vence a partida.**
- No fim da partida, o anfitrião escolhe **Jogar de novo** (revanche, zera o placar) ou **Voltar ao lobby**. Quem não é anfitrião pode **Sair da sala**.

### Controles

| Ação | Teclado | Celular |
| --- | --- | --- |
| Andar | Setas ou `W` `A` `S` `D` (duas direções = diagonal) | Joystick analógico na tela (8 direções; arraste e solte para parar) |
| Plantar bomba | `Espaço`, `Enter` ou o botão circular ao lado da arena — afunda ao pressionar e **só planta ao soltar**; `E` não planta | Botão 💣 (afunda ao tocar e só planta ao soltar), com escurecimento e contador |
| Trocar o nome | Clique no seu nome na barra superior | Toque no seu nome na barra superior |
| Fechar ajuda | `Esc` | Botão ✕ |

O movimento é **por pixel**: segurando uma direção o personagem anda continuamente e, ao soltar, para onde estiver, inclusive entre duas casas. Segurando duas direções ao mesmo tempo (por exemplo `→` + `↓`), ele anda na **diagonal** com a mesma velocidade total (o vetor é normalizado — a diagonal não é mais rápida); ao encostar numa parede, desliza pelo lado livre (na diagonal) ou simplesmente para (de frente) — o personagem **não** é puxado para o meio da casa sozinho, fica exatamente onde parou, mesmo entre duas casas. Um toque rápido na direção dá um passo curto. No celular, o joystick funciona do mesmo jeito: a bolinha acompanha o dedo (limitada ao raio da base), a direção sai em **8 setores** (cardeais + diagonais) com uma pequena zona morta no centro e as setas da base acendem na direção ativa.

O botão de bomba mostra um **número no canto inferior direito** com quantas bombas estão prontas (ex.: `1`, ou `2` com o power-up 💣). Com bomba pronta ele fica aceso; ao soltar, o número cai para `0` e o botão **escurece na hora** — o escurecimento some em sentido **anti-horário** (a parte clara cresce a partir do topo, para a esquerda) até a explosão, quando o botão volta a acender e o número sobe. Sem bombas prontas, o botão não planta outra (o `Espaço` também é ignorado). O desenho da bomba, o som de plantar e o início do cooldown são **previstos no cliente no instante da soltura**; o servidor valida a bomba (casa livre, estoque, posição) e manda explodir — se recusar, o cliente desfaz a previsão na hora (`bombDenied`).

### Sons e música

- Tudo fica em `sons/ogg/*.ogg` (18 arquivos: efeitos, jingles, UI e a música) e é decodificado uma única vez pelo WebAudio. O áudio só começa depois do primeiro toque/clique na página, por exigência dos navegadores.
- A música `bombarena_partida.ogg` toca em loop durante a partida (fase jogando e intervalo entre rodadas) e para quando alguém vence ou quando você sai da sala/lobby.
- No fim do jogo (`Fim de jogo`), quem venceu a partida ouve `jogo_vitoria.ogg` em **loop** (loop perfeito de 6 s); os demais ouvem `jogo_derrota.ogg` uma vez. No fim de cada rodada tocam `rodada_vitoria.ogg` ou `rodada_derrota.ogg`.
- O botão 🔊/🔇 na barra superior silencia/restaura tudo e toca `som_ligar.ogg` / `som_desligar.ogg`; a preferência fica salva no navegador. `sons/LEIA-ME.md` tem a tabela completa de mapeamento e ganhos.

### Menu principal, salas e espectadores

- Na primeira visita um modal pede o **seu nome** (não dá para pular); ele fica salvo no navegador e aparece na barra superior. Clique nele a qualquer momento para trocar — inclusive no meio da partida (o novo nome aparece para todos).
- O menu tem só dois botões grandes:
  - **➕ Criar Sala** — abre o modal **Configurações da sala** (visibilidade, espectadores e entrada de novos jogadores) e, ao confirmar, cria a sala e leva ao lobby, onde você é o anfitrião.
  - **🔍 Entrar em sala** — mostra o campo de **código** (para entrar direto pelo código ou link) e, ao lado, a **lista de salas**. Ela é recarregada automaticamente a cada **30 s** e tem o botão **Recarregar** para atualizar na hora (só o ícone de recarga gira; o botão dá um brilho curto ao terminar).
- Na lista aparecem as salas com etiqueta **🌐 PÚBLICA**, **🔗 CÓDIGO**, **🔒 PRIVADA** e **● EM JOGO**, na ordem: públicas com vaga (em ordem aleatória) → públicas cheias → públicas com entrada bloqueada → privadas. Salas com visibilidade **CÓDIGO** não aparecem na lista: só entram por código ou link.
- Abaixo da lista, a seção **👁 Ao vivo** mostra partidas públicas em andamento que permitem espectadores, com o botão **Assistir**. Qualquer pessoa de fora pode assistir: fica vendo o mapa e o placar em tempo real, **sem ocupar vaga** e sem controles de jogo (para sair, use **Sair da transmissão** / **🚪 Sair**). Espectadores não plantam bombas, não andam e não mudam configurações.
- No lobby, o anfitrião vê um resumo das configurações e abre o mesmo modal pelo botão **⚙ Configurações da sala**:
  - **🌐 Pública** — aparece na lista e qualquer pessoa entra;
  - **🔗 Código** — some da lista; só entra quem tem o código ou o link de convite;
  - **🔒 Privada** — some da lista e quem tenta entrar (ou assistir) vira um **pedido** que aparece na tela do anfitrião com **Aceitar** / **Recusar** (o pedido expira em 45 s). Recusado, o solicitante vê que não foi autorizado;
  - **👁 Podem assistir as partidas** — liga/desliga os espectadores; ao desligar, quem estiver assistindo é avisado e sai na hora;
  - **🚪 Permitir entrada de novos jogadores** — quando desligado, ninguém novo entra (quem já está na sala continua; reconectar com o mesmo navegador ainda funciona). A sala aparece como **bloqueada** na lista.
  - Quem não é anfitrião vê essas configurações como etiquetas somente leitura. O modal fecha por **Cancelar**, pelo **✕**, clicando fora ou com `Esc`.

### Tela cheia no celular

- No **Android** (Chrome, Firefox, Edge, Samsung Internet) e em navegadores de computador, o jogo usa a **Fullscreen API**: ao tocar em **Criar Sala**, **Entrar** ou **Assistir** no celular, ele tenta abrir em **tela cheia** sozinho (some a barra de endereço e a de navegação) — uma vez por carregamento; se você sair, ele não insiste. O botão **⛶** na barra superior entra e sai da tela cheia quando quiser (no computador também funciona).
- No **iPhone/iPad**, o Safari não libera tela cheia para sites (o botão ⛶ não aparece). O jeito é tocar em **Compartilhar → Adicionar à Tela de Início** e abrir o jogo pelo ícone: o `manifest.webmanifest` está configurado com `display: "fullscreen"`, então ele abre sem a barra do navegador. O mesmo vale para instalar como app no Android.
- Não é possível forçar tela cheia sem um toque do usuário: navegadores só permitem a partir de um gesto (por isso a entrada automática acontece no toque que cria/entra na sala, e não ao carregar a página).
- Com a tela cheia, o layout usa a área útil inteira; o app respeita notch/barra de status e o indicador de gestos (`viewport-fit=cover` + `env(safe-area-inset-*)`) e a arena é re-dimensionada sozinha quando a área muda.

### Jogando com um amigo

1. Abra o site, digite seu nome no modal da primeira visita e clique em **➕ Criar Sala**. O modal **Configurações da sala** abre com as opções (pública, por código, privada, espectadores, entrada); escolha e clique em **Criar sala**. Você vira o **anfitrião** e cai no lobby.
2. Confira as configurações no resumo do lobby, clique em **🔗 Copiar link da sala** e mande o link para o amigo (ou só o código de 4 letras). Se quiser mudar algo depois, use **⚙ Configurações da sala**.
3. Seu amigo abre o link: a tela de convite já mostra o código da sala (sem campo de código nem card de criar sala), ele confirma o nome e clica em **Entrar na sala**. Os botões **← Voltar ao início** e **➕ Criar minha sala** levam ao menu completo, se ele preferir. Em sala privada, o pedido aparece para você **Aceitar** ou **Recusar**.
4. Com 2 jogadores ou mais, o anfitrião clica em **▶ Iniciar partida**. Quem chegar com a partida em andamento entra na próxima rodada (ou pode assistir, se preferir).
5. Quer treinar ou completar a sala?
   - **Bots Fácil, Médio e Difícil:** no lobby, o anfitrião toca numa **vaga livre** (ou no botão **🤖 Adicionar bot**) e escolhe o nível no seletor com as três artes. O bot entra naquela vaga; para trocar, remova pelo **✕** no card do bot e escolha outro nível. Dá para chegar a 4 jogadores contando humanos e bots.
     - 🤖 **Fácil** (verde-água, jeito dorminhoco): solta bombas com menos frequência e bem mais devagar (~2,4–4,2 s de intervalo), anda um pouco mais lento e às vezes se atrapalha na fuga.
     - 🤖 **Médio** (âmbar, visor focado): equilibrado — abre caminho, pega power-ups, foge das explosões e cerca inimigos quando dá.
     - 🤖 **Difícil** (vermelho, bravo, com chifres): decide na hora, solta bombas rápido (~0,45–0,85 s), anda um pouco mais rápido que os humanos e persegue/joga para fechar armadilhas.
6. **Sair de verdade:** use **🚪 Sair**, o gesto de **voltar** do celular ou o botão **voltar** do navegador — os três abrem o mesmo aviso de confirmação. No lobby, **Sair** libera sua vaga na hora; na partida, os outros continuam e você pode reconectar em até ~25 s pelo mesmo link (mas confirmar o aviso encerra a sessão de vez).

Com 2 jogadores, os nascimentos ficam em diagonal (canto superior esquerdo × inferior direito).

---

## 🚀 Rodar localmente

Requisitos: **Node.js 18 ou superior**.

```bash
cd bomberman
npm install
npm start
```

Abra **http://localhost:3000**. Para jogar com outra pessoa na mesma rede, use o IP da sua máquina na rede local (ex.: `http://192.168.0.10:3000`) — o link de convite é montado a partir do endereço aberto no navegador.

Variáveis de ambiente:

| Variável | Padrão | Descrição |
| --- | --- | --- |
| `PORT` | `3000` | Porta HTTP/WebSocket (o Render define automaticamente). |
| `ARENA_BRICK_CHANCE` | `0.72` | Fração de casas livres que nascem com tijolo. |
| `ARENA_WALL_START_MS` | `30000` | Tempo até a primeira parede fixa sumir. |
| `ARENA_WALL_EVERY_MS` | `2500` | Intervalo entre paredes fixas removidas. |
| `ARENA_SHRINK_START_MS` | `60000` | Tempo até a arena começar a fechar. |
| `ARENA_SHRINK_STEP_MS` | `10000` | Intervalo entre cada anel fechado (1 bloco de cada lado). O aviso vermelho tem janela fixa de 10 s (`SHRINK_PREVIEW_MS`); com o padrão de 10 s, a área aparece exatamente 10 s antes de cada fechamento. |

As variáveis `ARENA_*` são úteis para testes rápidos dos eventos (ex.: `ARENA_WALL_START_MS=150`). O aviso de tremor da parede é fixo em `WALL_WARN_MS = 1000` ms.

Teste de fumaça (sobe um servidor na porta 3999, joga partidas de verdade via WebSocket, testa os eventos da arena em outro servidor na 3998 e derruba tudo no fim):

```bash
npm test
```

---

## ☁️ Deploy no Render (plano grátis)

O projeto já inclui o `render.yaml` (Blueprint) pronto. Você só precisa de uma conta no [Render](https://render.com) e do repositório no GitHub.

### 1. Código no GitHub

O código já está publicado em **https://github.com/VulkTI/bombarenna** (branch `main`) e o remoto `origin` desta pasta aponta para ele. Depois de qualquer alteração local:

```bash
cd bomberman
git add .
git commit -m "Descrição da alteração"
git push
```

**Versão a cada commit:** a marca no topo mostra a versão (`v1.3.1`) e o commit publicado. Antes de commitar uma alteração, rode `npm run bump` para incrementar o patch em `package.json`/`package-lock.json` e no fallback do HTML; o servidor lê a versão do `package.json` e a expõe em `/healthz` (`version`, `commit` do Render, `clientMove`, `pixelMove`, `rooms`, `players`, `spectators`), e o cliente usa o mesmo endpoint para preencher a versão e testar o servidor.

### 2. Deploy no Render — opção A: Blueprint (recomendado)

1. No painel do Render, clique em **New → Blueprint**.
2. Selecione o repositório **VulkTI/bombarenna**. O Render lê o `render.yaml` e mostra o serviço `bombarena` no plano **Free**.
3. Clique em **Apply / Deploy**. Em alguns minutos o serviço fica disponível em algo como `https://bombarena.onrender.com` (o nome pode variar se já estiver em uso; o Render sugere um sufixo).

> Se o Render não listar o repositório, clique em **Configure account** / **GitHub** e autorize o Render a acessar o repositório `bombarenna` (ou todos os repositórios).

### 3. Deploy no Render — opção B: manual

1. **New → Web Service** e conecte o repositório **VulkTI/bombarenna**.
2. Preencha:
   - **Runtime:** Node
   - **Region:** a mais próxima (ex.: Ohio ou Virginia)
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Instance Type:** **Free**
   - **Health Check Path:** `/healthz`
3. Clique em **Create Web Service**.

Não é preciso configurar nada para WebSocket: o servidor HTTP e o WebSocket usam a mesma porta (`process.env.PORT`), com TLS terminações no proxy do Render (`wss://` é automático no cliente quando a página está em `https://`).

### 4. Jogar com o amigo

1. Abra `https://SEU-SERVICO.onrender.com`, crie a sala e copie o link de convite (`https://SEU-SERVICO.onrender.com/?sala=XXXX`).
2. Mande o link para o amigo. Ele entra com o apelido e o anfitrião inicia a partida.

---

## ⚠️ Limitações do plano grátis do Render (importante)

- **Hibernação:** um Web Service grátis "dorme" após ~15 minutos sem nenhum acesso. O primeiro acesso depois disso demora de **30 a 60 segundos** para acordar (o cliente mostra “Acordando o servidor…” e tenta de novo sozinho). Depois de acordado, o jogo roda normalmente.
- **Salas ficam em memória:** se o serviço hibernar, reiniciar ou for redeployado, todas as salas são apagadas. Basta abrir uma sala nova. Nada de cadastro ou histórico é perdido, porque não existe cadastro.
- **Uma instância só:** o `render.yaml` usa 1 instância. Como as salas vivem na memória do processo, não escale para múltiplas instâncias sem trocar o armazenamento de salas por algo compartilhado (ex.: Redis).
- **Sem ping de jogo no servidor:** o servidor já envia o estado 20 vezes por segundo; em conexões ruins o cliente mostra o aviso de reconexão e volta sozinho se o `pid` ainda estiver dentro dos ~25 s de carência.
- **Custo:** o plano Free do Render não cobra cartão. Se quiser evitar a hibernação, um ping periódico em `/healthz` (ex.: UptimeRobot, cron-job.org) mantém o serviço acordado — o Render permite isso no plano grátis, mas não é necessário para jogar.

---

## 🧱 Arquitetura

```
bomberman/
├── server.js          # servidor (HTTP + WebSocket + regras/validação + loop 20 Hz + IA dos bots)
├── public/
│   ├── index.html     # topbar, modais de nome e configurações da sala, menu, lobby, jogo, ajuda e overlay
│   ├── style.css      # tema visual responsivo + HUD lateral no computador + controles de toque
│   ├── game.js        # rede/reconexão, menu e lista de salas, movimento por pixel (com diagonal), render Canvas 2D, áudio OGG (WebAudio), entrada, tela cheia
│   ├── bots/          # arte personalizada de cada nível de bot (bot-facil.svg, bot-medio.svg, bot-dificil.svg)
│   ├── og/            # capa de compartilhamento: bombarena.png (arte nova 1672×941) e bombarena-og.jpg (1200×630 para Open Graph/Twitter)
│   ├── manifest.webmanifest  # PWA: display fullscreen + ícones (Adicionar à Tela de Início)
│   └── icon-192.png, icon-512.png, apple-touch-icon.png
├── sons/              # todo o áudio do jogo (servido em /sons/*.ogg a partir de sons/ogg)
│   ├── ogg/           # 17 efeitos/jingles + bombarena_partida.ogg (OGG Vorbis 44,1 kHz)
│   ├── fontes/        # gerar_sons.py + scores .song (inclui bombarena_partida.song)
│   └── LEIA-ME.md     # tabela de mapeamento, ganhos, loop do jogo_vitoria e integração
├── scripts/
│   └── bump-version.js # incrementa a versão a cada commit (npm run bump)
├── test/
│   └── smoke.js       # teste de fumaça ponta a ponta (WebSocket + HTTP)
├── render.yaml        # Blueprint do Render (plano free)
├── package.json
└── README.md
```

- **Constantes do jogo** ficam em `server.js`: mapa 15×13 casas, `FUSE_MS = 2200`, `FLAME_MS = 480`, `MATCH_TARGET = 3`, intervalo de 5,2 s entre rodadas, carência de reconexão de 25 s (só fora do lobby) e os tempos dos eventos da arena (`WALL_OPEN_START_MS`, `WALL_OPEN_EVERY_MS`, `WALL_WARN_MS = 1000`, `SHRINK_START_MS`, `SHRINK_STEP_MS`, alvo 5×5). O cliente recebe o necessário nos snapshots (inclusive o alvo de vitórias, o `nextIn` e o `event`).
- **Movimento client-side por pixel (humanos):** cada cliente simula o próprio jogador a 60 fps em coordenadas contínuas (centro em px; casa = 48 px, meia caixa = 13 px) — a velocidade é a mesma da grade (`48 / stepMs` px/ms, 145 ms por casa no nível 0). Teclado combina até duas direções num vetor unitário (diagonal normalizada, mesma velocidade total) e o joystick usa 8 setores; avança em micro-passos de até 1,5 px com colisão contra paredes, tijolos e bombas usando o último snapshot. Se um eixo está bloqueado, desliza no outro; no eixo bloqueado para. **Não há auto-alinhamento**: o personagem nunca é puxado para o centro da casa/corredor ao encostar numa parede — fica exatamente onde parou, podendo ficar entre duas casas. O cliente envia `move {seq, x, y, dir}` a cada ~50 ms e também na posição exata de cada curva (mudança entre andar reto e deslizar, ou troca de direção), para o servidor validar o trajeto em linha reta sem cortar cantos; `dir` continua 1–4 para a direção do olhar. Os demais clientes suavizam a posição recebida (interpolação exponencial) e os bots continuam interpolados pela grade.
- **Validação no servidor:** em `move`, o servidor exige `seq` inteiro crescente (o `seq` é ecoado no snapshot mesmo quando o relato é recusado, para o cliente reconciliar), posição dentro dos limites do mapa, distância percorrida compatível com o tempo desde o relato anterior (crédito em `moveTokens`, teto de ~260 ms de velocidade) e amostras a cada 6 px todas em casas ocupáveis (paredes, tijolos, bombas e limites), ignorando bombas sobre a própria posição de origem (dá para sair de cima da própria bomba). Relatos inválidos não mudam a posição; o cliente compara o `seq` do snapshot com o último relato enviado, ignora snapshots atrasados e, se o servidor recusou (diferença > 1,25 px), volta suavemente à posição autoritativa. A coleta de power-up acontece quando a casa do centro muda.
- **Bombas (servidor autoritativo + previsão local):** ao soltar, o cliente envia `move` forçado (posição atual) e `bomb {req}`; o servidor valida na hora (vivo, na rodada, estoque `activeBombs < bombsMax`, casa vazia e sem outra bomba), planta com `explodeAt = now + FUSE_MS`, ecoa `req` na bomba e no `fx drop`, e responde com um snapshot imediato — sem esperar o tick. Se recusar, envia `bombDenied {req}`. O cliente prevê a bomba no instante da soltura (desenho no canvas, colisão, som/anel e cooldown no botão, contando pelo relógio local) e reconcilia pelo `req`: o snapshot confirma (e remove quando explode ou a arena fecha) e o `bombDenied` desfaz a previsão. A explosão, as chamas, a morte e o dano continuam 100% no servidor; o botão só volta a ficar pronto quando o snapshot confirma a explosão. Assim, mesmo com ping alto, a bomba aparece e o cooldown começa a contar imediatamente.
- **Loop do servidor:** tick de 50 ms (20 Hz) por sala: move os bots, processa explosões/chamas, mortes, power-ups, eventos da arena (`updateArenaEvents`), fim de rodada e contagem para a próxima. Os humanos não são movidos pelo loop e as bombas humanas são validadas/plantadas no próprio handler de `bomb`.
- **Salas, visibilidade e espectadores:** cada sala tem `settings {visibility: 'public'|'code'|'private', allowSpectators, allowJoin}` (só o anfitrião altera via `settings`). `join` em sala privada vira pedido pendente (`requestSent` para quem pediu, `joinRequest` + lista `requests` no `room` do anfitrião), resolvido por `joinDecision {id, accept}`; pedidos expiram em 45 s (`REQUEST_TIMEOUT`). `spectate` entra direto em salas públicas/por código com partida em andamento (`spectating` + snapshots, sem ocupar vaga), respeitando `allowSpectators` e o limite de espectadores; em sala privada vira pedido para o anfitrião. Espectador só pode `leave`; ao desligar espectadores, fechar a sala ou voltar ao lobby, ele recebe `kicked` e a conexão é fechada. `GET /api/rooms` devolve `{ok, now, rooms, live}` sem os códigos das salas: `rooms` na ordem públicas com vaga (embaralhadas) → públicas cheias → públicas bloqueadas → privadas; `live` só com partidas públicas em andamento que permitem espectadores.
- **Perfil e nome:** o nome fica em `localStorage` (`bombarena_name`); o cliente envia `rename` ao trocar o nome dentro de uma sala (o servidor atualiza o jogador e reenvia `room`/`state`).
- **Eventos da arena (servidor autoritativo):** `room.events` guarda o próximo horário de abertura de parede e de fechamento, a área atual (`bounds`) e a parede avisada (`warnWall`). Antes de 60 s, 1 s antes de cada abertura o servidor escolhe um pilar interno ainda de pé dentro da área e o guarda em `warnWall`; no horário, `openFixedWall(room, cell)` abre exatamente essa parede, vira casa vazia e emite `fx {k:'unwall', x, y}`. Depois, `nextShrinkStep` usa `peekNextShrink` para fechar um **anel de 1 bloco de cada lado** que ainda pode diminuir (esquerda, direita, cima e baixo, sem repetir as quinas; no último passo só as colunas restantes), a cada `SHRINK_STEP_MS` (10 s por padrão), limpa bombas/chamas/power-ups das casas e mata quem estava nelas com `fx {k:'die', cause:'wall'}` + `fx {k:'shrink', cells, sides}`. O fechamento continua até `ev.shrinkDone`.
- **Snapshot:** `{ t:'state', phase, round, target, map, players, bombs, flames, powerups, winnerId, championId, nextIn, event, fx }`; `event` (só em `playing`) traz `{ shrinking, done, wallIn, shrinkIn, opened, w, h, targetW, targetH, bounds, nextSides, openingWall, shrinkStartMs, shrinkStepMs, shrinkPreviewMs, wallWarnMs }`. O HUD usa `wallIn`/`shrinkIn` para a contagem regressiva; o canvas usa `openingWall {x, y, in}` para o tremor/poeira da parede que vai sumir e `nextSides`/`bounds`/`shrinkIn`/`shrinkPreviewMs` para desenhar o anel que vai fechar **somente quando falta até 10 s para o fechamento** (relógio local), ficando cada vez mais vermelho até fechar. Cada jogador traz `{ id, name, color, bot, conn, score, alive, inRound, cx, cy, nx, ny, prog, step, x, y, dir, seq, bombs, active, range, speed }` (com `x`/`y` contínuos em px e o último `seq` processado); cada bomba traz `{x, y, left, range, owner, req?}` (`left` em ms restantes, usado pelo escurecimento do botão de bomba; `req` ecoa o pedido do cliente que a plantou). Eventos pontuais (bomba plantada com `req`, explosão, tijolo, morte, power-up, `unwall`, `shrink` etc.) viajam em `fx` e são consumidos uma única vez pelo cliente para animações e sons; o `fx drop` com o mesmo `req` de uma bomba prevista não toca o som duas vezes.
- **Fases da sala:** `lobby` → `playing` → `roundEnd` (5,2 s) → … → `matchEnd`; o anfitrião inicia (`start`), pede revanche (`rematch`) ou volta ao lobby (`toLobby`). **Desconexão no lobby** remove o jogador na hora (`removePlayer`), libera a vaga e passa o anfitrião para o próximo, se preciso; fora do lobby, `handleClose` mantém a vaga por até 25 s para reconexão pelo mesmo `pid`.
- **IA dos bots:** `BOT_LEVELS` define **Fácil**, **Médio** e **Difícil** (rótulo, fator de velocidade do passo — Fácil 1,06×, Médio 1×, Difícil 0,9× —, chance e intervalo de bombas, chance de vacilo na fuga e peso de perseguição). Todos usam mapa de perigo por casa (bombas + chamas ativas), busca em largura para fuga segura antes de plantar, navegação até power-ups/tijolos adjacentes/inimigos; o nível fica em `p.botLevel` e viaja em `roomInfo`/`snapshot` como `botLevel`. `addBot {slot?, difficulty?}` (o anfitrião escolhe a vaga e o nível; sem `difficulty` cai em `medium`; vaga ocupada retorna erro).

### Mensagens WebSocket (resumo)

Cliente → servidor: `create {name, pid, settings?}`, `join` (também usado para reconectar com o mesmo `pid`), `spectate`, `leave`, `addBot {slot?, difficulty?}`, `removeBot`, `start`, `rematch`, `toLobby`, `move {seq, x, y, dir}`, `bomb {req?}` (o cliente envia ao **soltar** o botão/tecla; `req` identifica a previsão local), `rename {name}`, `settings {settings:{visibility?, allowSpectators?, allowJoin?}}`, `joinDecision {id, accept}`, `ping`.

Servidor → cliente: `joined`, `spectating`, `room`, `state`, `bombDenied {req}`, `joinRequest`, `requestSent`, `kicked {code, msg}`, `left`, `pong`, `error {msg, code?}`.

Áudio: os arquivos OGG ficam em `bomberman/sons/ogg/` e são servidos estaticamente em `/sons/*.ogg` (MIME `audio/ogg`, cache de 1 dia); `public/` não guarda cópia dos sons. O cliente decodifica todos uma vez com `fetch` + `AudioContext.decodeAudioData` (contexto criado suspenso e retomado no primeiro gesto); efeitos e jingles usam `AudioBufferSourceNode` com os ganhos relativos de `sons/LEIA-ME.md`, e música/vitória usam `loop = true` com fade curto ao parar.

Direções: `1` cima, `2` baixo, `3` esquerda, `4` direita. Códigos de erro: `NO_ROOM`, `FULL`, `JOIN_BLOCKED`, `DENIED`, `REQUEST_TIMEOUT`, `WATCH_OFF`, `NOT_LIVE`, `WATCH_FULL`, `ROOM_CLOSED` (fatais para o cliente, que volta ao menu com a mensagem) e `kicked` com `WATCH_OFF`, `ROOM_CLOSED` ou `TO_LOBBY` para espectadores. Ao reconectar (`join` com `pid` existente) ou iniciar uma rodada, o servidor zera o `seq` do jogador (`p.moveSeq = 0`) para o cliente recomeçar a numeração.

Endpoints HTTP: `GET /` (cliente), `GET /healthz` (`{ok, rooms, players, spectators, version, commit, clientMove, pixelMove}`) e `GET /api/rooms` (lista de salas e transmissões ao vivo, sem códigos).

---

## 🧪 Testes

`npm test` executa `test/smoke.js`, que cobre:

- HTTP (`/`, `/api/rooms`, `/healthz` com `ok`, `version`, `clientMove`, `pixelMove` e `spectators`), manifest PWA (`application/manifest+json`, `display: "fullscreen"`, ícones PNG e `apple-touch-icon`), criação de sala, entrada por código, apelido, anfitrião e slots;
- **movimento por pixel** via `move {seq, x, y, dir}`: meia casa e parada entre casas, chegada ao centro, recusa de parede e de teleporte/salto acima da velocidade sem alterar a posição, retomada após recusa, toque curto, bomba no spawn, explosão, alcance, morte e eventos `fx`;
- **v1.3.1 (hotfix):** bomba validada/plantada pelo servidor na hora (`bomb {req}` → snapshot imediato com `req` na bomba e no `fx drop`; recusa via `bombDenied {req}`), previsão local no cliente (desenho, colisão, som/anel e cooldown imediatos, reconciliados pelo snapshot/`bombDenied`), nova arte da capa em `/og/bombarena.png` (1672×941) e `/og/bombarena-og.jpg` (1200×630) com `?v=2` nas metatags OG/Twitter, `?v=12`;
- **v1.3.0:** tags Open Graph/Twitter com a capa (`/og/bombarena-og.jpg` servida como `image/jpeg` e `/og/bombarena.png`), artes dos bots (`/bots/bot-*.svg`), volume da música 0.25, `E` removida de `BOMB_KEYS`, CSS sem seleção no texto de plantar bomba, seletor de bot e modal de saída no HTML, `?v=11`;
- bomba com previsão local: confirmação imediata do servidor com `req` e `left` cheio, `fx drop` com o mesmo `req` e `bombDenied {req}` quando não há bomba pronta;
- bots por vaga e dificuldade: `addBot {slot, difficulty}` (Difícil numa vaga explícita, Médio como fallback, Fácil em outra vaga), recusa de vaga ocupada, `removeBot`, bloqueio para não-anfitrião, `botLevel` no snapshot e passo do Difícil mais rápido (131 ms) e do Fácil mais lento (154 ms) que o humano (145 ms);
- bots se movimentando sozinhos e estado consistente;
- reconexão com o mesmo `pid` mantendo placar e fase;
- partida completa até 3 vitórias, bloqueio de `rematch` para não-anfitrião, revanche zerando placar;
- sala cheia (5ª pessoa), saída no meio da rodada, entrada no meio da partida (espera a próxima rodada);
- **lobby:** desconectar (jogador comum e anfitrião) libera a vaga na hora, sem carência, e outra pessoa já ocupa o lugar;
- **eventos da arena** (com tempos encurtados por variáveis `ARENA_*` em um servidor extra): jogadores andando por pixel até o centro, parede fixa removida (`unwall`), anel fechado de 1 bloco por lado virando parede (`shrink`, 44 casas sem repetir quinas), jogador parado fora do centro esmagado (`die` com `cause:'wall'`), área final exatamente 5×5 no centro e sobreviventes intactos;
- **configurações da sala:** visibilidade (pública/código/privada), só o anfitrião altera, pedido de entrada em sala privada com `requestSent`/`joinRequest`/`requests` (inclusive o `id` para aprovar pela tela), recusa (`DENIED`), aceite, bloqueio de entrada (`JOIN_BLOCKED`) e `rename`;
- **espectadores:** `spectate` só com partida em andamento, id `spec-N`, não ocupa vaga, ações ignoradas, saída, sala privada via pedido, remoção com `WATCH_OFF`/`ROOM_CLOSED` fechando a conexão e `healthz.spectators` zerado;
- **`/api/rooms`:** códigos ocultos, ordem públicas com vaga (aleatórias) → cheias → bloqueadas → privadas, itens de “Ao vivo” só de partidas públicas com espectadores e campos esperados;
- sala inexistente retornando erro amigável e servidor estável ao final.

---

## 💡 Dicas para as partidas

- **Armadilhas:** deixe uma bomba num corredor e outra na saída; a reação em cadeia pega quem achou que estava longe.
- **Bots:** são bons de sobrevivência, mas dá para usar as explosões deles contra eles mesmos.
- **Revanche:** ao fim de uma partida o placar é zerado e o mapa muda a cada rodada — vale a pena pedir revanche para equilibrar.
- **Sem pressa:** a bomba leva ~2,2 s para explodir; atravesse a casa que vai pegar fogo antes de ela explodir e espere do lado de fora do alcance.
