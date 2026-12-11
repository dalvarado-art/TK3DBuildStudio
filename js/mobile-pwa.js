export function initMobileAndPwaSupport({ showToast } = {}) {
  const installButton = document.getElementById('btnInstallApp');
  let installPrompt = null;
  const userAgent = navigator.userAgent || '';
  const isIos = /iPad|iPhone|iPod/i.test(userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isStandalone = navigator.standalone === true ||
    window.matchMedia?.('(display-mode: standalone)').matches === true;

  if (isIos && !isStandalone) {
    installButton?.classList.remove('hidden');
    installButton?.addEventListener('click', () => {
      showToast?.('En Safari, toca Compartir y luego Agregar a pantalla de inicio.', 'info');
    });
  } else if (!isStandalone) {
    window.addEventListener('beforeinstallprompt', event => {
      event.preventDefault();
      installPrompt = event;
      installButton?.classList.remove('hidden');
    });

    installButton?.addEventListener('click', async () => {
      if (!installPrompt) return;
      installPrompt.prompt();
      await installPrompt.userChoice;
      installPrompt = null;
      installButton?.classList.add('hidden');
    });

    window.addEventListener('appinstalled', () => {
      installPrompt = null;
      installButton?.classList.add('hidden');
      showToast?.('TK K\'nex Studio qued\u00f3 instalada.', 'success');
    });
  }

  const collapseSidebarForMobile = () => {
    if (window.innerWidth >= 768) return;
    const sidebar = document.getElementById('leftSidebar');
    if (!sidebar || sidebar.classList.contains('hidden')) return;
    sidebar.classList.add('hidden');
    window.dispatchEvent(new Event('resize'));
  };
  window.addEventListener('tk:model-opened', collapseSidebarForMobile);

  const lobby = document.getElementById('homeLobbyOverlay');
  if (lobby && typeof MutationObserver !== 'undefined') {
    const lobbyObserver = new MutationObserver(() => {
      if (lobby.classList.contains('hidden')) {
        requestAnimationFrame(collapseSidebarForMobile);
      }
    });
    lobbyObserver.observe(lobby, { attributes: true, attributeFilter: ['class'] });
  }

  if ('serviceWorker' in navigator &&
      (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('./service-worker.js').catch(error => {
      console.warn('No se pudo registrar el service worker:', error);
    });
  }
}

export async function shareOrDownloadFile({ blob, fileName, title = '', text = '' } = {}) {
  if (!(blob instanceof Blob) || !fileName) throw new TypeError('Se requiere un archivo y un nombre.');

  const isMobileOrTablet = /Android|iPad|iPhone|iPod/i.test(navigator.userAgent || '') ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const file = typeof File === 'function'
    ? new File([blob], fileName, { type: blob.type || 'application/octet-stream' })
    : null;
  let canShareFiles = Boolean(isMobileOrTablet && file && typeof navigator.share === 'function');
  if (canShareFiles && typeof navigator.canShare === 'function') {
    try {
      canShareFiles = navigator.canShare({ files: [file] });
    } catch {
      canShareFiles = false;
    }
  }

  if (canShareFiles) {
    try {
      await navigator.share({ files: [file], title, text });
      return 'shared';
    } catch (error) {
      if (error?.name === 'AbortError') return 'cancelled';
    }
  }

  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = fileName;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
  return 'downloaded';
}
