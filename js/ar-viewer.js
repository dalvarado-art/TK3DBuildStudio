import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { shareOrDownloadFile } from './mobile-pwa.js';

let currentGlbUrl = null;
let currentFileName = 'armado-knex.glb';
let modelViewerLoadPromise = null;

async function ensureModelViewerLoaded() {
  if (customElements.get('model-viewer')) return;
  if (!modelViewerLoadPromise) {
    modelViewerLoadPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.type = 'module';
      script.src = 'https://ajax.googleapis.com/ajax/libs/model-viewer/3.5.0/model-viewer.min.js';
      script.onload = () => customElements.whenDefined('model-viewer').then(resolve, reject);
      script.onerror = () => {
        modelViewerLoadPromise = null;
        reject(new Error('No se pudo cargar model-viewer.'));
      };
      document.head.appendChild(script);
    });
  }
  await modelViewerLoadPromise;
}
let universalARArgs = null;
let fallbackRequested = false;
let cameraOverlay = null;

async function requestDeviceOrientationPermission() {
  const OrientationEvent = window.DeviceOrientationEvent;
  if (!OrientationEvent) return false;
  if (typeof OrientationEvent.requestPermission !== 'function') return true;
  try {
    return (await OrientationEvent.requestPermission()) === 'granted';
  } catch (error) {
    console.warn('No se pudo solicitar permiso para el movimiento del dispositivo:', error);
    return false;
  }
}

function attachDeviceOrientation(statusElement) {
  const baseline = new THREE.Quaternion();
  const current = new THREE.Quaternion();
  const target = new THREE.Quaternion();
  const euler = new THREE.Euler();
  let calibrated = false;

  const handleOrientation = event => {
    if (event.beta == null || event.gamma == null) return;
    const alpha = event.alpha ?? 0;
    euler.set(
      THREE.MathUtils.degToRad(event.beta),
      THREE.MathUtils.degToRad(alpha),
      -THREE.MathUtils.degToRad(event.gamma),
      'YXZ'
    );
    current.setFromEuler(euler);
    if (!calibrated) {
      baseline.copy(current);
      calibrated = true;
      target.identity();
      if (statusElement) {
        statusElement.textContent = 'Movimiento activado: inclina o gira el teléfono para interactuar con el armado.';
      }
      return;
    }
    target.copy(baseline).invert().multiply(current);
  };

  window.addEventListener('deviceorientation', handleOrientation, true);
  return {
    target,
    handler: handleOrientation,
    reset() {
      if (!calibrated) return;
      baseline.copy(current);
      target.identity();
    }
  };
}

function cloneRenderable(source) {
  if (source.name === 'partEdges' || source.isLine || source.isLineSegments || source.isPoints) return null;
  const clone = source.isMesh
    ? new THREE.Mesh(source.geometry, Array.isArray(source.material)
      ? source.material.map(material => material.clone())
      : source.material.clone())
    : new THREE.Group();
  clone.name = source.name;
  clone.position.copy(source.position);
  clone.quaternion.copy(source.quaternion);
  clone.scale.copy(source.scale);
  clone.visible = source.visible;
  clone.matrixAutoUpdate = source.matrixAutoUpdate;
  if (!clone.matrixAutoUpdate) clone.matrix.copy(source.matrix);
  for (const child of source.children) {
    const childClone = cloneRenderable(child);
    if (childClone) clone.add(childClone);
  }
  return clone;
}

function stopCameraOverlay() {
  if (!cameraOverlay) return;
  cancelAnimationFrame(cameraOverlay.frameId);
  window.removeEventListener('resize', cameraOverlay.resize);
  if (cameraOverlay.orientationHandler) {
    window.removeEventListener('deviceorientation', cameraOverlay.orientationHandler, true);
  }
  cameraOverlay.controls.dispose();
  cameraOverlay.stream.getTracks().forEach(track => track.stop());
  const video = document.getElementById('cameraOverlayVideo');
  if (video) video.srcObject = null;
  cameraOverlay.renderer.dispose();
  cameraOverlay.renderer.forceContextLoss?.();
  cameraOverlay.clonedMaterials.forEach(material => material.dispose());
  document.getElementById('cameraOverlayModal')?.classList.add('hidden');
  cameraOverlay = null;
}

async function startCameraOverlay({ sceneInstances, activeCamera, modelName, showToast } = {}) {
  if (!sceneInstances?.some(instance => instance.mesh?.visible)) {
    showToast?.('Agrega al menos una pieza visible para abrir la cámara superpuesta.', 'info');
    return;
  }
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    showToast?.('La cámara requiere HTTPS y permiso del navegador. Abre TK K’nex Studio desde una conexión segura.', 'error');
    return;
  }

  const button = document.getElementById('btnStartCameraOverlay');
  if (button) button.disabled = true;
  const orientationAllowed = await requestDeviceOrientationPermission();
  let stream;
  let renderer;
  let controls;
  const clonedMaterials = new Set();
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' } },
      audio: false
    });
    const video = document.getElementById('cameraOverlayVideo');
    const canvas = document.getElementById('cameraOverlayCanvas');
    const modal = document.getElementById('cameraOverlayModal');
    const status = document.getElementById('cameraOverlayStatus');
    video.srcObject = stream;
    await video.play();

    const overlayScene = new THREE.Scene();
    overlayScene.background = null;
    const modelRoot = new THREE.Group();
    for (const instance of sceneInstances) {
      if (!instance.mesh?.visible) continue;
      const clone = cloneRenderable(instance.mesh);
      if (clone) modelRoot.add(clone);
    }
    modelRoot.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(modelRoot);
    if (!bounds.isEmpty()) modelRoot.position.sub(bounds.getCenter(new THREE.Vector3()));
    modelRoot.updateMatrixWorld(true);
    overlayScene.add(modelRoot);
    modelRoot.traverse(node => {
      if (!node.isMesh || !node.material) return;
      const materials = Array.isArray(node.material) ? node.material : [node.material];
      materials.forEach(material => clonedMaterials.add(material));
    });
    overlayScene.add(new THREE.HemisphereLight(0xffffff, 0x667085, 2.1));
    const keyLight = new THREE.DirectionalLight(0xffffff, 2.0);
    keyLight.position.set(3, 5, 4);
    overlayScene.add(keyLight);

    renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
    renderer.setClearColor(0x000000, 0);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;

    const modelSize = bounds.isEmpty() ? 100 : Math.max(...bounds.getSize(new THREE.Vector3()).toArray(), 10);
    const camera = new THREE.PerspectiveCamera(40, 1, 0.1, modelSize * 100);
    camera.up.set(0, 1, 0);
    const direction = activeCamera?.getWorldDirection(new THREE.Vector3()) || new THREE.Vector3(0, -0.25, -1);
    camera.position.copy(direction).negate().normalize().multiplyScalar(modelSize * 2.4);
    camera.lookAt(0, 0, 0);
    controls = new OrbitControls(camera, canvas);
    controls.target.set(0, 0, 0);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.enablePan = true;
    controls.minDistance = modelSize * 0.15;
    controls.maxDistance = modelSize * 12;
    controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };

    const resize = () => {
      const width = Math.max(1, modal.clientWidth);
      const height = Math.max(1, modal.clientHeight);
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    };
    modal.classList.remove('hidden');
    closeARViewer();
    const orientation = orientationAllowed
      ? attachDeviceOrientation(status)
      : null;
    if (status) {
      status.textContent = orientation
        ? 'Movimiento listo: inclina o gira el teléfono para interactuar con el armado.'
        : 'Movimiento no disponible en este navegador. Usa los gestos táctiles para interactuar.';
    }
    const frame = () => {
      if (!cameraOverlay) return;
      cameraOverlay.frameId = requestAnimationFrame(frame);
      controls.update();
      if (orientation) modelRoot.quaternion.slerp(orientation.target, 0.16);
      renderer.render(overlayScene, camera);
    };
    cameraOverlay = {
      stream,
      renderer,
      controls,
      resize,
      frameId: 0,
      scene: overlayScene,
      modelName,
      clonedMaterials,
      orientationHandler: orientation?.handler || null,
      resetOrientation: orientation?.reset || null
    };
    resize();
    window.addEventListener('resize', resize);
    frame();
  } catch (error) {
    stream?.getTracks().forEach(track => track.stop());
    controls?.dispose();
    renderer?.dispose();
    clonedMaterials.forEach(material => material.dispose());
    console.error('No se pudo iniciar la cámara superpuesta:', error);
    const message = error?.name === 'NotAllowedError'
      ? 'Permite el acceso a la cámara para usar Cámara en Vivo.'
      : 'No se pudo iniciar la cámara. Comprueba los permisos y que otra aplicación no la esté usando.';
    showToast?.(message, 'error');
  } finally {
    if (button) button.disabled = false;
  }
}

export async function openUniversalArView(sceneInstances, activeCamera, modelName, { showToast } = {}) {
  universalARArgs = { sceneInstances, activeCamera, modelName, showToast };
  fallbackRequested = false;
  await openARViewer({ state: { sceneInstances, activeModelName: modelName }, THREE, showToast, activeCamera });
}

function setARPreviewExpanded(expanded) {
  const modal = document.getElementById('arViewerModal');
  if (!modal) return;
  const section = modal.querySelector('section');
  const viewer = document.getElementById('arModelViewer');
  const elements = [modal, section, viewer].filter(Boolean);
  modal.classList.toggle('ar-viewer-expanded', expanded);
  document.body.classList.toggle('ar-viewer-expanded', expanded);
  if (expanded) {
    elements.forEach(element => {
      if (element.dataset.arPreviewStyleSaved) return;
      element.dataset.arPreviewOriginalStyle = element.getAttribute('style') || '';
      element.dataset.arPreviewStyleSaved = 'true';
    });
    Object.entries({ position: 'fixed', inset: '0', width: '100vw', height: '100vh', 'z-index': '2147483647', padding: '0', background: 'var(--ar-viewer-bg)', display: 'flex' })
      .forEach(([property, value]) => modal.style.setProperty(property, value, 'important'));
    Object.entries({ width: '100vw', 'max-width': 'none', height: '100vh', border: '0', 'border-radius': '0', background: 'var(--ar-viewer-bg)', 'box-shadow': 'none' })
      .forEach(([property, value]) => section?.style.setProperty(property, value, 'important'));
    viewer?.style.setProperty('height', '100vh', 'important');
    viewer?.style.setProperty('width', '100vw', 'important');
    document.getElementById('btnToggleARFullscreen')?.setAttribute('aria-pressed', 'true');
    document.getElementById('btnToggleARFullscreenFooter')?.setAttribute('aria-pressed', 'true');
  } else {
    elements.forEach(element => {
      if (!element.dataset.arPreviewStyleSaved) return;
      const originalStyle = element.dataset.arPreviewOriginalStyle;
      if (originalStyle) element.setAttribute('style', originalStyle);
      else element.removeAttribute('style');
      delete element.dataset.arPreviewOriginalStyle;
      delete element.dataset.arPreviewStyleSaved;
    });
    document.getElementById('btnToggleARFullscreen')?.setAttribute('aria-pressed', 'false');
    document.getElementById('btnToggleARFullscreenFooter')?.setAttribute('aria-pressed', 'false');
  }
  if (!expanded && document.fullscreenElement === modal) {
    document.exitFullscreen?.().catch(() => {});
  }
}

export function closeARViewer() {
  const modal = document.getElementById('arViewerModal');
  const modelViewer = document.getElementById('arModelViewer');
  setARPreviewExpanded(false);
  modal?.classList.add('hidden');
  if (modelViewer) modelViewer.removeAttribute('src');
  if (currentGlbUrl) URL.revokeObjectURL(currentGlbUrl);
  currentGlbUrl = null;
}

async function takeCameraOverlayPhoto(showToast) {
  if (!cameraOverlay) return;
  const video = document.getElementById('cameraOverlayVideo');
  const glCanvas = document.getElementById('cameraOverlayCanvas');
  const width = glCanvas.width || video.videoWidth;
  const height = glCanvas.height || video.videoHeight;
  const photoCanvas = document.createElement('canvas');
  photoCanvas.width = width;
  photoCanvas.height = height;
  const context = photoCanvas.getContext('2d');
  if (!context || !video.videoWidth || !video.videoHeight) {
    showToast?.('La cámara todavía no está lista para tomar la foto.', 'info');
    return;
  }
  const coverScale = Math.max(width / video.videoWidth, height / video.videoHeight);
  const sourceWidth = width / coverScale;
  const sourceHeight = height / coverScale;
  context.drawImage(video, (video.videoWidth - sourceWidth) / 2, (video.videoHeight - sourceHeight) / 2, sourceWidth, sourceHeight, 0, 0, width, height);
  context.drawImage(glCanvas, 0, 0, width, height);
  const blob = await new Promise(resolve => photoCanvas.toBlob(resolve, 'image/png'));
  if (!blob) {
    showToast?.('No se pudo generar la captura.', 'error');
    return;
  }
  const safeName = (cameraOverlay.modelName || 'armado-knex').trim().replace(/[^\w-]+/g, '_');
  await shareOrDownloadFile({
    blob,
    fileName: `${safeName}-camara-${new Date().toISOString().replace(/[:.]/g, '-')}.png`,
    title: cameraOverlay.modelName || 'Armado K’nex',
    text: 'Captura de TK K’nex Studio'
  });
}

function makeExportScene(THREE, instances) {
  const exportScene = new THREE.Scene();

  for (const instance of instances) {
    if (!instance.mesh?.visible) continue;
    // CAD meshes keep a back-reference to their instance in userData. Three.js
    // serializes userData while cloning, so clone only the renderable mesh data.
    // Edges and editor helpers are children and are intentionally excluded.
    const source = instance.mesh;
    const clone = new THREE.Mesh(source.geometry, source.material);
    clone.name = source.name;
    clone.position.copy(source.position);
    clone.quaternion.copy(source.quaternion);
    clone.scale.copy(source.scale);
    clone.visible = source.visible;
    clone.matrixAutoUpdate = source.matrixAutoUpdate;
    if (!clone.matrixAutoUpdate) clone.matrix.copy(source.matrix);
    exportScene.add(clone);
  }

  // La escena está modelada en milímetros; glTF/AR utiliza metros.
  exportScene.scale.set(0.001, 0.001, 0.001);
  return exportScene;
}

export async function openARViewer({ state, THREE, showToast, activeCamera }) {
  const visibleInstances = (state.sceneInstances || []).filter(instance => instance.mesh?.visible);
  if (visibleInstances.length === 0) {
    showToast('Agrega al menos una pieza visible para verla en AR.', 'info');
    return;
  }

  universalARArgs = {
    sceneInstances: state.sceneInstances,
    activeCamera,
    modelName: state.activeModelName,
    showToast
  };
  fallbackRequested = false;

  const button = document.getElementById('btnViewAR');
  if (button) button.disabled = true;
  try {
    await ensureModelViewerLoaded();
    const exportScene = makeExportScene(THREE, visibleInstances);
    const arrayBuffer = await new GLTFExporter().parseAsync(exportScene, { binary: true, onlyVisible: true });
    const glbBlob = new Blob([arrayBuffer], { type: 'model/gltf-binary' });

    if (currentGlbUrl) URL.revokeObjectURL(currentGlbUrl);
    currentGlbUrl = URL.createObjectURL(glbBlob);
    currentFileName = `${(state.activeModelName || 'armado-knex').trim().replace(/[^\w-]+/g, '_')}.glb`;

    const viewer = document.getElementById('arModelViewer');
    viewer.src = currentGlbUrl;
    document.getElementById('arViewerModal')?.classList.remove('hidden');
  } catch (error) {
    console.error('No se pudo exportar el armado para AR:', error);
    showToast('No se pudo preparar el modelo para realidad aumentada.', 'error');
  } finally {
    if (button) button.disabled = false;
  }
}

export function initARViewerControls() {
  window.addEventListener('tk:model-opened', () => {
    closeARViewer();
    stopCameraOverlay();
  });
  const viewer = document.getElementById('arModelViewer');
  const status = document.getElementById('arViewerStatus');
  viewer?.addEventListener('load', () => {
    if (status) status.textContent = viewer.canActivateAR
      ? 'Modelo listo. En AR, mueve el teléfono despacio sobre una mesa bien iluminada y con textura; toca cuando aparezca el indicador.'
      : 'El modelo cargó. Para abrir AR necesitas un teléfono compatible, un navegador compatible y una conexión HTTPS.';
  });
  viewer?.addEventListener('error', event => {
    console.error('No se pudo cargar el modelo en el visor AR:', event.detail);
    if (status) status.textContent = 'No se pudo cargar el modelo para AR. Cierra esta ventana e inténtalo de nuevo.';
  });
  viewer?.addEventListener('ar-status', event => {
    if (!status) return;
    if (event.detail.status === 'failed') {
      status.textContent = 'El dispositivo no pudo iniciar AR. Revisa permisos de cámara y compatibilidad del navegador.';
      if (!fallbackRequested && universalARArgs) {
        fallbackRequested = true;
        void startCameraOverlay(universalARArgs);
      }
    } else if (event.detail.status === 'session-started') {
      status.textContent = 'Buscando una superficie horizontal. Mueve el teléfono despacio sobre la mesa; tócala cuando aparezca el indicador.';
    } else if (event.detail.status === 'object-placed') {
      status.textContent = 'Armado colocado. Puedes moverte alrededor para verlo desde distintos ángulos.';
    }
  });
  viewer?.addEventListener('ar-tracking', event => {
    if (event.detail.status === 'not-tracking' && status) {
      status.textContent = 'No se detecta bien el entorno. Ilumina la mesa y mueve el teléfono lentamente para ayudar al seguimiento.';
    }
  });
  document.getElementById('btnCloseARViewer')?.addEventListener('click', closeARViewer);
  document.getElementById('btnCloseARViewerFooter')?.addEventListener('click', closeARViewer);
  document.getElementById('btnStartCameraOverlay')?.addEventListener('click', () => {
    fallbackRequested = true;
    void startCameraOverlay(universalARArgs);
  });
  document.getElementById('btnCloseCameraOverlay')?.addEventListener('click', stopCameraOverlay);
  document.getElementById('btnResetCameraOverlayMotion')?.addEventListener('click', () => {
    cameraOverlay?.resetOrientation?.();
  });
  document.getElementById('btnTakeCameraOverlayPhoto')?.addEventListener('click', () => {
    void takeCameraOverlayPhoto(universalARArgs?.showToast);
  });
  const toggleFullscreen = async () => {
    const modal = document.getElementById('arViewerModal');
    if (!modal) return;
    const expanded = !modal.classList.contains('ar-viewer-expanded');
    setARPreviewExpanded(expanded);
    if (expanded && modal.requestFullscreen) {
      try {
        await modal.requestFullscreen();
      } catch {
        // The document-level fullscreen layout remains active as a fallback.
      }
    }
  };
  document.getElementById('btnToggleARFullscreen')?.addEventListener('click', toggleFullscreen);
  document.getElementById('btnToggleARFullscreenFooter')?.addEventListener('click', toggleFullscreen);
  document.getElementById('btnExitARFullscreen')?.addEventListener('click', () => setARPreviewExpanded(false));
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement) setARPreviewExpanded(false);
  });
  document.getElementById('arViewerModal')?.addEventListener('click', event => {
    if (event.target.id === 'arViewerModal') closeARViewer();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !document.getElementById('arViewerModal')?.classList.contains('hidden')) {
      const modal = document.getElementById('arViewerModal');
      if (modal?.classList.contains('ar-viewer-expanded')) setARPreviewExpanded(false);
      else closeARViewer();
    }
  });
  document.getElementById('btnStartAR')?.addEventListener('click', async () => {
    const viewer = document.getElementById('arModelViewer');
    const status = document.getElementById('arViewerStatus');
    if (!viewer) return;
    if (!viewer.canActivateAR) {
      const message = 'Este navegador o dispositivo no admite AR. Prueba desde un teléfono compatible y abre el sitio con HTTPS.';
      console.warn(message);
      if (status) status.textContent = message;
      return;
    }

    try {
      // Must be called directly from this tap so mobile browsers retain the
      // user gesture required to launch the camera / native AR viewer.
      viewer.activateAR();
    } catch (error) {
      console.error('No se pudo iniciar la cámara AR:', error);
      if (status) status.textContent = 'No se pudo abrir AR. Revisa los permisos de cámara e inténtalo de nuevo desde un dispositivo compatible.';
    }
  });
  document.getElementById('btnDownloadARGlb')?.addEventListener('click', () => {
    if (!currentGlbUrl) return;
    const link = document.createElement('a');
    link.href = currentGlbUrl;
    link.download = currentFileName;
    link.click();
  });
}
