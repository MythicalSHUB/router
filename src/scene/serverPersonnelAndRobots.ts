import * as THREE from 'three';
import { PLYLoader } from 'three/addons/loaders/PLYLoader.js';
import { ServerNodeState } from '../types/router';
import { WorkstationSeatAnchor } from './nocDisplaysAndDesks';

export interface RobotStatusSnapshot {
  code: string;
  task: string;
  target: string;
  battery: number;
}

export interface ServerCrewAndRobotsRig {
  group: THREE.Group;
  syncRingTopology: (nodeAngles: number[], ringRadius: number) => void;
  update: (
    dt: number,
    elapsed: number,
    nodes: ServerNodeState[],
    coreLoad: number,
    spikeActive: boolean
  ) => void;
  getRobotStatuses: () => RobotStatusSnapshot[];
  dispose: () => void;
}

interface ArticulatedHumanParts {
  root: THREE.Group;
  pelvis: THREE.Object3D;
  torso: THREE.Object3D;
  head: THREE.Object3D;
  shoulderL: THREE.Object3D;
  elbowL: THREE.Object3D;
  shoulderR: THREE.Object3D;
  elbowR: THREE.Object3D;
  hipL: THREE.Object3D;
  kneeL: THREE.Object3D;
  hipR: THREE.Object3D;
  kneeR: THREE.Object3D;
  pelvisBaseY: number;
  ready: boolean;
  scanBeam?: THREE.Mesh;
  scanBeamMat?: THREE.MeshBasicMaterial;
}

interface SeatedOperatorActor {
  parts: ArticulatedHumanParts;
  phase: number;
  baseFacingY: number;
}

interface RoamingEngineerActor {
  parts: ArticulatedHumanParts;
  gender: 'male' | 'female';
  laneOffset: number;
  angle: number;
  targetAngle: number;
  targetNodeIdx: number;
  state: 'walking' | 'inspecting';
  stateTimer: number;
  walkCycle: number;
  facingY: number;
  speed: number;
}

interface MaintenanceRobotActor {
  code: string;
  root: THREE.Group;
  wheels: THREE.Object3D[];
  mast: THREE.Group;
  upperBody: THREE.Group;
  head: THREE.Group;
  lidar: THREE.Object3D;
  armL: THREE.Group;
  forearmL: THREE.Group;
  armR: THREE.Group;
  forearmR: THREE.Group;
  eyeMat: THREE.MeshStandardMaterial;
  scanFan: THREE.Mesh;
  scanFanMat: THREE.MeshBasicMaterial;
  zone: 'outer' | 'inner';
  angle: number;
  radius: number;
  targetAngle: number;
  targetNodeIdx: number;
  targetLabel: string;
  state: 'patrol' | 'service';
  stateTimer: number;
  facingY: number;
  battery: number;
  phase: number;
}

function normalizeAngleDelta(from: number, to: number): number {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function dampAngle(current: number, target: number, lambda: number, dt: number): number {
  const diff = normalizeAngleDelta(current, target);
  return current + diff * (1 - Math.exp(-lambda * dt));
}

/**
 * Helper to create a smooth chamfered octagonal/polygonal extruded hull (zero sharp boxes!)
 */
function createChamferedOctagonGeometry(
  radius: number,
  height: number,
  bevel = 0.06
): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  const sides = 8;
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2 + Math.PI / 8;
    const x = Math.cos(a) * radius;
    const y = Math.sin(a) * radius;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.05, height - bevel * 2),
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 3,
  });
  geo.rotateX(Math.PI / 2);
  geo.center();
  return geo;
}

/**
 * Helper to create a smooth rounded-corner beveled panel (tablets, armor plates, footwear soles)
 */
function createBeveledPillGeometry(
  w: number,
  h: number,
  d: number,
  r: number,
  bevel = 0.02
): THREE.ExtrudeGeometry {
  const hw = w * 0.5;
  const hh = h * 0.5;
  const cr = Math.min(r, hw * 0.48, hh * 0.48);
  const s = new THREE.Shape();
  s.moveTo(-hw + cr, -hh);
  s.lineTo(hw - cr, -hh);
  s.quadraticCurveTo(hw, -hh, hw, -hh + cr);
  s.lineTo(hw, hh - cr);
  s.quadraticCurveTo(hw, hh, hw - cr, hh);
  s.lineTo(-hw + cr, hh);
  s.quadraticCurveTo(-hw, hh, -hw, hh - cr);
  s.lineTo(-hw, -hh + cr);
  s.quadraticCurveTo(-hw, -hh, -hw + cr, -hh);

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: Math.max(0.01, d - bevel * 2),
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 3,
    curveSegments: 10,
  });
  geo.center();
  return geo;
}

/**
 * Sculpted anatomical tapered limb using LatheGeometry (origin at top joint y = 0, extending downward to -len)
 */
function createSculptedLimbGeometry(
  topR: number,
  midR: number,
  botR: number,
  len: number,
  midFrac = 0.45,
  segs = 14
): THREE.LatheGeometry {
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.001, 0),
    new THREE.Vector2(topR * 0.85, -len * 0.03),
    new THREE.Vector2(topR, -len * 0.14),
    new THREE.Vector2(midR, -len * midFrac),
    new THREE.Vector2(botR * 1.06, -len * 0.86),
    new THREE.Vector2(botR, -len * 0.96),
    new THREE.Vector2(0.001, -len),
  ];
  return new THREE.LatheGeometry(pts, segs);
}

/**
 * Builds tower-scale, studio-sculpted Men & Women Engineers (~3.55–3.80 units tall)
 * and Precision Industrial Maintenance Robots (~3.8–4.8 units tall) using smooth
 * LatheGeometry, beveled ExtrudeGeometry, and TubeGeometry — zero blocky primitives, zero lag!
 */
export function buildServerCrewAndRobots(
  seatAnchors: WorkstationSeatAnchor[],
  initialNodeAngles: number[],
  initialRingRadius: number,
  contactShadowTex: THREE.Texture,
  isSoftwareGl: boolean
): ServerCrewAndRobotsRig {
  const group = new THREE.Group();
  group.name = 'server_personnel_and_robots';

  let nodeAngles = [...initialNodeAngles];
  let ringRadius = initialRingRadius;

  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geos.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    mats.push(m);
    return m;
  };

  // ============================================================================
  // 1. REAL SLOYD-HUMAN.PLY SKINNED TECHNICIANS (~3.72m Male / ~3.52m Female)
  //    Loads /models/sloyd-human.ply once, auto-skins onto an 11-bone skeleton,
  //    paints multi-zone technician uniforms (boots, cargo pants, polo/jacket,
  //    reflective hi-vis vest, gloves, skin & hair), and attaches 3D tech gear!
  // ============================================================================
  const PLY_RAW_HEIGHT = 172.68;
  const PLY_TARGET_HEIGHT = 3.72;
  const PLY_SCALE = PLY_TARGET_HEIGHT / PLY_RAW_HEIGHT; // ~0.021543 units/cm
  const PLY_PELVIS_Y = 86.0 * PLY_SCALE; // ~1.853m standing hip height

  const humanShadowGeo = trackGeo(new THREE.PlaneGeometry(2.2, 2.2));
  const shadowMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: contactShadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.5,
    })
  );

  // Sculpted 3D Technician Equipment Geometries (mounted directly to PLY skeleton bones!)
  // Safety Hard Hat (dome + curved brim + top ridge + front LED headlamp)
  const hardHatDomePts = [
    new THREE.Vector2(0.001, 0.25),
    new THREE.Vector2(0.14, 0.235),
    new THREE.Vector2(0.22, 0.16),
    new THREE.Vector2(0.245, 0.04),
    new THREE.Vector2(0.252, -0.02),
    new THREE.Vector2(0.275, -0.03),
  ];
  const hardHatDomeGeo = trackGeo(new THREE.LatheGeometry(hardHatDomePts, 20));
  hardHatDomeGeo.scale(0.96, 1.0, 1.12);
  const hardHatBrimGeo = trackGeo(
    new THREE.CylinderGeometry(0.26, 0.29, 0.024, 18, 1, false, -0.95, 1.9)
  );
  const hardHatRidgeGeo = trackGeo(createBeveledPillGeometry(0.095, 0.045, 0.44, 0.03, 0.012));
  const headlampBodyGeo = trackGeo(createBeveledPillGeometry(0.11, 0.06, 0.05, 0.02, 0.01));
  const headlampLensGeo = trackGeo(new THREE.PlaneGeometry(0.078, 0.034));

  // NOC Over-Head Comms Headset + Protective Tech Safety Glasses
  const headsetBandGeo = trackGeo(new THREE.TorusGeometry(0.23, 0.02, 8, 20, Math.PI));
  const headsetCupGeo = trackGeo(new THREE.CylinderGeometry(0.062, 0.062, 0.042, 14));
  const micBoomCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.22, -0.01, 0.02),
    new THREE.Vector3(-0.21, -0.09, 0.16),
    new THREE.Vector3(-0.08, -0.11, 0.26),
  ]);
  const micBoomGeo = trackGeo(new THREE.TubeGeometry(micBoomCurve, 10, 0.009, 6, false));
  const techVisorGlassGeo = trackGeo(
    new THREE.CylinderGeometry(0.215, 0.215, 0.072, 16, 1, true, -0.68, 1.36)
  );

  // Industrial Technician Utility Belt + Side Tool Pouches + Walkie-Talkie Radio + Kouzu ID Badge
  const waistBeltGeo = trackGeo(new THREE.TorusGeometry(0.36, 0.046, 8, 20));
  waistBeltGeo.scale(1.06, 0.72, 1.0);
  const beltBuckleGeo = trackGeo(createBeveledPillGeometry(0.13, 0.095, 0.045, 0.02, 0.01));
  const toolPouchGeo = trackGeo(createBeveledPillGeometry(0.16, 0.22, 0.11, 0.035, 0.014));
  const radioBodyGeo = trackGeo(createBeveledPillGeometry(0.085, 0.19, 0.06, 0.02, 0.008));
  const radioAntGeo = trackGeo(new THREE.CylinderGeometry(0.007, 0.011, 0.22, 6));
  const lanyardBadgeGeo = trackGeo(createBeveledPillGeometry(0.115, 0.155, 0.022, 0.02, 0.005));
  const lanyardStrapCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.14, 0.96, 0.08),
    new THREE.Vector3(-0.06, 0.76, 0.26),
    new THREE.Vector3(0.08, 0.62, 0.29),
    new THREE.Vector3(0.15, 0.82, 0.22),
    new THREE.Vector3(0.13, 0.96, 0.06),
  ]);
  const lanyardStrapGeo = trackGeo(new THREE.TubeGeometry(lanyardStrapCurve, 14, 0.009, 6, false));

  // Raised Reflective Chest/Waist Safety Bands for Roaming Technicians
  const reflectiveBandGeo = trackGeo(new THREE.TorusGeometry(0.37, 0.024, 6, 20));
  reflectiveBandGeo.scale(1.08, 0.72, 1.0);

  // Rugged Curved Handheld Diagnostic Tablet + Ergonomic Thermal Rack Scanner
  const tabletHullGeo = trackGeo(createBeveledPillGeometry(0.52, 0.36, 0.04, 0.05, 0.012));
  const tabletScreenGeo = trackGeo(new THREE.PlaneGeometry(0.44, 0.28));
  const scannerBarrelGeo = trackGeo(new THREE.CylinderGeometry(0.036, 0.046, 0.34, 12));
  const scannerGripGeo = trackGeo(new THREE.CapsuleGeometry(0.034, 0.14, 5, 8));
  const techBeamGeo = trackGeo(new THREE.ConeGeometry(0.62, 2.25, 18, 1, true));

  // Shared Studio PBR Materials for Technician Gear
  const hiVisVestMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xe67e0a, roughness: 0.56, metalness: 0.08 })
  );
  const hardHatWhiteMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xeaf0f6, roughness: 0.28, metalness: 0.18 })
  );
  const hardHatAmberMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.3, metalness: 0.18 })
  );
  const hiVisReflectMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      emissive: 0x38bdf8,
      emissiveIntensity: 0.75,
      roughness: 0.24,
      metalness: 0.45,
    })
  );
  const headlampGlowMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      emissive: 0xe0f2fe,
      emissiveIntensity: 2.2,
      roughness: 0.15,
    })
  );
  const darkMetalMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x141923, roughness: 0.38, metalness: 0.65 })
  );
  const pouchFabricMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x1e2633, roughness: 0.82, metalness: 0.08 })
  );
  const chromeTrimMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xb2bcc9, roughness: 0.24, metalness: 0.9 })
  );
  const visorTintMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x0ea5e9,
      roughness: 0.12,
      metalness: 0.4,
      transparent: true,
      opacity: 0.45,
    })
  );
  const badgeCyanMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xe0f2fe,
      emissive: 0x38bdf8,
      emissiveIntensity: 0.85,
      roughness: 0.25,
    })
  );
  const tabletGlowMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x38bdf8,
      emissiveIntensity: 1.55,
      roughness: 0.18,
    })
  );

  // Shared vertex-colored PBR material for all skinned sloyd-human.ply technicians (1 material!)
  const plyTechnicianMat = trackMat(
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.64,
      metalness: 0.08,
    })
  );

  const skinPalette = [0xeec29d, 0xd49c74, 0x9b6442, 0xe4b48c, 0xc0865e];
  const hairPalette = [0x1c1715, 0x3c2719, 0x5c3921, 0x241f1e, 0x7b502c];
  const uniformTopPalette = [
    0x1e3f68, // Kouzu Ops Navy
    0x1e5262, // Data-Center Teal
    0x2c3b4f, // Tactical Slate
    0x1d4f44, // Cooling Ops Forest
    0x323b5c, // Core Indigo
    0x394b61, // Steel Blue
  ];
  const pantsPalette = [0x171d28, 0x222b3a, 0x1b232e];

  // Helper: create a smooth 11-bone humanoid skeleton matching exact sloyd-human.ply cm landmarks
  const createPlySkeleton = () => {
    const S = PLY_SCALE;
    const pelvis = new THREE.Bone();
    pelvis.name = 'pelvis';
    pelvis.position.set(0, 86.0 * S, 0);

    const spine = new THREE.Bone();
    spine.name = 'spine';
    spine.position.set(0, 16.0 * S, 0); // Y = 102
    pelvis.add(spine);

    const head = new THREE.Bone();
    head.name = 'head';
    head.position.set(0, 49.0 * S, 3.0 * S); // Y = 151
    spine.add(head);

    const shoulderL = new THREE.Bone();
    shoulderL.name = 'shoulderL';
    shoulderL.position.set(-20.5 * S, 36.0 * S, -2.0 * S); // (-20.5, 138, -2)
    spine.add(shoulderL);

    const elbowL = new THREE.Bone();
    elbowL.name = 'elbowL';
    elbowL.position.set(-17.5 * S, -17.0 * S, 3.5 * S); // (-38, 121, 1.5)
    shoulderL.add(elbowL);

    const shoulderR = new THREE.Bone();
    shoulderR.name = 'shoulderR';
    shoulderR.position.set(20.5 * S, 36.0 * S, -2.0 * S); // (20.5, 138, -2)
    spine.add(shoulderR);

    const elbowR = new THREE.Bone();
    elbowR.name = 'elbowR';
    elbowR.position.set(17.5 * S, -17.0 * S, 3.5 * S); // (38, 121, 1.5)
    shoulderR.add(elbowR);

    const hipL = new THREE.Bone();
    hipL.name = 'hipL';
    hipL.position.set(-10.5 * S, -4.0 * S, 0.5 * S); // (-10.5, 82, 0.5)
    pelvis.add(hipL);

    const kneeL = new THREE.Bone();
    kneeL.name = 'kneeL';
    kneeL.position.set(-4.2 * S, -34.0 * S, -4.6 * S); // (-14.7, 48, -4.1)
    hipL.add(kneeL);

    const hipR = new THREE.Bone();
    hipR.name = 'hipR';
    hipR.position.set(10.5 * S, -4.0 * S, 0.5 * S); // (10.5, 82, 0.5)
    pelvis.add(hipR);

    const kneeR = new THREE.Bone();
    kneeR.name = 'kneeR';
    kneeR.position.set(4.2 * S, -34.0 * S, -4.6 * S); // (14.7, 48, -4.1)
    hipR.add(kneeR);

    const bones = [
      pelvis,    // 0
      spine,     // 1
      head,      // 2
      shoulderL, // 3
      elbowL,    // 4
      shoulderR, // 5
      elbowR,    // 6
      hipL,      // 7
      kneeL,     // 8
      hipR,      // 9
      kneeR,     // 10
    ];
    pelvis.updateMatrixWorld(true);
    const skeleton = new THREE.Skeleton(bones);
    return {
      skeleton,
      pelvis,
      torso: spine,
      head,
      shoulderL,
      elbowL,
      shoulderR,
      elbowR,
      hipL,
      kneeL,
      hipR,
      kneeR,
    };
  };

  // Precompute smooth anatomical skinning weights on sloyd-human.ply ONCE
  const prepareSkinnedPlyBase = (rawGeo: THREE.BufferGeometry): THREE.BufferGeometry => {
    const geo = rawGeo;
    geo.computeVertexNormals();
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    const count = pos.count;

    const skinIndices = new Uint16Array(count * 4);
    const skinWeights = new Float32Array(count * 4);

    for (let i = 0; i < count; i++) {
      const rx = pos.getX(i);
      const ry = pos.getY(i);
      const rz = pos.getZ(i);

      // Scale geometry directly into tower-scale world units (feet at y = 0)
      pos.setXYZ(i, rx * PLY_SCALE, Math.max(0, ry + 0.055) * PLY_SCALE, rz * PLY_SCALE);

      const ax = Math.abs(rx);
      let i0 = 0, w0 = 1, i1 = 0, w1 = 0, i2 = 0, w2 = 0;

      if (ry < 84.0) {
        // Legs: left (7/8) or right (9/10), smoothly blended at knee (40..56) and hip (73..84)
        const isRight = rx >= 0;
        const hipIdx = isRight ? 9 : 7;
        const kneeIdx = isRight ? 10 : 8;
        const shinW = 1 - THREE.MathUtils.smoothstep(ry, 40.0, 56.0);
        const pelvisW = THREE.MathUtils.smoothstep(ry, 73.0, 84.0);
        const legW = 1 - pelvisW;
        i0 = pelvisW > 0.001 ? 0 : hipIdx;
        w0 = pelvisW > 0.001 ? pelvisW : legW * (1 - shinW);
        i1 = pelvisW > 0.001 ? hipIdx : kneeIdx;
        w1 = pelvisW > 0.001 ? legW * (1 - shinW) : legW * shinW;
        i2 = kneeIdx;
        w2 = pelvisW > 0.001 ? legW * shinW : 0;
      } else if (ax > 19.5 && ry > 93.0) {
        // Arms: left (3/4) or right (5/6), smoothly blended at shoulder (19.5..24.5) and elbow (34..42)
        const isRight = rx >= 0;
        const shIdx = isRight ? 5 : 3;
        const elIdx = isRight ? 6 : 4;
        const armBlend = THREE.MathUtils.smoothstep(ax, 19.5, 25.0);
        const forearmBlend = THREE.MathUtils.smoothstep(ax, 33.5, 42.5);
        i0 = 1; // spine
        w0 = 1 - armBlend;
        i1 = shIdx;
        w1 = armBlend * (1 - forearmBlend);
        i2 = elIdx;
        w2 = armBlend * forearmBlend;
      } else {
        // Pelvis (0) -> Spine (1) -> Head (2)
        const spineW = THREE.MathUtils.smoothstep(ry, 86.0, 104.0);
        const headW = THREE.MathUtils.smoothstep(ry, 146.5, 154.0);
        i0 = 0;
        w0 = 1 - spineW;
        i1 = 1;
        w1 = spineW * (1 - headW);
        i2 = 2;
        w2 = spineW * headW;
      }

      const sum = w0 + w1 + w2 || 1;
      const o = i * 4;
      skinIndices[o] = i0;
      skinIndices[o + 1] = i1;
      skinIndices[o + 2] = i2;
      skinIndices[o + 3] = 0;
      skinWeights[o] = w0 / sum;
      skinWeights[o + 1] = w1 / sum;
      skinWeights[o + 2] = w2 / sum;
      skinWeights[o + 3] = 0;
    }

    pos.needsUpdate = true;
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));
    geo.computeBoundingSphere();
    return geo;
  };

  // Paint crisp per-vertex technician clothing directly onto a cloned BufferGeometry (shares position/normal/skin buffers!)
  const createDressedTechnicianGeometry = (
    baseGeo: THREE.BufferGeometry,
    opts: {
      variantIdx: number;
      gender: 'male' | 'female';
      withHiVisVest: boolean;
    }
  ): THREE.BufferGeometry => {
    const geo = new THREE.BufferGeometry();
    geo.setIndex(baseGeo.getIndex());
    geo.setAttribute('position', baseGeo.getAttribute('position'));
    geo.setAttribute('normal', baseGeo.getAttribute('normal'));
    geo.setAttribute('skinIndex', baseGeo.getAttribute('skinIndex'));
    geo.setAttribute('skinWeight', baseGeo.getAttribute('skinWeight'));

    const pos = baseGeo.getAttribute('position') as THREE.BufferAttribute;
    const count = pos.count;
    const colors = new Float32Array(count * 3);

    const cSkin = new THREE.Color(skinPalette[opts.variantIdx % skinPalette.length]);
    const cHair = new THREE.Color(
      hairPalette[(opts.variantIdx * 2 + (opts.gender === 'female' ? 1 : 0)) % hairPalette.length]
    );
    const cShirt = new THREE.Color(uniformTopPalette[opts.variantIdx % uniformTopPalette.length]);
    const cCollar = new THREE.Color(0x38bdf8).lerp(cShirt, 0.35);
    const cPants = new THREE.Color(pantsPalette[opts.variantIdx % pantsPalette.length]);
    const cKneePad = new THREE.Color(0x11161f);
    const cBoot = new THREE.Color(0x12161e);
    const cBootSole = new THREE.Color(0x8c97a6);
    const cBelt = new THREE.Color(0x11151c);
    const cVest = new THREE.Color(0xe67e0a);
    const cReflect = new THREE.Color(0xdbf0ff);
    const cGlove = new THREE.Color(0x1a2230);
    const cOut = new THREE.Color();

    const invS = 1 / PLY_SCALE;

    for (let i = 0; i < count; i++) {
      const x = pos.getX(i) * invS;
      const y = pos.getY(i) * invS;
      const z = pos.getZ(i) * invS;
      const ax = Math.abs(x);

      if (y < 3.4) {
        // Heavy-duty work boot rubber sole
        cOut.copy(cBootSole);
      } else if (y < 14.5) {
        // Steel-toe technician work boots
        cOut.copy(cBoot);
      } else if (y < 98.5 && !(ax > 22 && y > 93)) {
        // Tactical work trousers + reinforced knee pads
        if (y > 43.0 && y < 55.5 && z > -5.5) {
          cOut.copy(cKneePad);
        } else {
          cOut.copy(cPants);
        }
      } else if (y >= 98.5 && y < 104.0 && ax < 21.0) {
        // Utility waist belt
        cOut.copy(cBelt);
      } else if (ax > 51.0 && y > 93.0) {
        // Hands: dark ESD anti-static technician gloves on field techs, skin on NOC operators
        cOut.copy(opts.withHiVisVest ? cGlove : cSkin);
      } else if (ax > 36.5 && y > 93.0) {
        // Forearms: long-sleeve jacket for field technicians, rolled-sleeve polo for seated NOC operators
        cOut.copy(opts.withHiVisVest ? cShirt : cSkin);
      } else if (y >= 104.0 && y < 148.5) {
        // Torso & Upper Arms
        if (opts.withHiVisVest && ax < 20.5 && y >= 104.5 && y < 144.0) {
          // High-visibility safety vest with bright horizontal & vertical reflective strips
          const isHorizStripe =
            (y >= 113.0 && y <= 117.5) || (y >= 127.0 && y <= 131.5);
          const isVertStrap = ax >= 9.0 && ax <= 13.0 && y > 117.0;
          const isCenterZip = ax < 1.3 && z > 6.0;
          if (isCenterZip) {
            cOut.copy(cBelt);
          } else if (isHorizStripe || isVertStrap) {
            cOut.copy(cReflect);
          } else {
            cOut.copy(cVest);
          }
        } else if (y >= 144.5 && ax < 11.5) {
          // Crisp Kouzu technician collar trim
          cOut.copy(cCollar);
        } else {
          cOut.copy(cShirt);
        }
      } else if (y >= 148.5) {
        // Neck, Face & Sculpted Hair Cap
        const isHair =
          y > 164.5 ||
          (y > 155.5 && z < 3.2) ||
          (opts.gender === 'female' && y > 149.5 && z < 0.8);
        cOut.copy(isHair ? cHair : cSkin);
      } else {
        cOut.copy(cShirt);
      }

      const o = i * 3;
      colors[o] = cOut.r;
      colors[o + 1] = cOut.g;
      colors[o + 2] = cOut.b;
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeBoundingSphere();
    return geo;
  };

  // Mount real skinned sloyd-human.ply + sculpted 3D technician gear into an actor slot
  const attachPlyTechnicianToSlot = (
    parts: ArticulatedHumanParts,
    baseGeo: THREE.BufferGeometry,
    opts: {
      gender: 'male' | 'female';
      variantIdx: number;
      withHiVisVest: boolean;
      withTools: boolean;
      isSeated: boolean;
    }
  ) => {
    const S = PLY_SCALE;
    const sk = createPlySkeleton();
    const dressedGeo = trackGeo(
      createDressedTechnicianGeometry(baseGeo, {
        variantIdx: opts.variantIdx,
        gender: opts.gender,
        withHiVisVest: opts.withHiVisVest,
      })
    );

    const mesh = new THREE.SkinnedMesh(dressedGeo, plyTechnicianMat);
    mesh.castShadow = !isSoftwareGl;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.add(sk.pelvis);
    mesh.bind(sk.skeleton);
    parts.root.add(mesh);

    // Subtle gender proportion refinement while preserving authentic sloyd-human.ply silhouette
    const scaleH = opts.gender === 'female' ? 0.94 : 1.01;
    const scaleW = opts.gender === 'female' ? 0.91 : 1.01;
    parts.root.scale.set(scaleW, scaleH, scaleH);

    // 1. Utility Tool Belt + Buckle + Twin Technician Tool Pouches (on pelvis bone)
    const beltY = (100.5 - 86.0) * S;
    const belt = new THREE.Mesh(waistBeltGeo, darkMetalMat);
    belt.rotation.x = Math.PI / 2;
    belt.position.set(0, beltY, 0.02);
    sk.pelvis.add(belt);

    const buckle = new THREE.Mesh(beltBuckleGeo, chromeTrimMat);
    buckle.position.set(0, beltY, 11.8 * S);
    sk.pelvis.add(buckle);

    for (const side of [-1, 1]) {
      const pouch = new THREE.Mesh(toolPouchGeo, pouchFabricMat);
      pouch.position.set(side * 19.2 * S, beltY - 0.05, 1.5 * S);
      pouch.rotation.y = side * 0.25;
      sk.pelvis.add(pouch);
    }

    // 2. Chest Gear on Spine Bone (Glowing Kouzu ID Lanyard + Reflective Vest Bands + Shoulder Radio)
    const badge = new THREE.Mesh(lanyardBadgeGeo, badgeCyanMat);
    badge.position.set(8.8 * S, (128.0 - 102.0) * S, 13.6 * S);
    sk.torso.add(badge);

    const lanyard = new THREE.Mesh(lanyardStrapGeo, darkMetalMat);
    lanyard.position.set(0, 0.04, 0.02);
    sk.torso.add(lanyard);

    if (opts.withHiVisVest) {
      for (const bandCm of [115.0, 129.0]) {
        const band = new THREE.Mesh(reflectiveBandGeo, hiVisReflectMat);
        band.rotation.x = Math.PI / 2;
        band.position.set(0, (bandCm - 102.0) * S, 0.02);
        sk.torso.add(band);
      }

      // Clip-on two-way comms radio on technician shoulder
      const radio = new THREE.Group();
      radio.position.set(-13.8 * S, (137.0 - 102.0) * S, 9.8 * S);
      radio.add(new THREE.Mesh(radioBodyGeo, darkMetalMat));
      const ant = new THREE.Mesh(radioAntGeo, darkMetalMat);
      ant.position.set(0.02, 0.16, 0);
      radio.add(ant);
      sk.torso.add(radio);
    }

    // 3. Head Gear on Head Bone (Hard Hat + Headlamp + Safety Visor OR NOC Comms Headset)
    const headCenterY = (162.5 - 151.0) * S;
    const headCenterZ = 2.2 * S;

    if (opts.withHiVisVest) {
      // Sculpted Kouzu Technician Safety Hard Hat with Front LED Headlamp
      const hatGroup = new THREE.Group();
      hatGroup.position.set(0, headCenterY + 0.07, headCenterZ);
      const hatMat = opts.variantIdx % 2 === 0 ? hardHatWhiteMat : hardHatAmberMat;
      const dome = new THREE.Mesh(hardHatDomeGeo, hatMat);
      dome.castShadow = !isSoftwareGl;
      hatGroup.add(dome);
      const brim = new THREE.Mesh(hardHatBrimGeo, hatMat);
      brim.position.set(0, -0.02, 0.06);
      hatGroup.add(brim);
      const ridge = new THREE.Mesh(hardHatRidgeGeo, hatMat);
      ridge.position.set(0, 0.23, 0.0);
      hatGroup.add(ridge);

      const lamp = new THREE.Mesh(headlampBodyGeo, darkMetalMat);
      lamp.position.set(0, 0.06, 0.27);
      hatGroup.add(lamp);
      const lens = new THREE.Mesh(headlampLensGeo, headlampGlowMat);
      lens.position.set(0, 0.06, 0.302);
      hatGroup.add(lens);
      sk.head.add(hatGroup);

      // Protective Tech Safety Eyewear
      const visor = new THREE.Mesh(techVisorGlassGeo, visorTintMat);
      visor.position.set(0, headCenterY - 0.02, headCenterZ + 0.03);
      sk.head.add(visor);
    } else {
      // NOC Operations Over-Head Comms Headset + Mic Boom
      const headsetGroup = new THREE.Group();
      headsetGroup.position.set(0, headCenterY, headCenterZ);
      const band = new THREE.Mesh(headsetBandGeo, darkMetalMat);
      band.position.set(0, 0.04, 0);
      headsetGroup.add(band);
      for (const side of [-1, 1]) {
        const cup = new THREE.Mesh(headsetCupGeo, darkMetalMat);
        cup.rotation.z = Math.PI / 2;
        cup.position.set(side * 0.215, -0.01, 0.02);
        headsetGroup.add(cup);
      }
      headsetGroup.add(new THREE.Mesh(micBoomGeo, darkMetalMat));
      sk.head.add(headsetGroup);

      if (opts.variantIdx % 2 === 0) {
        const visor = new THREE.Mesh(techVisorGlassGeo, visorTintMat);
        visor.position.set(0, headCenterY - 0.02, headCenterZ + 0.03);
        sk.head.add(visor);
      }
    }

    // 4. Handheld Diagnostic Tablet & Laser Rack Scanner on Roaming Technicians' Hands
    if (opts.withTools) {
      // Left hand offset relative to elbowL (-38, 121, 1.5) -> hand (~-58, 105, 19)
      const handLPos = new THREE.Vector3(-20.0 * S, -16.0 * S, 17.5 * S);
      const tablet = new THREE.Group();
      tablet.position.copy(handLPos);
      tablet.rotation.set(-0.55, 0.38, -0.45);
      tablet.add(new THREE.Mesh(tabletHullGeo, darkMetalMat));
      const tScr = new THREE.Mesh(tabletScreenGeo, tabletGlowMat);
      tScr.position.z = 0.022;
      tablet.add(tScr);
      sk.elbowL.add(tablet);

      // Right hand offset relative to elbowR (+38, 121, 1.5) -> hand (~+58, 105, 19)
      const handRPos = new THREE.Vector3(20.0 * S, -16.0 * S, 17.5 * S);
      const scannerGroup = new THREE.Group();
      scannerGroup.position.copy(handRPos);
      scannerGroup.rotation.set(0.1, -0.25, 0.65);
      const barrel = new THREE.Mesh(scannerBarrelGeo, darkMetalMat);
      barrel.rotation.x = Math.PI / 2;
      barrel.position.z = 0.08;
      scannerGroup.add(barrel);
      const grip = new THREE.Mesh(scannerGripGeo, hiVisVestMat);
      grip.position.set(0, -0.08, -0.02);
      grip.rotation.x = -0.25;
      scannerGroup.add(grip);

      const scanBeamMat = trackMat(
        new THREE.MeshBasicMaterial({
          color: 0x38bdf8,
          transparent: true,
          opacity: 0.0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
        })
      );
      const scanBeam = new THREE.Mesh(techBeamGeo, scanBeamMat);
      scanBeam.rotation.x = -Math.PI / 2;
      scanBeam.position.set(0, 0, 1.38);
      scannerGroup.add(scanBeam);
      sk.elbowR.add(scannerGroup);

      parts.scanBeam = scanBeam;
      parts.scanBeamMat = scanBeamMat;
    }

    // Bind real skeleton bones onto the actor slot
    parts.pelvis = sk.pelvis;
    parts.torso = sk.torso;
    parts.head = sk.head;
    parts.shoulderL = sk.shoulderL;
    parts.elbowL = sk.elbowL;
    parts.shoulderR = sk.shoulderR;
    parts.elbowR = sk.elbowR;
    parts.hipL = sk.hipL;
    parts.kneeL = sk.kneeL;
    parts.hipR = sk.hipR;
    parts.kneeR = sk.kneeR;
    parts.pelvisBaseY = PLY_PELVIS_Y;
    parts.ready = true;

    // Apply immediate seated pose for NOC desk technicians
    if (opts.isSeated) {
      parts.pelvis.position.set(0, 1.18, -0.08);
      parts.torso.rotation.x = 0.08;

      parts.hipL.rotation.set(-1.46, 0.06, 0);
      parts.kneeL.rotation.set(1.46, 0, 0);
      parts.hipR.rotation.set(-1.46, -0.06, 0);
      parts.kneeR.rotation.set(1.46, 0, 0);

      parts.shoulderL.rotation.set(-0.56, 0.08, 0.72);
      parts.elbowL.rotation.set(-0.56, 0.16, 0.12);
      parts.shoulderR.rotation.set(-0.56, -0.08, -0.72);
      parts.elbowR.rotation.set(-0.56, -0.16, -0.12);
    }
  };

  // Helper: create an actor slot container with contact shadow immediately (populated once PLY loads)
  const createHumanActorSlot = (): ArticulatedHumanParts => {
    const root = new THREE.Group();
    const shadow = new THREE.Mesh(humanShadowGeo, shadowMat);
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.018;
    root.add(shadow);

    const dummy = new THREE.Object3D();
    return {
      root,
      pelvis: dummy,
      torso: dummy,
      head: dummy,
      shoulderL: dummy,
      elbowL: dummy,
      shoulderR: dummy,
      elbowR: dummy,
      hipL: dummy,
      kneeL: dummy,
      hipR: dummy,
      kneeR: dummy,
      pelvisBaseY: PLY_PELVIS_Y,
      ready: false,
    };
  };

  // ============================================================================
  // 2. SPAWN 6 TOWER-SCALE SEATED NOC TECHNICIANS (3 WOMEN + 3 MEN AT THE 6 DESKS!)
  // ============================================================================
  const seatedOperators: SeatedOperatorActor[] = seatAnchors.map((anchor, idx) => {
    const parts = createHumanActorSlot();
    parts.root.position.copy(anchor.position);
    parts.root.rotation.y = anchor.facingY;
    group.add(parts.root);
    return {
      parts,
      phase: idx * 1.47,
      baseFacingY: anchor.facingY,
    };
  });

  // ============================================================================
  // 3. SPAWN 4 TOWER-SCALE ROAMING MAINTENANCE TECHNICIANS (2 WOMEN + 2 MEN)
  // ============================================================================
  const roamingEngineers: RoamingEngineerActor[] = [];
  const roamingSpecs: Array<{ gender: 'male' | 'female'; startFrac: number; laneOffset: number }> = [
    { gender: 'female', startFrac: 0.06, laneOffset: 2.35 },
    { gender: 'male', startFrac: 0.31, laneOffset: 2.55 },
    { gender: 'female', startFrac: 0.56, laneOffset: 2.38 },
    { gender: 'male', startFrac: 0.81, laneOffset: 2.58 },
  ];

  roamingSpecs.forEach((spec, idx) => {
    const parts = createHumanActorSlot();
    const initAngle = spec.startFrac * Math.PI * 2;
    const walkR = ringRadius + spec.laneOffset;
    parts.root.position.set(Math.cos(initAngle) * walkR, 0, Math.sin(initAngle) * walkR);
    group.add(parts.root);

    const targetNodeIdx = idx % Math.max(1, nodeAngles.length);
    const targetAngle = nodeAngles[targetNodeIdx] ?? initAngle;

    roamingEngineers.push({
      parts,
      gender: spec.gender,
      laneOffset: spec.laneOffset,
      angle: initAngle,
      targetAngle,
      targetNodeIdx,
      state: idx % 2 === 0 ? 'inspecting' : 'walking',
      stateTimer: 3.5 + idx * 1.4,
      walkCycle: idx * 1.9,
      facingY: 0,
      speed: 0.17 + idx * 0.012,
    });
  });

  // Load /models/sloyd-human.ply once asynchronously & populate all 10 technician slots!
  let disposed = false;
  const plyLoader = new PLYLoader();
  plyLoader.load(
    '/models/sloyd-human.ply',
    (rawGeo) => {
      if (disposed) {
        rawGeo.dispose();
        return;
      }
      const skinnedBase = trackGeo(prepareSkinnedPlyBase(rawGeo));

      seatedOperators.forEach((op, idx) => {
        const anchor = seatAnchors[idx];
        attachPlyTechnicianToSlot(op.parts, skinnedBase, {
          gender: anchor.gender,
          variantIdx: idx,
          withHiVisVest: false,
          withTools: false,
          isSeated: true,
        });
      });

      roamingEngineers.forEach((eng, idx) => {
        attachPlyTechnicianToSlot(eng.parts, skinnedBase, {
          gender: eng.gender,
          variantIdx: idx + 6,
          withHiVisVest: true,
          withTools: true,
          isSeated: false,
        });
      });
    },
    undefined,
    (err) => {
      console.error('Failed to load sloyd-human.ply technician model:', err);
    }
  );

  // ============================================================================
  // 4. SPAWN 4 TOWER-SCALE PRECISION SCULPTED MAINTENANCE ROBOTS (~3.9–4.8 TALL!)
  // ============================================================================
  const botCeramicWhiteMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xe8eef6, roughness: 0.26, metalness: 0.24 })
  );
  const botCarbonDarkMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x19202c, roughness: 0.42, metalness: 0.72 })
  );
  const botTitaniumMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xadb7c5, roughness: 0.24, metalness: 0.88 })
  );
  const botSafetyAmberMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xe59f10, roughness: 0.44, metalness: 0.24 })
  );
  const botObsidianVisorMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x070b14, roughness: 0.08, metalness: 0.88 })
  );
  const botTireRubberMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x141820, roughness: 0.85, metalness: 0.06 })
  );
  const botCoreGlowMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x10b981,
      emissive: 0x10b981,
      emissiveIntensity: 1.7,
      roughness: 0.18,
    })
  );

  // ZERO BOXES! All chamfered octagons, sculpted LatheGeometry shells & TubeGeometry actuators!
  const botHullGeo = trackGeo(createChamferedOctagonGeometry(1.12, 0.38, 0.075));
  const botBumperRingGeo = trackGeo(new THREE.TorusGeometry(1.14, 0.072, 10, 24));
  const botUnderglowRingGeo = trackGeo(new THREE.TorusGeometry(1.06, 0.032, 8, 24));
  const botTurretCollarGeo = trackGeo(new THREE.CylinderGeometry(0.54, 0.72, 0.26, 18));

  // Sculpted LatheGeometry Heavy Omni-Wheel Tire + Machined Hub + Glow Rim
  const tirePts = [
    new THREE.Vector2(0.18, -0.14),
    new THREE.Vector2(0.32, -0.14),
    new THREE.Vector2(0.36, -0.09),
    new THREE.Vector2(0.36, 0.09),
    new THREE.Vector2(0.32, 0.14),
    new THREE.Vector2(0.18, 0.14),
  ];
  const botTireGeo = trackGeo(new THREE.LatheGeometry(tirePts, 20));
  botTireGeo.rotateZ(Math.PI / 2);
  const botWheelRimGeo = trackGeo(new THREE.CylinderGeometry(0.2, 0.2, 0.24, 14));
  botWheelRimGeo.rotateZ(Math.PI / 2);
  const botWheelGlowRingGeo = trackGeo(new THREE.TorusGeometry(0.21, 0.022, 8, 18));
  botWheelGlowRingGeo.rotateY(Math.PI / 2);
  const botSuspensionArmGeo = trackGeo(new THREE.CapsuleGeometry(0.068, 0.44, 5, 8));

  // Twin Chrome Telescoping Hydraulic Rams + Armored Umbilical Conduit
  const botCentralMastGeo = trackGeo(new THREE.CylinderGeometry(0.22, 0.27, 1.55, 16));
  const botHydraulicRamGeo = trackGeo(new THREE.CylinderGeometry(0.075, 0.085, 1.52, 12));
  const umbilicalCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.34, 0.1, -0.22),
    new THREE.Vector3(-0.46, 0.55, -0.34),
    new THREE.Vector3(-0.38, 1.05, -0.3),
    new THREE.Vector3(-0.26, 1.48, -0.18),
  ]);
  const botUmbilicalGeo = trackGeo(new THREE.TubeGeometry(umbilicalCurve, 16, 0.045, 8, false));

  // Sculpted Aerospace Rounded-Armor Torso Core (LatheGeometry!)
  const botTorsoPts = [
    new THREE.Vector2(0.001, 0.0),
    new THREE.Vector2(0.46, 0.06),
    new THREE.Vector2(0.64, 0.34),
    new THREE.Vector2(0.76, 0.72),
    new THREE.Vector2(0.74, 1.06),
    new THREE.Vector2(0.56, 1.24),
    new THREE.Vector2(0.3, 1.3),
    new THREE.Vector2(0.001, 1.32),
  ];
  const botTorsoShellGeo = trackGeo(new THREE.LatheGeometry(botTorsoPts, 20));
  botTorsoShellGeo.scale(1.06, 1.0, 0.78);

  const botChestCoreRingGeo = trackGeo(new THREE.TorusGeometry(0.22, 0.042, 10, 22));
  const botChestCoreDiscGeo = trackGeo(new THREE.CircleGeometry(0.18, 18));
  const botShoulderPauldronGeo = trackGeo(
    new THREE.SphereGeometry(0.32, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.56)
  );
  const botTurbineExhaustGeo = trackGeo(new THREE.CylinderGeometry(0.18, 0.22, 0.28, 14));

  // Curved Aerodynamic Sensor Head (LatheGeometry dome + curved wraparound obsidian visor!)
  const botHeadPts = [
    new THREE.Vector2(0.001, -0.24),
    new THREE.Vector2(0.26, -0.22),
    new THREE.Vector2(0.38, -0.06),
    new THREE.Vector2(0.4, 0.14),
    new THREE.Vector2(0.31, 0.3),
    new THREE.Vector2(0.14, 0.38),
    new THREE.Vector2(0.001, 0.4),
  ];
  const botHeadDomeGeo = trackGeo(new THREE.LatheGeometry(botHeadPts, 20));
  botHeadDomeGeo.scale(1.06, 1.0, 0.94);

  const botCurvedVisorGeo = trackGeo(
    new THREE.CylinderGeometry(0.415, 0.405, 0.23, 18, 1, true, -0.92, 1.84)
  );
  const botOpticLensGeo = trackGeo(new THREE.CylinderGeometry(0.068, 0.068, 0.05, 14));
  botOpticLensGeo.rotateX(Math.PI / 2);
  const botOpticRingGeo = trackGeo(new THREE.TorusGeometry(0.075, 0.015, 8, 16));
  const botAntennaGeo = trackGeo(new THREE.CylinderGeometry(0.014, 0.028, 0.42, 8));
  const botLidarDrumGeo = trackGeo(new THREE.CylinderGeometry(0.16, 0.18, 0.18, 16));
  const botLidarLensGeo = trackGeo(new THREE.CylinderGeometry(0.042, 0.042, 0.36, 10));
  botLidarLensGeo.rotateZ(Math.PI / 2);

  // Precision 4-Joint Industrial Servo Manipulator Arms
  const botJointSphereGeo = trackGeo(new THREE.SphereGeometry(0.175, 14, 12));
  const botServoRingGeo = trackGeo(new THREE.TorusGeometry(0.185, 0.025, 8, 18));
  const botUpperArmGeo = trackGeo(createSculptedLimbGeometry(0.14, 0.125, 0.105, 0.78, 0.45, 14));
  const botForearmGeo = trackGeo(createSculptedLimbGeometry(0.118, 0.11, 0.088, 0.74, 0.42, 14));
  const botPistonRodGeo = trackGeo(new THREE.CylinderGeometry(0.028, 0.028, 0.62, 8));
  const botWristRingGeo = trackGeo(new THREE.TorusGeometry(0.115, 0.026, 8, 16));

  // Curved 3-Finger Precision Mechanical Claw Finger (TubeGeometry!)
  const clawCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0.09, -0.14, 0),
    new THREE.Vector3(0.03, -0.32, 0),
  ]);
  const botClawFingerGeo = trackGeo(new THREE.TubeGeometry(clawCurve, 10, 0.026, 8, false));

  const botScanFanGeo = trackGeo(new THREE.ConeGeometry(1.15, 2.8, 18, 1, true));
  const botShadowGeo = trackGeo(new THREE.PlaneGeometry(3.2, 3.2));

  const buildMaintenanceRobot = (
    code: string,
    zone: 'outer' | 'inner',
    initAngle: number,
    phase: number
  ): MaintenanceRobotActor => {
    const root = new THREE.Group();
    root.name = `maintenance_robot_${code}`;

    // Contact Shadow Disc
    const shadow = new THREE.Mesh(botShadowGeo, shadowMat);
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.018;
    root.add(shadow);

    // Per-bot reactive eye/scanner material
    const eyeMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x38bdf8,
        emissiveIntensity: 2.2,
        roughness: 0.15,
      })
    );

    // 1. Chamfered Octagonal Omni-Drive Chassis + Suspension Pods + 4 Heavy Wheels
    const hull = new THREE.Mesh(botHullGeo, botCarbonDarkMat);
    hull.position.y = 0.48;
    hull.castShadow = !isSoftwareGl;
    hull.receiveShadow = true;
    root.add(hull);

    const bumper = new THREE.Mesh(botBumperRingGeo, botSafetyAmberMat);
    bumper.rotation.x = Math.PI / 2;
    bumper.position.y = 0.36;
    root.add(bumper);

    const underglow = new THREE.Mesh(botUnderglowRingGeo, eyeMat);
    underglow.rotation.x = Math.PI / 2;
    underglow.position.y = 0.28;
    root.add(underglow);

    const turretCollar = new THREE.Mesh(botTurretCollarGeo, botTitaniumMat);
    turretCollar.position.y = 0.74;
    root.add(turretCollar);

    const wheels: THREE.Object3D[] = [];
    const wheelOffsets: Array<[number, number]> = [
      [-0.92, 0.62],
      [0.92, 0.62],
      [-0.92, -0.62],
      [0.92, -0.62],
    ];
    wheelOffsets.forEach(([wx, wz]) => {
      // Angled suspension wishbone connecting chassis to wheel hub
      const susp = new THREE.Mesh(botSuspensionArmGeo, botTitaniumMat);
      susp.position.set(wx * 0.72, 0.42, wz * 0.85);
      susp.rotation.z = wx > 0 ? -0.7 : 0.7;
      root.add(susp);

      const wGroup = new THREE.Group();
      wGroup.position.set(wx, 0.36, wz);
      wGroup.add(new THREE.Mesh(botTireGeo, botTireRubberMat));
      wGroup.add(new THREE.Mesh(botWheelRimGeo, botTitaniumMat));
      const glowRing = new THREE.Mesh(botWheelGlowRingGeo, eyeMat);
      glowRing.position.x = wx > 0 ? 0.13 : -0.13;
      wGroup.add(glowRing);
      root.add(wGroup);
      wheels.push(wGroup);
    });

    // 2. Twin-Ram Telescoping Hydraulic Spine + Armored Umbilical Hose
    const mast = new THREE.Group();
    mast.position.set(0, 0.76, 0);
    const centralMast = new THREE.Mesh(botCentralMastGeo, botCarbonDarkMat);
    centralMast.position.y = 0.72;
    mast.add(centralMast);

    for (const rx of [-0.28, 0.28]) {
      const ram = new THREE.Mesh(botHydraulicRamGeo, botTitaniumMat);
      ram.position.set(rx, 0.72, -0.06);
      mast.add(ram);
    }
    mast.add(new THREE.Mesh(botUmbilicalGeo, botSafetyAmberMat));
    root.add(mast);

    // 3. Sculpted Aerospace Torso Core (elevates from y ≈ 2.1 up to y ≈ 3.1 + head up to 4.7!)
    const upperBody = new THREE.Group();
    upperBody.position.set(0, 1.38, 0);
    mast.add(upperBody);

    const torsoShell = new THREE.Mesh(botTorsoShellGeo, botCeramicWhiteMat);
    torsoShell.castShadow = !isSoftwareGl;
    upperBody.add(torsoShell);

    // Glowing Circular Chest Telemetry Reactor Core
    const coreRing = new THREE.Mesh(botChestCoreRingGeo, botTitaniumMat);
    coreRing.position.set(0, 0.76, 0.56);
    upperBody.add(coreRing);

    const coreDisc = new THREE.Mesh(botChestCoreDiscGeo, botCoreGlowMat);
    coreDisc.position.set(0, 0.76, 0.57);
    upperBody.add(coreDisc);

    // Rear Dual Turbine Exhaust Cooling Shrouds
    for (const ex of [-0.32, 0.32]) {
      const exh = new THREE.Mesh(botTurbineExhaustGeo, botCarbonDarkMat);
      exh.rotation.x = Math.PI / 2;
      exh.position.set(ex, 0.78, -0.58);
      upperBody.add(exh);
    }

    // 4. Aerodynamic Sensor Head + Wraparound Obsidian Visor + Spinning Dual-Lens LiDAR
    const head = new THREE.Group();
    head.position.set(0, 1.58, 0.04);
    upperBody.add(head);

    const headDome = new THREE.Mesh(botHeadDomeGeo, botCeramicWhiteMat);
    headDome.castShadow = !isSoftwareGl;
    head.add(headDome);

    const visor = new THREE.Mesh(botCurvedVisorGeo, botObsidianVisorMat);
    visor.position.set(0, 0.02, 0.01);
    head.add(visor);

    for (const ex of [-0.15, 0.15]) {
      const lens = new THREE.Mesh(botOpticLensGeo, eyeMat);
      lens.position.set(ex, 0.02, 0.37);
      head.add(lens);
      const ring = new THREE.Mesh(botOpticRingGeo, botTitaniumMat);
      ring.position.set(ex, 0.02, 0.39);
      head.add(ring);
    }

    // Dual Telemetry Comms Antennas
    for (const ax of [-0.32, 0.32]) {
      const ant = new THREE.Mesh(botAntennaGeo, botTitaniumMat);
      ant.position.set(ax, 0.42, -0.12);
      ant.rotation.z = ax > 0 ? -0.18 : 0.18;
      head.add(ant);
    }

    // Spinning Top Precision LiDAR Dome
    const lidar = new THREE.Group();
    lidar.position.set(0, 0.46, 0);
    lidar.add(new THREE.Mesh(botLidarDrumGeo, botCarbonDarkMat));
    lidar.add(new THREE.Mesh(botLidarLensGeo, eyeMat));
    head.add(lidar);

    // 5. Dual Precision 4-Joint Industrial Servo Manipulator Arms
    const buildRobotArm = (side: -1 | 1) => {
      const arm = new THREE.Group();
      arm.position.set(side * 0.88, 0.96, 0.04);
      upperBody.add(arm);

      // Sculpted armored shoulder pauldron + rotary servo actuator
      const pauldron = new THREE.Mesh(botShoulderPauldronGeo, botSafetyAmberMat);
      pauldron.position.set(side * 0.06, 0.08, 0);
      pauldron.rotation.z = -side * 0.42;
      arm.add(pauldron);

      arm.add(new THREE.Mesh(botJointSphereGeo, botCarbonDarkMat));
      const sRing = new THREE.Mesh(botServoRingGeo, eyeMat);
      sRing.rotation.y = Math.PI / 2;
      arm.add(sRing);

      const uLimb = new THREE.Mesh(botUpperArmGeo, botCarbonDarkMat);
      uLimb.castShadow = !isSoftwareGl;
      arm.add(uLimb);

      const uPiston = new THREE.Mesh(botPistonRodGeo, botTitaniumMat);
      uPiston.position.set(side * 0.11, -0.38, -0.06);
      arm.add(uPiston);

      const forearm = new THREE.Group();
      forearm.position.set(0, -0.78, 0);
      arm.add(forearm);

      forearm.add(new THREE.Mesh(botJointSphereGeo, botTitaniumMat));
      const fLimb = new THREE.Mesh(botForearmGeo, botCeramicWhiteMat);
      forearm.add(fLimb);

      // Articulated Glowing Maintenance Wrist Gimbal + 3 Curved Servo Fingers!
      const wrist = new THREE.Group();
      wrist.position.set(0, -0.76, 0);
      const wRing = new THREE.Mesh(botWristRingGeo, eyeMat);
      wRing.rotation.x = Math.PI / 2;
      wrist.add(wRing);

      for (let f = 0; f < 3; f++) {
        const fingerHolder = new THREE.Group();
        fingerHolder.rotation.y = (f / 3) * Math.PI * 2;
        const finger = new THREE.Mesh(botClawFingerGeo, botTitaniumMat);
        finger.position.set(0.05, 0, 0);
        fingerHolder.add(finger);
        wrist.add(fingerHolder);
      }
      forearm.add(wrist);

      return { arm, forearm };
    };

    const leftBotArm = buildRobotArm(-1);
    const rightBotArm = buildRobotArm(1);

    // 6. Volumetric Holographic Diagnostic Laser Scan Fan
    const scanFanMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );
    const scanFan = new THREE.Mesh(botScanFanGeo, scanFanMat);
    scanFan.rotation.x = -Math.PI / 2;
    scanFan.scale.set(1.45, 1.0, 0.14);
    scanFan.position.set(0, 0.78, 1.95);
    upperBody.add(scanFan);

    const startR = zone === 'inner' ? 5.75 : ringRadius + 3.65;
    root.position.set(Math.cos(initAngle) * startR, 0, Math.sin(initAngle) * startR);
    group.add(root);

    return {
      code,
      root,
      wheels,
      mast,
      upperBody,
      head,
      lidar,
      armL: leftBotArm.arm,
      forearmL: leftBotArm.forearm,
      armR: rightBotArm.arm,
      forearmR: rightBotArm.forearm,
      eyeMat,
      scanFan,
      scanFanMat,
      zone,
      angle: initAngle,
      radius: startR,
      targetAngle: initAngle,
      targetNodeIdx: 0,
      targetLabel: zone === 'inner' ? 'CORE ROUTER' : 'ND-00',
      state: 'patrol',
      stateTimer: 1.5 + phase,
      facingY: 0,
      battery: 84 + ((phase * 7) % 14),
      phase,
    };
  };

  const robots: MaintenanceRobotActor[] = [
    buildMaintenanceRobot('BOT-01', 'outer', 0.45, 0.5),
    buildMaintenanceRobot('BOT-02', 'outer', Math.PI + 0.45, 2.4),
    buildMaintenanceRobot('BOT-03', 'inner', 1.15, 1.2),
    buildMaintenanceRobot('BOT-04', 'inner', Math.PI + 1.15, 3.1),
  ];

  const syncRingTopology = (nextAngles: number[], nextRadius: number) => {
    nodeAngles = [...nextAngles];
    ringRadius = nextRadius;
    roamingEngineers.forEach((eng, idx) => {
      if (nodeAngles.length > 0) {
        eng.targetNodeIdx = idx % nodeAngles.length;
        eng.targetAngle = nodeAngles[eng.targetNodeIdx];
      }
    });
  };

  const chooseNextNodeIndex = (
    currentIdx: number,
    occupiedIndices: Set<number>,
    nodes: ServerNodeState[]
  ): number => {
    const count = Math.max(1, nodeAngles.length);
    let bestIdx = (currentIdx + 1) % count;
    let bestScore = -1;
    for (let i = 0; i < count; i++) {
      if (i === currentIdx || occupiedIndices.has(i)) continue;
      const n = nodes[i];
      let score = Math.random() * 22;
      if (n) {
        if (!n.online) score += 90;
        else if (n.status === 'overloaded') score += 75;
        else score += n.load * 0.65;
      }
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    return bestIdx;
  };

  // ============================================================================
  // PER-FRAME ZERO-GC KINEMATIC ANIMATION LOOP
  // ============================================================================
  const update = (
    dt: number,
    elapsed: number,
    nodes: ServerNodeState[],
    coreLoad: number,
    spikeActive: boolean
  ) => {
    // 1. Animate 6 Seated NOC Technicians (sloyd-human.ply skinned skeletons!)
    for (let i = 0; i < seatedOperators.length; i++) {
      const op = seatedOperators[i];
      const p = op.parts;
      if (!p.ready) continue;
      const t = elapsed + op.phase;
      const urgency = spikeActive ? 1.55 : 1.0;

      p.torso.rotation.x = 0.08 + Math.sin(t * 1.4) * 0.025 + (spikeActive ? 0.05 : 0);
      p.torso.rotation.y = Math.sin(t * 0.42) * 0.065;

      const glanceYaw = Math.sin(t * 0.68) * 0.28 + Math.sin(t * 0.23) * 0.12;
      const glancePitch = -0.05 + Math.max(0, Math.sin(t * 0.35 - 0.8)) * -0.22;
      p.head.rotation.y = glanceYaw;
      p.head.rotation.x = glancePitch;

      const typingBurst = Math.sin(t * 0.8) > -0.35 ? 1 : 0.25;
      p.shoulderL.rotation.set(
        -0.56 + Math.cos(t * 4.7 * urgency) * 0.026 * typingBurst,
        0.08,
        0.72
      );
      p.elbowL.rotation.set(
        -0.56 + Math.sin(t * 9.5 * urgency) * 0.065 * typingBurst,
        0.16,
        0.12
      );

      const usingMouse = Math.sin(t * 0.55) > 0.3;
      if (usingMouse) {
        p.shoulderR.rotation.set(-0.54, -0.18 + Math.sin(t * 2.6) * 0.06, -0.7);
        p.elbowR.rotation.set(-0.48 + Math.cos(t * 2.1) * 0.035, -0.16, -0.12);
      } else {
        p.shoulderR.rotation.set(
          -0.56 + Math.sin(t * 4.9 * urgency) * 0.026 * typingBurst,
          -0.08,
          -0.72
        );
        p.elbowR.rotation.set(
          -0.56 + Math.cos(t * 10.2 * urgency) * 0.065 * typingBurst,
          -0.16,
          -0.12
        );
      }
    }

    // 2. Animate 4 Roaming Maintenance Technicians (sloyd-human.ply skinned skeletons!)
    const techOccupied = new Set<number>();
    for (let i = 0; i < roamingEngineers.length; i++) {
      techOccupied.add(roamingEngineers[i].targetNodeIdx);
    }

    for (let i = 0; i < roamingEngineers.length; i++) {
      const eng = roamingEngineers[i];
      const p = eng.parts;
      if (!p.ready) continue;
      const walkR = ringRadius + eng.laneOffset;

      if (eng.state === 'walking') {
        const diff = normalizeAngleDelta(eng.angle, eng.targetAngle);
        const dir = diff >= 0 ? 1 : -1;
        const step = Math.min(Math.abs(diff), eng.speed * dt);
        eng.angle += dir * step;

        const px = Math.cos(eng.angle) * walkR;
        const pz = Math.sin(eng.angle) * walkR;
        p.root.position.set(px, 0, pz);

        const tangentX = -Math.sin(eng.angle) * dir;
        const tangentZ = Math.cos(eng.angle) * dir;
        eng.facingY = dampAngle(eng.facingY, Math.atan2(tangentX, tangentZ), 9, dt);
        p.root.rotation.y = eng.facingY;

        eng.walkCycle += dt * 6.4;
        const stride = Math.sin(eng.walkCycle);
        const liftL = Math.max(0, -Math.cos(eng.walkCycle));
        const liftR = Math.max(0, Math.cos(eng.walkCycle));

        p.pelvis.position.y = p.pelvisBaseY + Math.abs(Math.cos(eng.walkCycle)) * 0.055;
        p.torso.rotation.x = 0.05;
        p.torso.rotation.y = -stride * 0.085;
        p.head.rotation.set(0, stride * 0.06, 0);

        p.hipL.rotation.x = stride * 0.44;
        p.kneeL.rotation.x = liftL * 0.58;
        p.hipR.rotation.x = -stride * 0.44;
        p.kneeR.rotation.x = liftR * 0.58;

        // Left arm holds tablet steadily; right arm swings naturally at side (z = ±0.74 brings A-pose arms down!)
        p.shoulderL.rotation.set(-0.46, 0.14, 0.66);
        p.elbowL.rotation.set(-0.44, 0.22, 0.1);
        p.shoulderR.rotation.set(stride * 0.34, -0.04, -0.74);
        p.elbowR.rotation.set(-0.18 - Math.max(0, -stride) * 0.18, 0, -0.05);

        if (p.scanBeamMat) {
          p.scanBeamMat.opacity = THREE.MathUtils.damp(p.scanBeamMat.opacity, 0, 10, dt);
        }

        if (Math.abs(diff) < 0.03) {
          eng.state = 'inspecting';
          eng.stateTimer = 5.5 + (i % 3) * 1.8;
        }
      } else {
        const px = Math.cos(eng.angle) * walkR;
        const pz = Math.sin(eng.angle) * walkR;
        p.root.position.set(px, 0, pz);

        const inwardFacing = Math.atan2(-Math.cos(eng.angle), -Math.sin(eng.angle));
        eng.facingY = dampAngle(eng.facingY, inwardFacing, 7, dt);
        p.root.rotation.y = eng.facingY;

        const t = elapsed + i * 2.1;
        const crouchAmt = Math.max(0, Math.sin(t * 0.55)) * 0.14;
        p.pelvis.position.y = THREE.MathUtils.damp(
          p.pelvis.position.y,
          p.pelvisBaseY - crouchAmt * 0.85,
          8,
          dt
        );
        p.hipL.rotation.x = THREE.MathUtils.damp(p.hipL.rotation.x, -crouchAmt, 8, dt);
        p.kneeL.rotation.x = THREE.MathUtils.damp(p.kneeL.rotation.x, crouchAmt * 1.9, 8, dt);
        p.hipR.rotation.x = THREE.MathUtils.damp(p.hipR.rotation.x, -crouchAmt * 0.85, 8, dt);
        p.kneeR.rotation.x = THREE.MathUtils.damp(p.kneeR.rotation.x, crouchAmt * 1.6, 8, dt);

        p.torso.rotation.x = 0.08 + crouchAmt * 0.34;
        p.torso.rotation.y = Math.sin(t * 0.8) * 0.07;

        p.head.rotation.y = Math.sin(t * 1.15) * 0.22;
        p.head.rotation.x = -0.08 + Math.sin(t * 0.85) * 0.14;

        p.shoulderL.rotation.set(-0.58, 0.18, 0.64);
        p.elbowL.rotation.set(-0.56, 0.24, 0.12);

        p.shoulderR.rotation.set(
          -0.88 + Math.sin(t * 1.9) * 0.2,
          -0.1 + Math.cos(t * 1.3) * 0.12,
          -0.68
        );
        p.elbowR.rotation.set(-0.26 + Math.sin(t * 2.8) * 0.12, -0.1, -0.06);

        if (p.scanBeamMat) {
          const targetNode = nodes[eng.targetNodeIdx];
          const isWarn = targetNode && (!targetNode.online || targetNode.load > 75);
          p.scanBeamMat.color.setHex(isWarn ? 0xf59e0b : 0x38bdf8);
          p.scanBeamMat.opacity = THREE.MathUtils.damp(
            p.scanBeamMat.opacity,
            0.16 + Math.sin(t * 8) * 0.04,
            8,
            dt
          );
        }

        eng.stateTimer -= dt;
        if (eng.stateTimer <= 0 && nodeAngles.length > 0) {
          techOccupied.delete(eng.targetNodeIdx);
          eng.targetNodeIdx = chooseNextNodeIndex(eng.targetNodeIdx, techOccupied, nodes);
          techOccupied.add(eng.targetNodeIdx);
          eng.targetAngle = nodeAngles[eng.targetNodeIdx] ?? eng.angle + 1.2;
          eng.state = 'walking';
        }
      }
    }

    // 3. Animate 4 Tower-Scale Sculpted Maintenance Robots
    const botOccupied = new Set<number>();
    for (let i = 0; i < robots.length; i++) {
      if (robots[i].zone === 'outer') botOccupied.add(robots[i].targetNodeIdx);
    }

    for (let i = 0; i < robots.length; i++) {
      const bot = robots[i];
      const t = elapsed + bot.phase;

      bot.lidar.rotation.y += dt * 3.4;
      bot.battery = 82 + Math.sin(elapsed * 0.04 + bot.phase) * 14;

      const desiredBaseR =
        bot.zone === 'inner'
          ? 5.75
          : bot.state === 'service'
            ? ringRadius + 3.25
            : ringRadius + 4.05;
      bot.radius = THREE.MathUtils.damp(bot.radius, desiredBaseR, 3.2, dt);

      if (bot.state === 'patrol') {
        const diff = normalizeAngleDelta(bot.angle, bot.targetAngle);
        const dir = diff >= 0 ? 1 : -1;
        const angSpeed = bot.zone === 'inner' ? 0.3 : 0.2;
        const step = Math.min(Math.abs(diff), angSpeed * dt);
        bot.angle += dir * step;

        const linearSpeed = step * bot.radius;
        for (let w = 0; w < bot.wheels.length; w++) {
          bot.wheels[w].rotation.x += linearSpeed / 0.36;
        }

        bot.root.position.set(
          Math.cos(bot.angle) * bot.radius,
          0,
          Math.sin(bot.angle) * bot.radius
        );

        const tx = -Math.sin(bot.angle) * dir;
        const tz = Math.cos(bot.angle) * dir;
        bot.facingY = dampAngle(bot.facingY, Math.atan2(tx, tz), 7.0, dt);
        bot.root.rotation.y = bot.facingY;

        bot.mast.position.y = THREE.MathUtils.damp(bot.mast.position.y, 0.76, 4.5, dt);
        bot.upperBody.rotation.y = dampAngle(bot.upperBody.rotation.y, 0, 6, dt);
        bot.head.rotation.y = Math.sin(t * 1.4) * 0.26;
        bot.head.rotation.x = 0;

        bot.armL.rotation.set(-0.22, 0, 0.08);
        bot.forearmL.rotation.set(-0.55, 0, 0);
        bot.armR.rotation.set(-0.22, 0, -0.08);
        bot.forearmR.rotation.set(-0.55, 0, 0);

        bot.eyeMat.color.setHex(0x38bdf8);
        bot.eyeMat.emissive.setHex(0x38bdf8);
        bot.scanFanMat.opacity = THREE.MathUtils.damp(bot.scanFanMat.opacity, 0, 8, dt);

        if (Math.abs(diff) < 0.03) {
          bot.state = 'service';
          bot.stateTimer = 5.0 + (i % 2) * 2.2;
        }
      } else {
        bot.root.position.set(
          Math.cos(bot.angle) * bot.radius,
          0,
          Math.sin(bot.angle) * bot.radius
        );

        const inwardFacing = Math.atan2(-Math.cos(bot.angle), -Math.sin(bot.angle));
        bot.facingY = dampAngle(bot.facingY, inwardFacing, 6.2, dt);
        bot.root.rotation.y = bot.facingY;

        // Hydraulic spine rises smoothly from 4.0 to 4.9 units tall to scan full 5.6-unit server towers!
        const targetMastY = 0.96 + (Math.sin(t * 0.95) * 0.5 + 0.5) * 0.78;
        bot.mast.position.y = THREE.MathUtils.damp(bot.mast.position.y, targetMastY, 4.2, dt);

        bot.upperBody.rotation.y = Math.sin(t * 1.1) * 0.16;
        bot.head.rotation.y = Math.sin(t * 2.1) * 0.2;
        bot.head.rotation.x = -0.14 + Math.sin(t * 1.2) * 0.15;

        bot.armL.rotation.set(-1.18 + Math.sin(t * 2.6) * 0.18, 0.15, 0.12);
        bot.forearmL.rotation.set(-0.44 + Math.cos(t * 3.8) * 0.2, 0, 0);
        bot.armR.rotation.set(-1.18 + Math.cos(t * 2.4) * 0.18, -0.15, -0.12);
        bot.forearmR.rotation.set(-0.44 + Math.sin(t * 4.1) * 0.2, 0, 0);

        const targetNode = bot.zone === 'outer' ? nodes[bot.targetNodeIdx] : null;
        const alertColor =
          bot.zone === 'inner'
            ? spikeActive || coreLoad > 78
              ? 0xf59e0b
              : 0x10b981
            : targetNode && (!targetNode.online || targetNode.load > 78)
              ? 0xf59e0b
              : 0x10b981;

        bot.eyeMat.color.setHex(alertColor);
        bot.eyeMat.emissive.setHex(alertColor);
        bot.scanFanMat.color.setHex(alertColor);
        bot.scanFanMat.opacity = THREE.MathUtils.damp(
          bot.scanFanMat.opacity,
          0.18 + Math.sin(t * 7.5) * 0.04,
          7,
          dt
        );
        bot.scanFan.rotation.x = -Math.PI / 2 + Math.sin(t * 2.4) * 0.28;

        bot.stateTimer -= dt;
        if (bot.stateTimer <= 0) {
          if (bot.zone === 'inner') {
            bot.targetAngle = bot.angle + Math.PI * (0.45 + Math.random() * 0.35);
            bot.targetLabel = 'CORE ROUTER';
          } else if (nodeAngles.length > 0) {
            botOccupied.delete(bot.targetNodeIdx);
            bot.targetNodeIdx = chooseNextNodeIndex(bot.targetNodeIdx, botOccupied, nodes);
            botOccupied.add(bot.targetNodeIdx);
            bot.targetAngle = nodeAngles[bot.targetNodeIdx] ?? bot.angle + 1.0;
            bot.targetLabel = nodes[bot.targetNodeIdx]?.code ?? `ND-0${bot.targetNodeIdx}`;
          }
          bot.state = 'patrol';
        }
      }
    }
  };

  const getRobotStatuses = (): RobotStatusSnapshot[] =>
    robots.map((b) => ({
      code: b.code,
      task: b.state === 'service' ? 'SERVICING' : 'PATROLLING',
      target: b.targetLabel,
      battery: b.battery,
    }));

  const dispose = () => {
    disposed = true;
    geos.forEach((g) => g.dispose());
    mats.forEach((m) => m.dispose());
  };

  return {
    group,
    syncRingTopology,
    update,
    getRobotStatuses,
    dispose,
  };
}
