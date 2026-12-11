import * as THREE from 'three';

export const state = {
      theme: localStorage.getItem('knex_studio_theme') || 'dark',
      partsCatalog: [],
      savedModels: [],
      activeModelId: null,
      activeModelName: 'Modelo Nuevo',
      modelSearchQuery: '',
      renamingModelId: null,
      autosaveTimer: null,
      geometryCache: new Map(),
      sceneInstances: [],
      layers: [
        { id: 'layer_default', name: 'Capa Base', visible: true, locked: false }
      ],
      activeLayerId: 'layer_default',
      sceneNotes: [],
      historyStack: [],
      historyIndex: -1,
      isRestoringHistory: false,
      selectedInstance: null,
      inspectorOpen: false,
      multiSelectedInstances: [],
      gizmoProxy: new THREE.Object3D(),
      gizmoProxyLastPos: new THREE.Vector3(),
      gizmoProxyLastQuat: new THREE.Quaternion(),
      currentView: 'ISO',
      isOrthographic: true,
      anchoredFlexibleRodsDirty: true,
      altModifierPressed: false,
      gizmoIndependent: false,
      gizmoIndependentReleased: false,
      transformMode: 'drag', // 'drag' | 'orbit' | 'translate' | 'rotate'
      portSnapEnabled: true,
      moveStep: 0,
      rotStepDeg: 45,
      filterCategory: 'ALL',
      searchQuery: '',
      clipboardItems: [],
      isIsolatedMode: false,
      isolatedBackupVisibility: new Map(),
      hiddenInstanceUids: new Set(),
      manualStepIndex: null,
      manualSteps: [],
      spaceKeyPressed: false,
      cameraFocusAnim: null,
      portEditor: {
        active: false,
        partId: null,
        selectedType: 'slot',
        markersGroup: new THREE.Group()
      },
      pendingUpload: {
        fileName: '',
        buffer: null,
        selectedColor: '#ED1C24'
      }
    };
