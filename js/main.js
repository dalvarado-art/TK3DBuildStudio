import * as THREE from 'three';
    import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
    import { TransformControls } from 'three/addons/controls/TransformControls.js';
    import { STLLoader } from 'three/addons/loaders/STLLoader.js';
    import { KNEX_COLORS, PRELOADED_PARTS } from './catalog-data.js';
    import { loadStlFile, createGreenConnectorGeometry, createGrey45ConnectorGeometry, createWhite8WayConnectorGeometry, createMediumGearGeometry, createSmallGearGeometry, createBlueRodGeometry } from './geometry-factories.js';
    import { db } from './storage/catalog-db.js';
    import { state } from './state.js';
import { initMobileAndPwaSupport, shareOrDownloadFile } from './mobile-pwa.js';
import { closeARViewer, initARViewerControls, openARViewer } from './ar-viewer.js';

    // =========================================================================
    // 4. ESTADO GLOBAL DE LA APLICACIÓN
    // =========================================================================
    // El estado compartido vive en ./state.js.

    // =========================================================================
    // 5. ESCENA THREE.JS, CÁMARAS, LUCES, VIEWCUBE Y CONTROLES CAD
    // =========================================================================
    const viewport = document.getElementById('viewportContainer');
    const scene = new THREE.Scene();

    const frustumSize = 220;
    const aspect = viewport.clientWidth / Math.max(viewport.clientHeight, 1);
    const orthoCamera = new THREE.OrthographicCamera(
      (frustumSize * aspect) / -2,
      (frustumSize * aspect) / 2,
      frustumSize / 2,
      frustumSize / -2,
      0.1,
      4000
    );
    const perspCamera = new THREE.PerspectiveCamera(42, aspect, 0.1, 4000);
    let activeCamera = orthoCamera;

    let auxiliaryRenderer = null;
    function getAuxiliaryRenderer(width, height) {
      if (!auxiliaryRenderer) {
        auxiliaryRenderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
        auxiliaryRenderer.setPixelRatio(1);
      }
      auxiliaryRenderer.setSize(width, height);
      return auxiliaryRenderer;
    }

    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.setSize(viewport.clientWidth, viewport.clientHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    viewport.appendChild(renderer.domElement);
    renderer.domElement.addEventListener('webglcontextlost', (event) => {
      event.preventDefault();
      showToast('El visor 3D se pausó. Esperando a que el navegador lo recupere…', 'warning');
    }, false);
    renderer.domElement.addEventListener('webglcontextrestored', () => {
      onWindowResize();
      showToast('El visor 3D se recuperó.', 'success');
    }, false);

    // Iluminación estudio CAD
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.72);
    scene.add(ambientLight);

    const dirLight1 = new THREE.DirectionalLight(0xffffff, 0.95);
    dirLight1.position.set(140, 240, 160);
    dirLight1.castShadow = true;
    dirLight1.shadow.mapSize.width = 2048;
    dirLight1.shadow.mapSize.height = 2048;
    dirLight1.shadow.camera.near = 10;
    dirLight1.shadow.camera.far = 900;
    const dShadow = 220;
    dirLight1.shadow.camera.left = -dShadow;
    dirLight1.shadow.camera.right = dShadow;
    dirLight1.shadow.camera.top = dShadow;
    dirLight1.shadow.camera.bottom = -dShadow;
    dirLight1.shadow.bias = -0.0005;
    scene.add(dirLight1);

    const dirLight2 = new THREE.DirectionalLight(0xa5b4fc, 0.35);
    dirLight2.position.set(-160, 120, -140);
    scene.add(dirLight2);

    // Plano receptor de sombras y rejilla
    const shadowPlaneMat = new THREE.ShadowMaterial({ opacity: 0.22 });
    const shadowPlane = new THREE.Mesh(new THREE.PlaneGeometry(1400, 1400), shadowPlaneMat);
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = -0.02;
    shadowPlane.receiveShadow = true;
    scene.add(shadowPlane);

    let gridHelper = null;
    let subGridHelper = null;
    function rebuildSceneGrid() {
      [gridHelper, subGridHelper].forEach(helper => {
        if (!helper) return;
        scene.remove(helper);
        helper.geometry.dispose();
        if (Array.isArray(helper.material)) helper.material.forEach(material => material.dispose());
        else helper.material.dispose();
      });
      const isDark = state.theme === 'dark';
      const mainColor = isDark ? 0x454f63 : 0x94a3b8;
      const subColor = isDark ? 0x313846 : 0xcbd5e1;
      gridHelper = new THREE.GridHelper(600, 30, mainColor, mainColor);
      subGridHelper = new THREE.GridHelper(600, 120, subColor, subColor);
      subGridHelper.position.y = -0.01;
      const showGrid = document.getElementById('chkLayerGrid')?.checked ?? true;
      gridHelper.visible = showGrid;
      subGridHelper.visible = showGrid;
      scene.add(subGridHelper);
      scene.add(gridHelper);
    }
    rebuildSceneGrid();

    // Controles de Órbita y Transformación
    const orbitControls = new OrbitControls(activeCamera, renderer.domElement);
    orbitControls.enableDamping = true;
    orbitControls.dampingFactor = 0.08;
    orbitControls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
    orbitControls.zoomToCursor = true;
    // Límites de zoom: evitan meterse dentro de una pieza y ver todo de un color
    orbitControls.minZoom = 0.2;
    orbitControls.maxZoom = 12;
    orbitControls.minDistance = 20;
    orbitControls.maxDistance = 2000;
    orbitControls.screenSpacePanning = true;

    function updateOrbitMouseMapping() {
      if (state.spaceKeyPressed) {
        orbitControls.mouseButtons = {
          LEFT: THREE.MOUSE.PAN,
          MIDDLE: THREE.MOUSE.PAN,
          RIGHT: THREE.MOUSE.ROTATE
        };
      } else if (state.transformMode === 'orbit') {
        orbitControls.mouseButtons = {
          LEFT: THREE.MOUSE.ROTATE,
          MIDDLE: THREE.MOUSE.PAN,
          RIGHT: THREE.MOUSE.ROTATE
        };
      } else {
        orbitControls.mouseButtons = {
          LEFT: null,
          MIDDLE: THREE.MOUSE.PAN,
          RIGHT: THREE.MOUSE.ROTATE
        };
      }
    }
    updateOrbitMouseMapping();

    const transformControls = new TransformControls(activeCamera, renderer.domElement);
    transformControls.setSize(0.85);
    scene.add(transformControls);
    scene.add(state.gizmoProxy);
    scene.add(state.portEditor.markersGroup);

    const joinPortMarkersGroup = new THREE.Group();
    joinPortMarkersGroup.name = 'joinPortMarkers';
    scene.add(joinPortMarkersGroup);
    const joinPortMarkerGeometry = new THREE.SphereGeometry(4.6, 16, 12);

    // Guías visuales de encaje magnético
    const snapIndicatorRing = new THREE.Mesh(
      new THREE.RingGeometry(3.2, 4.6, 28),
      new THREE.MeshBasicMaterial({ color: 0x13D18D, side: THREE.DoubleSide, transparent: true, opacity: 0.9, depthTest: false })
    );
    snapIndicatorRing.visible = false;
    scene.add(snapIndicatorRing);

    const snapConnectorLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
      new THREE.LineBasicMaterial({ color: 0x13D18D, transparent: true, opacity: 0.85, depthTest: false })
    );
    snapConnectorLine.visible = false;
    scene.add(snapConnectorLine);

    const elevationDropLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
      new THREE.LineDashedMaterial({ color: 0x567DF6, dashSize: 2, gapSize: 1.5, transparent: true, opacity: 0.7 })
    );
    elevationDropLine.visible = false;
    scene.add(elevationDropLine);

    transformControls.addEventListener('dragging-changed', (e) => {
      orbitControls.enabled = !e.value;
      if (e.value && state.selectedInstance) {
        state.gizmoIndependent = state.altModifierPressed;
        state.gizmoIndependentReleased = false;
        state.gizmoProxyLastPos.copy(state.gizmoProxy.position);
        state.gizmoProxyLastQuat.copy(state.gizmoProxy.quaternion);
      } else if (!e.value && state.selectedInstance) {
        pushHistorySnapshot();
        scheduleAutoSave();
        state.gizmoIndependent = false;
        state.gizmoIndependentReleased = false;
      }
    });

    transformControls.addEventListener('objectChange', () => {
      if (!state.selectedInstance) return;
      state.anchoredFlexibleRodsDirty = true;
      if (state.altModifierPressed) state.gizmoIndependent = true;
      const members = state.gizmoIndependent
        ? [state.selectedInstance]
        : (gizmoConnectedMembers.length ? gizmoConnectedMembers : getActiveSelectionMembers());
      const deltaPos = state.gizmoProxy.position.clone().sub(state.gizmoProxyLastPos);
      const deltaQuat = state.gizmoProxy.quaternion.clone().multiply(state.gizmoProxyLastQuat.clone().invert());
      const pivot = state.gizmoProxyLastPos.clone();

      members.forEach(m => {
        if (deltaPos.lengthSq() > 0) {
          m.mesh.position.add(deltaPos);
        }
        if (!deltaQuat.equals(new THREE.Quaternion())) {
          if (state.gizmoIndependent) {
            // A single piece rotates around its own origin, not the assembly pivot.
            m.mesh.quaternion.premultiply(deltaQuat);
          } else {
            m.mesh.position.sub(pivot).applyQuaternion(deltaQuat).add(pivot).add(deltaPos);
            m.mesh.quaternion.premultiply(deltaQuat);
          }
        }
      });
      if (state.gizmoIndependent && !state.gizmoIndependentReleased) {
        releaseHingeAttachmentsForMoved(members, true);
        state.gizmoIndependentReleased = true;
      }
      releaseHingeAttachmentsForMoved(members);
      updateHingeAttachmentsForMoved(members);

      state.gizmoProxyLastPos.copy(state.gizmoProxy.position);
      state.gizmoProxyLastQuat.copy(state.gizmoProxy.quaternion);
      updateInspectorUI();
      updateSceneNotesPositions();
    });

    // =========================================================================
    // 6. VIEWCUBE 3D INTERACTIVO Y VISTAS DE CÁMARA
    // =========================================================================
    const VC_ADJACENT_MAP = {
      FRONT:  { up: 'TOP', down: 'BOTTOM', left: 'LEFT', right: 'RIGHT' },
      BACK:   { up: 'TOP', down: 'BOTTOM', left: 'RIGHT', right: 'LEFT' },
      RIGHT:  { up: 'TOP', down: 'BOTTOM', left: 'FRONT', right: 'BACK' },
      LEFT:   { up: 'TOP', down: 'BOTTOM', left: 'BACK', right: 'FRONT' },
      TOP:    { up: 'BACK', down: 'FRONT', left: 'LEFT', right: 'RIGHT' },
      BOTTOM: { up: 'FRONT', down: 'BACK', left: 'LEFT', right: 'RIGHT' }
    };

    function updateViewCubeArrows() {
      const arrows = document.querySelectorAll('.vc-nav-arrow');
      const isOrthogonalFace = Boolean(VC_ADJACENT_MAP[state.currentView]);
      arrows.forEach(btn => {
        if (isOrthogonalFace) btn.classList.remove('hidden');
        else btn.classList.add('hidden');
      });
    }

    function setCameraView(viewName) {
      state.cameraFocusAnim = null;
      state.currentView = viewName;
      const target = viewName === 'ISO'
        ? new THREE.Vector3(0, 0, 0)
        : orbitControls.target.clone();
      // The ISO grid's near corner can sit behind the camera when it is only
      // 240 units from the origin. Move back while the orthographic fit below
      // preserves the same on-screen grid size.
      const dist = viewName === 'ISO' ? 500 : 240;
      const offsets = {
        ISO:    new THREE.Vector3(dist * 0.72, dist * 0.62, dist * 0.72),
        FRONT:  new THREE.Vector3(0, 0, dist),
        BACK:   new THREE.Vector3(0, 0, -dist),
        RIGHT:  new THREE.Vector3(dist, 0, 0),
        LEFT:   new THREE.Vector3(-dist, 0, 0),
        TOP:    new THREE.Vector3(0, dist, 0.001),
        BOTTOM: new THREE.Vector3(0, -dist, 0.001)
      };
      const offset = offsets[viewName] || offsets.ISO;
      activeCamera.position.copy(target).add(offset);
      activeCamera.lookAt(target);
      if (viewName === 'ISO' && activeCamera.isOrthographicCamera) {
        // Fit the actual projected grid corners to the viewport. A fixed zoom
        // fails when the viewport aspect ratio or camera projection changes.
        activeCamera.updateMatrixWorld(true);
        const halfGrid = 300;
        const gridCorners = [
          new THREE.Vector3(-halfGrid, 0, -halfGrid),
          new THREE.Vector3(-halfGrid, 0, halfGrid),
          new THREE.Vector3(halfGrid, 0, -halfGrid),
          new THREE.Vector3(halfGrid, 0, halfGrid)
        ].map(corner => corner.applyMatrix4(activeCamera.matrixWorldInverse));
        const minX = Math.min(...gridCorners.map(corner => corner.x));
        const maxX = Math.max(...gridCorners.map(corner => corner.x));
        const minY = Math.min(...gridCorners.map(corner => corner.y));
        const maxY = Math.max(...gridCorners.map(corner => corner.y));
        const aspect = viewport.clientWidth / Math.max(viewport.clientHeight, 1);
        const margin = 0.96;
        activeCamera.zoom = Math.min(
          (frustumSize * aspect * margin) / (maxX - minX),
          (frustumSize * margin) / (maxY - minY)
        );
        activeCamera.updateProjectionMatrix();
      }
      orbitControls.update();

      const badge = document.getElementById('currentViewBadge');
      if (badge) badge.textContent = viewName === 'ISO' ? '3D ISO' : viewName;
      const lockBanner = document.getElementById('planarLockBanner');
      if (lockBanner) {
        if (viewName !== 'ISO' && state.isOrthographic) lockBanner.classList.remove('hidden');
        else lockBanner.classList.add('hidden');
      }
      updateViewCubeArrows();
    }

    function syncViewCubeOrientation() {
      const cubeEl = document.getElementById('viewCube3D');
      if (!cubeEl) return;
      // Convertir rotación de Three.js (+Y arriba) al espacio CSS 3D (+Y abajo)
      const q = activeCamera.quaternion.clone().invert();
      const flipY = new THREE.Matrix4().makeScale(1, -1, 1);
      const m = new THREE.Matrix4().makeRotationFromQuaternion(q);
      const cssMat = flipY.clone().multiply(m).multiply(flipY);
      const e = cssMat.elements;
      cubeEl.style.transform = `matrix3d(${e[0]},${e[1]},${e[2]},${e[3]},${e[4]},${e[5]},${e[6]},${e[7]},${e[8]},${e[9]},${e[10]},${e[11]},${e[12]},${e[13]},${e[14]},${e[15]})`;
    }

    // =========================================================================
    // 7. CARGA Y DETECCIÓN DE GEOMETRÍAS Y PUERTOS K'NEX
    // =========================================================================
    const stlLoader = new STLLoader();
    if (location.protocol === 'file:') {
      alert('Para ver los modelos STL, abre el proyecto con Live Server o GitHub Pages (no con doble clic).');
    }

    function autoDetectPortsFromGeometry(geom, part) {
      geom.computeBoundingBox();
      const bb = geom.boundingBox;
      const size = new THREE.Vector3();
      bb.getSize(size);
      const center = new THREE.Vector3();
      bb.getCenter(center);

      if (part.category === 'Ejes') {
        const axes = [
          { axis: 'x', len: size.x, min: bb.min.x, max: bb.max.x },
          { axis: 'y', len: size.y, min: bb.min.y, max: bb.max.y },
          { axis: 'z', len: size.z, min: bb.min.z, max: bb.max.z }
        ].sort((a, b) => b.len - a.len);
        const main = axes[0];
        const half = main.len / 2;
        const inset = Math.min(3.1, half * 0.45);
        const dirA = new THREE.Vector3(); dirA[main.axis] = 1;
        const dirB = new THREE.Vector3(); dirB[main.axis] = -1;
        const posA = dirA.clone().multiplyScalar(half - inset);
        const posB = dirB.clone().multiplyScalar(half - inset);
        const forceFitGrooveInset = Math.min(7.5, half * 0.3);
        const forceFitHalfLength = Math.max(2, half - forceFitGrooveInset);
        const forceFitUpperInset = Math.min(4, half * 0.18);
        return [
          { type: 'slot', pos: posA.toArray(), dir: dirA.toArray() },
          { type: 'slot', pos: posB.toArray(), dir: dirB.toArray() },
          {
            type: 'clip', pos: [0, 0, 0], dir: [0, 1, 0], axisDir: dirA.toArray(),
            halfLength: Math.max(2, half - 4),
            forceFitHalfLength,
            forceFitMinOffset: -forceFitHalfLength,
            forceFitMaxOffset: Math.max(1, forceFitHalfLength - forceFitUpperInset)
          }
        ];
      }
      return [
        { type: 'hole', pos: [0, 0, 0], dir: [0, 1, 0] }
      ];
    }

    async function getPartGeometry(part) {
      if (state.geometryCache.has(part.id)) {
        return state.geometryCache.get(part.id);
      }
      if (part.flexibleSourceId) {
        const sourcePart = state.partsCatalog.find(p => p.id === part.flexibleSourceId);
        if (!sourcePart) throw new Error(`No se encontró la geometría base para ${part.name}.`);
        const sourceGeometry = await getPartGeometry(sourcePart);
        part.ports = JSON.parse(JSON.stringify(sourcePart.ports || []));
        part._portsNormalized = sourcePart._portsNormalized;
        state.geometryCache.set(part.id, sourceGeometry);
        return sourceGeometry;
      }
      let geom = null;
      let usedProceduralFallback = false;
      if (!part.forceProcedural) {
        try {
          let buffer = part.stlBuffer || null;
          if (!buffer && part.stlUrl) {
            buffer = await loadStlFile(part.stlUrl);
          }
          if (buffer) {
            geom = stlLoader.parse(buffer);
          }
        } catch (err) {
          console.warn('Error cargando STL, usando respaldo procedural:', part.name, err);
        }
      }
      if (!geom || !geom.attributes || !geom.attributes.position || geom.attributes.position.count === 0) {
        usedProceduralFallback = true;
        if (part.fallbackProcedural === 'grey_45_connector') geom = createGrey45ConnectorGeometry();
        else if (part.fallbackProcedural === 'white_8way_connector') geom = createWhite8WayConnectorGeometry();
        else if (part.fallbackProcedural === 'medium_gear') geom = createMediumGearGeometry();
        else if (part.fallbackProcedural === 'small_gear') geom = createSmallGearGeometry();
        else if (part.category === 'Ejes') geom = createBlueRodGeometry();
        else geom = createGreenConnectorGeometry();
      }
      if (usedProceduralFallback && Array.isArray(part.fallbackPorts)) {
        part.ports = JSON.parse(JSON.stringify(part.fallbackPorts));
      }

      if (Array.isArray(part.geometryGroups) && part.geometryGroups.length) {
        geom.clearGroups();
        part.geometryGroups.forEach(group => {
          geom.addGroup(group.start || 0, group.count, group.materialIndex);
        });
      }

      const scale = Number(part.scale) || 1;
      if (scale !== 1) geom.scale(scale, scale, scale);

      geom.computeBoundingBox();
      const bb = geom.boundingBox;
      const center = new THREE.Vector3();
      bb.getCenter(center);

      // Centrar en X/Y/Z manteniendo relación de puertos
      const shift = center.clone();
      geom.translate(-shift.x, -shift.y, -shift.z);
      geom.computeVertexNormals();

      // Rotar piezas planas para quedar acostadas sobre el plano X-Z por defecto
      if (!part.rawOrientation) {
        geom.rotateX(-Math.PI / 2);
      }

      // Ajustar coordenadas de puertos al nuevo espacio centrado y rotado
      if (!part._portsNormalized) {
        if ((!part.ports || part.ports.length === 0) && part.autoDetectedPorts) {
          part.ports = autoDetectPortsFromGeometry(geom, part);
        } else if (part.ports && part.ports.length > 0) {
          part.ports = part.ports.map(p => {
            const vPos = new THREE.Vector3(...p.pos).sub(shift);
            const vDir = new THREE.Vector3(...p.dir).normalize();
            if (!part.rawOrientation) {
              vPos.applyAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
              vDir.applyAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
            }
            const out = { ...p, pos: vPos.toArray(), dir: vDir.toArray() };
            if (p.axisDir) {
              const vAx = new THREE.Vector3(...p.axisDir).normalize();
              if (!part.rawOrientation) vAx.applyAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
              out.axisDir = vAx.toArray();
            }
            return out;
          });
        }
        part._portsNormalized = true;
      }

      if (Array.isArray(part.hingePivotRaw) && !part._hingePivotNormalized) {
        const pivot = new THREE.Vector3(...part.hingePivotRaw).sub(shift);
        if (!part.rawOrientation) pivot.applyAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
        part._hingePivotNormalized = pivot.toArray();
      }

      state.geometryCache.set(part.id, geom);
      return geom;
    }

    // =========================================================================
    // 8. INSTANCIACIÓN, SELECCIÓN, GRUPOS Y MANIPULACIÓN DE PIEZAS
    // =========================================================================
    function createPartMesh(geom, colorHex, materialColors = null, materialOptions = null) {
      const hasMultipleMaterials = Array.isArray(materialColors) && materialColors.length > 1;
      const makeMaterial = color => new THREE.MeshStandardMaterial({
        color: new THREE.Color(color),
        roughness: Number.isFinite(materialOptions?.roughness) ? materialOptions.roughness : 0.34,
        metalness: Number.isFinite(materialOptions?.metalness) ? materialOptions.metalness : 0.06
      });
      const mat = hasMultipleMaterials
        ? materialColors.map((partColor, index) => makeMaterial(index === 0 ? (colorHex || partColor) : partColor))
        : makeMaterial(colorHex);
      const mesh = new THREE.Mesh(geom, mat);
      if (hasMultipleMaterials) mesh.userData.primaryColorMaterialIndex = 0;
      mesh.castShadow = true;
      mesh.receiveShadow = true;

      const edgesGeom = new THREE.EdgesGeometry(geom, 32);
      const edgesMat = new THREE.LineBasicMaterial({ color: 0x0f172a, transparent: true, opacity: 0.25 });
      const edges = new THREE.LineSegments(edgesGeom, edgesMat);
      edges.name = 'partEdges';
      edges.visible = document.getElementById('chkLayerEdges')?.checked ?? true;
      mesh.add(edges);
      return mesh;
    }

    function extractGeometryRange(sourceGeometry, startVertex, vertexCount) {
      const source = sourceGeometry.index ? sourceGeometry.toNonIndexed() : sourceGeometry;
      const geometry = new THREE.BufferGeometry();
      Object.entries(source.attributes).forEach(([name, attribute]) => {
        const start = startVertex * attribute.itemSize;
        const end = (startVertex + vertexCount) * attribute.itemSize;
        geometry.setAttribute(name, new THREE.BufferAttribute(
          attribute.array.slice(start, end),
          attribute.itemSize,
          attribute.normalized
        ));
      });
      geometry.computeBoundingBox();
      geometry.computeBoundingSphere();
      return geometry;
    }

    function createHingeMesh(geometry, colorHex, part, angleDeg = 0) {
      const root = new THREE.Group();
      root.name = 'hingeAssembly';
      const fixedGeometry = extractGeometryRange(geometry, 0, part.hingeFixedVertexCount);
      const movingGeometry = extractGeometryRange(geometry, part.hingeMovingVertexStart, part.hingeMovingVertexCount);
      const fixedMesh = createPartMesh(fixedGeometry, colorHex || part.materialColors[0]);
      const movingMesh = createPartMesh(movingGeometry, part.materialColors[1]);
      const pivot = new THREE.Vector3(...part._hingePivotNormalized);
      const hingeJoint = new THREE.Group();
      hingeJoint.name = 'hingeJoint';
      hingeJoint.position.copy(pivot);
      movingMesh.position.copy(pivot).negate();
      hingeJoint.add(movingMesh);
      hingeJoint.rotation.y = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(Number(angleDeg) || 0, -110, 110));
      root.add(fixedMesh, hingeJoint);
      root.userData.hingeJoint = hingeJoint;
      root.userData.primaryColorMesh = fixedMesh;
      root.userData.hingeAngle = THREE.MathUtils.clamp(Number(angleDeg) || 0, -110, 110);
      return root;
    }

    function setPartMeshColor(mesh, colorHex) {
      if (!mesh) return;
      if (mesh.userData?.primaryColorMesh) {
        setPartMeshColor(mesh.userData.primaryColorMesh, colorHex);
        return;
      }
      if (!mesh.material) return;
      if (Array.isArray(mesh.material)) {
        const primaryIndex = Number.isInteger(mesh.userData.primaryColorMaterialIndex)
          ? mesh.userData.primaryColorMaterialIndex
          : 0;
        mesh.material[primaryIndex]?.color.set(colorHex);
      } else {
        mesh.material.color.set(colorHex);
      }
    }

    function getMeshMaterials(mesh) {
      if (!mesh) return [];
      const materials = [];
      mesh.traverse(node => {
        if (!node.isMesh || !node.material) return;
        materials.push(...(Array.isArray(node.material) ? node.material : [node.material]));
      });
      return materials;
    }

    function setMeshEmissive(mesh, colorHex, intensity) {
      getMeshMaterials(mesh).forEach(material => {
        if (!material.emissive) return;
        material.emissive.setHex(colorHex);
        material.emissiveIntensity = intensity;
      });
    }

    function createFlexibleRodBaseGeometry(sourceGeometry) {
      sourceGeometry.computeBoundingBox();
      const box = sourceGeometry.boundingBox;
      const size = new THREE.Vector3();
      box.getSize(size);
      const axis = size.x >= size.y && size.x >= size.z ? 0 : size.y >= size.z ? 1 : 2;
      const attr = sourceGeometry.attributes.position;
      const vertices = [];
      const index = sourceGeometry.index;
      const vertexCount = index ? index.count : attr.count;
      const maxAxialStep = 2.5;
      const appendTriangle = (a, b, c) => {
        vertices.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
      };
      const interpolate = (a, b, c, i, j, steps) => new THREE.Vector3(
        a.x + ((b.x - a.x) * i + (c.x - a.x) * j) / steps,
        a.y + ((b.y - a.y) * i + (c.y - a.y) * j) / steps,
        a.z + ((b.z - a.z) * i + (c.z - a.z) * j) / steps
      );

      for (let face = 0; face < vertexCount; face += 3) {
        const ia = index ? index.getX(face) : face;
        const ib = index ? index.getX(face + 1) : face + 1;
        const ic = index ? index.getX(face + 2) : face + 2;
        const a = new THREE.Vector3(attr.getX(ia), attr.getY(ia), attr.getZ(ia));
        const b = new THREE.Vector3(attr.getX(ib), attr.getY(ib), attr.getZ(ib));
        const c = new THREE.Vector3(attr.getX(ic), attr.getY(ic), attr.getZ(ic));
        const axialSpan = Math.max(
          Math.abs(a.getComponent(axis) - b.getComponent(axis)),
          Math.abs(b.getComponent(axis) - c.getComponent(axis)),
          Math.abs(c.getComponent(axis) - a.getComponent(axis))
        );
        const steps = Math.min(24, Math.max(1, Math.ceil(axialSpan / maxAxialStep)));
        for (let i = 0; i < steps; i++) {
          for (let j = 0; j < steps - i; j++) {
            const p00 = interpolate(a, b, c, i, j, steps);
            const p10 = interpolate(a, b, c, i + 1, j, steps);
            const p01 = interpolate(a, b, c, i, j + 1, steps);
            appendTriangle(p00, p10, p01);
            if (j < steps - i - 1) {
              const p11 = interpolate(a, b, c, i + 1, j + 1, steps);
              appendTriangle(p10, p11, p01);
            }
          }
        }
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
      geometry.computeVertexNormals();
      geometry.computeBoundingBox();
      geometry.computeBoundingSphere();
      return geometry;
    }

    function normalizeFlexibleBends(opts = {}) {
      const isValidBend = bend => Array.isArray(bend) && bend.length === 3 && bend.every(Number.isFinite);
      if (Array.isArray(opts.flexBends) && opts.flexBends.length === 3 && opts.flexBends.every(isValidBend)) {
        return opts.flexBends.map(bend => bend.slice());
      }
      const legacyCenterBend = isValidBend(opts.flexBend) ? opts.flexBend.slice() : [0, 0, 0];
      return [[0, 0, 0], legacyCenterBend, [0, 0, 0]];
    }

    function normalizeFlexibleCurveBends(value) {
      const bend = Array.isArray(value) && value.length === 3
        ? value
        : Array.isArray(value) && value.length > 0 && Array.isArray(value[0]) ? value[0] : null;
      return Array.isArray(bend) && bend.length === 3 && bend.every(Number.isFinite)
        ? bend.slice()
        : [0, 0, 0];
    }

    async function addPartInstanceToScene(partId, opts = {}) {
      const part = state.partsCatalog.find(p => p.id === partId);
      if (!part) return null;
      const geom = await getPartGeometry(part);
      const colorHex = opts.colorHex || part.colorHex || '#567DF6';
      const flexBaseGeometry = part.isFlexible ? createFlexibleRodBaseGeometry(geom) : null;
      const mesh = part.isHinge
        ? createHingeMesh(geom, colorHex, part, opts.hingeAngle)
        : createPartMesh(part.isFlexible ? flexBaseGeometry.clone() : geom, colorHex, part.materialColors, part.materialOptions);

      if (opts.position) {
        mesh.position.fromArray(opts.position);
      } else {
        geom.computeBoundingBox();
        const bb = geom.boundingBox;
        const minY = bb.min.y;
        const partSize = new THREE.Vector3();
        bb.getSize(partSize);

        // Calcular cajas ocupadas en el plano X-Z por las piezas existentes
        const existingBoxes = state.sceneInstances
          .filter(inst => inst.mesh && inst.mesh.visible)
          .map(inst => {
            inst.mesh.updateMatrixWorld(true);
            return new THREE.Box3().setFromObject(inst.mesh);
          });

        const margin = 4.0;
        const halfW = partSize.x / 2 + margin;
        const halfD = partSize.z / 2 + margin;
        const baseX = orbitControls.target.x;
        const baseZ = orbitControls.target.z;

        const isPositionFree = (cx, cz) => {
          const testBox = new THREE.Box3(
            new THREE.Vector3(cx - halfW, -10, cz - halfD),
            new THREE.Vector3(cx + halfW, 50, cz + halfD)
          );
          return !existingBoxes.some(b =>
            testBox.min.x < b.max.x && testBox.max.x > b.min.x &&
            testBox.min.z < b.max.z && testBox.max.z > b.min.z
          );
        };

        let chosenX = baseX;
        let chosenZ = baseZ;
        if (!isPositionFree(chosenX, chosenZ)) {
          const step = 12;
          let found = false;
          for (let radius = step; radius <= 480 && !found; radius += step) {
            for (let dx = -radius; dx <= radius && !found; dx += step) {
              for (let dz = -radius; dz <= radius && !found; dz += step) {
                if (Math.abs(dx) !== radius && Math.abs(dz) !== radius) continue;
                if (isPositionFree(baseX + dx, baseZ + dz)) {
                  chosenX = baseX + dx;
                  chosenZ = baseZ + dz;
                  found = true;
                }
              }
            }
          }
        }

        mesh.position.set(chosenX, -minY, chosenZ);
      }

      if (opts.quaternion) {
        mesh.quaternion.fromArray(opts.quaternion);
      } else if (Array.isArray(part.defaultQuaternion)) {
        mesh.quaternion.fromArray(part.defaultQuaternion);
      }
      mesh.scale.x = opts.mirrored ? -1 : 1;

      const uid = opts.uid || ('inst_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7));
      const inst = {
        uid,
        partId: part.id,
        orientationVersion: Number(part.orientationVersion) || 0,
        colorHex,
        layerId: opts.layerId || state.activeLayerId || 'layer_default',
        groupId: opts.groupId || null,
        mirrored: Boolean(opts.mirrored),
        isFlexible: Boolean(part.isFlexible),
        isHinge: Boolean(part.isHinge),
        hingeAngle: part.isHinge ? THREE.MathUtils.clamp(Number(opts.hingeAngle) || 0, -110, 110) : null,
        hingeJoint: part.isHinge ? mesh.userData.hingeJoint : null,
        initialPosition: Array.isArray(opts.initialPosition) && opts.initialPosition.length === 3 && opts.initialPosition.every(Number.isFinite)
          ? opts.initialPosition.slice()
          : mesh.position.toArray(),
        initialQuaternion: Array.isArray(opts.initialQuaternion) && opts.initialQuaternion.length === 4 && opts.initialQuaternion.every(Number.isFinite)
          ? opts.initialQuaternion.slice()
          : mesh.quaternion.toArray(),
        flexBends: part.isFlexible ? normalizeFlexibleBends(opts) : null,
        flexCurveBends: part.isFlexible ? normalizeFlexibleCurveBends(opts.flexCurveBends) : null,
        flexIgnoreAutoSag: part.isFlexible ? Boolean(opts.flexIgnoreAutoSag) : false,
        flexAnchors: part.isFlexible && Array.isArray(opts.flexAnchors)
          ? [opts.flexAnchors[0] || null, opts.flexAnchors[1] || null]
          : [null, null],
        hingeAttachments: part.isHinge && Array.isArray(opts.hingeAttachments)
          ? JSON.parse(JSON.stringify(opts.hingeAttachments))
          : [],
        hingeConnectionsCaptured: false,
        flexBaseGeometry,
        flexAxisIndex: null,
        mesh
      };
      if (inst.isFlexible) {
        geom.computeBoundingBox();
        const size = new THREE.Vector3();
        geom.boundingBox.getSize(size);
        inst.flexAxisIndex = size.x >= size.y && size.x >= size.z ? 0 : size.y >= size.z ? 1 : 2;
        const maxBend = size.getComponent(inst.flexAxisIndex) * 0.16;
        inst.flexBends = inst.flexBends.map(bend => {
          const offset = new THREE.Vector3(...bend);
          offset.setComponent(inst.flexAxisIndex, 0);
          if (offset.length() > maxBend) offset.setLength(maxBend);
          return offset.toArray();
        });
      }
      mesh.traverse(node => { node.userData.instance = inst; });
      scene.add(mesh);
      state.sceneInstances.push(inst);
      state.anchoredFlexibleRodsDirty = true;
      if (inst.isFlexible) deformFlexibleInstance(inst);

      updateSceneCountBadge();
      if (!opts.silent) {
        selectInstance(inst);
        pushHistorySnapshot();
        scheduleAutoSave();
        setStatus(`Añadido: ${part.name}`);
      }
      return inst;
    }

    function getFlexibleEndpoints(inst) {
      const geom = inst.flexBaseGeometry;
      geom.computeBoundingBox();
      const box = geom.boundingBox;
      const axis = inst.flexAxisIndex;
      const center = box.getCenter(new THREE.Vector3());
      const endpoints = [center.clone(), center.clone()];
      const bounds = [box.min.getComponent(axis), box.max.getComponent(axis)];
      endpoints[0].setComponent(axis, bounds[0]);
      endpoints[1].setComponent(axis, bounds[1]);
      const anchoredEnds = [false, false];
      const part = state.partsCatalog.find(item => item.id === inst.partId);
      const endPorts = [0, 1].map(endIndex => (part?.ports || [])
        .filter(port => port.type === 'slot')
        .sort((a, b) => Math.abs(a.pos[axis] - bounds[endIndex]) - Math.abs(b.pos[axis] - bounds[endIndex]))[0]);
      (inst.flexAnchors || []).forEach((anchor, endIndex) => {
        if (!anchor) return;
        const support = state.sceneInstances.find(item => item.uid === anchor.instanceUid);
        if (!support || !support.mesh || support.isFlexible) return;
        const port = getInstanceWorldPorts(support).find(item => item.index === anchor.portIndex);
        if (!port) return;
        anchoredEnds[endIndex] = true;
        const inset = endPorts[endIndex] ? Math.abs(endPorts[endIndex].pos[axis] - bounds[endIndex]) : 0;
        const endpointWorld = port.worldPos.clone().addScaledVector(port.worldDir, -inset);
        endpoints[endIndex].copy(inst.mesh.worldToLocal(endpointWorld));
      });
      const bend = new THREE.Vector3(...(inst.flexCurveBends || [0, 0, 0]));
      if (bend.lengthSq() > 0.0001) {
        const chord = endpoints[1].clone().sub(endpoints[0]);
        const chordLength = chord.length();
        const rodLength = Math.max(bounds[1] - bounds[0], 0.001);
        const bendHeight = Math.min(bend.length(), rodLength * 0.46);
        const halfArc = rodLength * 0.46;
        const inset = halfArc - Math.sqrt(Math.max(0, halfArc * halfArc - bendHeight * bendHeight));
        if (chordLength > 0.001 && inset > 0) {
          chord.normalize();
          if (!anchoredEnds[0]) endpoints[0].addScaledVector(chord, inset);
          if (!anchoredEnds[1]) endpoints[1].addScaledVector(chord, -inset);
        }
      }
      return endpoints;
    }

    function getFlexibleAutoSag(inst, start, end) {
      if (inst.flexIgnoreAutoSag) return new THREE.Vector3();
      const bothEndsSupported = inst.flexAnchors?.length === 2 && inst.flexAnchors.every(anchor => {
        if (!anchor) return false;
        const support = state.sceneInstances.find(item => item.uid === anchor.instanceUid);
        return Boolean(support?.mesh && !support.isFlexible && getInstanceWorldPorts(support).some(port => port.index === anchor.portIndex));
      });
      if (!bothEndsSupported) return new THREE.Vector3();

      const axis = inst.flexAxisIndex;
      const box = inst.flexBaseGeometry.boundingBox;
      const rodLength = box.max.getComponent(axis) - box.min.getComponent(axis);
      const chord = end.clone().sub(start);
      const chordLength = chord.length();
      if (chordLength <= 0.001 || chordLength >= rodLength) return new THREE.Vector3();

      const sag = Math.sqrt((3 * chordLength * (rodLength - chordLength)) / 8);
      const localDown = new THREE.Vector3(0, -1, 0).applyQuaternion(inst.mesh.quaternion.clone().invert());
      const chordDirection = chord.normalize();
      const bendDirection = localDown.addScaledVector(chordDirection, -localDown.dot(chordDirection));
      if (bendDirection.lengthSq() < 0.0001) {
        const perpendicular = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)]
          .sort((a, b) => Math.abs(a.dot(chordDirection)) - Math.abs(b.dot(chordDirection)))[0];
        bendDirection.copy(perpendicular);
        bendDirection.addScaledVector(chordDirection, -bendDirection.dot(chordDirection));
      }
      return bendDirection.lengthSq() > 0.0001
        ? bendDirection.normalize().multiplyScalar(Math.min(sag, rodLength * 0.18))
        : new THREE.Vector3();
    }

    function getFlexibleEndpointDirections(inst) {
      const axis = new THREE.Vector3().setComponent(inst.flexAxisIndex, 1);
      const directions = [axis.clone(), axis.clone().negate()];
      inst.mesh.updateMatrixWorld(true);
      (inst.flexAnchors || []).forEach((anchor, endIndex) => {
        if (!anchor) return;
        const support = state.sceneInstances.find(item => item.uid === anchor.instanceUid);
        if (!support?.mesh || support.isFlexible) return;
        const port = getInstanceWorldPorts(support).find(item => item.index === anchor.portIndex);
        if (!port) return;
        directions[endIndex] = port.worldDir.clone()
          .transformDirection(inst.mesh.matrixWorld.clone().invert())
          .normalize();
      });
      return directions;
    }

    function createFlexibleCurveInfo(inst) {
      const endpoints = getFlexibleEndpoints(inst);
      const [start, end] = endpoints;
      const box = inst.flexBaseGeometry.boundingBox;
      const axis = inst.flexAxisIndex;
      const rodLength = Math.max(box.max.getComponent(axis) - box.min.getComponent(axis), 0.001);
      const endpointsCenter = start.clone().add(end).multiplyScalar(0.5);
      const baseCenter = endpointsCenter.clone().add(getFlexibleAutoSag(inst, start, end));
      const center = baseCenter.clone().add(new THREE.Vector3(...(inst.flexCurveBends || [0, 0, 0])));
      // El punto draggable representa el centro real del arco. En una curva cuadrática,
      // el punto de control está al doble del desplazamiento del punto medio.
      const quadraticControl = center.clone().multiplyScalar(2).sub(endpointsCenter);
      const curve = new THREE.QuadraticBezierCurve3(start, quadraticControl, end);
      return {
        endpoints,
        curve,
        controlPoints: [center],
        baseControlPoints: [baseCenter],
      };
    }

    function sampleFlexibleCurve(info, axialFraction) {
      const u = THREE.MathUtils.clamp(axialFraction, 0, 1);
      return {
        point: info.curve.getPoint(u),
        tangent: info.curve.getTangent(u).normalize()
      };
    }

    function getFlexibleLocalFrame(inst, localPoint) {
      const geom = inst.flexBaseGeometry;
      geom.computeBoundingBox();
      const box = geom.boundingBox;
      const axis = inst.flexAxisIndex;
      const baseStart = box.min.getComponent(axis);
      const baseEnd = box.max.getComponent(axis);
      const length = Math.max(baseEnd - baseStart, 0.001);
      const curveInfo = createFlexibleCurveInfo(inst);
      const u = THREE.MathUtils.clamp((localPoint.getComponent(axis) - baseStart) / length, 0, 1);
      const sample = sampleFlexibleCurve(curveInfo, u);
      const baseCenter = box.getCenter(new THREE.Vector3());
      baseCenter.setComponent(axis, THREE.MathUtils.lerp(baseStart, baseEnd, u));
      const axisDirection = new THREE.Vector3().setComponent(axis, 1);
      const rotation = new THREE.Quaternion().setFromUnitVectors(axisDirection, sample.tangent);
      const position = sample.point.add(localPoint.clone().sub(baseCenter).applyQuaternion(rotation));
      return { position, rotation };
    }

    function deformFlexibleInstance(inst, updateEdges = true) {
      if (!inst?.isFlexible || !inst.mesh || !inst.flexBaseGeometry) return;
      const base = inst.flexBaseGeometry;
      base.computeBoundingBox();
      const box = base.boundingBox;
      const axis = inst.flexAxisIndex;
      const start = box.min.getComponent(axis);
      const end = box.max.getComponent(axis);
      const length = Math.max(end - start, 0.001);
      const axisDir = new THREE.Vector3(); axisDir.setComponent(axis, 1);
      const curveInfo = createFlexibleCurveInfo(inst);
      const src = base.attributes.position;
      const dstGeometry = inst.mesh.geometry;
      const dst = dstGeometry.attributes.position;
      const transforms = new Map();
      for (let i = 0; i < src.count; i++) {
        const original = new THREE.Vector3(src.getX(i), src.getY(i), src.getZ(i));
        const u = THREE.MathUtils.clamp((original.getComponent(axis) - start) / length, 0, 1);
        const key = Math.round(u * 10000);
        let transform = transforms.get(key);
        if (!transform) {
          const baseCenter = box.getCenter(new THREE.Vector3());
          baseCenter.setComponent(axis, THREE.MathUtils.lerp(start, end, u));
          const sample = sampleFlexibleCurve(curveInfo, u);
          const rotation = new THREE.Quaternion().setFromUnitVectors(axisDir, sample.tangent);
          const bentCenter = sample.point;
          transform = { baseCenter, bentCenter, rotation };
          transforms.set(key, transform);
        }
        const bent = original.sub(transform.baseCenter).applyQuaternion(transform.rotation).add(transform.bentCenter);
        dst.setXYZ(i, bent.x, bent.y, bent.z);
      }
      dst.needsUpdate = true;
      dstGeometry.computeVertexNormals();
      dstGeometry.computeBoundingBox();
      dstGeometry.computeBoundingSphere();
      const edges = inst.mesh.getObjectByName('partEdges');
      if (edges) {
        if (updateEdges) {
          edges.geometry.dispose();
          edges.geometry = new THREE.EdgesGeometry(dstGeometry, 32);
          edges.visible = document.getElementById('chkLayerEdges')?.checked ?? true;
          inst.flexEdgesDirty = false;
        } else {
          edges.visible = false;
          inst.flexEdgesDirty = true;
        }
      }
      updateFlexibleHandles(inst);
      inst.flexLastEndpoints = getFlexibleEndpoints(inst).map(point => point.clone());
      inst.flexLastEndpointDirections = getFlexibleEndpointDirections(inst).map(direction => direction.clone());
    }

    function refreshFlexibleInstanceEdges(inst) {
      if (!inst?.isFlexible || !inst.flexEdgesDirty) return;
      const edges = inst.mesh.getObjectByName('partEdges');
      if (!edges) return;
      edges.geometry.dispose();
      edges.geometry = new THREE.EdgesGeometry(inst.mesh.geometry, 32);
      edges.visible = document.getElementById('chkLayerEdges')?.checked ?? true;
      inst.flexEdgesDirty = false;
    }

    function refreshAllFlexibleInstanceEdges() {
      state.sceneInstances.forEach(refreshFlexibleInstanceEdges);
    }

    function updateAnchoredFlexibleRods() {
      if (!state.anchoredFlexibleRodsDirty) return;
      state.anchoredFlexibleRodsDirty = false;
      state.sceneInstances.forEach(inst => {
        if (!inst.isFlexible || !inst.flexAnchors?.some(Boolean)) return;
        const endpoints = getFlexibleEndpoints(inst);
        const directions = getFlexibleEndpointDirections(inst);
        const changed = !inst.flexLastEndpoints || endpoints.some((point, index) => point.distanceTo(inst.flexLastEndpoints[index]) > 0.02) ||
          !inst.flexLastEndpointDirections || directions.some((direction, index) => direction.dot(inst.flexLastEndpointDirections[index]) < 0.9999);
        if (changed) deformFlexibleInstance(inst, !(dragState.isDragging || transformControls.dragging));
      });
    }

    function ensureFlexibleHandles() {
      if (flexEditor.handlesGroup) return;
      flexEditor.handlesGroup = new THREE.Group();
      flexEditor.handles = [0].map(index => {
        const handle = new THREE.Mesh(
          new THREE.SphereGeometry(2.8, 18, 14),
          new THREE.MeshBasicMaterial({ color: 0x00FF00, depthTest: false })
        );
        handle.renderOrder = 1000;
        handle.userData.flexBendIndex = index;
        flexEditor.handlesGroup.add(handle);
        return handle;
      });
      scene.add(flexEditor.handlesGroup);
    }

    function updateFlexibleHandles(inst) {
      if (!flexEditor.active || flexEditor.instance !== inst || !flexEditor.handlesGroup) return;
      inst.mesh.updateMatrixWorld(true);
      const points = createFlexibleCurveInfo(inst).controlPoints;
      points.forEach((point, index) => {
        flexEditor.handles[index].position.copy(inst.mesh.localToWorld(point));
      });
    }

    function closeFlexibleEditor() {
      if (!flexEditor.active) return;
      flexEditor.active = false;
      flexEditor.instance = null;
      if (flexEditor.handlesGroup) flexEditor.handlesGroup.visible = false;
      orbitControls.enabled = true;
      const button = document.getElementById('btnEditFlexibleRod');
      if (button) button.textContent = 'Editar curvatura';
      const quickButton = document.getElementById('btnQpEditFlexibleRod');
      if (quickButton) quickButton.textContent = 'Editar curvatura';
    }

    function toggleFlexibleEditor() {
      if (flexEditor.active) {
        closeFlexibleEditor();
        return;
      }
      const inst = state.selectedInstance;
      if (!inst?.isFlexible) return;
      ensureFlexibleHandles();
      flexEditor.active = true;
      flexEditor.instance = inst;
      flexEditor.handlesGroup.visible = true;
      updateFlexibleHandles(inst);
      document.getElementById('btnEditFlexibleRod').textContent = 'Ocultar controles';
      const quickButton = document.getElementById('btnQpEditFlexibleRod');
      if (quickButton) quickButton.textContent = 'Ocultar controles';
      showToast('Arrastra el punto central para ajustar la curvatura; los extremos permanecen fijos.', 'info');
    }

    function resetFlexibleRodShape() {
      const inst = state.selectedInstance;
      if (!inst?.isFlexible) return;
      if (flexEditor.active && flexEditor.instance === inst) closeFlexibleEditor();
      inst.flexBends = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
      inst.flexCurveBends = [0, 0, 0];
      // Conservar los acoples, pero eliminar también la curva automática por tensión.
      inst.flexIgnoreAutoSag = true;
      const source = inst.flexBaseGeometry.attributes.position;
      const target = inst.mesh.geometry.attributes.position;
      if (source.count === target.count) {
        target.array.set(source.array);
        target.needsUpdate = true;
        inst.mesh.geometry.computeVertexNormals();
        inst.mesh.geometry.computeBoundingBox();
        inst.mesh.geometry.computeBoundingSphere();
      }
      inst.flexEdgesDirty = true;
      refreshFlexibleInstanceEdges(inst);
      inst.flexLastEndpoints = getFlexibleEndpoints(inst).map(point => point.clone());
      inst.flexLastEndpointDirections = getFlexibleEndpointDirections(inst).map(direction => direction.clone());
      pushHistorySnapshot();
      scheduleAutoSave();
      showToast('Curvatura restablecida; se conservaron los acoples.', 'success');
    }

    function isInstanceLocked(inst) {
      if (!inst) return true;
      const layer = state.layers.find(l => l.id === (inst.layerId || 'layer_default'));
      return Boolean(layer && layer.locked);
    }

    function getActiveSelectionMembers() {
      if (!state.selectedInstance) return [];
      const set = new Set([state.selectedInstance]);
      state.multiSelectedInstances.forEach(m => { if (m && m.mesh && m.mesh.visible) set.add(m); });
      if (state.selectedInstance.groupId) {
        state.sceneInstances.forEach(m => {
          if (m.groupId === state.selectedInstance.groupId && m.mesh && m.mesh.visible) set.add(m);
        });
      }
      return Array.from(set);
    }

    function updateSelectionHighlights() {
      const selectedSet = new Set(getActiveSelectionMembers());
      state.sceneInstances.forEach(inst => {
        if (!inst.mesh) return;
        setMeshEmissive(inst.mesh, selectedSet.has(inst) ? 0x284596 : 0x000000, selectedSet.has(inst) ? 0.45 : 0);
      });
    }

    let gizmoConnectedMembers = [];
    function attachGizmoToSelection() {
      const selected = getActiveSelectionMembers();
      const members = selected.length === 1
        ? getConnectedAssemblyMembers(selected[0], selected)
        : selected;
      gizmoConnectedMembers = members;
      if (members.length === 0 || (state.transformMode !== 'translate' && state.transformMode !== 'rotate')) {
        transformControls.detach();
        disposeSelectionRotationGizmo();
        return;
      }
      if (state.transformMode === 'rotate') {
        transformControls.detach();
        if (quickJointRotationGizmo) disposeQuickJointRotationGizmo();
        showSelectionRotationGizmo();
        return;
      }
      disposeSelectionRotationGizmo();
      const center = new THREE.Vector3();
      members.forEach(m => center.add(m.mesh.position));
      center.divideScalar(members.length);
      state.gizmoProxy.position.copy(center);
      state.gizmoProxy.quaternion.identity();
      transformControls.setMode(state.transformMode);
      transformControls.attach(state.gizmoProxy);
    }

    function selectInstance(inst, keepMulti = false) {
      if (flexEditor.active && inst !== flexEditor.instance) closeFlexibleEditor();
      if (inst && isInstanceLocked(inst)) {
        showToast('La capa de esta pieza está bloqueada', 'warning');
        return;
      }
      if (!keepMulti) {
        state.multiSelectedInstances = inst ? [inst] : [];
      } else if (inst) {
        const idx = state.multiSelectedInstances.indexOf(inst);
        if (idx >= 0 && state.multiSelectedInstances.length > 1) {
          state.multiSelectedInstances.splice(idx, 1);
          inst = state.multiSelectedInstances[state.multiSelectedInstances.length - 1];
        } else if (idx < 0) {
          state.multiSelectedInstances.push(inst);
        }
      }
      state.selectedInstance = inst || null;
      updateSelectionHighlights();
      attachGizmoToSelection();
      updateInspectorUI();

      const members = getActiveSelectionMembers();
      const hasGroup = members.some(m => m.groupId);
      const btnUngroup = document.getElementById('btnUngroupSelected');
      if (btnUngroup) btnUngroup.disabled = !hasGroup;
      updateFaceAlignButton();
    }

    function updateFaceAlignButton() {
      const button = document.getElementById('btnAlignFaces');
      if (!button) return;
      const members = getActiveSelectionMembers();
      button.disabled = !faceAlignState.active && (members.length !== 2 || members[0] === members[1]);
      button.classList.toggle('active', faceAlignState.active);
      const label = button.querySelector('span');
      if (label) label.textContent = faceAlignState.active ? 'Cancelar alineación' : 'Alinear caras';
      button.title = faceAlignState.active
        ? 'Haz clic en la cara móvil y luego en la cara objetivo. Pulsa Esc para cancelar.'
        : 'Selecciona dos piezas. Alinearás la cara de la última seleccionada con la de la otra pieza.';
    }

    function setToolMode(mode, rotationAxis = null) {
      if (faceAlignState.active) cancelFaceAlignment();
      state.transformMode = mode;
      if (mode === 'rotate' && ['x', 'y', 'z'].includes(rotationAxis)) selectionRotationPreferredAxis = rotationAxis;
      ['btnModeDrag', 'btnModeOrbit', 'btnModeTranslate', 'btnModeRotate'].forEach(id => {
        document.getElementById(id)?.classList.remove('active');
      });
      const map = {
        drag: 'btnModeDrag',
        orbit: 'btnModeOrbit',
        translate: 'btnModeTranslate',
        rotate: 'btnModeRotate'
      };
      document.getElementById(map[mode])?.classList.add('active');
      renderer.domElement.style.cursor = mode === 'orbit' ? 'grab' : 'default';
      updateOrbitMouseMapping();
      attachGizmoToSelection();
      const quickPopover = document.getElementById('quickPiecePopover');
      if (mode !== 'rotate' && quickPopover && !quickPopover.classList.contains('hidden')) {
        const connection = getConnectorAxisConnection(state.selectedInstance);
        if (connection?.connectorPort.type === 'hole') showQuickJointRotationGizmo(state.selectedInstance, connection);
      }
    }

    function setHingeAngle(inst, angleDeg) {
      if (!inst?.isHinge || !inst.hingeJoint) return;
      state.anchoredFlexibleRodsDirty = true;
      captureHingeConnections(inst);
      inst.hingeAngle = THREE.MathUtils.clamp(Number(angleDeg) || 0, -110, 110);
      inst.hingeJoint.rotation.y = THREE.MathUtils.degToRad(inst.hingeAngle);
      inst.mesh.userData.hingeAngle = inst.hingeAngle;
      updateHingeAttachments(inst);
      const slider = document.getElementById('hingeAngleSlider');
      const label = document.getElementById('hingeAngleLabel');
      const quickSlider = document.getElementById('qpHingeAngleSlider');
      const quickLabel = document.getElementById('qpHingeAngleLabel');
      if (state.selectedInstance === inst) {
        if (slider) slider.value = String(Math.round(inst.hingeAngle));
        if (label) label.textContent = `${Math.round(inst.hingeAngle)}°`;
        if (quickSlider) quickSlider.value = String(Math.round(inst.hingeAngle));
        if (quickLabel) quickLabel.textContent = `${Math.round(inst.hingeAngle)}°`;
      }
      updateSceneNotesPositions();
    }

    function getHingeAnchorObject(inst, side) {
      return side === 'moving' ? inst?.hingeJoint : inst?.mesh;
    }

    function updateHingeAttachments(inst) {
      if (!inst?.isHinge || !Array.isArray(inst.hingeAttachments)) return;
      state.anchoredFlexibleRodsDirty = true;
      inst.mesh.updateMatrixWorld(true);
      inst.hingeAttachments = inst.hingeAttachments.filter(attachment => {
        const attached = state.sceneInstances.find(item => item.uid === attachment.attachedUid);
        const anchor = getHingeAnchorObject(inst, attachment.side);
        if (!attached?.mesh || !anchor || !Array.isArray(attachment.relativeMatrix) ||
            attachment.relativeMatrix.length !== 16 || !attachment.relativeMatrix.every(Number.isFinite)) return false;
        anchor.updateWorldMatrix(true, false);
        const relative = new THREE.Matrix4().fromArray(attachment.relativeMatrix);
        const world = anchor.matrixWorld.clone().multiply(relative);
        world.decompose(attached.mesh.position, attached.mesh.quaternion, attached.mesh.scale);
        attached.mesh.updateMatrixWorld(true);
        return true;
      });
    }

    function registerHingeAttachment(connection) {
      const hinge = state.sceneInstances.find(inst => inst.uid === connection.hingeUid && inst.isHinge);
      const attached = state.sceneInstances.find(inst => inst.uid === connection.attachedUid);
      const anchor = getHingeAnchorObject(hinge, connection.side);
      if (!hinge || !attached?.mesh || !anchor) return false;
      const hingePort = getInstanceWorldPorts(hinge).find(port => port.index === connection.hingePortIndex);
      const attachedPort = getInstanceWorldPorts(attached).find(port => port.index === connection.attachedPortIndex);
      if (!hingePort || !attachedPort) return false;
      state.sceneInstances.forEach(inst => {
        if (inst.isHinge) inst.hingeAttachments = (inst.hingeAttachments || []).filter(item => item.attachedUid !== attached.uid);
      });
      hinge.mesh.updateMatrixWorld(true);
      anchor.updateWorldMatrix(true, false);
      attached.mesh.updateMatrixWorld(true);
      const relativeMatrix = anchor.matrixWorld.clone().invert().multiply(attached.mesh.matrixWorld);
      hinge.hingeAttachments.push({
        hingePortIndex: connection.hingePortIndex,
        attachedUid: attached.uid,
        attachedPortIndex: connection.attachedPortIndex,
        side: connection.side,
        relativeMatrix: relativeMatrix.toArray()
      });
      updateHingeAttachments(hinge);
      return true;
    }

    function captureHingeConnections(hinge) {
      if (!hinge?.isHinge || hinge.hingeConnectionsCaptured) return;
      const hingePorts = getInstanceWorldPorts(hinge).filter(port => ['fixed', 'moving'].includes(port.raw.hingeSide));
      state.sceneInstances.forEach(attached => {
        if (attached === hinge || !attached.mesh?.visible || hinge.hingeAttachments.some(item => item.attachedUid === attached.uid)) return;
        const attachedPorts = getInstanceWorldPorts(attached);
        for (const hingePort of hingePorts) {
          const attachedPort = attachedPorts.find(port => arePortsConnected(hingePort, port));
          if (!attachedPort) continue;
          registerHingeAttachment({
            hingeUid: hinge.uid,
            hingePortIndex: hingePort.index,
            side: hingePort.raw.hingeSide,
            attachedUid: attached.uid,
            attachedPortIndex: attachedPort.index
          });
          break;
        }
      });
      hinge.hingeConnectionsCaptured = true;
    }

    function updateHingeAttachmentsForMoved(instances) {
      state.anchoredFlexibleRodsDirty = true;
      instances.filter(inst => inst?.isHinge).forEach(updateHingeAttachments);
    }

    function releaseHingeAttachmentsForMoved(instances, detachAcrossBoundary = false) {
      const moved = new Set(instances);
      state.sceneInstances.forEach(hinge => {
        if (!hinge.isHinge || !Array.isArray(hinge.hingeAttachments)) return;
        hinge.hingeAttachments = hinge.hingeAttachments.filter(attachment => {
          const attached = state.sceneInstances.find(item => item.uid === attachment.attachedUid);
          const hingeMoved = moved.has(hinge);
          const attachedMoved = moved.has(attached);
          return detachAcrossBoundary ? hingeMoved === attachedMoved : hingeMoved || !attachedMoved;
        });
      });
    }

    function rotateSelectionAroundCenter(axis, angleRad, updateGizmo = true) {
      const selected = getActiveSelectionMembers();
      const members = selected.length === 1
        ? getConnectedAssemblyMembers(selected[0], selected)
        : selected;
      if (members.length === 0) return;
      releaseHingeAttachmentsForMoved(members);
      const center = new THREE.Vector3();
      members.forEach(m => center.add(m.mesh.position));
      center.divideScalar(members.length);

      const axVec = new THREE.Vector3(axis === 'x' ? 1 : 0, axis === 'y' ? 1 : 0, axis === 'z' ? 1 : 0);
      const q = new THREE.Quaternion().setFromAxisAngle(axVec, angleRad);
      members.forEach(m => {
        m.mesh.position.sub(center).applyQuaternion(q).add(center);
        m.mesh.quaternion.premultiply(q);
      });
      updateHingeAttachmentsForMoved(members);
      state.anchoredFlexibleRodsDirty = true;
      refreshAllFlexibleInstanceEdges();
      updateSceneNotesPositions();
      if (updateGizmo) attachGizmoToSelection();
    }

    function alignSelectedFlushToPlane() {
      const members = getActiveSelectionMembers();
      if (members.length === 0) {
        showToast('Selecciona una pieza o grupo primero', 'warning');
        return;
      }
      const box = new THREE.Box3();
      members.forEach(m => {
        m.mesh.updateMatrixWorld(true);
        box.expandByObject(m.mesh);
      });
      const minY = box.min.y;
      members.forEach(m => {
        m.mesh.position.y -= minY;
      });
      releaseHingeAttachmentsForMoved(members);
      updateHingeAttachmentsForMoved(members);
      attachGizmoToSelection();
      updateInspectorUI();
      pushHistorySnapshot();
      scheduleAutoSave();
      showToast('Alineado exactamente a ras del plano Y=0', 'success');
    }

    function resetSelectedPartOrientation() {
      const inst = state.selectedInstance;
      if (!inst || !Array.isArray(inst.initialQuaternion)) return;
      const selected = getActiveSelectionMembers();
      const members = getConnectedAssemblyMembers(inst, selected);
      const initialQuaternion = new THREE.Quaternion(...inst.initialQuaternion).normalize();
      const rotationDelta = initialQuaternion.clone().multiply(inst.mesh.quaternion.clone().invert()).normalize();
      const pivot = inst.mesh.position.clone();
      const rotationChanged = 1 - Math.abs(rotationDelta.dot(new THREE.Quaternion())) > 0.0001;
      if (!rotationChanged) {
        showToast(inst.isFlexible ? 'La orientaci\u00F3n ya es la inicial; usa "Restablecer forma original" para enderezar el eje.' : 'La pieza ya tiene su orientaci\u00F3n inicial.', 'info');
        return;
      }
      members.forEach(member => {
        member.mesh.position.sub(pivot).applyQuaternion(rotationDelta).add(pivot);
        member.mesh.quaternion.premultiply(rotationDelta);
      });
      releaseHingeAttachmentsForMoved(members);
      updateHingeAttachmentsForMoved(members);
      attachGizmoToSelection();
      updateInspectorUI();
      updateSceneNotesPositions();
      pushHistorySnapshot();
      scheduleAutoSave();
      showToast('Orientación restablecida; la posición se mantuvo.', 'success');
    }

    function groupSelectedOrConnectedPieces() {
      const members = getActiveSelectionMembers();
      if (members.length < 2) {
        showToast('Selecciona 2 o más piezas (Shift+Clic o arrastre) para agrupar', 'warning');
        return;
      }
      const newGroupId = 'grp_' + Date.now();
      members.forEach(m => { m.groupId = newGroupId; });
      selectInstance(state.selectedInstance, false);
      renderLayersMenu();
      pushHistorySnapshot();
      scheduleAutoSave();
      showToast(`Sub-ensamble agrupado (${members.length} piezas)`, 'success');
    }

    function ungroupSelectedPieces() {
      const members = getActiveSelectionMembers();
      let count = 0;
      members.forEach(m => {
        if (m.groupId) {
          m.groupId = null;
          count++;
        }
      });
      if (count > 0) {
        selectInstance(state.selectedInstance, false);
        renderLayersMenu();
        pushHistorySnapshot();
        scheduleAutoSave();
        showToast('Sub-ensamble desagrupado', 'info');
      }
    }

    function copySelectionToClipboard() {
      const members = getActiveSelectionMembers();
      if (members.length === 0) return;
      state.clipboardItems = members.map(m => ({
        partId: m.partId,
        colorHex: m.colorHex,
        layerId: m.layerId,
        groupId: m.groupId,
        mirrored: Boolean(m.mirrored),
        position: m.mesh.position.toArray(),
        quaternion: m.mesh.quaternion.toArray(),
        ...(m.isFlexible ? {
          flexBends: m.flexBends.map(bend => bend.slice()),
          flexCurveBends: m.flexCurveBends.slice(),
          flexIgnoreAutoSag: m.flexIgnoreAutoSag
        } : {}),
        ...(m.isHinge ? { hingeAngle: m.hingeAngle } : {})
      }));
      showToast(`Copiadas ${members.length} ${members.length === 1 ? 'pieza' : 'piezas'}`, 'info');
    }

    function cutSelectionToClipboard() {
      copySelectionToClipboard();
      deleteSelectedInstance();
    }

    async function pasteFromClipboard(offsetVec = new THREE.Vector3(16, 0, 16)) {
      if (!state.clipboardItems || state.clipboardItems.length === 0) return;
      const groupMap = new Map();
      const created = [];
      for (const item of state.clipboardItems) {
        let mappedGroup = null;
        if (item.groupId) {
          if (!groupMap.has(item.groupId)) groupMap.set(item.groupId, 'grp_' + Date.now() + '_' + Math.random().toString(36).slice(2, 5));
          mappedGroup = groupMap.get(item.groupId);
        }
        const newPos = [
          item.position[0] + offsetVec.x,
          item.position[1] + offsetVec.y,
          item.position[2] + offsetVec.z
        ];
        const inst = await addPartInstanceToScene(item.partId, {
          colorHex: item.colorHex,
          layerId: item.layerId,
          groupId: mappedGroup,
          mirrored: Boolean(item.mirrored),
          position: newPos,
          quaternion: item.quaternion,
          flexBends: item.flexBends,
          flexCurveBends: item.flexCurveBends,
          flexIgnoreAutoSag: item.flexIgnoreAutoSag,
          flexAnchors: item.flexAnchors,
          hingeAngle: item.hingeAngle,
          silent: true
        });
        if (inst) created.push(inst);
      }
      if (created.length > 0) {
        state.multiSelectedInstances = created;
        selectInstance(created[created.length - 1], true);
        pushHistorySnapshot();
        scheduleAutoSave();
        showToast(`Pegadas ${created.length} ${created.length === 1 ? 'pieza' : 'piezas'}`, 'success');
      }
    }

    async function duplicateSelectedInstance() {
      copySelectionToClipboard();
      await pasteFromClipboard(new THREE.Vector3(18, 0, 18));
    }

    async function mirrorSelectedSubassembly(axis) {
      if (axis !== 'x' && axis !== 'z') return;
      const selected = getActiveSelectionMembers();
      const members = (selected.length === 1
        ? getConnectedAssemblyMembers(selected[0], selected)
        : selected).filter(inst => inst.mesh?.visible);
      if (members.length === 0) {
        showToast('Selecciona una pieza o sub-ensamble para reflejar.', 'warning');
        return;
      }

      const worldReflection = new THREE.Matrix4().makeScale(axis === 'x' ? -1 : 1, 1, axis === 'z' ? -1 : 1);
      const localReflection = new THREE.Matrix4().makeScale(-1, 1, 1);
      const copiesBySourceUid = new Map();
      const mirrorGroupId = `grp_mirror_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;

      for (const source of members) {
        const sourceQuaternion = source.mesh.quaternion.clone().normalize();
        const rotation = new THREE.Matrix4().makeRotationFromQuaternion(sourceQuaternion);
        const mirroredRotation = worldReflection.clone().multiply(rotation).multiply(localReflection);
        const mirroredQuaternion = new THREE.Quaternion().setFromRotationMatrix(mirroredRotation).normalize();
        const position = source.mesh.position.toArray();
        const axisIndex = axis === 'x' ? 0 : 2;
        position[axisIndex] *= -1;

        const copy = await addPartInstanceToScene(source.partId, {
          colorHex: source.colorHex,
          layerId: source.layerId,
          groupId: mirrorGroupId,
          position,
          initialPosition: position,
          quaternion: mirroredQuaternion.toArray(),
          initialQuaternion: mirroredQuaternion.toArray(),
          mirrored: !source.mirrored,
          flexBends: source.isFlexible ? source.flexBends.map(bend => bend.slice()) : undefined,
          flexCurveBends: source.flexCurveBends?.slice(),
          flexIgnoreAutoSag: source.flexIgnoreAutoSag,
          flexAnchors: source.isFlexible ? [null, null] : undefined,
          hingeAngle: source.hingeAngle,
          hingeAttachments: [],
          silent: true
        });
        if (copy) copiesBySourceUid.set(source.uid, copy);
      }

      if (copiesBySourceUid.size === 0) return;
      for (const source of members) {
        const copy = copiesBySourceUid.get(source.uid);
        if (!copy) continue;
        if (source.isFlexible) {
          copy.flexAnchors = (source.flexAnchors || [null, null]).map(anchor => {
            if (!anchor) return null;
            const mirroredSupport = copiesBySourceUid.get(anchor.instanceUid);
            return mirroredSupport ? { ...anchor, instanceUid: mirroredSupport.uid } : null;
          });
          deformFlexibleInstance(copy);
        }
        if (source.isHinge) copy.hingeConnectionsCaptured = true;
      }
      for (const source of members.filter(inst => inst.isHinge)) {
        const copy = copiesBySourceUid.get(source.uid);
        if (!copy) continue;
        for (const attachment of source.hingeAttachments || []) {
          const attachedCopy = copiesBySourceUid.get(attachment.attachedUid);
          if (!attachedCopy) continue;
          registerHingeAttachment({
            hingeUid: copy.uid,
            hingePortIndex: attachment.hingePortIndex,
            side: attachment.side,
            attachedUid: attachedCopy.uid,
            attachedPortIndex: attachment.attachedPortIndex
          });
        }
      }

      const copies = Array.from(copiesBySourceUid.values());
      state.multiSelectedInstances = copies;
      selectInstance(copies[copies.length - 1], true);
      state.anchoredFlexibleRodsDirty = true;
      updateSceneCountBadge();
      renderLayersMenu();
      updateInspectorUI();
      updateSceneNotesPositions();
      pushHistorySnapshot();
      scheduleAutoSave();
      showToast(`Sub-ensamble reflejado en ${axis.toUpperCase()} (${copies.length} piezas).`, 'success');
    }

    function deleteSelectedInstance() {
      const members = getActiveSelectionMembers();
      if (members.length === 0) return;
      const toRemove = new Set(members);
      state.sceneInstances.forEach(inst => {
        if (inst.isHinge) inst.hingeAttachments = (inst.hingeAttachments || []).filter(attachment => {
          const attached = state.sceneInstances.find(item => item.uid === attachment.attachedUid);
          return attached && !toRemove.has(attached);
        });
      });
      state.sceneInstances = state.sceneInstances.filter(inst => {
        if (toRemove.has(inst)) {
          scene.remove(inst.mesh);
          disposeInstanceRenderResources(inst);
          return false;
        }
        return true;
      });
      selectInstance(null);
      updateSceneCountBadge();
      renderLayersMenu();
      pushHistorySnapshot();
      scheduleAutoSave();
      showToast(`Eliminadas ${toRemove.size} ${toRemove.size === 1 ? 'pieza' : 'piezas'}`, 'info');
    }

    function disposeInstanceRenderResources(inst) {
      const geometries = new Set();
      const materials = new Set();
      inst.mesh?.traverse(node => {
        if (node.geometry && (inst.isFlexible || inst.isHinge || node.name === 'partEdges')) {
          geometries.add(node.geometry);
        }
        if (node.material) {
          (Array.isArray(node.material) ? node.material : [node.material]).forEach(material => materials.add(material));
        }
      });
      if (inst.isFlexible && inst.flexBaseGeometry) geometries.add(inst.flexBaseGeometry);
      geometries.forEach(geometry => geometry.dispose());
      materials.forEach(material => material.dispose());
    }

    // =========================================================================
    // 9. MOTOR DE ENCAJE MAGNÉTICO K'NEX (RANURAS, AGUJEROS Y CLIPS)
    // =========================================================================
    function getInstanceWorldPorts(inst) {
      const part = state.partsCatalog.find(p => p.id === inst.partId);
      if (!part || !part.ports) return [];
      inst.mesh.updateMatrixWorld(true);
      return part.ports.map((p, index) => {
        const localPos = new THREE.Vector3(...p.pos);
        const localDir = new THREE.Vector3(...p.dir);
        let localAxisDir = p.axisDir ? new THREE.Vector3(...p.axisDir) : null;
        if (inst.isFlexible) {
          const frame = getFlexibleLocalFrame(inst, localPos);
          localPos.copy(frame.position);
          localDir.applyQuaternion(frame.rotation);
          if (localAxisDir) localAxisDir.applyQuaternion(frame.rotation);
        } else if (inst.isHinge && p.hingeSide === 'moving' && inst.hingeJoint) {
          inst.hingeJoint.updateMatrix();
          localPos.sub(inst.hingeJoint.position).applyMatrix4(inst.hingeJoint.matrix);
          localDir.applyQuaternion(inst.hingeJoint.quaternion);
          if (localAxisDir) localAxisDir.applyQuaternion(inst.hingeJoint.quaternion);
        }
        const worldPos = localPos.applyMatrix4(inst.mesh.matrixWorld);
        const worldDir = localDir.transformDirection(inst.mesh.matrixWorld).normalize();
        const out = { type: p.type, worldPos, worldDir, index, inst, raw: p };
        if (localAxisDir) {
          out.worldAxisDir = localAxisDir.transformDirection(inst.mesh.matrixWorld).normalize();
          out.halfLength = p.halfLength || 18;
          out.forceFitHalfLength = p.forceFitHalfLength || out.halfLength;
          out.forceFitMinOffset = p.forceFitMinOffset ?? -out.forceFitHalfLength;
          out.forceFitMaxOffset = p.forceFitMaxOffset ?? out.forceFitHalfLength;
        }
        return out;
      });
    }

    function arePortsConnected(pa, pb, maxDistance = 4) {
      const slotPair = pa.type === 'slot' && pb.type === 'slot';
      const clipHolePair = (pa.type === 'clip' && pb.type === 'hole') || (pa.type === 'hole' && pb.type === 'clip');
      const clipSlotPair = (pa.type === 'clip' && pb.type === 'slot') || (pa.type === 'slot' && pb.type === 'clip');
      if (!slotPair && !clipHolePair && !clipSlotPair) return false;
      if (slotPair) {
        return pa.worldPos.distanceTo(pb.worldPos) <= maxDistance && pa.worldDir.dot(pb.worldDir) <= -0.75;
      }
      const rod = pa.type === 'clip' ? pa : pb;
      const axisDirection = (rod.worldAxisDir || rod.worldDir).clone().normalize();
      if (clipSlotPair) {
        const connectorSlot = pa.type === 'slot' ? pa : pb;
        const axisPart = state.partsCatalog.find(part => part.id === rod.inst?.partId);
        const connectorPart = state.partsCatalog.find(part => part.id === connectorSlot.inst?.partId);
        if (axisPart?.category !== 'Ejes' || axisPart.allowsForceFit === false || connectorPart?.category !== 'Conectores') return false;
        // A presión: se fija el puerto elegido sobre el eje y se permite deslizarlo longitudinalmente.
        if (Math.abs(axisDirection.dot(connectorSlot.worldDir)) > 0.4) return false;
        const betweenPorts = connectorSlot.worldPos.clone().sub(rod.worldPos);
        const axialOffset = betweenPorts.dot(axisDirection);
        const axialDistance = Math.abs(axialOffset);
        const radialDistance = Math.sqrt(Math.max(0, betweenPorts.lengthSq() - axialDistance * axialDistance));
        return radialDistance <= maxDistance && axialOffset >= rod.forceFitMinOffset && axialOffset <= rod.forceFitMaxOffset;
      }
      const hole = pa.type === 'hole' ? pa : pb;
      if (Math.abs(axisDirection.dot(hole.worldDir)) < 0.85) return false;
      const betweenPorts = hole.worldPos.clone().sub(rod.worldPos);
      const axialDistance = Math.abs(betweenPorts.dot(axisDirection));
      const radialDistance = Math.sqrt(Math.max(0, betweenPorts.lengthSq() - axialDistance * axialDistance));
      return radialDistance <= maxDistance && axialDistance <= (rod.halfLength || 18) + maxDistance;
    }

    function areInstancesConnected(a, b, portsA = getInstanceWorldPorts(a), portsB = getInstanceWorldPorts(b)) {
      return portsA.some(pa => portsB.some(pb => arePortsConnected(pa, pb)));
    }

    function getConnectedAssemblyMembers(seed, initiallySelected = []) {
      const instances = state.sceneInstances.filter(inst => inst.mesh?.visible);
      const memberSet = new Set(initiallySelected.filter(inst => instances.includes(inst)));
      if (instances.includes(seed)) memberSet.add(seed);
      const portsByInstance = new Map(instances.map(inst => [inst, getInstanceWorldPorts(inst)]));
      const neighbors = new Map(instances.map(inst => [inst, new Set()]));

      for (let i = 0; i < instances.length; i++) {
        for (let j = i + 1; j < instances.length; j++) {
          const a = instances[i];
          const b = instances[j];
          const hingeLinked = (a.isHinge && a.hingeAttachments?.some(item => item.attachedUid === b.uid)) ||
            (b.isHinge && b.hingeAttachments?.some(item => item.attachedUid === a.uid));
          const flexibleAnchorLinked = (a.isFlexible && a.flexAnchors?.some(anchor => anchor?.instanceUid === b.uid)) ||
            (b.isFlexible && b.flexAnchors?.some(anchor => anchor?.instanceUid === a.uid));
          if (hingeLinked || flexibleAnchorLinked || areInstancesConnected(a, b, portsByInstance.get(a), portsByInstance.get(b))) {
            neighbors.get(a).add(b);
            neighbors.get(b).add(a);
          }
        }
      }

      const queue = Array.from(memberSet);
      for (let i = 0; i < queue.length; i++) {
        neighbors.get(queue[i])?.forEach(neighbor => {
          if (memberSet.has(neighbor)) return;
          memberSet.add(neighbor);
          queue.push(neighbor);
        });
      }
      return Array.from(memberSet);
    }

    function analyzeModelConnections() {
      const instances = state.sceneInstances.filter(inst => inst.mesh && inst.mesh.visible);
      const portsByInstance = new Map(instances.map(inst => [inst, getInstanceWorldPorts(inst)]));
      const connectedPairs = new Set();
      const connectedCounts = new Map(instances.map(inst => [inst, 0]));
      const nearByPair = new Map();
      const pairKey = (a, b) => [a.uid, b.uid].sort().join('|');
      const pairStates = new Map();

      for (let i = 0; i < instances.length; i++) {
        for (let j = i + 1; j < instances.length; j++) {
          const a = instances[i];
          const b = instances[j];
          const key = pairKey(a, b);
          let bestNear = null;
          let isConnected = false;

          for (const pa of portsByInstance.get(a)) {
            for (const pb of portsByInstance.get(b)) {
              const slotPair = pa.type === 'slot' && pb.type === 'slot';
              const clipHolePair = (pa.type === 'clip' && pb.type === 'hole') || (pa.type === 'hole' && pb.type === 'clip');
              if (!slotPair && !clipHolePair) continue;

              const distance = pa.worldPos.distanceTo(pb.worldPos);
              if (distance > 22) continue;
              const aligned = slotPair
                ? pa.worldDir.dot(pb.worldDir) <= -0.75
                : Math.abs((pa.type === 'clip' ? pa.worldAxisDir || pa.worldDir : pb.worldAxisDir || pb.worldDir).dot(pa.type === 'hole' ? pa.worldDir : pb.worldDir)) >= 0.85;

              if (distance <= 2.5 && aligned) {
                isConnected = true;
              } else if (!bestNear || distance < bestNear.distance) {
                bestNear = { a, b, distance, aligned, kind: slotPair ? 'Ranura con ranura' : 'Eje a través de agujero' };
              }
            }
          }

          if (isConnected) {
            connectedPairs.add(key);
            connectedCounts.set(a, connectedCounts.get(a) + 1);
            connectedCounts.set(b, connectedCounts.get(b) + 1);
            pairStates.set(key, 'connected');
          } else if (bestNear) {
            nearByPair.set(key, bestNear);
            pairStates.set(key, 'near');
          }
        }
      }

      const nearConnections = Array.from(nearByPair.values()).sort((a, b) => a.distance - b.distance);
      const isolated = instances.filter(inst => connectedCounts.get(inst) === 0 &&
        !nearConnections.some(pair => pair.a === inst || pair.b === inst));

      const boxes = new Map();
      instances.forEach(inst => {
        inst.mesh.updateMatrixWorld(true);
        boxes.set(inst, new THREE.Box3().setFromObject(inst.mesh));
      });
      const possibleInterferences = [];
      for (let i = 0; i < instances.length; i++) {
        for (let j = i + 1; j < instances.length; j++) {
          const a = instances[i];
          const b = instances[j];
          if (pairStates.get(pairKey(a, b)) === 'connected') continue;
          const boxA = boxes.get(a);
          const boxB = boxes.get(b);
          if (!boxA.intersectsBox(boxB)) continue;
          const overlap = boxA.clone().intersect(boxB).getSize(new THREE.Vector3());
          const overlapVolume = overlap.x * overlap.y * overlap.z;
          if (Math.min(overlap.x, overlap.y, overlap.z) < 2 || overlapVolume < 80) continue;
          const sizeA = boxA.getSize(new THREE.Vector3());
          const sizeB = boxB.getSize(new THREE.Vector3());
          const volumeA = sizeA.x * sizeA.y * sizeA.z;
          const volumeB = sizeB.x * sizeB.y * sizeB.z;
          if (overlapVolume / Math.max(1, Math.min(volumeA, volumeB)) < 0.12) continue;
          possibleInterferences.push({ a, b, overlapVolume });
        }
      }

      return { instances, connectedPairs, nearConnections, isolated, possibleInterferences };
    }

    function escapeModelCheckText(value) {
      return String(value).replace(/[&<>"']/g, char => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
      }[char]));
    }

    function getModelCheckPartName(inst) {
      const part = state.partsCatalog.find(item => item.id === inst.partId);
      return part ? part.name : 'Pieza';
    }

    function renderModelCheckRows(items, description, formatItem) {
      if (items.length === 0) return `<p class="text-xs text-cad-muted py-2">${description}</p>`;
      return `<div class="space-y-1.5">${items.slice(0, 30).map(item => {
        const label = formatItem(item);
        const uids = JSON.stringify(item.b ? [item.a.uid, item.b.uid] : [item.uid]);
        return `<button data-model-check-uids="${escapeModelCheckText(uids)}" class="w-full flex items-center justify-between gap-3 text-left px-3 py-2 rounded-lg bg-cad-bg hover:bg-cad-surface border border-cad-border transition">
          <span class="text-xs text-cad-text">${escapeModelCheckText(label)}</span>
          <span class="text-[10px] text-[#567DF6] font-semibold shrink-0">Ver</span>
        </button>`;
      }).join('')}${items.length > 30 ? `<p class="text-[10px] text-cad-muted px-1">Se muestran 30 de ${items.length} resultados.</p>` : ''}</div>`;
    }

    function openModelCheck() {
      const results = document.getElementById('modelCheckResults');
      const report = analyzeModelConnections();
      if (report.instances.length === 0) {
        results.innerHTML = `<div class="text-center py-8 text-sm text-cad-muted">Agrega piezas al plano para revisar el modelo.</div>`;
      } else {
        const pending = report.nearConnections;
        const isolated = report.isolated.map(inst => ({ uid: inst.uid, inst }));
        const interferences = report.possibleInterferences;
        const issueCount = pending.length + isolated.length + interferences.length;
        const status = issueCount === 0
          ? `<div class="rounded-xl border border-[#13D18D]/40 bg-[#13D18D]/10 p-3 text-sm font-semibold text-[#13D18D]">No se encontraron conexiones pendientes ni posibles interferencias.</div>`
          : `<div class="rounded-xl border border-[#FFE870]/40 bg-[#FFE870]/10 p-3 text-sm font-semibold text-[#b38b00] dark:text-[#FFE870]">Se encontraron ${issueCount} elementos para revisar.</div>`;
        results.innerHTML = `${status}
          <p class="text-[11px] text-cad-muted">Conexiones geométricas detectadas: ${report.connectedPairs.size}</p>
          <section class="space-y-2">
            <h4 class="text-xs font-bold uppercase tracking-wide text-cad-text">Puertos compatibles cercanos sin encajar (${pending.length})</h4>
            ${renderModelCheckRows(pending, 'No se detectaron puertos compatibles cerca.', item => `${getModelCheckPartName(item.a)} ↔ ${getModelCheckPartName(item.b)} · ${item.distance.toFixed(1)} mm${item.aligned ? '' : ' · revisar orientación'}`)}
          </section>
          <section class="space-y-2">
            <h4 class="text-xs font-bold uppercase tracking-wide text-cad-text">Piezas sin conexión cercana (${isolated.length})</h4>
            ${renderModelCheckRows(isolated, 'Todas las piezas tienen al menos una conexión o un puerto cercano.', item => getModelCheckPartName(item.inst))}
          </section>
          <section class="space-y-2">
            <h4 class="text-xs font-bold uppercase tracking-wide text-cad-text">Posibles interferencias (${interferences.length})</h4>
            ${renderModelCheckRows(interferences, 'No se detectaron solapamientos grandes entre piezas sin conexión.', item => `${getModelCheckPartName(item.a)} · ${getModelCheckPartName(item.b)} · caja superpuesta aprox. ${Math.round(item.overlapVolume)} mm³`)}
            <p class="text-[10px] text-cad-muted">Las interferencias se estiman con cajas envolventes; revisa cada caso porque la forma real de las piezas puede dejar espacio libre dentro de esas cajas.</p>
          </section>`;
      }
      document.getElementById('modelCheckModal').classList.remove('hidden');
    }

    function evaluateAndApplyKnexSnap(movingInst, rawTargetPos) {
      snapIndicatorRing.visible = false;
      snapConnectorLine.visible = false;
      if (dragState.instance === movingInst) dragState.pendingFlexConnection = null;
      if (!state.portSnapEnabled) return rawTargetPos;

      const movingMembers = new Set(dragState.isDragging && dragState.members.length
        ? dragState.members
        : getActiveSelectionMembers());
      if (movingMembers.size === 0) movingMembers.add(movingInst);

      const originalPos = movingInst.mesh.position.clone();
      movingInst.mesh.position.copy(rawTargetPos);
      const movingPorts = getInstanceWorldPorts(movingInst);
      movingInst.mesh.position.copy(originalPos);

      const targetPorts = [];
      state.sceneInstances.forEach(other => {
        if (movingMembers.has(other) || !other.mesh.visible) return;
        targetPorts.push(...getInstanceWorldPorts(other));
      });

      let bestSlotCandidate = null;
      let bestOtherCandidate = null;

      for (const mp of movingPorts) {
        for (const tp of targetPorts) {
          // 1) Ranura con Ranura (Eje <-> Conector)
          if (mp.type === 'slot' && tp.type === 'slot') {
            const dist = mp.worldPos.distanceTo(tp.worldPos);
            if (dist < 11.5) {
              const targetDir = tp.worldDir.clone().negate();
              const rotQuat = new THREE.Quaternion().setFromUnitVectors(mp.worldDir, targetDir);
              const rotatedLocalOffset = mp.worldPos.clone().sub(rawTargetPos).applyQuaternion(rotQuat);
              const snappedPos = tp.worldPos.clone().sub(rotatedLocalOffset);
              const score = dist;
              if (!bestSlotCandidate || score < bestSlotCandidate.score) {
                bestSlotCandidate = { score, snappedPos, rotQuat, anchorPos: tp.worldPos.clone(), label: 'Conexión Directa (Ranura)', movingPort: mp, targetPort: tp };
              }
            }
          }
          // 2) Eje a través del Agujero Central
          else if ((mp.type === 'clip' && tp.type === 'slot') || (mp.type === 'slot' && tp.type === 'clip')) {
            const axisPort = mp.type === 'clip' ? mp : tp;
            const connectorSlot = mp.type === 'slot' ? mp : tp;
            const axisPart = state.partsCatalog.find(part => part.id === axisPort.inst?.partId);
            const connectorPart = state.partsCatalog.find(part => part.id === connectorSlot.inst?.partId);
            const axisDir = axisPort.worldAxisDir || axisPort.worldDir;
            if (axisPart?.category === 'Ejes' && axisPart.allowsForceFit !== false && connectorPart?.category === 'Conectores' &&
                Math.abs(axisDir.dot(connectorSlot.worldDir)) <= 0.4) {
              const fromAxis = connectorSlot.worldPos.clone().sub(axisPort.worldPos);
              const axialOffset = fromAxis.dot(axisDir);
              const closestOnAxis = axisPort.worldPos.clone().addScaledVector(axisDir, axialOffset);
              const radialDistance = connectorSlot.worldPos.distanceTo(closestOnAxis);
              if (radialDistance < 11.5 && axialOffset >= axisPort.forceFitMinOffset && axialOffset <= axisPort.forceFitMaxOffset) {
                const translation = mp.type === 'slot'
                  ? closestOnAxis.clone().sub(connectorSlot.worldPos)
                  : connectorSlot.worldPos.clone().sub(closestOnAxis);
                const snappedPos = rawTargetPos.clone().add(translation);
                if (!bestOtherCandidate || radialDistance < bestOtherCandidate.score) {
                  bestOtherCandidate = {
                    score: radialDistance,
                    snappedPos,
                    rotQuat: new THREE.Quaternion(),
                    anchorPos: axisPort.worldPos.clone().addScaledVector(axisDir, axialOffset),
                    label: 'Conexión a fuerza (eje-conector)',
                    movingPort: mp,
                    targetPort: tp
                  };
                }
              }
            }
          }
          else if ((mp.type === 'clip' && tp.type === 'hole') || (mp.type === 'hole' && tp.type === 'clip')) {
            const rodPort = mp.type === 'clip' ? mp : tp;
            const holePort = mp.type === 'hole' ? mp : tp;
            const dist = rodPort.worldPos.distanceTo(holePort.worldPos);
            if (dist < 10.5) {
              const axisDir = rodPort.worldAxisDir || rodPort.worldDir;
              const alignSign = axisDir.dot(holePort.worldDir) >= 0 ? 1 : -1;
              const desiredAxis = holePort.worldDir.clone().multiplyScalar(alignSign);
              const rotQuat = new THREE.Quaternion().setFromUnitVectors(axisDir, desiredAxis);
              const rotatedOffset = rodPort.worldPos.clone().sub(rawTargetPos).applyQuaternion(rotQuat);
              const snappedPos = mp.type === 'clip'
                ? holePort.worldPos.clone().sub(rotatedOffset)
                : rodPort.worldPos.clone().sub(mp.worldPos.clone().sub(rawTargetPos).applyQuaternion(rotQuat));
              const score = dist;
              if (!bestOtherCandidate || score < bestOtherCandidate.score) {
                bestOtherCandidate = { score, snappedPos, rotQuat, anchorPos: holePort.worldPos.clone(), label: 'A Través del Agujero' };
              }
            }
          }
        }
      }

      const chosen = bestSlotCandidate && bestOtherCandidate
        ? (bestOtherCandidate.score < bestSlotCandidate.score ? bestOtherCandidate : bestSlotCandidate)
        : bestSlotCandidate || bestOtherCandidate;
      if (chosen) {
        if (dragState.instance === movingInst) {
          dragState.pendingFlexConnection = getPendingFlexConnection(movingInst, chosen) || getPendingHingeConnection(movingInst, chosen);
        }
        movingInst.mesh.quaternion.premultiply(chosen.rotQuat);
        snapIndicatorRing.position.copy(chosen.anchorPos);
        snapIndicatorRing.lookAt(activeCamera.position);
        snapIndicatorRing.visible = true;

        snapConnectorLine.geometry.setFromPoints([rawTargetPos, chosen.anchorPos]);
        snapConnectorLine.visible = true;
        setStatus(`⚡ ${chosen.label}`);
        return chosen.snappedPos;
      }
      return rawTargetPos;
    }

    function getPendingFlexConnection(movingInst, chosen) {
      if (!chosen.movingPort || !chosen.targetPort || chosen.movingPort.type !== 'slot' || chosen.targetPort.type !== 'slot') return null;
      let flexInstance, flexPort, supportInstance, supportPort;
      if (movingInst.isFlexible) {
        flexInstance = movingInst;
        flexPort = chosen.movingPort;
        supportInstance = chosen.targetPort.inst;
        supportPort = chosen.targetPort;
      } else if (chosen.targetPort.inst?.isFlexible) {
        flexInstance = chosen.targetPort.inst;
        flexPort = chosen.targetPort;
        supportInstance = movingInst;
        supportPort = chosen.movingPort;
      } else return null;

      const supportPart = state.partsCatalog.find(part => part.id === supportInstance.partId);
      if (!supportPart || supportPart.category !== 'Conectores') return null;
      const box = flexInstance.flexBaseGeometry.boundingBox;
      const axis = flexInstance.flexAxisIndex;
      const endpointCoord = Number(flexPort.raw.pos[axis]);
      const start = box.min.getComponent(axis);
      const end = box.max.getComponent(axis);
      const endIndex = Math.abs(endpointCoord - start) <= Math.abs(endpointCoord - end) ? 0 : 1;
      return {
        flexUid: flexInstance.uid,
        endIndex,
        supportUid: supportInstance.uid,
        supportPortIndex: supportPort.index
      };
    }

    function getPendingHingeConnection(movingInst, chosen) {
      const movingPort = chosen.movingPort;
      const targetPort = chosen.targetPort;
      if (!movingPort || !targetPort) return null;
      const hingePort = movingPort.inst?.isHinge ? movingPort : targetPort.inst?.isHinge ? targetPort : null;
      if (!hingePort || !['fixed', 'moving'].includes(hingePort.raw.hingeSide)) return null;
      const attachedPort = hingePort === movingPort ? targetPort : movingPort;
      const attachedInst = attachedPort.inst;
      if (!attachedInst || attachedInst === hingePort.inst) return null;
      return {
        hingeUid: hingePort.inst.uid,
        hingePortIndex: hingePort.index,
        side: hingePort.raw.hingeSide,
        attachedUid: attachedInst.uid,
        attachedPortIndex: attachedPort.index
      };
    }

    function commitFlexibleConnection(connection) {
      if (!connection) return;
      if (connection.hingeUid) {
        if (registerHingeAttachment(connection)) showToast('La pieza quedó vinculada a la bisagra.', 'success');
        return;
      }
      const flexInstance = state.sceneInstances.find(inst => inst.uid === connection.flexUid && inst.isFlexible);
      const support = state.sceneInstances.find(inst => inst.uid === connection.supportUid);
      if (!flexInstance || !support) return;
      flexInstance.flexAnchors[connection.endIndex] = {
        instanceUid: support.uid,
        portIndex: connection.supportPortIndex
      };
      flexInstance.flexIgnoreAutoSag = false;
      deformFlexibleInstance(flexInstance);
      showToast('El eje flexible se ajustó a la posición de sus conectores.', 'success');
    }

    function updateJoinModeUI() {
      const button = document.getElementById('btnJoinMode');
      const panel = document.getElementById('joinModePanel');
      if (button) {
        button.classList.toggle('active', joinMode.active);
        button.setAttribute('aria-pressed', String(joinMode.active));
      }
      panel?.classList.toggle('hidden', !joinMode.active);
    }

    function stopJoinMode(clearSelection = true) {
      joinMode.active = false;
      joinMode.awaitingPort = false;
      joinMode.pieces = [];
      joinMode.moving = null;
      joinMode.receiver = null;
      joinMode.axis = null;
      joinMode.connector = null;
      joinMode.ports = [];
      joinMode.selectedMovingPortIndex = null;
      joinMode.awaitingMovingPort = false;
      clearJoinPortMarkers();
      document.getElementById('joinPortHint')?.classList.add('hidden');
      renderer.domElement.style.cursor = state.transformMode === 'orbit' ? 'grab' : 'default';
      updateJoinModeUI();
      setStatus('');
      if (clearSelection) selectInstance(null);
    }

    function toggleJoinMode() {
      if (joinMode.active) {
        stopJoinMode();
        return;
      }
      if (faceAlignState.active) cancelFaceAlignment(true);
      if (state.portEditor.active) exitPortEditor();
      if (flexEditor.active) closeFlexibleEditor();
      hideCanvasOverlays();
      setToolMode('drag');
      joinMode.active = true;
      joinMode.awaitingPort = false;
      joinMode.pieces = [];
      joinMode.moving = null;
      joinMode.receiver = null;
      joinMode.axis = null;
      joinMode.connector = null;
      joinMode.ports = [];
      state.inspectorOpen = false;
      selectInstance(null);
      renderer.domElement.style.cursor = 'crosshair';
      updateJoinModeUI();
      document.getElementById('joinModeStatus').textContent = 'Selecciona dos piezas con agujeros o boquillas compatibles.';
      setStatus('Modo unión: selecciona dos piezas con puertos compatibles.');
    }

    function isJoinPortOccupied(port, ignoredInstances = new Set()) {
      // El puerto longitudinal representa todo el eje y admite varios conectores a la vez.
      if (port.type === 'clip') return false;
      return state.sceneInstances.some(other =>
        other !== joinMode.receiver && !ignoredInstances.has(other) && other.mesh?.visible &&
        getInstanceWorldPorts(other).some(otherPort => arePortsConnected(port, otherPort))
      );
    }

    function clearJoinPortMarkers() {
      while (joinPortMarkersGroup.children.length) {
        const marker = joinPortMarkersGroup.children[0];
        joinPortMarkersGroup.remove(marker);
        marker.material?.dispose();
      }
    }

    function arePortTypesCompatible(portA, portB) {
      const clipSlotPair = (portA.type === 'clip' && portB.type === 'slot') || (portA.type === 'slot' && portB.type === 'clip');
      if (clipSlotPair) {
        const axisPort = portA.type === 'clip' ? portA : portB;
        const axis = axisPort.inst;
        const axisPart = state.partsCatalog.find(part => part.id === axis?.partId);
        return axisPart?.category === 'Ejes' && axisPart.allowsForceFit !== false;
      }
      return (portA.type === 'slot' && portB.type === 'slot') ||
        (portA.type === 'clip' && portB.type === 'hole') ||
        (portA.type === 'hole' && portB.type === 'clip');
    }

    function getAvailableMovingJoinPorts(assemblyMembers) {
      if (!joinMode.moving) return [];
      const movingPorts = getInstanceWorldPorts(joinMode.moving);
      return movingPorts.filter(port => {
        // El clip representa el eje longitudinal completo, así que puede recibir más de un agujero.
        if (port.type === 'clip') return true;
        return !assemblyMembers.some(other => other !== joinMode.moving &&
          getInstanceWorldPorts(other).some(otherPort => arePortsConnected(port, otherPort)));
      });
    }

    function pickJoinPortMarkerAt(clientX, clientY) {
      if (!joinPortMarkersGroup.children.length) return null;
      getPointerNDC(clientX, clientY);
      raycaster.setFromCamera(pointerNDC, activeCamera);
      const rayHit = raycaster.intersectObjects(joinPortMarkersGroup.children, false)[0]?.object;
      if (rayHit) return rayHit;

      const rect = renderer.domElement.getBoundingClientRect();
      let nearest = null;
      let nearestDistance = 40;
      joinPortMarkersGroup.children.forEach(marker => {
        const screen = marker.position.clone().project(activeCamera);
        if (screen.z < -1 || screen.z > 1) return;
        const x = rect.left + (screen.x + 1) * rect.width / 2;
        const y = rect.top + (1 - screen.y) * rect.height / 2;
        const distance = Math.hypot(clientX - x, clientY - y);
        if (distance < nearestDistance) {
          nearest = marker;
          nearestDistance = distance;
        }
      });
      return nearest;
    }

    function renderJoinPortChoices() {
      const hint = document.getElementById('joinPortHint');
      if (!hint || !joinMode.moving || !joinMode.receiver) return;
      clearJoinPortMarkers();
      const part = state.partsCatalog.find(item => item.id === joinMode.receiver.partId);
      const movingMembers = getConnectedAssemblyMembers(joinMode.moving, []);
      const ignoredInstances = new Set(movingMembers);
      const movingPorts = getAvailableMovingJoinPorts(movingMembers);
      joinMode.awaitingMovingPort = joinMode.selectedMovingPortIndex == null;
      joinMode.ports = joinMode.awaitingMovingPort ? movingPorts.filter(movingPort =>
        getInstanceWorldPorts(joinMode.receiver).some(targetPort => arePortTypesCompatible(movingPort, targetPort))
      ) : getInstanceWorldPorts(joinMode.receiver).filter(targetPort =>
        movingPorts.some(movingPort => (joinMode.selectedMovingPortIndex == null || movingPort.index === joinMode.selectedMovingPortIndex) && arePortTypesCompatible(movingPort, targetPort))
      );
      let slotNumber = 0;
      joinMode.ports.forEach(port => {
        const occupied = isJoinPortOccupied(port, ignoredInstances);
        if (port.type === 'slot') slotNumber++;
        const material = new THREE.MeshBasicMaterial({
          color: occupied ? 0x64748b : 0x13d18d,
          transparent: occupied,
          opacity: occupied ? 0.42 : 1,
          depthTest: false,
          depthWrite: false
        });
        const marker = new THREE.Mesh(joinPortMarkerGeometry, material);
        marker.position.copy(port.worldPos);
        marker.renderOrder = 1000;
        marker.userData.joinPortIndex = port.index;
        marker.userData.joinPortOccupied = occupied;
        marker.userData.joinPortLabel = port.type === 'hole' ? 'Agujero central'
          : port.type === 'clip' ? 'Eje central' : `Ranura ${slotNumber}`;
        joinPortMarkersGroup.add(marker);
      });
      joinMode.awaitingPort = true;
      document.getElementById('joinModeStatus').textContent = joinMode.awaitingMovingPort
        ? `Elige un puerto de la primera pieza (${state.partsCatalog.find(item => item.id === joinMode.moving.partId)?.name || 'pieza'}); esta se moverá.`
        : `Elige un puerto de la segunda pieza (${part?.name || 'pieza'}); esta se quedará en su posición.`;
      if (joinMode.ports.length === 0) {
        hint.classList.add('hidden');
        document.getElementById('joinModeStatus').textContent = 'No hay agujeros o boquillas compatibles entre estas dos piezas.';
      } else if (!joinMode.ports.some(port => !isJoinPortOccupied(port, ignoredInstances))) {
        hint.classList.add('hidden');
        document.getElementById('joinModeStatus').textContent = 'Todos los puertos compatibles están ocupados. Selecciona otra pieza o puerto.';
      } else {
        hint.classList.remove('hidden');
      }
    }

    function handleJoinModePick(clientX, clientY) {
      if (joinMode.awaitingPort) {
        const selectedPiece = pickInstanceAt(clientX, clientY);
        if (!selectedPiece) return;
        if (joinMode.pieces.includes(selectedPiece)) {
        document.getElementById('joinModeStatus').textContent = joinMode.awaitingMovingPort
          ? 'Haz clic en un punto verde de la primera pieza.'
          : 'Haz clic en un punto verde de la segunda pieza.';
          return;
        }
        joinMode.awaitingPort = false;
        joinMode.pieces = [];
        joinMode.moving = null;
        joinMode.receiver = null;
        joinMode.axis = null;
        joinMode.connector = null;
        joinMode.ports = [];
        clearJoinPortMarkers();
        document.getElementById('joinPortHint')?.classList.add('hidden');
      }
      const inst = pickInstanceAt(clientX, clientY);
      if (!inst) {
        document.getElementById('joinModeStatus').textContent = 'Haz clic sobre una pieza con agujeros o boquillas.';
        return;
      }
      const part = state.partsCatalog.find(item => item.id === inst.partId);
      if (!part || getInstanceWorldPorts(inst).length === 0) {
        showToast('Esta pieza no tiene agujeros o boquillas configurados para unir.', 'warning');
        return;
      }
      if (isInstanceLocked(inst)) {
        showToast('Desbloquea la capa de la pieza para unirla.', 'warning');
        return;
      }
      if (joinMode.pieces.includes(inst)) return;

      if (joinMode.pieces.length === 0) {
        joinMode.pieces.push(inst);
        selectInstance(inst, false);
        document.getElementById('joinModeStatus').textContent = `Selecciona la segunda pieza. La primera (${part.name}) se moverá.`;
        return;
      }

      const firstPart = state.partsCatalog.find(item => item.id === joinMode.pieces[0].partId);
      joinMode.pieces.push(inst);
      joinMode.moving = joinMode.pieces[0];
      joinMode.receiver = joinMode.pieces[1];
      joinMode.axis = firstPart?.category === 'Ejes' ? joinMode.pieces[0]
        : part.category === 'Ejes' ? inst : null;
      joinMode.connector = firstPart?.category === 'Conectores' ? joinMode.pieces[0]
        : part.category === 'Conectores' ? inst : null;
      joinMode.selectedMovingPortIndex = null;
      state.inspectorOpen = false;
      selectInstance(joinMode.moving, false);
      selectInstance(joinMode.receiver, true);

      if (getConnectedAssemblyMembers(joinMode.moving, []).includes(joinMode.receiver)) {
        joinMode.pieces = [];
        joinMode.moving = null;
        joinMode.receiver = null;
        joinMode.axis = null;
        joinMode.connector = null;
        selectInstance(null);
        document.getElementById('joinModeStatus').textContent = 'Estas piezas ya están conectadas. Selecciona primero otra pieza para iniciar una nueva unión.';
        return;
      }

      renderJoinPortChoices();
    }

    function handleJoinMarkerPick(portIndex) {
      if (joinMode.awaitingMovingPort) {
        joinMode.selectedMovingPortIndex = portIndex;
        renderJoinPortChoices();
        return;
      }
      joinAxisToConnectorPort(portIndex);
    }

    function joinAxisToConnectorPort(portIndex) {
      const moving = joinMode.moving;
      const receiver = joinMode.receiver;
      if (!joinMode.active || !moving?.mesh || !receiver?.mesh) return;
      if (isInstanceLocked(moving) || isInstanceLocked(receiver)) {
        showToast('Desbloquea las capas de ambas piezas para unirlas.', 'warning');
        return;
      }
      const targetPort = getInstanceWorldPorts(receiver).find(port => port.index === portIndex);
      if (!targetPort) return;
      const movingMembers = getConnectedAssemblyMembers(moving, []);
      const ignoredInstances = new Set(movingMembers);
      if (movingMembers.includes(receiver)) {
        showToast('Estas piezas ya pertenecen al mismo conjunto conectado.', 'info');
        return;
      }
      if (isJoinPortOccupied(targetPort, ignoredInstances)) {
        showToast('Ese puerto ya está ocupado. Elige otro.', 'warning');
        renderJoinPortChoices();
        return;
      }
      const movingPorts = getAvailableMovingJoinPorts(movingMembers).filter(port => arePortTypesCompatible(port, targetPort));
      if (movingPorts.length === 0) {
        showToast('El conector no tiene un puerto compatible disponible.', 'warning');
        renderJoinPortChoices();
        return;
      }
      const movingPort = movingPorts.find(port => port.index === joinMode.selectedMovingPortIndex) || movingPorts.reduce((nearest, port) =>
        port.worldPos.distanceToSquared(targetPort.worldPos) < nearest.worldPos.distanceToSquared(targetPort.worldPos) ? port : nearest
      );
      const isForceFitPair = (movingPort.type === 'clip' && targetPort.type === 'slot') ||
        (movingPort.type === 'slot' && targetPort.type === 'clip');
      const movingAxisPart = state.partsCatalog.find(part => part.id === moving.partId);
      const receiverAxisPart = state.partsCatalog.find(part => part.id === receiver.partId);
      const isMovingAxisPort = movingPort.type === 'clip';
      const axisPartForForceFit = isMovingAxisPort ? movingAxisPart : receiverAxisPart;
      const connectorPartForForceFit = isMovingAxisPort ? receiverAxisPart : movingAxisPart;
      if (isForceFitPair && (axisPartForForceFit?.category !== 'Ejes' || connectorPartForForceFit?.category !== 'Conectores')) {
        showToast('La conexión a presión requiere un eje y un conector.', 'warning');
        renderJoinPortChoices();
        return;
      }

      const pivot = moving.mesh.position.clone();
      const movingDirection = movingPort.type === 'clip' ? (movingPort.worldAxisDir || movingPort.worldDir) : movingPort.worldDir;
      const targetDirection = targetPort.type === 'clip' ? (targetPort.worldAxisDir || targetPort.worldDir) : targetPort.worldDir;
      let desiredDirection;
      if (isForceFitPair) {
        const axisDirection = (isMovingAxisPort ? movingDirection : targetDirection).clone().normalize();
        const connector = isMovingAxisPort ? receiver : moving;
        const connectorSlot = isMovingAxisPort ? targetPort : movingPort;
        const siblingHole = getInstanceWorldPorts(connector).find(port => port.type === 'hole');
        if (isMovingAxisPort) {
          desiredDirection = siblingHole?.worldDir.clone().projectOnPlane(connectorSlot.worldDir);
        } else {
          desiredDirection = movingDirection.clone().projectOnPlane(axisDirection);
          if (desiredDirection.lengthSq() < 1e-6 && siblingHole) {
            desiredDirection = siblingHole.worldDir.clone().projectOnPlane(axisDirection);
          }
        }
        if (!desiredDirection || desiredDirection.lengthSq() < 1e-6) {
          const fallback = Math.abs(connectorSlot.worldDir.y) < 0.9
            ? new THREE.Vector3(0, 1, 0)
            : new THREE.Vector3(1, 0, 0);
          desiredDirection = isMovingAxisPort
            ? fallback.projectOnPlane(connectorSlot.worldDir)
            : fallback.projectOnPlane(axisDirection);
        }
        desiredDirection.normalize();
        if (desiredDirection.dot(movingDirection) < 0) desiredDirection.negate();
      } else {
        desiredDirection = movingPort.type === 'slot'
          ? targetDirection.clone().negate()
          : targetDirection.clone().multiplyScalar(movingDirection.dot(targetDirection) >= 0 ? 1 : -1);
      }
      const rotation = new THREE.Quaternion().setFromUnitVectors(movingDirection, desiredDirection);
      const originalTransforms = movingMembers.map(member => ({
        member,
        position: member.mesh.position.clone(),
        quaternion: member.mesh.quaternion.clone()
      }));

      movingMembers.forEach(member => {
        member.mesh.position.sub(pivot).applyQuaternion(rotation).add(pivot);
        member.mesh.quaternion.premultiply(rotation);
        member.mesh.updateMatrixWorld(true);
      });

      const rotatedMovingPort = getInstanceWorldPorts(moving).find(port => port.index === movingPort.index);
      const currentTargetPort = getInstanceWorldPorts(receiver).find(port => port.index === portIndex);
      let translation;
      if (isForceFitPair) {
        // En la unión manual se alinean exactamente los dos marcadores elegidos.
        translation = currentTargetPort.worldPos.clone().sub(rotatedMovingPort.worldPos);
      } else {
        translation = currentTargetPort.worldPos.clone().sub(rotatedMovingPort.worldPos);
      }
      movingMembers.forEach(member => {
        member.mesh.position.add(translation);
        member.mesh.updateMatrixWorld(true);
      });

      const finalMovingPort = getInstanceWorldPorts(moving).find(port => port.index === movingPort.index);
      const finalTargetPort = getInstanceWorldPorts(receiver).find(port => port.index === portIndex);
      if (!arePortsConnected(finalMovingPort, finalTargetPort)) {
        originalTransforms.forEach(({ member, position, quaternion }) => {
          member.mesh.position.copy(position);
          member.mesh.quaternion.copy(quaternion);
          member.mesh.updateMatrixWorld(true);
        });
        showToast('No se pudo alinear esos puertos. Elige otros puntos del conector y del eje.', 'warning');
        renderJoinPortChoices();
        return;
      }

      const selectedPort = joinMode.ports.find(port => port.index === portIndex);
      const selectedPortNumber = selectedPort?.type === 'hole' ? 'agujero central'
        : selectedPort?.type === 'clip' ? 'eje central'
          : `ranura ${joinMode.ports.filter(port => port.type === 'slot').findIndex(port => port.index === portIndex) + 1}`;
      const connection = getPendingHingeConnection(moving, { movingPort: finalMovingPort, targetPort: finalTargetPort }) ||
        getPendingFlexConnection(moving, { movingPort: finalMovingPort, targetPort: finalTargetPort });
      commitFlexibleConnection(connection);
      updateHingeAttachmentsForMoved(movingMembers);
      state.anchoredFlexibleRodsDirty = true;
      refreshAllFlexibleInstanceEdges();
      updateSceneNotesPositions();
      pushHistorySnapshot();
      scheduleAutoSave();
      state.inspectorOpen = false;
      stopJoinMode(false);
      selectInstance(moving, false);
      showToast(`Unión creada en el puerto ${selectedPortNumber} de la segunda pieza.`, 'success');
    }
    // =========================================================================
    // 10. INTERACCIÓN CON RATÓN: ARRASTRE, MARQUEE, DOBLE CLIC Y MENÚ CONTEXTUAL
    // =========================================================================
    const raycaster = new THREE.Raycaster();
    const pointerNDC = new THREE.Vector2();
    const dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const dragState = {
      isDragging: false,
      instance: null,
      members: [],
      independent: false,
      independentReleased: false,
      offset: new THREE.Vector3(),
      startScreenX: 0,
      startScreenY: 0,
      moved: false,
      pendingFlexConnection: null
    };
    const faceAlignState = {
      active: false,
      movingInstance: null,
      targetInstance: null,
      movingLocalPoint: null,
      movingLocalNormal: null
    };
    const joinMode = {
      active: false,
      awaitingPort: false,
      pieces: [],
      moving: null,
      receiver: null,
      axis: null,
      connector: null,
      ports: [],
      selectedMovingPortIndex: null,
      awaitingMovingPort: false
    };
    const flexEditor = {
      active: false,
      instance: null,
      handlesGroup: null,
      handles: [],
      draggingIndex: -1,
      dragOffset: new THREE.Vector3(),
      dragStartX: 0,
      dragStartY: 0,
      moved: false
    };
    const marqueeState = {
      active: false,
      startX: 0,
      startY: 0
    };
    let rightClickDownPos = null;

    function getPointerNDC(clientX, clientY) {
      const rect = renderer.domElement.getBoundingClientRect();
      pointerNDC.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNDC.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    }

    function pickInstanceAt(clientX, clientY) {
      getPointerNDC(clientX, clientY);
      raycaster.setFromCamera(pointerNDC, activeCamera);
      const meshes = state.sceneInstances.filter(i => i.mesh && i.mesh.visible).map(i => i.mesh);
      const hits = raycaster.intersectObjects(meshes, true);
      if (hits.length > 0) {
        return hits[0].object.userData.instance || null;
      }
      return null;
    }

    function pickFaceHitAt(clientX, clientY) {
      getPointerNDC(clientX, clientY);
      raycaster.setFromCamera(pointerNDC, activeCamera);
      const meshes = state.sceneInstances.filter(inst => inst.mesh?.visible).map(inst => inst.mesh);
      return raycaster.intersectObjects(meshes, true)
        .find(hit => hit.face && hit.object.userData.instance) || null;
    }

    function cancelFaceAlignment(notify = false) {
      faceAlignState.active = false;
      faceAlignState.movingInstance = null;
      faceAlignState.targetInstance = null;
      faceAlignState.movingLocalPoint = null;
      faceAlignState.movingLocalNormal = null;
      updateFaceAlignButton();
      setStatus('');
      if (notify) showToast('Alineación de caras cancelada.', 'info');
    }

    function startFaceAlignment() {
      if (joinMode.active) stopJoinMode(false);
      if (faceAlignState.active) {
        cancelFaceAlignment(true);
        return;
      }
      const members = getActiveSelectionMembers();
      if (members.length !== 2 || !state.selectedInstance) {
        showToast('Selecciona exactamente dos piezas con Shift+Clic.', 'warning');
        return;
      }
      const movingInstance = state.selectedInstance;
      const targetInstance = members.find(inst => inst !== movingInstance);
      if (!targetInstance) return;
      closeFlexibleEditor();
      if (state.transformMode !== 'drag') setToolMode('drag');
      faceAlignState.active = true;
      faceAlignState.movingInstance = movingInstance;
      faceAlignState.targetInstance = targetInstance;
      faceAlignState.movingLocalPoint = null;
      faceAlignState.movingLocalNormal = null;
      updateFaceAlignButton();
      setStatus(`Alinear caras: elige una cara de ${state.partsCatalog.find(part => part.id === movingInstance.partId)?.name || 'la pieza móvil'}.`);
      showToast('Primero elige la cara de la última pieza seleccionada.', 'info');
    }

    function handleFaceAlignmentPick(clientX, clientY) {
      const hit = pickFaceHitAt(clientX, clientY);
      if (!hit) {
        showToast('Haz clic sobre una cara de una pieza.', 'warning');
        return;
      }
      const hitInstance = hit.object.userData.instance;
      if (!faceAlignState.movingLocalPoint) {
        if (hitInstance !== faceAlignState.movingInstance) {
          showToast('Primero elige una cara de la última pieza seleccionada.', 'warning');
          return;
        }
        hit.object.updateMatrixWorld(true);
        const normalMatrix = new THREE.Matrix3().getNormalMatrix(hit.object.matrixWorld);
        const worldNormal = hit.face.normal.clone().applyMatrix3(normalMatrix).normalize();
        const rootWorldQuaternion = faceAlignState.movingInstance.mesh.getWorldQuaternion(new THREE.Quaternion());
        faceAlignState.movingLocalPoint = faceAlignState.movingInstance.mesh.worldToLocal(hit.point.clone());
        faceAlignState.movingLocalNormal = worldNormal.applyQuaternion(rootWorldQuaternion.invert()).normalize();
        const targetPart = state.partsCatalog.find(part => part.id === faceAlignState.targetInstance.partId);
        setStatus(`Alinear caras: ahora elige la cara objetivo de ${targetPart?.name || 'la otra pieza'}.`);
        showToast('Ahora elige la cara objetivo de la otra pieza.', 'info');
        return;
      }
      if (hitInstance !== faceAlignState.targetInstance) {
        showToast('El segundo clic debe ser sobre la otra pieza seleccionada.', 'warning');
        return;
      }

      hit.object.updateMatrixWorld(true);
      const normalMatrix = new THREE.Matrix3().getNormalMatrix(hit.object.matrixWorld);
      const targetNormal = hit.face.normal.clone().applyMatrix3(normalMatrix).normalize();
      const movingInstance = faceAlignState.movingInstance;
      const currentWorldQuaternion = movingInstance.mesh.getWorldQuaternion(new THREE.Quaternion());
      const movingNormal = faceAlignState.movingLocalNormal.clone().applyQuaternion(currentWorldQuaternion).normalize();
      const rotationDelta = new THREE.Quaternion().setFromUnitVectors(movingNormal, targetNormal.clone().negate());
      const finalQuaternion = rotationDelta.multiply(currentWorldQuaternion);
      const targetPoint = hit.point.clone();
      const rotatedMovingPoint = faceAlignState.movingLocalPoint.clone().applyQuaternion(finalQuaternion);
      movingInstance.mesh.quaternion.copy(finalQuaternion);
      movingInstance.mesh.position.copy(targetPoint.sub(rotatedMovingPoint));
      movingInstance.mesh.updateMatrixWorld(true);
      releaseHingeAttachmentsForMoved([movingInstance]);
      updateHingeAttachments(movingInstance);

      cancelFaceAlignment();
      attachGizmoToSelection();
      updateInspectorUI();
      pushHistorySnapshot();
      scheduleAutoSave();
      showToast('Las caras quedaron alineadas.', 'success');
    }

    function hideCanvasOverlays() {
      document.getElementById('canvasContextMenu')?.classList.add('hidden');
      document.getElementById('quickPiecePopover')?.classList.add('hidden');
      quickJointRotationDragState = null;
      disposeQuickJointRotationGizmo();
      if (state.transformMode === 'rotate' && getActiveSelectionMembers().length) attachGizmoToSelection();
    }

    let quickJointAxisSliderState = null;
    let quickJointRotationDragState = null;
    let quickJointRotationDisplayAngle = 0;
    let quickJointRotationGizmo = null;
    let selectionRotationGizmo = null;
    let selectionRotationDragState = null;
    let selectionRotationPreferredAxis = 'y';
    const quickJointRotationRaycaster = new THREE.Raycaster();
    const quickJointRotationNdc = new THREE.Vector2();

    function getConnectorAxisConnection(connector) {
      if (!connector?.mesh || !connector.mesh.visible) return null;
      const connectorPorts = getInstanceWorldPorts(connector);
      for (const axis of state.sceneInstances) {
        if (axis === connector || !axis.mesh?.visible || state.partsCatalog.find(item => item.id === axis.partId)?.category !== 'Ejes') continue;
        const axisPorts = getInstanceWorldPorts(axis);
        for (const connectorPort of connectorPorts.filter(port => port.type === 'hole' || port.type === 'slot')) {
          const axisPort = axisPorts.find(port => port.type === 'clip' && port.worldAxisDir &&
            arePortsConnected(connectorPort, port));
          if (axisPort) return { connectorPort, axisPort, axis };
        }
      }
      return null;
    }

    function disposeQuickJointRotationGizmo() {
      if (!quickJointRotationGizmo) return;
      scene.remove(quickJointRotationGizmo.group);
      quickJointRotationGizmo.group.traverse(object => {
        object.geometry?.dispose();
        if (Array.isArray(object.material)) object.material.forEach(material => {
          material.map?.dispose();
          material.dispose();
        });
        else if (object.material) {
          object.material.map?.dispose();
          object.material.dispose();
        }
      });
      quickJointRotationGizmo = null;
    }

    function updateQuickJointRotationGizmoPose() {
      const gizmo = quickJointRotationGizmo;
      if (!gizmo) return false;
      const connector = state.sceneInstances.find(instance => instance.uid === gizmo.connectorUid);
      const connection = getConnectorAxisConnection(connector);
      if (!connector?.mesh?.visible || !connection || connection.axis.uid !== gizmo.axisUid) {
        disposeQuickJointRotationGizmo();
        return false;
      }
      gizmo.pivot.copy(connection.connectorPort.worldPos);
      gizmo.axisDirection.copy(connection.axisPort.worldAxisDir || connection.axisPort.worldDir).normalize();
      gizmo.group.position.copy(gizmo.pivot);
      gizmo.group.quaternion.setFromUnitVectors(gizmo.localNormal, gizmo.axisDirection);
      gizmo.group.updateMatrixWorld(true);
      gizmo.basisX.set(1, 0, 0).applyQuaternion(gizmo.group.quaternion).normalize();
      gizmo.basisY.set(0, 1, 0).applyQuaternion(gizmo.group.quaternion).normalize();
      return true;
    }

    function showQuickJointRotationGizmo(connector, connection) {
      disposeSelectionRotationGizmo();
      disposeQuickJointRotationGizmo();
      if (!connector?.mesh || !connection || isInstanceLocked(connector) || isInstanceLocked(connection.axis)) return;
      connector.mesh.updateMatrixWorld(true);
      const bounds = new THREE.Box3().setFromObject(connector.mesh);
      const size = new THREE.Vector3();
      bounds.getSize(size);
      const radius = Math.max(size.x, size.y, size.z) * 1.15 + 18;
      const group = new THREE.Group();
      group.name = 'quick-joint-rotation-gizmo';

      const band = new THREE.Mesh(
        new THREE.RingGeometry(radius * 0.70, radius, 96),
        new THREE.MeshBasicMaterial({
          color: 0x25b9eb,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.26,
          depthTest: false,
          depthWrite: false
        })
      );
      band.renderOrder = 1000;
      band.userData.quickJointRotationHandle = true;
      group.add(band);

      const outline = new THREE.Mesh(
        new THREE.TorusGeometry(radius, Math.max(0.35, radius * 0.006), 5, 128),
        new THREE.MeshBasicMaterial({ color: 0x159dcc, transparent: true, opacity: 0.95, depthTest: false, depthWrite: false })
      );
      outline.renderOrder = 1001;
      group.add(outline);

      const tickPositions = [];
      for (let index = 0; index < 16; index++) {
        const angle = index * Math.PI / 8;
        const innerRadius = radius * (index % 4 === 0 ? 0.87 : 0.92);
        const outerRadius = radius * 1.025;
        tickPositions.push(
          Math.cos(angle) * innerRadius, Math.sin(angle) * innerRadius, 0.08,
          Math.cos(angle) * outerRadius, Math.sin(angle) * outerRadius, 0.08
        );
      }
      const tickGeometry = new THREE.BufferGeometry();
      tickGeometry.setAttribute('position', new THREE.Float32BufferAttribute(tickPositions, 3));
      const ticks = new THREE.LineSegments(tickGeometry, new THREE.LineBasicMaterial({
        color: 0x087ca8,
        transparent: true,
        opacity: 0.9,
        depthTest: false,
        depthWrite: false
      }));
      ticks.renderOrder = 1002;
      group.add(ticks);

      const labelCanvas = document.createElement('canvas');
      labelCanvas.width = 176;
      labelCanvas.height = 64;
      const labelTexture = new THREE.CanvasTexture(labelCanvas);
      const label = new THREE.Sprite(new THREE.SpriteMaterial({
        map: labelTexture,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        sizeAttenuation: true
      }));
      label.position.set(radius * 0.78, -radius * 0.68, 0.1);
      label.scale.set(radius * 0.70, radius * 0.25, 1);
      label.renderOrder = 1003;
      label.userData.labelCanvas = labelCanvas;
      label.userData.labelTexture = labelTexture;
      group.add(label);

      scene.add(group);
      quickJointRotationGizmo = {
        group,
        band,
        radius,
        connectorUid: connector.uid,
        axisUid: connection.axis.uid,
        localNormal: new THREE.Vector3(0, 0, 1),
        pivot: new THREE.Vector3(),
        axisDirection: new THREE.Vector3(),
        basisX: new THREE.Vector3(),
        basisY: new THREE.Vector3(),
        label
      };
      updateQuickJointRotationGizmoPose();
      updateQuickJointRotationDisplay(0);
    }

    function getQuickJointRotationPointerData(event, requireRingHit = false) {
      if (!quickJointRotationGizmo || !updateQuickJointRotationGizmoPose()) return null;
      const rect = renderer.domElement.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      quickJointRotationNdc.set(
        ((event.clientX - rect.left) / rect.width) * 2 - 1,
        -((event.clientY - rect.top) / rect.height) * 2 + 1
      );
      quickJointRotationRaycaster.setFromCamera(quickJointRotationNdc, activeCamera);
      const gizmo = quickJointRotationGizmo;
      if (requireRingHit && !quickJointRotationRaycaster.intersectObject(gizmo.band, false).length) return null;
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(gizmo.axisDirection, gizmo.pivot);
      const point = quickJointRotationRaycaster.ray.intersectPlane(plane, new THREE.Vector3());
      if (!point) return null;
      const fromPivot = point.sub(gizmo.pivot);
      return {
        angle: Math.atan2(fromPivot.dot(gizmo.basisY), fromPivot.dot(gizmo.basisX)),
        radius: fromPivot.length()
      };
    }

    function disposeSelectionRotationGizmo() {
      if (!selectionRotationGizmo) return;
      scene.remove(selectionRotationGizmo.group);
      selectionRotationGizmo.group.traverse(object => {
        object.geometry?.dispose();
        if (Array.isArray(object.material)) object.material.forEach(material => {
          material.map?.dispose();
          material.dispose();
        });
        else if (object.material) {
          object.material.map?.dispose();
          object.material.dispose();
        }
      });
      selectionRotationGizmo = null;
      selectionRotationDragState = null;
    }

    function getRotationSelectionMembers() {
      const selected = getActiveSelectionMembers();
      return selected.length === 1
        ? getConnectedAssemblyMembers(selected[0], selected)
        : selected;
    }

    function updateSelectionRotationGizmoPose() {
      const gizmo = selectionRotationGizmo;
      if (!gizmo) return false;
      const members = getRotationSelectionMembers().filter(member => member.mesh?.visible);
      if (!members.length) {
        disposeSelectionRotationGizmo();
        return false;
      }
      gizmo.members = members;
      const pivot = new THREE.Vector3();
      const bounds = new THREE.Box3();
      members.forEach(member => {
        member.mesh.updateMatrixWorld(true);
        pivot.add(member.mesh.position);
        bounds.expandByObject(member.mesh);
      });
      pivot.divideScalar(members.length);
      gizmo.pivot.copy(pivot);
      gizmo.group.position.copy(pivot);
      gizmo.group.updateMatrixWorld(true);
      gizmo.rings.forEach(ring => {
        ring.axisDirection.set(ring.axis === 'x' ? 1 : 0, ring.axis === 'y' ? 1 : 0, ring.axis === 'z' ? 1 : 0);
        ring.group.quaternion.setFromUnitVectors(ring.localNormal, ring.axisDirection);
        ring.group.updateMatrixWorld(true);
        ring.basisX.set(1, 0, 0).applyQuaternion(ring.group.quaternion).normalize();
        ring.basisY.set(0, 1, 0).applyQuaternion(ring.group.quaternion).normalize();
      });
      return true;
    }

    function showSelectionRotationGizmo() {
      disposeSelectionRotationGizmo();
      const members = getRotationSelectionMembers().filter(member => member.mesh?.visible);
      if (!members.length) return;
      const bounds = new THREE.Box3();
      members.forEach(member => {
        member.mesh.updateMatrixWorld(true);
        bounds.expandByObject(member.mesh);
      });
      const size = new THREE.Vector3();
      bounds.getSize(size);
      const radius = Math.max(size.x, size.y, size.z, 24) * 1.2 + 16;
      const group = new THREE.Group();
      group.name = 'selection-rotation-gizmo';
      const axes = [
        { axis: 'x', color: 0xef5350 },
        { axis: 'y', color: 0x35c98a },
        { axis: 'z', color: 0x28b8e8 }
      ];
      const rings = axes.map(({ axis, color }) => {
        const ringGroup = new THREE.Group();
        const band = new THREE.Mesh(
          new THREE.RingGeometry(radius * 0.72, radius, 96),
          new THREE.MeshBasicMaterial({
            color,
            side: THREE.DoubleSide,
            transparent: true,
            opacity: axis === selectionRotationPreferredAxis ? 0.3 : 0.13,
            depthTest: false,
            depthWrite: false
          })
        );
        band.renderOrder = 1000;
        ringGroup.add(band);
        const outline = new THREE.Mesh(
          new THREE.TorusGeometry(radius, Math.max(0.35, radius * 0.006), 5, 128),
          new THREE.MeshBasicMaterial({ color, transparent: true, opacity: axis === selectionRotationPreferredAxis ? 0.95 : 0.55, depthTest: false, depthWrite: false })
        );
        outline.renderOrder = 1001;
        ringGroup.add(outline);

        const positions = [];
        for (let index = 0; index < 16; index++) {
          const angle = index * Math.PI / 8;
          const innerRadius = radius * (index % 4 === 0 ? 0.86 : 0.92);
          positions.push(
            Math.cos(angle) * innerRadius, Math.sin(angle) * innerRadius, 0.08,
            Math.cos(angle) * radius * 1.025, Math.sin(angle) * radius * 1.025, 0.08
          );
        }
        const ticksGeometry = new THREE.BufferGeometry();
        ticksGeometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        const ticks = new THREE.LineSegments(ticksGeometry, new THREE.LineBasicMaterial({
          color, transparent: true, opacity: 0.75, depthTest: false, depthWrite: false
        }));
        ticks.renderOrder = 1002;
        ringGroup.add(ticks);

        const labelCanvas = document.createElement('canvas');
        labelCanvas.width = 176;
        labelCanvas.height = 64;
        const labelTexture = new THREE.CanvasTexture(labelCanvas);
        const label = new THREE.Sprite(new THREE.SpriteMaterial({
          map: labelTexture, transparent: true, depthTest: false, depthWrite: false
        }));
        label.position.set(radius * 0.78, -radius * 0.68, 0.1);
        label.scale.set(radius * 0.58, radius * 0.22, 1);
        label.renderOrder = 1003;
        label.userData.labelCanvas = labelCanvas;
        label.userData.labelTexture = labelTexture;
        ringGroup.add(label);
        group.add(ringGroup);
        return {
          axis,
          group: ringGroup,
          band,
          radius,
          localNormal: new THREE.Vector3(0, 0, 1),
          axisDirection: new THREE.Vector3(),
          basisX: new THREE.Vector3(),
          basisY: new THREE.Vector3(),
          label
        };
      });
      scene.add(group);
      selectionRotationGizmo = { group, rings, members, pivot: new THREE.Vector3() };
      updateSelectionRotationGizmoPose();
      rings.forEach(ring => updateSelectionRotationAngleLabel(ring, 0));
    }

    function updateSelectionRotationAngleLabel(ring, angleRad) {
      const canvas = ring?.label?.userData.labelCanvas;
      const texture = ring?.label?.userData.labelTexture;
      if (!canvas || !texture) return;
      const context = canvas.getContext('2d');
      const degrees = Math.round(THREE.MathUtils.radToDeg(angleRad) * 10) / 10;
      const display = `${Number.isInteger(degrees) ? degrees.toFixed(0) : degrees.toFixed(1)}°`;
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.fillStyle = 'rgba(255,255,255,0.96)';
      context.strokeStyle = `#${ring.band.material.color.getHexString()}`;
      context.lineWidth = 3;
      context.beginPath();
      context.roundRect(3, 3, canvas.width - 6, canvas.height - 6, 14);
      context.fill();
      context.stroke();
      context.fillStyle = '#17212b';
      context.font = 'bold 30px sans-serif';
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillText(display, canvas.width / 2, canvas.height / 2);
      texture.needsUpdate = true;
    }

    function getSelectionRotationPointerData(event, requireRingHit = false) {
      if (!selectionRotationGizmo || !updateSelectionRotationGizmoPose()) return null;
      const rect = renderer.domElement.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      quickJointRotationNdc.set(
        ((event.clientX - rect.left) / rect.width) * 2 - 1,
        -((event.clientY - rect.top) / rect.height) * 2 + 1
      );
      quickJointRotationRaycaster.setFromCamera(quickJointRotationNdc, activeCamera);
      const gizmo = selectionRotationGizmo;
      const hit = quickJointRotationRaycaster.intersectObjects(gizmo.rings.map(ring => ring.band), false)[0];
      if (requireRingHit && !hit) return null;
      const ring = selectionRotationDragState?.ring || (hit && gizmo.rings.find(item => item.band === hit.object));
      if (!ring) return null;
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(ring.axisDirection, gizmo.pivot);
      const point = quickJointRotationRaycaster.ray.intersectPlane(plane, new THREE.Vector3());
      if (!point) return null;
      const fromPivot = point.sub(gizmo.pivot);
      return {
        ring,
        angle: Math.atan2(fromPivot.dot(ring.basisY), fromPivot.dot(ring.basisX)),
        radius: fromPivot.length()
      };
    }

    function rotateConnectorAroundConnectedAxis(connector, angleRad, recordHistory = true) {
      const connection = getConnectorAxisConnection(connector);
      if (!connection || isInstanceLocked(connector) || isInstanceLocked(connection.axis)) return false;
      const pivot = connection.connectorPort.worldPos.clone();
      const axis = (connection.axisPort.worldAxisDir || connection.axisPort.worldDir).clone().normalize();
      const rotation = new THREE.Quaternion().setFromAxisAngle(axis, angleRad);
      connector.mesh.position.sub(pivot).applyQuaternion(rotation).add(pivot);
      connector.mesh.quaternion.premultiply(rotation);
      connector.mesh.updateMatrixWorld(true);

      const connectorPort = getInstanceWorldPorts(connector).find(port => port.index === connection.connectorPort.index);
      const axisPort = getInstanceWorldPorts(connection.axis).find(port => port.index === connection.axisPort.index);
      if (!connectorPort || !axisPort || !arePortsConnected(connectorPort, axisPort)) {
        connector.mesh.position.sub(pivot).applyQuaternion(rotation.clone().invert()).add(pivot);
        connector.mesh.quaternion.premultiply(rotation.clone().invert());
        connector.mesh.updateMatrixWorld(true);
        showToast('No se pudo girar el conector manteniendo el acople.', 'warning');
        return false;
      }
      state.anchoredFlexibleRodsDirty = true;
      refreshAllFlexibleInstanceEdges();
      updateSceneNotesPositions();
      if (recordHistory) {
        pushHistorySnapshot();
        scheduleAutoSave();
      }
      return true;
    }

    function configureQuickJointAxisSlider(connector, connection) {
      const slider = document.getElementById('qpAxisOffsetSlider');
      const value = document.getElementById('qpAxisOffsetValue');
      if (!slider || !connection) return;
      const axisDirection = (connection.axisPort.worldAxisDir || connection.axisPort.worldDir).clone().normalize();
      const halfLength = connection.axisPort.halfLength || 18;
      const axialPosition = connection.connectorPort.worldPos.clone()
        .sub(connection.axisPort.worldPos)
        .dot(axisDirection);
      const minAxialPosition = connection.connectorPort.type === 'slot'
        ? connection.axisPort.forceFitMinOffset ?? -(connection.axisPort.forceFitHalfLength || halfLength)
        : -halfLength;
      const maxAxialPosition = connection.connectorPort.type === 'slot'
        ? connection.axisPort.forceFitMaxOffset ?? (connection.axisPort.forceFitHalfLength || halfLength)
        : halfLength;
      const minOffset = Math.min(0, minAxialPosition - axialPosition);
      const maxOffset = Math.max(0, maxAxialPosition - axialPosition);
      const locked = isInstanceLocked(connector) || isInstanceLocked(connection.axis);
      const boundaryLabel = connection.connectorPort.type === 'slot' ? 'Fin del surco' : 'Extremo del eje';
      const minLabel = document.getElementById('qpAxisOffsetMinLabel');
      const maxLabel = document.getElementById('qpAxisOffsetMaxLabel');
      if (minLabel) minLabel.textContent = boundaryLabel;
      if (maxLabel) maxLabel.textContent = boundaryLabel;

      quickJointAxisSliderState = {
        connectorUid: connector.uid,
        axisUid: connection.axis.uid,
        connectorPortIndex: connection.connectorPort.index,
        axisPortIndex: connection.axisPort.index,
        basePosition: connector.mesh.position.clone(),
        axisDirection,
        minOffset,
        maxOffset,
        currentOffset: 0,
        committedOffset: 0
      };
      slider.min = minOffset.toFixed(2);
      slider.max = maxOffset.toFixed(2);
      slider.step = '0.5';
      slider.value = '0';
      slider.disabled = locked;
      if (value) value.textContent = '0 mm';
    }

    function moveConnectedConnectorAlongAxis(connector, offset) {
      const edit = quickJointAxisSliderState;
      if (!edit || connector?.uid !== edit.connectorUid || isInstanceLocked(connector)) return false;
      const axis = state.sceneInstances.find(instance => instance.uid === edit.axisUid);
      if (!axis?.mesh || isInstanceLocked(axis)) return false;

      const connection = getConnectorAxisConnection(connector);
      if (!connection || connection.axis.uid !== edit.axisUid ||
          connection.connectorPort.index !== edit.connectorPortIndex ||
          connection.axisPort.index !== edit.axisPortIndex) return false;

      const previousPosition = connector.mesh.position.clone();
      connector.mesh.position.copy(edit.basePosition).addScaledVector(edit.axisDirection, offset);
      connector.mesh.updateMatrixWorld(true);
      const connectorPort = getInstanceWorldPorts(connector).find(port => port.index === edit.connectorPortIndex);
      const axisPort = getInstanceWorldPorts(axis).find(port => port.index === edit.axisPortIndex);
      if (!connectorPort || !axisPort || !arePortsConnected(connectorPort, axisPort)) {
        connector.mesh.position.copy(previousPosition);
        connector.mesh.updateMatrixWorld(true);
        return false;
      }

      edit.currentOffset = offset;
      state.anchoredFlexibleRodsDirty = true;
      refreshAllFlexibleInstanceEdges();
      updateSceneNotesPositions();
      return true;
    }

    function updateQuickJointRotationDisplay(angleRad, mode = 'Centro: 22.5° · borde: 1°') {
      quickJointRotationDisplayAngle = angleRad;
      const degrees = Math.round(THREE.MathUtils.radToDeg(angleRad) * 10) / 10;
      const display = `${Number.isInteger(degrees) ? degrees.toFixed(0) : degrees.toFixed(1)}°`;
      const value = document.getElementById('qpJointRotationValue');
      const modeLabel = document.getElementById('qpJointRotationMode');
      if (value) value.textContent = display;
      if (modeLabel) modeLabel.textContent = mode;
      const label = quickJointRotationGizmo?.label;
      const canvas = label?.userData.labelCanvas;
      const texture = label?.userData.labelTexture;
      if (!canvas || !texture) return;
      const context = canvas.getContext('2d');
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.fillStyle = 'rgba(255,255,255,0.94)';
      context.strokeStyle = '#159dcc';
      context.lineWidth = 3;
      context.beginPath();
      context.roundRect(3, 3, canvas.width - 6, canvas.height - 6, 14);
      context.fill();
      context.stroke();
      context.fillStyle = '#17212b';
      context.font = 'bold 30px sans-serif';
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillText(display, canvas.width / 2, canvas.height / 2);
      texture.needsUpdate = true;
    }

    function openQuickPiecePopover(inst) {
      const pop = document.getElementById('quickPiecePopover');
      if (!pop || !inst) return;
      const part = state.partsCatalog.find(p => p.id === inst.partId);
      document.getElementById('qpColorDot').style.backgroundColor = inst.colorHex;
      document.getElementById('qpPartName').textContent = part ? part.name : 'Pieza K\'nex';
      const quickHingeSlider = document.getElementById('qpHingeAngleSlider');
      const quickHingeLabel = document.getElementById('qpHingeAngleLabel');
      if (quickHingeSlider && inst.isHinge) quickHingeSlider.value = String(Math.round(inst.hingeAngle || 0));
      if (quickHingeLabel && inst.isHinge) quickHingeLabel.textContent = `${Math.round(inst.hingeAngle || 0)}°`;
      document.getElementById('qpHingeControls')?.classList.toggle('hidden', !inst.isHinge);
      document.getElementById('qpFlexibleControls')?.classList.toggle('hidden', !inst.isFlexible);
      const quickFlexibleButton = document.getElementById('btnQpEditFlexibleRod');
      if (quickFlexibleButton) quickFlexibleButton.textContent = flexEditor.active && flexEditor.instance === inst ? 'Ocultar controles' : 'Editar curvatura';
      const axisConnection = getConnectorAxisConnection(inst);
      const hasConnectedAxis = Boolean(axisConnection);
      quickJointAxisSliderState = null;
      quickJointRotationDragState = null;
      quickJointRotationDisplayAngle = 0;
      if (axisConnection) configureQuickJointAxisSlider(inst, axisConnection);
      updateQuickJointRotationDisplay(0);

      const jointControlsLocked = Boolean(axisConnection &&
        (isInstanceLocked(inst) || isInstanceLocked(axisConnection.axis)));
      const hasRotatableHoleConnection = axisConnection?.connectorPort.type === 'hole';
      const offsetTitle = document.getElementById('qpAxisOffsetTitle');
      if (offsetTitle) offsetTitle.textContent = axisConnection?.connectorPort.type === 'slot'
        ? 'Deslizar conector a presión por el eje'
        : 'Desplazar por el eje';
      document.getElementById('qpAxisRotationControls')?.classList.toggle('hidden', !hasRotatableHoleConnection);
      const rotateButton = document.getElementById('btnRotateConnectedConnector');
      if (rotateButton) {
        rotateButton.disabled = jointControlsLocked;
        rotateButton.classList.toggle('hidden', !hasRotatableHoleConnection);
      }

      const varSection = document.getElementById('qpVariantSection');
      const varSelect = document.getElementById('qpVariantSelect');
      const compatible = state.partsCatalog.filter(p => part && p.category === part.category);
      if (compatible.length > 1 && !hasConnectedAxis) {
        varSection.classList.remove('hidden');
        document.getElementById('qpVariantLabel').textContent =
          part.category === 'Ejes' ? 'Cambiar longitud de varilla:' : 'Cambiar tipo de pieza:';
        varSelect.innerHTML = compatible.map(c =>
          `<option value="${escapeModelCheckText(c.id)}" ${c.id === inst.partId ? 'selected' : ''}>${escapeModelCheckText(c.name)}</option>`
        ).join('');
      } else {
        varSection.classList.add('hidden');
      }

      document.getElementById('qpStandardRotationSection')?.classList.toggle('hidden', hasConnectedAxis);
      document.getElementById('qpJointRotationSection')?.classList.toggle('hidden', !hasConnectedAxis);
      document.getElementById('qpColorSection')?.classList.toggle('hidden', hasConnectedAxis);
      if (hasRotatableHoleConnection && !jointControlsLocked && state.transformMode !== 'rotate') showQuickJointRotationGizmo(inst, axisConnection);
      else disposeQuickJointRotationGizmo();
      pop.style.width = hasConnectedAxis ? 'min(18rem, calc(100vw - 1.5rem))' : '';
      pop.style.padding = hasConnectedAxis ? '0.65rem' : '';

      const swatchGrid = document.getElementById('qpColorSwatches');
      swatchGrid.innerHTML = KNEX_COLORS.map(c =>
        `<button data-qp-color="${c.hex}" class="w-5 h-5 rounded-full border border-white/30 hover:scale-110 transition cursor-pointer" style="background:${c.hex}" title="${c.name}"></button>`
      ).join('');

      pop.classList.remove('hidden');
      pop.style.left = '';
      pop.style.top = '';
    }

    function openCanvasContextMenu(clientX, clientY) {
      const menu = document.getElementById('canvasContextMenu');
      if (!menu) return;
      const isoLabel = document.getElementById('ctxIsolateLabel');
      if (isoLabel) isoLabel.textContent = state.isIsolatedMode ? 'Restaurar vista completa' : 'Aislar sub-ensamble';
      menu.classList.remove('hidden');
      const left = Math.min(window.innerWidth - 235, Math.max(10, clientX));
      const top = Math.min(window.innerHeight - 330, Math.max(55, clientY));
      menu.style.left = `${left}px`;
      menu.style.top = `${top}px`;
    }

    function toggleIsolateSubassembly() {
      if (state.isIsolatedMode) {
        state.sceneInstances.forEach(inst => {
          if (state.isolatedBackupVisibility.has(inst.uid)) {
            inst.mesh.visible = state.isolatedBackupVisibility.get(inst.uid);
          }
        });
        state.isolatedBackupVisibility.clear();
        state.isIsolatedMode = false;
        document.getElementById('isolateModeBanner')?.classList.add('hidden');
        syncInstancesWithLayers();
        showToast('Vista completa restaurada', 'info');
        return;
      }
      const members = getActiveSelectionMembers();
      if (members.length === 0) {
        showToast('Selecciona una pieza o sub-ensamble para aislar', 'warning');
        return;
      }
      const memberSet = new Set(members);
      state.isolatedBackupVisibility.clear();
      state.sceneInstances.forEach(inst => {
        state.isolatedBackupVisibility.set(inst.uid, inst.mesh.visible);
        inst.mesh.visible = memberSet.has(inst);
      });
      state.isIsolatedMode = true;
      document.getElementById('isolateModeBanner')?.classList.remove('hidden');
      fitCameraToModel();
      showToast('Sub-ensamble aislado', 'success');
    }

    function showSelectedPartSpecModal() {
      if (!state.selectedInstance) {
        showToast('Selecciona una pieza para ver su ficha técnica', 'warning');
        return;
      }
      const inst = state.selectedInstance;
      const part = state.partsCatalog.find(p => p.id === inst.partId);
      const body = document.getElementById('partSpecModalBody');
      if (!body || !part) return;
      body.innerHTML = `
        <div class="flex items-center gap-2.5 pb-2 border-b border-cad-border">
          <span class="w-4 h-4 rounded-full border border-white/30" style="background:${inst.colorHex}"></span>
          <span class="font-bold text-sm">${part.name}</span>
        </div>
        <div class="grid grid-cols-2 gap-2 text-[11px]">
          <div class="bg-cad-bg p-2 rounded-lg border border-cad-border"><span class="text-cad-muted block">Categoría</span><strong>${escapeModelCheckText(part.category)}</strong></div>
          <div class="bg-cad-bg p-2 rounded-lg border border-cad-border"><span class="text-cad-muted block">Puertos</span><strong>${(part.ports || []).length} conexiones</strong></div>
          <div class="bg-cad-bg p-2 rounded-lg border border-cad-border col-span-2 font-mono"><span class="text-cad-muted block">Coordenadas (mm)</span>X: ${inst.mesh.position.x.toFixed(1)} · Y: ${inst.mesh.position.y.toFixed(1)} · Z: ${inst.mesh.position.z.toFixed(1)}</div>
        </div>
      `;
      document.getElementById('partSpecModal').classList.remove('hidden');
    }

    renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());
    const workspaceContext = viewport.closest('main');
    workspaceContext?.addEventListener('contextmenu', (e) => e.preventDefault(), true);

    function finishFlexibleEndpointDrag() {
      const inst = flexEditor.instance;
      const wasMoved = flexEditor.moved;
      flexEditor.draggingIndex = -1;
      flexEditor.moved = false;
      orbitControls.enabled = true;
      renderer.domElement.style.cursor = state.transformMode === 'orbit' ? 'grab' : 'default';
      if (wasMoved && inst) {
        refreshFlexibleInstanceEdges(inst);
        pushHistorySnapshot();
        scheduleAutoSave();
      }
    }

    // Cierra el rectángulo de selección y el arrastre si el navegador los interrumpe
    function cancelPointerActions() {
      const wasMoved = dragState.isDragging && dragState.moved;
      if (flexEditor.draggingIndex >= 0) finishFlexibleEndpointDrag();
      if (dragState.isDragging) orbitControls.enabled = true;
      dragState.isDragging = false;
      dragState.instance = null;
      dragState.members = [];
      dragState.independent = false;
      dragState.independentReleased = false;
      dragState.pendingFlexConnection = null;
      marqueeState.active = false;
      document.getElementById('marqueeSelectionBox')?.classList.add('hidden');
      snapIndicatorRing.visible = false;
      snapConnectorLine.visible = false;
      if (wasMoved) {
        pushHistorySnapshot();
        scheduleAutoSave();
      }
    }
    window.addEventListener('pointercancel', cancelPointerActions);
    window.addEventListener('blur', cancelPointerActions);

    renderer.domElement.addEventListener('pointerdown', (e) => {
      state.altModifierPressed = e.altKey;
      if (e.button === 2) {
        if (joinMode.active) {
          e.preventDefault();
          return;
        }
        rightClickDownPos = { x: e.clientX, y: e.clientY };
        return;
      }
      if (e.button !== 0) return;

      hideCanvasOverlays();

      if (faceAlignState.active) {
        e.preventDefault();
        handleFaceAlignmentPick(e.clientX, e.clientY);
        return;
      }

      if (joinMode.active) {
        e.preventDefault();
        if (joinMode.awaitingPort && joinPortMarkersGroup.children.length) {
          const markerHit = pickJoinPortMarkerAt(e.clientX, e.clientY);
          if (markerHit) {
            if (markerHit.userData.joinPortOccupied) {
              showToast('Ese puerto ya está ocupado. Elige otro punto.', 'warning');
            } else {
              handleJoinMarkerPick(markerHit.userData.joinPortIndex);
            }
            return;
          }
        }
        handleJoinModePick(e.clientX, e.clientY);
        return;
      }

      if (flexEditor.active) {
        getPointerNDC(e.clientX, e.clientY);
        raycaster.setFromCamera(pointerNDC, activeCamera);
        const hits = raycaster.intersectObjects(flexEditor.handles, false);
        if (hits.length > 0) {
          const bendIndex = hits[0].object.userData.flexBendIndex;
          const inst = flexEditor.instance;
          flexEditor.draggingIndex = bendIndex;
          flexEditor.dragStartX = e.clientX;
          flexEditor.dragStartY = e.clientY;
          flexEditor.moved = false;
          const normal = new THREE.Vector3();
          activeCamera.getWorldDirection(normal);
          dragPlane.setFromNormalAndCoplanarPoint(normal, hits[0].object.position);
          const hitPoint = new THREE.Vector3();
          if (raycaster.ray.intersectPlane(dragPlane, hitPoint)) {
            flexEditor.dragOffset.copy(hits[0].object.position).sub(hitPoint);
          }
          orbitControls.enabled = false;
          renderer.domElement.style.cursor = 'grabbing';
          e.preventDefault();
          e.stopImmediatePropagation();
          return;
        }
        closeFlexibleEditor();
      }

      // Modo Editor de Puertos
      if (state.portEditor.active) {
        const part = state.partsCatalog.find(p => p.id === state.portEditor.partId);
        const targetInst = state.sceneInstances.find(i => i.partId === state.portEditor.partId);
        if (part && targetInst) {
          getPointerNDC(e.clientX, e.clientY);
          raycaster.setFromCamera(pointerNDC, activeCamera);
          const hits = raycaster.intersectObject(targetInst.mesh, true);
          if (hits.length > 0) {
            const hit = hits[0];
            targetInst.mesh.updateMatrixWorld(true);
            const localPos = targetInst.mesh.worldToLocal(hit.point.clone());
            const worldNormal = hit.face.normal.clone().transformDirection(targetInst.mesh.matrixWorld).normalize();
            const localDir = worldNormal.transformDirection(targetInst.mesh.matrixWorld.clone().invert()).normalize();
            part.ports = part.ports || [];
            part.ports.push({ type: state.portEditor.selectedType, pos: localPos.toArray(), dir: localDir.toArray() });
            renderPortEditorMarkers(targetInst);
            if (!part.isPreloaded) db.savePart(part);
            showToast(`Puerto ${state.portEditor.selectedType} añadido`, 'success');
          }
        }
        return;
      }

      if (state.spaceKeyPressed || state.transformMode === 'orbit' || transformControls.dragging) return;

      state.inspectorOpen = false;
      const hitInst = pickInstanceAt(e.clientX, e.clientY);
      if (hitInst) {
        selectInstance(hitInst, e.shiftKey);
        if (state.transformMode === 'drag' && !isInstanceLocked(hitInst)) {
          dragState.isDragging = true;
          dragState.instance = hitInst;
          dragState.independent = e.altKey;
          dragState.independentReleased = false;
          dragState.members = e.altKey
            ? [hitInst]
            : (gizmoConnectedMembers.includes(hitInst)
                ? gizmoConnectedMembers
                : getConnectedAssemblyMembers(hitInst, getActiveSelectionMembers()));
          dragState.startScreenX = e.clientX;
          dragState.startScreenY = e.clientY;
          dragState.moved = false;
          dragState.pendingFlexConnection = null;
          orbitControls.enabled = false;

          const viewDir = new THREE.Vector3();
          activeCamera.getWorldDirection(viewDir);
          if (Math.abs(viewDir.y) > 0.35) {
            dragPlane.setFromNormalAndCoplanarPoint(new THREE.Vector3(0, 1, 0), hitInst.mesh.position);
          } else {
            dragPlane.setFromNormalAndCoplanarPoint(viewDir.negate(), hitInst.mesh.position);
          }
          getPointerNDC(e.clientX, e.clientY);
          raycaster.setFromCamera(pointerNDC, activeCamera);
          const intersectPt = new THREE.Vector3();
          if (raycaster.ray.intersectPlane(dragPlane, intersectPt)) {
            dragState.offset.copy(hitInst.mesh.position).sub(intersectPt);
          }
        }
      } else {
        if (!e.shiftKey) selectInstance(null);
        marqueeState.active = true;
        marqueeState.startX = e.clientX;
        marqueeState.startY = e.clientY;
        const boxEl = document.getElementById('marqueeSelectionBox');
        if (boxEl) {
          boxEl.style.left = `${e.clientX}px`;
          boxEl.style.top = `${e.clientY}px`;
          boxEl.style.width = '0px';
          boxEl.style.height = '0px';
          boxEl.classList.remove('hidden');
        }
      }
    });

    window.addEventListener('pointermove', (e) => {
      state.altModifierPressed = e.altKey;
      if (joinMode.active) {
        const rect = renderer.domElement.getBoundingClientRect();
        if (joinMode.awaitingPort && e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom) {
          const markerHit = pickJoinPortMarkerAt(e.clientX, e.clientY);
          renderer.domElement.style.cursor = markerHit && !markerHit.userData.joinPortOccupied ? 'pointer' : 'default';
        } else {
          renderer.domElement.style.cursor = joinMode.awaitingPort ? 'default' : 'crosshair';
        }
      }
      // Si el botón ya no está presionado, se perdió el "soltar": terminar la acción
      if ((marqueeState.active || dragState.isDragging || flexEditor.draggingIndex >= 0) && !(e.buttons & 1)) {
        cancelPointerActions();
        return;
      }
      if (flexEditor.draggingIndex >= 0 && flexEditor.instance) {
        if (Math.hypot(e.clientX - flexEditor.dragStartX, e.clientY - flexEditor.dragStartY) > 3) flexEditor.moved = true;
        getPointerNDC(e.clientX, e.clientY);
        raycaster.setFromCamera(pointerNDC, activeCamera);
        const hitPoint = new THREE.Vector3();
        if (!raycaster.ray.intersectPlane(dragPlane, hitPoint)) return;

        const inst = flexEditor.instance;
        const bendIndex = flexEditor.draggingIndex;
        const targetWorld = hitPoint.add(flexEditor.dragOffset);
        const localTarget = inst.mesh.worldToLocal(targetWorld.clone());
        const info = createFlexibleCurveInfo(inst);
        const offset = localTarget.sub(info.baseControlPoints[bendIndex]);
        offset.setComponent(inst.flexAxisIndex, 0);
        const maxOffset = Math.max(2, inst.flexBaseGeometry.boundingBox.getSize(new THREE.Vector3()).getComponent(inst.flexAxisIndex) * 0.46);
        if (offset.length() > maxOffset) offset.setLength(maxOffset);
        inst.flexCurveBends = offset.toArray();
        inst.flexIgnoreAutoSag = false;
        deformFlexibleInstance(inst, false);
        updateFlexibleHandles(inst);
        updateInspectorUI();
        updateSceneNotesPositions();
        return;
      }
      if (dragState.isDragging && dragState.instance) {
        if (Math.hypot(e.clientX - dragState.startScreenX, e.clientY - dragState.startScreenY) > 3) {
          dragState.moved = true;
        }
        if (e.altKey && !dragState.independent) {
          dragState.independent = true;
          dragState.members = [dragState.instance];
        }
        if (dragState.independent && dragState.moved && !dragState.independentReleased) {
          dragState.members = [dragState.instance];
          releaseHingeAttachmentsForMoved(dragState.members, true);
          dragState.independentReleased = true;
        }
        getPointerNDC(e.clientX, e.clientY);
        raycaster.setFromCamera(pointerNDC, activeCamera);
        const intersectPt = new THREE.Vector3();
        if (raycaster.ray.intersectPlane(dragPlane, intersectPt)) {
          const rawPos = intersectPt.add(dragState.offset);
          if (state.moveStep > 0) {
            rawPos.x = Math.round(rawPos.x / state.moveStep) * state.moveStep;
            rawPos.z = Math.round(rawPos.z / state.moveStep) * state.moveStep;
          }
          const prevPos = dragState.instance.mesh.position.clone();
          const prevQuat = dragState.instance.mesh.quaternion.clone();
          const finalPos = (!e.altKey && state.portSnapEnabled)
            ? evaluateAndApplyKnexSnap(dragState.instance, rawPos)
            : rawPos;

          const deltaPos = finalPos.clone().sub(prevPos);
          const deltaQuat = dragState.instance.mesh.quaternion.clone().multiply(prevQuat.clone().invert());
          const members = dragState.members.length ? dragState.members : [dragState.instance];

          members.forEach(m => {
            if (m === dragState.instance) {
              m.mesh.position.copy(finalPos);
            } else {
              m.mesh.position.sub(prevPos).applyQuaternion(deltaQuat).add(finalPos);
              m.mesh.quaternion.premultiply(deltaQuat);
            }
          });
          releaseHingeAttachmentsForMoved(members);
          updateHingeAttachmentsForMoved(members);
          updateInspectorUI();
          updateSceneNotesPositions();
        }
        return;
      }

      if (marqueeState.active) {
        const boxEl = document.getElementById('marqueeSelectionBox');
        if (boxEl) {
          const x = Math.min(marqueeState.startX, e.clientX);
          const y = Math.min(marqueeState.startY, e.clientY);
          const w = Math.abs(e.clientX - marqueeState.startX);
          const h = Math.abs(e.clientY - marqueeState.startY);
          boxEl.style.left = `${x}px`;
          boxEl.style.top = `${y}px`;
          boxEl.style.width = `${w}px`;
          boxEl.style.height = `${h}px`;
        }
      }
    });

    window.addEventListener('pointerup', (e) => {
      if (flexEditor.draggingIndex >= 0) {
        finishFlexibleEndpointDrag();
        return;
      }
      if (e.button === 2 && rightClickDownPos) {
        const movedDist = Math.hypot(e.clientX - rightClickDownPos.x, e.clientY - rightClickDownPos.y);
        rightClickDownPos = null;
        if (joinMode.active) return;
        if (movedDist < 5) {
          const hitInst = pickInstanceAt(e.clientX, e.clientY);
          if (hitInst) selectInstance(hitInst, false);
          openCanvasContextMenu(e.clientX, e.clientY);
        }
        return;
      }

      if (dragState.isDragging) {
        const wasMoved = dragState.moved;
        const flexConnection = dragState.pendingFlexConnection;
        dragState.isDragging = false;
        dragState.instance = null;
        dragState.members = [];
        dragState.independent = false;
        dragState.independentReleased = false;
        dragState.pendingFlexConnection = null;
        orbitControls.enabled = true;
        snapIndicatorRing.visible = false;
        snapConnectorLine.visible = false;
        if (wasMoved && flexConnection) commitFlexibleConnection(flexConnection);
        if (wasMoved) {
          refreshAllFlexibleInstanceEdges();
          pushHistorySnapshot();
          scheduleAutoSave();
        }
      }

      if (marqueeState.active) {
        marqueeState.active = false;
        const boxEl = document.getElementById('marqueeSelectionBox');
        boxEl?.classList.add('hidden');
        const minX = Math.min(marqueeState.startX, e.clientX);
        const maxX = Math.max(marqueeState.startX, e.clientX);
        const minY = Math.min(marqueeState.startY, e.clientY);
        const maxY = Math.max(marqueeState.startY, e.clientY);

        if (maxX - minX > 6 && maxY - minY > 6) {
          const rect = renderer.domElement.getBoundingClientRect();
          const picked = [];
          state.sceneInstances.forEach(inst => {
            if (!inst.mesh || !inst.mesh.visible || isInstanceLocked(inst)) return;
            const proj = inst.mesh.position.clone().project(activeCamera);
            const sx = ((proj.x + 1) / 2) * rect.width + rect.left;
            const sy = ((-proj.y + 1) / 2) * rect.height + rect.top;
            if (sx >= minX && sx <= maxX && sy >= minY && sy <= maxY) {
              picked.push(inst);
            }
          });
          if (picked.length > 0) {
            const selection = e.shiftKey
              ? Array.from(new Set([...state.multiSelectedInstances, ...picked]))
              : picked;
            const active = picked[picked.length - 1];
            state.multiSelectedInstances = selection.filter(inst => inst !== active);
            selectInstance(active, true);
            showToast(`${state.multiSelectedInstances.length} piezas seleccionadas`, 'info');
          }
        }
      }
    });

    renderer.domElement.addEventListener('dblclick', (e) => {
      if (faceAlignState.active || joinMode.active) return;
      const hitInst = pickInstanceAt(e.clientX, e.clientY);
      if (!hitInst) return;
      state.inspectorOpen = false;
      selectInstance(hitInst, false);
      hideCanvasOverlays();
      openQuickPiecePopover(hitInst);
    });

    // =========================================================================
    // 11. CAPAS, NOTAS, HISTORIAL (UNDO/REDO) Y BOM
    // =========================================================================
    function updateHiddenPiecesButton() {
      const button = document.getElementById('btnShowHiddenPieces');
      if (!button) return;
      const count = state.hiddenInstanceUids.size;
      button.style.display = count === 0 ? 'none' : 'flex';
      button.title = `Mostrar todas las piezas ocultas (${count})`;
      button.setAttribute('aria-label', `Mostrar todas las piezas ocultas (${count})`);
      const badge = document.getElementById('hiddenPiecesCountBadge');
      if (badge) {
        badge.textContent = String(count);
        badge.classList.toggle('hidden', count === 0);
      }
    }

    function syncInstancesWithLayers() {
      const validIds = new Set(state.layers.map(l => l.id));
      state.sceneInstances.forEach((inst, idx) => {
        if (!inst.layerId || !validIds.has(inst.layerId)) {
          inst.layerId = inst.groupId && validIds.has(inst.groupId) ? inst.groupId : 'layer_default';
        }
        const layer = state.layers.find(l => l.id === inst.layerId);
        const layerVis = layer ? layer.visible : true;
        const manualVis = state.manualStepIndex === null || idx <= state.manualStepIndex;
        const vis = layerVis && manualVis && !state.hiddenInstanceUids.has(inst.uid);
        if (inst.mesh) inst.mesh.visible = vis;
      });
      if (state.selectedInstance) {
        const selLayer = state.layers.find(l => l.id === (state.selectedInstance.layerId || 'layer_default'));
        if ((selLayer && (!selLayer.visible || selLayer.locked)) || !state.selectedInstance.mesh.visible) {
          selectInstance(null);
        }
      }
      updateHiddenPiecesButton();
    }

    function renderLayersMenu() {
      const container = document.getElementById('layersListContainer');
      if (!container) return;
      container.innerHTML = state.layers.map(layer => {
        const safeLayerId = escapeModelCheckText(layer.id);
        const safeLayerName = escapeModelCheckText(layer.name);
        const count = state.sceneInstances.filter(i => (i.layerId || 'layer_default') === layer.id).length;
        const isActive = state.activeLayerId === layer.id;
        return `
          <div class="flex items-center justify-between px-2 py-1.5 rounded-lg border ${isActive ? 'border-[#567DF6] bg-[#567DF6]/10' : 'border-cad-border bg-cad-bg/50'}">
            <button data-select-layer="${safeLayerId}" class="flex-1 text-left truncate font-medium text-cad-text cursor-pointer">
              ${safeLayerName} <span class="text-[10px] font-mono text-cad-muted">(${count})</span>
            </button>
            <div class="flex items-center gap-1">
              <button data-toggle-layer-vis="${safeLayerId}" class="px-1.5 py-0.5 rounded hover:bg-cad-surface text-xs cursor-pointer" title="Mostrar/Ocultar">${layer.visible ? '👁️' : '🚫'}</button>
              <button data-toggle-layer-lock="${safeLayerId}" class="px-1.5 py-0.5 rounded hover:bg-cad-surface text-xs cursor-pointer" title="Bloquear/Desbloquear">${layer.locked ? '🔒' : '🔓'}</button>
            </div>
          </div>
        `;
      }).join('');
    }

    function updateSceneNotesPositions() {
      const layer = document.getElementById('sceneNotesLayer');
      if (!layer) return;
      if (state.sceneNotes.length === 0) {
        if (layer.childElementCount) layer.replaceChildren();
        layer.dataset.noteIds = '';
        return;
      }
      const noteIds = state.sceneNotes.map(note => String(note.id)).join('|');
      if (layer.dataset.noteIds !== noteIds) {
        layer.dataset.noteIds = noteIds;
        const rect = renderer.domElement.getBoundingClientRect();
        layer.innerHTML = state.sceneNotes.map(note => {
        const pos = new THREE.Vector3(...note.position).project(activeCamera);
        const x = ((pos.x + 1) / 2) * rect.width;
        const y = ((-pos.y + 1) / 2) * rect.height;
        return `
          <div style="left:${x}px; top:${y}px;" class="absolute -translate-x-1/2 -translate-y-full pointer-events-auto bg-[#FFE870] text-[#2F3644] px-2.5 py-1 rounded-lg shadow-lg border border-black/15 text-[11px] font-semibold flex items-center gap-1.5 max-w-[190px]">
            <span class="truncate">${escapeModelCheckText(note.text)}</span>
            <button data-del-note="${escapeModelCheckText(note.id)}" class="text-black/60 hover:text-[#ED6762] font-bold cursor-pointer">✕</button>
          </div>
        `;
        }).join('');
      }
      const rect = renderer.domElement.getBoundingClientRect();
      state.sceneNotes.forEach((note, index) => {
        const pos = new THREE.Vector3(...note.position).project(activeCamera);
        const x = ((pos.x + 1) / 2) * rect.width;
        const y = ((-pos.y + 1) / 2) * rect.height;
        const item = layer.children[index];
        item.style.left = '0';
        item.style.top = '0';
        item.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -100%)`;
        item.style.display = pos.z < -1 || pos.z > 1 ? 'none' : 'flex';
      });
    }

    function serializeSceneData() {
      return {
        name: state.activeModelName,
        updatedAt: Date.now(),
        layers: JSON.parse(JSON.stringify(state.layers)),
        notes: JSON.parse(JSON.stringify(state.sceneNotes)),
        manualSteps: JSON.parse(JSON.stringify(state.manualSteps)),
        hiddenInstanceUids: Array.from(state.hiddenInstanceUids),
        instances: state.sceneInstances.map(inst => ({
          uid: inst.uid,
          partId: inst.partId,
          orientationVersion: inst.orientationVersion,
          colorHex: inst.colorHex,
          layerId: inst.layerId,
          groupId: inst.groupId,
          mirrored: Boolean(inst.mirrored),
          position: inst.mesh.position.toArray(),
          initialPosition: inst.initialPosition.slice(),
          initialQuaternion: inst.initialQuaternion.slice(),
          quaternion: inst.mesh.quaternion.toArray(),
          ...(inst.isFlexible ? {
            flexBends: inst.flexBends.map(bend => bend.slice()),
            flexCurveBends: inst.flexCurveBends.slice(),
            flexIgnoreAutoSag: inst.flexIgnoreAutoSag,
            flexAnchors: JSON.parse(JSON.stringify(inst.flexAnchors))
          } : {}),
          ...(inst.isHinge ? {
            hingeAngle: inst.hingeAngle,
            hingeAttachments: JSON.parse(JSON.stringify(inst.hingeAttachments || []))
          } : {})
        }))
      };
    }

    async function loadSceneData(data, silent = false) {
      if (!data || typeof data !== 'object') throw new TypeError('Los datos del modelo no son válidos.');
      closeFlexibleEditor();
      state.isRestoringHistory = true;
      try {
        const restoredHiddenUids = new Set(Array.isArray(data.hiddenInstanceUids)
          ? data.hiddenInstanceUids.filter(uid => typeof uid === 'string')
          : []);
        state.sceneInstances.forEach(i => {
          scene.remove(i.mesh);
          disposeInstanceRenderResources(i);
        });
        state.sceneInstances = [];
        state.hiddenInstanceUids.clear();
        state.manualStepIndex = null;
        document.getElementById('manualStepHud')?.classList.add('hidden');
        selectInstance(null);
        state.layers = Array.isArray(data.layers) && data.layers.length > 0
          ? JSON.parse(JSON.stringify(data.layers))
          : [{ id: 'layer_default', name: 'Capa Base', visible: true, locked: false }];
        state.sceneNotes = Array.isArray(data.notes) ? JSON.parse(JSON.stringify(data.notes)) : [];
        state.manualSteps = Array.isArray(data.manualSteps) ? JSON.parse(JSON.stringify(data.manualSteps)) : [];
        for (const item of (Array.isArray(data.instances) ? data.instances : [])) {
          const part = state.partsCatalog.find(candidate => candidate.id === item.partId);
          const migrateLargeGear = item.partId === 'preloaded_yellow_large_gear' && Number(item.orientationVersion || 0) < 1;
          let position = Array.isArray(item.position) ? item.position.slice() : item.position;
          let initialPosition = Array.isArray(item.initialPosition) ? item.initialPosition.slice() : item.initialPosition;
          let quaternion = item.quaternion;
          let initialQuaternion = Array.isArray(item.initialQuaternion) ? item.initialQuaternion : [0, 0, 0, 1];
          if (migrateLargeGear && part) {
            const geometry = await getPartGeometry(part);
            geometry.computeBoundingBox();
            const flatBaseY = -geometry.boundingBox.min.y;
            const previousBaseY = initialPosition?.[1] ?? position?.[1] ?? flatBaseY;
            if (position) position[1] = flatBaseY + (position[1] - previousBaseY);
            if (initialPosition) initialPosition[1] = flatBaseY;
            quaternion = part.defaultQuaternion || [0, 0, 0, 1];
            initialQuaternion = quaternion.slice();
          }
          await addPartInstanceToScene(item.partId, {
            uid: item.uid, colorHex: item.colorHex, layerId: item.layerId, groupId: item.groupId, mirrored: item.mirrored,
            orientationVersion: part?.orientationVersion || item.orientationVersion || 0,
            position, initialPosition,
            initialQuaternion,
            quaternion,
            flexBend: item.flexBend, flexBends: item.flexBends,
            flexCurveBends: item.flexCurveBends, flexIgnoreAutoSag: item.flexIgnoreAutoSag,
            flexAnchors: item.flexAnchors, hingeAngle: item.hingeAngle,
            hingeAttachments: item.hingeAttachments, silent: true
          });
        }
        state.sceneInstances.forEach(inst => {
          if (restoredHiddenUids.has(inst.uid)) state.hiddenInstanceUids.add(inst.uid);
        });
        state.sceneInstances.filter(inst => inst.isHinge).forEach(updateHingeAttachments);
        syncInstancesWithLayers();
        renderLayersMenu();
        updateSceneNotesPositions();
        updateSceneCountBadge();
        if (!silent) scheduleAutoSave();
      } finally {
        state.isRestoringHistory = false;
      }
    }

    function pushHistorySnapshot() {
      if (state.isRestoringHistory) return;
      const snap = JSON.stringify(serializeSceneData());
      if (state.historyIndex >= 0 && state.historyStack[state.historyIndex] === snap) return;
      state.historyStack = state.historyStack.slice(0, state.historyIndex + 1);
      state.historyStack.push(snap);
      if (state.historyStack.length > 40) state.historyStack.shift();
      state.historyIndex = state.historyStack.length - 1;
      updateUndoRedoButtons();
    }

    function updateUndoRedoButtons() {
      const btnUndo = document.getElementById('btnUndo');
      const btnRedo = document.getElementById('btnRedo');
      if (btnUndo) btnUndo.disabled = state.historyIndex <= 0;
      if (btnRedo) btnRedo.disabled = state.historyIndex >= state.historyStack.length - 1;
    }

    async function undoAction() {
      if (state.historyIndex <= 0) return;
      state.historyIndex--;
      updateUndoRedoButtons();
      await loadSceneData(JSON.parse(state.historyStack[state.historyIndex]));
      showToast('Deshacer', 'info');
    }

    async function redoAction() {
      if (state.historyIndex >= state.historyStack.length - 1) return;
      state.historyIndex++;
      updateUndoRedoButtons();
      await loadSceneData(JSON.parse(state.historyStack[state.historyIndex]));
      showToast('Rehacer', 'info');
    }

    // =========================================================================
    // 12. RENDERIZADO DEL CATÁLOGO (CON AGRUPACIÓN POR CATEGORÍA EN "TODAS")
    // =========================================================================
    function renderCatalogUI() {
      const container = document.getElementById('partsCatalogList');
      if (!container) return;

      const q = state.searchQuery.trim().toLowerCase();
      const filtered = state.partsCatalog.filter(p => {
        const matchCat = state.filterCategory === 'ALL' || p.category === state.filterCategory;
        const matchQuery = !q || p.name.toLowerCase().includes(q) || p.category.toLowerCase().includes(q);
        return matchCat && matchQuery;
      });

      if (filtered.length === 0) {
        container.innerHTML = `<div class="text-center py-8 text-xs text-cad-muted">No se encontraron piezas con ese filtro.</div>`;
        return;
      }

      const renderCard = (part) => {
        const portCount = (part.ports || []).length;
        const safeId = escapeModelCheckText(part.id);
        const safeName = escapeModelCheckText(part.name);
        const safeCategory = escapeModelCheckText(part.category);
        return `
          <div class="group p-2.5 rounded-xl bg-cad-bg/70 hover:bg-cad-surface border border-cad-border hover:border-[#567DF6] transition flex items-center justify-between gap-2">
            <button data-add-part="${safeId}" class="flex items-center gap-2.5 flex-1 text-left min-w-0 cursor-pointer">
              <div class="w-11 h-11 rounded-lg bg-slate-300 dark:bg-[#1e2430] border border-cad-border flex items-center justify-center shrink-0 overflow-hidden">
                <canvas data-part-preview="${safeId}" width="88" height="88" class="w-11 h-11 bg-slate-300 dark:bg-[#1e2430]" aria-label="Vista previa de ${safeName}"></canvas>
              </div>
              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-1.5">
                  <span class="font-semibold text-xs text-cad-text truncate">${safeName}</span>
                  ${part.isFlexible ? '<span class="px-1.5 py-0.2 rounded bg-[#13D18D]/15 text-[#13D18D] text-[9px] font-mono font-bold shrink-0">FLEXIBLE</span>' : ''}
                </div>
                <div class="text-[11px] text-cad-muted truncate">
                  ${safeCategory} · <span class="text-[#13D18D] font-medium">${portCount} ${portCount === 1 ? 'puerto' : 'puertos'}</span>
                </div>
              </div>
            </button>
            <button data-edit-ports="${safeId}" class="p-1.5 rounded-lg bg-cad-panel hover:bg-[#567DF6] text-cad-muted hover:text-white border border-cad-border transition shrink-0 cursor-pointer" title="Calibrar puertos de conexión">
              <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M12 2v4m0 12v4M2 12h4m12 0h4"/></svg>
            </button>
          </div>
        `;
      };

      if (state.filterCategory === 'ALL') {
        const categoryOrder = ['Conectores', 'Ejes', 'Ruedas / Engranajes', 'Otros'];
        const groupedHtml = categoryOrder.map(cat => {
          const items = filtered.filter(p => p.category === cat);
          if (items.length === 0) return '';
          return `
            <div class="space-y-1.5 pt-1">
              <div class="flex items-center justify-between px-1">
                <span class="text-[10px] font-bold uppercase tracking-wider text-cad-muted">${cat}</span>
                <span class="text-[10px] font-mono text-cad-muted">${items.length}</span>
              </div>
              ${items.map(renderCard).join('')}
            </div>
          `;
        }).join('');
        container.innerHTML = groupedHtml;
      } else {
        container.innerHTML = filtered.map(renderCard).join('');
      }
      setupCatalogPreviews(container);
    }

    let catalogPreviewObserver = null;
    function setupCatalogPreviews(container) {
      catalogPreviewObserver?.disconnect();
      const canvases = container.querySelectorAll('canvas[data-part-preview]');
      if (!canvases.length) return;
      const drawVisible = async (canvas) => {
        if (canvas.dataset.previewLoaded === 'true' || canvas.dataset.previewLoading === 'true') return;
        canvas.dataset.previewLoading = 'true';
        const part = state.partsCatalog.find(p => p.id === canvas.dataset.partPreview);
        if (!part) return;
        try {
          const geometry = await getPartGeometry(part);
          drawPartPreview(canvas, geometry, part.colorHex, part.materialColors, part);
          canvas.dataset.previewLoaded = 'true';
        } catch (err) {
          console.warn('No se pudo generar la vista previa:', part.name, err);
          drawPartPreviewFallback(canvas, part.colorHex);
        } finally {
          delete canvas.dataset.previewLoading;
        }
      };

      if ('IntersectionObserver' in window) {
        catalogPreviewObserver = new IntersectionObserver(entries => {
          entries.forEach(entry => {
            if (!entry.isIntersecting) return;
            catalogPreviewObserver.unobserve(entry.target);
            drawVisible(entry.target);
          });
        }, { root: container, rootMargin: '80px' });
        canvases.forEach(canvas => catalogPreviewObserver.observe(canvas));
      } else {
        canvases.forEach(drawVisible);
      }
    }

    let catalogPreviewRenderer = null;
    let catalogPreviewScene = null;
    let catalogPreviewCamera = null;
    function ensureCatalogPreviewRenderer() {
      if (catalogPreviewRenderer) return;
      catalogPreviewRenderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
      catalogPreviewRenderer.setPixelRatio(1);
      catalogPreviewRenderer.setSize(88, 88, false);
      catalogPreviewRenderer.shadowMap.enabled = false;
      catalogPreviewScene = new THREE.Scene();
      catalogPreviewScene.add(new THREE.AmbientLight(0xffffff, 0.72));
      const keyLight = new THREE.DirectionalLight(0xffffff, 0.95);
      keyLight.position.set(140, 240, 160);
      catalogPreviewScene.add(keyLight);
      const fillLight = new THREE.DirectionalLight(0xa5b4fc, 0.35);
      fillLight.position.set(-160, 120, -140);
      catalogPreviewScene.add(fillLight);
      catalogPreviewCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 4000);
    }

    function drawPartPreview(canvas, geometry, colorHex, materialColors = null, part = null) {
      ensureCatalogPreviewRenderer();
      catalogPreviewScene.background = new THREE.Color(state.theme === 'dark' ? 0x1e2430 : 0xcbd5e1);
      const mesh = part?.isHinge
        ? createHingeMesh(geometry, colorHex || '#567DF6', part, 0)
        : createPartMesh(geometry, colorHex || '#567DF6', materialColors);
      catalogPreviewScene.add(mesh);
      geometry.computeBoundingSphere();
      const center = geometry.boundingSphere.center;
      const radius = Math.max(geometry.boundingSphere.radius, 1);
      const direction = new THREE.Vector3(0.72, 0.62, 0.72).normalize();
      catalogPreviewCamera.position.copy(center).addScaledVector(direction, radius * 4);
      catalogPreviewCamera.up.set(0, 1, 0);
      catalogPreviewCamera.lookAt(center);
      const halfSize = radius * 1.25;
      catalogPreviewCamera.left = -halfSize;
      catalogPreviewCamera.right = halfSize;
      catalogPreviewCamera.top = halfSize;
      catalogPreviewCamera.bottom = -halfSize;
      catalogPreviewCamera.near = Math.max(0.1, radius * 0.01);
      catalogPreviewCamera.far = radius * 10 + 10;
      catalogPreviewCamera.updateProjectionMatrix();
      catalogPreviewRenderer.render(catalogPreviewScene, catalogPreviewCamera);
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(catalogPreviewRenderer.domElement, 0, 0, canvas.width, canvas.height);
      }
      catalogPreviewScene.remove(mesh);
      getMeshMaterials(mesh).forEach(material => material.dispose());
      mesh.traverse(node => {
        if (node.name === 'partEdges') {
          node.geometry.dispose();
          node.material.dispose();
        }
      });
    }

    function refreshCatalogPreviews() {
      document.querySelectorAll('#partsCatalogList canvas[data-part-preview][data-preview-loaded="true"]')
        .forEach(async canvas => {
          if (canvas.dataset.previewRefreshing === 'true') return;
          const part = state.partsCatalog.find(item => item.id === canvas.dataset.partPreview);
          if (!part) return;
          canvas.dataset.previewRefreshing = 'true';
          try {
            const geometry = await getPartGeometry(part);
            drawPartPreview(canvas, geometry, part.colorHex, part.materialColors, part);
          } catch (error) {
            drawPartPreviewFallback(canvas, part.colorHex);
          } finally {
            delete canvas.dataset.previewRefreshing;
          }
        });
    }

    function drawPartPreviewFallback(canvas, colorHex) {
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = colorHex || '#94a3b8';
      ctx.beginPath();
      ctx.arc(canvas.width / 2, canvas.height / 2, canvas.width * 0.22, 0, Math.PI * 2);
      ctx.fill();
    }

    // =========================================================================
    // 13. EDITOR DE PUERTOS, INSPECTOR Y CONTROLES DE UI
    // =========================================================================
    function renderPortEditorMarkers(targetInst) {
      const group = state.portEditor.markersGroup;
      while (group.children.length > 0) group.remove(group.children[0]);
      if (!targetInst || !targetInst.mesh) return;
      targetInst.mesh.updateMatrixWorld(true);
      const ports = getInstanceWorldPorts(targetInst);
      document.getElementById('portCountBadge').textContent = `${ports.length} puertos`;
      const colorMap = { slot: 0x13D18D, hole: 0x567DF6, clip: 0xF59E0B };
      ports.forEach(p => {
        const sphere = new THREE.Mesh(
          new THREE.SphereGeometry(1.5, 16, 16),
          new THREE.MeshBasicMaterial({ color: colorMap[p.type] || 0x13D18D, depthTest: false })
        );
        sphere.position.copy(p.worldPos);
        const arrow = new THREE.ArrowHelper(p.worldDir, p.worldPos, 7, colorMap[p.type] || 0x13D18D, 2.5, 1.8);
        group.add(sphere);
        group.add(arrow);
      });
    }

    async function enterPortEditor(partId) {
      const part = state.partsCatalog.find(p => p.id === partId);
      if (!part) return;
      let targetInst = (state.selectedInstance && state.selectedInstance.partId === partId)
        ? state.selectedInstance
        : state.sceneInstances.find(i => i.partId === partId);
      if (!targetInst) {
        targetInst = await addPartInstanceToScene(partId);
      }
      selectInstance(targetInst);
      fitCameraToModel();
      state.portEditor.active = true;
      state.portEditor.partId = partId;
      document.getElementById('portEditorPartTitle').textContent = part.name;
      document.getElementById('portEditorBanner').classList.remove('hidden');
      renderPortEditorMarkers(targetInst);
    }

    function exitPortEditor() {
      state.portEditor.active = false;
      state.portEditor.partId = null;
      const group = state.portEditor.markersGroup;
      while (group.children.length > 0) group.remove(group.children[0]);
      document.getElementById('portEditorBanner').classList.add('hidden');
      renderCatalogUI();
    }

    function updateInspectorUI() {
      const insp = document.getElementById('selectionInspector');
      if (!insp) return;
      const flexButton = document.getElementById('btnEditFlexibleRod');
      const flexResetButton = document.getElementById('btnResetFlexibleRod');
      const hingeControls = document.getElementById('hingeControls');
      if (!state.selectedInstance || !state.selectedInstance.mesh || !state.selectedInstance.mesh.position) {
        insp.classList.add('hidden');
        flexButton?.classList.add('hidden');
        flexResetButton?.classList.add('hidden');
        hingeControls?.classList.add('hidden');
        return;
      }
      insp.classList.toggle('hidden', !state.inspectorOpen);
      const inst = state.selectedInstance;
      flexButton?.classList.toggle('hidden', !state.inspectorOpen || !inst.isFlexible);
      flexResetButton?.classList.toggle('hidden', !state.inspectorOpen || !inst.isFlexible);
      hingeControls?.classList.toggle('hidden', !state.inspectorOpen || !inst.isHinge);
      const hingeSlider = document.getElementById('hingeAngleSlider');
      const hingeLabel = document.getElementById('hingeAngleLabel');
      if (hingeSlider && inst.isHinge) hingeSlider.value = String(Math.round(inst.hingeAngle || 0));
      if (hingeLabel && inst.isHinge) hingeLabel.textContent = `${Math.round(inst.hingeAngle || 0)}°`;
      if (flexButton) flexButton.textContent = flexEditor.active && flexEditor.instance === inst ? 'Ocultar controles' : 'Editar curvatura';
      const part = state.partsCatalog.find(p => p.id === inst.partId);
      const members = getActiveSelectionMembers();
      document.getElementById('inspColorDot').style.backgroundColor = inst.colorHex;
      document.getElementById('inspPartName').textContent = members.length > 1
        ? `${part ? part.name : 'Pieza'} (+${members.length - 1})`
        : (part ? part.name : 'Pieza');
      const pos = inst.mesh.position;
      document.getElementById('inspPosX').textContent = Number(pos.x || 0).toFixed(1);
      document.getElementById('inspPosY').textContent = Number(pos.y || 0).toFixed(1);
      document.getElementById('inspPosZ').textContent = Number(pos.z || 0).toFixed(1);

      const quickColors = document.getElementById('inspQuickColors');
      if (quickColors && quickColors.children.length === 0) {
        quickColors.innerHTML = KNEX_COLORS.slice(0, 7).map(c =>
          `<button data-insp-color="${c.hex}" class="w-4 h-4 rounded-full border border-white/30 hover:scale-110 transition cursor-pointer" style="background:${c.hex}" title="${c.name}"></button>`
        ).join('');
      }
    }

    function updateSceneCountBadge() {
      const el = document.getElementById('sceneCountLabel');
      if (el) el.textContent = String(state.sceneInstances.reduce((total, inst) =>
        total + getCountableComponents(inst).reduce((count, component) => count + component.qty, 0), 0
      ));
    }

    function setStatus(msg) {
      const el = document.getElementById('statusMessage');
      if (el) el.textContent = msg;
    }

    function showToast(msg, type = 'info') {
      const container = document.getElementById('toastContainer');
      if (!container) return;
      const colors = {
        success: 'bg-[#13D18D] text-[#2F3644]',
        warning: 'bg-[#FFE870] text-[#2F3644]',
        error: 'bg-[#ED6762] text-white',
        info: 'bg-cad-panel text-cad-text border border-cad-border'
      };
      const el = document.createElement('div');
      el.className = `px-3.5 py-1.5 rounded-xl text-xs font-semibold shadow-xl transition-opacity duration-300 ${colors[type] || colors.info}`;
      el.textContent = msg;
      container.appendChild(el);
      setTimeout(() => {
        el.style.opacity = '0';
        setTimeout(() => el.remove(), 300);
      }, 2200);
    }

    function applyTheme(themeName) {
      state.theme = themeName;
      localStorage.setItem('knex_studio_theme', themeName);
      const htmlEl = document.documentElement;
      const iconSun = document.getElementById('iconSun');
      const iconMoon = document.getElementById('iconMoon');
      if (themeName === 'dark') {
        htmlEl.classList.add('dark');
        scene.background = new THREE.Color(0x232833);
        iconSun?.classList.remove('hidden');
        iconMoon?.classList.add('hidden');
      } else {
        htmlEl.classList.remove('dark');
        scene.background = new THREE.Color(0xf8fafc);
        iconSun?.classList.add('hidden');
        iconMoon?.classList.remove('hidden');
      }
      rebuildSceneGrid();
      refreshCatalogPreviews();
    }

    function toggleCatalogSidebar() {
      const sidebar = document.getElementById('leftSidebar');
      sidebar?.classList.toggle('hidden');
      setTimeout(onWindowResize, 50);
    }

    function initSidebarResizer() {
      const sidebar = document.getElementById('leftSidebar');
      const handle = document.getElementById('sidebarResizeHandle');
      if (!sidebar || !handle) return;

      const minWidth = 240;
      const maxWidth = () => Math.max(minWidth, Math.min(520, window.innerWidth * 0.5));
      const clampWidth = width => THREE.MathUtils.clamp(width, minWidth, maxWidth());
      const savedWidth = Number(localStorage.getItem('knex_studio_sidebar_width'));
      const initialWidth = Number.isFinite(savedWidth) && savedWidth >= minWidth
        ? savedWidth
        : (sidebar.getBoundingClientRect().width || 320);
      let activePointerId = null;
      let startX = 0;
      let startWidth = initialWidth;

      const applyWidth = (width, persist = false) => {
        const nextWidth = clampWidth(width);
        sidebar.style.setProperty('--catalog-sidebar-width', `${nextWidth}px`);
        handle.setAttribute('aria-valuenow', String(Math.round(nextWidth)));
        handle.setAttribute('aria-valuemax', String(Math.round(maxWidth())));
        if (persist) localStorage.setItem('knex_studio_sidebar_width', String(Math.round(nextWidth)));
        return nextWidth;
      };
      const resizeAndRefit = () => {
        onWindowResize(true);
        if (state.currentView === 'ISO' && activeCamera.isOrthographicCamera) fitCameraToModel();
      };

      applyWidth(initialWidth);
      handle.addEventListener('pointerdown', event => {
        if (event.button !== 0) return;
        event.preventDefault();
        activePointerId = event.pointerId;
        startX = event.clientX;
        startWidth = sidebar.getBoundingClientRect().width;
        sidebar.classList.add('is-resizing');
        document.body.classList.add('sidebar-resizing');
        handle.setPointerCapture?.(event.pointerId);
      });
      window.addEventListener('pointermove', event => {
        if (event.pointerId !== activePointerId) return;
        applyWidth(startWidth + event.clientX - startX);
        onWindowResize(true);
      });
      const finishResize = event => {
        if (event.pointerId !== activePointerId) return;
        activePointerId = null;
        sidebar.classList.remove('is-resizing');
        document.body.classList.remove('sidebar-resizing');
        applyWidth(sidebar.getBoundingClientRect().width, true);
        resizeAndRefit();
      };
      window.addEventListener('pointerup', finishResize);
      window.addEventListener('pointercancel', finishResize);
      handle.addEventListener('keydown', event => {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault();
          applyWidth(sidebar.getBoundingClientRect().width + (event.key === 'ArrowRight' ? 16 : -16), true);
          resizeAndRefit();
        } else if (event.key === 'Home') {
          event.preventDefault();
          applyWidth(320, true);
          resizeAndRefit();
        }
      });
    }

    function togglePresentation(forceExit = false) {
      const header = document.getElementById('mainStudioHeader');
      const sidebar = document.getElementById('leftSidebar');
      const exitBtn = document.getElementById('btnExitPresentation');
      if (forceExit || !header.classList.contains('hidden')) {
        if (forceExit) {
          header.classList.remove('hidden');
          sidebar.classList.remove('hidden');
          exitBtn.classList.add('hidden');
        } else {
          header.classList.add('hidden');
          sidebar.classList.add('hidden');
          exitBtn.classList.remove('hidden');
        }
        setTimeout(onWindowResize, 50);
      }
    }

    // =========================================================================
    // 14. PANTALLA DE INICIO (LOBBY) Y AUTOGUARDADO DE MODELOS
    // =========================================================================
    function captureWorkspaceThumbnail() {
      try {
        if (!state.sceneInstances || state.sceneInstances.length === 0) return null;
        const w = 420;
        const h = 230;
        const thumbRenderer = getAuxiliaryRenderer(w, h);

        const prevBg = scene.background;
        const prevGridVis = gridHelper ? gridHelper.visible : true;
        const prevSubGridVis = subGridHelper ? subGridHelper.visible : true;
        const prevShadowVis = shadowPlane.visible;
        const prevGizmoVis = transformControls.visible;

        try {
        scene.background = new THREE.Color(state.theme === 'dark' ? 0x232833 : 0xf1f5f9);
        if (gridHelper) gridHelper.visible = false;
        if (subGridHelper) subGridHelper.visible = false;
        shadowPlane.visible = false;
        transformControls.visible = false;

        const box = new THREE.Box3();
        state.sceneInstances.forEach(inst => {
          if (inst.mesh && inst.mesh.visible) {
            inst.mesh.updateMatrixWorld(true);
            box.expandByObject(inst.mesh);
          }
        });
        const center = new THREE.Vector3();
        const size = new THREE.Vector3();
        if (!box.isEmpty()) {
          box.getCenter(center);
          box.getSize(size);
        }

        const thumbCam = new THREE.PerspectiveCamera(38, w / h, 0.1, 4000);
        const dist = Math.max(size.x, size.y, size.z, 55) * 1.9;
        thumbCam.position.copy(center).add(new THREE.Vector3(dist * 0.72, dist * 0.62, dist * 0.72));
        thumbCam.lookAt(center);
        thumbCam.updateMatrixWorld(true);

        thumbRenderer.render(scene, thumbCam);
        const dataUrl = thumbRenderer.domElement.toDataURL('image/webp', 0.8);
        return dataUrl;
        } finally {
        scene.background = prevBg;
        if (gridHelper) gridHelper.visible = prevGridVis;
        if (subGridHelper) subGridHelper.visible = prevSubGridVis;
        shadowPlane.visible = prevShadowVis;
        transformControls.visible = prevGizmoVis;
        renderer.render(scene, activeCamera);
        }
      } catch (e) {
        return null;
      }
    }

    function renderSavedModelsLobby() {
      const grid = document.getElementById('savedModelsGrid');
      const countLabel = document.getElementById('savedModelsCountLabel');
      if (!grid) return;

      const q = state.modelSearchQuery.trim().toLowerCase();
      const list = [...state.savedModels]
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
        .filter(m => !q || (m.name || '').toLowerCase().includes(q));

      if (countLabel) countLabel.textContent = `${state.savedModels.length} guardados`;

      if (list.length === 0) {
        grid.innerHTML = `
          <div class="col-span-full text-center py-10 rounded-2xl border border-dashed border-slate-300 dark:border-[#454f63] text-xs text-slate-500 dark:text-slate-300/80">
            Aún no hay modelos previos guardados. Haz clic en <strong>Modelo Nuevo</strong> para empezar a construir.
          </div>
        `;
        return;
      }

      grid.innerHTML = list.map(m => {
        const safeModelName = escapeModelCheckText(m.name || 'Armado K\'nex');
        const safeModelId = escapeModelCheckText(m.id);
        const instances = m.data?.instances || [];
        const pieceCount = instances.length;
        const dateStr = new Date(m.updatedAt || Date.now()).toLocaleDateString('es-CR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
        const uniqueColors = Array.from(new Set(instances.map(i => i.colorHex).filter(Boolean))).slice(0, 6);

        const previewHtml = m.thumbnail
          ? `<img src="${escapeModelCheckText(m.thumbnail)}" alt="${safeModelName}" class="w-full h-36 object-cover bg-slate-100 dark:bg-[#232833]" />`
          : `<div class="w-full h-36 bg-slate-100 dark:bg-[#232833] flex flex-col items-center justify-center gap-2 px-4">
              <div class="flex items-center gap-1.5">
                ${(uniqueColors.length > 0 ? uniqueColors : ['#567DF6', '#13D18D', '#FFD200']).map(c =>
                  `<span class="w-4 h-4 rounded-full border border-black/15 dark:border-white/25 shadow-sm" style="background:${c}"></span>`
                ).join('')}
              </div>
              <span class="text-[10px] font-mono text-slate-400">Vista previa 3D lista al abrir</span>
            </div>`;

        return `
          <div class="rounded-2xl bg-[#FFFFFF] dark:bg-[#2F3644] border border-slate-200 dark:border-[#454f63] hover:border-[#567DF6] overflow-hidden flex flex-col justify-between shadow-sm transition group">
            <div data-open-model="${safeModelId}" class="relative border-b border-slate-100 dark:border-[#394152] cursor-pointer overflow-hidden">
              ${previewHtml}
              <span class="absolute top-2.5 right-2.5 px-2 py-0.5 rounded-md bg-[#2F3644]/85 text-[#FFFFFF] font-mono text-[10px] font-semibold backdrop-blur-sm">${pieceCount} pzs</span>
            </div>
            <div class="p-4 flex flex-col gap-3">
              <div>
                <h3 class="font-bold text-sm text-[#2F3644] dark:text-[#FFFFFF] truncate">${safeModelName}</h3>
                <p class="text-[11px] text-slate-500 dark:text-slate-300/80 mt-0.5">Actualizado: ${dateStr}</p>
              </div>
              <div class="flex items-center gap-1.5 pt-2 border-t border-slate-100 dark:border-[#394152]">
                <button data-open-model="${safeModelId}" class="flex-1 py-1.5 rounded-lg bg-[#567DF6] hover:bg-[#466ee8] text-white font-semibold text-xs transition cursor-pointer">Abrir</button>
                <button data-rename-model="${safeModelId}" class="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-[#394152] hover:bg-slate-200 dark:hover:bg-[#454f63] text-xs transition cursor-pointer" title="Renombrar">✏️</button>
                <button data-delete-model="${safeModelId}" class="px-2.5 py-1.5 rounded-lg bg-[#ED6762]/15 hover:bg-[#ED6762] text-[#ED6762] hover:text-white text-xs transition cursor-pointer" title="Eliminar">🗑️</button>
              </div>
            </div>
          </div>
        `;
      }).join('');
    }

    function scheduleAutoSave() {
      const dot = document.getElementById('autosaveDot');
      const txt = document.getElementById('autosaveText');
      if (dot) dot.className = 'text-[#FFE870] text-xs leading-none';
      if (txt) txt.textContent = 'Guardando...';

      clearTimeout(state.autosaveTimer);
      state.autosaveTimer = setTimeout(async () => {
        if (!state.activeModelId) {
          state.activeModelId = 'model_' + Date.now();
        }
        const thumbnail = captureWorkspaceThumbnail();
        const modelRecord = {
          id: state.activeModelId,
          name: state.activeModelName,
          updatedAt: Date.now(),
          thumbnail,
          data: serializeSceneData()
        };
        try {
          if (db.db) await db.saveModel(modelRecord);
          const idx = state.savedModels.findIndex(m => m.id === modelRecord.id);
          if (idx >= 0) state.savedModels[idx] = modelRecord;
          else state.savedModels.push(modelRecord);
        } catch (err) {
          console.warn('Error en autoguardado:', err);
        }
        if (dot) dot.className = 'text-[#13D18D] text-xs leading-none';
        if (txt) txt.textContent = 'Guardado';
      }, 450);
    }

    async function startNewModelInWorkspace() {
      const lobby = document.getElementById('homeLobbyOverlay');
      try {
        state.activeModelId = 'model_' + Date.now();
        state.activeModelName = `Armado K'nex #${state.savedModels.length + 1}`;
        const titleInput = document.getElementById('activeModelTitleInput');
        if (titleInput) titleInput.value = state.activeModelName;
        await loadSceneData({ instances: [], layers: [{ id: 'layer_default', name: 'Capa Base', visible: true, locked: false }], notes: [] }, true);
        state.historyStack = [];
        state.historyIndex = -1;
        pushHistorySnapshot();
        setCameraView('ISO');
        scheduleAutoSave();
        onWindowResize();
        if (lobby) lobby.classList.add('hidden');
        window.dispatchEvent(new Event('tk:model-opened'));
      } catch (err) {
        console.error('No se pudo crear el modelo:', err);
        showToast('No se pudo crear el modelo. Inténtalo de nuevo.', 'error');
      }
    }

    // =========================================================================
    // 15. REGISTRO DE EVENTOS DE INTERFAZ Y ATAJOS DE TECLADO
    // =========================================================================
    function setupUIEvents() {
      initARViewerControls();
      document.getElementById('btnViewAR')?.addEventListener('click', () => {
        const catalogSidebar = document.getElementById('leftSidebar');
        if (catalogSidebar && !catalogSidebar.classList.contains('hidden')) toggleCatalogSidebar();
        openARViewer({ state, THREE, showToast });
      });
      document.getElementById('btnNewModel')?.addEventListener('click', startNewModelInWorkspace);
      document.getElementById('btnLobbyToggleTheme')?.addEventListener('click', () => applyTheme(state.theme === 'dark' ? 'light' : 'dark'));
      document.getElementById('btnToggleTheme')?.addEventListener('click', () => applyTheme(state.theme === 'dark' ? 'light' : 'dark'));

      document.getElementById('btnBackToHome')?.addEventListener('click', () => {
        closeARViewer();
        scheduleAutoSave();
        renderSavedModelsLobby();
        document.getElementById('homeLobbyOverlay')?.classList.remove('hidden');
      });

      document.getElementById('activeModelTitleInput')?.addEventListener('input', (e) => {
        state.activeModelName = e.target.value.trim() || 'Armado K\'nex';
        scheduleAutoSave();
      });

      document.getElementById('searchModelsInput')?.addEventListener('input', (e) => {
        state.modelSearchQuery = e.target.value;
        renderSavedModelsLobby();
      });

      document.getElementById('savedModelsGrid')?.addEventListener('click', async (e) => {
        const openBtn = e.target.closest('[data-open-model]');
        if (openBtn) {
          const model = state.savedModels.find(m => m.id === openBtn.dataset.openModel);
          if (model) {
            try {
              await loadSceneData(model.data, true);
              state.activeModelId = model.id;
              state.activeModelName = model.name || 'Armado K\'nex';
              document.getElementById('activeModelTitleInput').value = state.activeModelName;
              state.historyStack = [];
              state.historyIndex = -1;
              pushHistorySnapshot();
              fitCameraToModel();
              onWindowResize();
              document.getElementById('homeLobbyOverlay')?.classList.add('hidden');
              window.dispatchEvent(new Event('tk:model-opened'));
            } catch (err) {
              console.error('No se pudo abrir el modelo:', err);
              showToast('No se pudo abrir el modelo. El modelo puede estar dañado.', 'error');
            }
          }
          return;
        }
        const delBtn = e.target.closest('[data-delete-model]');
        if (delBtn) {
          const id = delBtn.dataset.deleteModel;
          if (db.db) await db.deleteModel(id);
          state.savedModels = state.savedModels.filter(m => m.id !== id);
          renderSavedModelsLobby();
          showToast('Modelo eliminado', 'info');
          return;
        }
        const renBtn = e.target.closest('[data-rename-model]');
        if (renBtn) {
          const model = state.savedModels.find(m => m.id === renBtn.dataset.renameModel);
          if (model) {
            state.renamingModelId = model.id;
            document.getElementById('inputRenameModelValue').value = model.name;
            document.getElementById('renameModelModal').classList.remove('hidden');
          }
        }
      });

      document.getElementById('btnCloseRenameModal')?.addEventListener('click', () => document.getElementById('renameModelModal').classList.add('hidden'));
      document.getElementById('btnCancelRenameModal')?.addEventListener('click', () => document.getElementById('renameModelModal').classList.add('hidden'));
      document.getElementById('btnConfirmRenameModal')?.addEventListener('click', async () => {
        const model = state.savedModels.find(m => m.id === state.renamingModelId);
        const newName = document.getElementById('inputRenameModelValue').value.trim();
        if (model && newName) {
          model.name = newName;
          model.updatedAt = Date.now();
          if (db.db) await db.saveModel(model);
          renderSavedModelsLobby();
        }
        document.getElementById('renameModelModal').classList.add('hidden');
      });

      // Catálogo y filtros
      initSidebarResizer();
      document.getElementById('btnToggleCatalogSidebar')?.addEventListener('click', toggleCatalogSidebar);
      document.getElementById('btnCollapseSidebarInner')?.addEventListener('click', toggleCatalogSidebar);
      document.getElementById('searchPartsInput')?.addEventListener('input', (e) => {
        state.searchQuery = e.target.value;
        renderCatalogUI();
      });

      document.getElementById('filterPartsCategory')?.addEventListener('change', (e) => {
        state.filterCategory = e.target.value;
        renderCatalogUI();
      });

      document.getElementById('partsCatalogList')?.addEventListener('click', (e) => {
        const addBtn = e.target.closest('[data-add-part]');
        if (addBtn) {
          addPartInstanceToScene(addBtn.dataset.addPart);
          return;
        }
        const portBtn = e.target.closest('[data-edit-ports]');
        if (portBtn) {
          enterPortEditor(portBtn.dataset.editPorts);
        }
      });

      // Herramientas de barra superior
      document.getElementById('btnUndo')?.addEventListener('click', undoAction);
      document.getElementById('btnRedo')?.addEventListener('click', redoAction);
      document.getElementById('btnModeDrag')?.addEventListener('click', () => setToolMode('drag'));
      document.getElementById('btnModeOrbit')?.addEventListener('click', () => setToolMode('orbit'));
      document.getElementById('btnModeTranslate')?.addEventListener('click', () => setToolMode('translate'));
      document.getElementById('btnModeRotate')?.addEventListener('click', () => setToolMode('rotate'));
      document.getElementById('btnShowHiddenPieces')?.addEventListener('click', showAllHiddenPieces);
      document.getElementById('btnFlushToPlane')?.addEventListener('click', alignSelectedFlushToPlane);
      document.getElementById('btnInspFlushPlane')?.addEventListener('click', alignSelectedFlushToPlane);
      document.getElementById('btnEditFlexibleRod')?.addEventListener('click', toggleFlexibleEditor);
      document.getElementById('btnResetFlexibleRod')?.addEventListener('click', resetFlexibleRodShape);
      document.getElementById('hingeAngleSlider')?.addEventListener('input', (e) => {
        setHingeAngle(state.selectedInstance, e.currentTarget.value);
        scheduleAutoSave();
      });
      document.getElementById('qpHingeAngleSlider')?.addEventListener('input', (e) => {
        setHingeAngle(state.selectedInstance, e.currentTarget.value);
        scheduleAutoSave();
      });
      document.getElementById('hingeAngleSlider')?.addEventListener('change', () => pushHistorySnapshot());
      document.getElementById('qpHingeAngleSlider')?.addEventListener('change', () => pushHistorySnapshot());
      document.getElementById('btnResetHinge')?.addEventListener('click', () => {
        setHingeAngle(state.selectedInstance, 0);
        updateInspectorUI();
        pushHistorySnapshot();
        scheduleAutoSave();
      });
      document.getElementById('btnQpResetHinge')?.addEventListener('click', () => {
        setHingeAngle(state.selectedInstance, 0);
        pushHistorySnapshot();
        scheduleAutoSave();
      });
      document.getElementById('btnQpEditFlexibleRod')?.addEventListener('click', toggleFlexibleEditor);
      document.getElementById('btnQpResetFlexibleRod')?.addEventListener('click', resetFlexibleRodShape);
      document.getElementById('btnGroupConnected')?.addEventListener('click', groupSelectedOrConnectedPieces);
      document.getElementById('btnAlignFaces')?.addEventListener('click', startFaceAlignment);
      document.getElementById('btnJoinMode')?.addEventListener('click', toggleJoinMode);
      document.getElementById('btnCancelJoinMode')?.addEventListener('click', () => stopJoinMode());
      document.getElementById('btnUngroupSelected')?.addEventListener('click', ungroupSelectedPieces);
      document.getElementById('btnInspGroupToggle')?.addEventListener('click', groupSelectedOrConnectedPieces);
      document.getElementById('btnDuplicate')?.addEventListener('click', duplicateSelectedInstance);
      document.getElementById('btnDeleteSelected')?.addEventListener('click', deleteSelectedInstance);
      document.getElementById('btnPresentationMode')?.addEventListener('click', () => togglePresentation(false));
      document.getElementById('btnExitPresentation')?.addEventListener('click', () => togglePresentation(true));

      document.getElementById('btnTogglePortSnap')?.addEventListener('click', (e) => {
        state.portSnapEnabled = !state.portSnapEnabled;
        const btn = e.currentTarget;
        btn.querySelector('span:last-child').textContent = state.portSnapEnabled ? 'Imán: ON' : 'Imán: OFF';
        btn.style.opacity = state.portSnapEnabled ? '1' : '0.55';
      });

      document.getElementById('selectMoveStep')?.addEventListener('change', (e) => {
        state.moveStep = parseFloat(e.target.value) || 0;
      });
      document.getElementById('selectRotStep')?.addEventListener('change', (e) => {
        state.rotStepDeg = parseFloat(e.target.value) || 0;
        transformControls.setRotationSnap(state.rotStepDeg > 0 ? THREE.MathUtils.degToRad(state.rotStepDeg) : null);
      });

      document.getElementById('btnToggleCameraType')?.addEventListener('click', (e) => {
        state.isOrthographic = !state.isOrthographic;
        const prevPos = activeCamera.position.clone();
        activeCamera = state.isOrthographic ? orthoCamera : perspCamera;
        activeCamera.position.copy(prevPos);
        orbitControls.object = activeCamera;
        transformControls.camera = activeCamera;
        e.currentTarget.textContent = state.isOrthographic ? 'ORTO' : 'PERSP';
        setCameraView(state.currentView);
      });

      // Limpiar, Guardar, Abrir y Exportar PNG
      document.getElementById('btnClearScene')?.addEventListener('click', async () => {
        await loadSceneData({ instances: [], layers: state.layers, notes: [] });
        pushHistorySnapshot();
        showToast('Plano de trabajo vaciado', 'info');
      });

      document.getElementById('btnExportCurrentModel')?.addEventListener('click', async () => {
        const blob = new Blob([JSON.stringify(serializeSceneData(), null, 2)], { type: 'application/json' });
        const fileName = `${state.activeModelName.replace(/\s+/g, '_')}.json`;
        try {
          await shareOrDownloadFile({ blob, fileName, title: state.activeModelName, text: 'Armado de TK K\'nex 3D Studio' });
        } catch (error) {
          console.error('No se pudo compartir el modelo:', error);
          showToast('No se pudo guardar o compartir el modelo.', 'error');
        }
      });

      const handleImportModelFile = async (file) => {
        if (!file) return;
        const text = await file.text();
        const data = JSON.parse(text);
        state.activeModelId = 'model_' + Date.now();
        state.activeModelName = data.name || file.name.replace(/\.json$/i, '');
        document.getElementById('activeModelTitleInput').value = state.activeModelName;
        document.getElementById('homeLobbyOverlay')?.classList.add('hidden');
        onWindowResize();
        await loadSceneData(data);
        pushHistorySnapshot();
        fitCameraToModel();
        window.dispatchEvent(new Event('tk:model-opened'));
      };
      document.getElementById('inputImportModelJson')?.addEventListener('change', (e) => handleImportModelFile(e.target.files[0]));
      document.getElementById('inputHeaderOpenJson')?.addEventListener('change', (e) => handleImportModelFile(e.target.files[0]));

      document.getElementById('btnExportPng')?.addEventListener('click', () => {
        renderer.render(scene, activeCamera);
        const fileName = `${state.activeModelName.replace(/\s+/g, '_')}.png`;
        renderer.domElement.toBlob(blob => {
          if (!blob) {
            showToast('No se pudo crear la imagen del armado.', 'error');
            return;
          }
          shareOrDownloadFile({ blob, fileName, title: state.activeModelName, text: 'Armado de TK K\'nex 3D Studio' })
            .catch(error => {
              console.error('No se pudo compartir la imagen:', error);
              showToast('No se pudo guardar o compartir la imagen.', 'error');
            });
        }, 'image/png');
      });

      // Capas y entorno
      document.getElementById('btnToggleLayersMenu')?.addEventListener('click', (e) => {
        const menu = document.getElementById('layersDropdownMenu');
        const rect = e.currentTarget.getBoundingClientRect();
        menu.style.left = `${Math.max(12, rect.right - 320)}px`;
        menu.style.top = `${rect.bottom + 6}px`;
        menu.classList.toggle('hidden');
        renderLayersMenu();
      });
      document.getElementById('btnAddLayer')?.addEventListener('click', () => {
        const id = 'layer_' + Date.now();
        state.layers.push({ id, name: `Capa ${state.layers.length + 1}`, visible: true, locked: false });
        state.activeLayerId = id;
        renderLayersMenu();
        scheduleAutoSave();
      });
      document.getElementById('layersListContainer')?.addEventListener('click', (e) => {
        const sel = e.target.closest('[data-select-layer]');
        if (sel) { state.activeLayerId = sel.dataset.selectLayer; renderLayersMenu(); return; }
        const vis = e.target.closest('[data-toggle-layer-vis]');
        if (vis) {
          const l = state.layers.find(x => x.id === vis.dataset.toggleLayerVis);
          if (l) { l.visible = !l.visible; syncInstancesWithLayers(); renderLayersMenu(); scheduleAutoSave(); }
          return;
        }
        const lck = e.target.closest('[data-toggle-layer-lock]');
        if (lck) {
          const l = state.layers.find(x => x.id === lck.dataset.toggleLayerLock);
          if (l) { l.locked = !l.locked; syncInstancesWithLayers(); renderLayersMenu(); scheduleAutoSave(); }
        }
      });
      document.getElementById('chkLayerGrid')?.addEventListener('change', (e) => {
        if (gridHelper) gridHelper.visible = e.target.checked;
        if (subGridHelper) subGridHelper.visible = e.target.checked;
      });
      document.getElementById('chkLayerShadows')?.addEventListener('change', (e) => {
        shadowPlane.visible = e.target.checked;
      });
      document.getElementById('chkLayerEdges')?.addEventListener('change', (e) => {
        state.sceneInstances.forEach(inst => {
          const edges = inst.mesh.getObjectByName('partEdges');
          if (edges) edges.visible = e.target.checked;
        });
      });

      // Notas en plano
      document.getElementById('btnAddNote')?.addEventListener('click', () => {
        const pos = state.selectedInstance ? state.selectedInstance.mesh.position.clone().add(new THREE.Vector3(0, 14, 0)) : new THREE.Vector3(0, 12, 0);
        state.sceneNotes.push({ id: 'note_' + Date.now(), text: `Paso ${state.sceneNotes.length + 1}: Encajar pieza`, position: pos.toArray() });
        updateSceneNotesPositions();
        pushHistorySnapshot();
        scheduleAutoSave();
      });
      document.getElementById('sceneNotesLayer')?.addEventListener('click', (e) => {
        const del = e.target.closest('[data-del-note]');
        if (del) {
          state.sceneNotes = state.sceneNotes.filter(n => n.id !== del.dataset.delNote);
          updateSceneNotesPositions();
          pushHistorySnapshot();
          scheduleAutoSave();
        }
      });

      // BOM Modal
      document.getElementById('btnOpenBom')?.addEventListener('click', () => {
        document.getElementById('bomModelTitle').textContent = state.activeModelName;
        const counts = new Map();
        let totalCount = 0;
        state.sceneInstances.forEach(inst => {
          getCountableComponents(inst).forEach(component => {
            const key = `${component.partId}_${component.colorHex}`;
            if (!counts.has(key)) counts.set(key, { name: component.name, category: component.category, colorHex: component.colorHex, qty: 0 });
            counts.get(key).qty += component.qty;
            totalCount += component.qty;
          });
        });
        const rows = Array.from(counts.values());
        document.getElementById('bomTableBody').innerHTML = rows.length === 0
          ? `<tr><td colspan="4" class="py-6 text-center text-cad-muted">No hay piezas en el armado aún.</td></tr>`
          : rows.map(r => `
              <tr>
                <td class="py-2 font-medium text-cad-text">${escapeModelCheckText(r.name)}</td>
                <td class="py-2 text-cad-muted">${escapeModelCheckText(r.category)}</td>
                <td class="py-2"><span class="inline-block w-3 h-3 rounded-full border border-white/30" style="background:${r.colorHex}"></span></td>
                <td class="py-2 text-right font-mono font-bold text-cad-text">${r.qty}</td>
              </tr>
            `).join('');
        document.getElementById('bomTotalCount').textContent = String(totalCount);
        document.getElementById('bomModal').classList.remove('hidden');
      });
      document.getElementById('btnCopyBom')?.addEventListener('click', async () => {
        const rows = Array.from(document.querySelectorAll('#bomTableBody tr'))
          .map(row => Array.from(row.cells).map(cell => cell.textContent.trim()).join('\t'))
          .filter(Boolean);
        const content = ['Pieza\tCategoría\tColor\tCantidad', ...rows].join('\n');
        try {
          await navigator.clipboard.writeText(content);
          showToast('Lista de materiales copiada.', 'success');
        } catch (error) {
          showToast('No se pudo copiar la lista de materiales.', 'warning');
        }
      });
      document.getElementById('btnCloseBomModal')?.addEventListener('click', () => document.getElementById('bomModal').classList.add('hidden'));
      document.getElementById('btnCloseBomFooter')?.addEventListener('click', () => document.getElementById('bomModal').classList.add('hidden'));

      document.getElementById('btnCheckModel')?.addEventListener('click', openModelCheck);
      const closeModelCheck = () => document.getElementById('modelCheckModal')?.classList.add('hidden');
      document.getElementById('btnCloseModelCheck')?.addEventListener('click', closeModelCheck);
      document.getElementById('btnCloseModelCheckFooter')?.addEventListener('click', closeModelCheck);
      document.getElementById('modelCheckResults')?.addEventListener('click', (e) => {
        const row = e.target.closest('[data-model-check-uids]');
        if (!row) return;
        const selected = JSON.parse(row.dataset.modelCheckUids)
          .map(uid => state.sceneInstances.find(inst => inst.uid === uid))
          .filter(Boolean);
        if (selected.length === 0) return;
        selectInstance(selected[0]);
        if (selected.length > 1) selectInstance(selected[1], true);
        closeModelCheck();
        fitCameraToModel();
      });

      // Generador de Manual de Armado Paso a Paso (Estilo Instructivo K'nex + PDF)
      document.getElementById('btnOpenManualBuilder')?.addEventListener('click', openManualBuilderModal);
      document.getElementById('btnCloseManualModal')?.addEventListener('click', () => document.getElementById('manualBuilderModal').classList.add('hidden'));
      document.getElementById('btnAutoGenerateSteps')?.addEventListener('click', () => {
        autoGenerateManualSteps();
        renderManualBuilder();
        scheduleAutoSave();
        showToast('Pasos de armado generados automáticamente', 'success');
      });
      document.getElementById('btnAddManualStep')?.addEventListener('click', () => {
        const selectedUids = getActiveSelectionMembers().map(m => m.uid);
        if (selectedUids.length > 0) {
          const selSet = new Set(selectedUids);
          state.manualSteps.forEach(st => { st.uids = st.uids.filter(u => !selSet.has(u)); });
        }
        state.manualSteps.push({
          id: 'mstep_' + Date.now(),
          title: `Paso ${state.manualSteps.length + 1}: Ensamblaje de sección`,
          uids: selectedUids
        });
        renderManualBuilder();
        scheduleAutoSave();
      });
      document.getElementById('btnPrintManualPdf')?.addEventListener('click', () => {
        window.print();
      });
      document.getElementById('manualStepsOrganizerList')?.addEventListener('input', (e) => {
        const titleInput = e.target.closest('[data-mstep-title]');
        if (titleInput) {
          const st = state.manualSteps.find(s => s.id === titleInput.dataset.mstepTitle);
          if (st) {
            st.title = titleInput.value;
            const sheetTitleEl = document.querySelector(`[data-sheet-title="${st.id}"]`);
            if (sheetTitleEl) sheetTitleEl.textContent = st.title;
            scheduleAutoSave();
          }
        }
      });
      document.getElementById('manualStepsOrganizerList')?.addEventListener('click', (e) => {
        const upBtn = e.target.closest('[data-mstep-up]');
        if (upBtn) {
          const idx = state.manualSteps.findIndex(s => s.id === upBtn.dataset.mstepUp);
          if (idx > 0) {
            [state.manualSteps[idx - 1], state.manualSteps[idx]] = [state.manualSteps[idx], state.manualSteps[idx - 1]];
            renderManualBuilder();
            scheduleAutoSave();
          }
          return;
        }
        const downBtn = e.target.closest('[data-mstep-down]');
        if (downBtn) {
          const idx = state.manualSteps.findIndex(s => s.id === downBtn.dataset.mstepDown);
          if (idx >= 0 && idx < state.manualSteps.length - 1) {
            [state.manualSteps[idx + 1], state.manualSteps[idx]] = [state.manualSteps[idx], state.manualSteps[idx + 1]];
            renderManualBuilder();
            scheduleAutoSave();
          }
          return;
        }
        const assignBtn = e.target.closest('[data-mstep-assign]');
        if (assignBtn) {
          const members = getActiveSelectionMembers();
          if (members.length === 0) {
            showToast('Selecciona piezas en el plano 3D para asignarlas a este paso', 'warning');
            return;
          }
          const selSet = new Set(members.map(m => m.uid));
          state.manualSteps.forEach(st => { st.uids = st.uids.filter(u => !selSet.has(u)); });
          const targetStep = state.manualSteps.find(s => s.id === assignBtn.dataset.mstepAssign);
          if (targetStep) targetStep.uids.push(...selSet);
          renderManualBuilder();
          scheduleAutoSave();
          showToast(`${selSet.size} piezas asignadas al paso`, 'success');
          return;
        }
        const delBtn = e.target.closest('[data-mstep-del]');
        if (delBtn) {
          state.manualSteps = state.manualSteps.filter(s => s.id !== delBtn.dataset.mstepDel);
          renderManualBuilder();
          scheduleAutoSave();
        }
      });

      // ViewCube 3D interactivo (Clic en caras, arrastre para orbitar y flechas adyacentes)
      let vcDragging = false;
      let vcMoved = false;
      let vcLast = { x: 0, y: 0 };
      const vcScene = document.getElementById('viewCubeScene');
      vcScene?.addEventListener('pointerdown', (e) => {
        vcDragging = true;
        vcMoved = false;
        vcLast = { x: e.clientX, y: e.clientY };
        e.stopPropagation();
      });
      window.addEventListener('pointermove', (e) => {
        if (!vcDragging) return;
        const dx = e.clientX - vcLast.x;
        const dy = e.clientY - vcLast.y;
        if (Math.hypot(dx, dy) > 2) vcMoved = true;
        vcLast = { x: e.clientX, y: e.clientY };
        if (vcMoved) {
          state.currentView = 'FREE';
          updateViewCubeArrows();
          const offset = activeCamera.position.clone().sub(orbitControls.target);
          const sph = new THREE.Spherical().setFromVector3(offset);
          sph.theta -= dx * 0.012;
          sph.phi = THREE.MathUtils.clamp(sph.phi - dy * 0.012, 0.05, Math.PI - 0.05);
          offset.setFromSpherical(sph);
          activeCamera.position.copy(orbitControls.target).add(offset);
          activeCamera.lookAt(orbitControls.target);
          orbitControls.update();
        }
      });
      window.addEventListener('pointerup', (e) => {
        if (!vcDragging) return;
        vcDragging = false;
        if (!vcMoved) {
          const face = e.target.closest('[data-vc-view]');
          if (face) setCameraView(face.dataset.vcView);
        }
      });
      document.getElementById('btnViewCubeIso')?.addEventListener('click', () => setCameraView('ISO'));
      document.getElementById('btnViewHome')?.addEventListener('click', () => setCameraView('ISO'));
      document.getElementById('btnZoomFit')?.addEventListener('click', fitCameraToModel);
      document.getElementById('btnZoomIn')?.addEventListener('click', () => zoomCamera(1.25));
      document.getElementById('btnZoomOut')?.addEventListener('click', () => zoomCamera(0.8));
      document.querySelectorAll('.vc-nav-arrow').forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const adj = VC_ADJACENT_MAP[state.currentView];
          if (adj && adj[btn.dataset.vcDir]) setCameraView(adj[btn.dataset.vcDir]);
        });
      });

      // Inspector y Popover de Doble Clic
      document.getElementById('btnCloseInspector')?.addEventListener('click', () => {
        state.inspectorOpen = false;
        document.getElementById('selectionInspector')?.classList.add('hidden');
      });
      document.getElementById('btnResetInitialPosition')?.addEventListener('click', resetSelectedPartOrientation);
      document.querySelectorAll('.quick-rot-btn').forEach(btn => {
        btn.addEventListener('click', () => setToolMode('rotate', btn.dataset.rotAxis));
      });
      document.getElementById('inspQuickColors')?.addEventListener('click', (e) => {
        const swatch = e.target.closest('[data-insp-color]');
        if (!swatch) return;
        getActiveSelectionMembers().forEach(m => {
          m.colorHex = swatch.dataset.inspColor;
          setPartMeshColor(m.mesh, m.colorHex);
        });
        updateInspectorUI();
        pushHistorySnapshot();
        scheduleAutoSave();
      });

      document.getElementById('btnCloseQuickPopover')?.addEventListener('click', () => {
        document.getElementById('quickPiecePopover').classList.add('hidden');
        quickJointRotationDragState = null;
        disposeQuickJointRotationGizmo();
        if (state.transformMode === 'rotate') attachGizmoToSelection();
      });
      document.getElementById('btnRotateConnectedConnector')?.addEventListener('click', () => setToolMode('rotate'));
      const axisOffsetSlider = document.getElementById('qpAxisOffsetSlider');
      axisOffsetSlider?.addEventListener('input', event => {
        const connector = state.selectedInstance;
        const offset = Number(event.currentTarget.value);
        if (!moveConnectedConnectorAlongAxis(connector, offset)) {
          const edit = quickJointAxisSliderState;
          if (edit && connector?.uid === edit.connectorUid) event.currentTarget.value = String(edit.currentOffset);
          return;
        }
        const displayValue = Number(offset.toFixed(1));
        const output = document.getElementById('qpAxisOffsetValue');
        if (output) output.textContent = `${displayValue > 0 ? '+' : ''}${displayValue} mm`;
      });
      axisOffsetSlider?.addEventListener('change', () => {
        const edit = quickJointAxisSliderState;
        if (!edit || Math.abs(edit.currentOffset - edit.committedOffset) < 0.001) return;
        edit.committedOffset = edit.currentOffset;
        pushHistorySnapshot();
        scheduleAutoSave();
      });

      const canvas = renderer.domElement;
      const finishSelectionRotationDrag = event => {
        const drag = selectionRotationDragState;
        if (!drag || (event && drag.pointerId !== event.pointerId)) return;
        selectionRotationDragState = null;
        if (!drag.didRotate) return;
        pushHistorySnapshot();
        scheduleAutoSave();
      };
      canvas.addEventListener('pointerdown', event => {
        if ((event.pointerType === 'mouse' && event.button !== 0) || !selectionRotationGizmo) return;
        const hit = getSelectionRotationPointerData(event, true);
        if (!hit) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        selectionRotationDragState = {
          pointerId: event.pointerId,
          ring: hit.ring,
          lastPointerAngle: hit.angle,
          accumulatedAngle: 0,
          appliedAngle: 0,
          didRotate: false
        };
        canvas.setPointerCapture(event.pointerId);
      }, true);
      canvas.addEventListener('pointermove', event => {
        const drag = selectionRotationDragState;
        if (!drag || drag.pointerId !== event.pointerId) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        const hit = getSelectionRotationPointerData(event);
        if (!hit) return;
        let deltaAngle = hit.angle - drag.lastPointerAngle;
        if (deltaAngle > Math.PI) deltaAngle -= Math.PI * 2;
        else if (deltaAngle < -Math.PI) deltaAngle += Math.PI * 2;
        drag.lastPointerAngle = hit.angle;
        drag.accumulatedAngle += deltaAngle;

        const fineAdjustment = hit.radius >= drag.ring.radius * 0.86;
        const step = fineAdjustment ? Math.PI / 180 : Math.PI / 8;
        const targetAngle = Math.round(drag.accumulatedAngle / step) * step;
        const rotationDelta = targetAngle - drag.appliedAngle;
        if (Math.abs(rotationDelta) < 0.0001) return;
        rotateSelectionAroundCenter(drag.ring.axis, rotationDelta, false);
        drag.appliedAngle = targetAngle;
        drag.didRotate = true;
        updateSelectionRotationAngleLabel(drag.ring, drag.accumulatedAngle);
        updateSelectionRotationGizmoPose();
      }, true);
      ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(type => {
        canvas.addEventListener(type, event => {
          if (!selectionRotationDragState || selectionRotationDragState.pointerId !== event.pointerId) return;
          event.stopImmediatePropagation();
          finishSelectionRotationDrag(event);
        }, true);
      });

      const finishJointRotationDrag = event => {
        const drag = quickJointRotationDragState;
        if (!drag || (event && drag.pointerId !== event.pointerId)) return;
        quickJointRotationDragState = null;
        if (!drag.didRotate) return;
        pushHistorySnapshot();
        scheduleAutoSave();
      };
      canvas.addEventListener('pointerdown', event => {
        if ((event.pointerType === 'mouse' && event.button !== 0) || !quickJointRotationGizmo) return;
        const hit = getQuickJointRotationPointerData(event, true);
        if (!hit) return;
        const connector = state.sceneInstances.find(instance => instance.uid === quickJointRotationGizmo.connectorUid);
        const connection = getConnectorAxisConnection(connector);
        if (!connection || isInstanceLocked(connector) || isInstanceLocked(connection.axis)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        quickJointRotationDragState = {
          pointerId: event.pointerId,
          connector,
          lastPointerAngle: hit.angle,
          accumulatedAngle: 0,
          appliedAngle: 0,
          didRotate: false
        };
        canvas.setPointerCapture(event.pointerId);
      }, true);
      canvas.addEventListener('pointermove', event => {
        const drag = quickJointRotationDragState;
        if (!drag || drag.pointerId !== event.pointerId) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        const hit = getQuickJointRotationPointerData(event);
        if (!hit) return;
        let deltaAngle = hit.angle - drag.lastPointerAngle;
        if (deltaAngle > Math.PI) deltaAngle -= Math.PI * 2;
        else if (deltaAngle < -Math.PI) deltaAngle += Math.PI * 2;
        drag.lastPointerAngle = hit.angle;
        drag.accumulatedAngle += deltaAngle;

        const fineAdjustment = hit.radius >= quickJointRotationGizmo.radius * 0.86;
        const step = fineAdjustment ? Math.PI / 180 : Math.PI / 8;
        const targetAngle = Math.round(drag.accumulatedAngle / step) * step;
        const rotationDelta = targetAngle - drag.appliedAngle;
        const mode = fineAdjustment ? 'Ajuste fino · 1°' : 'Ajuste grueso · 22.5°';
        if (Math.abs(rotationDelta) < 0.0001) {
          updateQuickJointRotationDisplay(quickJointRotationDisplayAngle, mode);
          return;
        }
        if (!rotateConnectorAroundConnectedAxis(drag.connector, rotationDelta, false)) return;
        drag.appliedAngle = targetAngle;
        drag.didRotate = true;
        updateQuickJointRotationDisplay(quickJointRotationDisplayAngle + rotationDelta, mode);
      }, true);
      ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(type => {
        canvas.addEventListener(type, event => {
          if (!quickJointRotationDragState || quickJointRotationDragState.pointerId !== event.pointerId) return;
          event.stopImmediatePropagation();
          finishJointRotationDrag(event);
        }, true);
      });

      document.querySelectorAll('[data-qp-rot]').forEach(btn => {
        btn.addEventListener('click', () => setToolMode('rotate', btn.dataset.qpRot));
      });
      document.getElementById('qpColorSwatches')?.addEventListener('click', (e) => {
        const swatch = e.target.closest('[data-qp-color]');
        if (!swatch) return;
        getActiveSelectionMembers().forEach(m => {
          m.colorHex = swatch.dataset.qpColor;
          setPartMeshColor(m.mesh, m.colorHex);
        });
        document.getElementById('qpColorDot').style.backgroundColor = swatch.dataset.qpColor;
        updateInspectorUI();
        pushHistorySnapshot();
        scheduleAutoSave();
      });
      document.getElementById('qpVariantSelect')?.addEventListener('change', async (e) => {
        const inst = state.selectedInstance;
        if (!inst) return;
        const newPart = state.partsCatalog.find(p => p.id === e.target.value);
        if (!newPart) return;
        const oldIndex = state.sceneInstances.indexOf(inst);
        if (oldIndex < 0) return;
        const variantOptions = {
          uid: inst.uid,
          position: inst.mesh.position.toArray(),
          quaternion: inst.mesh.quaternion.toArray(),
          initialPosition: inst.initialPosition.slice(),
          initialQuaternion: inst.initialQuaternion.slice(),
          colorHex: inst.colorHex,
          layerId: inst.layerId,
          groupId: inst.groupId,
          mirrored: inst.mirrored,
          silent: true
        };
        if (newPart.isFlexible && inst.isFlexible) {
          variantOptions.flexBends = inst.flexBends.map(bend => bend.slice());
          variantOptions.flexCurveBends = inst.flexCurveBends.slice();
          variantOptions.flexIgnoreAutoSag = inst.flexIgnoreAutoSag;
          variantOptions.flexAnchors = JSON.parse(JSON.stringify(inst.flexAnchors));
        }
        if (newPart.isHinge && inst.isHinge) {
          variantOptions.hingeAngle = inst.hingeAngle;
          variantOptions.hingeAttachments = JSON.parse(JSON.stringify(inst.hingeAttachments || []));
        }

        const replacement = await addPartInstanceToScene(newPart.id, variantOptions);
        if (!replacement) return;
        scene.remove(inst.mesh);
        disposeInstanceRenderResources(inst);
        state.sceneInstances = state.sceneInstances.filter(item => item !== inst && item !== replacement);
        state.sceneInstances.splice(Math.min(oldIndex, state.sceneInstances.length), 0, replacement);
        if (replacement.isHinge) updateHingeAttachments(replacement);
        state.anchoredFlexibleRodsDirty = true;
        selectInstance(replacement, false);
        updateSceneCountBadge();
        renderLayersMenu();
        updateInspectorUI();
        document.getElementById('qpPartName').textContent = newPart.name;
        pushHistorySnapshot();
        scheduleAutoSave();
      });

      // Menú Contextual
      document.getElementById('canvasContextMenu')?.addEventListener('click', async (e) => {
        const btn = e.target.closest('[data-ctx]');
        if (!btn) return;
        const action = btn.dataset.ctx;
        hideCanvasOverlays();
        if (action === 'copy') copySelectionToClipboard();
        else if (action === 'cut') cutSelectionToClipboard();
        else if (action === 'paste') await pasteFromClipboard();
        else if (action === 'duplicate') await duplicateSelectedInstance();
        else if (action === 'mirror-x') await mirrorSelectedSubassembly('x');
        else if (action === 'mirror-z') await mirrorSelectedSubassembly('z');
        else if (action === 'hide') hideSelectedPieces();
        else if (action === 'rot45' || action === 'rot90') setToolMode('rotate');
        else if (action === 'group') groupSelectedOrConnectedPieces();
        else if (action === 'ungroup') ungroupSelectedPieces();
        else if (action === 'isolate') toggleIsolateSubassembly();
        else if (action === 'spec') showSelectedPartSpecModal();
        else if (action === 'delete') deleteSelectedInstance();
      });

      // Editor de Puertos Banner
      document.querySelectorAll('.port-type-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          document.querySelectorAll('.port-type-btn').forEach(b => { b.classList.remove('active', 'bg-[#567DF6]', 'text-white'); b.classList.add('bg-cad-surface', 'text-cad-muted'); });
          btn.classList.add('active', 'bg-[#567DF6]', 'text-white');
          btn.classList.remove('bg-cad-surface', 'text-cad-muted');
          state.portEditor.selectedType = btn.dataset.portType;
        });
      });
      document.getElementById('btnClearPorts')?.addEventListener('click', () => {
        const part = state.partsCatalog.find(p => p.id === state.portEditor.partId);
        const targetInst = state.sceneInstances.find(i => i.partId === state.portEditor.partId);
        if (part) {
          part.ports = [];
          renderPortEditorMarkers(targetInst);
          if (!part.isPreloaded) db.savePart(part);
        }
      });
      document.getElementById('btnExitPortEditor')?.addEventListener('click', exitPortEditor);

      // Modal Subir STL
      const paletteGrid = document.getElementById('knexColorPaletteGrid');
      if (paletteGrid) {
        paletteGrid.innerHTML = KNEX_COLORS.map(c =>
          `<button type="button" data-upload-color="${c.hex}" data-upload-cname="${c.name}" class="w-6 h-6 rounded-full border border-white/30 hover:scale-110 transition cursor-pointer" style="background:${c.hex}" title="${c.name}"></button>`
        ).join('');
      }
      document.getElementById('btnOpenUploadModal')?.addEventListener('click', () => document.getElementById('uploadModal').classList.remove('hidden'));
      document.getElementById('btnCloseUploadModal')?.addEventListener('click', () => document.getElementById('uploadModal').classList.add('hidden'));
      document.getElementById('btnCancelUpload')?.addEventListener('click', () => document.getElementById('uploadModal').classList.add('hidden'));
      document.getElementById('stlDropZone')?.addEventListener('click', () => document.getElementById('stlFileInput').click());
      document.getElementById('stlFileInput')?.addEventListener('change', async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        state.pendingUpload.fileName = file.name;
        state.pendingUpload.buffer = await file.arrayBuffer();
        document.getElementById('stlFileNameLabel').textContent = `Archivo listo: ${file.name}`;
        const nameInput = document.getElementById('partNameInput');
        if (!nameInput.value) nameInput.value = file.name.replace(/\.stl$/i, '').replace(/[_-]+/g, ' ');
        document.getElementById('btnSaveStlPart').disabled = false;
      });
      paletteGrid?.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-upload-color]');
        if (!btn) return;
        state.pendingUpload.selectedColor = btn.dataset.uploadColor;
        document.getElementById('selectedColorName').textContent = `${btn.dataset.uploadCname} (${btn.dataset.uploadColor})`;
      });
      document.getElementById('customColorPicker')?.addEventListener('input', (e) => {
        state.pendingUpload.selectedColor = e.target.value;
        document.getElementById('selectedColorName').textContent = `Personalizado (${e.target.value})`;
      });
      document.getElementById('btnSaveStlPart')?.addEventListener('click', async () => {
        if (!state.pendingUpload.buffer) return;
        const newPart = {
          id: 'custom_' + Date.now(),
          name: document.getElementById('partNameInput').value.trim() || 'Pieza STL',
          category: document.getElementById('partCategoryInput').value,
          colorHex: state.pendingUpload.selectedColor,
          scale: parseFloat(document.getElementById('partScaleInput').value) || 1,
          stlBuffer: state.pendingUpload.buffer,
          autoDetectedPorts: true,
          ports: []
        };
        await getPartGeometry(newPart);
        if (db.db) await db.savePart(newPart);
        state.partsCatalog.push(newPart);
        renderCatalogUI();
        document.getElementById('uploadModal').classList.add('hidden');
        showToast(`Pieza "${newPart.name}" guardada en catálogo`, 'success');
      });

      document.getElementById('btnExitIsolateMode').addEventListener('click', toggleIsolateSubassembly);
      document.getElementById('btnPrevManualStep')?.addEventListener('click', () => stepAssemblyManual(-1));
      document.getElementById('btnNextManualStep')?.addEventListener('click', () => stepAssemblyManual(1));
      document.getElementById('btnExitManualStep')?.addEventListener('click', exitAssemblyManualSteps);
      document.getElementById('btnClosePartSpecModal').addEventListener('click', () => document.getElementById('partSpecModal').classList.add('hidden'));
      document.getElementById('btnOkPartSpecModal')?.addEventListener('click', () => document.getElementById('partSpecModal').classList.add('hidden'));
    }

    // =========================================================================
    // 16. ATAJOS DE TECLADO, MANUAL DE PASOS, CÁMARA Y ARRANQUE
    // =========================================================================
    function getOfficialKnexColorLabel(hex) {
      const found = KNEX_COLORS.find(c => c.hex.toLowerCase() === (hex || '').toLowerCase());
      return found ? found.name : hex;
    }

    function autoGenerateManualSteps() {
      const instances = state.sceneInstances.filter(i => i.mesh);
      if (instances.length === 0) {
        state.manualSteps = [];
        return;
      }

      // Ordenar por altura: primero las piezas de abajo y al final las de arriba.
      const enriched = instances.map((inst, orderIdx) => {
        inst.mesh.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(inst.mesh);
        return {
          inst,
          orderIdx,
          minY: box.min.y
        };
      }).sort((a, b) => a.minY - b.minY || a.orderIdx - b.orderIdx);

      // Cada lámina agrega como máximo tres piezas nuevas, siguiendo la altura.
      const maxPiecesPerStep = 3;
      const chunks = [];
      for (let start = 0; start < enriched.length; start += maxPiecesPerStep) {
        chunks.push(enriched.slice(start, start + maxPiecesPerStep));
      }
      const lowestY = enriched[0].minY;
      const highestY = enriched[enriched.length - 1].minY;
      const verticalRange = highestY - lowestY;
      const generatedSteps = chunks.map((chunk, index) => {
        const averageY = chunk.reduce((total, item) => total + item.minY, 0) / chunk.length;
        const progress = verticalRange > 0 ? (averageY - lowestY) / verticalRange : 0;
        const zone = progress < 0.2 ? 'Base' : progress < 0.8 ? 'Estructura intermedia' : 'Parte superior';
        return {
          title: `${zone} (${index + 1}/${chunks.length})`,
          uids: chunk.map(item => item.inst.uid)
        };
      });
      const generatedAt = Date.now();
      state.manualSteps = generatedSteps.map((step, index) => ({
        id: `mstep_${generatedAt}_${index}`,
        title: step.title,
        uids: step.uids
      }));
    }

    function renderStepSnapshot(stepUids, accumulatedUids) {
      const w = 900;
      const h = 525;
      const snapRenderer = getAuxiliaryRenderer(w, h);

      const prevBg = scene.background;
      const prevGridVis = gridHelper ? gridHelper.visible : true;
      const prevSubGridVis = subGridHelper ? subGridHelper.visible : true;
      const prevShadowVis = shadowPlane.visible;
      const prevGizmoVis = transformControls.visible;
      const prevVisMap = new Map();
      const prevEmissiveMap = new Map();
      state.sceneInstances.forEach(inst => {
        prevVisMap.set(inst.uid, inst.mesh.visible);
        prevEmissiveMap.set(inst.uid, getMeshMaterials(inst.mesh).map(material => ({
          hex: material.emissive?.getHex() ?? 0x000000,
          intensity: material.emissiveIntensity ?? 0
        })));
      });
      let dataUrl;

      try {
      scene.background = new THREE.Color(0xf8fafc);
      if (gridHelper) gridHelper.visible = false;
      if (subGridHelper) subGridHelper.visible = false;
      shadowPlane.visible = false;
      transformControls.visible = false;

      const stepSet = new Set(stepUids);
      const accSet = new Set(accumulatedUids);
      const visibleInsts = [];

      state.sceneInstances.forEach(inst => {
        const isShown = accSet.has(inst.uid);
        inst.mesh.visible = isShown;
        if (isShown) {
          visibleInsts.push(inst);
          if (stepSet.has(inst.uid)) {
            setMeshEmissive(inst.mesh, 0x567DF6, 0.28);
          } else {
            setMeshEmissive(inst.mesh, 0x000000, 0);
          }
        }
      });

      const box = new THREE.Box3();
      visibleInsts.forEach(inst => {
        inst.mesh.updateMatrixWorld(true);
        box.expandByObject(inst.mesh);
      });
      const center = new THREE.Vector3();
      const size = new THREE.Vector3();
      if (!box.isEmpty()) {
        box.getCenter(center);
        box.getSize(size);
      }

      const snapCam = new THREE.PerspectiveCamera(38, w / h, 0.1, 4000);
      const dist = Math.max(size.x, size.y, size.z, 55) * 1.95;
      snapCam.position.copy(center).add(new THREE.Vector3(dist * 0.72, dist * 0.62, dist * 0.72));
      snapCam.lookAt(center);
      snapCam.updateMatrixWorld(true);

      snapRenderer.render(scene, snapCam);
      dataUrl = snapRenderer.domElement.toDataURL('image/png');
      } finally {

      // Restaurar estado original de la escena
      scene.background = prevBg;
      if (gridHelper) gridHelper.visible = prevGridVis;
      if (subGridHelper) subGridHelper.visible = prevSubGridVis;
      shadowPlane.visible = prevShadowVis;
      transformControls.visible = prevGizmoVis;
      state.sceneInstances.forEach(inst => {
        inst.mesh.visible = prevVisMap.get(inst.uid);
        const em = prevEmissiveMap.get(inst.uid);
        if (em) {
          getMeshMaterials(inst.mesh).forEach((material, index) => {
            const previousMaterial = em[index];
            if (!previousMaterial || !material.emissive) return;
            material.emissive.setHex(previousMaterial.hex);
            material.emissiveIntensity = previousMaterial.intensity;
          });
        }
      });
      renderer.render(scene, activeCamera);
      }

      return dataUrl;
    }

    // En los conteos, cada acople compuesto equivale a sus dos conectores.
    function getCountableComponents(inst) {
      const compoundParts = {
        preloaded_grey_couple: ['preloaded_grey_connector_couple', 'preloaded_grey_connector_couple'],
        preloaded_blue_couple: ['preloaded_blue_connector_couple', 'preloaded_blue_connector_couple'],
        preloaded_grey_blue_couple: ['preloaded_grey_connector_couple', 'preloaded_blue_connector_couple']
      };
      const componentIds = compoundParts[inst.partId];
      if (!componentIds) {
        const part = state.partsCatalog.find(item => item.id === inst.partId);
        return [{ partId: inst.partId, name: part?.name || 'Pieza', category: part?.category || 'Otros', colorHex: inst.colorHex, qty: 1 }];
      }
      return componentIds.map(partId => {
        const part = state.partsCatalog.find(item => item.id === partId);
        return { partId, name: part?.name || 'Conector', category: 'Conectores', colorHex: part?.colorHex || inst.colorHex, qty: 1 };
      });
    }

    function renderManualBuilder() {
      const orgList = document.getElementById('manualStepsOrganizerList');
      const sheetsContainer = document.getElementById('manualSheetsContainer');
      const docTitle = document.getElementById('manualDocTitle');
      if (!orgList || !sheetsContainer) return;

      if (docTitle) docTitle.textContent = state.activeModelName;

      // Limpiar UIDs huérfanos si se eliminaron piezas
      const validUids = new Set(state.sceneInstances.map(i => i.uid));
      state.manualSteps.forEach(st => {
        st.uids = st.uids.filter(u => validUids.has(u));
      });

      if (state.manualSteps.length === 0) {
        orgList.innerHTML = `<div class="text-xs text-cad-muted py-6 text-center">No hay pasos configurados. Haz clic en <strong>Auto-Generar Pasos</strong>.</div>`;
        sheetsContainer.innerHTML = `<div class="bg-white text-slate-700 rounded-2xl p-10 text-center text-sm shadow">Agrega piezas al plano 3D y genera los pasos del instructivo.</div>`;
        return;
      }

      const assignedUids = new Set(state.manualSteps.flatMap(step => step.uids));
      const unassignedUids = state.sceneInstances
        .filter(inst => !assignedUids.has(inst.uid))
        .map(inst => inst.uid);
      if (unassignedUids.length > 0) {
        const finalStep = state.manualSteps[state.manualSteps.length - 1];
        finalStep.uids = Array.from(new Set([...finalStep.uids, ...unassignedUids]));
        scheduleAutoSave();
      }

      // Render organizador lateral
      orgList.innerHTML = state.manualSteps.map((st, idx) => `
        <div class="p-2.5 rounded-xl bg-cad-panel border border-cad-border space-y-2">
          <div class="flex items-center justify-between gap-1.5">
            <span class="px-2 py-0.5 rounded bg-[#567DF6] text-white font-mono text-[10px] font-bold shrink-0">PASO ${idx + 1}</span>
            <div class="flex items-center gap-1">
              <button data-mstep-up="${st.id}" class="px-1.5 py-0.5 rounded bg-cad-surface hover:bg-cad-border text-[10px] cursor-pointer" title="Subir paso">▲</button>
              <button data-mstep-down="${st.id}" class="px-1.5 py-0.5 rounded bg-cad-surface hover:bg-cad-border text-[10px] cursor-pointer" title="Bajar paso">▼</button>
              <button data-mstep-del="${st.id}" class="px-1.5 py-0.5 rounded bg-[#ED6762]/15 hover:bg-[#ED6762] text-[#ED6762] hover:text-white text-[10px] cursor-pointer" title="Eliminar paso">✕</button>
            </div>
          </div>
          <input data-mstep-title="${st.id}" type="text" value="${st.title.replace(/"/g, '&quot;')}" class="w-full px-2.5 py-1 rounded-lg bg-cad-bg border border-cad-border text-xs font-semibold text-cad-text focus:outline-none focus:border-[#567DF6]" />
          <div class="flex items-center justify-between text-[11px] text-cad-muted">
            <span>${new Set(st.uids).size} ${new Set(st.uids).size === 1 ? 'pieza' : 'piezas'} en este paso</span>
            <button data-mstep-assign="${st.id}" class="text-[#567DF6] hover:underline font-semibold cursor-pointer">+ Asignar selección</button>
          </div>
        </div>
      `).join('');

      // Render de Láminas Oficiales Estilo Instructivo K'nex
      const accumulatedUids = [];
      sheetsContainer.innerHTML = state.manualSteps.map((st, idx) => {
        const stepUids = Array.from(new Set(st.uids));
        stepUids.forEach(uid => {
          if (!accumulatedUids.includes(uid)) accumulatedUids.push(uid);
        });

        // Agrupar piezas requeridas en este paso por tipo + color oficial K'nex
        const reqMap = new Map();
        stepUids.forEach(uid => {
          const inst = state.sceneInstances.find(i => i.uid === uid);
          if (!inst) return;
          getCountableComponents(inst).forEach(component => {
            const key = `${component.partId}_${component.colorHex}`;
            if (!reqMap.has(key)) {
              reqMap.set(key, {
                name: component.name,
                colorHex: component.colorHex,
                colorName: getOfficialKnexColorLabel(component.colorHex),
                qty: 0
              });
            }
            reqMap.get(key).qty += component.qty;
          });
        });

        const reqItems = Array.from(reqMap.values());
        const snapshotUrl = stepUids.length > 0 ? renderStepSnapshot(stepUids, accumulatedUids) : '';

        return `
          <article class="knex-manual-sheet bg-white text-slate-900 rounded-2xl border-2 border-slate-300 shadow-lg overflow-hidden">
            <!-- Encabezado tipo Manual K'nex -->
            <div class="bg-[#2F3644] text-white px-4 py-2 flex items-center justify-between">
              <div class="flex items-center gap-2.5">
                <div class="w-7 h-7 rounded-lg bg-[#FFE870] text-[#2F3644] font-mono font-extrabold text-sm flex items-center justify-center shadow">
                  ${idx + 1}
                </div>
                <div>
                  <div class="text-[10px] font-mono uppercase tracking-widest text-slate-300">TK K'nex Lab • Guía de Ensamblaje</div>
                  <h4 data-sheet-title="${st.id}" class="font-bold text-sm sm:text-base text-white">${st.title}</h4>
                </div>
              </div>
              <span class="px-2 py-0.5 rounded-lg bg-white/10 font-mono text-[11px] text-[#13D18D] font-bold">
                Paso ${idx + 1} de ${state.manualSteps.length}
              </span>
            </div>

            <!-- Recuadro Superior de Piezas Exactas Requeridas con Color Oficial K'nex y Cantidad -->
            <div class="bg-slate-100 border-b-2 border-slate-300 px-4 py-2">
              <div class="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                Piezas requeridas en este paso:
              </div>
              ${reqItems.length === 0
                ? `<div class="text-xs text-slate-400 italic">Sin piezas asignadas a este paso todavía.</div>`
                : `<div class="flex flex-wrap gap-2">
                    ${reqItems.map(item => `
                      <div class="flex items-center gap-1.5 bg-white border border-slate-300 rounded-xl px-2.5 py-1 shadow-sm">
                        <span class="w-3.5 h-3.5 rounded-full border border-slate-400 shrink-0" style="background:${item.colorHex}"></span>
                        <span class="font-mono font-extrabold text-xs text-[#567DF6]">${item.qty}x</span>
                        <span class="font-semibold text-xs text-slate-800">${item.name}</span>
                      </div>
                    `).join('')}
                  </div>`
              }
            </div>

            <!-- Vista 3D del ensamblaje acumulado -->
            <div class="p-4 bg-[#f8fafc] flex flex-col items-center justify-center">
              ${snapshotUrl
                ? `<img src="${snapshotUrl}" alt="Paso ${idx + 1}" class="w-full max-h-[420px] object-contain rounded-xl border border-slate-200 bg-white" />`
                : `<div class="h-48 flex items-center justify-center text-xs text-slate-400">Asigna piezas para previsualizar el ensamblaje 3D</div>`
              }
              <div class="w-full flex items-center justify-between text-[11px] text-slate-500 mt-2.5 px-1 font-mono">
                <span>● Piezas resaltadas en azul: nuevas en este paso</span>
              </div>
            </div>
          </article>
        `;
      }).join('');
    }

    function openManualBuilderModal() {
      if (state.sceneInstances.length === 0) {
        showToast('Agrega al menos una pieza al plano antes de generar el manual', 'warning');
        return;
      }
      const validUids = new Set(state.sceneInstances.map(i => i.uid));
      const assignedCount = state.manualSteps.reduce((acc, st) => acc + st.uids.filter(u => validUids.has(u)).length, 0);
      if (state.manualSteps.length === 0 || assignedCount === 0) {
        autoGenerateManualSteps();
      }
      document.getElementById('manualBuilderModal').classList.remove('hidden');
      renderManualBuilder();
    }

    function zoomCamera(factor) {
      if (!Number.isFinite(factor) || factor <= 0) return;
      state.cameraFocusAnim = null;
      if (activeCamera.isOrthographicCamera) {
        activeCamera.zoom = THREE.MathUtils.clamp(activeCamera.zoom * factor, orbitControls.minZoom, orbitControls.maxZoom);
        activeCamera.updateProjectionMatrix();
      } else {
        const offset = activeCamera.position.clone().sub(orbitControls.target);
        const distance = THREE.MathUtils.clamp(offset.length() / factor, orbitControls.minDistance, orbitControls.maxDistance);
        activeCamera.position.copy(orbitControls.target).add(offset.normalize().multiplyScalar(distance));
      }
      orbitControls.update();
    }

    function fitCameraToModel() {
      const members = getActiveSelectionMembers();
      const targets = members.length > 0
        ? members
        : state.sceneInstances.filter(i => i.mesh && i.mesh.visible);

      if (targets.length === 0) {
        orbitControls.target.set(0, 0, 0);
        setCameraView(state.currentView === 'FREE' ? 'ISO' : state.currentView);
        return;
      }

      const box = new THREE.Box3();
      if (activeCamera.isOrthographicCamera && state.currentView === 'ISO' && gridHelper?.visible && members.length === 0) {
        box.set(new THREE.Vector3(-300, 0, -300), new THREE.Vector3(300, 0, 300));
      }
      targets.forEach(inst => {
        inst.mesh.updateMatrixWorld(true);
        box.expandByObject(inst.mesh);
      });
      const center = new THREE.Vector3();
      const size = new THREE.Vector3();
      box.getCenter(center);
      box.getSize(size);

      const dir = activeCamera.position.clone().sub(orbitControls.target).normalize();
      if (dir.lengthSq() < 0.001) dir.set(0.7, 0.6, 0.7).normalize();

      if (activeCamera.isOrthographicCamera) {
        const viewRight = new THREE.Vector3(1, 0, 0).applyQuaternion(activeCamera.quaternion);
        const viewUp = new THREE.Vector3(0, 1, 0).applyQuaternion(activeCamera.quaternion);
        const boxCorners = [];
        for (const x of [box.min.x, box.max.x]) {
          for (const y of [box.min.y, box.max.y]) {
            for (const z of [box.min.z, box.max.z]) boxCorners.push(new THREE.Vector3(x, y, z));
          }
        }
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, maxTowardCamera = 0;
        boxCorners.forEach(corner => {
          const offset = corner.sub(center);
          const x = offset.dot(viewRight);
          const y = offset.dot(viewUp);
          minX = Math.min(minX, x); maxX = Math.max(maxX, x);
          minY = Math.min(minY, y); maxY = Math.max(maxY, y);
          maxTowardCamera = Math.max(maxTowardCamera, offset.dot(dir));
        });
        const aspect = viewport.clientWidth / Math.max(viewport.clientHeight, 1);
        const margin = 0.96;
        activeCamera.zoom = THREE.MathUtils.clamp(Math.min(
          (frustumSize * aspect * margin) / Math.max(maxX - minX, 1),
          (frustumSize * margin) / Math.max(maxY - minY, 1)
        ), orbitControls.minZoom, orbitControls.maxZoom);
        activeCamera.updateProjectionMatrix();
        const distance = Math.max(state.currentView === 'ISO' ? 500 : 240, maxTowardCamera + 100);
        state.cameraFocusAnim = null;
        orbitControls.target.copy(center);
        activeCamera.position.copy(center).add(dir.multiplyScalar(distance));
        activeCamera.lookAt(center);
        orbitControls.update();
        return;
      }

      const dist = Math.max(size.x, size.y, size.z, 60) * 2.2;

      // En vista ORTO, alejar el zoom si está demasiado cerca para ver las piezas
      if (activeCamera.isOrthographicCamera) {
        const fitZoom = frustumSize / (Math.max(size.x, size.y, size.z, 60) * 1.4);
        activeCamera.zoom = Math.min(activeCamera.zoom, fitZoom);
        activeCamera.updateProjectionMatrix();
      }

      state.cameraFocusAnim = {
        targetPos: center.clone().add(dir.multiplyScalar(dist)),
        targetLook: center.clone()
      };
    }

    function stepAssemblyManual(delta) {
      const total = state.sceneInstances.length;
      if (total === 0) {
        showToast('Agrega piezas al plano para usar el manual de pasos', 'warning');
        return;
      }
      if (state.manualStepIndex === null) {
        state.manualStepIndex = delta > 0 ? 0 : total - 1;
      } else {
        state.manualStepIndex = Math.max(0, Math.min(total - 1, state.manualStepIndex + delta));
      }
      syncInstancesWithLayers();
      const hud = document.getElementById('manualStepHud');
      const label = document.getElementById('manualStepLabel');
      if (hud) hud.classList.remove('hidden');
      if (label) label.textContent = `${state.manualStepIndex + 1} / ${total}`;
      const stepInst = state.sceneInstances[state.manualStepIndex];
      if (stepInst && stepInst.mesh.visible) selectInstance(stepInst, false);
    }

    function exitAssemblyManualSteps() {
      state.manualStepIndex = null;
      document.getElementById('manualStepHud')?.classList.add('hidden');
      syncInstancesWithLayers();
    }

    function hideSelectedPieces() {
      const members = getActiveSelectionMembers();
      if (members.length === 0) return;
      members.forEach(m => state.hiddenInstanceUids.add(m.uid));
      selectInstance(null);
      syncInstancesWithLayers();
      pushHistorySnapshot();
      scheduleAutoSave();
      showToast(`Ocultadas ${members.length} ${members.length === 1 ? 'pieza' : 'piezas'} (Alt+H para mostrar)`, 'info');
    }

    function showAllHiddenPieces() {
      if (state.hiddenInstanceUids.size === 0) return;
      state.hiddenInstanceUids.clear();
      syncInstancesWithLayers();
      pushHistorySnapshot();
      scheduleAutoSave();
      showToast('Todas las piezas ocultas son visibles nuevamente', 'success');
    }

    window.addEventListener('keydown', async (e) => {
      state.altModifierPressed = e.altKey;
      const tag = (e.target && e.target.tagName) ? e.target.tagName.toUpperCase() : '';
      const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if (joinMode.active && e.key !== 'Escape' && e.key.toLowerCase() !== 'u') return;

      if (e.code === 'Space' && !isTyping) {
        if (!state.spaceKeyPressed) {
          state.spaceKeyPressed = true;
          updateOrbitMouseMapping();
          renderer.domElement.style.cursor = 'grab';
        }
        e.preventDefault();
        return;
      }

      if (isTyping) return;

      const ctrl = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      if (!ctrl && key === 'u' && !e.repeat) { e.preventDefault(); toggleJoinMode(); return; }

      if (ctrl && key === 'z') { e.preventDefault(); await undoAction(); return; }
      if (ctrl && key === 'y') { e.preventDefault(); await redoAction(); return; }
      if (ctrl && key === 'c') { e.preventDefault(); copySelectionToClipboard(); return; }
      if (ctrl && key === 'x') { e.preventDefault(); cutSelectionToClipboard(); return; }
      if (ctrl && key === 'v') { e.preventDefault(); await pasteFromClipboard(); return; }
      if (ctrl && key === 'd') { e.preventDefault(); await duplicateSelectedInstance(); return; }
      if (ctrl && key === 'a') {
        e.preventDefault();
        const allVis = state.sceneInstances.filter(i => i.mesh && i.mesh.visible && !isInstanceLocked(i));
        if (allVis.length > 0) {
          state.multiSelectedInstances = allVis;
          selectInstance(allVis[allVis.length - 1], true);
          showToast(`${allVis.length} piezas seleccionadas`, 'info');
        }
        return;
      }
      if (ctrl && e.shiftKey && key === 'g') { e.preventDefault(); ungroupSelectedPieces(); return; }
      if (ctrl && key === 'g') { e.preventDefault(); groupSelectedOrConnectedPieces(); return; }

      if (e.altKey && key === 'h') { e.preventDefault(); showAllHiddenPieces(); return; }
      if (!ctrl && key === 'h') { e.preventDefault(); hideSelectedPieces(); return; }

      if (!ctrl && key === 'w') { setToolMode('translate'); return; }
      if (!ctrl && key === 'e') { setToolMode('rotate'); return; }
      if (!ctrl && key === 'v') { setToolMode('drag'); return; }
      if (!ctrl && key === 'o') { setToolMode('orbit'); return; }
      if (!ctrl && key === 'r') {
        setToolMode('rotate');
        return;
      }
      if (!ctrl && key === 'g') { alignSelectedFlushToPlane(); return; }
      if (!ctrl && key === 'f') { fitCameraToModel(); return; }
      if (!ctrl && (e.key === '+' || e.code === 'NumpadAdd' || e.key === '=')) { e.preventDefault(); zoomCamera(1.25); return; }
      if (!ctrl && (e.key === '-' || e.code === 'NumpadSubtract')) { e.preventDefault(); zoomCamera(0.8); return; }
      if (!ctrl && key === 'd') { await duplicateSelectedInstance(); return; }

      if (!ctrl && key === '1') { setCameraView('FRONT'); return; }
      if (!ctrl && key === '2') { setCameraView('TOP'); return; }
      if (!ctrl && key === '3') { setCameraView('RIGHT'); return; }
      if (!ctrl && key === '0') { setCameraView('ISO'); return; }

      if (e.key === 'ArrowLeft') { e.preventDefault(); stepAssemblyManual(-1); return; }
      if (e.key === 'ArrowRight') { e.preventDefault(); stepAssemblyManual(1); return; }

      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        deleteSelectedInstance();
        return;
      }

      if (e.key === 'Escape') {
        hideCanvasOverlays();
        if (state.portEditor.active) exitPortEditor();
        else if (joinMode.active) stopJoinMode();
        else if (state.manualStepIndex !== null) exitAssemblyManualSteps();
        else if (state.isIsolatedMode) toggleIsolateSubassembly();
        else if (faceAlignState.active) cancelFaceAlignment(true);
        else if (!document.getElementById('mainStudioHeader').classList.contains('hidden') === false) togglePresentation(true);
        else selectInstance(null);
      }
    });

    window.addEventListener('keyup', (e) => {
      if (e.key === 'Alt') state.altModifierPressed = false;
      if (e.code === 'Space') {
        state.spaceKeyPressed = false;
        updateOrbitMouseMapping();
        renderer.domElement.style.cursor = state.transformMode === 'orbit' ? 'grab' : 'default';
      }
    });
    window.addEventListener('blur', () => {
      state.altModifierPressed = false;
      state.spaceKeyPressed = false;
    });

    function onWindowResize(preserveCamera = false) {
      const w = viewport.clientWidth || window.innerWidth;
      const h = viewport.clientHeight || window.innerHeight;
      const asp = w / Math.max(h, 1);

      orthoCamera.left = (frustumSize * asp) / -2;
      orthoCamera.right = (frustumSize * asp) / 2;
      orthoCamera.top = frustumSize / 2;
      orthoCamera.bottom = frustumSize / -2;
      orthoCamera.updateProjectionMatrix();

      perspCamera.aspect = asp;
      perspCamera.updateProjectionMatrix();

      renderer.setSize(w, h);
      if (!preserveCamera && state.currentView === 'ISO' && activeCamera.isOrthographicCamera) {
        setCameraView('ISO');
      }
    }
    window.addEventListener('resize', () => onWindowResize());

    function animate() {
      requestAnimationFrame(animate);
      const expectedBackground = state.theme === 'dark' ? 0x232833 : 0xf8fafc;
      if (scene.background?.isColor && scene.background.getHex() !== expectedBackground) {
        scene.background.setHex(expectedBackground);
      }
      if (state.cameraFocusAnim) {
        activeCamera.position.lerp(state.cameraFocusAnim.targetPos, 0.16);
        orbitControls.target.lerp(state.cameraFocusAnim.targetLook, 0.16);
        if (activeCamera.position.distanceTo(state.cameraFocusAnim.targetPos) < 0.4) {
          activeCamera.position.copy(state.cameraFocusAnim.targetPos);
          orbitControls.target.copy(state.cameraFocusAnim.targetLook);
          state.cameraFocusAnim = null;
        }
      }
      orbitControls.update();
      syncViewCubeOrientation();
      updateSceneNotesPositions();
      updateAnchoredFlexibleRods();
      if (quickJointRotationGizmo) updateQuickJointRotationGizmoPose();
      if (selectionRotationGizmo) updateSelectionRotationGizmoPose();
      renderer.render(scene, activeCamera);
    }

    async function initApp() {
      applyTheme(state.theme);
      setupUIEvents();
      initMobileAndPwaSupport({ showToast });
      setCameraView('ISO');

      try {
        await db.init();
        const customParts = await db.getAllParts();
        state.partsCatalog = [...PRELOADED_PARTS, ...customParts];
        state.savedModels = await db.getAllModels();
      } catch (err) {
        console.warn('IndexedDB no disponible, usando catálogo en memoria:', err);
        state.partsCatalog = [...PRELOADED_PARTS];
        state.savedModels = [];
      }

      renderCatalogUI();
      renderSavedModelsLobby();
      renderLayersMenu();
      onWindowResize();
      animate();
    }

    initApp();
