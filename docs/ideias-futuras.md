# Ideias futuras (backlog) — Bombarena

> **Nada aqui está implementado nem faz parte do contrato de nenhum mapa.** Este documento é só um depósito de ideias em aberto, sem código, sem constantes e sem testes. Quando uma ideia for aprovada, ela ganha especificação própria (no doc do mapa ou em doc dedicado) antes de virar código.

---

## "Solzinho" — bomba de parada temporal

> ⚠️ **Ideia futura, sem código, sem constantes e sem testes.** É uma ideia independente: **não está ligada às borboletas** nem a nenhuma trapaça de cenário. Foi pensada originalmente para **Campos Gramados**, mas não está acoplada à Rajada de Vento (`meadow-gust`) nem a nenhum evento existente; se um dia for aprovada, deve virar um evento próprio, com regras próprias. Não implementar junto com a arte.

- **Conceito:** o **solzinho** é uma bomba especial que fica no chão para o jogador pegar (como um item). O plantio segue a mesma pegada do NUKE: o jogador segura o botão de bomba pelo mesmo tempo de carga do NUKE para plantá-lo. Depois de plantado, o solzinho **explode mais rápido que a bomba padrão** e tem o **mesmo raio do NUKE**. Na explosão, ele **para o tempo apenas na área do seu raio** e deixa essa área com **saturação 0 por 3 s**.
- **Parada temporal (regra de jogo):** o tempo para somente dentro da área; fora dela a rodada continua normal. Para bombas e NUKEs de jogadores que não foram pegos:
  - plantados **dentro** da área parada: o pavio só começa a contar quando o efeito terminar;
  - plantados **fora**, mas com raio de explosão que alcança a área parada: a explosão acontece no instante em que o tempo volta ao normal.
- **Experiência de quem é pego:** os jogadores que estão no raio no instante da explosão veem a arena **sumindo e reduzindo à área específica** da explosão, com o fundo também em **saturação 0** (preto e branco). Durante os 3 s, essa visão fica **congelada**: não recebem atualizações visuais mesmo que outro jogador entre na área ou que algo aconteça. Quem não foi pego continua vendo a arena normal e animada; quem entrar depois não recebe o efeito.
- **Em aberto (ainda não decidido):** como e com que frequência o solzinho aparece no mapa, se expira quando ninguém pega, o pavio exato depois de plantado, se a explosão fere/mata quem está no raio (e como fica a visão congelada nesse caso), se o jogador pego pode agir/morrer durante o efeito, o que exatamente congela dentro da área (movimento, chamas, power-ups, Rajada de Vento, fechamento em anéis) e o comportamento dos bots (pegar, fugir, lidar com o tempo parado). Também faltam os sons e o feedback de HUD (carga/plantio).
- **Pré-requisitos se um dia for aprovado:** `event.kind` próprio em `shared/maps.js` (sem acoplar a `meadow-gust`), cronograma em `shared/rules.js`, lógica no servidor (`src/server/arena-events.js` + uso/fuga pelos bots), snapshot/`fx` com centro, raio, duração e a lista de jogadores pegos no instante da explosão, renderização no cliente (quadro congelado recortado/ampliado da área e `grayscale(1)` na arena e no fundo), testes e atualização de docs. **Nada disso existe hoje.**
