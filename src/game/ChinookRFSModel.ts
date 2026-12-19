import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mergeStaticGroupByMaterial } from './DauphinModel';
import {
  BAMBI_CABLE_LENGTH,
  SEARCHLIGHT_SPOT_ANGLE,
  type HelicopterRig,
  type PartnerHelicopterRig,
} from './HelicopterModel';
import { createLandingMarkerTexture, createRotorBlurTexture } from './ProceduralTextures';

// Overall world-space bounds for planar side livery projection:
// Nose points to -Z (-7.35), Tail points to +Z (+7.45)
const HULL_Z_MIN = -7.35;
const HULL_Z_MAX = 7.45;
const HULL_Y_MIN = 0.55;
const HULL_Y_MAX = 5.15;

interface HullStation {
  z: number;
  yCenter: number;
  halfWidth: number;
  halfHeightTop: number;
  halfHeightBot: number;
  roundness: number;
}

function sampleHullStation(stations: HullStation[], z: number): HullStation {
  if (z <= stations[0].z) return { ...stations[0], z };
  const last = stations[stations.length - 1];
  if (z >= last.z) return { ...last, z };

  for (let i = 0; i < stations.length - 1; i++) {
    const a = stations[i];
    const b = stations[i + 1];
    if (z >= a.z && z <= b.z) {
      const t = (z - a.z) / Math.max(0.0001, b.z - a.z);
      const sm = t * t * (3 - 2 * t);
      const blend = THREE.MathUtils.lerp(t, sm, 0.55);
      return {
        z,
        yCenter: THREE.MathUtils.lerp(a.yCenter, b.yCenter, blend),
        halfWidth: THREE.MathUtils.lerp(a.halfWidth, b.halfWidth, blend),
        halfHeightTop: THREE.MathUtils.lerp(a.halfHeightTop, b.halfHeightTop, blend),
        halfHeightBot: THREE.MathUtils.lerp(a.halfHeightBot, b.halfHeightBot, blend),
        roundness: THREE.MathUtils.lerp(a.roundness, b.roundness, blend),
      };
    }
  }
  return { ...last, z };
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

/**
 * Maps world (y, z) to texture UV for either Starboard (+X) or Port (-X) side.
 * Starboard (+X viewed from +X): left is tail (+Z), right is nose (-Z).
 * Port (-X viewed from -X): left is nose (-Z), right is tail (+Z).
 */
function projectSideUV(z: number, y: number, side: 'starboard' | 'port'): [number, number] {
  const tz = THREE.MathUtils.clamp((z - HULL_Z_MIN) / (HULL_Z_MAX - HULL_Z_MIN), 0, 1);
  const u = side === 'starboard' ? 1 - tz : tz;
  const v = THREE.MathUtils.clamp((y - HULL_Y_MIN) / (HULL_Y_MAX - HULL_Y_MIN), 0, 1);
  return [u, v];
}

/**
 * Builds one half-shell (Starboard +X or Port -X) of a smooth lofted hull with
 * unmirrored side-projected UVs so markings & typography align seamlessly across curved walls.
 */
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

  // theta: 0 -> PI covers starboard (+X); PI -> 2*PI covers port (-X)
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
      // Outward winding for theta increasing clockwise (+Y -> +X -> -Y -> -X) along +Z:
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

  // Merge coincident positions only when UV also matches (mergeVertices respects uv differences)
  const welded = mergeVertices(rawGeo, 1e-4);
  rawGeo.dispose();
  welded.computeVertexNormals();
  return welded;
}

/**
 * Generates a half-shell (side-projected) for an extruded 2D shape in the (Z, Y) plane,
 * giving sculpted pylons and sponsons crisp, unmirrored side typography with rounded bevels.
 */
function buildProfileSidePart(
  shapeZPoints: Array<[number, number]>,
  halfThicknessAtZ: (z: number, y: number) => number,
  side: 'starboard' | 'port',
  bevelSteps = 5
): THREE.BufferGeometry {
  // Build rounded spine-symmetric profile by sampling boundary with rounded outer shoulder
  // Compute centroid for fan triangulation on outer face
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

  // Rings from centerline (x=0, inset slightly 0.99 scale) to outer face (t=1)
  // Using smooth cosine bevel on edge
  const rings = bevelSteps + 1;
  for (let b = 0; b < rings; b++) {
    const t = b / (rings - 1); // 0 = centerline seam, 1 = outer side face
    const xFrac = Math.sin(t * Math.PI * 0.5);
    const shrink = 1 - Math.pow(1 - t, 2.2) * 0.0; // full perimeter at centerline, rounded edge near outer
    const edgeInset = 1 - (1 - Math.cos((1 - t) * Math.PI * 0.5)) * 0.08;
    const scaleOut = THREE.MathUtils.lerp(1.0, edgeInset, t > 0.15 ? 1 : t / 0.15);
    void shrink;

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

  // Outer flat/cambered side cap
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
 * Draws the faithful NSW RFS CH-47 Chinook livery onto a crisp 2048x1024 CanvasTexture
 * for either Starboard (+X) or Port (-X) without mirroring any letters or insignia.
 */
function createChinookLiveryTexture(
  side: 'starboard' | 'port',
  maxAnisotropy: number
): THREE.CanvasTexture {
  const W = 2048;
  const H = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  // Coordinate helpers from world (z, y) -> canvas pixel (px, py)
  // Canvas Y=0 is top (HULL_Y_MAX), Y=H is bottom (HULL_Y_MIN)
  const pxZ = (z: number): number => {
    const [u] = projectSideUV(z, HULL_Y_MIN, side);
    return u * W;
  };
  const pyY = (y: number): number => {
    const [, v] = projectSideUV(0, y, side);
    return (1 - v) * H;
  };
  const dir = side === 'starboard' ? 1 : -1; // direction toward nose (-Z) in canvas X

  const RFS_RED = '#cf1420';
  const RFS_DARK_RED = '#9e0e18';
  const CRISP_WHITE = '#f6f8fa';
  const SPONSON_WHITE = '#eef2f6';
  const GLOSS_BLACK = '#12161d';

  // 1. Base RFS Red fill
  ctx.fillStyle = RFS_RED;
  ctx.fillRect(0, 0, W, H);

  // Subtle lower sponson shading & panel depth
  const sponsonGrad = ctx.createLinearGradient(0, pyY(1.6), 0, pyY(0.65));
  sponsonGrad.addColorStop(0, 'rgba(255,255,255,0.06)');
  sponsonGrad.addColorStop(0.5, 'rgba(0,0,0,0.0)');
  sponsonGrad.addColorStop(1, 'rgba(0,0,0,0.22)');
  ctx.fillStyle = sponsonGrad;
  ctx.fillRect(0, pyY(1.6), W, pyY(0.65) - pyY(1.6));

  // 2. White Central Fuselage Band + Angled Forward Chevron + Swept Rear Pylon Fairing
  // Polygon in (z, y) world space matching the photo precisely:
  // Forward chevron apex at z = -3.45, y = 2.25; top/bottom corners at z = -2.80
  ctx.fillStyle = CRISP_WHITE;
  ctx.beginPath();
  ctx.moveTo(pxZ(-2.82), pyY(3.16)); // top front edge behind door
  ctx.lineTo(pxZ(-3.48), pyY(2.26)); // forward chevron nose point
  ctx.lineTo(pxZ(-2.78), pyY(1.42)); // bottom chevron corner
  ctx.lineTo(pxZ(3.45), pyY(1.42));  // bottom aft corner before FIRE
  ctx.lineTo(pxZ(4.02), pyY(2.58));  // rises behind 3rd window & ahead of turbine pod
  ctx.lineTo(pxZ(3.68), pyY(3.16));  // base of rear pylon forward shoulder
  ctx.lineTo(pxZ(4.42), pyY(4.78));  // swept white leading edge of rear pylon!
  ctx.lineTo(pxZ(5.55), pyY(4.78));  // white upper cap ahead of red RFS rear pylon
  ctx.lineTo(pxZ(5.12), pyY(3.98));  // step down for red pylon face
  ctx.lineTo(pxZ(4.48), pyY(3.38));  // curve above nacelle
  ctx.lineTo(pxZ(3.45), pyY(3.18));  // top dorsal deck
  ctx.closePath();
  ctx.fill();

  // White top eyebrow cap right above cockpit windshield (matching photo!)
  ctx.fillStyle = CRISP_WHITE;
  ctx.beginPath();
  ctx.moveTo(pxZ(-6.12), pyY(2.56));
  ctx.lineTo(pxZ(-5.25), pyY(2.86));
  ctx.lineTo(pxZ(-4.85), pyY(2.82));
  ctx.lineTo(pxZ(-5.35), pyY(2.48));
  ctx.closePath();
  ctx.fill();

  // 3. Signature White Horizontal Upper Sponson Trim Strip along mid fuselage
  ctx.fillStyle = SPONSON_WHITE;
  ctx.beginPath();
  ctx.roundRect(
    Math.min(pxZ(-2.85), pxZ(3.55)),
    pyY(1.52),
    Math.abs(pxZ(3.55) - pxZ(-2.85)),
    pyY(1.18) - pyY(1.52),
    10
  );
  ctx.fill();
  // Crisp shadow seam under the white sponson trim
  ctx.fillStyle = 'rgba(20, 10, 12, 0.25)';
  ctx.fillRect(
    Math.min(pxZ(-2.85), pxZ(3.55)),
    pyY(1.18),
    Math.abs(pxZ(3.55) - pxZ(-2.85)),
    3
  );

  // 4. Glossy Black Nose & Cockpit Surround Zone
  ctx.fillStyle = GLOSS_BLACK;
  ctx.beginPath();
  ctx.moveTo(pxZ(-7.42), pyY(0.85));
  ctx.lineTo(pxZ(-7.42), pyY(2.68));
  ctx.lineTo(pxZ(-5.60), pyY(2.68));
  ctx.lineTo(pxZ(-5.12), pyY(2.05));
  ctx.lineTo(pxZ(-5.42), pyY(1.08));
  ctx.lineTo(pxZ(-6.35), pyY(0.85));
  ctx.closePath();
  ctx.fill();

  // Subtle metallic/white nose brow edge line & rivet seam
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.35)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(pxZ(-5.60), pyY(2.65));
  ctx.lineTo(pxZ(-5.12), pyY(2.05));
  ctx.lineTo(pxZ(-5.42), pyY(1.08));
  ctx.stroke();

  // 5. Panel Seam Lines (subtle aircraft skin realism)
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.16)';
  ctx.lineWidth = 2;
  for (const sz of [-2.0, -0.5, 1.0, 2.5, 4.0, 5.4]) {
    ctx.beginPath();
    ctx.moveTo(pxZ(sz), pyY(3.15));
    ctx.lineTo(pxZ(sz), pyY(1.02));
    ctx.stroke();
  }

  // 6. Crew Door White Outline Trim & Door Seam (forward red section z = -4.65 to -3.55)
  const doorLeftX = Math.min(pxZ(-4.62), pxZ(-3.62));
  const doorWidth = Math.abs(pxZ(-3.62) - pxZ(-4.62));
  const doorTopY = pyY(2.74);
  const doorBotY = pyY(1.22);
  ctx.strokeStyle = 'rgba(248, 250, 252, 0.9)';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.roundRect(doorLeftX, doorTopY, doorWidth, doorBotY - doorTopY, 16);
  ctx.stroke();

  // Crew door handle detail
  ctx.fillStyle = '#e2e8f0';
  ctx.fillRect(pxZ(-4.48) - 8, pyY(1.88), 16, 7);

  // 7. Rear Pylon Cooling Vent Black Box (upper white rear pylon cutout as in photo)
  const ventX = Math.min(pxZ(4.92), pxZ(5.26));
  const ventW = Math.abs(pxZ(5.26) - pxZ(4.92));
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(ventX, pyY(4.56), ventW, pyY(4.06) - pyY(4.56));
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 2;
  ctx.strokeRect(ventX, pyY(4.56), ventW, pyY(4.06) - pyY(4.56));

  // 8. Circular Windows (drawn crisply onto fuselage texture + backed by 3D bezels!)
  const drawFuselagePorthole = (zCenter: number, yCenter: number, radiusPx: number) => {
    const cx = pxZ(zCenter);
    const cy = pyY(yCenter);
    // Outer bezel
    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.arc(cx, cy, radiusPx + 5, 0, Math.PI * 2);
    ctx.fill();
    // Dark smoked glass + reflection crescent
    const grad = ctx.createRadialGradient(
      cx - radiusPx * 0.25,
      cy - radiusPx * 0.25,
      2,
      cx,
      cy,
      radiusPx
    );
    grad.addColorStop(0, '#1e3a5f');
    grad.addColorStop(0.6, '#09111c');
    grad.addColorStop(1, '#03060a');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, radiusPx, 0, Math.PI * 2);
    ctx.fill();
    // Subtle sky sheen
    ctx.fillStyle = 'rgba(186, 230, 253, 0.28)';
    ctx.beginPath();
    ctx.ellipse(
      cx - radiusPx * 0.28,
      cy - radiusPx * 0.3,
      radiusPx * 0.42,
      radiusPx * 0.18,
      -0.4,
      0,
      Math.PI * 2
    );
    ctx.fill();
  };

  // Crew door porthole + 3 white-panel circular windows + small rear vent porthole
  drawFuselagePorthole(-4.12, 2.34, 24); // Crew door porthole
  drawFuselagePorthole(-1.95, 2.02, 25); // Window 1
  drawFuselagePorthole(0.15, 2.02, 25);  // Window 2
  drawFuselagePorthole(2.25, 2.02, 25);  // Window 3
  drawFuselagePorthole(4.15, 1.92, 17);  // Aft small dark vent/window ahead of FIRE

  // 9. Circular NSW RFS Crest Badge (next to crew door bottom)
  const crestX = pxZ(-3.98);
  const crestY = pyY(1.48);
  const crestR = 23;
  ctx.fillStyle = '#0f3d4c';
  ctx.beginPath();
  ctx.arc(crestX, crestY, crestR, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = '#f8fafc';
  ctx.beginPath();
  ctx.arc(crestX, crestY, crestR * 0.56, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = RFS_RED;
  ctx.beginPath();
  ctx.arc(crestX, crestY, crestR * 0.34, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#facc15';
  ctx.beginPath();
  ctx.arc(crestX, crestY - crestR * 0.18, crestR * 0.14, 0, Math.PI * 2);
  ctx.fill();

  // 10. Crisp Unmirrored Typography (Always drawn left-to-right!)
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';

  // "RFS" beside the circular badge on the forward red panel
  ctx.fillStyle = 'rgba(248, 250, 252, 0.96)';
  ctx.font = '900 44px "Arial Narrow", "Impact", sans-serif';
  ctx.fillText('RFS', pxZ(-4.58), pyY(1.48));

  // "N47CU" on the Front Rotor Pylon side (red upper pylon)
  ctx.fillStyle = 'rgba(248, 250, 252, 0.96)';
  ctx.font = '800 34px "Arial", sans-serif';
  ctx.save();
  ctx.translate(pxZ(-4.68), pyY(3.46));
  ctx.transform(1, 0, dir * -0.14, 1, 0, 0); // subtle forward italic slant matching pylon
  ctx.fillText('N47CU', 0, 0);
  ctx.restore();

  // "RFS.NSW.GOV.AU" in dark red along upper white central panel
  ctx.fillStyle = RFS_DARK_RED;
  ctx.font = '900 33px "Arial Narrow", "Helvetica Neue", sans-serif';
  ctx.fillText('RFS.NSW.GOV.AU', pxZ(0.25), pyY(2.68));

  // Small inspection stencil circle right below website text (above 1st/2nd window gap)
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(pxZ(-1.35), pyY(2.42), 9, 0, Math.PI * 2);
  ctx.stroke();

  // Large bold white "FIRE" on rear lower red fuselage
  ctx.fillStyle = 'rgba(248, 250, 252, 0.96)';
  ctx.font = '900 84px "Arial Narrow", "Impact", sans-serif';
  ctx.fillText('FIRE', pxZ(5.42), pyY(2.02));

  // Large white "RFS" on upper red rear pylon
  ctx.fillStyle = 'rgba(248, 250, 252, 0.96)';
  ctx.font = '900 66px "Arial Narrow", "Impact", sans-serif';
  ctx.fillText('RFS', pxZ(6.12), pyY(4.26));

  // White "HT211" directly below RFS on rear pylon
  ctx.fillStyle = 'rgba(248, 250, 252, 0.94)';
  ctx.font = '800 38px "Arial", sans-serif';
  ctx.fillText('HT211', pxZ(6.12), pyY(3.64));

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, Math.max(1, maxAnisotropy));
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates high-visibility striped Red/White blade texture matching CH-47 RFS blades.
 */
function createStripedBladeTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const W = 1024;
  const H = 128;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  // White base
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, W, H);

  // Dark root cuff
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(0, 0, 72, H);

  // Bold alternating Red bands along span (matches photo's 3-4 vivid red/white high-vis blocks)
  ctx.fillStyle = '#d91622';
  const stripes = [
    [130, 285],
    [430, 585],
    [735, 895],
  ];
  for (const [x0, x1] of stripes) {
    ctx.fillRect(x0, 0, x1 - x0, H);
  }

  // Crisp red blade tip cap + black leading-edge erosion strip
  ctx.fillStyle = '#b91c1c';
  ctx.fillRect(975, 0, 49, H);

  ctx.fillStyle = '#1e293b';
  ctx.fillRect(72, 0, W - 72, 16);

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

function createSpotlightPoolTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  grad.addColorStop(0.0, 'rgba(255, 250, 228, 0.92)');
  grad.addColorStop(0.38, 'rgba(255, 244, 206, 0.56)');
  grad.addColorStop(0.72, 'rgba(255, 236, 184, 0.16)');
  grad.addColorStop(1.0, 'rgba(255, 236, 184, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Shared builder for the faithful Boeing CH-47 Chinook RFS tandem-rotor helicopter
 * used by both Eli 2 (partner rig) and the player-pilotable Boeing CH-47D Chinook RFS.
 */
function buildChinookRFSCore(maxAnisotropy: number, isPlayer: boolean) {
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
  const stbdTex = createChinookLiveryTexture('starboard', maxAnisotropy);
  const portTex = createChinookLiveryTexture('port', maxAnisotropy);
  const bladeTex = createStripedBladeTexture(maxAnisotropy);
  textures.push(stbdTex, portTex, bladeTex);

  const stbdLiveryMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: stbdTex,
      roughness: 0.28,
      metalness: 0.12,
    })
  );
  const portLiveryMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: portTex,
      roughness: 0.28,
      metalness: 0.12,
    })
  );

  const rfsRedMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xcf1420,
      roughness: 0.26,
      metalness: 0.14,
    })
  );
  const whiteMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xf6f8fa,
      roughness: 0.28,
      metalness: 0.1,
    })
  );
  const blackNoseMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x12161d,
      roughness: 0.16,
      metalness: 0.24,
    })
  );
  const glassMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x091624,
      roughness: 0.06,
      metalness: 0.88,
      transparent: true,
      opacity: 0.86,
    })
  );
  const darkMetalMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x1f2937,
      roughness: 0.44,
      metalness: 0.72,
    })
  );
  const titaniumMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x64748b,
      roughness: 0.32,
      metalness: 0.8,
    })
  );
  const tireMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x15171c,
      roughness: 0.86,
      metalness: 0.04,
    })
  );
  const rimMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.4,
      metalness: 0.65,
    })
  );
  const bladeMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: bladeTex,
      roughness: 0.34,
      metalness: 0.12,
    })
  );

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
      color: 0xfff8dc,
      emissive: 0xfff0b3,
      emissiveIntensity: 0.2,
      roughness: 0.12,
    })
  );

  // === 1. MAIN CH-47 CHINOOK FUSELAGE (SIDE-PROJECTED PORT + STARBOARD SHELLS) ===
  // Nose (-Z) to Aft Ramp Tail (+Z), landing gear clearance at belly y >= 0.72
  const cabinStations: HullStation[] = [
    { z: -7.28, yCenter: 1.48, halfWidth: 0.24, halfHeightTop: 0.22, halfHeightBot: 0.22, roundness: 2.0 },
    { z: -7.02, yCenter: 1.54, halfWidth: 0.56, halfHeightTop: 0.42, halfHeightBot: 0.40, roundness: 2.05 },
    { z: -6.48, yCenter: 1.68, halfWidth: 0.90, halfHeightTop: 0.72, halfHeightBot: 0.62, roundness: 2.15 },
    { z: -5.65, yCenter: 1.88, halfWidth: 1.14, halfHeightTop: 1.02, halfHeightBot: 0.88, roundness: 2.35 },
    { z: -4.85, yCenter: 1.98, halfWidth: 1.24, halfHeightTop: 1.14, halfHeightBot: 1.02, roundness: 2.55 },
    { z: -3.50, yCenter: 1.98, halfWidth: 1.28, halfHeightTop: 1.18, halfHeightBot: 1.10, roundness: 2.65 },
    { z: -1.40, yCenter: 1.98, halfWidth: 1.30, halfHeightTop: 1.20, halfHeightBot: 1.12, roundness: 2.70 },
    { z: 1.60, yCenter: 1.98, halfWidth: 1.30, halfHeightTop: 1.20, halfHeightBot: 1.12, roundness: 2.70 },
    { z: 3.70, yCenter: 1.98, halfWidth: 1.26, halfHeightTop: 1.16, halfHeightBot: 1.08, roundness: 2.62 },
    { z: 4.95, yCenter: 2.02, halfWidth: 1.16, halfHeightTop: 1.04, halfHeightBot: 0.98, roundness: 2.45 },
    { z: 6.05, yCenter: 2.12, halfWidth: 0.96, halfHeightTop: 0.88, halfHeightBot: 0.78, roundness: 2.30 },
    { z: 6.85, yCenter: 2.24, halfWidth: 0.66, halfHeightTop: 0.68, halfHeightBot: 0.56, roundness: 2.15 },
    { z: 7.36, yCenter: 2.34, halfWidth: 0.26, halfHeightTop: 0.42, halfHeightBot: 0.34, roundness: 2.0 },
  ];

  for (const side of ['starboard', 'port'] as const) {
    const mat = side === 'starboard' ? stbdLiveryMat : portLiveryMat;
    const cabinGeo = trackGeo(buildHalfLoftGeometry(cabinStations, side, 22, true, true));
    bodyGroup.add(new THREE.Mesh(cabinGeo, mat));
  }

  // === 2. FULL-LENGTH LOWER SPONSONS (BULGING SIDE TANKS WITH WHITE UPPER TRIM) ===
  const sponsonStations: HullStation[] = [
    { z: -5.35, yCenter: 1.12, halfWidth: 1.26, halfHeightTop: 0.24, halfHeightBot: 0.24, roundness: 2.1 },
    { z: -4.55, yCenter: 1.12, halfWidth: 1.64, halfHeightTop: 0.38, halfHeightBot: 0.38, roundness: 2.25 },
    { z: -2.40, yCenter: 1.12, halfWidth: 1.70, halfHeightTop: 0.40, halfHeightBot: 0.40, roundness: 2.30 },
    { z: 2.60, yCenter: 1.12, halfWidth: 1.70, halfHeightTop: 0.40, halfHeightBot: 0.40, roundness: 2.30 },
    { z: 4.55, yCenter: 1.16, halfWidth: 1.62, halfHeightTop: 0.38, halfHeightBot: 0.36, roundness: 2.25 },
    { z: 5.75, yCenter: 1.24, halfWidth: 1.28, halfHeightTop: 0.26, halfHeightBot: 0.24, roundness: 2.1 },
  ];

  for (const side of ['starboard', 'port'] as const) {
    const mat = side === 'starboard' ? stbdLiveryMat : portLiveryMat;
    const sponsonGeo = trackGeo(buildHalfLoftGeometry(sponsonStations, side, 16, true, true));
    bodyGroup.add(new THREE.Mesh(sponsonGeo, mat));
  }

  // === 3. FRONT ROTOR PYLON + DORSAL TUNNEL + TALL SWEPT REAR ROTOR PYLON ===
  // Front Pylon (N47CU)
  const frontPylonProfile: Array<[number, number]> = [
    [-5.58, 2.86],
    [-5.32, 3.84],
    [-5.12, 3.96],
    [-4.16, 3.96],
    [-3.82, 3.74],
    [-3.48, 3.04],
  ];
  const frontPylonThickness = (z: number, y: number): number => {
    const yNorm = THREE.MathUtils.clamp((y - 2.95) / 1.0, 0, 1);
    const zCurve = THREE.MathUtils.clamp(1 - Math.abs(z + 4.65) / 1.25, 0, 1);
    return THREE.MathUtils.lerp(0.84, 0.56, yNorm * 0.85) * THREE.MathUtils.lerp(0.65, 1.0, zCurve);
  };
  for (const side of ['starboard', 'port'] as const) {
    const mat = side === 'starboard' ? stbdLiveryMat : portLiveryMat;
    bodyGroup.add(
      new THREE.Mesh(
        trackGeo(buildProfileSidePart(frontPylonProfile, frontPylonThickness, side, 5)),
        mat
      )
    );
  }

  // Dorsal Drive-Shaft Spine Tunnel connecting Front Pylon -> Rear Pylon
  const tunnelStations: HullStation[] = [
    { z: -4.10, yCenter: 3.16, halfWidth: 0.46, halfHeightTop: 0.26, halfHeightBot: 0.14, roundness: 2.2 },
    { z: -2.00, yCenter: 3.18, halfWidth: 0.40, halfHeightTop: 0.20, halfHeightBot: 0.12, roundness: 2.15 },
    { z: 1.50, yCenter: 3.18, halfWidth: 0.40, halfHeightTop: 0.20, halfHeightBot: 0.12, roundness: 2.15 },
    { z: 3.95, yCenter: 3.22, halfWidth: 0.50, halfHeightTop: 0.28, halfHeightBot: 0.14, roundness: 2.2 },
  ];
  for (const side of ['starboard', 'port'] as const) {
    const mat = side === 'starboard' ? stbdLiveryMat : portLiveryMat;
    bodyGroup.add(new THREE.Mesh(trackGeo(buildHalfLoftGeometry(tunnelStations, side, 12, true, true)), mat));
  }

  // Tall Swept Rear Rotor Pylon (RFS / HT211 + white forward shoulder + FIRE lower aft merge)
  const rearPylonProfile: Array<[number, number]> = [
    [3.55, 3.06],
    [4.42, 4.78],
    [5.34, 4.84],
    [6.64, 4.82],
    [6.92, 4.54],
    [7.22, 2.38],
    [6.45, 1.98],
    [4.20, 2.50],
  ];
  const rearPylonThickness = (_z: number, y: number): number => {
    const yNorm = THREE.MathUtils.clamp((y - 2.3) / 2.55, 0, 1);
    return THREE.MathUtils.lerp(0.92, 0.56, yNorm * 0.85);
  };
  for (const side of ['starboard', 'port'] as const) {
    const mat = side === 'starboard' ? stbdLiveryMat : portLiveryMat;
    bodyGroup.add(
      new THREE.Mesh(
        trackGeo(buildProfileSidePart(rearPylonProfile, rearPylonThickness, side, 6)),
        mat
      )
    );
  }

  // === 4. TWIN EXTERNAL SIDE TURBINE ENGINE NACELLES (REAR PYLON FLANKS) ===
  for (const side of [-1, 1]) {
    const engineGroup = new THREE.Group();
    engineGroup.position.set(side * 1.24, 2.86, 4.72);
    engineGroup.rotation.y = side * 0.08;
    engineGroup.rotation.x = 0.04;
    bodyGroup.add(engineGroup);

    // Sculpted aerodynamic red nacelle cowl
    const nacellePts = [
      new THREE.Vector2(0.01, -1.16),
      new THREE.Vector2(0.24, -1.08),
      new THREE.Vector2(0.42, -0.78),
      new THREE.Vector2(0.46, -0.15),
      new THREE.Vector2(0.43, 0.56),
      new THREE.Vector2(0.32, 0.96),
      new THREE.Vector2(0.24, 1.06),
    ];
    const nacelleGeo = trackGeo(new THREE.LatheGeometry(nacellePts, 18));
    nacelleGeo.rotateX(Math.PI / 2);
    engineGroup.add(new THREE.Mesh(nacelleGeo, rfsRedMat));

    // Metallic forward intake bezel ring + dark compressor mouth
    const intakeRing = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(0.35, 0.052, 10, 20)),
      titaniumMat
    );
    intakeRing.position.set(0, 0, -0.96);
    engineGroup.add(intakeRing);

    const intakeCore = new THREE.Mesh(
      trackGeo(new THREE.CircleGeometry(0.32, 16)),
      blackNoseMat
    );
    intakeCore.rotation.y = Math.PI;
    intakeCore.position.set(0, 0, -0.97);
    engineGroup.add(intakeCore);

    // Pylon support strut fairing bridging fuselage -> turbine pod
    const pylonBridge = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.56, 0.38, 1.24)),
      rfsRedMat
    );
    pylonBridge.position.set(-side * 0.24, -0.02, 0.02);
    engineGroup.add(pylonBridge);

    // Titanium exhaust nozzle cone protruding aft
    const exhaustCone = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.24, 0.29, 0.52, 16, 1, true)),
      darkMetalMat
    );
    exhaustCone.rotation.x = Math.PI / 2;
    exhaustCone.position.set(0, 0, 1.18);
    engineGroup.add(exhaustCone);

    const exhaustInner = new THREE.Mesh(
      trackGeo(new THREE.CircleGeometry(0.22, 14)),
      blackNoseMat
    );
    exhaustInner.position.set(0, 0, 1.12);
    engineGroup.add(exhaustInner);
  }

  // === 5. GLOSSY BLACK COCKPIT WINDSHIELD PANES, MULLIONS & ANTENNAS ===
  const cockpitExternalGroup = new THREE.Group();
  bodyGroup.add(cockpitExternalGroup);

  // Center panoramic main glass + wraparound side cockpit glass
  const centerWindshield = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(1.34, 0.64, 0.06)),
    glassMat
  );
  centerWindshield.position.set(0, 2.38, -5.88);
  centerWindshield.rotation.x = -0.62;
  cockpitExternalGroup.add(centerWindshield);

  // Center black mullion post + horizontal frame bar
  const centerPost = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.08, 0.68, 0.08)),
    blackNoseMat
  );
  centerPost.position.set(0, 2.38, -5.89);
  centerPost.rotation.x = -0.62;
  cockpitExternalGroup.add(centerPost);

  const upperBrowBar = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(1.42, 0.11, 0.14)),
    whiteMat
  );
  upperBrowBar.position.set(0, 2.74, -5.56);
  cockpitExternalGroup.add(upperBrowBar);

  for (const side of [-1, 1]) {
    // Wraparound curved cheek cockpit glass
    const sideCockpitGlass = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.06, 0.68, 0.96)),
      glassMat
    );
    sideCockpitGlass.position.set(side * 1.06, 2.16, -5.58);
    sideCockpitGlass.rotation.y = side * -0.28;
    sideCockpitGlass.rotation.z = side * 0.18;
    cockpitExternalGroup.add(sideCockpitGlass);

    // Lower chin observation bubble window in black nose
    const chinGlass = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.05, 0.38, 0.68)),
      glassMat
    );
    chinGlass.position.set(side * 0.92, 1.48, -6.02);
    chinGlass.rotation.y = side * -0.36;
    chinGlass.rotation.z = side * -0.22;
    cockpitExternalGroup.add(chinGlass);

    // Side cockpit frame pillar
    const sidePillar = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.09, 0.72, 0.09)),
      blackNoseMat
    );
    sidePillar.position.set(side * 0.72, 2.36, -5.86);
    sidePillar.rotation.x = -0.60;
    sidePillar.rotation.z = side * 0.14;
    cockpitExternalGroup.add(sidePillar);
  }

  // 3D beveled porthole trim rings on the side windows (adds realistic depth)
  const windowZPositions = [-4.12, -1.95, 0.15, 2.25];
  const windowYPositions = [2.34, 2.02, 2.02, 2.02];
  for (let i = 0; i < windowZPositions.length; i++) {
    const wz = windowZPositions[i];
    const wy = windowYPositions[i];
    const r = i === 0 ? 0.21 : 0.22;
    const xPos = i === 0 ? 1.24 : 1.30;
    for (const side of [-1, 1]) {
      const bezel = new THREE.Mesh(
        trackGeo(new THREE.TorusGeometry(r, 0.024, 8, 20)),
        darkMetalMat
      );
      bezel.rotation.y = Math.PI / 2;
      bezel.position.set(side * xPos, wy, wz);
      bodyGroup.add(bezel);
    }
  }

  // Dorsal VHF/UHF whip & blade antennas + nose pitot probe
  const noseProbe = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.016, 0.024, 0.44, 6)),
    titaniumMat
  );
  noseProbe.rotation.x = Math.PI / 2;
  noseProbe.position.set(0.24, 1.64, -7.38);
  bodyGroup.add(noseProbe);

  for (const az of [-2.4, 0.65, 2.9]) {
    const ant = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.03, 0.34, 0.14)),
      whiteMat
    );
    ant.position.set(0, 3.48, az);
    ant.rotation.x = -0.18;
    bodyGroup.add(ant);
  }

  // === 6. 4-POINT FIXED WHEELED LANDING GEAR (GROUNDED FLUSH AT LOCAL Y = 0) ===
  // Front Main Gear (x = ±1.44, z = -3.12): DUAL rubber tires per side, radius = 0.34 -> center y = 0.34
  const frontWheelR = 0.34;
  const frontTireGeo = trackGeo(new THREE.CylinderGeometry(frontWheelR, frontWheelR, 0.18, 18));
  frontTireGeo.rotateZ(Math.PI / 2);
  const frontRimGeo = trackGeo(new THREE.CylinderGeometry(0.18, 0.18, 0.195, 14));
  frontRimGeo.rotateZ(Math.PI / 2);

  for (const side of [-1, 1]) {
    const gearX = side * 1.44;
    const gearZ = -3.12;
    const axleY = frontWheelR; // Bottom of tire rests at exactly y = 0.00!

    // Dual wheels (inner + outer)
    for (const wOff of [-0.14, 0.14]) {
      const tire = new THREE.Mesh(frontTireGeo, tireMat);
      tire.position.set(gearX + wOff, axleY, gearZ);
      bodyGroup.add(tire);

      const rim = new THREE.Mesh(frontRimGeo, rimMat);
      rim.position.set(gearX + wOff, axleY, gearZ);
      bodyGroup.add(rim);
    }

    // Axle bar
    const axle = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.055, 0.055, 0.44, 10)),
      titaniumMat
    );
    axle.rotation.z = Math.PI / 2;
    axle.position.set(gearX, axleY, gearZ);
    bodyGroup.add(axle);

    // Main oleo shock strut up into lower sponson
    const oleo = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.068, 0.058, 0.86, 10)),
      darkMetalMat
    );
    oleo.position.set(gearX - side * 0.08, axleY + 0.38, gearZ);
    oleo.rotation.z = side * -0.18;
    bodyGroup.add(oleo);

    // Diagonal drag brace
    const brace = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.036, 0.036, 0.84, 8)),
      titaniumMat
    );
    brace.position.set(gearX - side * 0.14, axleY + 0.36, gearZ + 0.28);
    brace.rotation.x = 0.56;
    brace.rotation.z = side * -0.18;
    bodyGroup.add(brace);
  }

  // Rear Gear (x = ±1.32, z = +4.45): SINGLE rubber tire per side, radius = 0.28 -> center y = 0.28
  const rearWheelR = 0.28;
  const rearTireGeo = trackGeo(new THREE.CylinderGeometry(rearWheelR, rearWheelR, 0.20, 16));
  rearTireGeo.rotateZ(Math.PI / 2);
  const rearRimGeo = trackGeo(new THREE.CylinderGeometry(0.15, 0.15, 0.215, 12));
  rearRimGeo.rotateZ(Math.PI / 2);

  for (const side of [-1, 1]) {
    const gearX = side * 1.32;
    const gearZ = 4.45;
    const axleY = rearWheelR; // Bottom of rear tire rests at exactly y = 0.00!

    const tire = new THREE.Mesh(rearTireGeo, tireMat);
    tire.position.set(gearX, axleY, gearZ);
    bodyGroup.add(tire);

    const rim = new THREE.Mesh(rearRimGeo, rimMat);
    rim.position.set(gearX, axleY, gearZ);
    bodyGroup.add(rim);

    // Rear fork strut up into aft sponson/fuselage
    const strut = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.056, 0.048, 0.94, 10)),
      darkMetalMat
    );
    strut.position.set(gearX - side * 0.06, axleY + 0.42, gearZ);
    strut.rotation.z = side * -0.14;
    bodyGroup.add(strut);

    const dragLink = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.032, 0.032, 0.82, 8)),
      titaniumMat
    );
    dragLink.position.set(gearX - side * 0.10, axleY + 0.36, gearZ - 0.26);
    dragLink.rotation.x = -0.52;
    bodyGroup.add(dragLink);
  }

  // === 7. CHIN / BELLY ARTICULATED SEARCHLIGHT GIMBAL + VOLUMETRIC CONE + POOL ===
  const searchlightGimbal = new THREE.Group();
  searchlightGimbal.position.set(0, 0.88, -6.18);
  bodyGroup.add(searchlightGimbal);

  const gimbalMount = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.16, 0.18, 0.14, 10)),
    darkMetalMat
  );
  gimbalMount.position.y = 0.08;
  searchlightGimbal.add(gimbalMount);

  const gimbalDrum = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.20, 0.18, 0.34, 12)),
    darkMetalMat
  );
  gimbalDrum.rotation.x = Math.PI / 2;
  searchlightGimbal.add(gimbalDrum);

  const searchlightLens = new THREE.Mesh(
    trackGeo(new THREE.CircleGeometry(0.16, 12)),
    searchlightBulbMat
  );
  searchlightLens.position.z = 0.18;
  searchlightGimbal.add(searchlightLens);

  const searchlightLensAnchor = new THREE.Object3D();
  searchlightLensAnchor.position.set(0, 0, 0.24);
  searchlightGimbal.add(searchlightLensAnchor);

  const coneGeo = trackGeo(new THREE.ConeGeometry(1, 1, 18, 1, true));
  coneGeo.translate(0, -0.5, 0);
  coneGeo.rotateX(-Math.PI / 2);

  const coneCanvas = document.createElement('canvas');
  coneCanvas.width = 4;
  coneCanvas.height = 64;
  const coneCtx = coneCanvas.getContext('2d');
  if (coneCtx) {
    const grad = coneCtx.createLinearGradient(0, 0, 0, 64);
    grad.addColorStop(0.0, 'rgba(255, 248, 224, 0.92)');
    grad.addColorStop(0.22, 'rgba(255, 244, 210, 0.68)');
    grad.addColorStop(0.62, 'rgba(255, 240, 198, 0.28)');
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

  const poolTex = createSpotlightPoolTexture();
  textures.push(poolTex);
  const poolMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: poolTex,
      color: 0xfff3c4,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    })
  );
  const searchlightGroundPool = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(2, 2)),
    poolMat
  );
  searchlightGroundPool.rotation.x = -Math.PI / 2;
  searchlightGroundPool.visible = false;
  searchlightGroundPool.frustumCulled = false;
  searchlightGroundPool.renderOrder = 7;

  // === 8. AVIATION NAVIGATION, ANTI-COLLISION BEACON & DOUBLE-FLASH STROBES ===
  const glowTex = createGlowTexture();
  textures.push(glowTex);
  const navGlowSprites: THREE.Sprite[] = [];

  const addNavLight = (
    x: number,
    y: number,
    z: number,
    bulbMat: THREE.MeshStandardMaterial,
    spriteColor: number,
    spriteScale: number
  ): { bulb: THREE.Mesh; sprite: THREE.Sprite } => {
    const bulb = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.14, 8, 8)), bulbMat);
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

  // Port Red & Starboard Green nav lights on sponson outer shoulders
  const navRed = addNavLight(-1.74, 1.24, -1.8, navRedMat, 0xff3b3b, 3.6);
  const navGreen = addNavLight(1.74, 1.24, -1.8, navGreenMat, 0x22ff66, 3.6);
  // Rear white nav light at aft pylon trailing edge
  const navTail = addNavLight(0, 3.36, 7.12, navTailWhiteMat, 0xe2f2ff, 3.0);
  navGlowSprites.push(navRed.sprite, navGreen.sprite, navTail.sprite);

  // Red anti-collision beacon atop rear pylon + belly pulse
  const redBeaconTop = addNavLight(0, 4.94, 6.45, redBeaconMat, 0xff2828, 4.4);
  const redBeaconBelly = addNavLight(0, 0.84, 0.65, redBeaconMat, 0xff2828, 3.6);
  const redBeaconGlow = redBeaconTop.sprite;
  const redBeaconBellyGlow = redBeaconBelly.sprite;

  // Double-flash white strobes on front pylon crown & aft sponson shoulders
  const strobeTop = addNavLight(0, 4.02, -4.18, strobeMat, 0xffffff, 5.2);
  const strobeSprite = strobeTop.sprite;
  const beaconLightMesh = strobeTop.bulb;
  const strobeGlows: THREE.Sprite[] = [
    strobeSprite,
    addNavLight(-1.74, 1.32, 3.4, strobeMat, 0xffffff, 4.8).sprite,
    addNavLight(1.74, 1.32, 3.4, strobeMat, 0xffffff, 4.8).sprite,
  ];

  // === 9. TANDEM 3-BLADE COUNTER-ROTATING ROTORS (FRONT & TALLER REAR) ===
  const bladeLen = 5.45;
  const blurTex = createRotorBlurTexture(maxAnisotropy);
  textures.push(blurTex);

  const buildThreeBladeRotor = (
    mastX: number,
    mastY: number,
    mastZ: number,
    mastH: number,
    initialPhaseRad: number
  ): { rotorGroup: THREE.Group; rotorBlur: THREE.Mesh } => {
    const mast = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.18, 0.26, mastH, 10)),
      darkMetalMat
    );
    mast.position.set(mastX, mastY + mastH * 0.5, mastZ);
    bodyGroup.add(mast);

    // Metallic swashplate collar
    const swashplate = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.38, 0.42, 0.14, 12)),
      titaniumMat
    );
    swashplate.position.set(mastX, mastY + mastH * 0.62, mastZ);
    bodyGroup.add(swashplate);

    const rotorGroup = new THREE.Group();
    rotorGroup.position.set(mastX, mastY + mastH + 0.08, mastZ);
    rotorGroup.rotation.y = initialPhaseRad;
    bodyGroup.add(rotorGroup);

    // Articulated rotor hub + dome cap + 3 pitch-link clevises
    const hub = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.42, 0.48, 0.24, 12)),
      darkMetalMat
    );
    rotorGroup.add(hub);

    const hubCap = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.24, 0.38, 0.14, 12)),
      titaniumMat
    );
    hubCap.position.y = 0.16;
    rotorGroup.add(hubCap);

    // Striped blade geometry: UV u=0 at root -> u=1 at tip along +Z
    const singleBladeGeo = trackGeo(new THREE.BoxGeometry(0.38, 0.055, bladeLen));
    // Remap BoxGeometry UVs so span (+Z) maps cleanly across bladeTex width (0 -> 1)
    const posAttr = singleBladeGeo.getAttribute('position');
    const uvAttr = singleBladeGeo.getAttribute('uv');
    for (let v = 0; v < posAttr.count; v++) {
      const zLocal = posAttr.getZ(v); // -bladeLen/2 .. +bladeLen/2
      const xLocal = posAttr.getX(v);
      const uSpan = THREE.MathUtils.clamp((zLocal + bladeLen * 0.5) / bladeLen, 0, 1);
      const vChord = THREE.MathUtils.clamp((xLocal + 0.19) / 0.38, 0, 1);
      uvAttr.setXY(v, uSpan, vChord);
    }
    uvAttr.needsUpdate = true;

    for (let i = 0; i < 3; i++) {
      const angle = (i * Math.PI * 2) / 3;
      const pivot = new THREE.Group();
      pivot.rotation.y = angle;

      // Root grip cuff
      const cuff = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.24, 0.10, 0.72)),
        darkMetalMat
      );
      cuff.position.set(0, 0, 0.46);
      pivot.add(cuff);

      // Striped high-vis blade
      const blade = new THREE.Mesh(singleBladeGeo, bladeMat);
      blade.position.set(0, 0.01, bladeLen * 0.5 + 0.52);
      // Slight realistic upward coning angle
      blade.rotation.x = -0.016;
      pivot.add(blade);

      rotorGroup.add(pivot);
    }

    const blurMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: blurTex,
        transparent: true,
        opacity: 0.0,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );
    const rotorBlur = new THREE.Mesh(
      trackGeo(new THREE.CircleGeometry(bladeLen + 0.55, 32)),
      blurMat
    );
    rotorBlur.rotation.x = -Math.PI / 2;
    rotorBlur.position.y = 0.02;
    rotorGroup.add(rotorBlur);

    return { rotorGroup, rotorBlur };
  };

  // Front rotor: lower pylon (y = 3.92 + 0.28 mast = 4.28 hub height), phase 0
  const frontRotor = buildThreeBladeRotor(0, 3.92, -4.68, 0.28, 0);
  // Rear rotor: taller aft pylon (y = 4.82 + 0.32 mast = 5.22 hub height, +0.94m clear!),
  // phase offset by 60 deg (PI/3) so overlapping tandem discs intermesh cleanly!
  const rearRotor = buildThreeBladeRotor(0, 4.82, 5.75, 0.32, Math.PI / 3);

  // Dummy zero-scale tailRotorGroup & tailRotorBlur to satisfy PartnerHelicopterRig cleanly
  const tailRotorGroup = new THREE.Group();
  const tailRotorBlur = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(0.01, 0.01)),
    trackMat(new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }))
  );
  tailRotorBlur.visible = false;
  tailRotorGroup.visible = false;
  bodyGroup.add(tailRotorGroup);

  // === 10. BATCH STATIC MESHES (PARTNER NO-SHADOWS vs PLAYER SHADOWS) ===
  const noShadows = new Set<THREE.Material>([glassMat]);
  mergeStaticGroupByMaterial(cockpitExternalGroup, new Set(), trackGeo, noShadows);
  mergeStaticGroupByMaterial(
    frontRotor.rotorGroup,
    new Set<THREE.Object3D>([frontRotor.rotorBlur]),
    trackGeo,
    noShadows
  );
  mergeStaticGroupByMaterial(
    rearRotor.rotorGroup,
    new Set<THREE.Object3D>([rearRotor.rotorBlur]),
    trackGeo,
    noShadows
  );
  mergeStaticGroupByMaterial(
    bodyGroup,
    new Set<THREE.Object3D>([
      cockpitExternalGroup,
      frontRotor.rotorGroup,
      rearRotor.rotorGroup,
      tailRotorGroup,
      searchlightGimbal,
      beaconLightMesh,
    ]),
    trackGeo,
    noShadows
  );

  if (!isPlayer) {
    root.traverse((o) => {
      if (o instanceof THREE.Mesh) o.castShadow = false;
    });
  } else {
    root.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        const isTransparent = o.material === glassMat || (o.material as THREE.Material).transparent;
        o.castShadow =
          !isTransparent &&
          o !== frontRotor.rotorBlur &&
          o !== rearRotor.rotorBlur &&
          o !== beaconLightMesh;
        o.receiveShadow = true;
      }
    });
  }

  const updateRotors = (dt: number, rotorRpm: number) => {
    // Counter-rotating tandem rotors: front clockwise (+), rear counter-clockwise (-)
    const angularDelta = rotorRpm * 25.5 * dt;
    frontRotor.rotorGroup.rotation.y += angularDelta;
    rearRotor.rotorGroup.rotation.y -= angularDelta;
    const blurOp = THREE.MathUtils.clamp((rotorRpm - 0.38) * 1.15, 0, 0.56);
    (frontRotor.rotorBlur.material as THREE.MeshBasicMaterial).opacity = blurOp;
    (rearRotor.rotorBlur.material as THREE.MeshBasicMaterial).opacity = blurOp;
  };

  return {
    root,
    bodyGroup,
    cockpitExternalGroup,
    frontRotor,
    rearRotor,
    tailRotorGroup,
    tailRotorBlur,
    strobeMat,
    strobeSprite,
    strobeGlows,
    beaconLightMesh,
    redBeaconMat,
    redBeaconGlow,
    redBeaconBellyGlow,
    navRedMat,
    navGreenMat,
    navTailWhiteMat,
    navRedGlow: navRed.sprite,
    navGreenGlow: navGreen.sprite,
    navTailGlow: navTail.sprite,
    navGlowSprites,
    searchlightGimbal,
    searchlightLensAnchor,
    searchlightBulbMat,
    searchlightCone,
    searchlightGroundPool,
    updateRotors,
    trackGeo,
    trackMat,
    textures,
    dispose: () => {
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      textures.forEach((t) => t.dispose());
    },
  };
}

/**
 * Faithful replica of the Boeing CH-47 Chinook RFS firefighting tandem-rotor helicopter
 * for Eli 2 (Wingman 2).
 */
export function createChinookRFSRig(maxAnisotropy: number): PartnerHelicopterRig {
  const core = buildChinookRFSCore(maxAnisotropy, false);
  return {
    variant: 'chinook_rfs',
    root: core.root,
    bodyGroup: core.bodyGroup,
    mainRotorGroup: core.frontRotor.rotorGroup,
    mainRotorBlur: core.frontRotor.rotorBlur,
    tailRotorGroup: core.tailRotorGroup,
    tailRotorBlur: core.tailRotorBlur,
    strobeMat: core.strobeMat,
    strobeSprite: core.strobeSprite,
    strobeGlows: core.strobeGlows,
    redBeaconMat: core.redBeaconMat,
    redBeaconGlow: core.redBeaconGlow,
    redBeaconBellyGlow: core.redBeaconBellyGlow,
    navRedMat: core.navRedMat,
    navGreenMat: core.navGreenMat,
    navTailWhiteMat: core.navTailWhiteMat,
    navGlowSprites: core.navGlowSprites,
    searchlightGimbal: core.searchlightGimbal,
    searchlightLensAnchor: core.searchlightLensAnchor,
    searchlightBulbMat: core.searchlightBulbMat,
    searchlightCone: core.searchlightCone,
    searchlightGroundPool: core.searchlightGroundPool,
    updateRotors: core.updateRotors,
    dispose: core.dispose,
  };
}

/**
 * Full player-pilotable Boeing CH-47D Chinook RFS rig (`chinook`) with SpotLight searchlight,
 * heavy-lift Bambi Bucket, rescue hoist & ventral anchors, landing guide marker, shadows,
 * unobstructed 1st-person cockpit view, and counter-rotating tandem rotors.
 */
export function createPlayerChinookRFSRig(maxAnisotropy: number): HelicopterRig {
  const core = buildChinookRFSCore(maxAnisotropy, true);
  const { trackGeo, trackMat, textures } = core;

  // Player SpotLight + target aligned to chin searchlight gimbal
  const searchlight = new THREE.SpotLight(0xfffaf0, 0, 520, SEARCHLIGHT_SPOT_ANGLE, 0.25, 0.5);
  searchlight.position.copy(core.searchlightGimbal.position);
  const searchlightTarget = new THREE.Object3D();
  searchlightTarget.position.set(0, -18, -32);
  searchlight.target = searchlightTarget;

  // Ventral cargo hook & Starboard rescue hoist anchors
  const bellyNozzleAnchor = new THREE.Object3D();
  bellyNozzleAnchor.position.set(0, 0.72, 0.2);
  core.bodyGroup.add(bellyNozzleAnchor);

  const winchAnchor = new THREE.Object3D();
  winchAnchor.position.set(1.36, 2.25, -4.05);
  core.bodyGroup.add(winchAnchor);

  // Heavy-Lift Bambi Bucket pendulum rig (scaled 1.28x for heavy CH-47D firefighting lift)
  const bucketPivot = new THREE.Group();
  bucketPivot.visible = false;

  const cableMetalMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.45, metalness: 0.72 })
  );
  const accentStrapMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.34, metalness: 0.14 })
  );
  const orangeBucketMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.38, metalness: 0.1 })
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
    trackGeo(new THREE.CylinderGeometry(0.15, 0.15, 0.24, 10)),
    cableMetalMat
  );
  hookRing.position.y = -0.12;
  bucketPivot.add(hookRing);

  const mainCableLen = BAMBI_CABLE_LENGTH - 1.65;
  const cableMesh = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.042, 0.042, mainCableLen, 6)),
    cableMetalMat
  );
  cableMesh.position.y = -mainCableLen / 2 - 0.1;
  bucketPivot.add(cableMesh);

  const bridleY = -mainCableLen - 0.1;
  const strapGeo = trackGeo(new THREE.CylinderGeometry(0.026, 0.026, 1.45, 6));
  for (let i = 0; i < 4; i++) {
    const ang = (i * Math.PI) / 2 + Math.PI / 4;
    const strap = new THREE.Mesh(strapGeo, accentStrapMat);
    strap.position.set(Math.cos(ang) * 0.54, bridleY - 0.56, Math.sin(ang) * 0.54);
    strap.rotation.z = Math.cos(ang) * 0.62;
    strap.rotation.x = -Math.sin(ang) * 0.62;
    bucketPivot.add(strap);
  }

  const bucketCenterY = -BAMBI_CABLE_LENGTH;
  const bucketBody = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(1.24, 0.72, 1.68, 16)),
    orangeBucketMat
  );
  bucketBody.position.y = bucketCenterY;
  bucketBody.castShadow = true;
  bucketPivot.add(bucketBody);

  const bucketRim = new THREE.Mesh(
    trackGeo(new THREE.TorusGeometry(1.24, 0.095, 8, 20)),
    accentStrapMat
  );
  bucketRim.rotation.x = Math.PI / 2;
  bucketRim.position.y = bucketCenterY + 0.82;
  bucketPivot.add(bucketRim);

  const bucketBand = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(1.06, 0.94, 0.26, 16)),
    accentStrapMat
  );
  bucketBand.position.y = bucketCenterY + 0.06;
  bucketPivot.add(bucketBand);

  const dumpValve = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.38, 0.28, 0.36, 12)),
    cableMetalMat
  );
  dumpValve.position.y = bucketCenterY - 0.92;
  bucketPivot.add(dumpValve);

  const bucketWaterMesh = new THREE.Mesh(
    trackGeo(new THREE.CircleGeometry(1.16, 16)),
    bucketWaterMat
  );
  bucketWaterMesh.rotation.x = -Math.PI / 2;
  bucketWaterMesh.position.y = bucketCenterY + 0.76;
  bucketWaterMesh.visible = false;
  bucketPivot.add(bucketWaterMesh);

  const bucketNozzleAnchor = new THREE.Object3D();
  bucketNozzleAnchor.position.set(0, bucketCenterY - 1.05, 0);
  bucketPivot.add(bucketNozzleAnchor);

  mergeStaticGroupByMaterial(
    bucketPivot,
    new Set<THREE.Object3D>([bucketWaterMesh]),
    trackGeo,
    new Set<THREE.Material>()
  );

  // Ground-projected landing guide ring sized for CH-47D footprint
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
  const landingMarker = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(11.6, 11.6)),
    landingMarkerMat
  );
  landingMarker.rotation.x = -Math.PI / 2;
  landingMarker.renderOrder = 6;

  // Pilot cockpit camera anchored just inside upper forward nose brow
  const cockpitCamLocalPos = new THREE.Vector3(0, 2.34, -5.82);

  return {
    helicopterId: 'chinook',
    hasIntegratedTank: false,
    root: core.root,
    bodyGroup: core.bodyGroup,
    mainRotorGroup: core.frontRotor.rotorGroup,
    mainRotorBlur: core.frontRotor.rotorBlur,
    tailRotorGroup: core.tailRotorGroup,
    tailRotorBlur: core.tailRotorBlur,
    beaconLightMesh: core.beaconLightMesh,
    beaconMat: core.strobeMat,
    beaconGlow: core.strobeSprite,
    navRedMat: core.navRedMat,
    navGreenMat: core.navGreenMat,
    navTailWhiteMat: core.navTailWhiteMat,
    navRedGlow: core.navRedGlow,
    navGreenGlow: core.navGreenGlow,
    navTailGlow: core.navTailGlow,
    redBeaconMat: core.redBeaconMat,
    redBeaconGlow: core.redBeaconGlow,
    redBeaconBellyGlow: core.redBeaconBellyGlow,
    strobeMat: core.strobeMat,
    strobeGlows: core.strobeGlows,
    searchlightGimbal: core.searchlightGimbal,
    searchlight,
    searchlightTarget,
    searchlightCone: core.searchlightCone,
    searchlightBulbMat: core.searchlightBulbMat,
    landingMarker,
    landingMarkerMat,
    bucketPivot,
    bucketWaterMesh,
    bucketNozzleAnchor,
    bellyNozzleAnchor,
    winchAnchor,
    cockpitCamLocalPos,
    updateRotors: core.updateRotors,
    applyLivery: () => {
      // Preserve authentic NSW RFS red/white/black livery, striped blades, and markings
    },
    setCockpitView: (active: boolean) => {
      core.cockpitExternalGroup.visible = !active;
    },
    dispose: () => {
      core.dispose();
    },
  };
}

