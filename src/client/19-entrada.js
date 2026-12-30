  // =========================================================================
  // Entrada: teclado + toque
  // =========================================================================
  const KEY_VEC = {
    ArrowUp: [0, -1], KeyW: [0, -1],
    ArrowDown: [0, 1], KeyS: [0, 1],
    ArrowLeft: [-1, 0], KeyA: [-1, 0],
    ArrowRight: [1, 0], KeyD: [1, 0],
  };
  const BOMB_KEYS = new Set(['Space', 'Enter', 'NumpadEnter']); // a tecla E não planta bomba
  const ABILITY_KEYS = new Set(['KeyE']); // E usa a habilidade ativa do personagem

