# Fundos de personagem — padrão obrigatório

Cada personagem do Bombarena tem **3 planos de fundo próprios**, um para cada
superfície de UI onde ele aparece. Os fundos são declarados no manifesto
(`shared/characters.js`, campo `backgrounds`) e são **cobrados para todo
personagem novo** por `npm run check:characters` e pelo E2E de personagem novo
(`npm run test:character`).

## As 3 superfícies

| Slot (`backgrounds.<slot>`) | Onde aparece | Arquivo canônico (relativo a `public/`) | Canvas (`viewBox`) |
|---|---|---|---|
| `selecao` | Card de seleção de personagem (modal "Escolha quem entra na arena", `#charPickGrid .char-pick-opt`) | `chars/bg/<id>-selecao.svg` | `320 × 400` |
| `lobby` | Card "Seu personagem / Trocar personagem" no lobby (`#charPicker`, `.char-current`) | `chars/bg/<id>-lobby.svg` | `480 × 208` |
| `jogador` | Card do jogador no lobby (`.slot.filled`, barra de cor + avatar + apelido + coroa + alça) | `chars/bg/<id>-jogador.svg` | `640 × 100` |

## Contrato técnico (validado por script)

- `width`/`height` iguais ao canvas da tabela e `viewBox="0 0 W H"`.
- SVG autocontido: `role="img"` e `aria-label` em português; sem `<script>`,
  `<image>`, `<foreignObject>`, `xlink:href`, URLs externas, fontes externas e
  sem `<text>` (o texto é sempre HTML/CSS).
- Caminhos canônicos derivados do `id`; nenhum caminho pode ser compartilhado
  entre personagens. Arquivo faltando, fora do padrão ou órfão em
  `public/chars/bg/` faz `check:characters` falhar (única exceção permitida na
  pasta é o CSS padrão `chars/bg/fundos-personagem.css`).
- `assetPathsOf(def)` inclui `backgrounds.<slot>` e `validateCharacter(def)`
  rejeita personagem sem os 3 fundos, com caminho errado ou com o mesmo fundo
  repetido em duas superfícies.

## Como o fundo é aplicado

1. O manifesto declara `backgrounds` e o `build:client` gera `CHARS[id].backgrounds`
   + o helper `charBgUrl(id, slot)` dentro de `public/game.js` (fonte única:
   alterar o manifesto e rodar `npm run build:client`).
2. O cliente injeta `--char-bg: url("<svg do slot>")` em cada componente
   (card de seleção, `#charPicker` e card do jogador) — nenhum personagem
   precisa de CSS próprio.
3. `public/chars/bg/fundos-personagem.css` (carregado depois de `style.css`)
   cria a camada de fundo uniforme (`::before`/`::after`) atrás do conteúdo,
   com `center / cover`, estados (ativo, hover, bloqueado, arrastando) e
   recorte pelos cantos arredondados.

## Direção de arte (o que o SVG deve respeitar)

- O SVG é a camada de fundo **completa**: base escura + gradientes + arte
  decorativa. Não desenhar avatar, textos, botões, bordas/molduras nem
  elementos de estado (check, cadeado, coroa, barra de cor).
- Identidade do personagem: mesma paleta e mesmos motivos nos 3 fundos,
  imediatamente distinguível dos outros personagens na grade de seleção.
- Legibilidade acima de tudo: as zonas de conteúdo ficam escuras e calmas
  (detalhes discretos, sem elementos claros/brilhantes atrás de texto). A arte
  mais forte fica nas bordas, cantos, áreas vazias e como brilho suave atrás
  do avatar.
- Os SVGs são desenhados para `background-size: cover`; manter os motivos
  principais longe das bordas extremas para sobreviver a cortes em telas
  estreitas/largas.

### Zonas seguras por superfície

- **selecao (320×400)**: conteúdo centralizado — avatar em x≈108–212, y≈20–124;
  nome/função/descrição em y≈134–240 (x≈20–300). Manter escura a faixa central
  x≈45–275, y≈128–255; selo de check no canto superior direito (x≈275–315,
  y≈0–30).
- **lobby (480×208)**: avatar em x≈18–102, y≈62–146; texto em x≈105–360; botão
  de ação à direita (x≈355–466) ou na faixa inferior inteira (y≈146–200) em
  telas estreitas. Arte mais forte na borda esquerda/atrás do avatar, topo,
  lado direito e cantos.
- **jogador (640×100)**: barra de cor de 4px na borda esquerda (CSS); avatar em
  x≈18–64, y≈27–73; apelido/coroa em x≈70–310; alça de arrastar em x≈595–628.
  Manter escura a região do apelido; arte mais forte na metade direita e atrás
  do avatar.

## Personagem novo — checklist

- [ ] Criar os 3 SVGs em `public/chars/bg/<id>-{selecao,lobby,jogador}.svg`
      nos canvases canônicos e com as zonas seguras respeitadas.
- [ ] Declarar `backgrounds: { selecao, lobby, jogador }` no manifesto.
- [ ] Rodar `npm run build:client` (gera `CHARS`/`charBgUrl`).
- [ ] Rodar `npm run check:characters` (valida manifesto, assets, órfãos,
      dimensões, paridade com o cliente e o canário de personagem novo).
- [ ] Rodar `npm run test:character` e verificar in-game as 3 superfícies.
