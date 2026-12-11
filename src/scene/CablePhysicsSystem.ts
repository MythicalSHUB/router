import * as THREE from 'three';
import { BunkerTextureSet } from './bunkerTextures';

// True dual-layer armored fiber-optic cable system:
// 1) INNER LAYER: 3 helically twisted glowing glass fiber-optic strands inside EVERY cable (132 x 3 = 396 inner fibers!)
// 2) OUTER LAYER: Dark matte-blackish braided armored sleeve + smoked clear polycarbonate viewing windows + rubber strain-relief boots & metal clamps (outer jacket does NOT glow!)
const SEGMENTS_PER_CABLE = 18;
const PARTICLES_PER_CABLE = SEGMENTS_PER_CABLE + 1;

// Outer armored sheath mesh layout
const OUTER_RADIAL_SIDES = 10;
const OUTER_RING_VERTS = OUTER_RADIAL_SIDES + 1;
const OUTER_VERTS_PER_CABLE = PARTICLES_PER_CABLE * OUTER_RING_VERTS;
const OUTER_INDICES_PER_CABLE = SEGMENTS_PER_CABLE * OUTER_RADIAL_SIDES * 6;

// Inner multi-core fiber-optic bundle layout (3 distinct twisted fibers inside every cable!)
const INNER_STRANDS_PER_CABLE = 3;
const INNER_RADIAL_SIDES = 4;
const INNER_RING_VERTS = INNER_RADIAL_SIDES + 1;
const INNER_VERTS_PER_STRAND = PARTICLES_PER_CABLE * INNER_RING_VERTS;
const INNER_INDICES_PER_STRAND = SEGMENTS_PER_CABLE * INNER_RADIAL_SIDES * 6;

const MAX_PULSES_PER_CABLE = 4;

// Kinetic fiber spark-spill pool (ZERO GC)
const SPARK_POOL_SIZE = 280;

export type CableKind = 'roof-ingress' | 'roof-rafter' | 'node-link' | 'node-ring';

interface VerletCable {
  id: number;
  kind: CableKind;
  nodeIndex: number;
  radius: number;
  startAnchor: THREE.Vector3;
  endAnchor: THREE.Vector3;
  restSegLen: number;
  gravity: number;
  damping: number;
  swayPhase: number;
  swayAmp: number;
  twistTurns: number;
  pos: Float32Array;
  prev: Float32Array;
  pulses: Float32Array;
  pulseSpeeds: Float32Array;
  pulseStrength: Float32Array;
  pulseStrand: Int8Array; // Which inner fiber strand (0, 1, or 2) carries this packet!
  jacketColor: THREE.Color;
  activeColor: THREE.Color;
  targetColor: THREE.Color;
  loadFactor: number; // 0..1 live load scaling pulse velocity & activity
  autoStreamTimer: number;
  baseGlow: number;
  targetGlow: number;
  touchFlash: number;
  online: boolean;
}

const _tangent = new THREE.Vector3();
const _prevTangent = new THREE.Vector3();
const _normal = new THREE.Vector3();
const _binormal = new THREE.Vector3();
const _rotAxis = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _upRef = new THREE.Vector3(0, 1, 0);
const _sideRef = new THREE.Vector3(1, 0, 0);
const _p = new THREE.Vector3();
const _closestOnRay = new THREE.Vector3();
const _toParticle = new THREE.Vector3();
const _impulse = new THREE.Vector3();

// ============================================================================
// 1. INNER GLOWING FIBER-OPTIC CORES SHADER (The wires INSIDE the outer wire!)
// ============================================================================
const INNER_FIBER_VERTEX_SHADER = /* glsl */ `
  attribute vec3 aPulseColor;
  attribute float aEnergy;
  attribute float aStrandId;
  varying vec3 vNormalWorld;
  varying vec3 vWorldPos;
  varying vec3 vPulseColor;
  varying float vEnergy;
  varying float vStrandId;
  varying vec2 vUv;

  void main() {
    vUv = uv;
    vPulseColor = aPulseColor;
    vEnergy = aEnergy;
    vStrandId = aStrandId;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vNormalWorld = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const INNER_FIBER_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform vec3 uFogColor;
  varying vec3 vNormalWorld;
  varying vec3 vWorldPos;
  varying vec3 vPulseColor;
  varying float vEnergy;
  varying float vStrandId;
  varying vec2 vUv;

  void main() {
    vec3 N = normalize(vNormalWorld);
    vec3 V = normalize(cameraPosition - vWorldPos);

    // Subtle glass-core optical profile (brightest right along the center of each inner strand)
    float coreAlign = pow(max(abs(dot(N, V)), 0.12), 0.65);

    // Give each of the 3 inner strands a slightly distinct optical wavelength tint
    vec3 strandTint =
      vStrandId < 0.5
        ? vec3(1.0, 1.0, 1.0)
        : vStrandId < 1.5
          ? vec3(0.78, 0.96, 1.05)
          : vec3(1.04, 0.88, 0.96);

    // Continuous micro-carrier optical shimmer traveling along the glass fiber
    float carrier = 0.82 + 0.18 * sin(vUv.x * 58.0 - uTime * (6.5 + vStrandId * 1.6) + vStrandId * 2.1);

    // Dark unlit glass core base + vibrant glowing optical signal inside!
    vec3 darkGlass = vPulseColor * 0.18 * strandTint;
    float pulseBoost = smoothstep(0.02, 0.85, vEnergy);
    vec3 signalGlow = vPulseColor * strandTint * (0.28 + vEnergy * 1.85) * carrier * (0.55 + 0.45 * coreAlign);
    vec3 whiteHotCore = vec3(0.95, 0.98, 1.0) * smoothstep(0.82, 1.9, vEnergy) * 0.85 * coreAlign;

    // Fade glow cleanly inside the opaque rubber end boots so light doesn't poke out of sockets
    float endMask = smoothstep(0.03, 0.085, vUv.x) * (1.0 - smoothstep(0.915, 0.97, vUv.x));

    vec3 col = mix(darkGlass, signalGlow + whiteHotCore, endMask * (0.35 + 0.65 * pulseBoost));

    float dist = length(cameraPosition - vWorldPos);
    float fogFactor = 1.0 - exp(-pow(dist * 0.012, 2.0));
    vec3 finalCol = mix(col, uFogColor, clamp(fogFactor * 0.36, 0.0, 0.42));

    gl_FragColor = vec4(finalCol, 1.0);
  }
`;

// ============================================================================
// 2. OUTER ARMORED PROTECTIVE JACKET SHADER (Dark Matte-Black Braided Mesh +
//    Smoked Translucent Polycarbonate Casing + Clamps + Strain-Relief Boots —
//    NEVER GLOWS! Lets the glowing inner fiber-optic strands shine through!)
// ============================================================================
const OUTER_SHEATH_VERTEX_SHADER = /* glsl */ `
  attribute vec3 aJacketColor;
  attribute float aBootMask;
  varying vec3 vNormalWorld;
  varying vec3 vWorldPos;
  varying vec3 vJacketColor;
  varying float vBootMask;
  varying vec2 vUv;

  void main() {
    vUv = uv;
    vJacketColor = aJacketColor;
    vBootMask = aBootMask;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vNormalWorld = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const OUTER_SHEATH_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uBraidMap;
  uniform sampler2D uBraidBump;
  uniform vec3 uKeyLightDir;
  uniform vec3 uFillLightDir;
  uniform float uRoomLightLevel;
  uniform vec3 uFogColor;
  varying vec3 vNormalWorld;
  varying vec3 vWorldPos;
  varying vec3 vJacketColor;
  varying float vBootMask;
  varying vec2 vUv;

  void main() {
    vec3 N = normalize(vNormalWorld);
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L1 = normalize(uKeyLightDir);
    vec3 L2 = normalize(uFillLightDir);

    // Fine carbon/kevlar weave texture
    vec2 braidUv = vec2(vUv.x * 34.0, vUv.y * 2.0);
    vec3 braidSample = texture2D(uBraidMap, braidUv).rgb;
    float bumpH = texture2D(uBraidBump, braidUv).r;
    float bumpDx = texture2D(uBraidBump, braidUv + vec2(0.015, 0.0)).r - bumpH;
    float bumpDy = texture2D(uBraidBump, braidUv + vec2(0.0, 0.015)).r - bumpH;

    // 1) Machined dark gunmetal cable-management collar clamps spaced cleanly along the trunk
    float bandPhase = fract(vUv.x * 5.0);
    float isMetalClamp =
      smoothstep(0.468, 0.482, bandPhase) *
      (1.0 - smoothstep(0.518, 0.532, bandPhase)) *
      (1.0 - vBootMask);

    // 2) Ribbed rubber end strain-relief boots + stainless crimp ferrules at both sockets
    float bootRib = 0.5 + 0.5 * sin(vUv.x * 260.0);
    float isCrimpCollar =
      (smoothstep(0.052, 0.058, vUv.x) * (1.0 - smoothstep(0.068, 0.075, vUv.x))) +
      (smoothstep(0.925, 0.932, vUv.x) * (1.0 - smoothstep(0.942, 0.948, vUv.x)));
    isCrimpCollar = clamp(isCrimpCollar, 0.0, 1.0);

    // 3) Helical open-weave matte-black armored spiral braid + longitudinal protective spine ribs
    //    Between the black helical armor ribbons, the smoked translucent outer casing reveals the glowing inner fibers!
    float helixA = abs(sin((vUv.x * 22.0 + vUv.y * 3.0) * 3.14159265));
    float helixB = abs(sin((vUv.x * 22.0 - vUv.y * 3.0) * 3.14159265));
    float braidMesh = max(
      smoothstep(0.76, 0.92, helixA),
      smoothstep(0.76, 0.92, helixB)
    );
    // Thin dark protective spine strips running lengthwise
    float spineRib = smoothstep(0.91, 0.97, abs(cos(vUv.y * 2.0 * 3.14159265)));
    float armorMask = clamp(max(braidMesh, spineRib * 0.85), 0.0, 1.0);

    // Solid parts: rubber end boots, metal clamps, crimp collars, and black helical armor strands
    float solidHardware = clamp(max(max(vBootMask, isMetalClamp), isCrimpCollar), 0.0, 1.0);
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.3);

    // Perturb normal slightly for tactile braid weave & ribbed rubber boots
    vec3 perturbedN = normalize(
      N +
      vec3(bumpDx * 0.45, bumpDy * 0.45, 0.0) * (1.0 - isMetalClamp - isCrimpCollar) +
      vec3(0.0, (bootRib - 0.5) * 0.25 * vBootMask, 0.0)
    );

    float hemi = 0.5 + 0.5 * perturbedN.y;
    float diff1 = max(dot(perturbedN, L1), 0.0);
    float diff2 = max(dot(perturbedN, L2), 0.0);

    vec3 H1 = normalize(L1 + V);
    vec3 H2 = normalize(L2 + V);
    float isMetal = max(isMetalClamp, isCrimpCollar);
    float specPower = mix(20.0, 46.0, isMetal);
    float spec1 = pow(max(dot(perturbedN, H1), 0.0), specPower);
    float spec2 = pow(max(dot(perturbedN, H2), 0.0), 18.0);

    // Matte-blackish armored braid + smoked clear sleeve + brushed gunmetal clamp rings
    vec3 rubberBootCol = vec3(0.045, 0.052, 0.064) * (0.85 + 0.25 * bootRib);
    vec3 armoredCol = vJacketColor * (0.58 + braidSample * 0.82);
    vec3 smokedSleeveCol = vec3(0.055, 0.068, 0.088);
    vec3 metalClampCol = mix(vec3(0.24, 0.27, 0.32), vec3(0.42, 0.46, 0.52), isCrimpCollar);

    vec3 baseAlbedo = mix(smokedSleeveCol, armoredCol, armorMask);
    baseAlbedo = mix(baseAlbedo, rubberBootCol, vBootMask);
    baseAlbedo = mix(baseAlbedo, metalClampCol, isMetal);

    // Balanced dark-mode lighting so black cables remain crisp 3D silhouettes even when room lights are OFF!
    float lightScale = mix(0.30, 0.88, uRoomLightLevel);

    vec3 ambientCol = mix(vec3(0.05, 0.06, 0.08), vec3(0.24, 0.28, 0.34), hemi) * lightScale;
    vec3 litOuter =
      baseAlbedo * (ambientCol + vec3(0.95, 0.96, 0.98) * diff1 * 0.96 * lightScale + vec3(0.68, 0.78, 0.92) * diff2 * 0.42 * lightScale) +
      vec3(0.50, 0.56, 0.64) * (spec1 * mix(0.16, 0.42, isMetal) + spec2 * 0.09) * lightScale +
      vec3(0.32, 0.40, 0.52) * fresnel * mix(0.26, 0.14, solidHardware) * lightScale;

    // Outer jacket does NOT glow! Instead, smoked clear window sections are semi-transparent
    // (alpha ~0.26 head-on, ~0.76 at grazing Fresnel edge) so the 3 inner glowing fiber strands shine vividly inside!
    float windowAlpha = clamp(0.22 + fresnel * 0.58, 0.22, 0.82);
    float braidAlpha = mix(windowAlpha, 0.92, armorMask);
    float finalAlpha = mix(braidAlpha, 1.0, solidHardware);

    float dist = length(cameraPosition - vWorldPos);
    float fogFactor = 1.0 - exp(-pow(dist * 0.013, 2.0));
    vec3 finalCol = mix(litOuter, uFogColor, clamp(fogFactor * 0.46, 0.0, 0.52));

    gl_FragColor = vec4(finalCol, finalAlpha);
  }
`;

const SPARK_VERTEX_SHADER = /* glsl */ `
  attribute float aLife;
  attribute vec3 aColor;
  varying float vLife;
  varying vec3 vColor;

  void main() {
    vLife = aLife;
    vColor = aColor;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    float sz = (20.0 / max(1.5, -mvPos.z)) * smoothstep(0.0, 0.25, aLife);
    gl_PointSize = clamp(sz, 0.0, 7.0);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const SPARK_FRAGMENT_SHADER = /* glsl */ `
  varying float vLife;
  varying vec3 vColor;

  void main() {
    if (vLife <= 0.005) discard;
    vec2 c = gl_PointCoord - 0.5;
    float r2 = dot(c, c);
    if (r2 > 0.25) discard;
    float core = exp(-r2 * 26.0);
    gl_FragColor = vec4(vColor * (0.85 + core * 1.1), core * vLife);
  }
`;

export interface CableTouchResult {
  touchedCount: number;
  maxImpulse: number;
}

/**
 * Heavy Industrial Armored Fiber-Optic Cable Harness & Real-Time Verlet Physics System:
 * - 132 weighted matte-black armored cable trunks (32 roof hub + 16 girder drops + 70 main-to-node + 14 inter-node ring)
 * - 396 real 3D helically twisted INNER FIBER-OPTIC CORES (3 glowing optical wires INSIDE every outer armored sleeve!)
 * - Outer sleeve is smoked translucent polycarbonate + matte-black helical armor braid + ribbed rubber strain-relief boots & metal clamps (never glows!)
 * - Load-reactive inner optical packet transit with controlled spike velocity
 */
export class CablePhysicsSystem {
  public readonly group: THREE.Group;
  public readonly mesh: THREE.Mesh;
  public readonly innerFiberMesh: THREE.Mesh;
  public readonly sparkPoints: THREE.Points;

  private cables: VerletCable[] = [];

  // Outer armored jacket buffers
  private outerGeo: THREE.BufferGeometry;
  private outerMat: THREE.ShaderMaterial;
  private outerPositions: Float32Array;
  private outerNormals: Float32Array;
  private outerUvs: Float32Array;
  private outerJacketColors: Float32Array;
  private outerBootMasks: Float32Array;
  private outerPosAttr: THREE.BufferAttribute;
  private outerNormAttr: THREE.BufferAttribute;

  // Inner 3-strand glowing fiber-optic core buffers
  private innerGeo: THREE.BufferGeometry;
  private innerMat: THREE.ShaderMaterial;
  private innerPositions: Float32Array;
  private innerNormals: Float32Array;
  private innerUvs: Float32Array;
  private innerPulseColors: Float32Array;
  private innerEnergies: Float32Array;
  private innerStrandIds: Float32Array;
  private innerPosAttr: THREE.BufferAttribute;
  private innerNormAttr: THREE.BufferAttribute;
  private innerColAttr: THREE.BufferAttribute;
  private innerEnergyAttr: THREE.BufferAttribute;

  // Kinetic spark pool
  private sparkGeo: THREE.BufferGeometry;
  private sparkMat: THREE.ShaderMaterial;
  private sparkPos = new Float32Array(SPARK_POOL_SIZE * 3);
  private sparkVel = new Float32Array(SPARK_POOL_SIZE * 3);
  private sparkLife = new Float32Array(SPARK_POOL_SIZE);
  private sparkColor = new Float32Array(SPARK_POOL_SIZE * 3);
  private sparkCursor = 0;

  private nodeCableLookup: number[][] = [];
  private roofCableIndices: number[] = [];
  private nodeRoundRobin: number[] = [];
  private spikeFactor = 0;

  constructor(
    ceilingHubAnchors: THREE.Vector3[],
    ceilingOuterAnchors: THREE.Vector3[],
    mainCrownRoofSockets: THREE.Vector3[],
    mainCrownOuterSockets: THREE.Vector3[],
    mainPerNodeSockets: THREE.Vector3[][],
    nodeRackSockets: THREE.Vector3[][],
    textures: BunkerTextureSet
  ) {
    this.group = new THREE.Group();
    this.group.name = 'cable_physics_system';

    // 1. 32 Managed Vertical Ceiling-Hub Heavy Armored Fiber-Optic Trunks (8 quad-trunk bays!)
    const roofCount = Math.min(ceilingHubAnchors.length, mainCrownRoofSockets.length);
    for (let i = 0; i < roofCount; i++) {
      const slack = 1.034 + (i % 4) * 0.012;
      const radius = i % 2 === 0 ? 0.092 : 0.076;
      const jacketHex = i % 3 === 0 ? 0x0a0d12 : i % 3 === 1 ? 0x10141b : 0x151a22;
      const idx = this.addCable(
        'roof-ingress',
        -1,
        ceilingHubAnchors[i],
        mainCrownRoofSockets[i],
        radius,
        slack,
        jacketHex,
        0x38bdf8,
        0.18
      );
      this.roofCableIndices.push(idx);
    }

    // 2. 16 Managed Overhead Girder Armored Fiber-Optic Power/Backbone Drops
    const outerCount = Math.min(ceilingOuterAnchors.length, mainCrownOuterSockets.length);
    for (let i = 0; i < outerCount; i++) {
      const slack = i % 2 === 0 ? 1.066 : 1.095;
      const radius = i % 2 === 0 ? 0.086 : 0.072;
      const jacketHex = i % 2 === 0 ? 0x0b0e14 : 0x131820;
      const idx = this.addCable(
        'roof-rafter',
        -1,
        ceilingOuterAnchors[i],
        mainCrownOuterSockets[i],
        radius,
        slack,
        jacketHex,
        0xf59e0b,
        0.16
      );
      this.roofCableIndices.push(idx);
    }

    // 3. Heavy Armored Fiber-Optic Main-Server-to-Node Trunks (adapts cleanly to any real Swarm instance count!)
    const nodeCount = Math.min(mainPerNodeSockets.length, nodeRackSockets.length);
    for (let n = 0; n < nodeCount; n++) {
      this.nodeCableLookup[n] = [];
      this.nodeRoundRobin[n] = 0;
      const srcList = mainPerNodeSockets[n];
      const dstList = nodeRackSockets[n];
      const count = Math.min(srcList.length, dstList.length);
      const cols = Math.max(1, Math.ceil(count / 2));

      for (let k = 0; k < count; k++) {
        const isTopRow = k < cols;
        const colIdx = k % cols;
        const slack = isTopRow ? 1.046 + (colIdx % 2) * 0.012 : 1.074 + (colIdx % 2) * 0.016;
        const radius = colIdx === Math.floor(cols / 2) ? 0.078 : colIdx % 2 === 0 ? 0.068 : 0.058;
        const jacketHex = isTopRow
          ? colIdx % 2 === 0
            ? 0x0b0e13
            : 0x11161e
          : colIdx % 2 === 0
            ? 0x0d1118
            : 0x151b24;

        const idx = this.addCable(
          'node-link',
          n,
          srcList[k],
          dstList[k],
          radius,
          slack,
          jacketHex,
          0x38bdf8,
          0.2
        );
        this.nodeCableLookup[n].push(idx);
      }
    }

    // 4. Heavy Perimeter Inter-Node Fiber Ring Bus Trunks (connects adjacent real racks cleanly!)
    if (nodeCount >= 2) {
      for (let n = 0; n < nodeCount; n++) {
        const nextN = (n + 1) % nodeCount;
        const aPorts = nodeRackSockets[n];
        const bPorts = nodeRackSockets[nextN];
        const colsA = Math.max(1, Math.ceil(aPorts.length / 2));
        const colsB = Math.max(1, Math.ceil(bPorts.length / 2));
        if (aPorts.length >= colsA + 1 && bPorts.length >= colsB + 1) {
          const pairs: Array<[THREE.Vector3, THREE.Vector3, number, number]> = [
            [aPorts[colsA - 1], bPorts[0], 0.064, 1.055],
            [aPorts[aPorts.length - 1], bPorts[colsB], 0.056, 1.085],
          ];
          for (const [pA, pB, rad, slk] of pairs) {
            const idx = this.addCable(
              'node-ring',
              n,
              pA,
              pB,
              rad,
              slk,
              0x0c1016,
              0x10b981,
              0.16
            );
            this.nodeCableLookup[n].push(idx);
          }
        }
      }
    }

    const totalCables = this.cables.length;

    // ------------------------------------------------------------------------
    // ALLOCATE OUTER ARMORED JACKET BUFFER GEOMETRY (1 draw call)
    // ------------------------------------------------------------------------
    const totalOuterVerts = totalCables * OUTER_VERTS_PER_CABLE;
    const totalOuterIndices = totalCables * OUTER_INDICES_PER_CABLE;

    this.outerPositions = new Float32Array(totalOuterVerts * 3);
    this.outerNormals = new Float32Array(totalOuterVerts * 3);
    this.outerUvs = new Float32Array(totalOuterVerts * 2);
    this.outerJacketColors = new Float32Array(totalOuterVerts * 3);
    this.outerBootMasks = new Float32Array(totalOuterVerts);

    const outerIndices = new Uint32Array(totalOuterIndices);
    let oIdxPtr = 0;
    for (let c = 0; c < totalCables; c++) {
      const cable = this.cables[c];
      const baseVert = c * OUTER_VERTS_PER_CABLE;
      for (let s = 0; s < PARTICLES_PER_CABLE; s++) {
        const u = s / SEGMENTS_PER_CABLE;
        const isBoot = u <= 0.062 || u >= 0.938 ? 1.0 : 0.0;
        for (let r = 0; r < OUTER_RING_VERTS; r++) {
          const vIdx = baseVert + s * OUTER_RING_VERTS + r;
          this.outerUvs[vIdx * 2] = u;
          this.outerUvs[vIdx * 2 + 1] = r / OUTER_RADIAL_SIDES;
          this.outerJacketColors[vIdx * 3] = cable.jacketColor.r;
          this.outerJacketColors[vIdx * 3 + 1] = cable.jacketColor.g;
          this.outerJacketColors[vIdx * 3 + 2] = cable.jacketColor.b;
          this.outerBootMasks[vIdx] = isBoot;
        }
      }
      for (let s = 0; s < SEGMENTS_PER_CABLE; s++) {
        const ring0 = baseVert + s * OUTER_RING_VERTS;
        const ring1 = baseVert + (s + 1) * OUTER_RING_VERTS;
        for (let r = 0; r < OUTER_RADIAL_SIDES; r++) {
          const a = ring0 + r;
          const b = ring1 + r;
          const d = ring0 + r + 1;
          const e = ring1 + r + 1;
          outerIndices[oIdxPtr++] = a;
          outerIndices[oIdxPtr++] = b;
          outerIndices[oIdxPtr++] = d;
          outerIndices[oIdxPtr++] = d;
          outerIndices[oIdxPtr++] = b;
          outerIndices[oIdxPtr++] = e;
        }
      }
    }

    this.outerGeo = new THREE.BufferGeometry();
    this.outerPosAttr = new THREE.BufferAttribute(this.outerPositions, 3);
    this.outerPosAttr.setUsage(THREE.DynamicDrawUsage);
    this.outerNormAttr = new THREE.BufferAttribute(this.outerNormals, 3);
    this.outerNormAttr.setUsage(THREE.DynamicDrawUsage);

    this.outerGeo.setAttribute('position', this.outerPosAttr);
    this.outerGeo.setAttribute('normal', this.outerNormAttr);
    this.outerGeo.setAttribute('uv', new THREE.BufferAttribute(this.outerUvs, 2));
    this.outerGeo.setAttribute(
      'aJacketColor',
      new THREE.BufferAttribute(this.outerJacketColors, 3)
    );
    this.outerGeo.setAttribute(
      'aBootMask',
      new THREE.BufferAttribute(this.outerBootMasks, 1)
    );
    this.outerGeo.setIndex(new THREE.BufferAttribute(outerIndices, 1));

    this.outerMat = new THREE.ShaderMaterial({
      uniforms: {
        uBraidMap: { value: textures.cableBraidAlbedo },
        uBraidBump: { value: textures.cableBraidBump },
        uKeyLightDir: { value: new THREE.Vector3(0.32, 0.92, 0.28).normalize() },
        uFillLightDir: { value: new THREE.Vector3(-0.58, 0.42, -0.52).normalize() },
        uRoomLightLevel: { value: 1.0 },
        uFogColor: { value: new THREE.Color(0x161b24) },
      },
      vertexShader: OUTER_SHEATH_VERTEX_SHADER,
      fragmentShader: OUTER_SHEATH_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide,
    });

    this.mesh = new THREE.Mesh(this.outerGeo, this.outerMat);
    this.mesh.name = 'verlet_outer_armored_cables';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;

    // ------------------------------------------------------------------------
    // ALLOCATE INNER 3-STRAND GLOWING FIBER-OPTIC CORE GEOMETRY (1 draw call!)
    // ------------------------------------------------------------------------
    const totalStrands = totalCables * INNER_STRANDS_PER_CABLE;
    const totalInnerVerts = totalStrands * INNER_VERTS_PER_STRAND;
    const totalInnerIndices = totalStrands * INNER_INDICES_PER_STRAND;

    this.innerPositions = new Float32Array(totalInnerVerts * 3);
    this.innerNormals = new Float32Array(totalInnerVerts * 3);
    this.innerUvs = new Float32Array(totalInnerVerts * 2);
    this.innerPulseColors = new Float32Array(totalInnerVerts * 3);
    this.innerEnergies = new Float32Array(totalInnerVerts);
    this.innerStrandIds = new Float32Array(totalInnerVerts);

    const innerIndices = new Uint32Array(totalInnerIndices);
    let iIdxPtr = 0;
    for (let c = 0; c < totalCables; c++) {
      for (let st = 0; st < INNER_STRANDS_PER_CABLE; st++) {
        const strandGlobal = c * INNER_STRANDS_PER_CABLE + st;
        const baseVert = strandGlobal * INNER_VERTS_PER_STRAND;
        for (let s = 0; s < PARTICLES_PER_CABLE; s++) {
          const u = s / SEGMENTS_PER_CABLE;
          for (let r = 0; r < INNER_RING_VERTS; r++) {
            const vIdx = baseVert + s * INNER_RING_VERTS + r;
            this.innerUvs[vIdx * 2] = u;
            this.innerUvs[vIdx * 2 + 1] = r / INNER_RADIAL_SIDES;
            this.innerStrandIds[vIdx] = st;
          }
        }
        for (let s = 0; s < SEGMENTS_PER_CABLE; s++) {
          const ring0 = baseVert + s * INNER_RING_VERTS;
          const ring1 = baseVert + (s + 1) * INNER_RING_VERTS;
          for (let r = 0; r < INNER_RADIAL_SIDES; r++) {
            const a = ring0 + r;
            const b = ring1 + r;
            const d = ring0 + r + 1;
            const e = ring1 + r + 1;
            innerIndices[iIdxPtr++] = a;
            innerIndices[iIdxPtr++] = b;
            innerIndices[iIdxPtr++] = d;
            innerIndices[iIdxPtr++] = d;
            innerIndices[iIdxPtr++] = b;
            innerIndices[iIdxPtr++] = e;
          }
        }
      }
    }

    this.innerGeo = new THREE.BufferGeometry();
    this.innerPosAttr = new THREE.BufferAttribute(this.innerPositions, 3);
    this.innerPosAttr.setUsage(THREE.DynamicDrawUsage);
    this.innerNormAttr = new THREE.BufferAttribute(this.innerNormals, 3);
    this.innerNormAttr.setUsage(THREE.DynamicDrawUsage);
    this.innerColAttr = new THREE.BufferAttribute(this.innerPulseColors, 3);
    this.innerColAttr.setUsage(THREE.DynamicDrawUsage);
    this.innerEnergyAttr = new THREE.BufferAttribute(this.innerEnergies, 1);
    this.innerEnergyAttr.setUsage(THREE.DynamicDrawUsage);

    this.innerGeo.setAttribute('position', this.innerPosAttr);
    this.innerGeo.setAttribute('normal', this.innerNormAttr);
    this.innerGeo.setAttribute('uv', new THREE.BufferAttribute(this.innerUvs, 2));
    this.innerGeo.setAttribute('aPulseColor', this.innerColAttr);
    this.innerGeo.setAttribute('aEnergy', this.innerEnergyAttr);
    this.innerGeo.setAttribute(
      'aStrandId',
      new THREE.BufferAttribute(this.innerStrandIds, 1)
    );
    this.innerGeo.setIndex(new THREE.BufferAttribute(innerIndices, 1));

    this.innerMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uFogColor: { value: new THREE.Color(0x161b24) },
      },
      vertexShader: INNER_FIBER_VERTEX_SHADER,
      fragmentShader: INNER_FIBER_FRAGMENT_SHADER,
      side: THREE.FrontSide,
      depthWrite: true,
    });

    this.innerFiberMesh = new THREE.Mesh(this.innerGeo, this.innerMat);
    this.innerFiberMesh.name = 'verlet_inner_fiber_cores';
    this.innerFiberMesh.frustumCulled = false;
    this.innerFiberMesh.renderOrder = 1;

    // Render inner glowing fibers first, then the semi-translucent dark armored sheath over them!
    this.group.add(this.innerFiberMesh);
    this.group.add(this.mesh);

    // Kinetic spark particles
    this.sparkGeo = new THREE.BufferGeometry();
    this.sparkGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(this.sparkPos, 3).setUsage(THREE.DynamicDrawUsage)
    );
    this.sparkGeo.setAttribute(
      'aLife',
      new THREE.BufferAttribute(this.sparkLife, 1).setUsage(THREE.DynamicDrawUsage)
    );
    this.sparkGeo.setAttribute(
      'aColor',
      new THREE.BufferAttribute(this.sparkColor, 3).setUsage(THREE.DynamicDrawUsage)
    );
    this.sparkMat = new THREE.ShaderMaterial({
      vertexShader: SPARK_VERTEX_SHADER,
      fragmentShader: SPARK_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.sparkPoints = new THREE.Points(this.sparkGeo, this.sparkMat);
    this.sparkPoints.frustumCulled = false;
    this.sparkPoints.renderOrder = 3;
    this.group.add(this.sparkPoints);

    // Pre-settle all heavy cables into tight, natural industrial catenaries
    for (let w = 0; w < 45; w++) {
      this.stepPhysics(0.016, w * 0.016);
    }
    this.rebuildTubeGeometry();
  }

  public getCableCount(): number {
    return this.cables.length;
  }

  public setRoomLightLevel(level: number, fogHex: number) {
    this.outerMat.uniforms.uRoomLightLevel.value = level;
    (this.outerMat.uniforms.uFogColor.value as THREE.Color).setHex(fogHex);
    (this.innerMat.uniforms.uFogColor.value as THREE.Color).setHex(fogHex);
  }

  private addCable(
    kind: CableKind,
    nodeIndex: number,
    start: THREE.Vector3,
    end: THREE.Vector3,
    radius: number,
    slackFactor: number,
    jacketHex: number,
    initialPulseHex: number,
    baseGlow: number
  ): number {
    const id = this.cables.length;
    const pos = new Float32Array(PARTICLES_PER_CABLE * 3);
    const prev = new Float32Array(PARTICLES_PER_CABLE * 3);

    const spanDist = start.distanceTo(end);
    const totalLen = Math.max(spanDist * slackFactor, spanDist + 0.16);
    const restSegLen = totalLen / SEGMENTS_PER_CABLE;

    const sagDepth = Math.min(1.6, Math.max(0.22, (totalLen - spanDist) * 1.15));
    const lateralBulge = kind === 'roof-ingress' ? 0.18 : 0;
    const radialOutX = start.x === 0 && start.z === 0 ? 1 : start.x;
    const radialOutZ = start.z;
    const radialLen = Math.hypot(radialOutX, radialOutZ) || 1;

    for (let i = 0; i < PARTICLES_PER_CABLE; i++) {
      const t = i / SEGMENTS_PER_CABLE;
      const arch = 4.0 * t * (1.0 - t);
      const x =
        THREE.MathUtils.lerp(start.x, end.x, t) +
        (radialOutX / radialLen) * lateralBulge * arch;
      const y = THREE.MathUtils.lerp(start.y, end.y, t) - sagDepth * arch;
      const z =
        THREE.MathUtils.lerp(start.z, end.z, t) +
        (radialOutZ / radialLen) * lateralBulge * arch;

      pos[i * 3] = x;
      pos[i * 3 + 1] = Math.max(0.2, y);
      pos[i * 3 + 2] = z;
      prev[i * 3] = pos[i * 3];
      prev[i * 3 + 1] = pos[i * 3 + 1];
      prev[i * 3 + 2] = pos[i * 3 + 2];
    }

    const pulses = new Float32Array(MAX_PULSES_PER_CABLE).fill(-1);
    const pulseSpeeds = new Float32Array(MAX_PULSES_PER_CABLE).fill(1.0);
    const pulseStrength = new Float32Array(MAX_PULSES_PER_CABLE).fill(1.0);
    const pulseStrand = new Int8Array(MAX_PULSES_PER_CABLE).fill(0);

    // Seed initial live optical pulses on staggered inner strands
    pulses[0] = (id * 0.19) % 1;
    pulseSpeeds[0] = 0.72 + (id % 4) * 0.12;
    pulseStrength[0] = 1.25;
    pulseStrand[0] = id % INNER_STRANDS_PER_CABLE;

    if (id % 2 === 0) {
      pulses[1] = (id * 0.37 + 0.5) % 1;
      pulseSpeeds[1] = 0.68 + (id % 3) * 0.1;
      pulseStrength[1] = 1.05;
      pulseStrand[1] = (id + 1) % INNER_STRANDS_PER_CABLE;
    }

    this.cables.push({
      id,
      kind,
      nodeIndex,
      radius,
      startAnchor: start.clone(),
      endAnchor: end.clone(),
      restSegLen,
      gravity: kind === 'roof-ingress' ? -18.5 : -21.5,
      damping: 0.935,
      swayPhase: id * 0.61,
      swayAmp: kind === 'roof-ingress' ? 0.14 : kind === 'roof-rafter' ? 0.16 : 0.08,
      twistTurns: 3.0 + (id % 3) * 0.75,
      pos,
      prev,
      pulses,
      pulseSpeeds,
      pulseStrength,
      pulseStrand,
      jacketColor: new THREE.Color(jacketHex),
      activeColor: new THREE.Color(initialPulseHex),
      targetColor: new THREE.Color(initialPulseHex),
      loadFactor: 0.35,
      autoStreamTimer: Math.random() * 0.6,
      baseGlow,
      targetGlow: baseGlow,
      touchFlash: 0,
      online: true,
    });

    return id;
  }

  private emitSparkSpill(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    color: THREE.Color
  ) {
    const idx = this.sparkCursor;
    this.sparkCursor = (this.sparkCursor + 1) % SPARK_POOL_SIZE;
    const i3 = idx * 3;
    this.sparkPos[i3] = x + (Math.random() - 0.5) * 0.12;
    this.sparkPos[i3 + 1] = y + (Math.random() - 0.5) * 0.12;
    this.sparkPos[i3 + 2] = z + (Math.random() - 0.5) * 0.12;

    this.sparkVel[i3] = vx * 2.0 + (Math.random() - 0.5) * 1.9;
    this.sparkVel[i3 + 1] = vy * 1.2 + 0.5 + Math.random() * 1.5;
    this.sparkVel[i3 + 2] = vz * 2.0 + (Math.random() - 0.5) * 1.9;

    this.sparkLife[idx] = 0.6 + Math.random() * 0.5;
    this.sparkColor[i3] = Math.min(1, color.r * 1.15 + 0.12);
    this.sparkColor[i3 + 1] = Math.min(1, color.g * 1.15 + 0.12);
    this.sparkColor[i3 + 2] = Math.min(1, color.b * 1.15 + 0.12);
  }

  public triggerNetworkDispatch(
    nodeIndex: number,
    packetType: string,
    highPriority: boolean
  ) {
    if (this.roofCableIndices.length > 0) {
      const rIdx =
        this.roofCableIndices[
          Math.floor(Math.random() * this.roofCableIndices.length)
        ];
      const rc = this.cables[rIdx];
      const baseSpeed = 0.62 + rc.loadFactor * 0.72 + this.spikeFactor * 0.34;
      this.spawnPulseOnCable(
        rc,
        highPriority ? 0xf59e0b : 0x38bdf8,
        highPriority ? baseSpeed * 1.15 : baseSpeed,
        highPriority ? 1.65 : 1.35
      );
    }

    const list = this.nodeCableLookup[nodeIndex];
    if (!list || list.length === 0) return;

    const colorHex =
      packetType === 'compute'
        ? 0xf59e0b
        : packetType === 'stream'
          ? 0x10b981
          : packetType === 'auth'
            ? 0x60a5fa
            : 0x38bdf8;

    const fireCount = highPriority ? 2 : 1;
    for (let f = 0; f < fireCount; f++) {
      const pickSlot = this.nodeRoundRobin[nodeIndex] % list.length;
      this.nodeRoundRobin[nodeIndex]++;
      const cable = this.cables[list[pickSlot]];
      const speed = 0.6 + cable.loadFactor * 0.78 + this.spikeFactor * 0.36;
      this.spawnPulseOnCable(
        cable,
        colorHex,
        highPriority ? speed * 1.16 : speed,
        highPriority ? 1.7 : 1.4
      );
    }
  }

  private spawnPulseOnCable(
    cable: VerletCable,
    hex: number,
    speed: number,
    strength: number
  ) {
    if (!cable.online) return;
    let slot = 0;
    let maxVal = -2;
    for (let i = 0; i < MAX_PULSES_PER_CABLE; i++) {
      if (cable.pulses[i] < 0) {
        slot = i;
        break;
      }
      if (cable.pulses[i] > maxVal) {
        maxVal = cable.pulses[i];
        slot = i;
      }
    }
    cable.pulses[slot] = 0.0;
    cable.pulseSpeeds[slot] = speed * (0.9 + Math.random() * 0.25);
    cable.pulseStrength[slot] = strength;
    cable.pulseStrand[slot] = Math.floor(Math.random() * INNER_STRANDS_PER_CABLE);
    cable.targetColor.setHex(hex);
  }

  public syncNodeStates(
    nodeStates: Array<{ online: boolean; load: number; status: string }>,
    coreLoad: number,
    spikeIntensity: number
  ) {
    this.spikeFactor = spikeIntensity;
    const coreNorm = Math.min(1, Math.max(0, coreLoad / 100));

    for (let n = 0; n < nodeStates.length; n++) {
      const st = nodeStates[n];
      const loadNorm = st.online ? Math.min(1, Math.max(0, st.load / 100)) : 0;
      const list = this.nodeCableLookup[n];
      if (!list) continue;
      for (let k = 0; k < list.length; k++) {
        const c = this.cables[list[k]];
        c.online = st.online;
        c.loadFactor = loadNorm;
        if (!st.online) {
          c.targetGlow = 0.0;
          c.targetColor.setHex(0x161c24);
        } else if (st.status === 'overloaded') {
          c.targetGlow = 0.34 + spikeIntensity * 0.22;
          c.targetColor.setHex(0xef4444);
        } else if (st.status === 'elevated') {
          c.targetGlow = 0.28;
          c.targetColor.setHex(0xf59e0b);
        } else {
          c.targetGlow = 0.18 + loadNorm * 0.14 + spikeIntensity * 0.12;
        }
      }
    }

    for (let i = 0; i < this.roofCableIndices.length; i++) {
      const c = this.cables[this.roofCableIndices[i]];
      c.loadFactor = coreNorm;
      c.targetGlow = 0.18 + coreNorm * 0.14 + spikeIntensity * 0.2;
      if (spikeIntensity > 0.2) {
        c.targetColor.setHex(0xf59e0b);
      }
    }
  }

  public applyPointerInteraction(
    rayOrigin: THREE.Vector3,
    rayDir: THREE.Vector3,
    worldVelocity: THREE.Vector3,
    isStrongPluck: boolean
  ): CableTouchResult {
    const touchRadius = isStrongPluck ? 1.65 : 0.95;
    const touchRadiusSq = touchRadius * touchRadius;
    const velMag = worldVelocity.length();
    if (!isStrongPluck && velMag < 0.008) {
      return { touchedCount: 0, maxImpulse: 0 };
    }

    let touchedCount = 0;
    let maxImpulse = 0;
    let sparksEmitted = 0;

    const maxCap = isStrongPluck ? 0.22 : 0.075;
    const velScale = isStrongPluck ? 0.34 : 0.11;

    for (let c = 0; c < this.cables.length; c++) {
      const cable = this.cables[c];
      let cableTouched = false;

      for (let i = 2; i < PARTICLES_PER_CABLE - 2; i++) {
        const i3 = i * 3;
        _p.set(cable.pos[i3], cable.pos[i3 + 1], cable.pos[i3 + 2]);

        _toParticle.subVectors(_p, rayOrigin);
        const proj = _toParticle.dot(rayDir);
        if (proj < 0.5 || proj > 32.0) continue;

        _closestOnRay.copy(rayOrigin).addScaledVector(rayDir, proj);
        _toParticle.subVectors(_p, _closestOnRay);
        const distSq = _toParticle.lengthSq();

        if (distSq < touchRadiusSq) {
          const dist = Math.sqrt(distSq);
          const falloff = 1.0 - dist / touchRadius;
          const weight = falloff * falloff;

          _impulse.copy(worldVelocity).multiplyScalar(velScale);
          if (dist > 0.001 && isStrongPluck) {
            _impulse.addScaledVector(_toParticle, (0.22 * weight) / dist);
          }

          const impLen = _impulse.length();
          if (impLen > maxCap) {
            _impulse.multiplyScalar(maxCap / impLen);
          }

          cable.pos[i3] += _impulse.x * weight;
          cable.pos[i3 + 1] += _impulse.y * weight * 0.5;
          cable.pos[i3 + 2] += _impulse.z * weight;

          cableTouched = true;
          if (impLen * weight > maxImpulse) {
            maxImpulse = impLen * weight;
          }

          if (
            isStrongPluck &&
            cable.online &&
            sparksEmitted < 12 &&
            impLen * weight > 0.025 &&
            Math.random() < 0.35
          ) {
            this.emitSparkSpill(
              _p.x,
              _p.y,
              _p.z,
              _impulse.x * 2.2,
              _impulse.y * 2.0,
              _impulse.z * 2.2,
              cable.activeColor
            );
            sparksEmitted++;
          }
        }
      }

      if (cableTouched) {
        touchedCount++;
        cable.touchFlash = Math.min(
          0.75,
          cable.touchFlash + (isStrongPluck ? 0.65 : 0.2)
        );
      }
    }

    return { touchedCount, maxImpulse };
  }

  public applyShockwaveImpulse(strength = 0.14) {
    for (let c = 0; c < this.cables.length; c++) {
      const cable = this.cables[c];
      for (let i = 2; i < PARTICLES_PER_CABLE - 2; i++) {
        const i3 = i * 3;
        const arch = Math.sin((i / SEGMENTS_PER_CABLE) * Math.PI);
        const angle = cable.swayPhase + i * 0.4;
        cable.pos[i3] += Math.cos(angle) * strength * arch;
        cable.pos[i3 + 2] += Math.sin(angle) * strength * arch;
      }
    }
  }

  public update(dt: number, elapsed: number) {
    const clampedDt = Math.min(dt, 0.033);
    this.innerMat.uniforms.uTime.value = elapsed;
    this.stepPhysics(clampedDt, elapsed);
    this.stepPulses(clampedDt);
    this.stepSparks(clampedDt);
    this.rebuildTubeGeometry();
  }

  private stepSparks(dt: number) {
    let anyAlive = false;
    for (let i = 0; i < SPARK_POOL_SIZE; i++) {
      if (this.sparkLife[i] <= 0) continue;
      anyAlive = true;
      this.sparkLife[i] = Math.max(0, this.sparkLife[i] - dt * 0.95);
      const i3 = i * 3;
      this.sparkVel[i3 + 1] -= 9.8 * dt;
      this.sparkVel[i3] *= 0.975;
      this.sparkVel[i3 + 2] *= 0.975;

      this.sparkPos[i3] += this.sparkVel[i3] * dt;
      this.sparkPos[i3 + 1] += this.sparkVel[i3 + 1] * dt;
      this.sparkPos[i3 + 2] += this.sparkVel[i3 + 2] * dt;

      if (this.sparkPos[i3 + 1] < 0.06) {
        this.sparkPos[i3 + 1] = 0.06;
        this.sparkVel[i3 + 1] = Math.abs(this.sparkVel[i3 + 1]) * 0.42;
        this.sparkVel[i3] *= 0.72;
        this.sparkVel[i3 + 2] *= 0.72;
      }
    }
    if (anyAlive) {
      (this.sparkGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      (this.sparkGeo.getAttribute('aLife') as THREE.BufferAttribute).needsUpdate = true;
      (this.sparkGeo.getAttribute('aColor') as THREE.BufferAttribute).needsUpdate = true;
    }
  }

  private stepPhysics(dt: number, elapsed: number) {
    const dtSq = dt * dt;

    for (let c = 0; c < this.cables.length; c++) {
      const cable = this.cables[c];
      const pos = cable.pos;
      const prev = cable.prev;
      const damp = cable.damping;

      const loadVib = cable.online ? cable.loadFactor * 0.09 : 0;
      const windX =
        Math.sin(elapsed * 0.9 + cable.swayPhase) * cable.swayAmp +
        Math.sin(elapsed * 14.0 + cable.id) * loadVib;
      const windZ =
        Math.cos(elapsed * 0.75 + cable.swayPhase * 1.2) * cable.swayAmp +
        Math.cos(elapsed * 13.0 + cable.id) * loadVib;

      for (let i = 1; i < PARTICLES_PER_CABLE - 1; i++) {
        const i3 = i * 3;
        const x = pos[i3];
        const y = pos[i3 + 1];
        const z = pos[i3 + 2];

        const vx = (x - prev[i3]) * damp;
        const vy = (y - prev[i3 + 1]) * damp;
        const vz = (z - prev[i3 + 2]) * damp;

        prev[i3] = x;
        prev[i3 + 1] = y;
        prev[i3 + 2] = z;

        pos[i3] = x + vx + windX * dtSq;
        pos[i3 + 1] = y + vy + cable.gravity * dtSq;
        pos[i3 + 2] = z + vz + windZ * dtSq;

        if (pos[i3 + 1] < 0.16) {
          pos[i3 + 1] = 0.16;
        }
      }

      const lastI3 = (PARTICLES_PER_CABLE - 1) * 3;
      const restLen = cable.restSegLen;

      for (let iter = 0; iter < 6; iter++) {
        pos[0] = cable.startAnchor.x;
        pos[1] = cable.startAnchor.y;
        pos[2] = cable.startAnchor.z;
        pos[lastI3] = cable.endAnchor.x;
        pos[lastI3 + 1] = cable.endAnchor.y;
        pos[lastI3 + 2] = cable.endAnchor.z;

        for (let i = 0; i < SEGMENTS_PER_CABLE; i++) {
          const a3 = i * 3;
          const b3 = (i + 1) * 3;

          const dx = pos[b3] - pos[a3];
          const dy = pos[b3 + 1] - pos[a3 + 1];
          const dz = pos[b3 + 2] - pos[a3 + 2];

          const dist = Math.sqrt(dx * dx + dy * dy + dz * dz) || 0.0001;
          const diff = (dist - restLen) / dist;

          const pinA = i === 0;
          const pinB = i + 1 === PARTICLES_PER_CABLE - 1;

          if (!pinA && !pinB) {
            const half = diff * 0.5;
            pos[a3] += dx * half;
            pos[a3 + 1] += dy * half;
            pos[a3 + 2] += dz * half;
            pos[b3] -= dx * half;
            pos[b3 + 1] -= dy * half;
            pos[b3 + 2] -= dz * half;
          } else if (pinA && !pinB) {
            pos[b3] -= dx * diff;
            pos[b3 + 1] -= dy * diff;
            pos[b3 + 2] -= dz * diff;
          } else if (!pinA && pinB) {
            pos[a3] += dx * diff;
            pos[a3 + 1] += dy * diff;
            pos[a3 + 2] += dz * diff;
          }
        }
      }
    }
  }

  private stepPulses(dt: number) {
    const colorLerp = Math.min(1, dt * 6.0);
    for (let c = 0; c < this.cables.length; c++) {
      const cable = this.cables[c];
      cable.activeColor.lerp(cable.targetColor, colorLerp);
      cable.baseGlow += (cable.targetGlow - cable.baseGlow) * colorLerp;
      cable.touchFlash = Math.max(0, cable.touchFlash - dt * 2.5);

      const liveSpeedBoost = 0.56 + cable.loadFactor * 0.82 + this.spikeFactor * 0.42;

      if (cable.online && cable.loadFactor > 0.2) {
        cable.autoStreamTimer -= dt * (0.48 + cable.loadFactor * 1.25 + this.spikeFactor * 0.65);
        if (cable.autoStreamTimer <= 0) {
          cable.autoStreamTimer = 0.65 + Math.random() * 0.8;
          const hex =
            cable.loadFactor > 0.82
              ? 0xef4444
              : cable.loadFactor > 0.64
                ? 0xf59e0b
                : 0x38bdf8;
          this.spawnPulseOnCable(
            cable,
            hex,
            0.62 + cable.loadFactor * 0.68,
            1.2 + cable.loadFactor * 0.55
          );
        }
      }

      for (let p = 0; p < MAX_PULSES_PER_CABLE; p++) {
        if (cable.pulses[p] >= 0) {
          cable.pulses[p] += cable.pulseSpeeds[p] * liveSpeedBoost * dt;
          if (cable.pulses[p] > 1.18) {
            cable.pulses[p] = -1;
          }
        }
      }
    }
  }

  private rebuildTubeGeometry() {
    const oPos = this.outerPositions;
    const oNorm = this.outerNormals;

    const iPos = this.innerPositions;
    const iNorm = this.innerNormals;
    const iCol = this.innerPulseColors;
    const iEnergy = this.innerEnergies;

    for (let c = 0; c < this.cables.length; c++) {
      const cable = this.cables[c];
      const cPos = cable.pos;
      const baseOuterRadius = cable.radius;
      const innerOrbitRadius = baseOuterRadius * 0.34;
      const innerStrandRadius = baseOuterRadius * 0.215;

      const outerBaseVert = c * OUTER_VERTS_PER_CABLE;
      const cr = cable.activeColor.r;
      const cg = cable.activeColor.g;
      const cb = cable.activeColor.b;

      _tangent
        .set(cPos[3] - cPos[0], cPos[4] - cPos[1], cPos[5] - cPos[2])
        .normalize();
      if (Math.abs(_tangent.dot(_upRef)) > 0.92) {
        _normal.crossVectors(_tangent, _sideRef).normalize();
      } else {
        _normal.crossVectors(_tangent, _upRef).normalize();
      }
      _binormal.crossVectors(_tangent, _normal).normalize();
      _prevTangent.copy(_tangent);

      for (let s = 0; s < PARTICLES_PER_CABLE; s++) {
        const s3 = s * 3;
        const cx = cPos[s3];
        const cy = cPos[s3 + 1];
        const cz = cPos[s3 + 2];

        if (s === 0) {
          _tangent.set(cPos[3] - cx, cPos[4] - cy, cPos[5] - cz);
        } else if (s === PARTICLES_PER_CABLE - 1) {
          _tangent.set(cx - cPos[s3 - 3], cy - cPos[s3 - 2], cz - cPos[s3 - 1]);
        } else {
          _tangent.set(
            cPos[s3 + 3] - cPos[s3 - 3],
            cPos[s3 + 4] - cPos[s3 - 2],
            cPos[s3 + 5] - cPos[s3 - 1]
          );
        }
        const tLen = _tangent.length();
        if (tLen > 0.0001) {
          _tangent.multiplyScalar(1 / tLen);
        } else {
          _tangent.copy(_prevTangent);
        }

        if (s > 0) {
          _rotAxis.crossVectors(_prevTangent, _tangent);
          const axisLen = _rotAxis.length();
          if (axisLen > 0.0001) {
            _rotAxis.multiplyScalar(1 / axisLen);
            const dotVal = Math.max(-1, Math.min(1, _prevTangent.dot(_tangent)));
            const angle = Math.acos(dotVal);
            _quat.setFromAxisAngle(_rotAxis, angle);
            _normal.applyQuaternion(_quat).normalize();
          }
          _binormal.crossVectors(_tangent, _normal).normalize();
          _prevTangent.copy(_tangent);
        }

        const u = s / SEGMENTS_PER_CABLE;

        // Subtle physical radius bulge at the strain-relief rubber boots (ends) & periodic metal clamps
        const isBoot = u <= 0.062 || u >= 0.938;
        const bandPhase = (u * 5.0) % 1.0;
        const isClamp = !isBoot && bandPhase > 0.45 && bandPhase < 0.55;
        const outerRadius = isBoot
          ? baseOuterRadius * 1.28
          : isClamp
            ? baseOuterRadius * 1.14
            : baseOuterRadius;

        // 1) Update OUTER ARMORED JACKET ring vertices
        const oRingBase = outerBaseVert + s * OUTER_RING_VERTS;
        for (let r = 0; r < OUTER_RING_VERTS; r++) {
          const theta = (r / OUTER_RADIAL_SIDES) * Math.PI * 2;
          const cosT = Math.cos(theta);
          const sinT = Math.sin(theta);

          const nx = _normal.x * cosT + _binormal.x * sinT;
          const ny = _normal.y * cosT + _binormal.y * sinT;
          const nz = _normal.z * cosT + _binormal.z * sinT;

          const v3 = (oRingBase + r) * 3;
          oPos[v3] = cx + nx * outerRadius;
          oPos[v3 + 1] = cy + ny * outerRadius;
          oPos[v3 + 2] = cz + nz * outerRadius;

          oNorm[v3] = nx;
          oNorm[v3 + 1] = ny;
          oNorm[v3 + 2] = nz;
        }

        // 2) Update 3 HELICALLY TWISTED INNER GLOWING FIBER-OPTIC CORES inside this cable!
        const helixBaseAngle = u * cable.twistTurns * Math.PI * 2 + cable.id * 0.9;
        for (let st = 0; st < INNER_STRANDS_PER_CABLE; st++) {
          const stAngle = helixBaseAngle + (st * Math.PI * 2) / INNER_STRANDS_PER_CABLE;
          const offCos = Math.cos(stAngle);
          const offSin = Math.sin(stAngle);

          const scx = cx + (_normal.x * offCos + _binormal.x * offSin) * innerOrbitRadius;
          const scy = cy + (_normal.y * offCos + _binormal.y * offSin) * innerOrbitRadius;
          const scz = cz + (_normal.z * offCos + _binormal.z * offSin) * innerOrbitRadius;

          // Compute per-strand optical pulse energy (each inner wire flashes distinctly!)
          let energy = cable.baseGlow + cable.touchFlash * 0.55;
          if (cable.online) {
            for (let p = 0; p < MAX_PULSES_PER_CABLE; p++) {
              const head = cable.pulses[p];
              if (head >= 0) {
                const d = head - u;
                if (d >= -0.05 && d <= 0.24) {
                  const wave =
                    d < 0
                      ? Math.exp(-d * d * 1150.0)
                      : Math.exp(-d * 12.5);
                  // Primary strand gets 100% of the packet burst, sibling strands catch 28% optical crosstalk!
                  const strandWeight = cable.pulseStrand[p] === st ? 1.0 : 0.28;
                  energy += wave * cable.pulseStrength[p] * strandWeight;
                }
              }
            }
          }

          const strandGlobal = c * INNER_STRANDS_PER_CABLE + st;
          const iRingBase = strandGlobal * INNER_VERTS_PER_STRAND + s * INNER_RING_VERTS;

          for (let r = 0; r < INNER_RING_VERTS; r++) {
            const theta = (r / INNER_RADIAL_SIDES) * Math.PI * 2;
            const cosT = Math.cos(theta);
            const sinT = Math.sin(theta);

            const nx = _normal.x * cosT + _binormal.x * sinT;
            const ny = _normal.y * cosT + _binormal.y * sinT;
            const nz = _normal.z * cosT + _binormal.z * sinT;

            const vIdx = iRingBase + r;
            const v3 = vIdx * 3;

            iPos[v3] = scx + nx * innerStrandRadius;
            iPos[v3 + 1] = scy + ny * innerStrandRadius;
            iPos[v3 + 2] = scz + nz * innerStrandRadius;

            iNorm[v3] = nx;
            iNorm[v3 + 1] = ny;
            iNorm[v3 + 2] = nz;

            iCol[v3] = cr;
            iCol[v3 + 1] = cg;
            iCol[v3 + 2] = cb;

            iEnergy[vIdx] = energy;
          }
        }
      }
    }

    this.outerPosAttr.needsUpdate = true;
    this.outerNormAttr.needsUpdate = true;
    this.innerPosAttr.needsUpdate = true;
    this.innerNormAttr.needsUpdate = true;
    this.innerColAttr.needsUpdate = true;
    this.innerEnergyAttr.needsUpdate = true;
  }

  public dispose() {
    this.outerGeo.dispose();
    this.outerMat.dispose();
    this.innerGeo.dispose();
    this.innerMat.dispose();
    this.sparkGeo.dispose();
    this.sparkMat.dispose();
  }
}
