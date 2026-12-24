# Instruções obrigatórias para agentes de IA — Bombarena

## SEMPRE testar as implementações in-game

Nenhuma alteração pode ser considerada concluída apenas porque os testes automatizados ou estáticos passaram. Antes de finalizar qualquer tarefa, a IA **DEVE** testar a implementação **dentro do jogo rodando de verdade**, no navegador.

### Fluxo mínimo obrigatório

1. **Rodar os testes automatizados** do projeto (`npm test` ou `node test/smoke.js`).
2. **Subir o servidor real** (`npm start` ou `node server.js`) e abrir o jogo no navegador (por padrão, `http://localhost:3000`).
3. **Jogar/verificar o fluxo afetado dentro da partida**, não só no lobby ou por inspeção de HTML/CSS:
   - criar sala, adicionar bots se necessário e iniciar a partida;
   - executar a ação alterada e conferir comportamento, estado do servidor/snapshot, animação, som, HUD e console do navegador;
   - confirmar que a correção realmente resolve o problema relatado e que não quebrou os fluxos vizinhos.
4. **Para qualquer mudança visual, de HUD, botões ou layout**, testar em viewports reais:
   - desktop;
   - celular em retrato;
   - celular em paisagem (deitado), que é onde bugs de posicionamento costumam aparecer.
   Conferir sobreposição com a arena, corte de texto, botões fora da tela, áreas de toque e legibilidade.
5. **Para mudanças de regras, rede ou servidor**, validar também no cliente in-game que a previsão local, os snapshots, os avisos e os efeitos visuais/sonoros refletem a mudança.
6. **Não usar apenas testes estáticos/regex como prova de UI.** Eles não detectam botão flutuando sobre a arena, layout quebrado, overflow ou interação ruim.
7. Se não for possível testar in-game no ambiente (ex.: navegador indisponível), **dizer isso explicitamente**, listar o que ficou sem verificação e **não afirmar que a tarefa está pronta/testada**.

### Relato final

Ao terminar, informar de forma curta:
- quais testes automatizados foram executados e o resultado;
- o que foi verificado in-game (cenários, telas e viewports testados);
- qualquer limitação de verificação encontrada.

### Observações do ambiente local

- O projeto Bombarena fica em `bomberman/`.
- Os testes automatizados (`test/smoke.js`) usam a porta `3999`.
- Se `npm`/`node` não estiverem no `PATH` desta máquina, o executável fica em `C:\Users\Usuario\AppData\Local\Programs\nodejs\node.exe` (use o caminho completo para rodar `node server.js` e `node test/smoke.js`).
- Use as ferramentas de navegador disponíveis (por exemplo, a skill `browser` do OpenCode) para abrir, interagir e tirar screenshots do jogo real.
