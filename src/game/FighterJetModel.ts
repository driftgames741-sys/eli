import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mergeStaticGroupByMaterial } from './DauphinModel';
import { createLandingMarkerTexture } from './ProceduralTextures';
import { SEARCHLIGHT_SPOT_ANGLE, type HelicopterRig } from './HelicopterModel';

interface JetStation {
  z: number;
  yCenter: number;
  halfWidth: number;
  halfHeightTop: number;
  halfHeightBot: number;
  roundness: number;
}

function evalJetOvalPoint(
  st: JetStation,
  theta: number,
  out: THREE.Vector3
): THREE.Vector3 {
  const exp = 2 / Math.max(1.75, st.roundness);
  const c = Math.cos(theta);
  const sn = Math.sin(theta);
  const sx = Math.sign(c) * Math.pow(Math.abs(c), exp);
  const sy = Math.sign(sn) * Math.pow(Math.abs(sn), exp);
  const x = sx * st.halfWidth;
  const h = sy >= 0 ? st.halfHeightTop : st.halfHeightBot;
  const y = st.yCenter + sy * h;
  return out.set(x, y, st.z);
}

function buildJetLoftGeometry(
  stations: JetStation[],
  radialSegments = 40,
  capFront = true,
  capBack = false
): THREE.BufferGeometry {
  const numStations = stations.length;
  const ringVerts = radialSegments + 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const zMin = stations[0].z;
  const zMax = stations[numStations - 1].z;
  const zSpan = Math.max(0.0001, zMax - zMin);
  const tmp = new THREE.Vector3();

  for (let s = 0; s < numStations; s++) {
    const st = stations[s];
    const v = (st.z - zMin) / zSpan;
    for (let r = 0; r <= radialSegments; r++) {
      const u = r / radialSegments;
      const theta = u * Math.PI * 2;
      evalJetOvalPoint(st, theta, tmp);
      positions.push(tmp.x, tmp.y, tmp.z);
      uvs.push(u, v);
    }
  }

  for (let s = 0; s < numStations - 1; s++) {
    for (let r = 0; r < radialSegments; r++) {
      const a = s * ringVerts + r;
      const b = a + 1;
      const c = (s + 1) * ringVerts + r;
      const d = c + 1;
      indices.push(a, b, c);
      indices.push(b, d, c);
    }
  }

  if (capFront) {
    const st0 = stations[0];
    const centerIdx = positions.length / 3;
    positions.push(0, st0.yCenter, st0.z);
    uvs.push(0.5, 0);
    for (let r = 0; r < radialSegments; r++) {
      indices.push(centerIdx, r + 1, r);
    }
  }

  if (capBack) {
    const stLast = stations[numStations - 1];
    const base = (numStations - 1) * ringVerts;
    const centerIdx = positions.length / 3;
    positions.push(0, stLast.yCenter, stLast.z);
    uvs.push(0.5, 1);
    for (let r = 0; r < radialSegments; r++) {
      indices.push(centerIdx, base + r, base + r + 1);
    }
  }

  const rawGeo = new THREE.BufferGeometry();
  rawGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  rawGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  rawGeo.setIndex(indices);
  const smoothGeo = mergeVertices(rawGeo, 1e-4);
  rawGeo.dispose();
  smoothGeo.computeVertexNormals();
  return smoothGeo;
}

function createJetNavGlowTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 1, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(255, 255, 255, 1.0)');
  grad.addColorStop(0.28, 'rgba(255, 255, 255, 0.74)');
  grad.addColorStop(0.62, 'rgba(255, 255, 255, 0.18)');
  grad.addColorStop(1, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createAfterburnerFlameTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0.0, 'rgba(255, 252, 235, 1.0)');
  grad.addColorStop(0.18, 'rgba(255, 196, 86, 0.94)');
  grad.addColorStop(0.45, 'rgba(249, 115, 22, 0.65)');
  grad.addColorStop(0.76, 'rgba(56, 189, 248, 0.25)');
  grad.addColorStop(1.0, 'rgba(56, 189, 248, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 256);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Builds an F-16C Fighting Falcon inspired supersonic fighter jet (`falcon`)
 * compatible with HelicopterRig + retractable tricycle gear + dynamic afterburner + wingtip trails.
 */
export function createFighterJetRig(maxAnisotropy: number): HelicopterRig {
  const DEFAULT_PRIMARY = 0xb6c0cc; // Light Air-Superiority Tactical Gray
  const DEFAULT_SECONDARY = 0x768496; // Upper Camouflage Slate-Blue Gray
  const DEFAULT_ACCENT = 0x475569; // Radome & Squadron Trim Dark Slate

  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  // === MATERIALS ===
  const primaryMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: DEFAULT_PRIMARY,
      roughness: 0.36,
      metalness: 0.28,
    })
  );
  const secondaryMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: DEFAULT_SECONDARY,
      roughness: 0.38,
      metalness: 0.24,
    })
  );
  const accentMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: DEFAULT_ACCENT,
      roughness: 0.44,
      metalness: 0.28,
    })
  );
  const darkMetalMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x25303f, roughness: 0.36, metalness: 0.78 })
  );
  const titaniumNozzleMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x1c2430, roughness: 0.3, metalness: 0.88 })
  );
  const oleoChromeMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xdbe5f0, roughness: 0.14, metalness: 0.92 })
  );
  const tireRubberMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x161a21, roughness: 0.86, metalness: 0.04 })
  );
  const intakeDarkMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x070b12, roughness: 0.95, metalness: 0.12 })
  );
  const canopyGlassMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x2f3b49,
      roughness: 0.05,
      metalness: 0.16,
      transparent: true,
      opacity: 0.76,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
    })
  );
  const missileWhiteMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.32, metalness: 0.18 })
  );
  const cockpitInteriorMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.86, metalness: 0.14 })
  );

  // Lights
  const beaconMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xffffff,
      emissiveIntensity: 2.2,
      roughness: 0.12,
    })
  );
  const redBeaconMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xff2a2a,
      emissive: 0xff1f1f,
      emissiveIntensity: 2.6,
      roughness: 0.14,
    })
  );
  const navGreenMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x22ff66,
      emissive: 0x22c55e,
      emissiveIntensity: 2.2,
      roughness: 0.18,
    })
  );
  const navRedMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xff3b3b,
      emissive: 0xef4444,
      emissiveIntensity: 2.2,
      roughness: 0.18,
    })
  );
  const navTailWhiteMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      emissive: 0xe2e8f0,
      emissiveIntensity: 2.0,
      roughness: 0.16,
    })
  );
  const searchlightBulbMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xfffbeb,
      emissive: 0xfef3c7,
      emissiveIntensity: 0,
      roughness: 0.15,
    })
  );

  // === 1. SLEEK LOFTED FUSELAGE + RADOME + LERX ===
  // Radome nose cone (z = -7.65 .. -5.55)
  const radomeStations: JetStation[] = [
    { z: -7.65, yCenter: 1.48, halfWidth: 0.03, halfHeightTop: 0.03, halfHeightBot: 0.03, roundness: 2.0 },
    { z: -7.25, yCenter: 1.50, halfWidth: 0.16, halfHeightTop: 0.15, halfHeightBot: 0.15, roundness: 2.0 },
    { z: -6.55, yCenter: 1.54, halfWidth: 0.34, halfHeightTop: 0.31, halfHeightBot: 0.30, roundness: 2.0 },
    { z: -5.55, yCenter: 1.60, halfWidth: 0.50, halfHeightTop: 0.44, halfHeightBot: 0.41, roundness: 2.05 },
  ];
  const radomeMesh = new THREE.Mesh(trackGeo(buildJetLoftGeometry(radomeStations, 32, true, false)), accentMat);
  radomeMesh.castShadow = true;
  radomeMesh.receiveShadow = true;
  bodyGroup.add(radomeMesh);

  // Pitot probe needle at tip of nose
  const pitotGeo = trackGeo(new THREE.CylinderGeometry(0.014, 0.025, 0.58, 6));
  pitotGeo.rotateX(Math.PI / 2);
  const pitotMesh = new THREE.Mesh(pitotGeo, oleoChromeMat);
  pitotMesh.position.set(0, 1.47, -7.92);
  bodyGroup.add(pitotMesh);

  // Main blended fuselage from forward cockpit bulkhead (-5.55) to tail nozzle ring (+6.25)
  const hullStations: JetStation[] = [
    { z: -5.55, yCenter: 1.60, halfWidth: 0.50, halfHeightTop: 0.44, halfHeightBot: 0.41, roundness: 2.05 },
    { z: -4.45, yCenter: 1.66, halfWidth: 0.66, halfHeightTop: 0.50, halfHeightBot: 0.45, roundness: 2.1 },
    { z: -3.20, yCenter: 1.68, halfWidth: 0.86, halfHeightTop: 0.52, halfHeightBot: 0.48, roundness: 2.15 },
    { z: -1.80, yCenter: 1.68, halfWidth: 1.06, halfHeightTop: 0.62, halfHeightBot: 0.50, roundness: 2.2 },
    { z: -0.40, yCenter: 1.69, halfWidth: 1.12, halfHeightTop: 0.64, halfHeightBot: 0.52, roundness: 2.15 },
    { z: 1.40, yCenter: 1.68, halfWidth: 1.02, halfHeightTop: 0.60, halfHeightBot: 0.50, roundness: 2.1 },
    { z: 3.30, yCenter: 1.66, halfWidth: 0.86, halfHeightTop: 0.55, halfHeightBot: 0.48, roundness: 2.05 },
    { z: 5.10, yCenter: 1.64, halfWidth: 0.72, halfHeightTop: 0.50, halfHeightBot: 0.46, roundness: 2.0 },
    { z: 6.25, yCenter: 1.63, halfWidth: 0.58, halfHeightTop: 0.54, halfHeightBot: 0.52, roundness: 2.0 },
  ];
  const fuselageMesh = new THREE.Mesh(
    trackGeo(buildJetLoftGeometry(hullStations, 42, false, false)),
    primaryMat
  );
  fuselageMesh.castShadow = true;
  fuselageMesh.receiveShadow = true;
  bodyGroup.add(fuselageMesh);

  // Upper camouflage dorsal spine fairing (two-tone light/darker gray dorsal look)
  const spineStations: JetStation[] = [
    { z: -2.05, yCenter: 2.10, halfWidth: 0.42, halfHeightTop: 0.24, halfHeightBot: 0.14, roundness: 2.0 },
    { z: -0.60, yCenter: 2.08, halfWidth: 0.54, halfHeightTop: 0.27, halfHeightBot: 0.18, roundness: 2.0 },
    { z: 2.00, yCenter: 2.04, halfWidth: 0.48, halfHeightTop: 0.24, halfHeightBot: 0.16, roundness: 2.0 },
    { z: 5.50, yCenter: 1.98, halfWidth: 0.34, halfHeightTop: 0.18, halfHeightBot: 0.14, roundness: 2.0 },
  ];
  const spineMesh = new THREE.Mesh(
    trackGeo(buildJetLoftGeometry(spineStations, 24, true, true)),
    secondaryMat
  );
  spineMesh.castShadow = true;
  bodyGroup.add(spineMesh);

  // Signature F-16 LERX (blended chine wing-root strakes alongside cockpit)
  for (const side of [-1, 1]) {
    const lerxShape = new THREE.Shape();
    lerxShape.moveTo(0, -4.45);
    lerxShape.quadraticCurveTo(side * 0.52, -3.1, side * 0.85, -1.15);
    lerxShape.lineTo(0, -1.15);
    lerxShape.closePath();

    const lerxGeo = trackGeo(
      new THREE.ExtrudeGeometry(lerxShape, {
        depth: 0.16,
        bevelEnabled: true,
        bevelSegments: 2,
        steps: 1,
        bevelSize: 0.04,
        bevelThickness: 0.04,
      })
    );
    lerxGeo.rotateX(Math.PI / 2);
    const lerxMesh = new THREE.Mesh(lerxGeo, secondaryMat);
    lerxMesh.position.set(side * 0.52, 1.76, 0);
    lerxMesh.castShadow = true;
    bodyGroup.add(lerxMesh);
  }

  // === 2. SIGNATURE VENTRAL CHIN AIR INTAKE ===
  const intakeStations: JetStation[] = [
    { z: -4.85, yCenter: 1.08, halfWidth: 0.48, halfHeightTop: 0.28, halfHeightBot: 0.26, roundness: 2.35 },
    { z: -4.25, yCenter: 1.08, halfWidth: 0.56, halfHeightTop: 0.30, halfHeightBot: 0.30, roundness: 2.35 },
    { z: -3.05, yCenter: 1.12, halfWidth: 0.58, halfHeightTop: 0.30, halfHeightBot: 0.30, roundness: 2.3 },
    { z: -1.40, yCenter: 1.22, halfWidth: 0.52, halfHeightTop: 0.26, halfHeightBot: 0.26, roundness: 2.2 },
    { z: 0.10, yCenter: 1.36, halfWidth: 0.40, halfHeightTop: 0.20, halfHeightBot: 0.20, roundness: 2.0 },
  ];
  const intakeHull = new THREE.Mesh(
    trackGeo(buildJetLoftGeometry(intakeStations, 28, false, true)),
    primaryMat
  );
  intakeHull.castShadow = true;
  bodyGroup.add(intakeHull);

  // Dark recessed intake mouth + lower splitter lip
  const intakeMouth = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.42, 0.38, 0.34, 18, 1, false, 0, Math.PI * 2)),
    intakeDarkMat
  );
  intakeMouth.rotation.x = Math.PI / 2;
  intakeMouth.scale.set(1.16, 0.58, 1.0);
  intakeMouth.position.set(0, 1.08, -4.74);
  bodyGroup.add(intakeMouth);

  const intakeLip = new THREE.Mesh(
    trackGeo(new THREE.TorusGeometry(0.42, 0.055, 8, 20)),
    secondaryMat
  );
  intakeLip.scale.set(1.22, 0.64, 1.0);
  intakeLip.position.set(0, 1.08, -4.86);
  bodyGroup.add(intakeLip);

  // === 3. BUBBLE CANOPY & COCKPIT INTERIOR ===
  const cockpitHideOnFirstPerson: THREE.Object3D[] = [];

  const canopyStations: JetStation[] = [
    { z: -5.12, yCenter: 2.02, halfWidth: 0.14, halfHeightTop: 0.12, halfHeightBot: 0.04, roundness: 2.0 },
    { z: -4.45, yCenter: 2.02, halfWidth: 0.38, halfHeightTop: 0.42, halfHeightBot: 0.08, roundness: 2.0 },
    { z: -3.55, yCenter: 2.04, halfWidth: 0.46, halfHeightTop: 0.56, halfHeightBot: 0.08, roundness: 2.0 },
    { z: -2.55, yCenter: 2.04, halfWidth: 0.43, halfHeightTop: 0.48, halfHeightBot: 0.08, roundness: 2.0 },
    { z: -1.68, yCenter: 2.05, halfWidth: 0.32, halfHeightTop: 0.24, halfHeightBot: 0.06, roundness: 2.0 },
  ];
  const canopyMesh = new THREE.Mesh(
    trackGeo(buildJetLoftGeometry(canopyStations, 28, true, true)),
    canopyGlassMat
  );
  bodyGroup.add(canopyMesh);
  cockpitHideOnFirstPerson.push(canopyMesh);

  // Dark cockpit tub + ejection seat + pilot helmet visible through bubble glass
  const cockpitTub = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.72, 0.32, 2.45)),
    cockpitInteriorMat
  );
  cockpitTub.position.set(0, 1.98, -3.55);
  bodyGroup.add(cockpitTub);
  cockpitHideOnFirstPerson.push(cockpitTub);

  const seatBack = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.42, 0.64, 0.22)),
    darkMetalMat
  );
  seatBack.position.set(0, 2.18, -2.98);
  seatBack.rotation.x = 0.28;
  bodyGroup.add(seatBack);
  cockpitHideOnFirstPerson.push(seatBack);

  const pilotHelmet = new THREE.Mesh(
    trackGeo(new THREE.SphereGeometry(0.16, 12, 10)),
    missileWhiteMat
  );
  pilotHelmet.position.set(0, 2.34, -3.22);
  bodyGroup.add(pilotHelmet);
  cockpitHideOnFirstPerson.push(pilotHelmet);

  const canopyArch = new THREE.Mesh(
    trackGeo(new THREE.TorusGeometry(0.43, 0.036, 8, 16, Math.PI)),
    accentMat
  );
  canopyArch.position.set(0, 2.03, -2.65);
  bodyGroup.add(canopyArch);
  cockpitHideOnFirstPerson.push(canopyArch);

  // First-person cockpit HUD glare-shield & glowing green combiner glass
  const cockpitDashGroup = new THREE.Group();
  cockpitDashGroup.visible = false;
  const hudGreenMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0x34d399,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  const jetGlareShield = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.68, 0.16, 0.44)),
    cockpitInteriorMat
  );
  jetGlareShield.position.set(0, 2.08, -4.18);
  cockpitDashGroup.add(jetGlareShield);

  const hudGlass = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(0.32, 0.24)), hudGreenMat);
  hudGlass.position.set(0, 2.28, -4.22);
  hudGlass.rotation.x = 0.35;
  cockpitDashGroup.add(hudGlass);

  const hudFrameL = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.025, 0.26, 0.03)), darkMetalMat);
  hudFrameL.position.set(-0.17, 2.28, -4.22);
  hudFrameL.rotation.x = 0.35;
  cockpitDashGroup.add(hudFrameL);

  const hudFrameR = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.025, 0.26, 0.03)), darkMetalMat);
  hudFrameR.position.set(0.17, 2.28, -4.22);
  hudFrameR.rotation.x = 0.35;
  cockpitDashGroup.add(hudFrameR);
  bodyGroup.add(cockpitDashGroup);

  const cockpitCamLocalPos = new THREE.Vector3(0, 2.34, -3.45);

  // === 4. CROPPED-DELTA SWEPT MAIN WINGS, STABILATORS & TALL VERTICAL TAIL FIN ===
  for (const side of [-1, 1]) {
    const wingShape = new THREE.Shape();
    wingShape.moveTo(0, -1.35);
    wingShape.lineTo(side * 4.02, 1.52);
    wingShape.lineTo(side * 4.02, 2.98);
    wingShape.lineTo(0, 2.75);
    wingShape.closePath();

    const wingGeo = trackGeo(
      new THREE.ExtrudeGeometry(wingShape, {
        depth: 0.11,
        bevelEnabled: true,
        bevelSegments: 2,
        steps: 1,
        bevelSize: 0.035,
        bevelThickness: 0.035,
      })
    );
    wingGeo.rotateX(Math.PI / 2);
    const wingMesh = new THREE.Mesh(wingGeo, secondaryMat);
    wingMesh.position.set(side * 0.88, 1.72, 0);
    wingMesh.castShadow = true;
    wingMesh.receiveShadow = true;
    bodyGroup.add(wingMesh);

    // Wingtip missile launch rail + Sidewinder missile
    const rail = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.11, 0.11, 2.15)), accentMat);
    rail.position.set(side * 4.94, 1.66, 2.15);
    bodyGroup.add(rail);

    const missileBodyGeo = trackGeo(new THREE.CylinderGeometry(0.068, 0.068, 2.45, 8));
    missileBodyGeo.rotateX(Math.PI / 2);
    const missile = new THREE.Mesh(missileBodyGeo, missileWhiteMat);
    missile.position.set(side * 5.04, 1.66, 2.02);
    bodyGroup.add(missile);

    const missileTipGeo = trackGeo(new THREE.ConeGeometry(0.068, 0.24, 8));
    missileTipGeo.rotateX(-Math.PI / 2);
    const missileTip = new THREE.Mesh(missileTipGeo, accentMat);
    missileTip.position.set(side * 5.04, 1.66, 0.68);
    bodyGroup.add(missileTip);

    // Underwing pylon & external drop fuel tank
    const pylon = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.1, 0.44, 1.55)), accentMat);
    pylon.position.set(side * 2.25, 1.44, 1.05);
    bodyGroup.add(pylon);

    const tankGeo = trackGeo(new THREE.CapsuleGeometry(0.24, 2.65, 6, 12));
    tankGeo.rotateX(Math.PI / 2);
    const dropTank = new THREE.Mesh(tankGeo, primaryMat);
    dropTank.position.set(side * 2.25, 1.15, 0.95);
    dropTank.castShadow = true;
    bodyGroup.add(dropTank);

    // Swept horizontal tailplane stabilator
    const stabShape = new THREE.Shape();
    stabShape.moveTo(0, 4.15);
    stabShape.lineTo(side * 2.05, 5.45);
    stabShape.lineTo(side * 2.05, 6.28);
    stabShape.lineTo(0, 6.08);
    stabShape.closePath();

    const stabGeo = trackGeo(
      new THREE.ExtrudeGeometry(stabShape, {
        depth: 0.08,
        bevelEnabled: true,
        bevelSegments: 2,
        steps: 1,
        bevelSize: 0.025,
        bevelThickness: 0.025,
      })
    );
    stabGeo.rotateX(Math.PI / 2);
    const stabMesh = new THREE.Mesh(stabGeo, secondaryMat);
    stabMesh.position.set(side * 0.62, 1.62, 0);
    stabMesh.rotation.z = side * -0.05; // slight authentic anhedral
    stabMesh.castShadow = true;
    bodyGroup.add(stabMesh);

    // Signature F-16 ventral stability strakes under aft fuselage
    const strake = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.06, 0.42, 1.45)), accentMat);
    strake.position.set(side * 0.48, 1.15, 4.75);
    strake.rotation.z = side * -0.34;
    bodyGroup.add(strake);
  }

  // Tall Single Swept Vertical Tail Fin + Dorsal ECM Spine Base
  const tailFinShape = new THREE.Shape();
  tailFinShape.moveTo(2.35, 0);
  tailFinShape.lineTo(4.78, 2.86);
  tailFinShape.lineTo(5.98, 2.86);
  tailFinShape.lineTo(6.18, 0);
  tailFinShape.closePath();

  const tailFinGeo = trackGeo(
    new THREE.ExtrudeGeometry(tailFinShape, {
      depth: 0.12,
      bevelEnabled: true,
      bevelSegments: 2,
      steps: 1,
      bevelSize: 0.03,
      bevelThickness: 0.03,
    })
  );
  // Shape lies in (Z, Y) -> rotate -PI/2 around Y so shape +X maps to +Z and +Y stays +Y
  tailFinGeo.rotateY(-Math.PI / 2);
  tailFinGeo.translate(0.06, 2.02, 0);
  const tailFinMesh = new THREE.Mesh(tailFinGeo, secondaryMat);
  tailFinMesh.castShadow = true;
  bodyGroup.add(tailFinMesh);

  // Dark upper tail cap trim + dorsal base fairing
  const tailBasePod = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.28, 0.42, 3.1)), accentMat);
  tailBasePod.position.set(0, 2.22, 4.65);
  bodyGroup.add(tailBasePod);

  const tailTopCap = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.16, 0.24, 1.24)), accentMat);
  tailTopCap.position.set(0, 4.78, 5.4);
  bodyGroup.add(tailTopCap);

  // === 5. METALLIC EXHAUST NOZZLE & DYNAMIC AFTERBURNER PLUME + WINGTIP TRAILS ===
  const nozzleOuterGeo = trackGeo(new THREE.CylinderGeometry(0.56, 0.48, 0.92, 18, 1, true));
  nozzleOuterGeo.rotateX(Math.PI / 2);
  const nozzleOuter = new THREE.Mesh(nozzleOuterGeo, titaniumNozzleMat);
  nozzleOuter.position.set(0, 1.63, 6.66);
  bodyGroup.add(nozzleOuter);

  const nozzleLipGeo = trackGeo(new THREE.TorusGeometry(0.49, 0.06, 8, 18));
  const nozzleLip = new THREE.Mesh(nozzleLipGeo, darkMetalMat);
  nozzleLip.position.set(0, 1.63, 7.1);
  bodyGroup.add(nozzleLip);

  const burnerCoreMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xff7b24,
      transparent: true,
      opacity: 0.15,
    })
  );
  const burnerCore = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(0.44, 16)), burnerCoreMat);
  burnerCore.position.set(0, 1.63, 6.82);
  bodyGroup.add(burnerCore);

  // Dynamic Additive Afterburner Plumes
  const flameTex = createAfterburnerFlameTexture();
  textures.push(flameTex);

  const flameOuterGeo = trackGeo(new THREE.ConeGeometry(0.46, 1.0, 14, 1, true));
  flameOuterGeo.translate(0, -0.5, 0);
  flameOuterGeo.rotateX(-Math.PI / 2); // cone tip extends toward +Z
  const flameOuterMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: flameTex,
      color: 0xffa042,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    })
  );
  const afterburnerOuter = new THREE.Mesh(flameOuterGeo, flameOuterMat);
  afterburnerOuter.position.set(0, 1.63, 7.05);
  afterburnerOuter.visible = false;
  bodyGroup.add(afterburnerOuter);

  const flameInnerGeo = trackGeo(new THREE.ConeGeometry(0.24, 1.0, 12, 1, true));
  flameInnerGeo.translate(0, -0.5, 0);
  flameInnerGeo.rotateX(-Math.PI / 2);
  const flameInnerMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: flameTex,
      color: 0xfff8e6,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    })
  );
  const afterburnerInner = new THREE.Mesh(flameInnerGeo, flameInnerMat);
  afterburnerInner.position.set(0, 1.63, 7.05);
  afterburnerInner.visible = false;
  bodyGroup.add(afterburnerInner);

  // Subtle wingtip contrail/vapor ribbons at high speed or tight turns
  const vaporGeo = trackGeo(new THREE.ConeGeometry(0.08, 1.0, 6, 1, true));
  vaporGeo.translate(0, -0.5, 0);
  vaporGeo.rotateX(-Math.PI / 2);
  const vaporMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xe2f1ff,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    })
  );
  const wingtipTrails: THREE.Mesh[] = [];
  for (const side of [-1, 1]) {
    const trail = new THREE.Mesh(vaporGeo, vaporMat);
    trail.position.set(side * 5.04, 1.66, 3.28);
    trail.visible = false;
    bodyGroup.add(trail);
    wingtipTrails.push(trail);
  }

  // === 6. RETRACTABLE TRICYCLE LANDING GEAR (NOSE + LEFT/RIGHT MAIN) ===
  const noseGearPivot = new THREE.Group();
  noseGearPivot.position.set(0, 1.08, -3.52);
  bodyGroup.add(noseGearPivot);

  const noseStrut = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.055, 0.05, 0.88, 8)), oleoChromeMat);
  noseStrut.position.set(0, -0.42, 0);
  noseGearPivot.add(noseStrut);

  const noseTireGeo = trackGeo(new THREE.CylinderGeometry(0.24, 0.24, 0.16, 14));
  noseTireGeo.rotateZ(Math.PI / 2);
  const noseWheel = new THREE.Mesh(noseTireGeo, tireRubberMat);
  noseWheel.position.set(0, -0.84, 0);
  noseGearPivot.add(noseWheel);

  const noseHubGeo = trackGeo(new THREE.CylinderGeometry(0.12, 0.12, 0.18, 10));
  noseHubGeo.rotateZ(Math.PI / 2);
  const noseHub = new THREE.Mesh(noseHubGeo, oleoChromeMat);
  noseHub.position.set(0, -0.84, 0);
  noseGearPivot.add(noseHub);

  const noseDoor = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.32, 0.04, 0.72)), accentMat);
  noseDoor.position.set(0.22, 0.84, -3.55);
  bodyGroup.add(noseDoor);

  const mainGearMounts: Array<{ side: -1 | 1; pivot: THREE.Group; door: THREE.Mesh }> = [];
  for (const side of [-1, 1] as const) {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.72, 1.24, 0.85);
    bodyGroup.add(pivot);

    const strut = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.068, 0.058, 1.05, 8)), oleoChromeMat);
    strut.position.set(side * 0.26, -0.46, 0);
    strut.rotation.z = side * 0.44;
    pivot.add(strut);

    const brace = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.04, 0.04, 0.76, 6)), darkMetalMat);
    brace.position.set(side * 0.12, -0.34, 0.18);
    brace.rotation.z = side * 0.22;
    brace.rotation.x = 0.42;
    pivot.add(brace);

    const mainTireGeo = trackGeo(new THREE.CylinderGeometry(0.33, 0.33, 0.22, 16));
    mainTireGeo.rotateZ(Math.PI / 2);
    const mainWheel = new THREE.Mesh(mainTireGeo, tireRubberMat);
    mainWheel.position.set(side * 0.52, -0.91, 0);
    pivot.add(mainWheel);

    const mainHubGeo = trackGeo(new THREE.CylinderGeometry(0.16, 0.16, 0.24, 12));
    mainHubGeo.rotateZ(Math.PI / 2);
    const mainHub = new THREE.Mesh(mainHubGeo, oleoChromeMat);
    mainHub.position.set(side * 0.52, -0.91, 0);
    pivot.add(mainHub);

    const door = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.42, 0.05, 0.92)), accentMat);
    door.position.set(side * 0.88, 1.04, 0.85);
    bodyGroup.add(door);

    mainGearMounts.push({ side, pivot, door });
  }

  let gearDeployState = 1.0;
  const applyGearPose = (deploy: number) => {
    const t = THREE.MathUtils.clamp(deploy, 0, 1);
    const retract = 1 - t;
    noseGearPivot.visible = t > 0.02;
    noseGearPivot.rotation.x = retract * 1.48;
    noseGearPivot.position.y = 1.08 + retract * 0.24;
    noseDoor.visible = t > 0.02;
    noseDoor.rotation.z = t * 1.38;

    for (const m of mainGearMounts) {
      m.pivot.visible = t > 0.02;
      m.pivot.rotation.z = m.side * -retract * 1.42;
      m.pivot.rotation.x = -retract * 0.85;
      m.pivot.position.y = 1.24 + retract * 0.18;
      m.door.visible = t > 0.02;
      m.door.rotation.z = m.side * -t * 1.38;
    }
  };
  applyGearPose(1.0);

  // === 7. 3-GROUP ANIMATED AVIATION LIGHTS ===
  const jetNavGlowTex = createJetNavGlowTexture();
  textures.push(jetNavGlowTex);

  const navBulbGeo = trackGeo(new THREE.SphereGeometry(0.12, 8, 8));
  const navRedBulb = new THREE.Mesh(navBulbGeo, navRedMat);
  navRedBulb.position.set(-5.04, 1.66, 0.92);
  bodyGroup.add(navRedBulb);

  const navGreenBulb = new THREE.Mesh(navBulbGeo, navGreenMat);
  navGreenBulb.position.set(5.04, 1.66, 0.92);
  bodyGroup.add(navGreenBulb);

  const navRedGlow = new THREE.Sprite(
    trackMat(
      new THREE.SpriteMaterial({
        map: jetNavGlowTex,
        color: 0xff4444,
        transparent: true,
        opacity: 0.45,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    )
  );
  navRedGlow.position.copy(navRedBulb.position);
  bodyGroup.add(navRedGlow);

  const navGreenGlow = new THREE.Sprite(
    trackMat(
      new THREE.SpriteMaterial({
        map: jetNavGlowTex,
        color: 0x22ff66,
        transparent: true,
        opacity: 0.45,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    )
  );
  navGreenGlow.position.copy(navGreenBulb.position);
  bodyGroup.add(navGreenGlow);

  // Tail Fin White Nav Light + Pulsing Red Beacon
  const navTailMesh = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.1, 8, 8)), navTailWhiteMat);
  navTailMesh.position.set(0, 4.74, 6.08);
  bodyGroup.add(navTailMesh);

  const navTailGlow = new THREE.Sprite(
    trackMat(
      new THREE.SpriteMaterial({
        map: jetNavGlowTex,
        color: 0xe6f2ff,
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    )
  );
  navTailGlow.position.copy(navTailMesh.position);
  bodyGroup.add(navTailGlow);

  const redBeaconTop = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.13, 8, 8)), redBeaconMat);
  redBeaconTop.position.set(0, 4.92, 5.45);
  bodyGroup.add(redBeaconTop);

  const redBeaconGlow = new THREE.Sprite(
    trackMat(
      new THREE.SpriteMaterial({
        map: jetNavGlowTex,
        color: 0xff2828,
        transparent: true,
        opacity: 0.75,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    )
  );
  redBeaconGlow.position.copy(redBeaconTop.position);
  bodyGroup.add(redBeaconGlow);

  const redBeaconBelly = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.1, 8, 8)), redBeaconMat);
  redBeaconBelly.position.set(0, 1.02, 2.25);
  bodyGroup.add(redBeaconBelly);

  const redBeaconBellyGlow = new THREE.Sprite(
    trackMat(
      new THREE.SpriteMaterial({
        map: jetNavGlowTex,
        color: 0xff2828,
        transparent: true,
        opacity: 0.65,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    )
  );
  redBeaconBellyGlow.position.copy(redBeaconBelly.position);
  bodyGroup.add(redBeaconBellyGlow);

  // Double-flash white wingtip strobes
  const beaconLightMesh = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.12, 8, 8)), beaconMat);
  beaconLightMesh.position.set(0, 4.92, 5.85);
  bodyGroup.add(beaconLightMesh);

  const beaconGlow = new THREE.Sprite(
    trackMat(
      new THREE.SpriteMaterial({
        map: jetNavGlowTex,
        color: 0xffffff,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    )
  );
  beaconGlow.position.copy(beaconLightMesh.position);
  bodyGroup.add(beaconGlow);

  const strobeGlows: THREE.Sprite[] = [beaconGlow];
  for (const side of [-1, 1]) {
    const sBulb = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.1, 8, 8)), beaconMat);
    sBulb.position.set(side * 4.96, 1.66, 3.16);
    bodyGroup.add(sBulb);

    const sGlow = new THREE.Sprite(
      trackMat(
        new THREE.SpriteMaterial({
          map: jetNavGlowTex,
          color: 0xffffff,
          transparent: true,
          opacity: 0.85,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        })
      )
    );
    sGlow.position.copy(sBulb.position);
    bodyGroup.add(sGlow);
    strobeGlows.push(sGlow);
  }

  // === 8. TAXI / LANDING SPOTLIGHT GIMBAL ===
  const gimbalMountPos = new THREE.Vector3(0, 0.88, -4.15);
  const searchlightGimbal = new THREE.Group();
  searchlightGimbal.position.copy(gimbalMountPos);
  bodyGroup.add(searchlightGimbal);

  const searchBulb = new THREE.Mesh(
    trackGeo(new THREE.SphereGeometry(0.14, 8, 8)),
    searchlightBulbMat
  );
  searchBulb.position.set(0, 0, -0.1);
  searchlightGimbal.add(searchBulb);

  const searchlight = new THREE.SpotLight(0xfffaf0, 0, 560, SEARCHLIGHT_SPOT_ANGLE, 0.25, 0.5);
  searchlight.position.copy(gimbalMountPos);

  const searchlightTarget = new THREE.Object3D();
  searchlightTarget.position.set(0, -16, -42);
  searchlight.target = searchlightTarget;

  const coneGeo = trackGeo(new THREE.ConeGeometry(1, 1, 20, 1, true));
  coneGeo.translate(0, -0.5, 0);
  coneGeo.rotateX(-Math.PI / 2);
  const coneMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xfff3c4,
      transparent: true,
      opacity: 0.12,
      depthWrite: false,
      side: THREE.FrontSide,
      blending: THREE.AdditiveBlending,
    })
  );
  const searchlightCone = new THREE.Mesh(coneGeo, coneMat);
  searchlightCone.visible = false;
  searchlightCone.frustumCulled = false;

  // === 9. GROUND CONTACT MARKER & COMPATIBILITY STUBS ===
  const markerTex = createLandingMarkerTexture(maxAnisotropy);
  textures.push(markerTex);
  const landingMarkerMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: markerTex,
      color: 0xffffff,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    })
  );
  const landingMarker = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(9.6, 9.6)), landingMarkerMat);
  landingMarker.rotation.x = -Math.PI / 2;
  landingMarker.renderOrder = 6;

  // Compatibility stub groups/meshes so HelicopterEngine interface stays 100% safe without extra branches
  const mainRotorGroup = new THREE.Group();
  mainRotorGroup.visible = false;
  const tailRotorGroup = new THREE.Group();
  tailRotorGroup.visible = false;
  const stubGeo = trackGeo(new THREE.BufferGeometry());
  const stubMat = trackMat(new THREE.MeshBasicMaterial({ visible: false }));
  const mainRotorBlur = new THREE.Mesh(stubGeo, stubMat);
  mainRotorBlur.visible = false;
  const tailRotorBlur = new THREE.Mesh(stubGeo, stubMat);
  tailRotorBlur.visible = false;
  const bucketPivot = new THREE.Group();
  bucketPivot.visible = false;
  const bucketWaterMesh = new THREE.Mesh(stubGeo, stubMat);
  bucketWaterMesh.visible = false;
  const bucketNozzleAnchor = new THREE.Object3D();
  const bellyNozzleAnchor = new THREE.Object3D();
  bellyNozzleAnchor.position.set(0, 0.9, 0.2);

  // Batch static sub-meshes by material
  const cockpitExternalGroup = new THREE.Group();
  bodyGroup.add(cockpitExternalGroup);
  for (let i = 0; i < cockpitHideOnFirstPerson.length; i++) {
    cockpitExternalGroup.add(cockpitHideOnFirstPerson[i]);
  }
  const noShadows = new Set<THREE.Material>();
  mergeStaticGroupByMaterial(cockpitExternalGroup, new Set(), trackGeo, noShadows);
  mergeStaticGroupByMaterial(cockpitDashGroup, new Set(), trackGeo, noShadows);
  mergeStaticGroupByMaterial(noseGearPivot, new Set(), trackGeo, noShadows);
  for (const m of mainGearMounts) {
    mergeStaticGroupByMaterial(m.pivot, new Set(), trackGeo, noShadows);
  }

  const bodyExcludes = new Set<THREE.Object3D>([
    cockpitExternalGroup,
    cockpitDashGroup,
    noseGearPivot,
    noseDoor,
    searchlightGimbal,
    beaconLightMesh,
    afterburnerOuter,
    afterburnerInner,
    burnerCore,
    ...wingtipTrails,
    ...mainGearMounts.map((m) => m.pivot),
    ...mainGearMounts.map((m) => m.door),
  ]);
  mergeStaticGroupByMaterial(
    bodyGroup,
    bodyExcludes,
    trackGeo,
    new Set<THREE.Material>([primaryMat, secondaryMat])
  );

  let plumePhase = 0;

  return {
    helicopterId: 'falcon',
    hasIntegratedTank: false,
    root,
    bodyGroup,
    mainRotorGroup,
    mainRotorBlur,
    tailRotorGroup,
    tailRotorBlur,
    beaconLightMesh,
    beaconMat,
    beaconGlow,
    navRedMat,
    navGreenMat,
    navTailWhiteMat,
    navRedGlow,
    navGreenGlow,
    navTailGlow,
    redBeaconMat,
    redBeaconGlow,
    redBeaconBellyGlow,
    strobeMat: beaconMat,
    strobeGlows,
    searchlightGimbal,
    searchlight,
    searchlightTarget,
    searchlightCone,
    searchlightBulbMat,
    landingMarker,
    landingMarkerMat,
    bucketPivot,
    bucketWaterMesh,
    bucketNozzleAnchor,
    bellyNozzleAnchor,
    cockpitCamLocalPos,
    updateLandingGear: (dt: number, deployTarget: number) => {
      const next =
        dt <= 0
          ? THREE.MathUtils.clamp(deployTarget, 0, 1)
          : THREE.MathUtils.damp(gearDeployState, deployTarget, 3.2, dt);
      if (Math.abs(next - gearDeployState) > 0.0005 || dt <= 0) {
        gearDeployState = next;
        applyGearPose(gearDeployState);
      }
    },
    updateJetEffects: (
      dt: number,
      throttle: number,
      afterburner: number,
      airspeed: number,
      rollAngle: number
    ) => {
      plumePhase += dt * 38;
      const flicker = 0.92 + Math.sin(plumePhase) * 0.06 + Math.cos(plumePhase * 1.7) * 0.04;
      const burnStrength = THREE.MathUtils.clamp(throttle * 0.48 + afterburner * 0.95, 0, 1.35);

      burnerCoreMat.opacity = THREE.MathUtils.clamp(0.15 + throttle * 0.55 + afterburner * 0.35, 0.1, 0.98);
      if (burnStrength > 0.08) {
        const lenOuter = (1.1 + burnStrength * 3.85) * flicker;
        const radOuter = 0.72 + burnStrength * 0.36;
        afterburnerOuter.visible = true;
        afterburnerOuter.scale.set(radOuter, radOuter, lenOuter);
        flameOuterMat.opacity = THREE.MathUtils.clamp(0.16 + afterburner * 0.68 + throttle * 0.2, 0, 0.9);

        const lenInner = (0.7 + burnStrength * 2.4) * flicker;
        const radInner = 0.65 + afterburner * 0.45;
        afterburnerInner.visible = afterburner > 0.08 || throttle > 0.45;
        afterburnerInner.scale.set(radInner, radInner, lenInner);
        flameInnerMat.opacity = THREE.MathUtils.clamp(0.2 + afterburner * 0.75, 0, 0.95);
      } else {
        afterburnerOuter.visible = false;
        afterburnerInner.visible = false;
      }

      // Wingtip contrail ribbons during high speed (> 75 m/s) or high-bank maneuvers
      const speedTrail = THREE.MathUtils.smoothstep(airspeed, 72, 165);
      const bankBoost = Math.min(1, Math.abs(rollAngle) / 0.85) * THREE.MathUtils.smoothstep(airspeed, 48, 100);
      const trailAlpha = THREE.MathUtils.clamp(Math.max(speedTrail * 0.36, bankBoost * 0.48), 0, 0.52);
      vaporMat.opacity = trailAlpha;
      const trailLen = 3.2 + speedTrail * 8.5 + bankBoost * 4.5;
      for (let i = 0; i < wingtipTrails.length; i++) {
        wingtipTrails[i].visible = trailAlpha > 0.03;
        wingtipTrails[i].scale.set(1.0, 1.0, trailLen);
      }
    },
    applyLivery: (primaryHex, secondaryHex, accentHex) => {
      primaryMat.color.setHex(primaryHex ?? DEFAULT_PRIMARY);
      secondaryMat.color.setHex(secondaryHex ?? DEFAULT_SECONDARY);
      accentMat.color.setHex(accentHex ?? DEFAULT_ACCENT);
    },
    setCockpitView: (active) => {
      cockpitDashGroup.visible = active;
      cockpitExternalGroup.visible = !active;
    },
    dispose: () => {
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      textures.forEach((t) => t.dispose());
    },
  };
}
