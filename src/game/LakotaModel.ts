import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mergeStaticGroupByMaterial } from './DauphinModel';
import {
  BAMBI_CABLE_LENGTH,
  SEARCHLIGHT_SPOT_ANGLE,
  type HelicopterRig,
} from './HelicopterModel';
import { createLandingMarkerTexture, createRotorBlurTexture } from './ProceduralTextures';

// Planar side-projection bounds for exact Port (-X) / Starboard (+X) symmetry
// Nose points to -Z (-4.08), Tail fin trailing edge points to +Z (+7.78)
const HULL_Z_MIN = -4.15;
const HULL_Z_MAX = 7.90;
const HULL_Y_MIN = 0.55;
const HULL_Y_MAX = 4.05;

interface HullStation {
  z: number;
  yCenter: number;
  halfWidth: number;
  halfHeightTop: number;
  halfHeightBot: number;
  roundness: number;
}

function evalSuperEllipse(
  st: HullStation,
  theta: number,
  out: THREE.Vector3
): THREE.Vector3 {
  // theta = 0 is top (+Y), PI/2 is starboard (+X), PI is bottom (-Y), 3PI/2 is port (-X)
  const sinT = Math.sin(theta);
  const cosT = Math.cos(theta);
  const exp = 2 / Math.max(1.75, st.roundness);
  const sx = Math.sign(sinT) * Math.pow(Math.abs(sinT), exp);
  const sy = Math.sign(cosT) * Math.pow(Math.abs(cosT), exp);

  const x = sx * st.halfWidth;
  const h = sy >= 0 ? st.halfHeightTop : st.halfHeightBot;
  const y = st.yCenter + sy * h;
  return out.set(x, y, st.z);
}

function projectSideUV(z: number, y: number, side: 'starboard' | 'port'): [number, number] {
  const tz = THREE.MathUtils.clamp((z - HULL_Z_MIN) / (HULL_Z_MAX - HULL_Z_MIN), 0, 1);
  const u = side === 'starboard' ? 1 - tz : tz;
  const v = THREE.MathUtils.clamp((y - HULL_Y_MIN) / (HULL_Y_MAX - HULL_Y_MIN), 0, 1);
  return [u, v];
}

function buildHalfLoftGeometry(
  stations: HullStation[],
  side: 'starboard' | 'port',
  arcSteps = 22,
  capFront = true,
  capBack = true
): THREE.BufferGeometry {
  const numStations = stations.length;
  const ringVerts = arcSteps + 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const tmp = new THREE.Vector3();

  const thetaStart = side === 'starboard' ? 0 : Math.PI;
  const thetaEnd = side === 'starboard' ? Math.PI : Math.PI * 2;

  for (let s = 0; s < numStations; s++) {
    const st = stations[s];
    for (let r = 0; r <= arcSteps; r++) {
      const f = r / arcSteps;
      const theta = THREE.MathUtils.lerp(thetaStart, thetaEnd, f);
      evalSuperEllipse(st, theta, tmp);
      positions.push(tmp.x, tmp.y, tmp.z);
      const [u, v] = projectSideUV(tmp.z, tmp.y, side);
      uvs.push(u, v);
    }
  }

  for (let s = 0; s < numStations - 1; s++) {
    for (let r = 0; r < arcSteps; r++) {
      const a = s * ringVerts + r;
      const b = a + 1;
      const c = (s + 1) * ringVerts + r;
      const d = c + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  if (capFront) {
    const st = stations[0];
    const centerIdx = positions.length / 3;
    positions.push(0, st.yCenter, st.z);
    const [cu, cv] = projectSideUV(st.z, st.yCenter, side);
    uvs.push(cu, cv);
    for (let r = 0; r < arcSteps; r++) {
      indices.push(centerIdx, r, r + 1);
    }
  }

  if (capBack) {
    const st = stations[numStations - 1];
    const base = (numStations - 1) * ringVerts;
    const centerIdx = positions.length / 3;
    positions.push(0, st.yCenter, st.z);
    const [cu, cv] = projectSideUV(st.z, st.yCenter, side);
    uvs.push(cu, cv);
    for (let r = 0; r < arcSteps; r++) {
      indices.push(centerIdx, base + r + 1, base + r);
    }
  }

  const rawGeo = new THREE.BufferGeometry();
  rawGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  rawGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  rawGeo.setIndex(indices);

  const welded = mergeVertices(rawGeo, 1e-4);
  rawGeo.dispose();
  welded.computeVertexNormals();
  return welded;
}

function buildProfileSidePart(
  shapeZPoints: Array<[number, number]>,
  halfThicknessAtZ: (z: number, y: number) => number,
  side: 'starboard' | 'port',
  bevelSteps = 4
): THREE.BufferGeometry {
  let cz = 0;
  let cy = 0;
  for (const [pz, py] of shapeZPoints) {
    cz += pz;
    cy += py;
  }
  cz /= shapeZPoints.length;
  cy /= shapeZPoints.length;

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const xSign = side === 'starboard' ? 1 : -1;
  const n = shapeZPoints.length;
  const rings = bevelSteps + 1;

  for (let b = 0; b < rings; b++) {
    const t = b / (rings - 1);
    const xFrac = Math.sin(t * Math.PI * 0.5);
    const edgeInset = 1 - (1 - Math.cos((1 - t) * Math.PI * 0.5)) * 0.08;
    const scaleOut = THREE.MathUtils.lerp(1.0, edgeInset, t > 0.15 ? 1 : t / 0.15);

    for (let i = 0; i < n; i++) {
      const [pz, py] = shapeZPoints[i];
      const z = cz + (pz - cz) * scaleOut;
      const y = cy + (py - cy) * scaleOut;
      const hw = halfThicknessAtZ(z, y);
      const x = xSign * hw * xFrac;
      positions.push(x, y, z);
      const [u, v] = projectSideUV(z, y, side);
      uvs.push(u, v);
    }
  }

  for (let b = 0; b < rings - 1; b++) {
    const r0 = b * n;
    const r1 = (b + 1) * n;
    for (let i = 0; i < n; i++) {
      const iNext = (i + 1) % n;
      const a = r0 + i;
      const bIdx = r0 + iNext;
      const c = r1 + i;
      const d = r1 + iNext;
      if (side === 'starboard') {
        indices.push(a, bIdx, c);
        indices.push(bIdx, d, c);
      } else {
        indices.push(a, c, bIdx);
        indices.push(bIdx, c, d);
      }
    }
  }

  const outerRingStart = (rings - 1) * n;
  const centerIdx = positions.length / 3;
  const centerHw = halfThicknessAtZ(cz, cy);
  positions.push(xSign * centerHw * 1.02, cy, cz);
  const [cu, cv] = projectSideUV(cz, cy, side);
  uvs.push(cu, cv);
  for (let i = 0; i < n; i++) {
    const iNext = (i + 1) % n;
    if (side === 'starboard') {
      indices.push(centerIdx, outerRingStart + i, outerRingStart + iNext);
    } else {
      indices.push(centerIdx, outerRingStart + iNext, outerRingStart + i);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Shared glazed cabin window polygons in (z, y) coordinates so albedo color,
 * per-pixel roughness, and metalness maps align perfectly with zero seams or z-fighting.
 */
const LAKOTA_WINDOWS: Array<{
  pts: Array<[number, number]>;
  isWindshield?: boolean;
  isChin?: boolean;
  reflectionOffset?: number;
}> = [
  // Front panoramic curved wrap-around windshield (wraps seamlessly across rounded nose!)
  {
    isWindshield: true,
    reflectionOffset: -42,
    pts: [
      [-4.02, 1.40],
      [-3.82, 1.72],
      [-3.52, 1.98],
      [-3.12, 2.16],
      [-2.92, 2.16],
      [-2.92, 1.50],
      [-3.48, 1.40],
      [-3.90, 1.32],
    ],
  },
  // Lower front chin observation window (subtle compact glass beneath nose eyebrow)
  {
    isChin: true,
    reflectionOffset: -18,
    pts: [
      [-3.80, 1.24],
      [-3.28, 1.26],
      [-3.24, 1.00],
      [-3.72, 1.02],
    ],
  },
  // Pilot/Copilot door main rectangular window
  {
    reflectionOffset: -36,
    pts: [
      [-2.78, 2.06],
      [-1.42, 2.06],
      [-1.42, 1.50],
      [-2.76, 1.50],
    ],
  },
  // Sliding cabin door middle rectangular window
  {
    reflectionOffset: -26,
    pts: [
      [-1.12, 2.04],
      [-0.10, 2.04],
      [-0.10, 1.54],
      [-1.12, 1.54],
    ],
  },
  // Rear aft cabin trapezoidal window (matching UH-72A reference silhouette)
  {
    reflectionOffset: -22,
    pts: [
      [0.16, 2.04],
      [1.04, 2.04],
      [0.86, 1.56],
      [0.16, 1.56],
    ],
  },
];

function drawWindowPath(
  ctx: CanvasRenderingContext2D,
  pts: Array<[number, number]>,
  pxZ: (z: number) => number,
  pyY: (y: number) => number
): void {
  ctx.beginPath();
  for (let i = 0; i < pts.length; i++) {
    const [z, y] = pts[i];
    if (i === 0) ctx.moveTo(pxZ(z), pyY(y));
    else ctx.lineTo(pxZ(z), pyY(y));
  }
  ctx.closePath();
}

/**
 * Generates aligned linear PBR roughness & metalness maps so the fuselage stays
 * medium matte military graphite (roughness 0.65, metalness 0.25) while the curved
 * panoramic windshield and side windows shine smoothly like aircraft glass.
 */
function createLakotaPbrMaps(
  side: 'starboard' | 'port',
  maxAnisotropy: number
): { roughnessMap: THREE.CanvasTexture; metalnessMap: THREE.CanvasTexture } {
  const W = 1024;
  const H = 512;
  const pxZ = (z: number): number => {
    const [u] = projectSideUV(z, HULL_Y_MIN, side);
    return u * W;
  };
  const pyY = (y: number): number => {
    const [, v] = projectSideUV(0, y, side);
    return (1 - v) * H;
  };

  // Roughness: fuselage 0.65 (166), glass 0.08 (20)
  const rCanvas = document.createElement('canvas');
  rCanvas.width = W;
  rCanvas.height = H;
  const rCtx = rCanvas.getContext('2d')!;
  rCtx.fillStyle = 'rgb(166,166,166)';
  rCtx.fillRect(0, 0, W, H);
  for (const win of LAKOTA_WINDOWS) {
    drawWindowPath(rCtx, win.pts, pxZ, pyY);
    rCtx.fillStyle = 'rgb(20,20,20)';
    rCtx.fill();
  }

  // Metalness: fuselage 0.25 (64), reflective tinted aircraft glass 0.56 (143)
  const mCanvas = document.createElement('canvas');
  mCanvas.width = W;
  mCanvas.height = H;
  const mCtx = mCanvas.getContext('2d')!;
  mCtx.fillStyle = 'rgb(64,64,64)';
  mCtx.fillRect(0, 0, W, H);
  for (const win of LAKOTA_WINDOWS) {
    drawWindowPath(mCtx, win.pts, pxZ, pyY);
    mCtx.fillStyle = 'rgb(143,143,143)';
    mCtx.fill();
  }

  const roughnessMap = new THREE.CanvasTexture(rCanvas);
  roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.anisotropy = Math.min(8, Math.max(1, maxAnisotropy));
  roughnessMap.needsUpdate = true;

  const metalnessMap = new THREE.CanvasTexture(mCanvas);
  metalnessMap.colorSpace = THREE.NoColorSpace;
  metalnessMap.anisotropy = Math.min(8, Math.max(1, maxAnisotropy));
  metalnessMap.needsUpdate = true;

  return { roughnessMap, metalnessMap };
}

/**
 * Draws a crisp, bold, filled U.S. Army Cavalry crossed-sabers emblem
 * with dark outer contrast border so it reads clearly on both flanks.
 */
function drawCrossedSabersEmblem(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  const drawSingleSaberShape = () => {
    ctx.beginPath();
    // Curved tapered saber blade body (tip to guard)
    ctx.moveTo(58, -8);
    ctx.quadraticCurveTo(10, -2, -32, 9);
    ctx.lineTo(-34, 1);
    ctx.quadraticCurveTo(8, -11, 56, -11);
    ctx.closePath();
  };

  // Pass 1: Thick dark charcoal backing outline for sharp silhouette separation
  for (const sSign of [-1, 1]) {
    ctx.save();
    ctx.rotate(sSign * 0.34);
    drawSingleSaberShape();
    ctx.strokeStyle = '#181b1a';
    ctx.lineWidth = 8.5;
    ctx.stroke();

    // Hilt & basket guard backing
    ctx.beginPath();
    ctx.moveTo(-34, -8);
    ctx.lineTo(-32, 16);
    ctx.lineTo(-56, 12);
    ctx.lineTo(-56, 2);
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
  }

  // Pass 2: Bright filled U.S. Army yellow blades + warm gold bevel highlights
  for (const sSign of [-1, 1]) {
    ctx.save();
    ctx.rotate(sSign * 0.34);

    // Filled blade
    drawSingleSaberShape();
    const bladeGrad = ctx.createLinearGradient(-34, -12, 58, 8);
    bladeGrad.addColorStop(0, '#facc15');
    bladeGrad.addColorStop(0.55, '#fde047');
    bladeGrad.addColorStop(1, '#f59e0b');
    ctx.fillStyle = bladeGrad;
    ctx.fill();
    ctx.strokeStyle = '#713f12';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // Crisp fuller highlight streak along spine
    ctx.beginPath();
    ctx.moveTo(-26, 4);
    ctx.quadraticCurveTo(10, -5, 48, -9);
    ctx.strokeStyle = '#fef9c3';
    ctx.lineWidth = 2.0;
    ctx.stroke();

    // Crossguard + curved knuckle bow + pommel
    ctx.fillStyle = '#eab308';
    ctx.strokeStyle = '#713f12';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.roundRect(-36, -6, 7, 20, 3);
    ctx.fill();
    ctx.stroke();

    // Grip handle
    ctx.fillStyle = '#facc15';
    ctx.beginPath();
    ctx.roundRect(-55, 2, 20, 7, 3);
    ctx.fill();
    ctx.stroke();

    // Curved knuckle bow guard
    ctx.strokeStyle = '#facc15';
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(-34, 13);
    ctx.quadraticCurveTo(-46, 20, -55, 9);
    ctx.stroke();

    // Pommel cap
    ctx.fillStyle = '#fde047';
    ctx.beginPath();
    ctx.arc(-56, 5.5, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#713f12';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    ctx.restore();
  }

  ctx.restore();
}

/**
 * Draws the matte medium military graphite UH-72A Lakota livery symmetrically for Port (-X)
 * and Starboard (+X), keeping U.S. ARMY readable left-to-right on both sides and rendering
 * smooth #9AB0C0 reflective windows, doors, bold crossed cavalry sabers, red battalion crest,
 * and red/white vertical fin shield identically.
 */
function createLakotaLiveryTexture(
  side: 'starboard' | 'port',
  maxAnisotropy: number
): THREE.CanvasTexture {
  const W = 2048;
  const H = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  const pxZ = (z: number): number => {
    const [u] = projectSideUV(z, HULL_Y_MIN, side);
    return u * W;
  };
  const pyY = (y: number): number => {
    const [, v] = projectSideUV(0, y, side);
    return (1 - v) * H;
  };
  const dir = side === 'starboard' ? 1 : -1; // +1 means nose (-Z) is to the right

  // 1. Medium Matte Military Graphite Base (#525654 / #4B4F4D) so volume & sunlit curves pop clearly
  const baseGrad = ctx.createLinearGradient(0, pyY(3.45), 0, pyY(0.68));
  baseGrad.addColorStop(0.0, '#626764');
  baseGrad.addColorStop(0.38, '#555957');
  baseGrad.addColorStop(0.72, '#4b4f4d');
  baseGrad.addColorStop(1.0, '#3e4240');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, W, H);

  // Subtle dorsal/engine cowling tonal accent panel for authentic sculpted contrast
  ctx.fillStyle = 'rgba(28, 31, 30, 0.16)';
  const cowlLeft = Math.min(pxZ(-1.65), pxZ(2.15));
  ctx.fillRect(cowlLeft, pyY(2.96), Math.abs(pxZ(2.15) - pxZ(-1.65)), pyY(2.28) - pyY(2.96));

  // Subtle matte panel seams, door outlines & sliding door track rail (identical both sides)
  ctx.strokeStyle = 'rgba(22, 25, 24, 0.56)';
  ctx.lineWidth = 3.2;

  // Pilot door outline (z = -2.86 to -1.32)
  const pilotLeft = Math.min(pxZ(-2.86), pxZ(-1.32));
  const pilotW = Math.abs(pxZ(-1.32) - pxZ(-2.86));
  ctx.beginPath();
  ctx.roundRect(pilotLeft, pyY(2.10), pilotW, pyY(0.95) - pyY(2.10), 12);
  ctx.stroke();

  // Rear sliding cabin door outline (z = -1.22 to +0.62)
  const slideLeft = Math.min(pxZ(-1.22), pxZ(0.62));
  const slideW = Math.abs(pxZ(0.62) - pxZ(-1.22));
  ctx.beginPath();
  ctx.roundRect(slideLeft, pyY(2.10), slideW, pyY(0.95) - pyY(2.10), 8);
  ctx.stroke();

  // Raised sliding door guide rail along mid-aft flank
  ctx.fillStyle = '#333735';
  const railLeft = Math.min(pxZ(-0.2), pxZ(1.98));
  ctx.fillRect(railLeft, pyY(1.48), Math.abs(pxZ(1.98) - pxZ(-0.2)), 10);
  ctx.strokeStyle = 'rgba(130, 138, 134, 0.35)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(railLeft, pyY(1.48), Math.abs(pxZ(1.98) - pxZ(-0.2)), 10);

  // Subtle door handles
  ctx.fillStyle = '#202422';
  ctx.fillRect(pxZ(-1.52) - 10, pyY(1.42), 20, 7);
  ctx.fillRect(pxZ(-1.04) - 10, pyY(1.42), 20, 7);

  // Tailboom panel lines
  ctx.strokeStyle = 'rgba(24, 27, 26, 0.42)';
  ctx.lineWidth = 2;
  for (const sz of [2.6, 3.6, 5.1, 6.2]) {
    ctx.beginPath();
    ctx.moveTo(pxZ(sz), pyY(2.40));
    ctx.lineTo(pxZ(sz), pyY(1.86));
    ctx.stroke();
  }

  // Turbine cooling vent louvers on upper engine cowling
  ctx.fillStyle = '#2a2e2d';
  const ventLeft = Math.min(pxZ(-0.55), pxZ(0.32));
  const ventW = Math.abs(pxZ(0.32) - pxZ(-0.55));
  ctx.beginPath();
  ctx.roundRect(ventLeft, pyY(2.68), ventW, pyY(2.44) - pyY(2.68), 6);
  ctx.fill();

  // 2. Smooth Curved Glazed Cabin Windows (#9AB0C0 sky-tinted glass with subtle interior depth)
  for (const win of LAKOTA_WINDOWS) {
    ctx.save();
    drawWindowPath(ctx, win.pts, pxZ, pyY);

    // Sleek dark graphite rubber gasket bezel
    ctx.strokeStyle = '#222625';
    ctx.lineWidth = win.isWindshield ? 10 : 8;
    ctx.lineJoin = 'round';
    ctx.stroke();

    const minY = Math.min(...win.pts.map(([, y]) => pyY(y)));
    const maxY = Math.max(...win.pts.map(([, y]) => pyY(y)));
    const avgX = win.pts.reduce((acc, [z]) => acc + pxZ(z), 0) / win.pts.length;

    // Light blue-gray reflective sky tint (#9AB0C0) with subtle cabin translucency read
    const glassGrad = ctx.createLinearGradient(0, minY, 0, maxY);
    if (win.isWindshield) {
      glassGrad.addColorStop(0.0, '#cfe0eb');
      glassGrad.addColorStop(0.28, '#9ab0c0');
      glassGrad.addColorStop(0.62, '#698193');
      glassGrad.addColorStop(1.0, '#3a4d5c');
    } else if (win.isChin) {
      glassGrad.addColorStop(0.0, '#9ab0c0');
      glassGrad.addColorStop(0.55, '#597080');
      glassGrad.addColorStop(1.0, '#2c3c48');
    } else {
      glassGrad.addColorStop(0.0, '#c2d4e1');
      glassGrad.addColorStop(0.32, '#9ab0c0');
      glassGrad.addColorStop(0.70, '#5e7688');
      glassGrad.addColorStop(1.0, '#31424f');
    }
    ctx.fillStyle = glassGrad;
    ctx.fill();

    // Subtle interior cabin silhouettes + diagonal specular sky reflection
    ctx.clip();
    if (!win.isChin) {
      // Soft dark cabin interior seat/headrest read so glass feels subtly translucent
      ctx.fillStyle = 'rgba(20, 29, 38, 0.34)';
      ctx.fillRect(avgX - 110, maxY - (maxY - minY) * 0.44, 220, (maxY - minY) * 0.5);
    }

    // Crisp angled sky reflection band
    ctx.save();
    ctx.translate(avgX + (win.reflectionOffset ?? -24), minY + (maxY - minY) * 0.5);
    ctx.rotate(dir * 0.32);
    const reflGrad = ctx.createLinearGradient(-40, 0, 40, 0);
    reflGrad.addColorStop(0, 'rgba(235, 245, 252, 0.0)');
    reflGrad.addColorStop(0.45, 'rgba(235, 245, 252, 0.38)');
    reflGrad.addColorStop(0.65, 'rgba(235, 245, 252, 0.14)');
    reflGrad.addColorStop(1, 'rgba(235, 245, 252, 0.0)');
    ctx.fillStyle = reflGrad;
    ctx.fillRect(-44, -(maxY - minY), 88, (maxY - minY) * 2);
    ctx.restore();

    // Thin inner bezel rim highlight
    drawWindowPath(ctx, win.pts, pxZ, pyY);
    ctx.strokeStyle = 'rgba(220, 234, 244, 0.32)';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    ctx.restore();
  }

  // 3. INSIGNIA 1: Bold Filled Yellow Crossed Cavalry Sabers (forward lower flank, BOTH sides)
  drawCrossedSabersEmblem(ctx, pxZ(-2.36), pyY(1.24));

  // 4. INSIGNIA 2: Crisp Circular Red/Dark Battalion Crest (center side fuselage, BOTH sides)
  const crestX = pxZ(-0.62);
  const crestY = pyY(1.28);
  ctx.save();
  ctx.fillStyle = '#181b1a';
  ctx.beginPath();
  ctx.arc(crestX, crestY, 19, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#991b1b';
  ctx.beginPath();
  ctx.arc(crestX, crestY, 15, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#dc2626';
  ctx.beginPath();
  ctx.arc(crestX, crestY, 9, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#f8fafc';
  ctx.beginPath();
  ctx.arc(crestX, crestY, 3.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // 5. INSIGNIA 3: Crisp High-Contrast Dark "U.S. ARMY" along Tail Boom (BOTH sides, unmirrored!)
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '800 34px "Arial Narrow", "Helvetica Neue", sans-serif';
  ctx.strokeStyle = 'rgba(130, 138, 134, 0.25)';
  ctx.lineWidth = 2;
  ctx.strokeText('U.S. ARMY', pxZ(4.42), pyY(2.14));
  ctx.fillStyle = '#141716';
  ctx.fillText('U.S. ARMY', pxZ(4.42), pyY(2.14));
  ctx.restore();

  // 6. INSIGNIA 4: Bold Red & White Triangular Shield/Emblem on Swept Vertical Tail Fin (BOTH sides)
  ctx.save();
  const finShieldX = pxZ(6.88);
  const finShieldY = pyY(3.14);
  ctx.translate(finShieldX, finShieldY);
  // Outer shield outline
  ctx.beginPath();
  ctx.moveTo(dir * -26, -28);
  ctx.lineTo(dir * 28, -28);
  ctx.lineTo(dir * 23, 7);
  ctx.lineTo(0, 32);
  ctx.lineTo(dir * -21, 7);
  ctx.closePath();
  ctx.fillStyle = '#c81e1e';
  ctx.fill();
  ctx.strokeStyle = '#121514';
  ctx.lineWidth = 4;
  ctx.stroke();

  // Diagonal crisp white lower-half triangle matching reference badge
  ctx.beginPath();
  ctx.moveTo(dir * 23, 7);
  ctx.lineTo(0, 32);
  ctx.lineTo(dir * -17, 11);
  ctx.lineTo(dir * 13, -11);
  ctx.closePath();
  ctx.fillStyle = '#f8fafc';
  ctx.fill();
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, Math.max(1, maxAnisotropy));
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates high-visibility orange & white striped tips on the 2-blade tail rotor
 * (matches the reference photo's prominent orange-and-white tail rotor blades).
 */
function createTailRotorBladeTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const W = 512;
  const H = 64;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  // Matte graphite blade body
  ctx.fillStyle = '#373c3a';
  ctx.fillRect(0, 0, W, H);

  // Symmetrical tip stripes at BOTH ends (0..115 and W-115..W) for a 2-blade beam
  const drawTipStripes = (fromLeft: boolean) => {
    const start = fromLeft ? 0 : W - 135;
    // Orange tip
    ctx.fillStyle = '#ea580c';
    ctx.fillRect(fromLeft ? 0 : W - 52, 0, 52, H);
    // Crisp white band
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(fromLeft ? 52 : W - 94, 0, 42, H);
    // Second orange warning band
    ctx.fillStyle = '#ea580c';
    ctx.fillRect(fromLeft ? 94 : start, 0, 41, H);
  };
  drawTipStripes(true);
  drawTipStripes(false);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, Math.max(1, maxAnisotropy));
  tex.needsUpdate = true;
  return tex;
}

function createTailRotorBlurTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const cx = size / 2;

  // Inner dark rotor disc
  const grad = ctx.createRadialGradient(cx, cx, 8, cx, cx, cx);
  grad.addColorStop(0.0, 'rgba(35, 38, 42, 0.12)');
  grad.addColorStop(0.62, 'rgba(40, 44, 48, 0.35)');
  grad.addColorStop(0.74, 'rgba(234, 88, 12, 0.65)');
  grad.addColorStop(0.84, 'rgba(248, 250, 252, 0.72)');
  grad.addColorStop(0.95, 'rgba(234, 88, 12, 0.78)');
  grad.addColorStop(1.0, 'rgba(234, 88, 12, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, Math.max(1, maxAnisotropy));
  tex.needsUpdate = true;
  return tex;
}

function createGlowTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 1, size / 2, size / 2, size / 2);
  grad.addColorStop(0.0, 'rgba(255,255,255,1.0)');
  grad.addColorStop(0.32, 'rgba(255,255,255,0.65)');
  grad.addColorStop(1.0, 'rgba(255,255,255,0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Builds the player-pilotable UH-72A Lakota (EC145 tactical utility helicopter)
 * with exact Port/Starboard symmetry, matte dark graphite finish, yellow crossed sabers,
 * red center emblem, U.S. ARMY tailboom text, red/white fin shield, tubular landing skids
 * seated flush at y=0, 4-blade main rotor, high-mounted 2-blade orange/white tail rotor,
 * Bambi Bucket, searchlight, nav/beacon/strobe lights, and unobstructed cockpit camera.
 */
export function createLakotaRig(maxAnisotropy: number): HelicopterRig {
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
  const stbdTex = createLakotaLiveryTexture('starboard', maxAnisotropy);
  const portTex = createLakotaLiveryTexture('port', maxAnisotropy);
  const stbdPbr = createLakotaPbrMaps('starboard', maxAnisotropy);
  const portPbr = createLakotaPbrMaps('port', maxAnisotropy);
  const tailBladeTex = createTailRotorBladeTexture(maxAnisotropy);
  const tailBlurTex = createTailRotorBlurTexture(maxAnisotropy);
  const mainBlurTex = createRotorBlurTexture(maxAnisotropy);
  const markerTex = createLandingMarkerTexture(maxAnisotropy);
  const glowTex = createGlowTexture();
  textures.push(
    stbdTex,
    portTex,
    stbdPbr.roughnessMap,
    stbdPbr.metalnessMap,
    portPbr.roughnessMap,
    portPbr.metalnessMap,
    tailBladeTex,
    tailBlurTex,
    mainBlurTex,
    markerTex,
    glowTex
  );

  // Per-pixel PBR maps: matte military graphite (#525654, r=0.65, m=0.25) + smooth glossy glass (r=0.08, m=0.56)
  const stbdMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: stbdTex,
      roughness: 1.0,
      roughnessMap: stbdPbr.roughnessMap,
      metalness: 1.0,
      metalnessMap: stbdPbr.metalnessMap,
      envMapIntensity: 0.9,
    })
  );
  const portMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: portTex,
      roughness: 1.0,
      roughnessMap: portPbr.roughnessMap,
      metalness: 1.0,
      metalnessMap: portPbr.metalnessMap,
      envMapIntensity: 0.9,
    })
  );
  const charcoalMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x525654,
      roughness: 0.65,
      metalness: 0.25,
    })
  );
  const darkCharcoalMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x343837,
      roughness: 0.64,
      metalness: 0.28,
    })
  );
  const skidMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x222628,
      roughness: 0.52,
      metalness: 0.46,
    })
  );
  const titaniumMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x626c76,
      roughness: 0.34,
      metalness: 0.78,
    })
  );
  const glassMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x9ab0c0,
      roughness: 0.08,
      metalness: 0.42,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
  );
  const mainBladeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x383c3b,
      roughness: 0.50,
      metalness: 0.28,
    })
  );
  const tailBladeMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: tailBladeTex,
      roughness: 0.46,
      metalness: 0.20,
    })
  );

  // Lights Materials
  const navRedMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xff3b3b,
      emissive: 0xef4444,
      emissiveIntensity: 2.8,
      roughness: 0.15,
    })
  );
  const navGreenMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x22ff66,
      emissive: 0x22c55e,
      emissiveIntensity: 2.8,
      roughness: 0.15,
    })
  );
  const navTailWhiteMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      emissive: 0xe2e8f0,
      emissiveIntensity: 2.4,
      roughness: 0.15,
    })
  );
  const strobeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xffffff,
      emissiveIntensity: 3.5,
      roughness: 0.1,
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
  const searchlightBulbMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x5c6d7a,
      emissive: 0xfff0b3,
      emissiveIntensity: 0,
      roughness: 0.18,
      metalness: 0.55,
    })
  );

  // === 1. EC145 / UH-72A LAKOTA FUSELAGE (COMPACT ROUNDED NOSE + SYMMETRIC PORT/STARBOARD SHELLS) ===
  const cabinStations: HullStation[] = [
    { z: -4.08, yCenter: 1.24, halfWidth: 0.14, halfHeightTop: 0.12, halfHeightBot: 0.11, roundness: 2.0 },
    { z: -3.98, yCenter: 1.26, halfWidth: 0.42, halfHeightTop: 0.28, halfHeightBot: 0.24, roundness: 2.05 },
    { z: -3.80, yCenter: 1.32, halfWidth: 0.68, halfHeightTop: 0.44, halfHeightBot: 0.36, roundness: 2.12 },
    { z: -3.54, yCenter: 1.40, halfWidth: 0.86, halfHeightTop: 0.58, halfHeightBot: 0.48, roundness: 2.20 },
    { z: -3.18, yCenter: 1.46, halfWidth: 0.98, halfHeightTop: 0.72, halfHeightBot: 0.62, roundness: 2.30 },
    { z: -2.72, yCenter: 1.50, halfWidth: 1.04, halfHeightTop: 0.81, halfHeightBot: 0.74, roundness: 2.40 },
    { z: -2.10, yCenter: 1.51, halfWidth: 1.06, halfHeightTop: 0.84, halfHeightBot: 0.80, roundness: 2.46 },
    { z: -1.10, yCenter: 1.51, halfWidth: 1.06, halfHeightTop: 0.84, halfHeightBot: 0.82, roundness: 2.48 },
    { z: 0.15, yCenter: 1.51, halfWidth: 1.05, halfHeightTop: 0.84, halfHeightBot: 0.81, roundness: 2.46 },
    { z: 1.00, yCenter: 1.54, halfWidth: 1.00, halfHeightTop: 0.80, halfHeightBot: 0.74, roundness: 2.40 },
    { z: 1.72, yCenter: 1.66, halfWidth: 0.82, halfHeightTop: 0.68, halfHeightBot: 0.58, roundness: 2.28 },
    { z: 2.28, yCenter: 1.86, halfWidth: 0.54, halfHeightTop: 0.48, halfHeightBot: 0.42, roundness: 2.15 },
    { z: 2.75, yCenter: 2.08, halfWidth: 0.28, halfHeightTop: 0.28, halfHeightBot: 0.26, roundness: 2.02 },
  ];

  for (const side of ['starboard', 'port'] as const) {
    const mat = side === 'starboard' ? stbdMat : portMat;
    bodyGroup.add(new THREE.Mesh(trackGeo(buildHalfLoftGeometry(cabinStations, side, 26, true, true)), mat));
  }

  // === 2. TWIN-TURBINE UPPER COWLING + SIDE EXHAUST NOZZLES ===
  const cowlingStations: HullStation[] = [
    { z: -1.75, yCenter: 2.32, halfWidth: 0.44, halfHeightTop: 0.22, halfHeightBot: 0.14, roundness: 2.1 },
    { z: -1.10, yCenter: 2.46, halfWidth: 0.72, halfHeightTop: 0.38, halfHeightBot: 0.22, roundness: 2.25 },
    { z: 0.15, yCenter: 2.50, halfWidth: 0.76, halfHeightTop: 0.40, halfHeightBot: 0.24, roundness: 2.28 },
    { z: 1.35, yCenter: 2.48, halfWidth: 0.68, halfHeightTop: 0.34, halfHeightBot: 0.22, roundness: 2.2 },
    { z: 2.25, yCenter: 2.32, halfWidth: 0.36, halfHeightTop: 0.22, halfHeightBot: 0.16, roundness: 2.05 },
  ];
  for (const side of ['starboard', 'port'] as const) {
    const mat = side === 'starboard' ? stbdMat : portMat;
    bodyGroup.add(new THREE.Mesh(trackGeo(buildHalfLoftGeometry(cowlingStations, side, 16, true, true)), mat));
  }

  // Symmetric Left & Right Turbine Intake Scoops + Angled Dark Exhaust Pipes
  for (const side of [-1, 1]) {
    // Forward air intake fairing
    const intake = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.16, 0.20, 0.46, 12)),
      darkCharcoalMat
    );
    intake.rotation.x = Math.PI / 2;
    intake.position.set(side * 0.50, 2.54, -1.18);
    bodyGroup.add(intake);

    // Aft angled turbine exhaust nozzle (matches photo's prominent upper-rear circular exhaust)
    const exhaust = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.17, 0.21, 0.56, 14, 1, true)),
      titaniumMat
    );
    exhaust.rotation.x = Math.PI / 2 - 0.18;
    exhaust.rotation.z = side * -0.26;
    exhaust.position.set(side * 0.54, 2.48, 1.88);
    bodyGroup.add(exhaust);

    const exhaustCore = new THREE.Mesh(
      trackGeo(new THREE.CircleGeometry(0.15, 12)),
      skidMat
    );
    exhaustCore.rotation.y = side * -0.26;
    exhaustCore.position.set(side * 0.58, 2.51, 2.06);
    bodyGroup.add(exhaustCore);
  }

  // === 3. ELEVATED TAIL BOOM, HORIZONTAL STAB WITH ENDPLATES & SWEPT VERTICAL FIN ===
  const boomStations: HullStation[] = [
    { z: 2.25, yCenter: 2.12, halfWidth: 0.32, halfHeightTop: 0.28, halfHeightBot: 0.26, roundness: 2.05 },
    { z: 4.50, yCenter: 2.14, halfWidth: 0.24, halfHeightTop: 0.22, halfHeightBot: 0.20, roundness: 2.02 },
    { z: 6.45, yCenter: 2.16, halfWidth: 0.19, halfHeightTop: 0.20, halfHeightBot: 0.18, roundness: 2.0 },
    { z: 7.18, yCenter: 2.18, halfWidth: 0.14, halfHeightTop: 0.16, halfHeightBot: 0.15, roundness: 2.0 },
  ];
  for (const side of ['starboard', 'port'] as const) {
    const mat = side === 'starboard' ? stbdMat : portMat;
    bodyGroup.add(new THREE.Mesh(trackGeo(buildHalfLoftGeometry(boomStations, side, 12, true, true)), mat));
  }

  // Swept Vertical Tail Fin (BOTH Port & Starboard share red/white shield texture!)
  const finProfile: Array<[number, number]> = [
    [6.10, 2.18],
    [6.78, 3.82],
    [7.58, 3.86],
    [7.78, 3.55],
    [7.18, 2.18],
    [6.60, 1.66], // subtle ventral fin strake below tailboom
    [6.35, 1.68],
    [6.02, 2.08],
  ];
  const finHalfWidth = (_z: number, y: number): number => {
    const yNorm = THREE.MathUtils.clamp((y - 2.1) / 1.75, 0, 1);
    return THREE.MathUtils.lerp(0.14, 0.08, yNorm);
  };
  for (const side of ['starboard', 'port'] as const) {
    const mat = side === 'starboard' ? stbdMat : portMat;
    bodyGroup.add(new THREE.Mesh(trackGeo(buildProfileSidePart(finProfile, finHalfWidth, side, 4)), mat));
  }

  // Horizontal Stabilizer on Tail Boom + Symmetric Small Vertical Tip Endplates
  const hStab = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(2.58, 0.08, 0.56)),
    charcoalMat
  );
  hStab.position.set(0, 2.14, 5.75);
  bodyGroup.add(hStab);

  for (const side of [-1, 1]) {
    const endplate = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.055, 0.44, 0.48)),
      charcoalMat
    );
    endplate.position.set(side * 1.29, 2.16, 5.78);
    endplate.rotation.x = -0.14;
    bodyGroup.add(endplate);
  }

  // === 4. FLUSH CURVED WINDSHIELD CENTER MULLION & SLIM WIRE-STRIKE ANTENNAS ===
  // All protruding flat BoxGeometry glass slabs removed — the panoramic curved windshield
  // is integrated directly into the smooth lofted hull with #9AB0C0 reflective PBR glass.
  const cockpitExternalGroup = new THREE.Group();
  bodyGroup.add(cockpitExternalGroup);

  const mullionPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 5; i++) {
    const st = cabinStations[i];
    const p = evalSuperEllipse(st, 0, new THREE.Vector3());
    mullionPts.push(new THREE.Vector3(0, p.y + 0.004, p.z - 0.004));
  }
  const mullionCurve = new THREE.CatmullRomCurve3(mullionPts);
  const centerMullion = new THREE.Mesh(
    trackGeo(new THREE.TubeGeometry(mullionCurve, 16, 0.018, 6, false)),
    darkCharcoalMat
  );
  cockpitExternalGroup.add(centerMullion);

  // Slim UH-72A Upper Brow Antenna + Lower Chin Wire-Strike Cutter (tucked snugly on hull)
  const upperCutter = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.024, 0.28, 0.068)),
    skidMat
  );
  upperCutter.position.set(0, 2.34, -2.76);
  upperCutter.rotation.x = 0.62;
  bodyGroup.add(upperCutter);

  const lowerCutter = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.024, 0.24, 0.068)),
    skidMat
  );
  lowerCutter.position.set(0, 0.87, -3.44);
  lowerCutter.rotation.x = -0.58;
  bodyGroup.add(lowerCutter);

  // Dorsal tactical whip/blade antennas on cabin roof & tailboom
  for (const az of [0.85, 3.95]) {
    const ant = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.024, 0.28, 0.10)),
      skidMat
    );
    ant.position.set(0, az < 2 ? 2.86 : 2.45, az);
    ant.rotation.x = -0.22;
    bodyGroup.add(ant);
  }

  // === 5. TUBULAR LANDING SKIDS (SHORTENED FRONT TIP, FLUSH AT LOCAL Y = 0.00) ===
  const skidTubeR = 0.046;
  const skidCenterY = skidTubeR; // Bottom touches exactly y = 0.00!
  for (const side of [-1, 1]) {
    const skidX = side * 1.04;

    // Main horizontal skid runner (z = -2.56 to +1.34)
    const runner = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(skidTubeR, skidTubeR, 3.90, 12)),
      skidMat
    );
    runner.rotation.x = Math.PI / 2;
    runner.position.set(skidX, skidCenterY, -0.61);
    bodyGroup.add(runner);

    // Compact upturned front ski tip curve (tucked cleanly beneath the rounded nose)
    const tipCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(skidX, skidCenterY, -2.54),
      new THREE.Vector3(skidX, skidCenterY + 0.07, -2.92),
      new THREE.Vector3(skidX, skidCenterY + 0.23, -3.22),
      new THREE.Vector3(skidX, skidCenterY + 0.40, -3.38),
    ]);
    bodyGroup.add(
      new THREE.Mesh(trackGeo(new THREE.TubeGeometry(tipCurve, 12, skidTubeR, 10, false)), skidMat)
    );

    // End cap on rear skid tip
    const aftCap = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(skidTubeR, 8, 8)),
      skidMat
    );
    aftCap.position.set(skidX, skidCenterY, 1.34);
    bodyGroup.add(aftCap);

    // Front & Rear angled vertical support struts up into cabin belly
    for (const strutZ of [-2.02, 0.56]) {
      const strut = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.04, 0.046, 0.84, 10)),
        skidMat
      );
      strut.position.set(skidX - side * 0.14, 0.42, strutZ);
      strut.rotation.z = side * 0.32;
      strut.rotation.x = strutZ < 0 ? 0.12 : -0.10;
      bodyGroup.add(strut);
    }

    // Boarding foot step plate on skid side
    const stepPlate = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.14, 0.03, 1.04)),
      titaniumMat
    );
    stepPlate.position.set(skidX - side * 0.08, 0.36, -0.78);
    bodyGroup.add(stepPlate);
  }

  // Cross-tubes beneath fuselage connecting port & starboard skid struts
  for (const crossZ of [-1.96, 0.52]) {
    const crossTube = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.038, 0.038, 1.68, 10)),
      skidMat
    );
    crossTube.rotation.z = Math.PI / 2;
    crossTube.position.set(0, 0.68, crossZ);
    bodyGroup.add(crossTube);
  }

  // === 6. DISCREET TUCKED NOSE SEARCHLIGHT GIMBAL + SPOTLIGHT + CONE ===
  const gimbalMountPos = new THREE.Vector3(0.28, 0.78, -2.88);
  const searchlightGimbal = new THREE.Group();
  searchlightGimbal.position.copy(gimbalMountPos);
  bodyGroup.add(searchlightGimbal);

  const gimbalBase = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.055, 0.072, 0.08, 10)),
    skidMat
  );
  gimbalBase.position.y = 0.05;
  searchlightGimbal.add(gimbalBase);

  const gimbalHousingGeo = trackGeo(new THREE.CylinderGeometry(0.062, 0.082, 0.15, 12));
  gimbalHousingGeo.rotateX(-Math.PI / 2);
  const gimbalHousing = new THREE.Mesh(gimbalHousingGeo, skidMat);
  gimbalHousing.position.set(0, 0, 0.02);
  searchlightGimbal.add(gimbalHousing);

  const searchBulb = new THREE.Mesh(
    trackGeo(new THREE.SphereGeometry(0.058, 10, 8)),
    searchlightBulbMat
  );
  searchBulb.position.set(0, 0, 0.09);
  searchlightGimbal.add(searchBulb);

  const searchlight = new THREE.SpotLight(0xfffaf0, 0, 520, SEARCHLIGHT_SPOT_ANGLE, 0.25, 0.5);
  searchlight.position.copy(gimbalMountPos);
  const searchlightTarget = new THREE.Object3D();
  searchlightTarget.position.set(0, -18, -32);
  searchlight.target = searchlightTarget;

  const coneGeo = trackGeo(new THREE.ConeGeometry(1, 1, 20, 1, true));
  coneGeo.translate(0, -0.5, 0);
  coneGeo.rotateX(-Math.PI / 2);

  const coneCanvas = document.createElement('canvas');
  coneCanvas.width = 4;
  coneCanvas.height = 64;
  const coneCtx = coneCanvas.getContext('2d');
  if (coneCtx) {
    const grad = coneCtx.createLinearGradient(0, 0, 0, 64);
    grad.addColorStop(0.0, 'rgba(255, 248, 224, 0.95)');
    grad.addColorStop(0.20, 'rgba(255, 244, 212, 0.72)');
    grad.addColorStop(0.60, 'rgba(255, 240, 198, 0.30)');
    grad.addColorStop(1.0, 'rgba(255, 236, 188, 0.0)');
    coneCtx.fillStyle = grad;
    coneCtx.fillRect(0, 0, 4, 64);
  }
  const coneTex = new THREE.CanvasTexture(coneCanvas);
  coneTex.colorSpace = THREE.SRGBColorSpace;
  coneTex.needsUpdate = true;
  textures.push(coneTex);

  const coneMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: coneTex,
      color: 0xfff3c4,
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
      side: THREE.FrontSide,
      blending: THREE.AdditiveBlending,
    })
  );
  const searchlightCone = new THREE.Mesh(coneGeo, coneMat);
  searchlightCone.visible = false;
  searchlightCone.frustumCulled = false;

  // === 7. NAVIGATION LIGHTS, ANTI-COLLISION BEACON & DOUBLE-FLASH STROBES ===
  const addNavLight = (
    x: number,
    y: number,
    z: number,
    bulbMat: THREE.MeshStandardMaterial,
    spriteColor: number,
    spriteScale: number
  ): { bulb: THREE.Mesh; sprite: THREE.Sprite } => {
    const bulb = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.11, 8, 8)), bulbMat);
    bulb.position.set(x, y, z);
    bodyGroup.add(bulb);

    const spriteMat = trackMat(
      new THREE.SpriteMaterial({
        map: glowTex,
        color: spriteColor,
        transparent: true,
        opacity: 0.48,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    const sprite = new THREE.Sprite(spriteMat);
    sprite.position.set(x, y, z);
    sprite.scale.set(spriteScale, spriteScale, 1);
    bodyGroup.add(sprite);
    return { bulb, sprite };
  };

  // Symmetric Port Red & Starboard Green nav lights on horizontal stabilizer endplates
  const navRed = addNavLight(-1.32, 2.24, 5.76, navRedMat, 0xff3b3b, 3.2);
  const navGreen = addNavLight(1.32, 2.24, 5.76, navGreenMat, 0x22ff66, 3.2);
  // White tail nav light at rear fin trailing edge
  const navTail = addNavLight(0, 2.55, 7.36, navTailWhiteMat, 0xe2f2ff, 2.8);

  // Red anti-collision beacons (top of vertical tail fin + belly)
  const redBeaconTop = addNavLight(0, 3.88, 7.22, redBeaconMat, 0xff2828, 3.8);
  const redBeaconBelly = addNavLight(0, 0.68, -0.6, redBeaconMat, 0xff2828, 3.2);

  // Double-flash white strobes (dorsal engine deck + stab tips)
  const strobeTop = addNavLight(0, 2.92, 1.55, strobeMat, 0xffffff, 4.6);
  const strobeGlows: THREE.Sprite[] = [
    strobeTop.sprite,
    addNavLight(-1.32, 2.40, 5.82, strobeMat, 0xffffff, 4.0).sprite,
    addNavLight(1.32, 2.40, 5.82, strobeMat, 0xffffff, 4.0).sprite,
  ];

  // === 8. 4-BLADE MAIN ROTOR + HIGH-MOUNTED 2-BLADE ORANGE/WHITE TAIL ROTOR ===
  const mainMast = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.13, 0.18, 0.46, 10)),
    titaniumMat
  );
  mainMast.position.set(0, 2.86, -0.42);
  bodyGroup.add(mainMast);

  const mainRotorGroup = new THREE.Group();
  mainRotorGroup.position.set(0, 3.10, -0.42);
  bodyGroup.add(mainRotorGroup);

  const mainHub = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.30, 0.34, 0.16, 12)),
    darkCharcoalMat
  );
  mainRotorGroup.add(mainHub);

  const mainHubDome = new THREE.Mesh(
    trackGeo(new THREE.SphereGeometry(0.24, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55)),
    titaniumMat
  );
  mainHubDome.position.y = 0.06;
  mainRotorGroup.add(mainHubDome);

  const mainBladeLen = 5.15;
  const mainBladeGeo = trackGeo(new THREE.BoxGeometry(0.26, 0.038, mainBladeLen));
  for (let i = 0; i < 4; i++) {
    const pivot = new THREE.Group();
    pivot.rotation.y = (i * Math.PI) / 2;

    const cuff = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.16, 0.06, 0.46)),
      titaniumMat
    );
    cuff.position.set(0, 0, 0.32);
    pivot.add(cuff);

    const blade = new THREE.Mesh(mainBladeGeo, mainBladeMat);
    blade.position.set(0, 0, mainBladeLen * 0.5 + 0.38);
    blade.rotation.x = -0.012;
    pivot.add(blade);

    mainRotorGroup.add(pivot);
  }

  const mainBlurMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: mainBlurTex,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  const mainRotorBlur = new THREE.Mesh(
    trackGeo(new THREE.CircleGeometry(mainBladeLen + 0.42, 32)),
    mainBlurMat
  );
  mainRotorBlur.rotation.x = -Math.PI / 2;
  mainRotorBlur.position.y = 0.01;
  mainRotorGroup.add(mainRotorBlur);

  // High-Mounted 2-Blade Tail Rotor on Port (-X) side with Orange & White Striped Tips
  const tailGearbox = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.11, 0.13, 0.28, 10)),
    darkCharcoalMat
  );
  tailGearbox.rotation.z = Math.PI / 2;
  tailGearbox.position.set(-0.14, 3.64, 7.42);
  bodyGroup.add(tailGearbox);

  const tailRotorGroup = new THREE.Group();
  tailRotorGroup.position.set(-0.26, 3.64, 7.42);
  bodyGroup.add(tailRotorGroup);

  const tailHub = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.08, 0.09, 0.12, 10)),
    titaniumMat
  );
  tailHub.rotation.z = Math.PI / 2;
  tailRotorGroup.add(tailHub);

  // 2-blade single continuous beam (UV span mapped along Y so both tips show orange/white stripes!)
  const tailSpan = 1.92;
  const tailBladeGeo = trackGeo(new THREE.BoxGeometry(0.032, tailSpan, 0.14));
  const tPos = tailBladeGeo.getAttribute('position');
  const tUv = tailBladeGeo.getAttribute('uv');
  for (let v = 0; v < tPos.count; v++) {
    const yL = tPos.getY(v);
    const zL = tPos.getZ(v);
    tUv.setXY(
      v,
      THREE.MathUtils.clamp((yL + tailSpan * 0.5) / tailSpan, 0, 1),
      THREE.MathUtils.clamp((zL + 0.07) / 0.14, 0, 1)
    );
  }
  tUv.needsUpdate = true;

  const tailBladeMesh = new THREE.Mesh(tailBladeGeo, tailBladeMat);
  tailBladeMesh.position.x = -0.04;
  tailRotorGroup.add(tailBladeMesh);

  const tailBlurMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: tailBlurTex,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  const tailRotorBlur = new THREE.Mesh(
    trackGeo(new THREE.CircleGeometry(tailSpan * 0.5 + 0.05, 24)),
    tailBlurMat
  );
  tailRotorBlur.rotation.y = Math.PI / 2;
  tailRotorBlur.position.x = -0.05;
  tailRotorGroup.add(tailRotorBlur);

  // === 9. VENTRAL SLING, RESCUE HOIST ANCHORS & BAMBI BUCKET ===
  const bellyNozzleAnchor = new THREE.Object3D();
  bellyNozzleAnchor.position.set(0, 0.62, -0.45);
  bodyGroup.add(bellyNozzleAnchor);

  const winchAnchor = new THREE.Object3D();
  winchAnchor.position.set(1.16, 2.02, -0.55);
  bodyGroup.add(winchAnchor);

  const bucketPivot = new THREE.Group();
  bucketPivot.visible = false;

  const orangeBucketMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.4, metalness: 0.08 })
  );
  const strapYellowMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.34, metalness: 0.14 })
  );
  const bucketWaterMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x0ea5e9,
      roughness: 0.12,
      metalness: 0.22,
      transparent: true,
      opacity: 0.86,
    })
  );

  const hookRing = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.13, 0.13, 0.2, 10)),
    darkCharcoalMat
  );
  hookRing.position.y = -0.1;
  bucketPivot.add(hookRing);

  const mainCableLen = BAMBI_CABLE_LENGTH - 1.65;
  const cableMesh = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.036, 0.036, mainCableLen, 6)),
    darkCharcoalMat
  );
  cableMesh.position.y = -mainCableLen / 2 - 0.1;
  bucketPivot.add(cableMesh);

  const bridleY = -mainCableLen - 0.1;
  const strapGeo = trackGeo(new THREE.CylinderGeometry(0.024, 0.024, 1.35, 6));
  for (let i = 0; i < 4; i++) {
    const ang = (i * Math.PI) / 2 + Math.PI / 4;
    const strap = new THREE.Mesh(strapGeo, strapYellowMat);
    strap.position.set(Math.cos(ang) * 0.48, bridleY - 0.56, Math.sin(ang) * 0.48);
    strap.rotation.z = Math.cos(ang) * 0.62;
    strap.rotation.x = -Math.sin(ang) * 0.62;
    bucketPivot.add(strap);
  }

  const bucketCenterY = -BAMBI_CABLE_LENGTH;
  const bucketBody = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(1.04, 0.60, 1.48, 16)),
    orangeBucketMat
  );
  bucketBody.position.y = bucketCenterY;
  bucketBody.castShadow = true;
  bucketPivot.add(bucketBody);

  const bucketRim = new THREE.Mesh(
    trackGeo(new THREE.TorusGeometry(1.04, 0.085, 8, 20)),
    strapYellowMat
  );
  bucketRim.rotation.x = Math.PI / 2;
  bucketRim.position.y = bucketCenterY + 0.72;
  bucketPivot.add(bucketRim);

  const bucketBand = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.88, 0.78, 0.24, 16)),
    strapYellowMat
  );
  bucketBand.position.y = bucketCenterY + 0.05;
  bucketPivot.add(bucketBand);

  const dumpValve = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.32, 0.24, 0.32, 12)),
    darkCharcoalMat
  );
  dumpValve.position.y = bucketCenterY - 0.82;
  bucketPivot.add(dumpValve);

  const bucketWaterMesh = new THREE.Mesh(
    trackGeo(new THREE.CircleGeometry(0.96, 16)),
    bucketWaterMat
  );
  bucketWaterMesh.rotation.x = -Math.PI / 2;
  bucketWaterMesh.position.y = bucketCenterY + 0.66;
  bucketWaterMesh.visible = false;
  bucketPivot.add(bucketWaterMesh);

  const bucketNozzleAnchor = new THREE.Object3D();
  bucketNozzleAnchor.position.set(0, bucketCenterY - 0.95, 0);
  bucketPivot.add(bucketNozzleAnchor);

  // === 10. LANDING GUIDE RING & BATCHED STATIC MESHES ===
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
  const landingMarker = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(8.4, 8.4)),
    landingMarkerMat
  );
  landingMarker.rotation.x = -Math.PI / 2;
  landingMarker.renderOrder = 6;

  const noShadows = new Set<THREE.Material>([glassMat]);
  mergeStaticGroupByMaterial(cockpitExternalGroup, new Set(), trackGeo, noShadows);
  mergeStaticGroupByMaterial(
    mainRotorGroup,
    new Set<THREE.Object3D>([mainRotorBlur]),
    trackGeo,
    noShadows
  );
  mergeStaticGroupByMaterial(
    tailRotorGroup,
    new Set<THREE.Object3D>([tailRotorBlur]),
    trackGeo,
    noShadows
  );
  mergeStaticGroupByMaterial(
    bucketPivot,
    new Set<THREE.Object3D>([bucketWaterMesh]),
    trackGeo,
    noShadows
  );
  mergeStaticGroupByMaterial(
    bodyGroup,
    new Set<THREE.Object3D>([
      cockpitExternalGroup,
      mainRotorGroup,
      tailRotorGroup,
      searchlightGimbal,
      strobeTop.bulb,
    ]),
    trackGeo,
    noShadows
  );

  root.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      const isTransparent = o.material === glassMat || (o.material as THREE.Material).transparent;
      o.castShadow =
        !isTransparent &&
        o !== mainRotorBlur &&
        o !== tailRotorBlur &&
        o !== strobeTop.bulb;
      o.receiveShadow = true;
    }
  });

  const cockpitCamLocalPos = new THREE.Vector3(0, 1.72, -3.32);

  return {
    helicopterId: 'lakota',
    hasIntegratedTank: false,
    root,
    bodyGroup,
    mainRotorGroup,
    mainRotorBlur,
    tailRotorGroup,
    tailRotorBlur,
    beaconLightMesh: strobeTop.bulb,
    beaconMat: strobeMat,
    beaconGlow: strobeTop.sprite,
    navRedMat,
    navGreenMat,
    navTailWhiteMat,
    navRedGlow: navRed.sprite,
    navGreenGlow: navGreen.sprite,
    navTailGlow: navTail.sprite,
    redBeaconMat,
    redBeaconGlow: redBeaconTop.sprite,
    redBeaconBellyGlow: redBeaconBelly.sprite,
    strobeMat,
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
    winchAnchor,
    cockpitCamLocalPos,
    applyLivery: () => {
      // Preserve authentic matte tactical charcoal U.S. Army UH-72A Lakota livery & insignias
    },
    setCockpitView: (active: boolean) => {
      cockpitExternalGroup.visible = !active;
    },
    dispose: () => {
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      textures.forEach((t) => t.dispose());
    },
  };
}
