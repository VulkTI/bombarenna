# Update log — Bombarena (V1.1.0 → V1.7.0)

Escopo: branch `main`, do primeiro ao último commit com número de versão (V1.1.0 até V1.7.0). Commits sem número de versão foram ignorados. Cada bloco mostra o que mudou em relação ao commit versionado anterior.

> A versão V1.6.0 teve quatro commits versionados (snapshot 1, base, snapshot 2 e final). Cada um aparece como uma entrada separada.

## V1.1.0 — 22/12/2026

- **Eventos da arena:** a partir de 30 s, paredes fixas começam a sumir sozinhas; a partir de 60 s, a arena fecha pelas bordas até sobrar o quadrado central 5×5.
- **Convite direto por link:** `/?sala=XXXX` abre a tela já com o código da sala e só pede o apelido, com atalhos para voltar ao início ou criar a própria sala.
- **Sair da partida:** botão **Sair** na barra superior.
- **Layout responsivo:** HUD maior no celular, arena ocupando a altura disponível e controles nas laterais em modo paisagem.
- **Versão visível** no topo da página. No lobby, sair ou desconectar libera a vaga na hora.

## V1.2.0 — 22/12/2026

- **Movimento por pixel:** o personagem anda livremente e para onde você soltar, inclusive entre duas casas.
- **Apelido na primeira visita:** modal obrigatório de nome (salvo no navegador); depois é só clicar no nome no topo para trocar.
- **Novo menu principal:** botões **Criar Sala** e **Entrar em sala**, com campo de código, lista de salas (públicas, por código, privadas e em jogo) e seção **Ao vivo** para assistir partidas em andamento.
- **Configurações da sala:** visibilidade **Pública**, **Código** ou **Privada** (com pedido de aceitar/recusar), permitir espectadores e permitir entrada de novos jogadores.
- **Espectadores:** qualquer pessoa pode assistir partidas em andamento, sem ocupar vaga e sem controles de jogo.
- **Botão de bomba no computador:** mesmo botão circular do celular, com contador de bombas prontas e anel que se desfaz até a próxima bomba.
- **HUD lateral no computador** e HUD compacto no celular.

## V1.2.1 — 22/12/2026

- **Tela cheia:** botão na barra superior; no celular, o jogo entra em tela cheia automaticamente ao criar/entrar/assistir (uma vez por carregamento).
- **PWA e ícones:** manifest e ícones permitem “Adicionar à Tela de Início”; no iPhone, o jogo abre sem a barra do Safari.

## V1.2.2 — 22/12/2026

- **Joystick analógico** no lugar do direcional de setas.
- **Nomes sempre inteiros no HUD**, sem corte.

## V1.2.3 — 23/12/2026

- **Movimento diagonal** com teclado (duas direções ao mesmo tempo, com a mesma velocidade total).
- **Aviso do fechamento da arena:** a parede que vai sumir chacoalha antes; a área que vai fechar aparece marcada de vermelho.
- **Áudio em OGG:** música e efeitos sonoros próprios, com sons de ligar/desligar.
- **Configurações da sala em modal**, aberto na criação e no lobby pelo botão **Configurações da sala**.

## V1.2.4 — 23/12/2026

- **Correção visual:** destaque das opções **Pública**, **Código** e **Privada** no modal de configurações da sala.

## V1.2.5 — 23/12/2026

- **Fechamento em anéis:** a arena passa a fechar 1 bloco de cada lado a cada 10 s até o quadrado central 5×5; o aviso vermelho aparece só nos 10 s antes do fechamento.
- **Movimento mais preciso:** o personagem não é mais puxado para o centro da casa; fica exatamente onde parou.
- **Volume da música reduzido.**

## V1.3.0 — 23/12/2026

- **Bots com 3 dificuldades:** **Fácil**, **Médio** e **Difícil**, cada um com arte própria de robô e comportamento diferente (ritmo, decisão e chance de erro na fuga).
- **Plantar bomba ao soltar:** segurar o botão/tecla não solta várias bombas.
- **Aviso ao sair:** botão Sair, gesto de voltar do celular e botão de voltar do navegador abrem confirmação com **Ficar** e **Sair**.
- **Arena piscando** nos últimos 3 segundos antes de fechar, acelerando o pisca.
- **Volume da música em 25%** e modal de nome ajustado para celular.
- **Prévia do link (Open Graph/Twitter)** com capa própria ao compartilhar.

## V1.3.1 — 23/12/2026

- **Correção para ping alto:** a bomba aparece, toca o som e inicia o recuo do botão na hora em que você solta; o servidor valida em seguida e desfaz se recusar.
- **Nova arte da capa** de compartilhamento.

## V1.4.0 — 23/12/2026

- **3 personagens com habilidades ativas e visuais próprios:**
  - **Robô — Campo de Força:** escudo temporário (2,5 s, recarga de 9 s); bombas e explosões elétricas.
  - **Boneco de Neve — Toque Congelante:** congela uma bomba por 3 s e permite empurrá-la; bolas de neve e explosões de cristal de gelo.
  - **Maga — Salto Arcano:** teleporta até 3 casas na direção do olhar, atravessando paredes, tijolos e bombas; visual arcano roxo.
- Escolha de personagem no lobby (salva no navegador) e habilidade com a tecla **E** ou botão próprio.
- **Power-ups reformulados:** **+alcance** (+1 casa por 10 s), **+velocidade** (+1 nível por 7 s) e **+bomba** vira estoque de bombas extras (até 5 extras, 6 no total) que não recarrega; a bomba padrão tem prioridade.
- **Troca de vaga no lobby:** clique numa vaga ocupada; com bot é instantâneo, com outro jogador humano ele aceita ou recusa. O botão “Adicionar bot” foi removido (o seletor abre pelas vagas livres).

## V1.4.1 — 23/12/2026

- **Robô:** o escudo agora absorve **1 explosão** e se estilhaça (com efeito e som) ou expira em 2,5 s; recarga de 9 s.
- **Boneco de Neve:** passa a empurrar a bomba congelada automaticamente; a recarga de 5 s só começa quando a bomba congelada explode; ganha cartola.
- **Maga:** Salto Arcano sincronizado (sem voltar à posição antiga) e com vulto fantasma no caminho.
- **Bots:** entram com personagem aleatório e podem trocar de personagem ao fim da partida.
- **Lobby:** o anfitrião pode arrastar cards para vagas livres.
- **Novos sons:** seleção de personagem, escudo quebrando e escudo expirando.

## V1.4.2 — 23/12/2026

- **Troca de vaga por arraste:** sem botão de troca; arraste o card pelo ícone ⠿ (sempre o último à direita). Com bot a troca é instantânea (nos dois sentidos); com humano, o outro recebe um pedido para aceitar ou recusar. O anfitrião arrasta qualquer card.
- **Boneco de Neve:** só empurra a bomba congelada quando você anda contra ela (1 bloco a cada 0,5 s); ficar parado ao lado não empurra.
- **Joystick analógico de verdade:** direção contínua e velocidade conforme a distância do centro (toque leve anda devagar; fundo anda no máximo).
- **Movimento mais fluido:** o personagem desliza pelas paredes e contorna quinas.
- **Celular sem rolagem:** menu e partida cabem inteiros na tela, em retrato ou paisagem.
- **Ícone de sair da tela cheia em SVG**, visível também no celular.

## V1.4.2.5 — 23/12/2026 (hotfix)

- **Cards do lobby na posição certa:** cada card aparece no mesmo canto do mapa em que o jogador nasce (superior esquerdo, superior direito, inferior esquerdo, inferior direito).

## V1.4.2.6 — 23/12/2026

- **Boneco de Neve:** empurrão ajustado para 1 bloco a cada 0,75 s; se a bomba congelada estiver travada numa quina, o empurrão desliza para o lado livre.
- **Trocar dificuldade do bot:** clique no ícone do bot no card do lobby para mudar entre Fácil, Médio e Difícil sem removê-lo.
- **Cards do lobby mais limpos:** sem os textos “Anfitrião”, “Você” ou nome do personagem; o anfitrião usa uma coroa em SVG.

## V1.5.0 — 23/12/2026

- **Ergonomia mobile e HUD em cards:** os cards mostram ícone do personagem, nome com coroa, vitórias e estado (vivo/eliminado/aguardando); sem indicadores de power-ups no HUD e sem apelido flutuante do jogador local. Joystick e botões foram reposicionados; nome e recarga da habilidade aparecem abaixo do botão.
- **Configurações de áudio:** botão de engrenagem com barras de volume para **geral**, **música** e **efeitos**, com mudo por faixa; preferências salvas no navegador.
- **Tetos de power-ups:** +alcance e +velocidade acumulam até **3×** (alcance máximo 4 casas; velocidade máxima 3 níveis) e renovam o tempo ao pegar outro; +bomba continua até 5 extras.
- **Efeitos visuais dos buffs no personagem**, ficando mais fortes a cada acúmulo.
- **Novo power-up NUKE ☢️:** substitui a bomba padrão e acumula até **3 cargas**. Toque rápido planta o NUKE na casa atual; segurar o botão por **0,7 s** lança no ponto onde você começou a segurar. Explosão em círculo de raio 2 casas (13 casas), validada pelo servidor, com prévia da área no mapa. As cargas zeram a cada rodada e ao voltar ao lobby.

## V1.5.1 — 23/12/2026

- **Contorno automático de blocos:** borda de 1 px ao redor de paredes, tijolos e bombas (exceto bomba congelada), melhorando a leitura do mapa.
- **Pedido de troca mais discreto:** em vez de modal, aparece uma notificação flutuante no canto superior direito com som suave; o lobby continua livre.
- **Coroa do anfitrião inline** ao lado do nome.
- **Som de confirmação** ao concluir uma troca de lugar.

## V1.5.1.1 — 23/12/2026 (hotfix)

- **Rótulo da habilidade corrigido:** aparece **“E habilidade”** abaixo do botão, sem repetir a tecla.
- **Layout mobile em paisagem:** botões de habilidade e bomba agrupados à direita e fora da arena; a arena encolhe para não ficar embaixo dos controles.

## V1.5.2 — 24/12/2026

- **Arte própria dos bots Boneco de Neve e Maga**, com visual por dificuldade e ícones compactos (não usam mais a arte dos personagens humanos).
- **Novas animações do NUKE:** círculo vermelho que se expande do centro até o raio da explosão, anel de arcos girando e, na metade final do pavio, a bomba atômica cai do céu em trajetória curva, girando até apontar para baixo no impacto.
- **Ajustes visuais** de sombra, entrada e gelo.

## V1.5.2.2 — 24/12/2026

- **Correção:** o personagem fica parado enquanto carrega o lançamento do NUKE.

## V1.5.2.3 — 24/12/2026

- **Fim de jogo sem música em loop:** a música da partida para quando alguém vence; o jingle de vitória toca **uma única vez** (e o de derrota também), sem música tocando na tela de fim de jogo.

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

## V1.6 — snapshot 1 — 25/12/2026

- **Bots reescritos:** movimento contínuo por pixel com a mesma velocidade dos humanos para todos os níveis; a dificuldade agora é uma **precisão** — **Fácil 0,35**, **Médio 0,60**, **Difícil 0,80** — que define reação, mira, fuga e uso de habilidades/NUKE.
- **Bots usam habilidades ativas e NUKE:** Robô com escudo, Maga com Salto Arcano e Boneco de Neve com plano de congelar/empurrar; bots também carregam e lançam NUKE.
- **NUKE v2:** centro da explosão no **pixel exato** onde você começou a segurar (com prévia ao vivo da mira, círculo tracejado e casas cobertas); raio **2 + 0,25 casa por carga de +alcance** (máximo 2,75), medido do centro exato até o centro de cada casa.
- **Bomba nuclear imune ao Toque Congelante:** não pode ser congelada nem empurrada.

## V1.6 — Arena Voltaica e tempo limite — 25/12/2026

- **Novo mapa — Arena Voltaica:** ruína tecno-arcana índigo/âmbar/violeta com tema próprio no lobby, HUD e arena, fundos para paisagem e celular em retrato, e ambiente de tempestade (chuva, brasas, arcos elétricos e relâmpagos).
- **Tempo limite de 1:00 a 3:00** (de 30 em 30 s; padrão 3:00 nesta versão), com relógio no HUD que fica vermelho nos últimos 10 s. Se o tempo zerar com 2 ou mais vivos, a rodada termina **empatada** (nesta versão ninguém pontua).
- **Eventos da arena derivados do tempo limite:** paredes fixas não somem mais; a arena fecha em anéis de 1/3 a 2/3 do tempo até o quadrado 5×5; a partir de 3/4 do tempo surgem **paredes azuis**, avisadas 3 s antes com marcação azul e depois uma a cada 4 s até 3 s do fim — quem for pego por anel ou parede azul é esmagado.
- **Correção do empurrão de bomba congelada**, **HUD mobile ampliado** e **otimização de CPU do cliente**.

## V1.6 — snapshot 2 — 25/12/2026

- **Criar sala mais rápido:** clicar em **Criar Sala** cria a sala na hora com as opções padrão e leva direto ao lobby; não há mais configuração antes de criar.
- **Configurações da sala somente no lobby**, pelo botão **⚙ Configurações da sala**.
- **Tempo limite em barra arrastável**, de 30 em 30 s.
- **Tema/arte do mapa só dentro da sala:** o menu não carrega mais a arte do mapa.
- **Arena centralizada** no desktop e em telas ultrawide, inclusive na vertical.
- **Selo de eventos** não vaza mais da coluna do HUD.

## V1.6.0 — final — 25/12/2026

- **Menu com identidade clássica** e modal de tipo de sala ao criar: **Pública**, **Código** ou **Privada**; a sala já nasce com os demais padrões.
- **Tempo limite padrão agora é 1:30**; a barra ganhou efeitos de hover e animações de arrastar/soltar, e o botão primário ficou legível no hover.
- **Último mapa usado lembrado no navegador** e aplicado automaticamente nas próximas salas.
- **Bots fogem da arena:** tratam o fechamento de todos os anéis e das paredes azuis como zona de perigo e desviam com antecedência; em bolsões sem saída, escolhem o tijolo a quebrar pelo caminho mais curto até o miolo 5×5.
- **Sair de partida só com bots volta ao lobby** da mesma sala, mantendo você e os bots (o aviso pergunta “Voltar ao lobby?”); sair de novo já no lobby fecha de verdade.
- **Empate por tempo agora pontua:** cada sobrevivente ganha **+1 ponto**; quem chegar a 3 pontos vence a partida na hora (campeão é o sobrevivente de maior placar; empate desempata pela menor vaga). Com 1 vivo, ele vence a rodada normalmente.

## V1.6.1 — 25/12/2026

- **Tempo limite sem 1:00:** as opções agora são **1:30, 2:00, 2:30 e 3:00** (de 30 em 30 s); texto de ajuda embaixo da barra removido.
- **Último mapa salvo só na sessão:** recarregar a página (Ctrl+F5) ou fechar a aba volta ao mapa padrão (Arena Voltaica); o mapa não fica mais guardado permanentemente no navegador.
- **Ajustes de áudio e barra de tempo:** no máximo 6 tiques de volume tocam ao mesmo tempo; arrastar a barra (ou clicar num marco) toca o tique só quando o tempo muda de verdade, e o marco ativo não repete animação ao trocar a visibilidade da sala ou o mapa; animação de arraste só na barra.

## V1.7.0 — 26/12/2026

- **Novo mapa — Campos Gramados:** cenário campestre com moinho, flores e efeitos próprios (somente fechamento em anéis, sem evento especial). No servidor oficial do Render, o mapa fica **bloqueado** com cadeado, aviso **“Em breve”**, miniatura desfocada e recusa no servidor (voltando para Arena Voltaica).
- **Novo evento — Raio da Arena Voltaica (exclusivo da Arena Voltaica):** começa em 1/4 do tempo; cada impacto é avisado por 2 s com uma marcação branca no miolo; enquanto o miolo tem 7×7 ou mais, atinge o alvo + 4 vizinhos em cruz (em 7×5/5×5, só o alvo), com intervalos que caem de 5 s até 2 s e último impacto até 3 s antes do fim. O raio não destrói tijolos, paredes, bombas nem power-ups e não mata:
  - personagens não-Robô na área levam **Shock** (breve atordoamento e depois lentidão);
  - um **Robô** na casa alvo fica **Supercharged** (mais velocidade, recarga de habilidade e pavio menores, imune a explosões — mas o anel continua matando);
  - um Robô Supercharged atingido pela cruz de um alvo sem Robô tem o efeito cortado pela metade;
  - um **NUKE** em um Robô Supercharged nega o dano, remove o Supercharged e aplica **Atordoamento** de 3 s.
  - Na Arena Voltaica, o selo de eventos fica oculto; bots também reagem (Robôs podem buscar o alvo para ganhar Supercharged; os demais fogem da área marcada).
- **Áudio:** ao sair da partida, todos os sons param na hora (música, jingles de vitória/derrota, efeitos, trovão atrasado e sons sintetizados); se o anfitrião iniciar outra partida, os jingles de vitória/derrota são cortados. Novos sons de raio e trovão para o evento da Arena Voltaica.
- **Interface renovada:** ícones SVG no lugar de emojis em controles críticos (barra superior, modais, áudio etc.); modais com foco preso (Tab/Shift+Tab), retorno de foco ao fechar e fechamento por clique fora ou Esc.
- **Update log no modal de ajuda** e versão exibida como **V1.7** (fallback v1.7.0).
