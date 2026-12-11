import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { RouterSimulation } from '../engine/RouterSimulation';
import { SoundEngine } from '../engine/SoundEngine';
import {
  CameraMode,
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
  onPointerLockChange: (locked: boolean) => void;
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

// Exact 8 outward unit normals of the octagonal server room walls (matches bunkerArchitecture.ts)
const OCTAGON_WALL_NORMALS: ReadonlyArray<readonly [number, number]> = Array.from(
  { length: 8 },
  (_, i) => {
    const a = (i / 8) * Math.PI * 2;
    return [Math.sin(a), -Math.cos(a)] as const;
  }
);
const ROOM_OCTAGON_APOTHEM = BUNKER_RADIUS * Math.cos(Math.PI / 8); // ~24.02m
const ROOM_MAX_WALL_DIST = ROOM_OCTAGON_APOTHEM - 1.9; // ~22.12m (never clips walls, signs, or big screens)
const ROOM_TARGET_MAX_WALL_DIST = ROOM_OCTAGON_APOTHEM - 2.4;
const ROOM_MIN_Y = 1.25;
const ROOM_MAX_Y = BUNKER_CEILING_Y - 1.85; // ~14.55m (stays safely below ceiling beams & turbines)

// FPP Player physical constants (matched to 3.72u tall technicians & towering racks)
const FPP_EYE_STAND = 3.4;
const FPP_EYE_CROUCH = 2.05;
const FPP_WALK_SPEED = 8.4;
const FPP_SPRINT_MULT = 1.72;
const FPP_CROUCH_MULT = 0.54;
const FPP_JUMP_VEL = 8.6;
const FPP_GRAVITY = 24.5;
const FPP_BASE_FOV = 58;
const FPP_MIN_FOV = 34;
const FPP_MAX_FOV = 70;
const FPP_MAX_PITCH = 1.42; // ~81 deg up/down
const MAIN_PLINTH_COLLIDE_R = 4.95;
const NODE_RACK_COLLIDE_R = 2.12;
const FPP_SPAWN_POS = new THREE.Vector3(14.2, FPP_EYE_STAND, 13.4);
const FPP_SPAWN_LOOK = new THREE.Vector3(0, 3.6, 0);

function shortestAngleDelta(from: number, to: number): number {
  let diff = (to - from) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

function computeLookAngles(
  from: THREE.Vector3,
  to: THREE.Vector3
): { yaw: number; pitch: number } {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dz = to.z - from.z;
  const len = Math.max(0.0001, Math.hypot(dx, dy, dz));
  const yaw = Math.atan2(-dx, -dz);
  const pitch = THREE.MathUtils.clamp(
    Math.asin(THREE.MathUtils.clamp(dy / len, -0.99, 0.99)),
    -FPP_MAX_PITCH,
    FPP_MAX_PITCH
  );
  return { yaw, pitch };
}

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
  private lookPointerId: number | null = null;
  private pointerDownPos = { x: 0, y: 0 };
  private lastDragPos = { x: 0, y: 0 };

  // Hand control state
  private handControlActive = false;
  private handHoveredId: string | null = null;
  private prevHandWorldPt = new THREE.Vector3();
  private hasPrevHandWorld = false;

  // Camera state (First-Person Player FPP default + strictly clamped inside room!)
  private cameraMode: CameraMode = 'fpp';
  private isPointerLocked = false;
  private cameraGoal: CameraGoal | null = null;
  private autoOrbit = false;
  private showLabels = false;
  private lastLabelEmit = 0;
  private prevSpikeActive = false;
  private spikeSmooth = 0;
  private pressedKeys = new Set<string>();
  private flyForward = new THREE.Vector3();
  private flyRight = new THREE.Vector3();
  private flyMove = new THREE.Vector3();

  // FPP Player physics & smooth look state
  private fppPos = FPP_SPAWN_POS.clone();
  private fppVel = new THREE.Vector3();
  private fppYaw = 0;
  private fppPitch = 0;
  private fppTargetYaw = 0;
  private fppTargetPitch = 0;
  private fppRoll = 0;
  private fppEyeHeight = FPP_EYE_STAND;
  private fppFootY = 0;
  private fppBobPhase = 0;
  private fppBobX = 0;
  private fppBobY = 0;
  private fppLandingDip = 0;
  private fppBaseFov = FPP_BASE_FOV;
  private fppElevatedHold = false;

  // Mobile virtual joystick & touch action inputs
  private virtualMoveX = 0;
  private virtualMoveY = 0;
  private virtualSprint = false;
  private virtualCrouch = false;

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

    // 3. First-Person Player (FPP) Default Camera + Room-Locked Orbit Controls
    this.camera = new THREE.PerspectiveCamera(FPP_BASE_FOV, width / height, 0.14, 140);
    this.camera.rotation.order = 'YXZ';
    this.fppPos.copy(FPP_SPAWN_POS);
    const spawnLook = computeLookAngles(FPP_SPAWN_POS, FPP_SPAWN_LOOK);
    this.fppYaw = this.fppTargetYaw = spawnLook.yaw;
    this.fppPitch = this.fppTargetPitch = spawnLook.pitch;
    this.camera.position.copy(this.fppPos);
    this.camera.rotation.set(this.fppPitch, this.fppYaw, 0, 'YXZ');

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = !this.isSoftwareGl;
    this.controls.dampingFactor = 0.075;
    this.controls.enablePan = true;
    this.controls.screenSpacePanning = true;
    this.controls.panSpeed = 1.0;
    this.controls.zoomSpeed = 1.0;
    this.controls.rotateSpeed = 0.85;
    this.controls.minDistance = 2.0;
    this.controls.maxDistance = 24.0;
    this.controls.minPolarAngle = 0.12;
    this.controls.maxPolarAngle = Math.PI - 0.12;
    this.controls.target.copy(FPP_SPAWN_LOOK);
    this.controls.enabled = false; // FPP mode active by default
    this.controls.addEventListener('start', this.onControlsStart);
    window.addEventListener('keydown', this.onPlayerKeyDown);
    window.addEventListener('keyup', this.onPlayerKeyUp);
    window.addEventListener('blur', this.onPlayerBlur);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);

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
    dom.style.touchAction = 'none';
    dom.addEventListener('pointermove', this.onPointerMove);
    dom.addEventListener('pointerdown', this.onPointerDown);
    dom.addEventListener('pointerup', this.onPointerUp);
    dom.addEventListener('pointercancel', this.onPointerUp);
    dom.addEventListener('wheel', this.onWheel, { passive: false });
    dom.addEventListener('contextmenu', this.onContextMenu);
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
    if (enabled && this.cameraMode === 'fpp') {
      this.setCameraMode('orbit');
    }
  }

  public setCameraMode(mode: CameraMode) {
    if (this.cameraMode === mode) return;
    this.cameraMode = mode;
    this.cameraGoal = null;
    this.fppVel.set(0, 0, 0);
    this.fppElevatedHold = false;

    if (mode === 'fpp') {
      this.controls.enabled = false;
      this.autoOrbit = false;
      // Seamless handoff from current Orbit camera into FPP player view
      this.fppPos.copy(this.camera.position);
      this.fppFootY = Math.max(0, this.fppPos.y - this.fppEyeHeight);
      if (this.fppFootY > 0.35) {
        this.fppElevatedHold = true;
      }
      this.constrainInsideRoom(this.fppPos, undefined, !this.fppElevatedHold);
      this.camera.getWorldDirection(this.flyForward).normalize();
      const targetPt = _vA.copy(this.fppPos).addScaledVector(this.flyForward, 8);
      const angles = computeLookAngles(this.fppPos, targetPt);
      this.fppYaw = this.fppTargetYaw = angles.yaw;
      this.fppPitch = this.fppTargetPitch = angles.pitch;
      this.fppRoll = 0;
      this.camera.rotation.set(this.fppPitch, this.fppYaw, 0, 'YXZ');
    } else {
      this.exitPointerLock();
      this.controls.enabled = true;
      this.camera.fov = 50;
      this.camera.updateProjectionMatrix();
      // Place orbit target cleanly in front of the player inside the room
      this.camera.getWorldDirection(this.flyForward).normalize();
      this.controls.target
        .copy(this.camera.position)
        .addScaledVector(this.flyForward, 9.5);
      this.constrainPointInsideOctagon(this.controls.target, ROOM_TARGET_MAX_WALL_DIST);
      this.controls.target.y = THREE.MathUtils.clamp(
        this.controls.target.y,
        0.6,
        ROOM_MAX_Y - 0.5
      );
      this.constrainInsideRoom(this.camera.position, undefined, false);
      this.controls.update();
    }
  }

  public requestPointerLock() {
    if (this.cameraMode !== 'fpp') {
      this.setCameraMode('fpp');
    }
    const dom = this.renderer.domElement;
    if (document.pointerLockElement === dom) return;
    try {
      const maybePromise = dom.requestPointerLock?.() as unknown as Promise<void> | undefined;
      if (maybePromise && typeof maybePromise.catch === 'function') {
        maybePromise.catch(() => {
          // Gracefully fall back to smooth drag-look if pointer lock is blocked
        });
      }
    } catch {
      // Gracefully fall back to smooth drag-look
    }
  }

  public exitPointerLock() {
    if (document.pointerLockElement === this.renderer.domElement) {
      try {
        document.exitPointerLock?.();
      } catch {
        // Ignore browser exit errors
      }
    }
  }

  public togglePointerLock() {
    if (this.isPointerLocked) {
      this.exitPointerLock();
    } else {
      this.requestPointerLock();
    }
  }

  /**
   * Analog virtual joystick input for mobile/touch users (-1..1 strafeX, -1..1 forwardY).
   */
  public setVirtualJoystick(strafeX: number, forwardY: number, sprint: boolean) {
    this.virtualMoveX = THREE.MathUtils.clamp(strafeX, -1, 1);
    this.virtualMoveY = THREE.MathUtils.clamp(forwardY, -1, 1);
    this.virtualSprint = sprint;
    if (Math.abs(this.virtualMoveX) > 0.05 || Math.abs(this.virtualMoveY) > 0.05) {
      this.cameraGoal = null;
      if (this.cameraMode === 'fpp') {
        this.fppElevatedHold = false;
      }
    }
  }

  public triggerJump() {
    if (this.cameraMode !== 'fpp') return;
    this.cameraGoal = null;
    if (this.fppFootY <= 0.02 && !this.fppElevatedHold) {
      this.fppVel.y = FPP_JUMP_VEL;
    }
    this.fppElevatedHold = false;
  }

  public setVirtualCrouch(crouching: boolean) {
    this.virtualCrouch = crouching;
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
    const camPos = sw.clone().addScaledVector(toCenter, 4.4);
    camPos.y = this.cameraMode === 'fpp' ? FPP_EYE_STAND : sw.y + 0.35;
    this.constrainInsideRoom(camPos, undefined, false);
    this.fppElevatedHold = false;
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
    this.autoOrbit = false;
    this.fppBaseFov = FPP_BASE_FOV;
    this.fppVel.set(0, 0, 0);
    this.fppFootY = 0;
    this.fppElevatedHold = false;
    this.setCameraPreset('orbital');
  }

  public setExternalHoverEntity(id: string | null) {
    this.externalHoverId = id;
  }

  public setCameraPreset(preset: CameraPreset) {
    switch (preset) {
      case 'core': {
        const pos = new THREE.Vector3(6.8, FPP_EYE_STAND, 6.4);
        this.constrainInsideRoom(pos, undefined, true);
        this.fppElevatedHold = false;
        this.cameraGoal = {
          position: pos,
          target: new THREE.Vector3(0, 4.3, 0),
        };
        break;
      }
      case 'tactical': {
        const pos = new THREE.Vector3(1.2, 12.2, 17.6);
        this.constrainInsideRoom(pos, undefined, false);
        this.fppElevatedHold = true;
        this.cameraGoal = {
          position: pos,
          target: new THREE.Vector3(0, 2.8, 0),
        };
        break;
      }
      case 'low-angle': {
        const pos = new THREE.Vector3(-12.2, 2.35, 11.4);
        this.constrainInsideRoom(pos, undefined, true);
        this.fppElevatedHold = false;
        this.cameraGoal = {
          position: pos,
          target: new THREE.Vector3(0, 10.6, 0),
        };
        break;
      }
      case 'orbital':
      default: {
        const pos =
          this.cameraMode === 'fpp'
            ? FPP_SPAWN_POS.clone()
            : new THREE.Vector3(14.8, 6.4, 13.8);
        this.constrainInsideRoom(pos, undefined, this.cameraMode === 'fpp');
        this.fppElevatedHold = false;
        this.cameraGoal = {
          position: pos,
          target: FPP_SPAWN_LOOK.clone(),
        };
        break;
      }
    }
  }

  public zoomByStep(dir: 'in' | 'out') {
    this.cameraGoal = null;
    if (this.cameraMode === 'fpp') {
      const delta = dir === 'in' ? -5 : 5;
      this.fppBaseFov = THREE.MathUtils.clamp(
        this.fppBaseFov + delta,
        FPP_MIN_FOV,
        FPP_MAX_FOV
      );
      return;
    }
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
    this.constrainInsideRoom(this.camera.position, undefined, false);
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

    // Position player cleanly on the OUTWARD side of the rack facing BOTH its RGB fans & connected screen!
    const dirOutward = _vA.copy(rack.position).normalize();
    const sideDir = _vB.set(-dirOutward.z, 0, dirOutward.x);
    const camPos = rack.position
      .clone()
      .addScaledVector(dirOutward, 5.0)
      .addScaledVector(sideDir, 1.25);
    camPos.y = this.cameraMode === 'fpp' ? FPP_EYE_STAND : 3.9;
    this.constrainInsideRoom(camPos, undefined, true);
    this.fppElevatedHold = false;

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

    // 1. Two-hand spread/close zoom OR pinch-drag zoom (always clamped inside the room!)
    if (Math.abs(frame.zoomDelta) > 0.0005) {
      this.cameraGoal = null;
      if (this.cameraMode === 'fpp') {
        // Walk smoothly forward/backward along horizontal view direction
        this.fppPos.x += -Math.sin(this.fppYaw) * frame.zoomDelta * 14.0;
        this.fppPos.z += -Math.cos(this.fppYaw) * frame.zoomDelta * 14.0;
        this.constrainInsideRoom(this.fppPos, undefined, !this.fppElevatedHold);
      } else {
        _vOffset.subVectors(this.camera.position, this.controls.target);
        const dist = _vOffset.length();
        const nextDist = THREE.MathUtils.clamp(
          dist * (1 - frame.zoomDelta * 2.2),
          this.controls.minDistance,
          this.controls.maxDistance
        );
        _vOffset.setLength(nextDist);
        this.camera.position.copy(this.controls.target).add(_vOffset);
        this.constrainInsideRoom(this.camera.position, undefined, false);
      }
    }

    // 2. Open-hand 360 look / orbit (never leaves the room!)
    if (frame.gesture === 'orbit') {
      this.cameraGoal = null;
      if (this.cameraMode === 'fpp') {
        this.fppTargetYaw -= frame.deltaX * 2.4;
        this.fppTargetPitch = THREE.MathUtils.clamp(
          this.fppTargetPitch - frame.deltaY * 1.65,
          -FPP_MAX_PITCH,
          FPP_MAX_PITCH
        );
      } else {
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
        this.constrainInsideRoom(this.camera.position, undefined, false);
      }
    }

    // 3. Two-finger vertical elevation (strictly clamped inside floor..ceiling!)
    if (frame.gesture === 'height' && Math.abs(frame.heightDelta) > 0.0005) {
      this.cameraGoal = null;
      const dy = frame.heightDelta * 11.5;
      if (this.cameraMode === 'fpp') {
        this.fppElevatedHold = true;
        this.fppPos.y = THREE.MathUtils.clamp(
          this.fppPos.y + dy,
          ROOM_MIN_Y,
          ROOM_MAX_Y
        );
        this.fppFootY = Math.max(0, this.fppPos.y - this.fppEyeHeight);
      } else {
        this.camera.position.y = THREE.MathUtils.clamp(
          this.camera.position.y + dy,
          ROOM_MIN_Y,
          ROOM_MAX_Y
        );
        this.controls.target.y = THREE.MathUtils.clamp(
          this.controls.target.y + dy * 0.55,
          0.6,
          ROOM_MAX_Y - 0.5
        );
      }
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

  private onPointerLockChange = () => {
    const locked = document.pointerLockElement === this.renderer.domElement;
    this.isPointerLocked = locked;
    if (locked) {
      this.isPointerDown = false;
      this.cameraGoal = null;
      this.renderer.domElement.style.cursor = 'none';
    } else {
      this.renderer.domElement.style.cursor = this.hoveredId ? 'pointer' : 'grab';
    }
    this.callbacks.onPointerLockChange(locked);
  };

  private onContextMenu = (e: MouseEvent) => {
    if (this.cameraMode === 'fpp') {
      e.preventDefault();
    }
  };

  private onWheel = (e: WheelEvent) => {
    if (this.cameraMode !== 'fpp') return;
    e.preventDefault();
    const delta = Math.sign(e.deltaY) * 2.8;
    this.fppBaseFov = THREE.MathUtils.clamp(
      this.fppBaseFov + delta,
      FPP_MIN_FOV,
      FPP_MAX_FOV
    );
  };

  private updateHoverFromRay(ndcX: number, ndcY: number) {
    const now = performance.now();
    if (now - this.lastHoverCheck < 45) return;
    this.lastHoverCheck = now;

    _ndc.set(ndcX, ndcY);
    this.raycaster.setFromCamera(_ndc, this.camera);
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
      if (!this.isPointerLocked) {
        this.renderer.domElement.style.cursor = this.isPointerDown
          ? 'grabbing'
          : nextHover
            ? 'pointer'
            : 'grab';
      }
      this.callbacks.onHoverEntity(nextHover);
    }
  }

  private interactAlongRay(ndcX: number, ndcY: number): boolean {
    _ndc.set(ndcX, ndcY);
    this.raycaster.setFromCamera(_ndc, this.camera);

    // 1. Clicking ANY Main Server, Node Rack, or NOC 3D screen opens it in full-screen immediately
    const screenHits = this.raycaster.intersectObjects(this.screenPickables, false);
    if (screenHits.length > 0) {
      const targetId = screenHits[0].object.userData.screenTarget as string | undefined;
      if (targetId) {
        this.exitPointerLock();
        this.callbacks.onOpenScreen(targetId);
        this.sound.playUiClick();
        return true;
      }
    }

    // 2. Clicking the Wall Switchboard toggles room lights
    const hits = this.raycaster.intersectObjects(this.pickables, false);
    if (hits.length > 0 && hits[0].object.userData.entityId === 'switchboard') {
      this.toggleRoomLights(true);
      return true;
    }

    // 3. Pluck nearby overhead fiber cables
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
      return true;
    }
    return false;
  }

  private onPointerMove = (e: PointerEvent) => {
    // True FPS Pointer-Lock mouse look (zero click needed!)
    if (this.isPointerLocked && this.cameraMode === 'fpp') {
      const mx = THREE.MathUtils.clamp(e.movementX, -160, 160);
      const my = THREE.MathUtils.clamp(e.movementY, -160, 160);
      this.fppTargetYaw -= mx * 0.0022;
      this.fppTargetPitch = THREE.MathUtils.clamp(
        this.fppTargetPitch - my * 0.0022,
        -FPP_MAX_PITCH,
        FPP_MAX_PITCH
      );
      this.updateHoverFromRay(0, 0);
      return;
    }

    // Smooth Click-Drag / Touch-Swipe FPP look (tracks dedicated lookPointerId for full multi-touch!)
    if (this.cameraMode === 'fpp' && this.isPointerDown && e.pointerId === this.lookPointerId) {
      const dx = e.clientX - this.lastDragPos.x;
      const dy = e.clientY - this.lastDragPos.y;
      this.lastDragPos.x = e.clientX;
      this.lastDragPos.y = e.clientY;
      const isTouch = e.pointerType === 'touch';
      const yawSens = isTouch ? 0.0052 : 0.0034;
      const pitchSens = isTouch ? 0.0044 : 0.0028;
      this.fppTargetYaw -= dx * yawSens;
      this.fppTargetPitch = THREE.MathUtils.clamp(
        this.fppTargetPitch - dy * pitchSens,
        -FPP_MAX_PITCH,
        FPP_MAX_PITCH
      );
      return;
    }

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

    this.updateHoverFromRay(this.pointerNdc.x, this.pointerNdc.y);
  };

  private onPointerDown = (e: PointerEvent) => {
    // In Pointer Lock FPP mode, left-click interacts with crosshair target!
    if (this.isPointerLocked && this.cameraMode === 'fpp') {
      if (e.button === 0) {
        this.interactAlongRay(0, 0);
      }
      return;
    }
    // Ignore secondary canvas fingers while a look swipe is already active
    if (this.cameraMode === 'fpp' && this.lookPointerId !== null) return;

    this.isPointerDown = true;
    this.lookPointerId = e.pointerId;
    this.pointerDownPos.x = e.clientX;
    this.pointerDownPos.y = e.clientY;
    this.lastDragPos.x = e.clientX;
    this.lastDragPos.y = e.clientY;
    this.updatePointerNdc(e);
    if (this.cameraMode === 'fpp') {
      this.cameraGoal = null;
      this.renderer.domElement.style.cursor = 'grabbing';
    }
  };

  private onPointerUp = (e: PointerEvent) => {
    if (this.isPointerLocked) return;
    if (this.lookPointerId !== null && e.pointerId !== this.lookPointerId) return;

    const moved = Math.hypot(
      e.clientX - this.pointerDownPos.x,
      e.clientY - this.pointerDownPos.y
    );
    this.isPointerDown = false;
    this.lookPointerId = null;
    if (this.cameraMode === 'fpp') {
      this.renderer.domElement.style.cursor = this.hoveredId ? 'pointer' : 'grab';
    }

    const tapThreshold = e.pointerType === 'touch' ? 10 : 6;
    if (e.type !== 'pointercancel' && moved < tapThreshold && (e.button === 0 || e.pointerType === 'touch')) {
      this.updatePointerNdc(e);
      this.interactAlongRay(this.pointerNdc.x, this.pointerNdc.y);
    }
  };

  private onDoubleClick = (e: MouseEvent) => {
    if (this.isPointerLocked) return;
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

  private onPlayerKeyDown = (e: KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    const code = e.code;
    if (
      code === 'KeyW' ||
      code === 'KeyA' ||
      code === 'KeyS' ||
      code === 'KeyD' ||
      code === 'KeyQ' ||
      code === 'KeyE' ||
      code === 'KeyC' ||
      code === 'Space' ||
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'ShiftLeft' ||
      code === 'ShiftRight' ||
      code === 'ControlLeft' ||
      code === 'ControlRight'
    ) {
      if (code === 'Space' && this.cameraMode === 'fpp') {
        e.preventDefault();
        if (this.fppFootY <= 0.02 && !this.fppElevatedHold) {
          this.fppVel.y = FPP_JUMP_VEL;
        }
        this.fppElevatedHold = false;
      }
      this.pressedKeys.add(code);
      if (
        code !== 'ShiftLeft' &&
        code !== 'ShiftRight' &&
        code !== 'ControlLeft' &&
        code !== 'ControlRight'
      ) {
        this.cameraGoal = null;
        if (
          this.cameraMode === 'fpp' &&
          (code === 'KeyW' ||
            code === 'KeyA' ||
            code === 'KeyS' ||
            code === 'KeyD' ||
            code === 'ArrowUp' ||
            code === 'ArrowDown' ||
            code === 'ArrowLeft' ||
            code === 'ArrowRight')
        ) {
          // Walking naturally drops back to floor if player was on an elevated overview preset
          this.fppElevatedHold = false;
        }
      }
    }
  };

  private onPlayerKeyUp = (e: KeyboardEvent) => {
    this.pressedKeys.delete(e.code);
  };

  private onPlayerBlur = () => {
    this.pressedKeys.clear();
    this.isPointerDown = false;
  };

  /**
   * Projects a 3D point strictly inside the 8 octagonal room walls (with smooth wall-sliding velocity cancellation).
   */
  private constrainPointInsideOctagon(
    pos: THREE.Vector3,
    maxWallDist: number,
    vel?: THREE.Vector3
  ) {
    // Two passes ensure sharp 45-degree wall corners are resolved cleanly without popping
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < OCTAGON_WALL_NORMALS.length; i++) {
        const nx = OCTAGON_WALL_NORMALS[i][0];
        const nz = OCTAGON_WALL_NORMALS[i][1];
        const dist = pos.x * nx + pos.z * nz;
        if (dist > maxWallDist) {
          const push = dist - maxWallDist;
          pos.x -= push * nx;
          pos.z -= push * nz;
          if (vel) {
            const outwardVel = vel.x * nx + vel.z * nz;
            if (outwardVel > 0) {
              vel.x -= outwardVel * nx;
              vel.z -= outwardVel * nz;
            }
          }
        }
      }
    }
  }

  /**
   * Airtight inside-room boundary + smooth solid obstacle sliding.
   * Guarantees the camera can NEVER go outside the octagonal walls, below the floor, or above the ceiling.
   */
  private constrainInsideRoom(
    pos: THREE.Vector3,
    vel?: THREE.Vector3,
    collideHardware = false
  ) {
    // 1. Strict floor & ceiling containment
    if (pos.y < ROOM_MIN_Y) {
      pos.y = ROOM_MIN_Y;
      if (vel && vel.y < 0) vel.y = 0;
    } else if (pos.y > ROOM_MAX_Y) {
      pos.y = ROOM_MAX_Y;
      if (vel && vel.y > 0) vel.y = 0;
    }

    // 2. Smooth solid collision around central Core Router plinth & Server Node Racks in FPP walk mode
    if (collideHardware && pos.y < 8.6) {
      const centerDist = Math.hypot(pos.x, pos.z);
      if (centerDist < MAIN_PLINTH_COLLIDE_R) {
        const nx = centerDist > 0.001 ? pos.x / centerDist : 1;
        const nz = centerDist > 0.001 ? pos.z / centerDist : 0;
        pos.x = nx * MAIN_PLINTH_COLLIDE_R;
        pos.z = nz * MAIN_PLINTH_COLLIDE_R;
        if (vel) {
          const inward = vel.x * nx + vel.z * nz;
          if (inward < 0) {
            vel.x -= inward * nx;
            vel.z -= inward * nz;
          }
        }
      }

      if (pos.y < 6.4) {
        for (let i = 0; i < this.nodeRacks.length; i++) {
          const rackPos = this.nodeRacks[i].position;
          const dx = pos.x - rackPos.x;
          const dz = pos.z - rackPos.z;
          const d = Math.hypot(dx, dz);
          if (d < NODE_RACK_COLLIDE_R) {
            const nx = d > 0.001 ? dx / d : 1;
            const nz = d > 0.001 ? dz / d : 0;
            pos.x = rackPos.x + nx * NODE_RACK_COLLIDE_R;
            pos.z = rackPos.z + nz * NODE_RACK_COLLIDE_R;
            if (vel) {
              const inward = vel.x * nx + vel.z * nz;
              if (inward < 0) {
                vel.x -= inward * nx;
                vel.z -= inward * nz;
              }
            }
          }
        }
      }
    }

    // 3. Exact 8-wall octagonal room boundary with smooth sliding (runs LAST so walls always win!)
    this.constrainPointInsideOctagon(pos, ROOM_MAX_WALL_DIST, vel);
  }

  /**
   * AAA First-Person Player movement, smooth damped look, crouch, jump, head-bob, and strict room clamping.
   */
  private stepFirstPersonPlayer(dt: number) {
    // 1. Smoothly damp look yaw & pitch (snappy yet silky micro-smoothing)
    this.fppYaw = THREE.MathUtils.damp(this.fppYaw, this.fppTargetYaw, 24, dt);
    this.fppPitch = THREE.MathUtils.damp(this.fppPitch, this.fppTargetPitch, 24, dt);

    // 2. Compute horizontal player wish movement (Keyboard + Analog Virtual Joystick!)
    const keyFwd =
      (this.pressedKeys.has('KeyW') || this.pressedKeys.has('ArrowUp') ? 1 : 0) -
      (this.pressedKeys.has('KeyS') || this.pressedKeys.has('ArrowDown') ? 1 : 0);
    const keyStrafe =
      (this.pressedKeys.has('KeyD') || this.pressedKeys.has('ArrowRight') ? 1 : 0) -
      (this.pressedKeys.has('KeyA') || this.pressedKeys.has('ArrowLeft') ? 1 : 0);

    const fwdInput = THREE.MathUtils.clamp(keyFwd + this.virtualMoveY, -1, 1);
    const strafeInput = THREE.MathUtils.clamp(keyStrafe + this.virtualMoveX, -1, 1);

    const isCrouching =
      this.virtualCrouch ||
      this.pressedKeys.has('KeyC') ||
      this.pressedKeys.has('ControlLeft') ||
      this.pressedKeys.has('ControlRight');
    const isSprinting =
      !isCrouching &&
      (this.virtualSprint ||
        this.pressedKeys.has('ShiftLeft') ||
        this.pressedKeys.has('ShiftRight')) &&
      fwdInput > 0.25;

    // Horizontal forward (-sin yaw, -cos yaw) & right (cos yaw, -sin yaw)
    const sinY = Math.sin(this.fppYaw);
    const cosY = Math.cos(this.fppYaw);
    let wishX = -sinY * fwdInput + cosY * strafeInput;
    let wishZ = -cosY * fwdInput - sinY * strafeInput;
    const wishLen = Math.hypot(wishX, wishZ);
    const isMoving = wishLen > 0.01;
    if (isMoving) {
      // Preserve analog stick magnitude (light thumb tilt = slow walk, full tilt = full speed!)
      const analogMag = Math.min(1.0, wishLen);
      const moveSpeed =
        FPP_WALK_SPEED *
        analogMag *
        (isSprinting ? FPP_SPRINT_MULT : isCrouching ? FPP_CROUCH_MULT : 1.0);
      wishX = (wishX / wishLen) * moveSpeed;
      wishZ = (wishZ / wishLen) * moveSpeed;
    }

    // Crisp ground acceleration & smooth deceleration (zero sluggishness, zero robotic snapping)
    const accelRate = isMoving ? 15.5 : 12.0;
    this.fppVel.x = THREE.MathUtils.damp(this.fppVel.x, wishX, accelRate, dt);
    this.fppVel.z = THREE.MathUtils.damp(this.fppVel.z, wishZ, accelRate, dt);

    // 3. Smooth crouch eye height & jump/gravity vertical physics
    const targetEye = isCrouching ? FPP_EYE_CROUCH : FPP_EYE_STAND;
    this.fppEyeHeight = THREE.MathUtils.damp(this.fppEyeHeight, targetEye, 11.5, dt);

    if (!this.fppElevatedHold) {
      if (this.fppFootY > 0 || this.fppVel.y > 0) {
        this.fppVel.y -= FPP_GRAVITY * dt;
        this.fppFootY += this.fppVel.y * dt;
        if (this.fppFootY <= 0) {
          this.fppLandingDip = Math.max(-0.22, this.fppVel.y * 0.018);
          this.fppFootY = 0;
          this.fppVel.y = 0;
        }
      }
      this.fppPos.y = this.fppFootY + this.fppEyeHeight;
    }
    this.fppLandingDip = THREE.MathUtils.damp(this.fppLandingDip, 0, 12.0, dt);

    // 4. Integrate horizontal position & resolve solid hardware + octagonal room walls
    this.fppPos.x += this.fppVel.x * dt;
    this.fppPos.z += this.fppVel.z * dt;
    this.constrainInsideRoom(this.fppPos, this.fppVel, !this.fppElevatedHold);

    // 5. Subtle natural footstep head-bob & micro strafe camera bank
    const horizSpeed = Math.hypot(this.fppVel.x, this.fppVel.z);
    const grounded = this.fppFootY <= 0.02 && !this.fppElevatedHold;
    if (grounded && horizSpeed > 0.35) {
      const speedRatio = Math.min(1.45, horizSpeed / FPP_WALK_SPEED);
      this.fppBobPhase += dt * (4.4 + speedRatio * 3.1);
      const targetBobY = Math.sin(this.fppBobPhase * 2) * 0.052 * Math.min(1.25, speedRatio);
      const targetBobX = Math.cos(this.fppBobPhase) * 0.026 * Math.min(1.15, speedRatio);
      this.fppBobY = THREE.MathUtils.damp(this.fppBobY, targetBobY, 14, dt);
      this.fppBobX = THREE.MathUtils.damp(this.fppBobX, targetBobX, 14, dt);
    } else {
      this.fppBobY = THREE.MathUtils.damp(this.fppBobY, 0, 10, dt);
      this.fppBobX = THREE.MathUtils.damp(this.fppBobX, 0, 10, dt);
    }

    const targetRoll = -strafeInput * (isSprinting ? 0.018 : 0.011);
    this.fppRoll = THREE.MathUtils.damp(this.fppRoll, targetRoll, 10, dt);

    // 6. Apply final camera transform (with final room safety clamp!)
    this.camera.position.set(
      this.fppPos.x + cosY * this.fppBobX,
      this.fppPos.y + this.fppBobY + this.fppLandingDip,
      this.fppPos.z - sinY * this.fppBobX
    );
    this.constrainInsideRoom(this.camera.position, undefined, false);
    this.camera.rotation.set(this.fppPitch, this.fppYaw, this.fppRoll, 'YXZ');

    // 7. Subtle dynamic sprint FOV kick + smooth optical wheel zoom
    const targetFov = THREE.MathUtils.clamp(
      this.fppBaseFov + (isSprinting && horizSpeed > 2.5 ? 4.5 : 0),
      FPP_MIN_FOV,
      FPP_MAX_FOV + 4
    );
    if (Math.abs(this.camera.fov - targetFov) > 0.015) {
      this.camera.fov = THREE.MathUtils.damp(this.camera.fov, targetFov, 9.5, dt);
      this.camera.updateProjectionMatrix();
    }

    // Keep controls.target synced in front of the player for cable physics & seamless Orbit switching
    this.camera.getWorldDirection(this.flyForward);
    this.controls.target
      .copy(this.camera.position)
      .addScaledVector(this.flyForward, 8.0);
  }

  /**
   * Smooth WASD/Arrow/Q/E movement when in Orbit camera mode (still strictly clamped inside the room!).
   */
  private applyOrbitRoomWalkKeys(dt: number) {
    const keyFwd =
      (this.pressedKeys.has('KeyW') || this.pressedKeys.has('ArrowUp') ? 1 : 0) -
      (this.pressedKeys.has('KeyS') || this.pressedKeys.has('ArrowDown') ? 1 : 0);
    const keyStrafe =
      (this.pressedKeys.has('KeyD') || this.pressedKeys.has('ArrowRight') ? 1 : 0) -
      (this.pressedKeys.has('KeyA') || this.pressedKeys.has('ArrowLeft') ? 1 : 0);
    const fwd = THREE.MathUtils.clamp(keyFwd + this.virtualMoveY, -1, 1);
    const strafe = THREE.MathUtils.clamp(keyStrafe + this.virtualMoveX, -1, 1);
    const lift =
      (this.pressedKeys.has('KeyE') ? 1 : 0) - (this.pressedKeys.has('KeyQ') ? 1 : 0);
    if (Math.abs(fwd) < 0.01 && Math.abs(strafe) < 0.01 && lift === 0) return;

    const boost =
      this.virtualSprint ||
      this.pressedKeys.has('ShiftLeft') ||
      this.pressedKeys.has('ShiftRight')
        ? 1.85
        : 1.0;
    const speed = 10.0 * boost * dt;

    this.camera.getWorldDirection(this.flyForward);
    this.flyForward.y = 0;
    if (this.flyForward.lengthSq() < 0.0001) {
      this.flyForward.set(0, 0, -1);
    } else {
      this.flyForward.normalize();
    }
    this.flyRight.crossVectors(this.flyForward, this.camera.up).normalize();
    this.flyMove
      .set(0, 0, 0)
      .addScaledVector(this.flyForward, fwd)
      .addScaledVector(this.flyRight, strafe);
    this.flyMove.y += lift;

    if (this.flyMove.lengthSq() > 0) {
      this.flyMove.normalize().multiplyScalar(speed);
      this.camera.position.add(this.flyMove);
      this.controls.target.add(this.flyMove);
      this.constrainInsideRoom(this.camera.position, undefined, false);
      this.constrainPointInsideOctagon(this.controls.target, ROOM_TARGET_MAX_WALL_DIST);
      this.controls.target.y = THREE.MathUtils.clamp(
        this.controls.target.y,
        0.6,
        ROOM_MAX_Y - 0.5
      );
    }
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

    // 7. First-Person Player (FPP) Movement / Room-Locked Orbit Camera
    if (this.cameraMode === 'fpp') {
      if (this.cameraGoal) {
        const lambda = 5.6;
        this.fppPos.x = THREE.MathUtils.damp(this.fppPos.x, this.cameraGoal.position.x, lambda, dt);
        this.fppPos.y = THREE.MathUtils.damp(this.fppPos.y, this.cameraGoal.position.y, lambda, dt);
        this.fppPos.z = THREE.MathUtils.damp(this.fppPos.z, this.cameraGoal.position.z, lambda, dt);
        this.constrainInsideRoom(this.fppPos, undefined, false);
        this.fppFootY = Math.max(0, this.fppPos.y - this.fppEyeHeight);

        const goalAngles = computeLookAngles(this.fppPos, this.cameraGoal.target);
        const yawStep = shortestAngleDelta(this.fppYaw, goalAngles.yaw);
        this.fppYaw += yawStep * (1 - Math.exp(-lambda * dt));
        this.fppPitch = THREE.MathUtils.damp(this.fppPitch, goalAngles.pitch, lambda, dt);
        this.fppTargetYaw = this.fppYaw;
        this.fppTargetPitch = this.fppPitch;
        this.fppRoll = THREE.MathUtils.damp(this.fppRoll, 0, 10, dt);

        this.camera.position.copy(this.fppPos);
        this.camera.rotation.set(this.fppPitch, this.fppYaw, this.fppRoll, 'YXZ');
        this.controls.target.copy(this.cameraGoal.target);

        if (
          this.fppPos.distanceTo(this.cameraGoal.position) < 0.09 &&
          Math.abs(yawStep) < 0.015 &&
          Math.abs(this.fppPitch - goalAngles.pitch) < 0.015
        ) {
          this.cameraGoal = null;
        }
      } else {
        this.stepFirstPersonPlayer(dt);
      }
    } else {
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

      this.applyOrbitRoomWalkKeys(dt);
      this.controls.update();
      // Ironclad room boundary enforcement — camera can NEVER leave the room!
      this.constrainInsideRoom(this.camera.position, undefined, false);
      this.constrainPointInsideOctagon(this.controls.target, ROOM_TARGET_MAX_WALL_DIST);
      this.controls.target.y = THREE.MathUtils.clamp(
        this.controls.target.y,
        0.6,
        ROOM_MAX_Y - 0.5
      );
    }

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

    this.exitPointerLock();
    const dom = this.renderer.domElement;
    dom.removeEventListener('pointermove', this.onPointerMove);
    dom.removeEventListener('pointerdown', this.onPointerDown);
    dom.removeEventListener('pointerup', this.onPointerUp);
    dom.removeEventListener('pointercancel', this.onPointerUp);
    dom.removeEventListener('wheel', this.onWheel);
    dom.removeEventListener('contextmenu', this.onContextMenu);
    dom.removeEventListener('dblclick', this.onDoubleClick);
    dom.removeEventListener('webglcontextlost', this.onWebglContextLost);
    dom.removeEventListener('webglcontextrestored', this.onWebglContextRestored);
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('keydown', this.onPlayerKeyDown);
    window.removeEventListener('keyup', this.onPlayerKeyUp);
    window.removeEventListener('blur', this.onPlayerBlur);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);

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
