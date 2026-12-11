import * as THREE from 'three';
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
  pelvis: THREE.Group;
  torso: THREE.Group;
  head: THREE.Group;
  shoulderL: THREE.Group;
  elbowL: THREE.Group;
  shoulderR: THREE.Group;
  elbowR: THREE.Group;
  hipL: THREE.Group;
  kneeL: THREE.Group;
  hipR: THREE.Group;
  kneeR: THREE.Group;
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
  // 1. SHARED SCULPTED ANATOMICAL GEOMETRIES FOR MEN & WOMEN (~3.75 / ~3.52 TALL)
  // ============================================================================
  const humanShadowGeo = trackGeo(new THREE.PlaneGeometry(2.2, 2.2));
  const shadowMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: contactShadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.5,
    })
  );

  // Smooth sculpted cranium-to-chin head profile (origin at head center)
  const headLathePts = [
    new THREE.Vector2(0.001, -0.24), // chin tip
    new THREE.Vector2(0.11, -0.21),  // jaw curve
    new THREE.Vector2(0.175, -0.11), // cheeks
    new THREE.Vector2(0.205, 0.02),  // temples
    new THREE.Vector2(0.21, 0.13),   // upper cranium
    new THREE.Vector2(0.15, 0.23),   // crown
    new THREE.Vector2(0.001, 0.265), // top of head
  ];
  const sculptedHeadGeo = trackGeo(new THREE.LatheGeometry(headLathePts, 18));
  sculptedHeadGeo.scale(0.95, 1.0, 1.04);

  const neckGeo = trackGeo(new THREE.CylinderGeometry(0.088, 0.108, 0.2, 12));
  const earGeo = trackGeo(new THREE.SphereGeometry(0.044, 8, 8));
  earGeo.scale(0.45, 1.1, 0.72);
  const eyeScleraGeo = trackGeo(new THREE.SphereGeometry(0.026, 8, 8));
  const eyePupilGeo = trackGeo(new THREE.SphereGeometry(0.015, 8, 8));
  const noseGeo = trackGeo(new THREE.CapsuleGeometry(0.02, 0.048, 4, 8));

  // Sculpted Male Torso (athletic broad shoulders tapering cleanly to waist & hips)
  const maleTorsoPts = [
    new THREE.Vector2(0.001, 0.0),
    new THREE.Vector2(0.32, 0.04),  // pelvis join
    new THREE.Vector2(0.33, 0.22),  // waist
    new THREE.Vector2(0.37, 0.48),  // ribcage
    new THREE.Vector2(0.44, 0.76),  // broad chest / lats
    new THREE.Vector2(0.43, 0.92),  // shoulder yoke
    new THREE.Vector2(0.26, 1.02),  // trapezius slope
    new THREE.Vector2(0.12, 1.06),  // collar base
    new THREE.Vector2(0.001, 1.07),
  ];
  const maleTorsoGeo = trackGeo(new THREE.LatheGeometry(maleTorsoPts, 18));
  maleTorsoGeo.scale(1.04, 1.0, 0.64);

  // Sculpted Female Torso (natural hourglass waist, contoured ribcage, graceful shoulders)
  const femaleTorsoPts = [
    new THREE.Vector2(0.001, 0.0),
    new THREE.Vector2(0.34, 0.04),  // hip curve
    new THREE.Vector2(0.26, 0.26),  // slender waist
    new THREE.Vector2(0.33, 0.54),  // contoured ribcage / bust
    new THREE.Vector2(0.37, 0.78),  // shoulders
    new THREE.Vector2(0.35, 0.91),
    new THREE.Vector2(0.21, 1.0),   // trapezius slope
    new THREE.Vector2(0.1, 1.04),
    new THREE.Vector2(0.001, 1.05),
  ];
  const femaleTorsoGeo = trackGeo(new THREE.LatheGeometry(femaleTorsoPts, 18));
  femaleTorsoGeo.scale(1.02, 1.0, 0.68);

  // Contoured Hi-Vis Safety Vest Shell (hugs torso organically instead of a box!)
  const maleVestGeo = trackGeo(maleTorsoGeo.clone());
  maleVestGeo.scale(1.045, 0.88, 1.06);
  const femaleVestGeo = trackGeo(femaleTorsoGeo.clone());
  femaleVestGeo.scale(1.045, 0.88, 1.06);

  const collarRingGeo = trackGeo(new THREE.TorusGeometry(0.155, 0.036, 8, 16));
  const waistBeltGeo = trackGeo(new THREE.TorusGeometry(0.33, 0.042, 8, 18));
  waistBeltGeo.scale(1.02, 0.68, 1.0);
  const reflectiveBandGeo = trackGeo(new THREE.TorusGeometry(0.36, 0.024, 6, 18));
  reflectiveBandGeo.scale(1.04, 0.68, 1.0);

  // Sculpted Rounded Pelvis / Hips
  const pelvisSculptGeo = trackGeo(new THREE.SphereGeometry(0.33, 14, 10));
  pelvisSculptGeo.scale(1.06, 0.62, 0.72);

  // Sculpted Deltoid Shoulder Caps + Tapered Limbs (zero blocky sticks!)
  const shoulderCapGeo = trackGeo(new THREE.SphereGeometry(0.125, 12, 10));
  const elbowJointGeo = trackGeo(new THREE.SphereGeometry(0.088, 10, 8));
  const kneeJointGeo = trackGeo(new THREE.SphereGeometry(0.118, 10, 8));
  const upperArmGeo = trackGeo(createSculptedLimbGeometry(0.115, 0.102, 0.086, 0.58, 0.42, 12));
  const forearmGeo = trackGeo(createSculptedLimbGeometry(0.088, 0.082, 0.064, 0.54, 0.36, 12));
  const handSculptGeo = trackGeo(new THREE.SphereGeometry(0.075, 10, 8));
  handSculptGeo.scale(0.85, 1.15, 0.55);

  const thighGeo = trackGeo(createSculptedLimbGeometry(0.165, 0.145, 0.118, 0.88, 0.4, 14));
  const shinGeo = trackGeo(createSculptedLimbGeometry(0.12, 0.116, 0.082, 0.86, 0.34, 14));

  // Sculpted Ergonomic Work Sneaker / Boot (beveled sole + curved toe dome + ankle collar)
  const shoeSoleGeo = trackGeo(createBeveledPillGeometry(0.21, 0.46, 0.075, 0.095, 0.02));
  shoeSoleGeo.rotateX(Math.PI / 2);
  const shoeUpperGeo = trackGeo(new THREE.SphereGeometry(0.135, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.58));
  shoeUpperGeo.scale(0.82, 0.88, 1.55);

  // Sculpted Flowing Hairstyles (Organic curved geometry — zero boxes!)
  const hairCrownGeo = trackGeo(
    new THREE.SphereGeometry(0.224, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.62)
  );
  hairCrownGeo.scale(0.96, 1.04, 1.05);

  // Flowing curved female ponytail using TubeGeometry along a sweeping S-curve!
  const ponyCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.08, -0.2),
    new THREE.Vector3(0, 0.02, -0.34),
    new THREE.Vector3(0, -0.18, -0.39),
    new THREE.Vector3(0, -0.44, -0.35),
  ]);
  const femalePonytailGeo = trackGeo(new THREE.TubeGeometry(ponyCurve, 14, 0.078, 10, false));
  const hairCuffGeo = trackGeo(new THREE.TorusGeometry(0.082, 0.018, 8, 14));
  const femaleBunGeo = trackGeo(new THREE.SphereGeometry(0.12, 12, 10));
  const bobSweepCurveL = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.18, 0.14, 0.02),
    new THREE.Vector3(-0.22, -0.04, -0.02),
    new THREE.Vector3(-0.16, -0.24, 0.04),
  ]);
  const femaleBobSideLGeo = trackGeo(new THREE.TubeGeometry(bobSweepCurveL, 12, 0.068, 8, false));
  const bobSweepCurveR = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.18, 0.14, 0.02),
    new THREE.Vector3(0.22, -0.04, -0.02),
    new THREE.Vector3(0.16, -0.24, 0.04),
  ]);
  const femaleBobSideRGeo = trackGeo(new THREE.TubeGeometry(bobSweepCurveR, 12, 0.068, 8, false));

  // Men's sculpted swept hair crest (curved organic contour)
  const maleSweptCrestGeo = trackGeo(new THREE.SphereGeometry(0.175, 14, 10));
  maleSweptCrestGeo.scale(1.05, 0.56, 1.28);

  // Curved Comms Headset & Sleek Tech Eyewear
  const headsetBandGeo = trackGeo(new THREE.TorusGeometry(0.235, 0.018, 8, 18, Math.PI));
  const headsetCupGeo = trackGeo(new THREE.CylinderGeometry(0.056, 0.056, 0.036, 12));
  const micBoomCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.22, -0.01, 0),
    new THREE.Vector3(-0.2, -0.09, 0.14),
    new THREE.Vector3(-0.08, -0.11, 0.24),
  ]);
  const micBoomGeo = trackGeo(new THREE.TubeGeometry(micBoomCurve, 10, 0.008, 6, false));
  const techVisorGlassGeo = trackGeo(
    new THREE.CylinderGeometry(0.22, 0.22, 0.075, 14, 1, true, -0.68, 1.36)
  );
  const lanyardBadgeGeo = trackGeo(createBeveledPillGeometry(0.11, 0.15, 0.02, 0.02, 0.005));

  // Rugged Curved Handheld Diagnostic Tablet + Ergonomic Thermal Scanner
  const tabletHullGeo = trackGeo(createBeveledPillGeometry(0.52, 0.36, 0.04, 0.05, 0.012));
  const tabletScreenGeo = trackGeo(new THREE.PlaneGeometry(0.44, 0.28));
  const scannerBarrelGeo = trackGeo(new THREE.CylinderGeometry(0.036, 0.046, 0.34, 12));
  const scannerGripGeo = trackGeo(new THREE.CapsuleGeometry(0.034, 0.14, 5, 8));
  const techBeamGeo = trackGeo(new THREE.ConeGeometry(0.62, 2.25, 18, 1, true));

  // Realistic Studio PBR Material Palette for Crew
  const skinMats = [0xf2c8a4, 0xd9a17a, 0x9b6442, 0xe8ba95, 0xc48a62].map((hex) =>
    trackMat(new THREE.MeshStandardMaterial({ color: hex, roughness: 0.58, metalness: 0.02 }))
  );
  const hairMats = [0x1a1615, 0x3b2618, 0x623d23, 0x241f1e, 0x865934].map((hex) =>
    trackMat(new THREE.MeshStandardMaterial({ color: hex, roughness: 0.42, metalness: 0.08 }))
  );
  const outfitTopMats = [
    0x1d3b61, // Deep Ops Navy
    0x234c5c, // Slate Teal
    0x2f3c4e, // Tactical Charcoal
    0x1d4d42, // Data-Center Forest
    0x393456, // Deep Indigo
    0x445266, // Steel Slate
  ].map((hex) =>
    trackMat(new THREE.MeshStandardMaterial({ color: hex, roughness: 0.82, metalness: 0.05 }))
  );
  const hiVisVestMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xe07a08, roughness: 0.68, metalness: 0.06 })
  );
  const hiVisReflectMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      emissive: 0x38bdf8,
      emissiveIntensity: 0.55,
      roughness: 0.28,
      metalness: 0.4,
    })
  );
  const pantsDarkMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x1a212d, roughness: 0.86, metalness: 0.03 })
  );
  const pantsSlateMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x283242, roughness: 0.84, metalness: 0.04 })
  );
  const shoeMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x12161e, roughness: 0.52, metalness: 0.16 })
  );
  const shoeSoleMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xdbe3ec, roughness: 0.68, metalness: 0.04 })
  );
  const darkMetalMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x141923, roughness: 0.38, metalness: 0.65 })
  );
  const chromeTrimMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xb2bcc9, roughness: 0.24, metalness: 0.9 })
  );
  const whiteScleraMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.35 })
  );
  const visorTintMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x0ea5e9,
      roughness: 0.12,
      metalness: 0.4,
      transparent: true,
      opacity: 0.42,
    })
  );
  const badgeCyanMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xe0f2fe,
      emissive: 0x38bdf8,
      emissiveIntensity: 0.6,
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

  // ============================================================================
  // BUILD TOWER-SCALE SCULPTED ARTICULATED HUMAN ACTOR (~3.75m Male / ~3.52m Female)
  // ============================================================================
  const buildHumanActor = (opts: {
    gender: 'male' | 'female';
    variantIdx: number;
    withHiVisVest: boolean;
    withTools: boolean;
  }): ArticulatedHumanParts => {
    const { gender, variantIdx, withHiVisVest, withTools } = opts;
    const isFemale = gender === 'female';
    const skinMat = skinMats[variantIdx % skinMats.length];
    const hairMat = hairMats[(variantIdx * 2 + (isFemale ? 1 : 0)) % hairMats.length];
    const topMat = outfitTopMats[variantIdx % outfitTopMats.length];
    const pantsMat = variantIdx % 2 === 0 ? pantsDarkMat : pantsSlateMat;

    const root = new THREE.Group();
    const scaleH = isFemale ? 0.94 : 1.01;
    root.scale.setScalar(scaleH);

    // Contact shadow disc
    const shadow = new THREE.Mesh(humanShadowGeo, shadowMat);
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.018;
    root.add(shadow);

    // Sculpted Pelvis (standing hip height y = 1.92 -> total standing height ~3.76!)
    const pelvis = new THREE.Group();
    pelvis.position.set(0, 1.92, 0);
    const pelvisMesh = new THREE.Mesh(pelvisSculptGeo, pantsMat);
    pelvisMesh.scale.set(isFemale ? 1.02 : 1.04, 1.0, 1.0);
    pelvisMesh.castShadow = !isSoftwareGl;
    pelvis.add(pelvisMesh);
    root.add(pelvis);

    // Sculpted Torso
    const torso = new THREE.Group();
    torso.position.set(0, 0.08, 0);
    pelvis.add(torso);

    const torsoMesh = new THREE.Mesh(
      isFemale ? femaleTorsoGeo : maleTorsoGeo,
      topMat
    );
    torsoMesh.castShadow = !isSoftwareGl;
    torso.add(torsoMesh);

    // Contoured Hi-Vis Safety Vest + Reflective Strips for Floor Engineers
    if (withHiVisVest) {
      const vest = new THREE.Mesh(
        isFemale ? femaleVestGeo : maleVestGeo,
        hiVisVestMat
      );
      vest.position.y = 0.06;
      vest.castShadow = !isSoftwareGl;
      torso.add(vest);

      for (const ry of [0.34, 0.62]) {
        const band = new THREE.Mesh(reflectiveBandGeo, hiVisReflectMat);
        band.rotation.x = Math.PI / 2;
        band.position.y = ry;
        band.scale.setScalar(isFemale ? 0.88 : 1.02);
        torso.add(band);
      }
    }

    // Tailored Jacket Collar & Utility Belt
    const collar = new THREE.Mesh(collarRingGeo, topMat);
    collar.rotation.x = Math.PI / 2;
    collar.position.y = 1.03;
    torso.add(collar);

    const belt = new THREE.Mesh(waistBeltGeo, darkMetalMat);
    belt.rotation.x = Math.PI / 2;
    belt.position.y = 0.09;
    torso.add(belt);

    // Glowing ID Lanyard Badge on Chest
    const idBadge = new THREE.Mesh(lanyardBadgeGeo, badgeCyanMat);
    idBadge.position.set(0.16, 0.68, isFemale ? 0.25 : 0.29);
    torso.add(idBadge);

    // Sculpted Neck & Organic Head
    const neck = new THREE.Mesh(neckGeo, skinMat);
    neck.position.set(0, 1.11, 0);
    torso.add(neck);

    const head = new THREE.Group();
    head.position.set(0, 1.38, 0.02);
    torso.add(head);

    const cranium = new THREE.Mesh(sculptedHeadGeo, skinMat);
    cranium.castShadow = !isSoftwareGl;
    head.add(cranium);

    // Ears, Sculpted Nose & Detailed Eyes
    for (const side of [-1, 1]) {
      const ear = new THREE.Mesh(earGeo, skinMat);
      ear.position.set(side * 0.195, -0.01, -0.01);
      head.add(ear);

      const sclera = new THREE.Mesh(eyeScleraGeo, whiteScleraMat);
      sclera.position.set(side * 0.068, 0.022, 0.192);
      head.add(sclera);

      const pupil = new THREE.Mesh(eyePupilGeo, darkMetalMat);
      pupil.position.set(side * 0.068, 0.022, 0.212);
      head.add(pupil);
    }

    const nose = new THREE.Mesh(noseGeo, skinMat);
    nose.rotation.x = 0.22;
    nose.position.set(0, -0.022, 0.218);
    head.add(nose);

    // Sleek Protective Tech Eyewear on Roaming Engineers
    if (withHiVisVest) {
      const glasses = new THREE.Mesh(techVisorGlassGeo, visorTintMat);
      glasses.position.set(0, 0.026, 0.02);
      head.add(glasses);
    }

    // Flowing Organic Hairstyles
    const hairCrown = new THREE.Mesh(hairCrownGeo, hairMat);
    hairCrown.position.set(0, 0.036, -0.015);
    hairCrown.rotation.x = -0.16;
    head.add(hairCrown);

    if (isFemale) {
      const style = variantIdx % 3;
      if (style === 0) {
        const pony = new THREE.Mesh(femalePonytailGeo, hairMat);
        head.add(pony);
        const cuff = new THREE.Mesh(hairCuffGeo, chromeTrimMat);
        cuff.position.set(0, 0.06, -0.23);
        cuff.rotation.x = 0.3;
        head.add(cuff);
      } else if (style === 1) {
        const bun = new THREE.Mesh(femaleBunGeo, hairMat);
        bun.position.set(0, 0.14, -0.24);
        head.add(bun);
      } else {
        head.add(new THREE.Mesh(femaleBobSideLGeo, hairMat));
        head.add(new THREE.Mesh(femaleBobSideRGeo, hairMat));
      }
    } else {
      const crest = new THREE.Mesh(maleSweptCrestGeo, hairMat);
      crest.position.set(0, 0.205, 0.02);
      crest.rotation.x = -0.14;
      head.add(crest);
    }

    // Curved NOC Comms Headset with Mic Boom
    const band = new THREE.Mesh(headsetBandGeo, darkMetalMat);
    band.position.set(0, 0.03, 0);
    head.add(band);
    const cup = new THREE.Mesh(headsetCupGeo, darkMetalMat);
    cup.rotation.z = Math.PI / 2;
    cup.position.set(-0.215, 0.0, 0);
    head.add(cup);
    head.add(new THREE.Mesh(micBoomGeo, darkMetalMat));

    // Articulated Tapered Arms
    const shoulderX = isFemale ? 0.39 : 0.46;
    const makeArm = (side: -1 | 1) => {
      const shoulder = new THREE.Group();
      shoulder.position.set(side * shoulderX, 0.87, 0);
      torso.add(shoulder);

      shoulder.add(new THREE.Mesh(shoulderCapGeo, topMat));
      const uArm = new THREE.Mesh(upperArmGeo, topMat);
      uArm.castShadow = !isSoftwareGl;
      shoulder.add(uArm);

      const elbow = new THREE.Group();
      elbow.position.set(0, -0.56, 0);
      shoulder.add(elbow);

      elbow.add(new THREE.Mesh(elbowJointGeo, withHiVisVest ? topMat : skinMat));
      const fArm = new THREE.Mesh(forearmGeo, withHiVisVest ? topMat : skinMat);
      elbow.add(fArm);

      const hand = new THREE.Mesh(handSculptGeo, skinMat);
      hand.position.y = -0.56;
      elbow.add(hand);

      return { shoulder, elbow, hand };
    };

    const leftArm = makeArm(-1);
    const rightArm = makeArm(1);

    // Rugged Curved Tablet & Precision Diagnostic Laser Scanner for Floor Engineers
    let scanBeam: THREE.Mesh | undefined;
    let scanBeamMat: THREE.MeshBasicMaterial | undefined;
    if (withTools) {
      const tablet = new THREE.Group();
      tablet.position.set(0.06, -0.54, 0.16);
      tablet.rotation.x = -0.82;
      tablet.rotation.y = 0.22;
      tablet.add(new THREE.Mesh(tabletHullGeo, darkMetalMat));
      const tScr = new THREE.Mesh(tabletScreenGeo, tabletGlowMat);
      tScr.position.z = 0.022;
      tablet.add(tScr);
      leftArm.elbow.add(tablet);

      const scannerGroup = new THREE.Group();
      scannerGroup.position.set(0, -0.55, 0.14);
      const barrel = new THREE.Mesh(scannerBarrelGeo, darkMetalMat);
      barrel.rotation.x = Math.PI / 2;
      barrel.position.z = 0.08;
      scannerGroup.add(barrel);
      const grip = new THREE.Mesh(scannerGripGeo, hiVisVestMat);
      grip.position.set(0, -0.08, -0.02);
      grip.rotation.x = -0.25;
      scannerGroup.add(grip);
      rightArm.elbow.add(scannerGroup);

      scanBeamMat = trackMat(
        new THREE.MeshBasicMaterial({
          color: 0x38bdf8,
          transparent: true,
          opacity: 0.0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
        })
      );
      scanBeam = new THREE.Mesh(techBeamGeo, scanBeamMat);
      scanBeam.rotation.x = -Math.PI / 2;
      scanBeam.position.set(0, -0.55, 1.46);
      rightArm.elbow.add(scanBeam);
    }

    // Articulated Tapered Legs + Sculpted Work Sneakers
    const makeLeg = (side: -1 | 1) => {
      const hip = new THREE.Group();
      hip.position.set(side * 0.185, -0.08, 0);
      pelvis.add(hip);

      const thigh = new THREE.Mesh(thighGeo, pantsMat);
      thigh.castShadow = !isSoftwareGl;
      hip.add(thigh);

      const knee = new THREE.Group();
      knee.position.set(0, -0.87, 0);
      hip.add(knee);

      knee.add(new THREE.Mesh(kneeJointGeo, pantsMat));
      const shin = new THREE.Mesh(shinGeo, pantsMat);
      shin.castShadow = !isSoftwareGl;
      knee.add(shin);

      const footGroup = new THREE.Group();
      footGroup.position.set(0, -0.88, 0.1);
      const sole = new THREE.Mesh(shoeSoleGeo, shoeSoleMat);
      sole.position.y = -0.03;
      footGroup.add(sole);
      const upper = new THREE.Mesh(shoeUpperGeo, shoeMat);
      upper.position.set(0, 0.0, 0.01);
      footGroup.add(upper);
      knee.add(footGroup);

      return { hip, knee };
    };

    const leftLeg = makeLeg(-1);
    const rightLeg = makeLeg(1);

    return {
      root,
      pelvis,
      torso,
      head,
      shoulderL: leftArm.shoulder,
      elbowL: leftArm.elbow,
      shoulderR: rightArm.shoulder,
      elbowR: rightArm.elbow,
      hipL: leftLeg.hip,
      kneeL: leftLeg.knee,
      hipR: rightLeg.hip,
      kneeR: rightLeg.knee,
      scanBeam,
      scanBeamMat,
    };
  };

  // ============================================================================
  // 2. SPAWN 6 TOWER-SCALE SEATED NOC OPERATORS (3 WOMEN + 3 MEN AT THE 6 DESKS!)
  // ============================================================================
  const seatedOperators: SeatedOperatorActor[] = seatAnchors.map((anchor, idx) => {
    const parts = buildHumanActor({
      gender: anchor.gender,
      variantIdx: idx,
      withHiVisVest: false,
      withTools: false,
    });

    parts.root.position.copy(anchor.position);
    parts.root.rotation.y = anchor.facingY;

    // Ergonomic Seated Pose aligned to the 0.94m chair seat & 1.56m crescent desktop!
    parts.pelvis.position.set(0, 1.15, -0.06);
    parts.torso.rotation.x = 0.08;

    parts.hipL.rotation.x = -Math.PI * 0.48;
    parts.hipL.rotation.y = 0.08;
    parts.kneeL.rotation.x = Math.PI * 0.48;

    parts.hipR.rotation.x = -Math.PI * 0.48;
    parts.hipR.rotation.y = -0.08;
    parts.kneeR.rotation.x = Math.PI * 0.48;

    parts.shoulderL.rotation.set(-0.56, 0.14, 0.08);
    parts.elbowL.rotation.set(-1.02, 0.0, 0.0);
    parts.shoulderR.rotation.set(-0.56, -0.14, -0.08);
    parts.elbowR.rotation.set(-1.02, 0.0, 0.0);

    group.add(parts.root);
    return {
      parts,
      phase: idx * 1.47,
      baseFacingY: anchor.facingY,
    };
  });

  // ============================================================================
  // 3. SPAWN 4 TOWER-SCALE ROAMING MAINTENANCE ENGINEERS (2 WOMEN + 2 MEN)
  // ============================================================================
  const roamingEngineers: RoamingEngineerActor[] = [];
  const roamingSpecs: Array<{ gender: 'male' | 'female'; startFrac: number; laneOffset: number }> = [
    { gender: 'female', startFrac: 0.06, laneOffset: 2.35 },
    { gender: 'male', startFrac: 0.31, laneOffset: 2.55 },
    { gender: 'female', startFrac: 0.56, laneOffset: 2.38 },
    { gender: 'male', startFrac: 0.81, laneOffset: 2.58 },
  ];

  roamingSpecs.forEach((spec, idx) => {
    const parts = buildHumanActor({
      gender: spec.gender,
      variantIdx: idx + 6,
      withHiVisVest: true,
      withTools: true,
    });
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
    // 1. Animate 6 Seated NOC Operators
    for (let i = 0; i < seatedOperators.length; i++) {
      const op = seatedOperators[i];
      const t = elapsed + op.phase;
      const p = op.parts;
      const urgency = spikeActive ? 1.55 : 1.0;

      p.torso.rotation.x = 0.08 + Math.sin(t * 1.4) * 0.025 + (spikeActive ? 0.05 : 0);
      p.torso.rotation.y = Math.sin(t * 0.42) * 0.065;

      const glanceYaw = Math.sin(t * 0.68) * 0.3 + Math.sin(t * 0.23) * 0.12;
      const glancePitch = -0.05 + Math.max(0, Math.sin(t * 0.35 - 0.8)) * -0.24;
      p.head.rotation.y = glanceYaw;
      p.head.rotation.x = glancePitch;

      const typingBurst = Math.sin(t * 0.8) > -0.35 ? 1 : 0.25;
      p.elbowL.rotation.x = -1.04 + Math.sin(t * 9.5 * urgency) * 0.07 * typingBurst;
      p.shoulderL.rotation.x = -0.56 + Math.cos(t * 4.7 * urgency) * 0.028 * typingBurst;

      const usingMouse = Math.sin(t * 0.55) > 0.3;
      if (usingMouse) {
        p.shoulderR.rotation.y = -0.26 + Math.sin(t * 2.6) * 0.065;
        p.elbowR.rotation.x = -0.96 + Math.cos(t * 2.1) * 0.035;
      } else {
        p.shoulderR.rotation.y = -0.14;
        p.elbowR.rotation.x = -1.04 + Math.cos(t * 10.2 * urgency) * 0.07 * typingBurst;
      }
    }

    // 2. Animate 4 Roaming Maintenance Engineers
    const techOccupied = new Set<number>();
    for (let i = 0; i < roamingEngineers.length; i++) {
      techOccupied.add(roamingEngineers[i].targetNodeIdx);
    }

    for (let i = 0; i < roamingEngineers.length; i++) {
      const eng = roamingEngineers[i];
      const p = eng.parts;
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

        p.pelvis.position.y = 1.92 + Math.abs(Math.cos(eng.walkCycle)) * 0.065;
        p.torso.rotation.x = 0.05;
        p.torso.rotation.y = -stride * 0.095;
        p.head.rotation.set(0, stride * 0.06, 0);

        p.hipL.rotation.x = stride * 0.48;
        p.kneeL.rotation.x = liftL * 0.62;
        p.hipR.rotation.x = -stride * 0.48;
        p.kneeR.rotation.x = liftR * 0.62;

        p.shoulderL.rotation.set(-0.48, 0.18, 0.06);
        p.elbowL.rotation.set(-0.92, 0, 0);
        p.shoulderR.rotation.set(stride * 0.42, -0.05, -0.06);
        p.elbowR.rotation.set(-0.32 - Math.max(0, -stride) * 0.25, 0, 0);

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
        const crouchAmt = Math.max(0, Math.sin(t * 0.55)) * 0.15;
        p.pelvis.position.y = THREE.MathUtils.damp(
          p.pelvis.position.y,
          1.92 - crouchAmt * 0.9,
          8,
          dt
        );
        p.hipL.rotation.x = THREE.MathUtils.damp(p.hipL.rotation.x, -crouchAmt, 8, dt);
        p.kneeL.rotation.x = THREE.MathUtils.damp(p.kneeL.rotation.x, crouchAmt * 2.0, 8, dt);
        p.hipR.rotation.x = THREE.MathUtils.damp(p.hipR.rotation.x, -crouchAmt * 0.85, 8, dt);
        p.kneeR.rotation.x = THREE.MathUtils.damp(p.kneeR.rotation.x, crouchAmt * 1.7, 8, dt);

        p.torso.rotation.x = 0.08 + crouchAmt * 0.38;
        p.torso.rotation.y = Math.sin(t * 0.8) * 0.07;

        p.head.rotation.y = Math.sin(t * 1.15) * 0.24;
        p.head.rotation.x = -0.08 + Math.sin(t * 0.85) * 0.16;

        p.shoulderL.rotation.set(-0.68, 0.24, 0.08);
        p.elbowL.rotation.set(-1.14, 0, 0);

        p.shoulderR.rotation.set(
          -1.02 + Math.sin(t * 1.9) * 0.24,
          -0.12 + Math.cos(t * 1.3) * 0.14,
          -0.06
        );
        p.elbowR.rotation.set(-0.46 + Math.sin(t * 2.8) * 0.14, 0, 0);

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
