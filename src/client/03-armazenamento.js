  // =========================================================================
  // Armazenamento local (tolerante a bloqueios do navegador)
  // =========================================================================
  function storeGet(k) {
    try {
      return window.localStorage.getItem(k);
    } catch (_) {
      return null;
    }
  }
  function storeSet(k, v) {
    try {
      window.localStorage.setItem(k, v);
    } catch (_) {
      /* ignora */
    }
  }
  function storeDel(k) {
    try {
      window.localStorage.removeItem(k);
    } catch (_) {
      /* ignora */
    }
  }
  function storeSessionGet(k) {
    try {
      return window.sessionStorage.getItem(k);
    } catch (_) {
      return null;
    }
  }
  function storeSessionSet(k, v) {
    try {
      window.sessionStorage.setItem(k, v);
    } catch (_) {
      /* ignora */
    }
  }
  function storeSessionDel(k) {
    try {
      window.sessionStorage.removeItem(k);
    } catch (_) {
      /* ignora */
    }
  }
  // v1.6.1: último mapa usado pelo jogador fica salvo apenas na sessão atual
  // do navegador (sessionStorage). Ctrl+F5 / fechar a aba zera a escolha e o
  // mapa volta ao padrão (nenhum mapa preferido lembrado).
  const LAST_MAP_KEY = 'bombarena_last_map';
  function lastUsedMap() {
    const stored = storeSessionGet(LAST_MAP_KEY);
    return stored ? allowedMapId(stored) : DEFAULT_MAP_ID;
  }
  function rememberMap(mapId) {
    if (mapId === '' || mapId === null) return '';
    const id = allowedMapId(mapId);
    storeSessionSet(LAST_MAP_KEY, id);
    // Remove a chave legada que versões anteriores gravavam em localStorage.
    storeDel(LAST_MAP_KEY);
    return id;
  }
  // Ctrl+F5 (recarregar) mantém o sessionStorage no navegador; por isso a
  // escolha é descartada explicitamente em toda recarga de página. A chave
  // legada de localStorage também é limpa para não sobrar mapa persistido.
  (function resetLastMapOnReload() {
    try {
      const nav = window.performance && window.performance.getEntriesByType
        ? window.performance.getEntriesByType('navigation')[0]
        : null;
      const type = nav ? nav.type : window.performance && window.performance.navigation ? window.performance.navigation.type : 0;
      if (type === 'reload' || type === 1) storeSessionDel(LAST_MAP_KEY);
    } catch (_) {
      /* ignora */
    }
    storeDel(LAST_MAP_KEY);
  })();

