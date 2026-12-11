import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { RouterSimulation } from '../engine/RouterSimulation';
import { SoundEngine } from '../engine/SoundEngine';
import {
  CameraPreset,
  HandTrackingFrame,
  ProjectedLabel,
  ServerNodeState,
} from '../types/router';
import {
  BUNKER_CEILING_Y,
  BUNKER_RADIUS,
  BunkerEnvironmentRig,
  buildBunkerArchitecture,
  computeNodeRingRadius,
  computePortsPerNode,
} from './bunkerArchitecture';
import { BunkerTextureSet, createBunkerTextures } from './bunkerTextures';
import { CablePhysicsSystem } from './CablePhysicsSystem';
import {
  MainServerRig,
  ServerNodeRackRig,
  buildMainServerMonolith,
  buildServerNodeRack,
} from './serverHardware';
import {
  NocDisplaysAndDesksRig,
  buildNocDisplaysAndDesks,
} from './nocDisplaysAndDesks';
import {
  ServerCrewAndRobotsRig,
  buildServerCrewAndRobots,
} from './serverPersonnelAndRobots';

export interface SceneCallbacks {
  onSelectEntity: (id: string | null) => void;
  onHoverEntity: (id: string | null) => void;
  onLabelsUpdate: (labels: ProjectedLabel[]) => void;
  onToggleRoomLights: (nextOn: boolean) => void;
  onOpenScreen: (targetId: string) => void;
  onContextLost: (lost: boolean) => void;
}

export interface HandPickFeedback {
  hoveredId: string | null;
  snappedScreenX: number | null;
  snappedScreenY: number | null;
}

interface CameraGoal {
  position: THREE.Vector3;
  target: THREE.Vector3;
}

function detectSoftwareWebGL(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vProj = new THREE.Vector3();
const _vOffset = new THREE.Vector3();
const _vPrevWorldPt = new THREE.Vector3();
const _vCurrWorldPt = new THREE.Vector3();
const _vPointerVel = new THREE.Vector3();
const _spherical = new THREE.Spherical();
const _ndc = new THREE.Vector2();
const _bgColorOn = new THREE.Color(0x161b24);
const _bgColorOff = new THREE.Color(0x090d14);
const _bgCurrent = new THREE.Color(0x161b24);

export class RouterSceneController {
  private container: HTMLElement;
  private sim: RouterSimulation;
  private sound: SoundEngine;
  private callbacks: SceneCallbacks;
  private isSoftwareGl: boolean;

  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private fog: THREE.FogExp2;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;

  private textures: BunkerTextureSet;
  private bunkerRig: BunkerEnvironmentRig;
  private mainServer: MainServerRig;
  private nodeRacks: ServerNodeRackRig[] = [];
  private cablePhysics: CablePhysicsSystem;
  private nocDisplaysRig: NocDisplaysAndDesksRig;
  private crewAndRobotsRig: ServerCrewAndRobotsRig;

  // Glossy Natural 4500K Overhead Data-Hall Lighting Rig + Specular Bay Lights (clean dark mode when OFF!)
  private hemiLight: THREE.HemisphereLight;
  private overheadDirLight: THREE.DirectionalLight;
  private fillDirLight: THREE.DirectionalLight;
  private keySpotLight: THREE.SpotLight;
  private ceilingBayLights: THREE.PointLight[] = [];
  private corePointLight: THREE.PointLight;
  private switchboardAccentLight: THREE.PointLight;
  private roomLightsOn = true;
  private roomLightLevel = 1.0;
  private fanRgbOn = true;

  // Targeting laser link line
  private targetBeamLine: THREE.Line;
  private targetBeamPositions: Float32Array;
  private targetBeamMat: THREE.LineBasicMaterial;
  private targetBeamAlpha = 0;

  // Raycasting & interaction
  private raycaster = new THREE.Raycaster();
  private pickables: THREE.Object3D[] = [];
  private screenPickables: THREE.Object3D[] = [];
  private pointerNdc = new THREE.Vector2(-99, -99);
  private prevPointerInitialized = false;
  private lastHoverCheck = 0;
  private lastCableSoundAt = 0;
  private lastScreenUpdate = 0;
  private hoveredId: string | null = null;
  private externalHoverId: string | null = null;
  private selectedId: string | null = null;
  private isPointerDown = false;
  private pointerDownPos = { x: 0, y: 0 };

  // Hand control state
  private handControlActive = false;
  private handHoveredId: string | null = null;
  private prevHandWorldPt = new THREE.Vector3();
  private hasPrevHandWorld = false;

  // Camera state
  private cameraGoal: CameraGoal | null = null;
  private autoOrbit = true;
  private showLabels = false;
  private lastLabelEmit = 0;
  private prevSpikeActive = false;
  private spikeSmooth = 0;

  // Loop management
  private frameId = 0;
  private disposed = false;
  private lastFrameTime = performance.now();
  private elapsed = 0;
  private unsubTopology: (() => void) | null = null;

  constructor(
    container: HTMLElement,
    sim: RouterSimulation,
    sound: SoundEngine,
    callbacks: SceneCallbacks
  ) {
    this.container = container;
    this.sim = sim;
    this.sound = sound;
    this.callbacks = callbacks;
    this.isSoftwareGl = detectSoftwareWebGL();

    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);

    // 1. Modern GPU WebGLRenderer with ACES Filmic Tone Mapping & Soft Shadows
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2)
    );
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.94;
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    // 2. Scene + Restrained Matte-Satin IBL Reflections (zero plastic glare)
    this.scene = new THREE.Scene();
    this.scene.background = _bgCurrent.clone();
    this.fog = new THREE.FogExp2(0x141820, 0.012);
    this.scene.fog = this.fog;

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.34;
    pmrem.dispose();

    // 3. Full-Freedom Camera (Unlocked polar range so user can look at the ROOF, floating screens, and zoom way out!)
    this.camera = new THREE.PerspectiveCamera(50, width / height, 0.25, 110);
    this.camera.position.set(15.2, 6.8, 14.0);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = !this.isSoftwareGl;
    this.controls.dampingFactor = 0.065;
    this.controls.enablePan = true;
    this.controls.panSpeed = 0.7;
    this.controls.minDistance = 3.2;
    this.controls.maxDistance = 24.0;
    this.controls.minPolarAngle = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.82;
    this.controls.target.set(0, 3.8, 0);
    this.controls.addEventListener('start', this.onControlsStart);

    // 4. Restrained Natural Overhead Lighting (softer lights-ON, genuinely dark lights-OFF!)
    this.hemiLight = new THREE.HemisphereLight(0xdce6f2, 0x262c35, 0.56);
    this.scene.add(this.hemiLight);

    this.overheadDirLight = new THREE.DirectionalLight(0xf2f4f8, 1.12);
    this.overheadDirLight.position.set(10, BUNKER_CEILING_Y - 0.6, 10);
    if (!this.isSoftwareGl) {
      this.overheadDirLight.castShadow = true;
      this.overheadDirLight.shadow.mapSize.set(2048, 2048);
      const d = 19;
      this.overheadDirLight.shadow.camera.left = -d;
      this.overheadDirLight.shadow.camera.right = d;
      this.overheadDirLight.shadow.camera.top = d;
      this.overheadDirLight.shadow.camera.bottom = -d;
      this.overheadDirLight.shadow.camera.near = 2;
      this.overheadDirLight.shadow.camera.far = 48;
      this.overheadDirLight.shadow.bias = -0.0005;
      this.overheadDirLight.shadow.normalBias = 0.03;
    }
    this.scene.add(this.overheadDirLight);

    this.fillDirLight = new THREE.DirectionalLight(0xc2d4ea, 0.4);
    this.fillDirLight.position.set(-14, 12, -12);
    this.scene.add(this.fillDirLight);

    this.keySpotLight = new THREE.SpotLight(
      0xebf2fc,
      36,
      46,
      Math.PI * 0.44,
      0.65,
      1.35
    );
    this.keySpotLight.position.set(0, BUNKER_CEILING_Y - 0.9, 0);
    this.keySpotLight.target.position.set(0, 0.8, 0);
    this.scene.add(this.keySpotLight);
    this.scene.add(this.keySpotLight.target);

    // 4 Restrained Ceiling Bay PointLights (dim soft fill ON, completely off in dark mode)
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const bayLight = new THREE.PointLight(0xe4edf8, 11.5, 22, 1.6);
      bayLight.position.set(
        Math.cos(a) * 11.5,
        BUNKER_CEILING_Y - 2.0,
        Math.sin(a) * 11.5
      );
      this.scene.add(bayLight);
      this.ceilingBayLights.push(bayLight);
    }

    // Subtle localized Optical Core glow light
    this.corePointLight = new THREE.PointLight(0x38bdf8, 4.5, 11, 1.8);
    this.corePointLight.position.set(0, 4.0, 0);
    this.scene.add(this.corePointLight);

    // 5. Generate Procedural Realistic Data-Center PBR Textures
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.textures = createBunkerTextures(maxAniso);

    // 6. Build Room Architecture
    const nodeAngles = this.sim.nodes.map((n) => n.angle);
    this.bunkerRig = buildBunkerArchitecture(this.textures, nodeAngles);
    this.scene.add(this.bunkerRig.group);
    this.pickables.push(this.bunkerRig.switchboardHitProxy);

    this.switchboardAccentLight = new THREE.PointLight(0xfef08a, 1.4, 6.5, 1.7);
    const swPos = this.bunkerRig.switchboardWorldPos;
    const toCenter = _vA.set(-swPos.x, 0, -swPos.z).normalize();
    this.switchboardAccentLight.position.set(
      swPos.x + toCenter.x * 1.1,
      swPos.y + 0.9,
      swPos.z + toCenter.z * 1.1
    );
    this.scene.add(this.switchboardAccentLight);

    // 7. Build Main Server & Dynamic Real Swarm Instance Node Racks
    const initialRingR = computeNodeRingRadius(this.sim.nodes.length);
    const initialPorts = computePortsPerNode(this.sim.nodes.length);

    this.mainServer = buildMainServerMonolith(
      this.textures,
      nodeAngles,
      this.isSoftwareGl
    );
    this.scene.add(this.mainServer.group);

    this.nodeRacks = this.sim.nodes.map((node, idx) => {
      const rack = buildServerNodeRack(
        node,
        idx,
        this.textures,
        initialRingR,
        initialPorts
      );
      this.scene.add(rack.group);
      return rack;
    });

    // 7b. Build NOC Big Display Screens, Ergonomic Desktop Workstations, Engineers & Maintenance Robots
    this.nocDisplaysRig = buildNocDisplaysAndDesks(
      maxAniso,
      this.textures.contactShadow,
      this.isSoftwareGl
    );
    this.scene.add(this.nocDisplaysRig.group);

    this.crewAndRobotsRig = buildServerCrewAndRobots(
      this.nocDisplaysRig.seatAnchors,
      nodeAngles,
      initialRingR,
      this.textures.contactShadow,
      this.isSoftwareGl
    );
    this.scene.add(this.crewAndRobotsRig.group);

    this.refreshPickables();

    // 8. Build Heavy Dual-Layer Fiber-Optic Physics Cables
    this.cablePhysics = new CablePhysicsSystem(
      this.bunkerRig.ceilingHubAnchors,
      this.bunkerRig.ceilingOuterAnchors,
      this.mainServer.crownRoofSockets,
      this.mainServer.crownOuterSockets,
      this.mainServer.perNodePortSockets,
      this.nodeRacks.map((r) => r.portSockets),
      this.textures
    );
    this.scene.add(this.cablePhysics.group);

    // Automatically rebuild 3D racks, cooling pipes, manifolds & fiber cables whenever real Swarm instance list changes!
    this.unsubTopology = this.sim.onTopologyChange((liveNodes) => {
      this.rebuildNodeTopology(liveNodes);
    });

    // 9. Targeting Laser Link Line
    this.targetBeamPositions = new Float32Array(24 * 3);
    const beamGeo = new THREE.BufferGeometry();
    beamGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(this.targetBeamPositions, 3)
    );
    this.targetBeamMat = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.targetBeamLine = new THREE.Line(beamGeo, this.targetBeamMat);
    this.targetBeamLine.frustumCulled = false;
    this.scene.add(this.targetBeamLine);

    // 10. Subtle Selective Bloom Post-Processing (makes inner fiber-optic cores & LEDs pop cleanly!)
    if (!this.isSoftwareGl) {
      this.composer = new EffectComposer(this.renderer);
      this.composer.addPass(new RenderPass(this.scene, this.camera));

      this.bloomPass = new UnrealBloomPass(
        new THREE.Vector2(width, height),
        0.22,
        0.34,
        0.84
      );
      this.composer.addPass(this.bloomPass);
      this.renderer.compile(this.scene, this.camera);
    }

    const dom = this.renderer.domElement;
    dom.addEventListener('pointermove', this.onPointerMove);
    dom.addEventListener('pointerdown', this.onPointerDown);
    dom.addEventListener('pointerup', this.onPointerUp);
    dom.addEventListener('dblclick', this.onDoubleClick);
    dom.addEventListener('webglcontextlost', this.onWebglContextLost);
    dom.addEventListener('webglcontextrestored', this.onWebglContextRestored);
    window.addEventListener('resize', this.onResize);

    this.lastFrameTime = performance.now();
    this.tick();
  }

  private refreshPickables() {
    this.pickables = [
      this.bunkerRig.switchboardHitProxy,
      this.mainServer.hitProxy,
      ...this.nodeRacks.map((r) => r.hitProxy),
    ];
    this.screenPickables = [
      ...this.mainServer.screenMeshes,
      ...this.nodeRacks.flatMap((r) => r.screenMeshes),
      ...this.nocDisplaysRig.screenPickables,
    ];
  }

  private rebuildNodeTopology(liveNodes: ServerNodeState[]) {
    if (this.disposed) return;

    const nodeAngles = liveNodes.map((n) => n.angle);
    const ringRadius = computeNodeRingRadius(liveNodes.length);
    const portsPerNode = computePortsPerNode(liveNodes.length);

    // 1. Rebuild floor grates, mounting pads & twin liquid-cooling pipes
    this.bunkerRig.rebuildNodeFloorRig(nodeAngles, ringRadius);

    // 2. Rebuild Main Server node patch manifolds
    const mainNodePorts = this.mainServer.rebuildNodeManifolds(
      nodeAngles,
      portsPerNode
    );

    // 3. Dispose & remove previous racks, spawn exact real Swarm instance racks!
    for (const oldRack of this.nodeRacks) {
      this.scene.remove(oldRack.group);
      oldRack.dispose();
      oldRack.group.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry?.dispose();
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => m.dispose());
          } else if (obj.material) {
            obj.material.dispose();
          }
        }
      });
    }

    this.nodeRacks = liveNodes.map((node, idx) => {
      const rack = buildServerNodeRack(
        node,
        idx,
        this.textures,
        ringRadius,
        portsPerNode
      );
      this.scene.add(rack.group);
      return rack;
    });

    this.crewAndRobotsRig.syncRingTopology(nodeAngles, ringRadius);
    this.refreshPickables();

    // 4. Rebuild full dual-layer fiber-optic cable harness matching the exact real sockets!
    this.scene.remove(this.cablePhysics.group);
    this.cablePhysics.dispose();
    this.cablePhysics = new CablePhysicsSystem(
      this.bunkerRig.ceilingHubAnchors,
      this.bunkerRig.ceilingOuterAnchors,
      this.mainServer.crownRoofSockets,
      this.mainServer.crownOuterSockets,
      mainNodePorts,
      this.nodeRacks.map((r) => r.portSockets),
      this.textures
    );
    this.cablePhysics.setRoomLightLevel(this.roomLightLevel, _bgCurrent.getHex());
    this.scene.add(this.cablePhysics.group);
    this.lastScreenUpdate = 0; // Immediately refresh all 3D LCD screens
  }

  public setAutoOrbit(enabled: boolean) {
    this.autoOrbit = enabled;
  }

  public setShowLabels(show: boolean) {
    this.showLabels = show;
    if (!show) {
      this.callbacks.onLabelsUpdate([]);
    }
  }

  public setRoomLights(on: boolean, playSound = false) {
    if (this.roomLightsOn === on) return;
    this.roomLightsOn = on;
    this.bunkerRig.setRoomLightsState(on);
    if (playSound) {
      this.sound.playBreakerSwitch(on);
    }
  }

  public toggleRoomLights(notifyReact = true) {
    const next = !this.roomLightsOn;
    this.setRoomLights(next, true);
    if (notifyReact) {
      this.callbacks.onToggleRoomLights(next);
    }
  }

  public setFanRgb(on: boolean) {
    this.fanRgbOn = on;
  }

  public focusSwitchboard() {
    const sw = this.bunkerRig.switchboardWorldPos;
    const toCenter = _vA.set(-sw.x, 0, -sw.z).normalize();
    const camPos = sw.clone().addScaledVector(toCenter, 4.6);
    camPos.y = sw.y + 0.35;
    this.cameraGoal = {
      position: camPos,
      target: sw.clone(),
    };
  }

  public setSelectedEntity(id: string | null) {
    this.selectedId = id;
    if (!id) {
      this.setCameraPreset('orbital');
    }
  }

  public resetView() {
    this.selectedId = null;
    this.externalHoverId = null;
    this.autoOrbit = true;
    this.controls.enableDamping = true;
    this.setCameraPreset('orbital');
  }

  public setExternalHoverEntity(id: string | null) {
    this.externalHoverId = id;
  }

  public setCameraPreset(preset: CameraPreset) {
    switch (preset) {
      case 'core':
        this.cameraGoal = {
          position: new THREE.Vector3(6.2, 5.8, 5.8),
          target: new THREE.Vector3(0, 4.7, 0),
        };
        break;
      case 'tactical':
        this.cameraGoal = {
          position: new THREE.Vector3(1.2, 12.8, 17.6),
          target: new THREE.Vector3(0, 2.8, 0),
        };
        break;
      case 'low-angle':
        this.cameraGoal = {
          position: new THREE.Vector3(-12.2, 2.1, 11.4),
          target: new THREE.Vector3(0, 10.6, 0),
        };
        break;
      case 'orbital':
      default:
        this.cameraGoal = {
          position: new THREE.Vector3(15.2, 6.8, 14.0),
          target: new THREE.Vector3(0, 3.8, 0),
        };
        break;
    }
  }

  public zoomByStep(dir: 'in' | 'out') {
    this.cameraGoal = null;
    _vOffset.subVectors(this.camera.position, this.controls.target);
    const currentDist = _vOffset.length();
    const factor = dir === 'in' ? 0.8 : 1.24;
    const nextDist = THREE.MathUtils.clamp(
      currentDist * factor,
      this.controls.minDistance,
      this.controls.maxDistance
    );
    _vOffset.setLength(nextDist);
    this.camera.position.copy(this.controls.target).add(_vOffset);
    this.clampCameraInsideBunker();
  }

  public focusEntity(id: string, selectIt = true) {
    if (id === 'switchboard') {
      this.focusSwitchboard();
      return;
    }
    if (selectIt) {
      this.selectedId = id;
    }
    if (id === 'router') {
      this.setCameraPreset('core');
      return;
    }
    const rack = this.nodeRacks.find((r) => r.nodeId === id);
    if (!rack) return;

    // Position camera cleanly on the OUTWARD side of the rack facing BOTH its 3 RGB fans AND its floating connected screen!
    const dirOutward = _vA.copy(rack.position).normalize();
    const sideDir = _vB.set(-dirOutward.z, 0, dirOutward.x);
    const camPos = rack.position
      .clone()
      .addScaledVector(dirOutward, 5.1)
      .addScaledVector(sideDir, 1.35);
    camPos.y = 3.9;

    this.cameraGoal = {
      position: camPos,
      target: new THREE.Vector3(rack.position.x, 3.4, rack.position.z),
    };
  }

  public setHandControlActive(active: boolean) {
    this.handControlActive = active;
    if (!active) {
      this.handHoveredId = null;
      this.hasPrevHandWorld = false;
    }
  }

  /**
   * Applies live hand tracking frame to 3D camera, cables, and node targeting.
   * When isOverUi === true, 3D camera movement & cable swiping pause so clicking control panel buttons is rock-solid!
   */
  public applyHandFrame(
    frame: HandTrackingFrame,
    isOverUi = false
  ): HandPickFeedback {
    if (!this.handControlActive || !frame.detected) {
      this.handHoveredId = null;
      this.hasPrevHandWorld = false;
      return { hoveredId: null, snappedScreenX: null, snappedScreenY: null };
    }

    // If fingertip is hovering over a UI Control Dock button/slider, freeze 3D camera & cable drag!
    if (isOverUi) {
      this.handHoveredId = null;
      this.hasPrevHandWorld = false;
      return { hoveredId: null, snappedScreenX: null, snappedScreenY: null };
    }

    // 1. Two-hand spread/close zoom OR pinch-drag zoom
    if (Math.abs(frame.zoomDelta) > 0.0005) {
      this.cameraGoal = null;
      _vOffset.subVectors(this.camera.position, this.controls.target);
      const dist = _vOffset.length();
      const nextDist = THREE.MathUtils.clamp(
        dist * (1 - frame.zoomDelta * 2.2),
        this.controls.minDistance,
        this.controls.maxDistance
      );
      _vOffset.setLength(nextDist);
      this.camera.position.copy(this.controls.target).add(_vOffset);
      this.clampCameraInsideBunker();
    }

    // 2. Open-hand 360 orbit (including looking up at the roof!)
    if (frame.gesture === 'orbit') {
      this.cameraGoal = null;
      _vOffset.subVectors(this.camera.position, this.controls.target);
      _spherical.setFromVector3(_vOffset);
      _spherical.theta -= frame.deltaX * 2.6;
      _spherical.phi = THREE.MathUtils.clamp(
        _spherical.phi - frame.deltaY * 1.85,
        this.controls.minPolarAngle,
        this.controls.maxPolarAngle
      );
      _vOffset.setFromSpherical(_spherical);
      this.camera.position.copy(this.controls.target).add(_vOffset);
      this.clampCameraInsideBunker();
    }

    // 3. Two-finger vertical camera elevation
    if (frame.gesture === 'height' && Math.abs(frame.heightDelta) > 0.0005) {
      this.cameraGoal = null;
      const dy = frame.heightDelta * 11.5;
      this.camera.position.y = THREE.MathUtils.clamp(
        this.camera.position.y + dy,
        1.1,
        BUNKER_CEILING_Y - 1.4
      );
      this.controls.target.y = THREE.MathUtils.clamp(
        this.controls.target.y + dy * 0.55,
        1.2,
        12.5
      );
      this.clampCameraInsideBunker();
    }

    // 4. Weighted Hand-to-Cable Interaction (only strong wave/pinch imparts noticeable swing)
    _ndc.set(frame.cursorX * 2 - 1, -(frame.cursorY * 2 - 1));
    this.raycaster.setFromCamera(_ndc, this.camera);
    const sampleDepth = this.camera.position.distanceTo(this.controls.target);
    _vCurrWorldPt
      .copy(this.raycaster.ray.origin)
      .addScaledVector(this.raycaster.ray.direction, sampleDepth);

    if (this.hasPrevHandWorld) {
      _vPointerVel.subVectors(_vCurrWorldPt, this.prevHandWorldPt);
      const isBriskWave = _vPointerVel.length() > 0.55;
      const touch = this.cablePhysics.applyPointerInteraction(
        this.raycaster.ray.origin,
        this.raycaster.ray.direction,
        _vPointerVel,
        isBriskWave
      );
      if (touch.touchedCount > 0 && touch.maxImpulse > 0.04) {
        this.triggerCableSound(touch.maxImpulse);
      }
    }
    this.prevHandWorldPt.copy(_vCurrWorldPt);
    this.hasPrevHandWorld = true;

    // 5. Finger Pointing & Magnetic Snapping to Main Server, 7 Racks, OR Wall Switchboard
    let bestId: string | null = null;
    let bestDist = 0.095;
    let snappedX: number | null = null;
    let snappedY: number | null = null;

    const candidates: Array<{ id: string; pos: THREE.Vector3 }> = [
      { id: 'router', pos: _vA.set(0, 4.4, 0) },
      { id: 'switchboard', pos: this.bunkerRig.switchboardWorldPos },
    ];
    for (let i = 0; i < this.nodeRacks.length; i++) {
      const r = this.nodeRacks[i];
      candidates.push({
        id: r.nodeId,
        pos: new THREE.Vector3(r.position.x, 3.2, r.position.z),
      });
    }

    for (let i = 0; i < candidates.length; i++) {
      _vProj.copy(candidates[i].pos).project(this.camera);
      if (_vProj.z > 1) continue;
      const sx = (_vProj.x + 1) * 0.5;
      const sy = (-_vProj.y + 1) * 0.5;
      const d = Math.hypot(sx - frame.cursorX, sy - frame.cursorY);
      if (d < bestDist) {
        bestDist = d;
        bestId = candidates[i].id;
        snappedX = sx;
        snappedY = sy;
      }
    }

    this.handHoveredId = bestId;

    // Single-pinch on any 3D server screen opens full-screen; single-pinch on Wall Switchboard toggles lights; Double-pinch focuses server!
    if (frame.pinchJustClicked) {
      const screenHits = this.raycaster.intersectObjects(this.screenPickables, false);
      if (screenHits.length > 0) {
        const targetId = screenHits[0].object.userData.screenTarget as string | undefined;
        if (targetId) {
          this.callbacks.onOpenScreen(targetId);
          this.sound.playUiClick();
          return {
            hoveredId: bestId,
            snappedScreenX: snappedX,
            snappedScreenY: snappedY,
          };
        }
      }
    }

    if (frame.pinchJustClicked && bestId === 'switchboard') {
      this.toggleRoomLights(true);
    } else if (frame.pinchDoubleClicked && bestId && bestId !== 'switchboard') {
      this.focusEntity(bestId, true);
      this.callbacks.onSelectEntity(bestId);
      this.sound.playSelectWhoosh();
    }

    return {
      hoveredId: bestId,
      snappedScreenX: snappedX,
      snappedScreenY: snappedY,
    };
  }

  private updatePointerNdc(e: PointerEvent | MouseEvent) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNdc.x = ((e.clientX - rect.left) / Math.max(rect.width, 1)) * 2 - 1;
    this.pointerNdc.y = -((e.clientY - rect.top) / Math.max(rect.height, 1)) * 2 + 1;
  }

  private onPointerMove = (e: PointerEvent) => {
    this.updatePointerNdc(e);
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);

    const distToCenter = Math.min(
      13.0,
      this.camera.position.distanceTo(this.controls.target)
    );
    _vCurrWorldPt
      .copy(this.raycaster.ray.origin)
      .addScaledVector(this.raycaster.ray.direction, distToCenter);

    if (this.prevPointerInitialized) {
      _vPointerVel.subVectors(_vCurrWorldPt, _vPrevWorldPt);
      if (!this.isPointerDown) {
        const touch = this.cablePhysics.applyPointerInteraction(
          this.raycaster.ray.origin,
          this.raycaster.ray.direction,
          _vPointerVel,
          false
        );
        if (touch.touchedCount > 0 && touch.maxImpulse > 0.045) {
          this.triggerCableSound(touch.maxImpulse);
        }
      }
    }
    _vPrevWorldPt.copy(_vCurrWorldPt);
    this.prevPointerInitialized = true;

    const now = performance.now();
    if (now - this.lastHoverCheck < 45) return;
    this.lastHoverCheck = now;

    const screenHits = this.raycaster.intersectObjects(this.screenPickables, false);
    let nextHover: string | null = null;
    if (screenHits.length > 0 && screenHits[0].object.userData.screenTarget) {
      nextHover = screenHits[0].object.userData.screenTarget as string;
    } else {
      const hits = this.raycaster.intersectObjects(this.pickables, false);
      nextHover =
        hits.length > 0 ? (hits[0].object.userData.entityId as string) : null;
    }
    if (nextHover !== this.hoveredId) {
      this.hoveredId = nextHover;
      this.renderer.domElement.style.cursor = nextHover ? 'pointer' : 'grab';
      this.callbacks.onHoverEntity(nextHover);
    }
  };

  private onPointerDown = (e: PointerEvent) => {
    this.isPointerDown = true;
    this.pointerDownPos.x = e.clientX;
    this.pointerDownPos.y = e.clientY;
    this.updatePointerNdc(e);
  };

  private onPointerUp = (e: PointerEvent) => {
    const moved = Math.hypot(
      e.clientX - this.pointerDownPos.x,
      e.clientY - this.pointerDownPos.y
    );
    this.isPointerDown = false;

    if (moved < 6) {
      this.updatePointerNdc(e);
      this.raycaster.setFromCamera(this.pointerNdc, this.camera);

      // 1. Clicking ANY Main Server or Node Rack 3D screen opens it in full-screen immediately!
      const screenHits = this.raycaster.intersectObjects(this.screenPickables, false);
      if (screenHits.length > 0) {
        const targetId = screenHits[0].object.userData.screenTarget as string | undefined;
        if (targetId) {
          this.callbacks.onOpenScreen(targetId);
          this.sound.playUiClick();
          return;
        }
      }

      // 2. Clicking the Wall Switchboard toggles room lights
      const hits = this.raycaster.intersectObjects(this.pickables, false);
      if (hits.length > 0 && hits[0].object.userData.entityId === 'switchboard') {
        this.toggleRoomLights(true);
        return;
      }

      _vPointerVel.set(
        (Math.random() - 0.5) * 0.6,
        0.2,
        (Math.random() - 0.5) * 0.6
      );
      const touch = this.cablePhysics.applyPointerInteraction(
        this.raycaster.ray.origin,
        this.raycaster.ray.direction,
        _vPointerVel,
        true
      );
      if (touch.touchedCount > 0) {
        this.triggerCableSound(Math.max(0.28, touch.maxImpulse * 2.2));
      }
    }
  };

  private onDoubleClick = (e: MouseEvent) => {
    this.updatePointerNdc(e);
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const hits = this.raycaster.intersectObjects(this.pickables, false);
    if (hits.length > 0) {
      const entityId = hits[0].object.userData.entityId as string;
      if (entityId === 'switchboard') {
        this.focusSwitchboard();
        return;
      }
      this.focusEntity(entityId, true);
      this.callbacks.onSelectEntity(entityId);
      this.sound.playSelectWhoosh();
    }
  };

  private onControlsStart = () => {
    this.cameraGoal = null;
  };

  private triggerCableSound(impulse: number) {
    const now = performance.now();
    if (now - this.lastCableSoundAt < 170) return;
    this.lastCableSoundAt = now;
    this.sound.playCablePluck(Math.min(1, impulse * 4.0));
  }

  private clampCameraInsideBunker() {
    const maxR = BUNKER_RADIUS - 2.2;
    const r = Math.hypot(this.camera.position.x, this.camera.position.z);
    if (r > maxR) {
      const s = maxR / r;
      this.camera.position.x *= s;
      this.camera.position.z *= s;
    }
    this.camera.position.y = THREE.MathUtils.clamp(
      this.camera.position.y,
      1.1,
      BUNKER_CEILING_Y - 1.35
    );
    const tr = Math.hypot(this.controls.target.x, this.controls.target.z);
    if (tr > maxR - 2) {
      const s = (maxR - 2) / tr;
      this.controls.target.x *= s;
      this.controls.target.z *= s;
    }
    this.controls.target.y = THREE.MathUtils.clamp(
      this.controls.target.y,
      0.8,
      BUNKER_CEILING_Y - 1.5
    );
  }

  private onResize = () => {
    if (this.disposed) return;
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    if (this.composer) {
      this.composer.setSize(width, height);
    }
    if (this.bloomPass) {
      this.bloomPass.resolution.set(width, height);
    }
  };

  private onWebglContextLost = (e: Event) => {
    e.preventDefault();
    this.callbacks.onContextLost(true);
  };

  private onWebglContextRestored = () => {
    this.callbacks.onContextLost(false);
  };

  private afterDraw(cb: () => void) {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private tick = () => {
    if (this.disposed) return;

    const now = performance.now();
    const dt = Math.min((now - this.lastFrameTime) / 1000, 0.05);
    this.lastFrameTime = now;
    this.elapsed += dt;

    // 1. Step Live Network Router Simulation & Fire Fiber Pulses
    const events = this.sim.step(dt);
    const summary = this.sim.getSummary();
    this.sim.setActiveVisualAgents(this.cablePhysics.getCableCount());

    if (summary.spikeActive && !this.prevSpikeActive) {
      this.cablePhysics.applyShockwaveImpulse(0.14);
    }
    this.prevSpikeActive = summary.spikeActive;
    this.spikeSmooth = THREE.MathUtils.damp(
      this.spikeSmooth,
      summary.spikeActive ? 1.0 : 0.0,
      4.5,
      dt
    );

    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      this.cablePhysics.triggerNetworkDispatch(
        ev.targetNodeIndex,
        ev.packetType,
        ev.priority > 0
      );
      const rack = this.nodeRacks[ev.targetNodeIndex];
      if (rack) {
        rack.pulseBoost = Math.min(1.5, rack.pulseBoost + 0.55);
      }
      if (i === 0) {
        this.sound.playDispatchPing(ev.targetNodeIndex, ev.priority > 0);
      }
    }

    // 2. Smoothly transition balanced room lighting ON / legible tactical dark mode OFF!
    this.roomLightLevel = THREE.MathUtils.damp(
      this.roomLightLevel,
      this.roomLightsOn ? 1.0 : 0.0,
      6.5,
      dt
    );
    const lv = this.roomLightLevel;

    this.hemiLight.intensity = THREE.MathUtils.lerp(0.18, 0.56, lv);
    this.overheadDirLight.intensity = THREE.MathUtils.lerp(0.2, 1.12, lv);
    this.fillDirLight.intensity = THREE.MathUtils.lerp(0.14, 0.4, lv);
    this.keySpotLight.intensity = THREE.MathUtils.lerp(6.5, 36.0, lv);
    this.scene.environmentIntensity = THREE.MathUtils.lerp(0.18, 0.34, lv);
    this.renderer.toneMappingExposure = THREE.MathUtils.lerp(0.86, 0.94, lv);
    this.switchboardAccentLight.intensity = THREE.MathUtils.lerp(3.8, 1.4, lv);

    const bayIntensity = THREE.MathUtils.lerp(3.2, 11.5, lv);
    for (let i = 0; i < this.ceilingBayLights.length; i++) {
      this.ceilingBayLights[i].intensity = bayIntensity;
    }

    _bgCurrent.copy(_bgColorOff).lerp(_bgColorOn, lv);
    if (this.scene.background instanceof THREE.Color) {
      this.scene.background.copy(_bgCurrent);
    }
    this.fog.color.copy(_bgCurrent);
    this.cablePhysics.setRoomLightLevel(lv, _bgCurrent.getHex());

    // 3. Step Heavy Organized Braided Cable Physics (Load-Reactive Pulse Speed!)
    this.cablePhysics.syncNodeStates(
      this.sim.nodes,
      summary.coreLoad,
      this.spikeSmooth
    );
    this.cablePhysics.update(dt, this.elapsed);

    // 4. Update Room Architecture
    this.bunkerRig.update(
      dt,
      this.elapsed,
      this.spikeSmooth,
      summary.coreLoad,
      this.roomLightsOn,
      this.fanRgbOn
    );

    // 5. Update Main Server & All 7 Server Node Racks
    const activeHover = this.handHoveredId ?? this.externalHoverId ?? this.hoveredId;
    this.mainServer.update(
      dt,
      this.elapsed,
      summary.coreLoad,
      this.spikeSmooth,
      activeHover === 'router',
      this.selectedId === 'router',
      this.fanRgbOn
    );

    for (let i = 0; i < this.nodeRacks.length; i++) {
      const rack = this.nodeRacks[i];
      const st = this.sim.nodes[i];
      if (!st) continue;
      rack.update(
        dt,
        this.elapsed,
        st,
        activeHover === rack.nodeId,
        this.selectedId === rack.nodeId,
        this.fanRgbOn
      );
    }

    // 5b. Animate Engineers (Men & Women) + Autonomous Maintenance Robots + Staggered Big Wall & Desktop Screens
    this.crewAndRobotsRig.update(
      dt,
      this.elapsed,
      this.sim.nodes,
      summary.coreLoad,
      summary.spikeActive
    );
    this.nocDisplaysRig.update(
      dt,
      this.elapsed,
      summary,
      this.sim.nodes,
      this.sim.logs,
      this.crewAndRobotsRig.getRobotStatuses(),
      this.fanRgbOn
    );

    // Update live 3D LCD monitors (~4 Hz) with real Swarm Router telemetry & routed events
    if (now - this.lastScreenUpdate > 240) {
      this.lastScreenUpdate = now;
      this.mainServer.updateScreen(summary, this.sim.nodes, this.sim.logs);
      for (let i = 0; i < this.nodeRacks.length; i++) {
        const st = this.sim.nodes[i];
        if (st) {
          this.nodeRacks[i].updateScreen(st, this.sim.logs);
        }
      }
    }

    // Feed real live Swarm request volume into SoundEngine (hardware buzzer + fans + pipes!)
    const buzzerRate = Math.max(
      summary.liveRps * 12,
      summary.requests1m * 0.85 + summary.totalInQueue * 0.45
    );
    this.sound.updateTelemetryAudio(
      summary.coreLoad,
      summary.onlineNodes > 0 ? buzzerRate : 0,
      summary.onlineNodes / Math.max(1, summary.totalNodes),
      summary.spikeActive,
      this.sim.paused
    );

    if (this.spikeSmooth > 0.25) {
      this.corePointLight.color.setHex(0xef4444);
    } else if (summary.coreLoad > 74) {
      this.corePointLight.color.setHex(0xf59e0b);
    } else {
      this.corePointLight.color.setHex(0x38bdf8);
    }
    this.corePointLight.intensity =
      4.6 + (summary.coreLoad / 100) * 2.8 + this.spikeSmooth * 2.6;

    // 6. Hover Targeting Beam
    this.updateTargetingBeam(activeHover, dt);

    // 7. Smooth Camera Glide / Gentle Patrol Orbit
    if (this.cameraGoal) {
      const lambda = 5.2;
      this.camera.position.x = THREE.MathUtils.damp(
        this.camera.position.x,
        this.cameraGoal.position.x,
        lambda,
        dt
      );
      this.camera.position.y = THREE.MathUtils.damp(
        this.camera.position.y,
        this.cameraGoal.position.y,
        lambda,
        dt
      );
      this.camera.position.z = THREE.MathUtils.damp(
        this.camera.position.z,
        this.cameraGoal.position.z,
        lambda,
        dt
      );
      this.controls.target.x = THREE.MathUtils.damp(
        this.controls.target.x,
        this.cameraGoal.target.x,
        lambda,
        dt
      );
      this.controls.target.y = THREE.MathUtils.damp(
        this.controls.target.y,
        this.cameraGoal.target.y,
        lambda,
        dt
      );
      this.controls.target.z = THREE.MathUtils.damp(
        this.controls.target.z,
        this.cameraGoal.target.z,
        lambda,
        dt
      );

      if (
        this.camera.position.distanceTo(this.cameraGoal.position) < 0.08 &&
        this.controls.target.distanceTo(this.cameraGoal.target) < 0.06
      ) {
        this.cameraGoal = null;
      }
    } else if (
      this.autoOrbit &&
      !this.isPointerDown &&
      !this.handControlActive &&
      !this.isSoftwareGl
    ) {
      _vOffset.subVectors(this.camera.position, this.controls.target);
      _spherical.setFromVector3(_vOffset);
      _spherical.theta += dt * 0.075;
      _vOffset.setFromSpherical(_spherical);
      this.camera.position.copy(this.controls.target).add(_vOffset);
    }

    this.clampCameraInsideBunker();
    this.controls.update();

    if (this.showLabels && now - this.lastLabelEmit > 48) {
      this.lastLabelEmit = now;
      this.emitProjectedLabels(summary.coreLoad);
    }

    if (this.composer && !this.isSoftwareGl) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }

    if (this.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  };

  private updateTargetingBeam(activeHover: string | null, dt: number) {
    const hoveredRack =
      activeHover && activeHover !== 'router' && activeHover !== 'switchboard'
        ? this.nodeRacks.find((r) => r.nodeId === activeHover) ?? null
        : null;

    this.targetBeamAlpha = THREE.MathUtils.damp(
      this.targetBeamAlpha,
      hoveredRack ? 0.82 : 0.0,
      10,
      dt
    );
    this.targetBeamMat.opacity = this.targetBeamAlpha;

    if (hoveredRack && this.targetBeamAlpha > 0.02) {
      _vA.set(0, 4.1, 0);
      _vB.set(hoveredRack.position.x, 2.8, hoveredRack.position.z);
      const steps = 23;
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const arch = Math.sin(t * Math.PI) * 1.15;
        this.targetBeamPositions[i * 3] = THREE.MathUtils.lerp(_vA.x, _vB.x, t);
        this.targetBeamPositions[i * 3 + 1] =
          THREE.MathUtils.lerp(_vA.y, _vB.y, t) + arch;
        this.targetBeamPositions[i * 3 + 2] = THREE.MathUtils.lerp(_vA.z, _vB.z, t);
      }
      (
        this.targetBeamLine.geometry.getAttribute(
          'position'
        ) as THREE.BufferAttribute
      ).needsUpdate = true;
    }
  }

  private emitProjectedLabels(coreLoad: number) {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    const nextLabels: ProjectedLabel[] = [];

    _vProj.set(0, 8.2, 0).project(this.camera);
    if (_vProj.z < 1) {
      nextLabels.push({
        id: 'router',
        label: 'AEGIS-00 MAIN',
        sublabel: `${coreLoad}%`,
        status: 'router',
        load: coreLoad,
        x: (_vProj.x * 0.5 + 0.5) * w,
        y: (-_vProj.y * 0.5 + 0.5) * h,
        visible: true,
      });
    }

    for (let i = 0; i < this.nodeRacks.length; i++) {
      const rack = this.nodeRacks[i];
      const st = this.sim.nodes[i];
      if (!st) continue;
      _vProj.set(rack.position.x, 5.75, rack.position.z).project(this.camera);
      if (_vProj.z < 1) {
        nextLabels.push({
          id: st.id,
          label: st.code,
          sublabel: st.online ? `Q:${st.inQueue} · ${Math.round(st.load)}%` : st.health.toUpperCase(),
          status: st.status,
          load: st.load,
          x: (_vProj.x * 0.5 + 0.5) * w,
          y: (-_vProj.y * 0.5 + 0.5) * h,
          visible: true,
        });
      }
    }

    this.callbacks.onLabelsUpdate(nextLabels);
  }

  public dispose() {
    this.disposed = true;
    this.unsubTopology?.();
    this.unsubTopology = null;
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);

    const dom = this.renderer.domElement;
    dom.removeEventListener('pointermove', this.onPointerMove);
    dom.removeEventListener('pointerdown', this.onPointerDown);
    dom.removeEventListener('pointerup', this.onPointerUp);
    dom.removeEventListener('dblclick', this.onDoubleClick);
    dom.removeEventListener('webglcontextlost', this.onWebglContextLost);
    dom.removeEventListener('webglcontextrestored', this.onWebglContextRestored);
    window.removeEventListener('resize', this.onResize);

    this.controls.removeEventListener('start', this.onControlsStart);
    this.controls.dispose();
    this.mainServer.dispose();
    this.nodeRacks.forEach((r) => r.dispose());
    this.cablePhysics.dispose();
    this.nocDisplaysRig.dispose();
    this.crewAndRobotsRig.dispose();
    this.textures.dispose();
    this.targetBeamLine.geometry.dispose();
    this.targetBeamMat.dispose();

    this.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Points) {
        obj.geometry?.dispose();
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => m.dispose());
        } else if (obj.material) {
          obj.material.dispose();
        }
      }
    });

    this.composer?.dispose();
    this.renderer.dispose();
    if (dom.parentNode === this.container) {
      this.container.removeChild(dom);
    }
  }
}
