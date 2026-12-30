  // =========================================================================
  // Teclado virtual do celular x modal de nome
  // No Android/iOS o teclado aberto encolhe só a área visível (visualViewport),
  // então o modal é preso a ela e o campo é trazido para dentro da tela.
  // =========================================================================
  function fitModalToViewport(modal) {
    if (!modal) return;
    const vv = window.visualViewport;
    if (!vv) return;
    const kb = window.innerHeight - vv.height;
    const open = kb > 90;
    modal.classList.toggle('kb-open', open);
    if (!open) {
      modal.style.top = '';
      modal.style.height = '';
      modal.style.bottom = '';
      return;
    }
    modal.style.top = Math.max(0, vv.offsetTop || 0) + 'px';
    modal.style.height = Math.max(200, vv.height) + 'px';
    modal.style.bottom = 'auto';
    const input = modal.querySelector('input');
    if (input && document.activeElement === input) {
      try {
        input.scrollIntoView({ block: 'center', inline: 'nearest' });
      } catch (_) {
        /* ignora */
      }
    }
  }

  let modalVvRaf = 0;
  function onViewportChange() {
    if (modalVvRaf) return;
    const raf = window.requestAnimationFrame || ((fn) => setTimeout(fn, 16));
    modalVvRaf = raf(() => {
      modalVvRaf = 0;
      const nm = $('nameModal');
      if (nm && !nm.classList.contains('hidden')) fitModalToViewport(nm);
    });
  }

  function resetModalViewport(modal) {
    if (!modal) return;
    modal.classList.remove('kb-open');
    modal.style.top = '';
    modal.style.height = '';
    modal.style.bottom = '';
  }

  async function copyInvite() {
    if (!S.room) return;
    const url = window.location.origin + window.location.pathname + '?sala=' + S.room.code;
    let ok = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(url);
        ok = true;
      }
    } catch (_) {
      ok = false;
    }
    if (!ok) {
      const ta = document.createElement('textarea');
      ta.value = url;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        ok = document.execCommand('copy');
      } catch (_) {
        ok = false;
      }
      ta.remove();
    }
    if (ok) toast('Link copiado! Mande para os amigos 🎉', 2400);
    else toast('Copie o link: ' + url, 7000);
  }

