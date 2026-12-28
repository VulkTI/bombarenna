# Update log — Bombarena (V1.1.0 → V1.8.0)

Escopo: branch `main`, do primeiro ao último commit com número de versão (V1.1.0 até V1.8.0, lançamento final com Campos Gramados liberado), contando apenas versões finais. Commits sem número de versão e snapshots de desenvolvimento foram ignorados. Cada versão mostra o que mudou em relação à versão final anterior; os três snapshots da V1.6.0 estão consolidados na entrada V1.6.0.

## V1.1.0 — 22/12/2026

- **Eventos da arena:** a partir de 30 s, uma parede fixa interna começa a sumir a cada 2,5 s; a partir de 60 s, a arena fecha pelas bordas (uma coluna/linha inteira a cada 1,6 s) até sobrar o quadrado central 5×5. Quem for pego na área fechada é esmagado, e o HUD mostra a contagem até cada evento.
- **Convite direto por link:** `/?sala=XXXX` abre a tela já com o código da sala e só pede o apelido, com atalhos para voltar ao início ou criar a própria sala.
- **Sair da partida:** botão **🚪 Sair** na barra superior.
- **Layout responsivo:** HUD maior no celular, arena ocupando a altura disponível e direcional/botão nas laterais em modo paisagem.
- **Versão visível** no topo da página. No lobby, sair ou desconectar libera a vaga na hora.

## V1.2.0 — 22/12/2026

- **Movimento por pixel:** o personagem anda livremente e para onde você soltar, inclusive entre duas casas.
- **Apelido na primeira visita:** modal obrigatório de nome (salvo no navegador); depois é só clicar no nome no topo para trocar.
- **Novo menu principal:** botões **Criar Sala** e **Entrar em sala**, com campo de código, lista de salas (públicas, por código, privadas e em jogo) e seção **Ao vivo** para assistir partidas em andamento.
- **Configurações da sala:** visibilidade **Pública**, **Código** ou **Privada** (com pedido de aceitar/recusar), permitir espectadores e permitir entrada de novos jogadores.
- **Espectadores:** qualquer pessoa pode assistir partidas em andamento, sem ocupar vaga e sem controles de jogo.
- **Botão de bomba no computador:** mesmo botão circular do celular, com contador de bombas prontas e anel que se desfaz em sentido anti-horário até a próxima bomba.
- **HUD lateral no computador** e HUD compacto no celular.

## V1.2.1 — 22/12/2026

- **Tela cheia:** botão na barra superior; no celular, o jogo entra em tela cheia automaticamente ao criar/entrar/assistir (uma vez por carregamento, em Android e navegadores com Fullscreen API).
- **PWA e ícones:** manifest e ícones permitem “Adicionar à Tela de Início”; no iPhone/iPad, aberto pelo ícone, o jogo roda em tela cheia sem a barra do Safari.

## V1.2.2 — 22/12/2026

- **Joystick no lugar do direcional de setas:** a bolinha acompanha o dedo (limitada ao raio da base), com zona morta no centro; o movimento ainda sai em direções fixas.
- **Nomes sempre inteiros no HUD**, sem corte.

## V1.2.3 — 23/12/2026

- **Movimento diagonal** com teclado (duas direções ao mesmo tempo, com a mesma velocidade total).
- **Aviso do fechamento da arena:** a próxima parede a sumir chacoalha por 1 s antes; a faixa que vai fechar aparece marcada de vermelho, ficando cada vez mais forte até fechar.
- **Joystick com 8 direções** (cardeais e diagonais).
- **Áudio em OGG:** 17 efeitos e música própria, com sons de ligar/desligar.
- **Configurações da sala em modal**, aberto na criação e no lobby pelo botão **Configurações da sala**.

## V1.2.4 — 23/12/2026

- **Correção visual:** destaque das opções **Pública**, **Código** e **Privada** no modal de configurações da sala.

## V1.2.5 — 23/12/2026

- **Fechamento em anéis:** a arena passa a fechar 1 bloco de cada lado a cada 10 s até o quadrado central 5×5; a próxima faixa aparece marcada de vermelho só nos 10 s anteriores ao fechamento.
- **Movimento mais preciso:** o personagem não é mais puxado para o centro da casa; fica exatamente onde parou.
- **Volume da música reduzido.**

## V1.3.0 — 23/12/2026

- **Bots com 3 dificuldades:** **Fácil**, **Médio** e **Difícil**, cada um com arte própria de robô e comportamento diferente (ritmo, rapidez de decisão, velocidade do passo e chance de erro na fuga).
- **Plantar bomba ao soltar:** segurar o botão/tecla não solta várias bombas; a tecla E deixa de plantar bomba.
- **Aviso ao sair:** botão Sair, gesto de voltar do celular e botão de voltar do navegador abrem confirmação com **Ficar** e **Sair**.
- **Arena piscando** nos últimos 3 segundos antes de fechar, acelerando o pisca.
- **Volume da música fixado em 25%** e modal de nome ajustado para celular.
- **Prévia do link (Open Graph/Twitter)** com capa própria ao compartilhar.

## V1.3.1 — 23/12/2026

- **Correção para ping alto:** a bomba aparece, toca o som e inicia o recuo do botão na hora em que você solta; o servidor valida logo em seguida e desfaz se recusar.
- **Nova arte da capa** de compartilhamento.

## V1.4.0 — 23/12/2026

- **3 personagens com habilidades ativas e visuais próprios:**
  - **Robô — Campo de Força:** fica imune a explosões por 2,5 s (recarga de 9 s); bomba metálica e explosões/chamas elétricas.
  - **Boneco de Neve — Toque Congelante:** congela uma bomba ao alcance (própria casa ou 8 vizinhas, priorizando a frente) por 3 s — ela explode ao fim do prazo; enquanto houver bomba congelada ao alcance, a habilidade a empurra 1 bloco na direção do olhar, a cada 0,25 s; recarga de 5 s; bomba de neve e estouro em cristais de gelo.
  - **Maga — Salto Arcano:** teleporta até 3 casas na direção do olhar, atravessando paredes, tijolos e bombas, parando na casa livre mais distante da linha; recarga de 4,5 s; visual arcano roxo.
- Escolha de personagem no lobby (salva no navegador) e habilidade com a tecla **E** ou botão próprio.
- **Power-ups reformulados:** **+alcance** (+1 casa por 10 s), **+velocidade** (+1 nível por 7 s) e **+bomba** vira estoque de bombas extras (até 5 extras, 6 no total) que não recarrega; a bomba padrão tem prioridade.
- **Troca de vaga no lobby:** clique numa vaga ocupada; com bot é instantâneo, com outro jogador humano ele aceita ou recusa. O botão “Adicionar bot” foi removido (o seletor abre pelas vagas livres).

## V1.4.1 — 23/12/2026

- **Robô:** o escudo agora absorve **1 explosão** e se estilhaça (com efeito e som) ou expira em 2,5 s; recarga de 9 s.
- **Boneco de Neve:** passa a empurrar a bomba congelada sozinho, 1 bloco a cada 0,25 s enquanto estiver ao lado dela; a recarga de 5 s só começa quando a bomba congelada explode; ganha cartola.
- **Maga:** Salto Arcano sincronizado (sem voltar à posição antiga) e com vulto fantasma no caminho.
- **Bots:** entram com personagem aleatório e podem trocar de personagem ao fim da partida.
- **Lobby:** o anfitrião pode arrastar cards para vagas livres.
- **Novos sons:** seleção de personagem, escudo quebrando e escudo expirando.

## V1.4.2 — 23/12/2026

- **Troca de vaga por arraste:** sem botão de troca; arraste o card pelo ícone ⠿ (sempre o último à direita). Com bot a troca é instantânea (nos dois sentidos); com humano, o outro recebe um pedido para aceitar ou recusar. O anfitrião arrasta qualquer card; os demais arrastam o próprio.
- **Boneco de Neve:** só empurra a bomba congelada quando você anda contra ela (1 bloco a cada 0,5 s); ficar parado ao lado não empurra.
- **Joystick analógico de verdade:** direção contínua e velocidade conforme a distância do centro (toque leve anda devagar; fundo anda no máximo).
- **Movimento mais fluido:** o personagem desliza pelas paredes e contorna quinas.
- **Celular sem rolagem:** menu e partida cabem inteiros na tela, em retrato ou paisagem.
- **Ícone de sair da tela cheia em SVG**, visível também no celular.

## V1.4.2.5 — 23/12/2026 (hotfix)

- **Cards do lobby na posição certa:** cada vaga aparece no mesmo canto do mapa em que o jogador nasce (vaga 0 no superior esquerdo, 2 no superior direito, 3 no inferior esquerdo e 1 no inferior direito).

## V1.4.2.6 — 23/12/2026

- **Boneco de Neve:** empurrão ajustado para 1 bloco a cada 0,75 s; se a bomba congelada estiver travada numa quina, o empurrão desvia para o lado livre conforme o lado em que o Boneco encosta.
- **Trocar dificuldade do bot:** clique no ícone do bot no card do lobby para mudar entre Fácil, Médio e Difícil sem removê-lo.
- **Cards do lobby mais limpos:** sem os textos “Anfitrião”, “Você” ou nome do personagem; o anfitrião usa uma coroa em SVG.

## V1.5.0 — 23/12/2026

- **Ergonomia mobile e HUD em cards:** os cards mostram ícone do personagem, nome com coroa, vitórias e estado (vivo/eliminado/aguardando); sem indicadores de power-ups no HUD, sem informações de configuração da sala durante a partida e sem apelido flutuante do jogador local. Joystick e botões foram reposicionados (barra diagonal no retrato); nome e recarga da habilidade aparecem abaixo do botão.
- **Configurações de áudio:** botão de engrenagem com barras de volume para **geral**, **música** e **efeitos**, com mudo por faixa; preferências salvas no navegador.
- **Tetos de power-ups:** +alcance e +velocidade acumulam até **3×** (alcance máximo 4 casas; velocidade máxima 3 níveis) e renovam o tempo ao pegar outro; +bomba continua até 5 extras.
- **Efeitos visuais dos buffs no personagem**, ficando mais fortes a cada acúmulo.
- **Novo power-up NUKE ☢️:** substitui a bomba padrão e acumula até **3 cargas**. Com carga armada, um toque rápido (soltar antes de 0,7 s) planta o NUKE na casa atual, e segurar o botão por **0,7 s** lança na casa onde você começou a segurar. Explosão em círculo de raio 2 casas (13 casas), validada pelo servidor, com prévia da área no mapa. As cargas zeram a cada rodada e ao voltar ao lobby.

## V1.5.1 — 23/12/2026

- **Contorno de quinas em qualquer bloco:** o auxílio que desliza/contorna quinas passa a valer em qualquer borda de bloco do mapa (não só perto da borda da arena) e sonda pixel a pixel, então nem um desalinhamento de 1 px prende o jogador; a exceção é a bomba congelada, que nunca é contornada automaticamente.
- **Pedido de troca mais discreto:** em vez de modal, aparece uma notificação flutuante no canto superior direito com **Aceitar troca**, **Recusar** e **✕**, e um som suave de alerta; o lobby continua livre.
- **Coroa do anfitrião inline** ao lado do nome no card.
- **Som de troca de personagem** ao concluir uma troca de lugar.

## V1.5.1.1 — 23/12/2026 (hotfix)

- **Rótulos corrigidos:** o texto abaixo do botão de habilidade vira **“E habilidade”** e a dica do botão de bomba fica só **“Espaço plantar bomba”**, sem repetir a tecla.
- **Layout mobile em paisagem:** botões de habilidade e bomba agrupados à direita e fora da arena; a arena encolhe para não ficar embaixo dos controles.

## V1.5.2 — 24/12/2026 (inclui hotfix 1.5.2.1)

- **Arte própria dos bots Boneco de Neve e Maga**, com visual por dificuldade (sprites 128×128 e ícones 64×64), em vez de reutilizar a arte dos personagens humanos.
- **Novas animações do NUKE:** a bomba nuclear deixa de ficar parada no chão; um círculo vermelho surge do centro e se expande até o tamanho da área, o anel de arcos gira em sentido horário (acelerando com o pavio) e, na metade final do pavio, a bomba atômica cai do céu em trajetória curva até o impacto.
- **NUKE com toque rápido:** com carga armada, soltar antes de 0,7 s agora cancela a carga e planta uma **bomba comum** sem gastar o NUKE; o NUKE só é lançado segurando o botão.
- **Celular:** segurar o botão para carregar o NUKE não é mais cancelado pelo toque longo do iOS/WebKit; com o NUKE armado, o botão mostra a etiqueta “segure 0,7 s p/ lançar”.
- **Ajustes visuais** de sombra, entrada e gelo.

## V1.5.2.2 — 24/12/2026

- **Correção:** o personagem fica parado enquanto carrega o lançamento do NUKE.

## V1.5.2.3 — 24/12/2026

- **Fim de jogo sem música em loop:** a música da partida para no fim do jogo e o jingle de vitória toca **uma única vez** (com fade no final), sem repetir na tela de Fim de jogo; quem não venceu continua ouvindo o jingle de derrota uma vez.

## V1.5.2.4 — 24/12/2026

- **Tique de relógio** no som de ajuste (`tick.ogg`), usado também ao arrastar as barras de volume.
- **Sprites dos bots na arena** sem o fundo circular dos cards do lobby.
- **Silêncio ao desligar/mudo:** desligar o som e silenciar faixas não toca mais efeito; o som de desligar foi removido.

## V1.5.3 — 25/12/2026

- **NUKE ajustado:** carregamento de **0,45 s** e raio **2 + 0,5 casa por carga de +alcance** ativa no lançamento (2,5 / 3 / 3,5 casas; 21 / 29 / 37 casas).
- **Maga:** recarga do Salto Arcano passa a ser de **8 s**.
- **Anfitrião pode remover jogadores humanos** no lobby pelo **✕** no card (exceto ele próprio).
- **Áudio:** abrir a engrenagem de configurações não toca mais o som de ligar.
- **Celular:** etiqueta de texto do NUKE removida do botão.
- **Bots sem distorção:** largura e altura explícitas nos SVGs corrigem os bots esticados na arena.

## V1.6.0 — 25/12/2026

- **Bots reescritos (v2):** movimento contínuo por pixel com a mesma velocidade dos humanos em todos os níveis; a dificuldade agora é uma **precisão** — **Fácil 0,35**, **Médio 0,60**, **Difícil 0,80** — que define reação, mira, fuga, uso de habilidades e NUKE.
- **Bots usam habilidades ativas e NUKE:** Robô com escudo, Maga com Salto Arcano e Boneco de Neve com plano de congelar/empurrar; os bots também carregam e lançam NUKE e fogem da arena — todos os anéis que ainda vão fechar e a parede azul marcada entram no mapa de perigo, então desviam com antecedência, evitam bolsões sem saída fora do miolo 5×5 e só atravessam casas que vão fechar quando já estão ameaçados.
- **NUKE v2:** centro da explosão no **pixel exato** onde você começou a segurar (com prévia ao vivo da mira, círculo tracejado e casas cobertas); raio **2 + 0,25 casa por carga de +alcance** (máximo 2,75), medido do centro exato até o centro de cada casa. A bomba nuclear é imune ao Toque Congelante: não pode ser congelada nem empurrada.
- **Novo mapa — Arena Voltaica:** ruína tecno-arcana índigo/âmbar/violeta com tema aplicado ao menu, lobby, HUD e arena, miniatura no seletor de mapa, fundo de lobby e fundos de partida próprios para paisagem/ultrawide e celular em retrato.
- **Tempo limite de 1:00 a 3:00** (de 30 em 30 s; padrão **1:30**), escolhido numa barra arrastável com efeitos de hover e animações de arrastar/soltar, e relógio no HUD que fica vermelho nos últimos 10 s. Se o tempo zerar com 2 ou mais vivos, a rodada termina em **empate por tempo**: cada sobrevivente ganha **+1 ponto** e quem chegar a 3 pontos vence a partida na hora (campeão é o sobrevivente de maior placar; empate desempata pela menor vaga). Com 1 vivo, ele vence a rodada normalmente.
- **Eventos da arena derivados do tempo limite:** paredes fixas não somem mais; a arena fecha em anéis de 1/3 a 2/3 do tempo até o quadrado 5×5, com o próximo anel marcado de vermelho nos últimos `min(10 s, intervalo/2)` e piscando nos últimos 3 s; a partir de 3/4 do tempo surgem **paredes azuis**, avisadas 3 s antes com marcação azul e depois uma a cada 4 s até 3 s do fim — quem for pego por um anel ou parede azul é esmagado.
- **Menu e lobby:** menu com identidade clássica e modal de tipo de sala ao criar (**Pública**, **Código** ou **Privada**; a sala já nasce com os demais padrões); **Configurações da sala** somente no lobby, pelo botão **⚙ Configurações da sala**; último mapa usado lembrado no navegador e aplicado automaticamente nas próximas salas; botão primário legível no hover.
- **Sair de partida só com bots volta ao lobby** da mesma sala, mantendo você e os bots (o aviso pergunta “Voltar ao lobby?”); sair de novo já no lobby fecha de verdade.
- **Visual e desempenho:** tema/arte do mapa só dentro da sala (o menu não carrega mais a arte do mapa), arena centralizada no desktop e em telas ultrawide (inclusive na vertical), selo de eventos sem vazar da coluna do HUD, HUD mobile ampliado.
- **Correção do empurrão de bomba congelada** e **otimização de CPU do cliente**.

## V1.6.1 — 25/12/2026

- **Tempo limite sem 1:00:** as opções agora são **1:30, 2:00, 2:30 e 3:00** (de 30 em 30 s); texto de ajuda embaixo da barra removido.
- **Último mapa salvo só na sessão:** recarregar a página (Ctrl+F5) ou fechar a aba volta ao mapa padrão (Arena Voltaica); o mapa não fica mais guardado permanentemente no navegador.
- **Ajustes de áudio e barra de tempo:** no máximo 6 tiques de volume tocam ao mesmo tempo; arrastar a barra (ou clicar num marco) toca o tique só quando o tempo muda de verdade, e o marco ativo não repete animação ao trocar a visibilidade da sala ou o mapa; animação de arraste só na barra.

## V1.7.0 — 26/12/2026

- **Novo mapa — Campos Gramados:** cenário campestre com moinho, flores, borboletas e efeitos de ambiente próprios (riscos de vento, pétalas e pólen), com somente o fechamento em anéis — sem evento especial. No servidor oficial do Render, o mapa fica **bloqueado** com cadeado, aviso **“Em breve”**, miniatura desfocada e recusa no servidor (caindo para Arena Voltaica).
- **Paredes azuis removidas:** as paredes que subiam a partir de 3/4 do tempo saem do jogo; agora os eventos da rodada são o fechamento em anéis (em todos os mapas) e, na Arena Voltaica, o Raio.
- **Novo evento — Raio da Arena Voltaica (exclusivo da Arena Voltaica):** o cenário ganha ambiente de tempestade (chuva diagonal, brasas, arcos elétricos e relâmpagos) e uma gema animada como pista visual. O evento começa em 1/4 do tempo — primeira marcação em T/4 e primeiro impacto 2 s depois; cada impacto é avisado por **2 s** com uma marcação branca pulsante numa casa sorteada do miolo (inclusive parede, tijolo, bomba ou personagem), com intervalos que caem de **5 s até 2 s** (fator 0,8 por raio até o piso de 2 s) e potência que cai de **100% até 40%**; o último impacto acontece até 3 s antes do fim. Enquanto o miolo tem pelo menos 7×7, o raio atinge a casa alvo e os 4 vizinhos em cruz; em 7×5 e 5×5, só a casa alvo. O raio não destrói tijolos, paredes, bombas nem power-ups e não mata ninguém:
  - personagens não-Robô na área levam **Shock** (stun de até 1 s e depois lentidão de até 3 s a −50% de velocidade, proporcionais à potência);
  - um **Robô** na casa alvo fica **Supercharged** (até 6 s: velocidade de até 2,5×, recarga de habilidade e pavio de bombas comuns até 30% menores, e imune a explosões — mas o anel do fechamento continua matando). Cada explosão de bomba corta o Supercharged pela metade, e um Robô Supercharged na cruz de um alvo sem Robô também tem o efeito cortado pela metade; um raio direto no Robô renova o efeito;
  - um **NUKE** atingindo um Robô Supercharged tem o dano negado, remove o Supercharged e aplica **Atordoamento** por 3 s, que só reduz a velocidade de movimento (de 1% a 20% conforme o tempo restante do Supercharged) e não bloqueia ações;
  - na Arena Voltaica o selo de eventos fica oculto; bots também reagem — bots Robô podem ir até a casa marcada para ganhar Supercharged (e ficam mais agressivos), enquanto os não-Robô saem da área do impacto.
- **Áudio:** ao sair da partida, todos os sons param na hora (música, jingles de vitória/derrota, efeitos, trovão atrasado e sons sintetizados); se o anfitrião iniciar outra partida, os jingles de vitória/derrota são cortados. Novos sons de raio e trovão para o evento da Arena Voltaica.
- **Interface renovada:** ícones SVG no lugar de emojis em controles críticos (barra superior, modais, criar/entrar, áudio etc.) e ajustes visuais; modais com foco preso (Tab/Shift+Tab), foco inicial no primeiro controle útil e retorno de foco ao fechar; fechamento por Esc e, nos modais de sala, bot, áudio, ajuda e nome, também por clique fora.
- **Contorno de quinas refinado:** o cliente só contorna sozinho a quina quando o personagem está na quininha do bloco (folga de até meia caixa, 13 px); de frente no bloco, o personagem para.
- **Update log no modal de ajuda** (“Update log — V1.7”) e versão **v1.7.0** no topo.

## V1.7.1 — 26/12/2026

- **Joystick flutuante no celular:** se o dedo começa fora do meio da base, a base se reposiciona para ficar com o centro exatamente no ponto do toque inicial — o toque já nasce no centro (sem solavanco) e o arraste é medido dali — e volta ao lugar ao soltar.
- **Contorno de quinas ajustado:** no teclado, o desvio automático de quina vale para folga perpendicular de até **20 px** (cerca de 0,4 casa); no joystick do celular, até **6 px**. De frente no bloco (folga maior), o personagem para; a exceção continua sendo a bomba congelada pelo Toque Congelante.
- **Animações e efeitos pausam fora da tela:** elementos fora da área visível têm as animações pausadas; quando a arena ou os efeitos do mapa saem da tela, eles param de atualizar e desenhar, e as gemas fora de vista não avançam — tudo retoma de onde parou ao voltar.
- **Ajuda atualizada:** a tela de ajuda explica o joystick flutuante e os novos limites de contorno de quinas.

## V1.7.2 — 27/12/2026

- **Campos Gramados — Rajada de Vento:** novo evento especial do mapa (`meadow-gust`). Rajadas aleatórias (primeira em ~18% do tempo, duração de 2,6–4,2 s, intervalos de 9–16 s) empurram todos os jogadores vivos para a esquerda a 0,06–0,10 px/ms, com envelope suave de até 0,9 s na entrada e na saída; segure para a direita para resistir e use paredes, tijolos e bombas para se proteger. Os bots também reagem.
- **Campos Gramados — arte e cenário animado:** arte de partida refeita e cenário desenhado em sprites (moinho com bandeirola, flores que balançam, raios de sol, borboletas, pólen e riscos de vento). Durante a rajada, o cenário inteiro acelera suavemente (até 2×) e volta ao ritmo normal depois; os efeitos aéreos passam por cima da arena.
- **Arena Voltaica — Raio letal e CD do Robô:** a casa alvo do raio agora é letal para não-Robôs e para o Robô durante o CD fixo de 12 s para receber outro raio. Fora do CD, o Robô no alvo ganha Supercharged e entra no CD; durante o CD ele é tratado como qualquer outro personagem no raio (alvo mata, adjacente dá Shock). O HUD e o botão de habilidade mostram o CD do raio.
- **Robô — Campo de Força:** recarga reduzida de 9 s para 5 s. O escudo sozinho não absorve NUKE (o Robô morre); com Supercharged ativo, o escudo absorve a NUKE, se estilhaça e mantém o Supercharged, sem Atordoamento.
- **Desempenho e ajuda:** otimizações de renderização dos canvas de FX e textos de ajuda atualizados.

## V1.8.0 — 28/12/2026

- **Consolidação do lançamento:** esta entrada reúne as versões de desenvolvimento V1.7.3–V1.7.7 (nunca publicadas separadamente) e o lançamento final V1.8.0, publicado no GitHub em `main` como um único commit sobre a V1.7.2.
- **Campos Gramados — Borboleta Ladra de Bombas:** novo evento especial do prado (`borboleta-ladra`), rodando **junto com a Rajada de Vento** na mesma partida. De tempos em tempos (0–3 tentativas por rodada, sorteadas no servidor com RNG semeado) uma borboleta persegue um personagem sorteado (humano ou bot) e tenta roubar a bomba comum que ele plantar ou já tiver plantado; ela só dá o bote se calcular que dá tempo de chegar antes de explodir (velocidade 0,38 px/ms + margem de 350 ms). **NUKE** e bomba congelada ficam de fora; se o alvo morrer ou fugir de um NUKE, ela desiste; foge de bombas dos outros sem desistir. Ao roubar, a bomba sai do tabuleiro e o pavio **pausa**; ela carrega o ícone por 4–9 s circulando dentro da arena (antecipando a largada se a rodada for acabar) e larga numa casa de chão livre; se morrer com a bomba, ela explode ali. O cliente desenha a borboleta escolhida pelo servidor girando o corpo na direção do voo, com asas mais rápidas e o ícone da bomba roubada; os bots ignoram a borboleta.
- **Arena Voltaica — cenário mais leve:** os 3 anéis orbitais agora são desenhados em lotes (4 faixas de brilho, um caminho/`stroke` por faixa e passe, 40 segmentos por anel — 28 no tier leve —, sem alocar pontos por segmento) e o `MapFx` ganhou ritmo por estado: gema principal a ~30 fps na ociosidade/carga morna (~20–24 fps no tier leve) e ritmo cheio sem trava nos ~800 ms antes do impacto e na descarga; gemas secundárias e destroços passam a uma camada própria a ~30 fps, mesmo durante a janela quente. A Arena Voltaica entra no tier leve adaptativo (mesmos limiares do prado). Em medições no desktop, o custo do `MapFx` em ociosidade caiu ~76% e os strokes por quadro pintado ~96%, sem mudança visual perceptível.
- **Fluidez acima de 60 Hz:** o loop principal deixou de limitar o desenho a ~75 fps; agora acompanha a taxa do monitor (60/120/144 Hz...).

- **Campos Gramados — trilha própria "Brisa entre Flores":** música original (pastoral-arcade, 108 BPM, Dó maior, 48 compassos, loop perfeito de 106,667 s, OGG Vorbis 44,1 kHz estéreo, 2.008.094 bytes) composta em `sons/fontes/campos_gramados.song` e gerada por `gerar_musica_campos_gramados()` em `sons/fontes/gerar_sons.py` (`public/assets/audio/bombarena_campos_gramados.ogg`). O cliente escolhe a trilha por mapa (`Sound.musicTrack()`): Campos Gramados usa `musicMeadow` e os demais `music` (`bombarena_partida.ogg`), ambos com ganho 0,25, continuidade entre rodadas, troca limpa sem sobreposição e parada no fim da partida; total de 24 OGGs.
- **Campos Gramados — Borboleta Ladra de Bombas:** as 5 borboletas ambientes nunca somem (voo contínuo em curva fechada, alpha 1, sem fade), e a ladra/visitas usam o mesmo desenho do bando; qualquer cor pode ser sorteada por saco da sala (`thiefButterflyBag`, sem repetir a anterior); tamanho puramente posicional (`THIEF_ARENA_SCALE = 0,75` dentro da arena, mistura por `THIEF_SIZE_BLEND_PX = 40` px na borda), idêntico em roubo e visita e sem tell; a largada é física — voa por rota segura carregando a bomba, revalida o alvo e solta a `≤ THIEF_DROP_R = 12` px do centro (`THIEF_DROP_ETA_PAD_MS`, `THIEF_DROP_RETRY_MS`, `THIEF_DROP_ROAM_R`), com `fx thiefDrop` no ponto real. Blocos `[23]`/`[22]` do smoke atualizados.
- **Ajuda — histórico completo de atualizações:** botão "Ver todas as atualizações" no bloco Update log abre o histórico em acordeão (mais recente aberto), gerado de `docs/update-log-jogador.md` por `scripts/build-update-log.js` (`npm run update-log` → `public/update-log.js`), com renderização DOM segura sem innerHTML; bloco atual e entradas do jogador sem termos internos nem conteúdo de mapas bloqueados; removido `docs/ui-padronizacao.md`.
- **Versão e assets:** `healthz.version === "1.7.4"`, fallback `#versionTag` `v1.7.4`, assets `?v=49`; smoke cobre trilha, borboleta e update log.

- **Campos Gramados — várias borboletas ladras por rodada:** `buildThiefSchedule(limitMs, rng, playerCount)` escala com os jogadores da sala (`room.players.size`, espectadores fora): 1 jogador mantém o legado (1 lane, 0–3 tentativas, itens `{ at }` sem `lane`); 2–4 jogadores somam `THIEF_EXTRA_PER_PLAYER = 1` tentativa por jogador extra até `THIEF_MAX_ATTEMPTS_TOTAL = 6`, abrem `lanes = playerCount` (até 4) e escalonam a largada de cada lane em `THIEF_LANE_STAGGER_MIN_MS..MAX_MS` (900–2400 ms), mantendo 13–22 s entre tentativas da mesma lane e nada depois de `T − 8 s`. `createRoundEvents(..., playerCount)` cria `ev.thieves` com um slot independente por lane (`ev.thief === ev.thieves[0]`, `ev.thiefLanes`), e `server.js` sorteia índices distintos do saco da sala por rodada (`drawRoomThiefButterfly(room, now, exclude)`). O snapshot ganha `event.thieves` (array com `lane` e o mesmo formato de `event.thief`, que segue sendo o slot primário); cada slot pode perseguir, dar bote, roubar, carregar e largar a própria bomba ao mesmo tempo, e as visitas casuais continuam só no slot primário. No cliente, `thiefStates()`/`thiefFrame(t, rect)` devolvem `{ states, hidden }` com transição de entrada/saída independente por índice em `thiefVis.slots[idx]`; `drawButterflies` pula todos os índices ativos/em saída e `drawThiefButterfly` desenha cada um com o próprio ícone de bomba (`st.thief`), mantendo o tamanho puramente posicional (`THIEF_ARENA_SCALE = 0,75`). Bloco `[23]` do smoke cobre escala, saco com 2/4 jogadores, snapshot `thieves`, concorrência de lanes, visitas só no primário e slots extras idle com plano legado.
- **Campos Gramados — som de ventania na Rajada de Vento:** novo OGG `public/assets/audio/rajada_vento.ogg` (OGG Vorbis 44,1 kHz mono, 51 199 B, loop perfeito de 5,0 s / 220 500 amostras, pico −1,4 dBFS, ~−16 LUFS-I), gerado de forma reproduzível por `sons/fontes/gerar_rajada_vento.py` (`--wav` opcional). No cliente, `SOUND_FILES.gust`/`SOUND_GAIN.gust = 0,6` e `Sound.setGust(level)`/`stopGust(fade)`/`gustGain(level)` mantêm no máximo um `AudioBufferSourceNode` em loop no `sfxBus` (respeitando volume geral, SFX e mudo), com rampa curta de ganho e reuso do mesmo nó se a rajada voltar durante o fade. `gustAudioTarget(now)` lê `event.gust.active/left/durationMs/power` e devolve `gustEnv(age, dur) × (0,55 + 0,45 × power)` só em `playing` na tela de jogo e com a aba visível; é chamado todo quadro, zera em `roundEnd`/`matchEnd`/lobby/saída, `stopAllLoops` inclui `stopGust` e `visibilitychange` (aba oculta) chama `Sound.setGust(0)`. Total de 25 OGGs em `public/assets/audio/` (smoke valida header Vorbis, granule 220 500, fonte, ganchos do cliente e unitário de `setGust`/`stopGust`).
- **Borboleta ladra — fuga de explosão sem vaivém:** `thiefMove`/`thiefStepEscape` passam a usar waypoint comprometido (`th.navX/navY/navTtl/navAfter/navSig`; `THIEF_NAV_ARRIVE = 6 px`, `THIEF_NAV_TTL_MS = 1800 ms`, constantes locais em `arena-events.js`), sem reconsiderar o passinho direto a cada tick na borda da área de perigo; o waypoint é limpo ao chegar, se a casa virar perigo, se as ameaças/destino mudarem, no timeout ou em troca de fase (inícios de tentativa/visita/leave/fuga/bote/carga/largada e `resetThiefIdle`). `tickThiefFlee` (motivo `threat`/`late`) voa em um sentido só até a casa segura mais próxima e, enquanto `thiefLocalDanger` (casa atual + 8 vizinhas) ainda estiver ameaçado, fica parada pairando (`vx = vy = 0`, fase `flee`); só retorna a `hunt` no mesmo alvo quando o perigo local passa, mantendo as checagens de alvo morto, NUKE e fim de rodada. Novo caso C6b no bloco `[23]` cobre o cenário (alvo em (7,6), bomba em (7,4) em t=1500, borboleta em (7,5)): fuga sem inversão, pouso parado por vários ticks, sem reentrar na área de explosão e retomada de `hunt` só depois do perigo.
- **Campos Gramados — girassóis cortados nas bordas do cenário wide:** `build_wide()` em `scripts/gen-campos-art.py` não coloca mais girassóis em `u ≈ 0,01`/`0,99` (as flores ficavam cortadas pela borda esquerda/direita da arte de 2048 px) e o canteiro de cada lado passou a ter **2 girassóis inteiros** (`u = 0,208/0,273` à esquerda e `0,760/0,833` à direita), dentro da faixa que fica visível também em 16:9 e no celular deitado (~2,16:1) — onde o `background-size: cover` corta as laterais da arte — e com margem para o cisalhamento do balanço e da Rajada de Vento (o topo das flores vai para a esquerda até ~85 px de tela em 16:9). `match-ultrawide.jpg` (2048×864), `fx/meadow-sway-wide-l.webp` (680×399, rect `[0, 465, 680, 399]`) e `fx/meadow-sway-wide-r.webp` (691×434, rect `[1357, 430, 691, 434]`) foram regerados (`python scripts/gen-campos-art.py wide`); `shared/maps.js`, `theme.json` e testes acompanham o novo rect/tamanho da camada esquerda, e o retrato não foi afetado.
- **Versão e assets:** `healthz.version === "1.7.5"`, fallback `#versionTag` `v1.7.5`, assets `?v=50`; update log do jogador regenerado em `public/update-log.js` (`npm run update-log`) com a entrada V1.7.5 e ajuda atualizada.

- **IA do Boneco de Neve — empurrar bomba congelada para atacar e para escapar (merge `feat/neve-empurrao-ia`, commit `5651071`):** o bot Neve passou a usar o empurrão da bomba congelada também como ferramenta de ataque e de fuga, mantendo a escada de planos A (salva-vidas) > B (abate forçado) > C (bloqueio tático) > D (guardar), a escada de erros por `precision` (`skip`/`target`/`overpush`/`naive`/`margin`), as regras de humanos e a imunidade do NUKE (nunca congela nem empurra NUKE). **B2 — ataque empurrado** (`botNevePressPlans` + `tryPressPlan`): só com bomba própria e no plano ótimo (`err` ausente ou só `margin`), escolhe uma bomba congelada que, empurrada até a casa F, fecha a cobertura mínima (`NEVE_PRESS_MIN_COVER = 0.55`) com no máximo 3 casas de saída (`NEVE_PRESS_MAX_OPEN = 3`) para o inimigo, com as mesmas garantias de segurança do plano B (inclui a rota de empurrão no cálculo e só dispara se o bot tiver fuga viável). **A2 — salva-vidas** (`botNeveFindSave`): além de congelar a bomba que bloqueia a única rota de fuga, pode congelar e empurrar uma bomba que fecha o caminho, respeitando a regra de não congelar bomba que já mataria o dono. **Fuga de armadilha** (`botNevePushEscapePlans` + `botNeveEscapePush`): quando uma bomba congelada (própria ou de outro Neve) bloqueia a única fuga, o bot a empurra para abrir caminho; o executor reavalia a cada decisão e para sozinho assim que já existe fuga a pé, e `ai.neveEscape` é limpo em `botPlanFlee`/`botStartNukeHold`/`botArenaBreakout`/breakout. Bloco `[17]` do smoke ganhou 16 asserções novas (incluindo `saveRoom(blockExit)` com parede em (4,6)); botlab seed 5 com 4 Neves difíceis: 0 → 15 empurrões, 1 plano B2 e 81 habilidades; conferido in-game (sala `YU5K`, `ARENA_BOT_PRECISION=1`): bomba 149 congelada e empurrada de (5,3) para (6,3), fx `push` com `char:'neve'`, sem erros de console.
- **Borboleta ladra — abandonar o alvo não gasta a tentativa:** cada item do plano é um bote devido; se o alvo morre/sai da rodada (`thiefEnd targetDead`) ou planta um NUKE (`thiefEnd nuke`), ela volta ao poleiro (`leave` → `idle`) e inicia nova sessão (`thiefStart`, `sessions` sobe) com outro alvo elegível (`pickThiefTarget` sorteia só `inRound && alive && !targetHasNuke`), sem consumir a vaga — `canAttempt` passa a ser gateado por `botes` (`botes < unlocked`, `botes < planTotal`, `botes < THIEF_MAX_ATTEMPTS`), então um plano de N tentativas rende até N botes mesmo com abandonos. A visita casual só é encurtada por um item **novo** do plano (`theftDue = canAttempt && unlocked > sessions`), para não interromper visitas que suspenderam uma perseguição em andamento. Dois testes determinísticos novos no bloco `[23]` (D4: alvo morre antes do bote → retenta em h2 e ainda dá o bote/roubo, `sessions 2 > botes 1 = steals 1`; D5: NUKE do alvo → retenta em h2 sem bote/roubo e o NUKE permanece no tabuleiro); `[23]` com 270 asserts. Medição real antes/depois (1 humano parado + 3 bots difíceis, Campos Gramados, 240 s, 5 rodadas, 4 lanes): **antes** 12 sessões → 2 botes → 2 roubos (10 abandonos: 6 `targetDead`, 3 `nuke`, 1 `done`); **depois** 22 sessões → 9 botes → 7 roubos (5 largadas; 8 abandonos retomados em outro alvo: 6 `targetDead` + 2 `nuke`, 5 `done`, 1 `roundEnd`). A maioria dos `targetDead` era o humano parado do teste (morto pelos bots difíceis por volta de 30 s) e bots mortos entre si. **Reajuste de quantidade (4 jogadores):** com toda tentativa virando bote, o bônus de `+1` por jogador extra (até 6) deixava 2–4 jogadores com 2–6 botes e até 4 borboletas quase simultâneas por rodada (feedback do usuário: "muitas borboletas tentando dar bote" com 4 jogadores). `THIEF_EXTRA_PER_PLAYER` passou a `0` e `THIEF_MAX_ATTEMPTS_TOTAL` a `3`: jogador extra continua abrindo lane própria (`lanes = jogadores`, até 4 slots/lanes; largadas escalonadas em 0,9–2,4 s), mas o total da rodada volta ao sorteio base 0–3 (15% nenhum, 50% 1, 27% 2, 8% 3; média ~1,3), espalhado entre lanes (com 4 jogadores, lanes 0, 1 e 2; com 2 jogadores a 3ª tentativa volta à lane 0) — no máximo 3 borboletas/botes por rodada. Docs/ajuda atualizados; asserts de escala do bloco `[23]` ajustados (sem execução de testes neste ajuste, a pedido do usuário).
- **Versão e assets (provisória):** `healthz.version === "1.7.6"`, fallback `#versionTag` `v1.7.6`, assets `?v=51`; número provisório até o usuário definir a versão final.

- **Dificuldade da sala (`difficulty: 'normal' | 'hard'`, padrão `normal`):** `RULES.DIFFICULTY_OPTIONS`/`DEFAULT_DIFFICULTY`/`cleanDifficulty()` em `shared/rules.js`; `makeSettings` normaliza `difficulty`, o handler `settings` aceita `raw.difficulty` só no lobby, `roomsApiPayload` expõe `difficulty`, `/healthz` expõe `difficulties`/`defaultDifficulty` e as constantes do modo difícil; `startRound` passa `room.settings.difficulty` como 7º argumento a `createRoundEvents`. No cliente, `DEFAULT_SETTINGS`/`readSettings`/`openCreateRoomModal`/`confirmRoomCfg`/`roomFromMsg` carregam `difficulty`; o modal de configurações da sala ganha a seção `#roomCfgDiffSection` (oculta no modo criar, botões `data-cfg-diff="normal|hard"` com dica que muda conforme o mapa escolhido — `#roomCfgDiffHint`), e o resumo do lobby mostra o selo `🌿 Modo normal`/`🔥 Modo difícil`.
- **Arena Voltaica — raio sempre em cruz de 5 casas (sem raio fraco):** `BOLT_WEAK_BELOW` removido de `shared/rules.js` e do `/healthz` (substituído por `boltHardStunMs`/`boltHardShockMs`/`boltHardIntervalDecay`); `boltAreaForStrike` e `fireBolt` montam sempre a cruz alvo + `+x/−x/+y/−y` recortada só nas bordas do mapa (inclusive 7×5/5×5), com `weak: false` mantido no `fx boltStrike` só por compatibilidade. A casa alvo continua letal para não-Robôs e para o Robô em CD; Robô fora do CD absorve (Supercharged + CD 12 s); adjacentes levam Shock. No cliente o impacto usa sempre `boltBurst`/tremor 7.5/feixes cheios (`f.weak` ignorado; `boltBurstSingle` sem uso).
- **Arena Voltaica — modo difícil:** `BOLT_HARD_STUN_MS = 2000`, `BOLT_HARD_SHOCK_MS = 5000`, `BOLT_HARD_INTERVAL_DECAY = 0.6`; `applyShock` usa `room.settings.difficulty === 'hard'` para escolher `stunMs`/`shockMs` (× potência, lentidão `1 − 0,5p` igual); `buildBoltSchedule(limitMs, difficulty)` usa decay 0,6 no difícil (1:30 → 30 raios, p = 1 / 0,6 / 0,4…; normal segue 28); `createRoundEvents` normaliza a dificuldade em `ev.difficulty`/`ev.hard` e passa ao `buildPlan` de cada evento; `arenaEventInfo` expõe `event.difficulty`. Doc: `docs/mapas/raio-arena-voltaica.md` (tabelas normal/difícil, §2.2.1 e testes).
- **Campos Gramados — Borboleta Ladra arma armadilhas no modo difícil:** só com `ev.hard === true` (no normal nada muda). `thiefTrapScore(room, ev, th, item, cell)` simula a explosão da bomba roubada na casa candidata (`thiefBombBlast`) e pontua jogadores vivos cobertos (`THIEF_HARD_COVER_SCORE = 100`; caixa com meia-largura 13 px + casa atual/próxima), bônus para o alvo do roubo (`THIEF_HARD_TARGET_BONUS = 60`) e por saídas ortogonais livres fora da explosão (`THIEF_HARD_EXIT_SCORE = 25` cada; total 0 se ninguém for coberto). `thiefPickDropTarget` escolhe entre as candidatas seguras/viáveis a de maior pontuação (desempate por menor rota/ETA; fallback para o sorteio normal se nenhuma cobrir jogador) e marca `item.trap`; `thiefDropTargetValid` invalida em voo se a pontuação cair a 0 (jogador saiu/morreu) para reescolher; `tickThiefCarry` voa direto a `THIEF_SPEED` e solta assim que fica fisicamente a ≤ `THIEF_DROP_R` px do centro (antecipando a largada; `force`/fim de rodada e fuga da própria bomba seguem como antes). Mantidas todas as invariantes (0–3 tentativas, casa livre/fora de perigo, rota segura, `thiefDropEscapeOk`, soltura física, revalidação, sem NUKE/congelada). Doc: `docs/borboleta-ladra-de-bombas.md` e `docs/mapas/campos-gramados.md`.
- **Testes e ajuda:** bloco `[23]` cobre modo difícil (armadilha cobrindo o jogador, largada antecipada, revalidação em voo, normal inalterado, `createRoundEvents(...,'hard')`, snapshot `difficulty`, settings via `createRoom`/handler); bloco `[21]` cobre cronograma difícil (30 raios em 1:30), Shock hard 2000/5000 e 800/2000 (p = 0,4), cruz em 7×5/5×5, alvo letal e Robô absorvendo; asserts estáticos de UI/settings/`/healthz`/VFX atualizados. Ajuda (`index.html`) atualizada (dificuldade, raio sempre em cruz, modo difícil e armadilha da borboleta); falha pré-existente do bloco `[21]` em `abilityReadyAt === T0 + 6460` (~linha 5542) mantida fora do escopo.
- **Versão e assets (provisória):** `healthz.version === "1.7.7"`, fallback `#versionTag` `v1.7.7`, assets `?v=52`; número provisório até o usuário definir a versão final.

- **Modo Difícil — borboleta sem teto de botes, mais frequente e agressiva (Campos Gramados):** `buildThiefSchedule(limitMs, rng, playerCount, difficulty)` ganhou o 4º parâmetro opcional; no `'hard'` o sorteio de quantidade é ignorado e o plano **não tem teto** — as tentativas seguem até a guarda `T − 8 s` (normal/ausente bit a bit igual ao de antes): 1ª em `[max(2,5 s, 3% de T), max(1º+1 s, 12% de T)]` (`THIEF_HARD_FIRST_MIN_MS = 2500`, `THIEF_HARD_FIRST_MIN_FRAC = 0.03`, `THIEF_HARD_FIRST_MAX_FRAC = 0.12`; 1:30 → 2,7–10,8 s), gaps de `THIEF_HARD_GAP_MIN_MS = 5000`..`THIEF_HARD_GAP_MAX_MS = 8500` por lane e stagger de `THIEF_HARD_LANE_STAGGER_MIN_MS = 400`..`THIEF_HARD_LANE_STAGGER_MAX_MS = 900` (`lanes = jogadores`; `count = attempts.length`; `THIEF_HARD_NONE/ONE/TWO_FRAC = 0` mantidos só por compatibilidade). No servidor, `thiefTuning(ev)` (hard = `THIEF_HARD_*`, normal = `THIEF_*`): órbita `THIEF_HARD_ORBIT_R = 72`, `THIEF_HARD_ORBIT_W = 0.0009`, `THIEF_HARD_HOVER_MS = 180`, `THIEF_HARD_HOVER_GAP_MS = 4200`; voo `THIEF_HARD_SPEED = 0.13`; bote `THIEF_HARD_STRIKE_SPEED = 0.30`, `THIEF_HARD_STRIKE_DETOUR = 1.05`, `THIEF_HARD_SAFETY_MS = 420` (alcança ~508 px), `THIEF_HARD_RECONFIRM_MS = 80`; carregamento `THIEF_HARD_CARRY_MIN_MS = 2500`..`THIEF_HARD_CARRY_MAX_MS = 5000`; janela de armadilha `THIEF_HARD_TRAP_WINDOW_MS = 1200`. `thiefFlightMs`/`thiefCanSteal`/`thiefPickSteal`/`thiefLateTargetBomb` recebem `ev`; `tickThiefHunt`/`tickThiefStrike`/`grabThiefBomb` usam `thiefTuning(ev)`. Mantida a sequência do normal: `pickThiefTarget` sorteia aleatoriamente um alvo vivo sem NUKE e `tickThiefHunt` ronda esse alvo até ele plantar a bomba (sem trocar de alvo porque outro jogador plantou); `refundHardBote` devolve a vaga quando o bote falha sem pegar a bomba; a armadilha que não acha casa em 1,2 s solta na casa segura mais próxima. `THIEF_MAX_ATTEMPTS` não limita `canDive`/`canAttempt` no difícil (`ev.hard ||`). Mantidos `lanes = jogadores`, guarda `T − 8 s`, armadilha (`ev.hard`, `thiefTrapScore`), largada física e demais invariantes. Simulação com bots (90 s, 3 jogadores, 8 seeds): 4–15 botes por rodada. Botes um pouco menos frequentes no difícil: gaps de 5–8,5 s por lane (antes 4–7 s), mantendo 1ª em 2,7–10,8 s e o plano sem teto até `T − 8 s`. Bloco `[23]` atualizado (sem teto em 1..4 jogadores, 300 sorteios hard, `createRoundEvents(..., 'hard')` com plano sem teto; normal ≡ ausente ≡ legado).
- **Modo Difícil — borboleta sai de vez após cada travessura (Campos Gramados):** em `dropThiefBomb`, com `ev.hard`, depois de soltar a bomba a ladra sempre vai para `leave` (`thiefEnd done`) — não volta a rondar o mesmo alvo — e agenda `th.coolUntil = now + THIEF_HARD_GAP_MIN_MS..MAX_MS` (pausa aleatória de 5–8,5 s sorteada em `ev.rng`); `canAttempt` em `tickThiefSlot` passa a exigir `now >= th.coolUntil`, então ela volta ao poleiro (`idle`, `targetId = null`), fica fora mesmo com itens do plano já liberados e só inicia nova sessão (`thiefStart`, `sessions` sobe) depois da pausa, sorteando o alvo de novo em `pickThiefTarget` (entre todos os elegíveis). `th.coolUntil` só é zerado em `startThiefAttempt`/`killThief` (não em `resetThiefIdle`). No modo normal `dropThiefBomb` continua igual (com outro bote no plano, volta a `hunt` no mesmo alvo, sem consumir RNG). Testes D8/D9 no bloco `[23]` cobrem os dois modos; docs (`borboleta-ladra-de-bombas.md`) e ajuda (`index.html`) atualizadas.
- **Modo Difícil — raio começa mais cedo (Arena Voltaica):** `BOLT_HARD_FIRST_DIV = 6`/`BOLT_HARD_FIRST_FRAC = 1/6` em `shared/rules.js`; `buildBoltSchedule(limitMs, 'hard')` usa `firstMarkAt = T/6` (normal segue `T/4`) e 1º impacto em `T/6 + 2 s`. Em 1:30: marcação em 15 s, impactos em 17 s (p = 1), 22 s (p = 0,6), 25 s (p = 0,4) e depois de 2 em 2 s até 87 s → **34 raios** (normal 28); em 2:00 → **46 raios** (normal 40). Mantidos o decay 0,6, o piso de 2 s, a potência `p = g/5 s` (piso 0,4), o aviso de 2 s e o último impacto ≤ `T − 3 s`. `/healthz` ganhou `boltHardFirstFrac`. Bloco `[21]` (cronograma, snapshot e partida hard) e asserts de `/healthz` do `[10]` atualizados; normal inalterado.
- **Rajada de Vento — mais frequente (Campos Gramados):** `GUST_FIRST_FRAC = 0.12`, `GUST_FIRST_MIN_MS = 5000`, `GUST_MIN_GAP_MS = 5000`, `GUST_MAX_GAP_MS = 9000` em `shared/rules.js`; a 1ª rajada começa em `max(5 s, 12% de T)` (10,8 s em 1:30, antes 16,2 s), os intervalos entre rajadas passam de 9–16 s para 5–9 s e, em 1:30, o plano gera de 6 a 10 rajadas (antes 4–6). Duração (2,6–4,2 s), velocidade (0,06–0,10 px/ms), envelope (0,9 s), guarda `T − 3 s` e aceleração do cenário/moinho a 5× continuam iguais; vale para normal e difícil. `test/smoke.js` atualizado (constantes, cronogramas esperados, `gust.in` 10,8 s).
- **Rajada de Vento — moinho a 5× no pico (visual):** em `public/game.js`, `GUST_ROTOR_PEAK = 5` (constante local) e `gustRotorRate = 1 + (GUST_ROTOR_PEAK − 1) × gustSceneBoost`, calculado junto de `sceneRate` (mesma rampa suave de 2 s antes/depois) e resetado onde `sceneRate` zera; `drawWindmill` usa `rotorPhase = (rotorPhase + dt × 0,001 × speed × gustRotorRate)`. O rotor vai de 0,8 rad/s (≈ 7,85 s/volta) a 4,0 rad/s no pico (≈ 1,57 s/volta) contra 1,6 rad/s (≈ 3,93 s/volta) antes; `sceneT`, bandeirola e o resto do cenário continuam em `sceneRate` (2×). Asserts estáticos do cliente atualizados (novo assert v1.9.x do pico do moinho).
- **Docs/ajuda/versão:** ajuda (`index.html`) atualizada (raio hard em T/6 com 34 raios em 1:30, botes hard da ladra, moinho a 5×), `docs/mapas/raio-arena-voltaica.md`, `docs/borboleta-ladra-de-bombas.md`, `docs/mapas/campos-gramados.md` e `README.md` idem; update logs técnico e do jogador regenerados (`public/update-log.js`, 28 versões). Testes: 814 asserts nos blocos 1–20/22/23 + 326 no `[21]` com a falha pré-existente do Supercharged isolada em cópia temporária (`abilityReadyAt === T0 + 6460`, ~linha 5542, fora do escopo). `[16]` botlab manteve o teto de autodano do NUKE em 3.
- **Lançamento V1.8.0 — Campos Gramados liberado para todos:** removido o bloqueio de Campos Gramados no servidor real do Render (`REAL_RENDER_SERVER`/`LOCKED_MAP_IDS` deixam de travar o mapa; `/healthz` e `/api/maps` seguem expondo `lockedMapIds: []`; `allowedMapId` mantido como passthrough) e no cliente (`lockedMaps: {}` sem pré-bloqueio pelo host `onrender.com`; o cliente continua respeitando `lockedMapIds` do `/healthz` caso algum mapa volte a ser bloqueado). Com o mapa liberado, o update log do jogador e a ajuda voltam a citar Campos Gramados, Borboleta Ladra e Rajada de Vento (`forbidden` do smoke deixa de vetar esses nomes, mantendo os termos internos); o teste `[22]` passa a provar que, mesmo com envs de Render, criar/alterar sala para `campos-gramados` mantém o mapa e `lockedMapIds` vem vazio.
- **Versão e assets (final):** `healthz.version === "1.8.0"`, fallback `#versionTag` `v1.8.0`, assets `?v=54`, `package.json`/`package-lock.json` em `1.8.0`; update log do jogador regenerado em `public/update-log.js` (28 versões, V1.1.0 → V1.8.0); README, ajuda (`index.html`) e docs atualizados.
