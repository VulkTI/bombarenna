/* global WebSocket, AudioContext */
(() => {
  'use strict';

  // =========================================================================
  // Índice do cliente (ordem do arquivo; prepara a divisão em módulos do rework)
  // 01 Constantes · 02 Estado global · 03 Armazenamento local · 04 Tema do mapa
  // 05 MapFx (FX do mapa) · 06 Som · 07 Helpers de interface · 08 Bots (seletor)
  // 09 Arraste de cards · 10 Personagem/troca de vaga · 11 Aviso de saída
  // 12 Teclado virtual x modal de nome · 13 Menu/lista de salas · 14 Rede
  // 15 Lobby · 16 Pedidos do anfitrião · 17 HUD · 18 Overlay · 19 Entrada
  // 20 Movimento local · 21 Efeitos visuais · 22 Canvas e desenho
  // 23 Loop de animação · 24 Botões de bomba/habilidade · 25 Teclado
  // 26 Tela cheia · 27 Inicialização
  // =========================================================================

