# Instruções para agentes de IA — Bombarena

Objetivo: entregar cada pedido do usuário **correto, verificado in-game e no menor tempo possível**. Velocidade vem de não desperdiçar passos — nunca de pular a verificação.

## Ritmo: rápido e direto

- **Não perguntar o que dá para descobrir no código.** Se o pedido é claro, começar a executar na hora (sem plano longo nem confirmação).
- **Ler só o necessário:** `grep` para localizar o trecho, depois `read` apenas da região relevante. Não reler arquivos inteiros nem o `README.md` todo — ele só é referência sob demanda.
- **Paralelizar:** disparar em uma mesma leva todas as leituras, buscas e edições independentes.
- **Agrupar:** fazer todas as edições relacionadas antes de testar; não rodar a mesma suíte entre edições intermediárias.
- **Alteração mínima:** mexer só no que o pedido exige, no estilo do código ao redor. Sem refatorações, renomeações, reformatações ou "melhorias" não pedidas.
- **Reutilizar o servidor:** checar antes se já há servidor nas portas `3000`/`3999` e reaproveitá-lo; senão subir o servidor real uma vez por tarefa (em background) e reutilizá-lo em todas as verificações daquela tarefa.
- **Sem repetição:** um teste automatizado + uma rodada de verificação in-game por mudança; só repetir o que falhou.
- **Falha de baseline não é sua:** se um teste falhar, verificar se já falhava antes da mudança (ex.: rodar em `git stash` ou comparar com o commit anterior). Se for pré-existente, registrar no relato e seguir — não consertar o que não foi pedido.

## Teste obrigatório in-game

Nada está concluído só porque `npm test` passou. Antes de finalizar, a mudança **DEVE** ser exercitada no jogo real, no navegador (ferramentas de navegador disponíveis na sessão).

1. **Testes automatizados:** `node test/smoke.js` (porta `3999`). Se já falhar no baseline, registrar a falha e validar a mudança com um teste direcionado + in-game.
2. **Servidor real:** `node server.js` (porta `3000`, `http://localhost:3000`) e abrir no navegador.
3. **Dentro da partida**, não só no lobby/HTML/CSS: criar sala → adicionar bots se preciso → iniciar → executar a ação alterada e conferir comportamento, snapshot/estado, animação, som, HUD e console. Confirmar que o problema relatado sumiu e que o fluxo vizinho não quebrou.
   - **Receita da UI:** modal de apelido (primeira visita, não dá para pular) → **Criar Sala** → escolher tipo (**Pública**/**Código**/**Privada**) → **Criar sala** → no lobby, clicar numa **vaga livre** e escolher o bot → **▶ Iniciar partida**. No lobby, **⚙ Configurações da sala** ajusta mapa/tempo/permissões (só anfitrião).
4. **Mudanças visuais (HUD, botões, layout):** verificar em **desktop**, **celular em retrato** e **celular em paisagem** (onde bugs de posição aparecem). Conferir sobreposição com a arena, corte de texto, botões fora da tela, áreas de toque e legibilidade. Capturar screenshots das evidências.
5. **Regras, rede ou servidor:** validar no cliente in-game que previsão local, snapshots, avisos e efeitos visuais/sonoros refletem a mudança.
6. **Nunca** usar só teste estático/regex como prova de UI.
7. Se o ambiente impedir o teste in-game (ex.: navegador indisponível), dizer explicitamente, listar o que ficou sem verificação e **não** afirmar que está pronta/testada.

## Relato final (curto)

- Testes automatizados executados e resultado.
- O que foi verificado in-game (cenários, telas, viewports).
- Limitações de verificação, se houver.

## UI — abas e seletores

- Ao criar ou refazer qualquer aba, chip ou seletor de opção da UI, siga `docs/guia-estilo-abas-ui.md` (linguagem visual, famílias A–D, tokens, estados, acessibilidade e checklist). Nestas áreas novas, o foco é widescreen e ultrawide; mobile fica de fora enquanto não for pedido.

## Ambiente local

- Projeto em `bomberman/` (Node + WebSocket + Canvas; roda direto com `node server.js`). O cliente é fonte em `src/client/*.js` e `public/game.js` é **gerado** por `npm run build:client` — nunca edite `public/game.js` à mão. Servidor em módulos `src/server/` com `server.js` de fachada; personagens em `shared/characters.js` + `src/server/characters/` (veja `docs/arquitetura.md` e `docs/como-estender.md`).
- `node`/`npm` fora do `PATH`? Usar o caminho completo: `C:\Users\Usuario\AppData\Local\Programs\nodejs\node.exe`.
- Portas: testes `3999`, jogo `3000`.
- Navegador: usar as ferramentas de navegador disponíveis na sessão para abrir, interagir, ler console e tirar screenshots. Se não houver nenhuma, aplicar a regra 7 e dizer isso no relato.
