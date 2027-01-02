/*
 * Cenas dos banners da tela "Novidades" (ver scripts/gen-updates-art.js).
 * Cada cena recebe (tema, primitivos, slug) e devolve o SVG da ilustração
 * principal, desenhada na região direita do banner (centro ~ x 1110).
 */
'use strict';

const INK = '#080814';

const SCENES = {
  // V1.1.0 — eventos da arena, convite por link, sair
  'V1.1.0': (t, P) =>
    P.shapeRings(1110, 178, 1.0, t, -6) +
    P.shapeChain(910, 96, 1.25, t.a, -12) +
    P.bomb(1236, 262, 34, { rot: -8 }) +
    P.sparkle(1300, 84, 14, t.a2) +
    P.sparkle(886, 250, 10, '#ffe9a8'),

  // V1.2.0 — fundação: movimento livre, menu, espectadores, botão de bomba
  'V1.2.0': (t, P) =>
    P.shapeCard(1218, 160, 74, 100, t.a2, { rot: 12 }) +
    P.shapeCard(1150, 198, 80, 108, t.a, { rot: -8 }) +
    P.shapeJoystick(992, 192, 1.85, t.a, -8) +
    P.shapeDial(1318, 256, 34, t.a, 0) +
    P.sparkle(902, 84, 12, t.a2) +
    P.sparkle(1330, 118, 11, '#ffe9a8'),

  // V1.2.1 — tela cheia e adicionar à tela de início
  'V1.2.1': (t, P) =>
    `<g transform="translate(1052 160) scale(1.4)">
      <rect x="-88" y="-60" width="176" height="112" rx="14" fill="#10152e" stroke="${INK}" stroke-width="7"/>
      <rect x="-76" y="-48" width="152" height="88" rx="8" fill="${t.a}" opacity="0.2"/>
      <rect x="-76" y="-48" width="152" height="88" rx="8" fill="none" stroke="${t.a}" stroke-width="4"/>
      <path d="M-64 -34 H-46 M-64 -34 V-16 M64 -34 H46 M64 -34 V-16 M-64 26 H-46 M-64 26 V8 M64 26 H46 M64 26 V8" fill="none" stroke="${t.a2}" stroke-width="6" stroke-linecap="round"/>
      <rect x="-26" y="-14" width="16" height="20" rx="4" fill="${t.a}" opacity="0.85"/>
      <rect x="-4" y="-14" width="30" height="6" rx="3" fill="#e9edff" opacity="0.75"/>
      <rect x="-4" y="0" width="20" height="6" rx="3" fill="#9aa4c9" opacity="0.7"/>
      <rect x="-16" y="52" width="32" height="16" fill="#2a3466" stroke="${INK}" stroke-width="6"/>
      <rect x="-42" y="66" width="84" height="10" rx="5" fill="#2a3466" stroke="${INK}" stroke-width="6"/>
    </g>` +
    P.shapePhone(1248, 196, 1.28, t.a2, 9) +
    P.sparkle(1326, 96, 14, t.a) +
    P.sparkle(902, 118, 11, t.a2),

  // V1.2.2 — joystick no lugar das setas, nomes inteiros
  'V1.2.2': (t, P) =>
    `<g transform="translate(1085 196) rotate(-6)">
      <ellipse cx="0" cy="34" rx="132" ry="54" fill="none" stroke="${t.a}" stroke-width="4" stroke-dasharray="12 12" opacity="0.55"/>
      <ellipse cx="0" cy="34" rx="164" ry="68" fill="none" stroke="${t.a2}" stroke-width="3" opacity="0.35"/>
    </g>` +
    P.shapeJoystick(1085, 184, 1.95, t.a, -6) +
    P.shapeTag(1290, 126, 1.15, t.a, 8) +
    P.shapeTag(1280, 204, 1.0, t.a2, -5) +
    P.sparkle(900, 96, 12, t.a2) +
    P.sparkle(1330, 270, 10, '#ffe9a8'),

  // V1.2.3 — movimento em 8 direções, sons, configurações em janela
  'V1.2.3': (t, P) => {
    let arrows = '';
    for (let i = 0; i < 8; i++) {
      const ang = i * 45 - 90;
      const rad = (ang * Math.PI) / 180;
      const x1 = 1080 + Math.cos(rad) * 116, y1 = 180 + Math.sin(rad) * 116;
      arrows += P.shapeArrow(x1, y1, ang, 46, i % 2 ? t.a2 : t.a, 7);
    }
    return (
      `<circle cx="1080" cy="180" r="104" fill="${t.a}" fill-opacity="0.06" stroke="${t.a}" stroke-width="3" stroke-dasharray="8 12" opacity="0.6"/>` +
      arrows +
      P.shapeJoystick(1080, 190, 1.35, t.a, 0) +
      P.shapeNote(1298, 118, 1.2, t.a2, 12) +
      `<g transform="translate(1300 252) rotate(5)">
        <rect x="-40" y="-34" width="80" height="68" rx="14" fill="#131a38" stroke="${INK}" stroke-width="6"/>
        <line x1="-26" y1="-12" x2="26" y2="-12" stroke="#3a4676" stroke-width="6" stroke-linecap="round"/>
        <line x1="-26" y1="-12" x2="6" y2="-12" stroke="${t.a}" stroke-width="6" stroke-linecap="round"/>
        <circle cx="6" cy="-12" r="7" fill="${t.a}" stroke="${INK}" stroke-width="3.5"/>
        <line x1="-26" y1="12" x2="26" y2="12" stroke="#3a4676" stroke-width="6" stroke-linecap="round"/>
        <line x1="-26" y1="12" x2="-8" y2="12" stroke="${t.a2}" stroke-width="6" stroke-linecap="round"/>
        <circle cx="-8" cy="12" r="7" fill="${t.a2}" stroke="${INK}" stroke-width="3.5"/>
      </g>` +
      P.sparkle(908, 84, 11, t.a2)
    );
  },

  // V1.2.4 — destaque das opções Pública / Código / Privada
  'V1.2.4': (t, P) => {
    const side = (x, y, rot, col) => P.shapeCard(x, y, 86, 122, col, { rot });
    const mid =
      `<g transform="translate(1110 176) rotate(-2)">` +
      `<rect x="-50" y="-68" width="100" height="136" rx="18" fill="#1a2044" stroke="${INK}" stroke-width="7"/>` +
      `<rect x="-50" y="-68" width="100" height="136" rx="18" fill="none" stroke="${t.a}" stroke-width="4"/>` +
      `<rect x="-36" y="-56" width="72" height="8" rx="4" fill="${t.a}"/>` +
      `<circle cx="0" cy="-8" r="26" fill="${t.a}" stroke="${INK}" stroke-width="5"/>` +
      `<rect x="-28" y="30" width="56" height="9" rx="4.5" fill="#e9edff" opacity="0.85"/>` +
      `<rect x="-18" y="46" width="36" height="6" rx="3" fill="#9aa4c9" opacity="0.7"/>` +
      `<circle cx="38" cy="-52" r="20" fill="${t.a}" stroke="${INK}" stroke-width="5"/>` +
      `<path d="M29 -52 l7 8 l13 -15" fill="none" stroke="${INK}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>` +
      `</g>`;
    return (
      `<circle cx="1110" cy="180" r="150" fill="url(#glowA)"/>` +
      side(1002, 190, -10, '#58e39a') +
      side(1220, 190, 10, '#ff6f7d') +
      mid +
      P.sparkle(916, 92, 12, t.a2) +
      P.sparkle(1310, 100, 13, '#ffe9a8')
    );
  },

  // V1.2.5 — fechamento em anéis, movimento preciso, volume
  'V1.2.5': (t, P) =>
    P.shapeRings(1102, 180, 1.02, t, -3) +
    P.shapeDial(1296, 252, 36, t.a2, 0) +
    P.bomb(902, 258, 30, { rot: 8 }) +
    P.sparkle(1300, 100, 13, t.a) +
    P.sparkle(884, 108, 10, t.a2),

  // V1.3.0 — bots com 3 dificuldades
  'V1.3.0': (t, P) =>
    `<circle cx="1110" cy="176" r="150" fill="url(#glowA)"/>` +
    `<circle cx="1110" cy="176" r="122" fill="none" stroke="${t.a}" stroke-width="3" stroke-dasharray="10 14" opacity="0.45"/>` +
    P.shapeRobot(974, 192, 1.18, '#58e39a', -7) +
    P.shapeRobot(1246, 194, 1.18, '#ff6f7d', 7) +
    P.shapeRobot(1110, 160, 1.62, t.a, 0) +
    `<circle cx="1076" cy="300" r="11" fill="#58e39a" stroke="${INK}" stroke-width="4"/>` +
    `<circle cx="1110" cy="304" r="12" fill="${t.a}" stroke="${INK}" stroke-width="4"/>` +
    `<circle cx="1144" cy="300" r="11" fill="#ff6f7d" stroke="${INK}" stroke-width="4"/>` +
    P.sparkle(900, 88, 11, t.a2) +
    P.sparkle(1324, 96, 12, t.a),

  // V1.3.1 — correção para internet lenta (relâmpago + bomba)
  'V1.3.1': (t, P) =>
    `<circle cx="1190" cy="212" r="120" fill="url(#glowA)"/>` +
    P.boltShape(1010, 48, 118, 228, t.a, '#3a2a02', 8) +
    `<line x1="1030" y1="206" x2="1108" y2="206" stroke="${t.a2}" stroke-width="8" stroke-linecap="round"/>` +
    `<line x1="1010" y1="236" x2="1092" y2="236" stroke="${t.a2}" stroke-width="8" stroke-linecap="round" opacity="0.8"/>` +
    `<line x1="1040" y1="266" x2="1098" y2="266" stroke="${t.a2}" stroke-width="8" stroke-linecap="round" opacity="0.6"/>` +
    `<path d="M1230 110 Q1262 140 1230 170 M1252 86 Q1300 140 1252 194" fill="none" stroke="${t.a}" stroke-width="7" stroke-linecap="round" opacity="0.9"/>` +
    P.bomb(1190, 228, 48, { rot: -8 }) +
    P.sparkle(900, 100, 12, t.a2) +
    P.sparkle(1318, 240, 12, '#ffe9a8'),

  // V1.4.0 — 3 personagens com habilidades, power-ups, troca de vaga
  'V1.4.0': (t, P) =>
    `<ellipse cx="1110" cy="304" rx="230" ry="28" fill="#000" opacity="0.32"/>` +
    `<circle cx="960" cy="190" r="96" fill="url(#glowB)"/>` +
    `<circle cx="1110" cy="190" r="120" fill="url(#glowA)"/>` +
    `<circle cx="1262" cy="190" r="96" fill="url(#glowB)"/>` +
    P.charGroup('robo', { cx: 958, cy: 202, s: 1.36, rot: -5, prefix: 'u14R_' }) +
    P.charGroup('maga', { cx: 1262, cy: 202, s: 1.36, rot: 5, prefix: 'u14M_' }) +
    P.charGroup('neve', { cx: 1110, cy: 194, s: 1.46, rot: 0, prefix: 'u14N_' }) +
    P.sparkle(896, 92, 12, t.a) +
    P.sparkle(1334, 96, 14, t.a2),

  // V1.4.1 — refino das habilidades, bots aleatórios, novos sons
  'V1.4.1': (t, P) =>
    `<circle cx="985" cy="180" r="110" fill="url(#glowA)"/>` +
    P.shapeShield(985, 180, 1.78, t.a, -6) +
    P.shapeTopHat(1146, 152, 1.3, '#1c2446', t.a2, 8) +
    P.shapeSwirl(1286, 190, 58, t.a, t.a2) +
    P.sparkle(1074, 88, 13, t.a2) +
    P.sparkle(1330, 272, 11, '#ffe9a8') +
    P.sparkle(892, 110, 10, t.a),

  // V1.4.2 — troca de vaga por arraste, joystick contínuo, movimento fluido
  'V1.4.2': (t, P) =>
    `<path d="M1152 150 Q1206 128 1250 170" fill="none" stroke="${t.a}" stroke-width="5" stroke-dasharray="4 12" stroke-linecap="round" opacity="0.85"/>` +
    `<g transform="translate(1262 190) rotate(8)"><rect x="-44" y="-60" width="88" height="120" rx="16" fill="${t.a}" fill-opacity="0.08" stroke="${t.a}" stroke-width="4" stroke-dasharray="10 8"/></g>` +
    P.shapeCard(992, 200, 84, 114, t.a2, { rot: -7 }) +
    P.shapeCard(1132, 164, 88, 120, t.a, { rot: 13 }) +
    P.shapeArrow(1190, 238, 48, 42, t.a, 7) +
    P.shapeCursor(1270, 244, 0.86, '#fff', 8) +
    P.sparkle(902, 92, 11, t.a2) +
    P.sparkle(1322, 106, 11, t.a),

  // V1.4.2.5 — cards do lobby na posição certa (hotfix)
  'V1.4.2.5': (t, P) => {
    const corners = [[-136, -92, -4, '#58e39a'], [136, -92, 4, t.a2], [-136, 92, 4, t.a2], [136, 92, -4, '#ff6f7d']];
    let cards = '';
    corners.forEach(([dx, dy, rot, col]) => {
      cards += P.shapeCard(1110 + dx, 184 + dy, 50, 66, col, { rot });
    });
    return (
      `<g transform="translate(1110 184)">
        <rect x="-176" y="-126" width="352" height="252" rx="26" fill="${t.a}" fill-opacity="0.07" stroke="${t.a}" stroke-width="5"/>
        <path d="M-176 0 H176 M0 -126 V126" stroke="${t.a}" stroke-width="2.5" stroke-dasharray="9 9" opacity="0.35"/>
      </g>` +
      cards +
      P.bomb(1110, 186, 34, { rot: -6 }) +
      P.sparkle(900, 88, 11, t.a2) +
      P.sparkle(1324, 284, 10, t.a)
    );
  },

  // V1.4.2.6 — coroa do anfitrião, cards limpos, empurrão do Boneco de Neve
  'V1.4.2.6': (t, P) =>
    `<circle cx="1110" cy="178" r="150" fill="url(#glowA)"/>` +
    P.snowflake(934, 148, 34, '#d6f4ff', 6, 0.95) +
    P.snowflake(1298, 122, 22, '#d6f4ff', 4.5, 0.8) +
    P.shapeCrown(1110, 172, 2.15, t.a, '#ffe08a', -4) +
    `<circle cx="1078" cy="298" r="11" fill="#58e39a" stroke="${INK}" stroke-width="4"/>` +
    `<circle cx="1110" cy="302" r="12" fill="${t.a}" stroke="${INK}" stroke-width="4"/>` +
    `<circle cx="1142" cy="298" r="11" fill="#ff6f7d" stroke="${INK}" stroke-width="4"/>` +
    P.sparkle(898, 100, 11, t.a2),

  // V1.5.0 — painel em cards, áudio, power-ups, NUKE
  'V1.5.0': (t, P) =>
    `<circle cx="1105" cy="182" r="170" fill="url(#glowB)"/>` +
    `<circle cx="1105" cy="182" r="118" fill="none" stroke="${t.a2}" stroke-width="4" stroke-dasharray="12 12" opacity="0.5"/>` +
    `<circle cx="1105" cy="182" r="154" fill="none" stroke="${t.a}" stroke-width="3" stroke-dasharray="6 14" opacity="0.4"/>` +
    P.shapeNuke(1105, 182, 74, t, -4) +
    P.shapeSliders(958, 214, 1.05, t.a, t.a2, -6) +
    P.bomb(1300, 252, 34, { rot: 8 }) +
    P.bomb(1266, 120, 24, { rot: -6 }) +
    P.sparkle(1318, 300, 10, t.a) +
    P.sparkle(900, 92, 11, t.a2),

  // V1.5.1 — contorno de quinas, pedido de troca discreto, coroa
  'V1.5.1': (t, P) =>
    `<circle cx="1110" cy="190" r="160" fill="url(#glowA)"/>` +
    `<g transform="translate(1090 194) rotate(-4)">
      <path d="M-150 78 H-10 Q32 78 32 36 V-12 Q32 -52 72 -52 H150" fill="none" stroke="${INK}" stroke-width="28" stroke-linecap="round" opacity="0.45"/>
      <path d="M-150 78 H-10 Q32 78 32 36 V-12 Q32 -52 72 -52 H150" fill="none" stroke="${t.a2}" stroke-width="15" stroke-linecap="round" opacity="0.45"/>
      <path d="M-150 78 H-10 Q32 78 32 36 V-12 Q32 -52 72 -52 H150" fill="none" stroke="${t.a}" stroke-width="7" stroke-linecap="round"/>
      <rect x="2" y="40" width="70" height="70" rx="18" fill="#1c2446" stroke="${INK}" stroke-width="6"/>
      <rect x="13" y="56" width="48" height="10" rx="5" fill="${t.a}" opacity="0.85"/>
      <rect x="13" y="74" width="30" height="8" rx="4" fill="${t.a2}" opacity="0.65"/>
    </g>` +
    `<g transform="translate(1288 94) rotate(5)">
      <rect x="-64" y="-27" width="128" height="54" rx="15" fill="#131a38" stroke="${INK}" stroke-width="6"/>
      <circle cx="-38" cy="0" r="14" fill="${t.a2}" stroke="${INK}" stroke-width="4"/>
      <rect x="-14" y="-13" width="56" height="8" rx="4" fill="#e9edff" opacity="0.8"/>
      <rect x="-14" y="3" width="34" height="6" rx="3" fill="#9aa4c9" opacity="0.7"/>
      <circle cx="58" cy="12" r="15" fill="#58e39a" stroke="${INK}" stroke-width="4.5"/>
      <path d="M51 12 l5 6 l10 -11" fill="none" stroke="${INK}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
    </g>` +
    P.sparkle(902, 110, 11, t.a2),

  // V1.5.1.1 — rótulos corrigidos e celular deitado (hotfix)
  'V1.5.1.1': (t, P) =>
    `<circle cx="1100" cy="186" r="150" fill="url(#glowA)"/>` +
    P.shapePhone(1100, 186, 1.6, t.a, 90) +
    `<g transform="translate(952 128) rotate(-8)">
      <rect x="-27" y="-27" width="54" height="54" rx="13" fill="#1c2446" stroke="${INK}" stroke-width="6"/>
      <path d="M-11 -12 H11 M-11 0 H11 M-11 12 H5" fill="none" stroke="${t.a}" stroke-width="6" stroke-linecap="round"/>
    </g>` +
    P.shapeTag(1276, 128, 1.1, t.a, -8) +
    P.shapeTag(1264, 220, 1.0, t.a2, 6) +
    P.sparkle(1318, 286, 10, t.a) +
    P.sparkle(900, 262, 10, t.a2),

  // V1.5.2 — animação do NUKE caindo, toque rápido, ajustes visuais
  'V1.5.2': (t, P) =>
    `<circle cx="1010" cy="112" r="110" fill="url(#glowA)"/>` +
    `<path d="M902 78 Q1010 16 1142 286" fill="none" stroke="${t.a}" stroke-width="5" stroke-dasharray="4 15" stroke-linecap="round" opacity="0.85"/>` +
    `<g transform="translate(1142 292) rotate(-6)">
      <ellipse rx="124" ry="36" fill="#ff5d4c" opacity="0.2"/>
      <ellipse rx="96" ry="28" fill="none" stroke="#ff5d4c" stroke-width="6"/>
      <ellipse rx="66" ry="19" fill="none" stroke="#fff6e8" stroke-width="5" stroke-dasharray="10 8"/>
      <ellipse rx="30" ry="9" fill="#ff5d4c" opacity="0.6"/>
    </g>` +
    P.shapeNuke(1010, 112, 48, t, 38, { shadow: false }) +
    `<line x1="894" y1="64" x2="930" y2="78" stroke="${t.a2}" stroke-width="7" stroke-linecap="round" opacity="0.7"/>` +
    P.sparkle(1296, 108, 13, t.a2) +
    P.sparkle(900, 230, 10, t.a),

  // V1.5.2.2 — personagem fica parado ao carregar o NUKE
  'V1.5.2.2': (t, P) =>
    `<circle cx="1110" cy="180" r="150" fill="url(#glowA)"/>` +
    P.shapeReticle(1110, 180, 92, t.a, t.a2, 0) +
    P.shapeDial(1110, 180, 42, t.a, 0) +
    P.shapePause(1296, 116, 0.88, t.a2, 8) +
    `<g transform="translate(934 270) rotate(-6)">
      <path d="M-34 -22 H-10 Q0 -22 0 -12 V12 Q0 22 -10 22 H-34 Z" fill="#1c2446" stroke="${INK}" stroke-width="6" stroke-linejoin="round"/>
      <circle cx="0" cy="0" r="9" fill="${t.a2}" stroke="${INK}" stroke-width="4"/>
    </g>` +
    P.sparkle(1300, 262, 11, t.a),

  // V1.5.2.3 — fim de jogo sem loop de música (vitória/derrota)
  'V1.5.2.3': (t, P) =>
    `<circle cx="1080" cy="180" r="160" fill="url(#glowB)"/>` +
    `<path d="M936 138 Q908 170 936 202 M908 116 Q870 170 908 224" fill="none" stroke="${t.a2}" stroke-width="7" stroke-linecap="round" opacity="0.7"/>` +
    P.shapeNote(1048, 172, 1.8, t.a, -8) +
    `<ellipse cx="1228" cy="290" rx="84" ry="18" fill="#000" opacity="0.32"/>` +
    P.star5(1228, 152, 56, {}) +
    `<circle cx="1328" cy="106" r="20" fill="${t.a2}" stroke="${INK}" stroke-width="5"/>` +
    `<rect x="1314" y="92" width="28" height="28" rx="6" fill="none" stroke="${INK}" stroke-width="5" opacity="0.55"/>` +
    P.sparkle(900, 96, 11, t.a) +
    P.sparkle(1306, 244, 10, '#ffe9a8'),

  // V1.5.2.4 — tique de relógio, bots sem fundo circular, silêncio ao desligar
  'V1.5.2.4': (t, P) =>
    `<circle cx="1058" cy="178" r="130" fill="url(#glowA)"/>` +
    P.shapeClock(1058, 178, 82, t.a, -4) +
    P.shapeSpeaker(1258, 150, 1.55, t.a2, true, 6) +
    `<line x1="934" y1="296" x2="992" y2="296" stroke="${t.a}" stroke-width="7" stroke-linecap="round" opacity="0.7"/>` +
    `<line x1="1006" y1="296" x2="1040" y2="296" stroke="${t.a2}" stroke-width="7" stroke-linecap="round" opacity="0.6"/>` +
    `<line x1="1054" y1="296" x2="1074" y2="296" stroke="${t.a}" stroke-width="7" stroke-linecap="round" opacity="0.45"/>` +
    P.shapeRobot(1296, 258, 0.66, t.a, 6) +
    P.sparkle(900, 100, 11, t.a2),

  // V1.5.3 — NUKE ajustado, Maga 8 s, anfitrião remove jogador, áudio
  'V1.5.3': (t, P) =>
    `<circle cx="1110" cy="180" r="160" fill="url(#glowA)"/>` +
    `<circle cx="1110" cy="180" r="96" fill="none" stroke="${t.a2}" stroke-width="4" stroke-dasharray="12 10" opacity="0.7"/>` +
    `<circle cx="1110" cy="180" r="132" fill="none" stroke="${t.a2}" stroke-width="3.5" stroke-dasharray="8 12" opacity="0.45"/>` +
    `<circle cx="1110" cy="180" r="168" fill="none" stroke="${t.a}" stroke-width="3" stroke-dasharray="5 14" opacity="0.35"/>` +
    P.shapeNuke(1110, 180, 52, t, 0) +
    P.shapeClock(950, 172, 38, t.a2, -6) +
    `<g transform="translate(1284 142) rotate(7)">
      <rect x="-36" y="-48" width="72" height="96" rx="15" fill="#141a3a" stroke="${INK}" stroke-width="6"/>
      <circle cx="0" cy="-14" r="16" fill="${t.a2}" stroke="${INK}" stroke-width="4"/>
      <rect x="-21" y="13" width="42" height="8" rx="4" fill="#e9edff" opacity="0.75"/>
      <circle cx="27" cy="-34" r="16" fill="#ff5d4c" stroke="${INK}" stroke-width="4.5"/>
      <path d="M21 -40 l12 12 M33 -40 l-12 12" stroke="#fff" stroke-width="4.5" stroke-linecap="round"/>
    </g>` +
    P.sparkle(900, 96, 11, t.a) +
    P.sparkle(1322, 280, 10, t.a2),

  // V1.6.0 — Arena Voltaica, NUKE v2, tempo limite, bots reescritos
  'V1.6.0': (t, P) =>
    `<circle cx="1030" cy="190" r="140" fill="url(#glowA)"/>` +
    `<circle cx="1228" cy="130" r="96" fill="url(#glowB)"/>` +
    P.boltShape(908, 68, 46, 90, '#fff3a8', '#3a2a02', 5, -10) +
    P.boltShape(1262, 40, 52, 96, '#fff3a8', '#3a2a02', 5, 12) +
    P.charGroup('maga', { cx: 1024, cy: 198, s: 1.5, rot: -4, prefix: 'u16M_' }) +
    P.shapeGem(1232, 132, 1.45, t.a, t.a2, 8) +
    P.shapeClock(1290, 252, 38, t.a, 6) +
    P.sparkle(900, 236, 11, t.a2) +
    P.sparkle(1340, 200, 10, '#ffe9a8'),

  // V1.6.1 — tempo limite sem 1:00, último mapa lembrado na sessão
  'V1.6.1': (t, P) =>
    `<circle cx="1090" cy="168" r="140" fill="url(#glowA)"/>` +
    P.shapeCard(934, 206, 64, 86, t.a2, { rot: -8 }) +
    P.shapeClock(1090, 162, 82, t.a, -3) +
    `<g transform="translate(1090 288)">
      <line x1="-116" y1="0" x2="116" y2="0" stroke="#3a4676" stroke-width="9" stroke-linecap="round"/>
      <line x1="-116" y1="0" x2="42" y2="0" stroke="${t.a}" stroke-width="9" stroke-linecap="round"/>
      <circle cx="42" cy="0" r="13" fill="${t.a2}" stroke="${INK}" stroke-width="5"/>
      <circle cx="-116" cy="0" r="5" fill="#c7d0f0"/><circle cx="-38" cy="0" r="5" fill="#c7d0f0"/>
      <circle cx="34" cy="0" r="5" fill="#c7d0f0"/><circle cx="116" cy="0" r="5" fill="#c7d0f0"/>
    </g>` +
    P.shapePin(1288, 132, 1.05, t.a2, 6) +
    P.sparkle(900, 100, 11, t.a) +
    P.sparkle(1318, 232, 10, '#ffe9a8'),

  // V1.7.0 — Raio da Arena Voltaica, tempestade, Robô Supercharged
  'V1.7.0': (t, P) =>
    `<circle cx="1020" cy="196" r="130" fill="url(#glowA)"/>` +
    `<circle cx="1206" cy="250" r="96" fill="url(#glowB)"/>` +
    `<g transform="translate(1206 262)">
      <rect x="-46" y="-31" width="92" height="62" rx="11" fill="#ffffff" fill-opacity="0.94" stroke="${t.a}" stroke-width="6"/>
      <rect x="-33" y="-20" width="66" height="40" rx="7" fill="none" stroke="${t.a}" stroke-width="3.5" stroke-dasharray="8 6"/>
    </g>` +
    P.boltShape(1176, 24, 62, 212, '#fff3a8', '#3a2a02', 6, 6) +
    P.charGroup('robo', { cx: 1020, cy: 204, s: 1.44, rot: -3, prefix: 'u17R_' }) +
    `<path d="M1020 74 l-14 18 l14 8 l-22 24 M1020 74 l12 16 l-14 8 l24 24" fill="none" stroke="#fff6b0" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>` +
    P.shapeGem(1322, 118, 0.9, t.a2, '#e6c8ff', 10) +
    P.sparkle(900, 104, 11, t.a2),

  // V1.7.1 — joystick flutuante, contorno de quinas, animações pausam fora da tela
  'V1.7.1': (t, P) =>
    `<circle cx="1140" cy="196" r="140" fill="url(#glowA)"/>` +
    `<g transform="translate(1040 218) rotate(-4)">
      <ellipse cx="0" cy="22" rx="54" ry="24" fill="none" stroke="${t.a2}" stroke-width="4.5" stroke-dasharray="10 9" opacity="0.8"/>
    </g>` +
    `<path d="M1060 224 Q1110 254 1154 238" fill="none" stroke="${t.a2}" stroke-width="4.5" stroke-dasharray="3 11" stroke-linecap="round"/>` +
    P.shapeJoystick(1174, 194, 1.72, t.a, 8) +
    P.shapePause(1310, 128, 0.86, t.a2, 10) +
    `<path d="M902 288 V246 Q902 222 926 222 H968" fill="none" stroke="${INK}" stroke-width="18" stroke-linecap="round" opacity="0.5"/>` +
    `<path d="M902 288 V246 Q902 222 926 222 H968" fill="none" stroke="${t.a}" stroke-width="8" stroke-linecap="round"/>` +
    P.sparkle(892, 102, 11, t.a),

  // V1.7.2 — Raio letal, descanso do Robô, Campo de Força de 5 s
  'V1.7.2': (t, P) =>
    `<circle cx="1058" cy="186" r="140" fill="url(#glowA)"/>` +
    P.shapeShield(1058, 186, 2.0, t.a, -5) +
    P.boltShape(1180, 34, 72, 176, '#fff3a8', '#3a2a02', 6, 14) +
    P.star5(1212, 196, 27, { fill: '#fff3a8', stroke: '#7a4a05', sw: 5 }) +
    `<path d="M1208 96 l16 -18 l-8 22 l18 -8" fill="none" stroke="#fff6b0" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>` +
    P.shapeClock(1300, 268, 30, t.a2, 0) +
    P.sparkle(900, 98, 11, t.a2),

  // V1.8.0 — Campos Gramados: vento, borboleta ladra, modo Difícil
  'V1.8.0': (t, P) =>
    `<g transform="translate(1110 322)">
      <ellipse rx="310" ry="60" fill="#123a26"/>
      <ellipse cx="-42" cy="-8" rx="256" ry="48" fill="#1c5233" opacity="0.85"/>
      <ellipse cx="120" cy="6" rx="180" ry="36" fill="#2a6a40" opacity="0.6"/>
    </g>` +
    `<circle cx="1010" cy="196" r="120" fill="url(#glowA)"/>` +
    P.shapeWindmill(1258, 168, 1.5) +
    P.charGroup('neve', { cx: 1008, cy: 204, s: 1.46, rot: -4, prefix: 'u18N_' }) +
    P.shapeFlower(1184, 290, 1.05, t.a2, t.a) +
    P.shapeFlower(1340, 286, 0.86, '#ffd36b', '#ff9ed6') +
    P.shapeFlower(916, 300, 0.8, t.a2, t.a) +
    P.shapeButterfly(1132, 96, 1.1, t.a2, '#ffd36b', -14) +
    P.shapeButterfly(1348, 164, 0.86, t.a, t.a2, 16) +
    `<path d="M880 140 Q926 104 980 126 Q1008 138 984 154 Q960 166 948 148" fill="none" stroke="#e6fbff" stroke-width="6" stroke-linecap="round" opacity="0.75"/>` +
    P.sparkle(1312, 64, 12, t.a),

  // V1.8.1 — jogo mais leve, otimizado, borboleta mais esperta
  'V1.8.1': (t, P) =>
    `<circle cx="1090" cy="172" r="150" fill="url(#glowA)"/>` +
    `<path d="M876 122 Q952 96 1040 112 M862 162 Q930 142 1004 152 M884 240 Q946 228 1004 238" fill="none" stroke="${t.a2}" stroke-width="6" stroke-linecap="round" opacity="0.55"/>` +
    P.shapeFeather(1094, 172, 2.0, t.a, t.a2, 14) +
    P.shapeButterfly(1290, 134, 1.05, t.a2, t.a, 14) +
    `<g transform="translate(1274 270) rotate(4)">
      <rect x="-36" y="-25" width="72" height="50" rx="10" fill="${t.a}" fill-opacity="0.16" stroke="${t.a}" stroke-width="4.5"/>
      <circle cx="0" cy="0" r="11" fill="none" stroke="${t.a}" stroke-width="4"/>
    </g>` +
    P.boltShape(1258, 206, 30, 58, '#fff3a8', '#3a2a02', 4, -8) +
    P.sparkle(910, 280, 10, t.a) +
    P.sparkle(1320, 86, 11, '#ffe9a8'),

  // V1.9.0 — Lançador: arremesso em arco, mira no computador e no celular
  'V1.9.0': (t, P) =>
    `<circle cx="1006" cy="200" r="126" fill="url(#glowA)"/>` +
    `<circle cx="1236" cy="252" r="86" fill="url(#glowB)"/>` +
    `<path d="M1046 152 Q1124 42 1232 224" fill="none" stroke="${t.a}" stroke-width="6" stroke-dasharray="4 15" stroke-linecap="round"/>` +
    `<circle cx="1100" cy="98" r="6" fill="${t.a2}"/><circle cx="1178" cy="126" r="6" fill="${t.a2}"/>` +
    P.bomb(1136, 116, 28, { rot: 18, shadow: false }) +
    P.charGroup('lancador', { cx: 1000, cy: 206, s: 1.5, rot: -2, prefix: 'u19L_' }) +
    `<g transform="translate(1236 252)">
      <rect x="-44" y="-31" width="88" height="62" rx="11" fill="${t.a}" fill-opacity="0.2" stroke="${t.a}" stroke-width="5"/>
      <circle r="22" fill="none" stroke="#ff5d4c" stroke-width="5"/>
      <circle r="9" fill="#ff5d4c"/>
    </g>` +
    P.shapeCursor(1298, 158, 0.9, '#fff', 10) +
    P.sparkle(900, 96, 11, t.a2) +
    P.sparkle(1332, 296, 10, '#ffe9a8'),

  // V1.9.1 — Lançador com alcance justo (círculo de 3 casas), Raio em áreas livres
  'V1.9.1': (t, P) =>
    `<circle cx="1010" cy="196" r="126" fill="url(#glowA)"/>` +
    `<circle cx="1220" cy="240" r="94" fill="url(#glowB)"/>` +
    `<g transform="translate(1010 202)">
      <circle cx="0" cy="-6" r="106" fill="${t.a}" fill-opacity="0.07" stroke="${t.a}" stroke-width="4.5" stroke-dasharray="12 10"/>
      <circle cx="0" cy="-6" r="58" fill="none" stroke="${t.a2}" stroke-width="3.5" opacity="0.5"/>
    </g>` +
    P.charGroup('lancador', { cx: 1010, cy: 204, s: 1.45, rot: -2, prefix: 'u191L_' }) +
    P.shapeReticle(1220, 240, 62, t.a, t.a2, 0) +
    `<g transform="translate(1220 242)">
      <rect x="-38" y="-28" width="76" height="56" rx="10" fill="${t.a2}" fill-opacity="0.22" stroke="${t.a2}" stroke-width="4.5"/>
      <circle r="9" fill="${t.a2}"/>
    </g>` +
    P.boltShape(1194, 78, 52, 150, '#fff3a8', '#3a2a02', 5, 6) +
    P.sparkle(902, 96, 11, t.a) +
    P.sparkle(1336, 122, 11, '#ffe9a8'),

  // V2.0 — Revenante (Tiro Desintegrador), Laboratório Abandonado e a nevasca
  'V2.0': (t, P) =>
    `<circle cx="1006" cy="196" r="136" fill="url(#glowA)"/>` +
    `<circle cx="1300" cy="272" r="112" fill="url(#glowB)"/>` +
    // feixe do Tiro Desintegrador (do canhão até o tijolo de gelo à direita)
    `<path d="M1104 250 L1330 324" stroke="${t.a}" stroke-width="30" stroke-linecap="round" opacity="0.2"/>` +
    `<path d="M1104 250 L1330 324" stroke="${t.a}" stroke-width="12" stroke-linecap="round"/>` +
    `<path d="M1104 250 L1330 324" stroke="#ffffff" stroke-width="4.5" stroke-linecap="round" opacity="0.92"/>` +
    // tijolo de gelo sendo desintegrado no impacto
    `<g transform="translate(1348 300) rotate(-14)">` +
      `<rect x="-34" y="-26" width="68" height="52" rx="7" fill="#bfeeff" stroke="${INK}" stroke-width="6"/>` +
      `<path d="M-34 -4 H4 M4 -26 V-4 M4 -4 V26 M4 6 H34" fill="none" stroke="${INK}" stroke-width="4" opacity="0.55"/>` +
      `<rect x="-22" y="-20" width="22" height="9" rx="3" fill="#ffffff" opacity="0.7"/>` +
    `</g>` +
    `<path d="M1320 322 l-26 -18 M1330 330 l-34 6 M1342 332 l-8 30 M1356 316 l24 -14 M1370 330 l30 4" fill="none" stroke="${t.a}" stroke-width="5" stroke-linecap="round"/>` +
    `<path d="M1366 286 l16 -12 M1394 322 l18 2 M1372 346 l10 18 M1322 288 l-6 -22" fill="none" stroke="#eafcff" stroke-width="4" stroke-linecap="round"/>` +
    `<rect x="1340" y="352" width="14" height="12" rx="3" fill="#bfeeff" stroke="${INK}" stroke-width="4" transform="rotate(24 1347 358)"/>` +
    `<rect x="1402" y="338" width="12" height="10" rx="3" fill="#bfeeff" stroke="${INK}" stroke-width="4" transform="rotate(-18 1408 343)"/>` +
    `<rect x="1296" y="336" width="11" height="9" rx="2.5" fill="#8fdcff" stroke="${INK}" stroke-width="3.5" transform="rotate(-28 1301 340)"/>` +
    P.charGroup('revenante', { cx: 1006, cy: 204, s: 1.5, rot: -20, prefix: 'u20R_' }) +
    P.snowflake(928, 132, 32, '#d6f4ff', 6, 0.95) +
    P.snowflake(1378, 112, 21, '#d6f4ff', 4.5, 0.85) +
    P.snowflake(882, 286, 16, '#bfeeff', 4, 0.7) +
    P.sparkle(900, 92, 11, t.a2) +
    P.sparkle(1322, 76, 12, '#ffe9a8') +
    P.sparkle(1424, 208, 9, t.a),

  // V2.1 — bots mais táticos: o Revenante só gasta o tiro no que vale a pena
  'V2.1': (t, P) =>
    `<circle cx="1006" cy="196" r="136" fill="url(#glowA)"/>` +
    `<circle cx="1264" cy="232" r="126" fill="url(#glowB)"/>` +
    `<path d="M1094 270 L1260 234" stroke="${t.a}" stroke-width="26" stroke-linecap="round" opacity="0.18"/>` +
    `<path d="M1094 270 L1260 234" stroke="${t.a}" stroke-width="10" stroke-linecap="round"/>` +
    `<path d="M1094 270 L1260 234" stroke="#ffffff" stroke-width="3.8" stroke-linecap="round" opacity="0.92"/>` +
    P.charGroup('revenante', { cx: 1004, cy: 206, s: 1.5, rot: -6, prefix: 'u21R_' }) +
    P.shapeReticle(1272, 232, 74, t.a, t.a2, 0) +
    P.shapeTarget(1370, 148, 24, t) +
    P.bomb(910, 284, 28, { rot: 12, shadow: false }) +
    P.sparkle(896, 92, 11, t.a2) +
    P.sparkle(1362, 88, 12, '#ffe9a8') +
    P.sparkle(1432, 226, 9, t.a),

  // V2.1.1 — Tiro Desintegrador: 5 casas, tiro escalado por buffs e alvo neutralizado
  'V2.1.1': (t, P) =>
    `<circle cx="1012" cy="196" r="136" fill="url(#glowA)"/>` +
    `<circle cx="1268" cy="226" r="122" fill="url(#glowB)"/>` +
    `<path d="M1098 268 L1276 228" stroke="${t.a}" stroke-width="24" stroke-linecap="round" opacity="0.18"/>` +
    `<path d="M1098 268 L1276 228" stroke="${t.a}" stroke-width="9" stroke-linecap="round"/>` +
    `<path d="M1098 268 L1276 228" stroke="#ffffff" stroke-width="3.4" stroke-linecap="round" opacity="0.92"/>` +
    P.charGroup('revenante', { cx: 1008, cy: 208, s: 1.48, rot: -6, prefix: 'u211R_' }) +
    P.shapeReticle(1284, 228, 70, t.a, t.a2, 0) +
    P.shapeTarget(1100, 232, 17, t) +
    P.shapeTarget(1152, 232, 17, t) +
    P.shapeTarget(1204, 232, 17, t) +
    P.bomb(908, 284, 28, { rot: 12, shadow: false }) +
    P.sparkle(894, 92, 11, t.a2) +
    P.sparkle(1364, 86, 12, '#ffe9a8') +
    P.sparkle(1440, 228, 9, t.a),

  // Fallback para versões futuras ainda sem arte própria
  generico: (t, P) =>
    `<circle cx="1110" cy="186" r="150" fill="url(#glowA)"/>` +
    P.bomb(1110, 196, 62, { rot: -6 }) +
    P.star5(982, 126, 22, {}) +
    P.star5(1262, 152, 17, {}) +
    P.sparkle(1216, 88, 16, t.a2) +
    P.sparkle(958, 254, 12, t.a) +
    P.shapeArrow(884, 196, -18, 54, t.a2, 7) +
    P.shapeArrow(1338, 250, 198, 50, t.a, 7),
};

module.exports = { SCENES };
