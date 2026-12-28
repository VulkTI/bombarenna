# Update log — Bombarena (V1.1.0 → V1.7.2)

Escopo: branch `main`, do primeiro ao último commit com número de versão (V1.1.0 até V1.7.2), contando apenas versões finais. Commits sem número de versão e snapshots de desenvolvimento foram ignorados. Cada versão mostra o que mudou em relação à versão final anterior; os três snapshots da V1.6.0 estão consolidados na entrada V1.6.0.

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
