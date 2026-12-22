# 💣 Bombarena — Bomberman multiplayer (2 a 4 jogadores)

Um Bomberman **multiplayer online** que roda inteiro no navegador: você cria uma sala, manda o link para os amigos (ou adiciona bots) e joga de 2 a 4 jogadores, sem instalar nada e sem criar conta. Feito para partidas rápidas entre amigos — hospedagem gratuita no **Render**.

- **Servidor autoritativo nas regras** (bombas, chamas, power-ups, placar) em Node.js + WebSocket (`ws`) — sem build step, sem banco de dados. A **movimentação dos jogadores humanos é feita no cliente** (simulada a 60 fps) e validada pelo servidor; os bots são simulados no servidor.
- **Cliente** em HTML/CSS/Canvas 2D puro, visual e sons procedurais (nenhum asset externo).
- **Salas por código/link** (código de 4 caracteres, até 4 jogadores por sala).
- **Bots** com IA própria (desviam de bombas e chamas, buscam power-ups, quebram tijolos e cercam inimigos).
- **Reconexão**: se a internet cair durante a partida, dá para voltar à mesma partida em até ~25 s. Na sala de espera (lobby), sair ou desconectar libera a vaga na hora.
- **Eventos da arena**: depois de 30 s as paredes fixas começam a sumir; a partir de 60 s a arena fecha pelas bordas até sobrar um quadrado central de 5×5.
- **Convite por link** (`/?sala=XXXX`): a tela já vem com o código e só pede o apelido, com botões para voltar ao início ou criar a própria sala.
- **Sair da partida** a qualquer momento pelo botão **🚪 Sair** na barra superior.
- **Celular e telas pequenas**: layout responsivo (HUD maior, arena ocupando a altura disponível, direcional e bomba nas laterais em paisagem).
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
  - a partir de **30 s**, uma parede fixa interna (pilar de pedra) some a cada **2,5 s** — abre novas rotas e pode esconder quem está atrás dela;
  - a partir de **60 s**, a área jogável começa a **fechar pelas bordas**, uma coluna/linha inteira a cada **1,6 s** (alternando esquerda, direita, cima e baixo), até sobrar só o quadrado central de **5×5** (colunas 5–9 × linhas 4–8);
  - casas fechadas viram parede de pedra na hora: bombas, chamas e power-ups são limpos e **quem estiver nelas é esmagado** (a morte conta como normal);
  - o HUD mostra a contagem até a próxima parede sumir e até a arena começar a fechar.
- Último jogador vivo vence a rodada e ganha 1 ponto. **Primeiro a 3 vitórias vence a partida.**
- No fim da partida, o anfitrião escolhe **Jogar de novo** (revanche, zera o placar) ou **Voltar ao lobby**. Quem não é anfitrião pode **Sair da sala**.

### Controles

| Ação | Teclado | Celular |
| --- | --- | --- |
| Andar | Setas ou `W` `A` `S` `D` | Direcional na tela |
| Plantar bomba | `Espaço`, `Enter` ou `E` | Botão 💣 |
| Fechar ajuda | `Esc` | Botão ✕ |

Um toque rápido na direção já move uma casa; segurando, o personagem anda continuamente.

### Jogando com um amigo

1. Abra o site e crie uma sala (escolha seu apelido). Você vira o **anfitrião**.
2. Clique em **🔗 Copiar link do convite** e mande o link para o amigo (ou só o código de 4 letras).
3. Seu amigo abre o link: a tela de convite já mostra o código da sala (sem campo de código nem card de criar sala), ele digita o apelido e clica em **Entrar na sala**. Os botões **← Voltar ao início** e **➕ Criar minha sala** levam ao menu completo, se ele preferir.
4. Com 2 jogadores ou mais, o anfitrião clica em **▶ Iniciar partida**. Quem chegar com a partida em andamento entra na próxima rodada.
5. Quer treinar ou completar a sala? Use **🤖 Adicionar bot** (o anfitrião pode remover bots antes de começar).
6. Para sair a qualquer momento, use **🚪 Sair** na barra superior (no lobby, a vaga é liberada na hora; na partida, os outros continuam e você pode reconectar em até ~25 s pelo mesmo link).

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
| `ARENA_SHRINK_STEP_MS` | `1600` | Intervalo entre cada faixa fechada (coluna/linha). |

As variáveis `ARENA_*` são úteis para testes rápidos dos eventos (ex.: `ARENA_WALL_START_MS=150`).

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

**Versão a cada commit:** a marca no topo mostra a versão (`v1.1.0`) e o commit publicado. Antes de commitar uma alteração, rode `npm run bump` para incrementar o patch em `package.json`/`package-lock.json` e no fallback do HTML; o servidor lê a versão do `package.json` e a expõe em `/healthz` (`version`, `commit` do Render, `clientMove`).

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
│   ├── index.html     # telas de menu (com modo convite), lobby, jogo, ajuda e overlay
│   ├── style.css      # tema visual responsivo + controles de toque
│   └── game.js        # rede/reconexão, lobby, render Canvas 2D, sons WebAudio, entrada
├── scripts/
│   └── bump-version.js # incrementa a versão a cada commit (npm run bump)
├── test/
│   └── smoke.js       # teste de fumaça ponta a ponta (WebSocket + HTTP)
├── render.yaml        # Blueprint do Render (plano free)
├── package.json
└── README.md
```

- **Constantes do jogo** ficam em `server.js`: mapa 15×13 casas, `FUSE_MS = 2200`, `FLAME_MS = 480`, `MATCH_TARGET = 3`, intervalo de 5,2 s entre rodadas, carência de reconexão de 25 s (só fora do lobby) e os tempos dos eventos da arena (`WALL_OPEN_START_MS`, `WALL_OPEN_EVERY_MS`, `SHRINK_START_MS`, `SHRINK_STEP_MS`, alvo 5×5). O cliente recebe o necessário nos snapshots (inclusive o alvo de vitórias, o `nextIn` e o `event`).
- **Movimento client-side (humanos):** cada cliente simula o próprio jogador a 60 fps — avança `prog` em ms, decide os passos a partir do teclado/D-pad (segurando anda continuamente; toque rápido tem buffer de 160 ms) e colide com paredes, tijolos e bombas usando o último snapshot. O cliente envia `move {seq, cx, cy, nx, ny, prog, dir}` sempre que muda de casa/alvo (início de passo, chegada, parada) e a cada ~50 ms durante o passo, e desenha o próprio jogador direto da simulação local (sem esperar o servidor).
- **Validação no servidor:** em `move`, o servidor confere `seq` crescente, continuidade (a origem precisa ser a casa atual do servidor ou o alvo do passo anterior), casa livre, vizinhança de 1 casa, direção coerente e ausência de bomba no alvo; aplica a chegada (coleta power-up) e mantém a posição autoritativa. Relatos inválidos são recusados sem mudar a posição, mas o `seq` é ecoado no snapshot para o cliente reconciliar: snapshots com `seq` anterior ao último relato enviado são ignorados para posição e, quando o servidor recusa um passo, o cliente volta à posição dele. Os demais clientes interpolam o movimento a partir dos snapshots.
- **Loop do servidor:** tick de 50 ms (20 Hz) por sala: aplica bombas, move os bots, explosões/chamas, mortes, power-ups, eventos da arena (`updateArenaEvents`), fim de rodada e contagem para a próxima. Os humanos não são movidos pelo loop.
- **Eventos da arena (servidor autoritativo):** `room.events` guarda o próximo horário de abertura de parede e de fechamento, a área atual (`bounds`) e o lado da vez. Antes de 60 s, `openFixedWall` sorteia um pilar interno ainda de pé dentro da área, vira casa vazia e emite `fx {k:'unwall', x, y}`. Depois, `nextShrinkStep` fecha uma coluna/linha inteira da borda (ciclo esquerda → direita → cima → baixo, pulando lados já no alvo 5×5), limpa bombas/chamas/power-ups das casas e mata quem estava nelas com `fx {k:'die', cause:'wall'}` + `fx {k:'shrink', cells}`. O fechamento continua até `ev.shrinkDone`.
- **Snapshot:** `{ t:'state', phase, round, map, players, bombs, flames, powerups, winnerId, championId, nextIn, event, fx }`; `event` (só em `playing`) traz `{ shrinking, done, wallIn, shrinkIn, opened, w, h, targetW, targetH }`, usado pelo HUD para a contagem regressiva. Cada jogador traz `{ id, name, color, bot, conn, score, alive, inRound, cx, cy, nx, ny, prog, step, dir, seq, bombs, active, range, speed }`. Eventos pontuais (bomba plantada, explosão, tijolo, morte, power-up, `unwall`, `shrink` etc.) viajam em `fx` e são consumidos uma única vez pelo cliente para animações e sons.
- **Fases da sala:** `lobby` → `playing` → `roundEnd` (5,2 s) → … → `matchEnd`; o anfitrião inicia (`start`), pede revanche (`rematch`) ou volta ao lobby (`toLobby`). **Desconexão no lobby** remove o jogador na hora (`removePlayer`), libera a vaga e passa o anfitrião para o próximo, se preciso; fora do lobby, `handleClose` mantém a vaga por até 25 s para reconexão pelo mesmo `pid`.
- **IA dos bots:** mapa de perigo por casa (bombas + chamas ativas), busca em largura para achar rota de fuga antes de plantar bomba, navegação até power-ups, tijolos adjacentes e inimigos.

### Mensagens WebSocket (resumo)

Cliente → servidor: `create`, `join` (também usado para reconectar com o mesmo `pid`), `leave`, `addBot`, `removeBot`, `start`, `rematch`, `toLobby`, `move {seq, cx, cy, nx, ny, prog, dir}`, `bomb`, `ping`.

Servidor → cliente: `joined`, `room`, `state`, `error {msg, code?}`.

Direções: `1` cima, `2` baixo, `3` esquerda, `4` direita. Códigos de erro fatais para o cliente: `NO_ROOM` (sala não encontrada) e `FULL` (sala cheia). Ao reconectar (`join` com `pid` existente) ou iniciar uma rodada, o servidor zera o `seq` do jogador (`p.moveSeq = 0`) para o cliente recomeçar a numeração.

---

## 🧪 Testes

`npm test` executa `test/smoke.js`, que cobre:

- HTTP (`/`, `/healthz` com `ok`, `version` e `clientMove`), criação de sala, entrada por código, apelido, anfitrião e slots;
- movimento client-side via `move` (início do passo, progresso, chegada/parada), recusa de parede e teleporte sem alterar a posição, retomada após recusa, passo único de uma casa, bomba, explosão, alcance, morte e eventos `fx`;
- bots se movimentando sozinhos e estado consistente;
- reconexão com o mesmo `pid` mantendo placar e fase;
- partida completa até 3 vitórias, bloqueio de `rematch` para não-anfitrião, revanche zerando placar;
- sala cheia (5ª pessoa), saída no meio da rodada, entrada no meio da partida (espera a próxima rodada);
- **lobby:** desconectar (jogador comum e anfitrião) libera a vaga na hora, sem carência, e outra pessoa já ocupa o lugar;
- **eventos da arena** (com tempos encurtados por variáveis `ARENA_*` em um servidor extra): parede fixa removida (`unwall`), faixa fechada virando parede (`shrink`), jogador parado fora do centro esmagado (`die` com `cause:'wall'`), área final exatamente 5×5 no centro e sobreviventes intactos;
- sala inexistente retornando erro amigável e servidor estável ao final.

---

## 💡 Dicas para as partidas

- **Armadilhas:** deixe uma bomba num corredor e outra na saída; a reação em cadeia pega quem achou que estava longe.
- **Bots:** são bons de sobrevivência, mas dá para usar as explosões deles contra eles mesmos.
- **Revanche:** ao fim de uma partida o placar é zerado e o mapa muda a cada rodada — vale a pena pedir revanche para equilibrar.
- **Sem pressa:** a bomba leva ~2,2 s para explodir; atravesse a casa que vai pegar fogo antes de ela explodir e espere do lado de fora do alcance.
