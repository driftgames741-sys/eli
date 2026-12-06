import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mergeStaticGroupByMaterial } from './DauphinModel';
import { createLandingMarkerTexture, createRotorBlurTexture } from './ProceduralTextures';
import { BAMBI_CABLE_LENGTH, SEARCHLIGHT_SPOT_ANGLE, type HelicopterRig } from './HelicopterModel';

interface TeardropStation {
  z: number;
  yCenter: number;
  halfWidth: number;
  halfHeightTop: number;
  halfHeightBot: number;
  roundness: number; // 2.0 = pure ellipse/oval, 2.25 = softly full oval (never boxy!)
}

function sampleStation(stations: TeardropStation[], z: number): TeardropStation {
  if (z <= stations[0].z) return { ...stations[0], z };
  const last = stations[stations.length - 1];
  if (z >= last.z) return { ...last, z };

  for (let i = 0; i < stations.length - 1; i++) {
    const a = stations[i];
    const b = stations[i + 1];
    if (z >= a.z && z <= b.z) {
      const t = (z - a.z) / Math.max(0.0001, b.z - a.z);
      // Smooth Hermite blend so silhouette curves seamlessly with zero creases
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

function evalOvalPoint(
  st: TeardropStation,
  theta: number,
  outwardOffset: number,
  out: THREE.Vector3
): THREE.Vector3 {
  const exp = 2 / Math.max(1.8, st.roundness);
  const c = Math.cos(theta);
  const sn = Math.sin(theta);
  const sx = Math.sign(c) * Math.pow(Math.abs(c), exp);
  const sy = Math.sign(sn) * Math.pow(Math.abs(sn), exp);

  const x = sx * (st.halfWidth + outwardOffset);
  const h = sy >= 0 ? st.halfHeightTop : st.halfHeightBot;
  const y = st.yCenter + sy * (h + outwardOffset);
  return out.set(x, y, st.z);
}

function evalOvalSideX(st: TeardropStation, y: number, outwardOffset: number): number {
  const dy = y - st.yCenter;
  const h = dy >= 0 ? st.halfHeightTop : st.halfHeightBot;
  const sy = THREE.MathUtils.clamp(Math.abs(dy) / Math.max(0.05, h), 0, 0.96);
  const p = Math.max(1.8, st.roundness);
  const sx = Math.pow(Math.max(0.01, 1 - Math.pow(sy, p)), 1 / p);
  return sx * st.halfWidth + outwardOffset;
}

/**
 * Watertight 360° lofted oval/teardrop hull along +Z (nose -> tail), with optional per-quad
 * cutout predicate so semi-transparent curved windows open cleanly into the 3D cabin interior.
 */
function buildTeardropLoftGeometry(
  stations: TeardropStation[],
  radialSegments = 56,
  capFront = true,
  capBack = true,
  ringZOffset?: (stationIdx: number, numStations: number, theta: number) => number,
  skipQuad?: (x: number, y: number, z: number, theta: number) => boolean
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
      evalOvalPoint(st, theta, 0, tmp);
      if (ringZOffset) {
        tmp.z += ringZOffset(s, numStations, theta);
      }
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

      if (skipQuad) {
        const mx =
          (positions[a * 3] + positions[b * 3] + positions[c * 3] + positions[d * 3]) * 0.25;
        const my =
          (positions[a * 3 + 1] +
            positions[b * 3 + 1] +
            positions[c * 3 + 1] +
            positions[d * 3 + 1]) *
          0.25;
        const mz =
          (positions[a * 3 + 2] +
            positions[b * 3 + 2] +
            positions[c * 3 + 2] +
            positions[d * 3 + 2]) *
          0.25;
        const thetaMid = ((r + 0.5) / radialSegments) * Math.PI * 2;
        if (skipQuad(mx, my, mz, thetaMid)) continue;
      }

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
    const lastIdx = numStations - 1;
    const stN = stations[lastIdx];
    const centerIdx = positions.length / 3;
    positions.push(0, stN.yCenter, stN.z);
    uvs.push(0.5, 1);
    const base = lastIdx * ringVerts;
    for (let r = 0; r < radialSegments; r++) {
      indices.push(centerIdx, base + r, base + r + 1);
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
 * Projects a distortion-free transparent decal onto any lofted oval sidewall in exact (z, y) coords.
 */
function buildOvalSideDecal(
  stations: TeardropStation[],
  zStart: number,
  zEnd: number,
  yBottom: number,
  yTop: number,
  side: -1 | 1,
  outwardOffset: number,
  zSegs = 16,
  ySegs = 8
): THREE.BufferGeometry {
  const cols = ySegs + 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let s = 0; s <= zSegs; s++) {
    const uFrac = s / zSegs;
    const z = THREE.MathUtils.lerp(zStart, zEnd, uFrac);
    const st = sampleStation(stations, z);

    for (let i = 0; i <= ySegs; i++) {
      const vFrac = i / ySegs;
      const y = THREE.MathUtils.lerp(yBottom, yTop, vFrac);
      const x = side * evalOvalSideX(st, y, outwardOffset);
      positions.push(x, y, z);
      uvs.push(side > 0 ? 1 - uFrac : uFrac, vFrac);
    }
  }

  for (let s = 0; s < zSegs; s++) {
    for (let i = 0; i < ySegs; i++) {
      const a = s * cols + i;
      const b = a + 1;
      const c = (s + 1) * cols + i;
      const d = c + 1;
      if (side > 0) {
        indices.push(a, b, c);
        indices.push(b, d, c);
      } else {
        indices.push(a, c, b);
        indices.push(b, c, d);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Creates a rounded polygon THREE.Shape or THREE.Path from 2D corner points. */
function createRoundedPolyPath(
  pts: Array<[number, number]>,
  cornerRadius: number,
  asShape = false
): THREE.Shape | THREE.Path {
  const path = asShape ? new THREE.Shape() : new THREE.Path();
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n];
    const curr = pts[i];
    const next = pts[(i + 1) % n];

    const v1x = prev[0] - curr[0];
    const v1y = prev[1] - curr[1];
    const l1 = Math.hypot(v1x, v1y);
    const v2x = next[0] - curr[0];
    const v2y = next[1] - curr[1];
    const l2 = Math.hypot(v2x, v2y);

    const r = Math.min(cornerRadius, l1 * 0.42, l2 * 0.42);
    const pStartX = curr[0] + (v1x / Math.max(0.0001, l1)) * r;
    const pStartY = curr[1] + (v1y / Math.max(0.0001, l1)) * r;
    const pEndX = curr[0] + (v2x / Math.max(0.0001, l2)) * r;
    const pEndY = curr[1] + (v2y / Math.max(0.0001, l2)) * r;

    if (i === 0) {
      path.moveTo(pStartX, pStartY);
    } else {
      path.lineTo(pStartX, pStartY);
    }
    path.quadraticCurveTo(curr[0], curr[1], pEndX, pEndY);
  }
  path.closePath();
  return path;
}

/**
 * Watertight XY edge-midpoint subdivision so projected window glass & flush crimson frames bend
 * seamlessly across the compound-curved oval teardrop skin with zero faceting.
 */
function subdivideXY(
  sourceGeo: THREE.BufferGeometry,
  maxEdgeLen: number,
  passes = 3
): THREE.BufferGeometry {
  const nonIdx = sourceGeo.index ? sourceGeo.toNonIndexed() : sourceGeo;
  const srcPos = nonIdx.getAttribute('position');
  let arr: number[] = Array.from(srcPos.array as ArrayLike<number>);
  if (nonIdx !== sourceGeo) nonIdx.dispose();

  const maxSq = maxEdgeLen * maxEdgeLen;
  const distSqXY = (ax: number, ay: number, bx: number, by: number): number => {
    const dx = ax - bx;
    const dy = ay - by;
    return dx * dx + dy * dy;
  };

  for (let p = 0; p < passes; p++) {
    const next: number[] = [];
    const pushTri = (
      a: [number, number, number],
      b: [number, number, number],
      c: [number, number, number]
    ): void => {
      next.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    };
    const mid = (
      a: [number, number, number],
      b: [number, number, number]
    ): [number, number, number] => [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5, (a[2] + b[2]) * 0.5];

    let anySplit = false;
    for (let i = 0; i < arr.length; i += 9) {
      const v0: [number, number, number] = [arr[i], arr[i + 1], arr[i + 2]];
      const v1: [number, number, number] = [arr[i + 3], arr[i + 4], arr[i + 5]];
      const v2: [number, number, number] = [arr[i + 6], arr[i + 7], arr[i + 8]];

      const s01 = distSqXY(v0[0], v0[1], v1[0], v1[1]) > maxSq;
      const s12 = distSqXY(v1[0], v1[1], v2[0], v2[1]) > maxSq;
      const s20 = distSqXY(v2[0], v2[1], v0[0], v0[1]) > maxSq;
      const count = (s01 ? 1 : 0) + (s12 ? 1 : 0) + (s20 ? 1 : 0);

      if (count === 0) {
        pushTri(v0, v1, v2);
      } else {
        anySplit = true;
        if (count === 3) {
          const m01 = mid(v0, v1);
          const m12 = mid(v1, v2);
          const m20 = mid(v2, v0);
          pushTri(v0, m01, m20);
          pushTri(m01, v1, m12);
          pushTri(m20, m12, v2);
          pushTri(m01, m12, m20);
        } else if (count === 1) {
          let a = v0,
            b = v1,
            c = v2;
          if (s12) {
            a = v1;
            b = v2;
            c = v0;
          } else if (s20) {
            a = v2;
            b = v0;
            c = v1;
          }
          const m = mid(a, b);
          pushTri(a, m, c);
          pushTri(m, b, c);
        } else {
          let a = v0,
            b = v1,
            c = v2;
          if (!s01) {
            a = v1;
            b = v2;
            c = v0;
          } else if (!s12) {
            a = v2;
            b = v0;
            c = v1;
          }
          const mAB = mid(a, b);
          const mBC = mid(b, c);
          pushTri(mAB, b, mBC);
          pushTri(a, mAB, mBC);
          pushTri(a, mBC, c);
        }
      }
    }
    arr = next;
    if (!anySplit) break;
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
  return out;
}

/** Tests whether a 2D point lies inside a convex/simple CCW polygon with an inward margin `inset`. */
function isPointInsidePoly(px: number, py: number, pts: Array<[number, number]>, inset = 0): boolean {
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const ex = b[0] - a[0];
    const ey = b[1] - a[1];
    const len = Math.hypot(ex, ey);
    if (len < 1e-6) continue;
    // Signed distance to left of directed edge (a -> b)
    const cross = (ex * (py - a[1]) - ey * (px - a[0])) / len;
    if (cross < inset) return false;
  }
  return true;
}

/** Expands a convex CCW polygon outward by `margin` meters along vertex bisectors. */
function expandPoly2D(pts: Array<[number, number]>, margin: number): Array<[number, number]> {
  const n = pts.length;
  const out: Array<[number, number]> = [];
  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n];
    const curr = pts[i];
    const next = pts[(i + 1) % n];

    // Outward normals of incoming & outgoing edges (right-hand normal for CCW polygon)
    const e1x = curr[0] - prev[0];
    const e1y = curr[1] - prev[1];
    const l1 = Math.hypot(e1x, e1y) || 1;
    const n1x = e1y / l1;
    const n1y = -e1x / l1;

    const e2x = next[0] - curr[0];
    const e2y = next[1] - curr[1];
    const l2 = Math.hypot(e2x, e2y) || 1;
    const n2x = e2y / l2;
    const n2y = -e2x / l2;

    let bx = n1x + n2x;
    let by = n1y + n2y;
    const bl = Math.hypot(bx, by) || 1;
    bx /= bl;
    by /= bl;
    const denom = Math.max(0.45, bx * n1x + by * n1y);
    const step = margin / denom;
    out.push([curr[0] + bx * step, curr[1] + by * step]);
  }
  return out;
}

function createGlowTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 1, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(255, 255, 255, 1.0)');
  grad.addColorStop(0.28, 'rgba(255, 255, 255, 0.72)');
  grad.addColorStop(0.6, 'rgba(255, 255, 255, 0.18)');
  grad.addColorStop(1, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function drawBrazilFlag(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number
): void {
  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
  ctx.fillRect(x - 3, y - 3, w + 6, h + 6);

  ctx.fillStyle = '#009c3b';
  ctx.fillRect(x, y, w, h);

  const cx = x + w * 0.5;
  const cy = y + h * 0.5;
  const padX = w * 0.085;
  const padY = h * 0.12;
  ctx.fillStyle = '#ffdf00';
  ctx.beginPath();
  ctx.moveTo(cx, y + padY);
  ctx.lineTo(x + w - padX, cy);
  ctx.lineTo(cx, y + h - padY);
  ctx.lineTo(x + padX, cy);
  ctx.closePath();
  ctx.fill();

  const r = h * 0.275;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();

  ctx.fillStyle = '#002776';
  ctx.fillRect(cx - r, cy - r, r * 2, r * 2);

  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = Math.max(3, r * 0.22);
  ctx.beginPath();
  ctx.arc(cx - r * 0.18, cy + r * 1.48, r * 1.65, -Math.PI * 0.72, -Math.PI * 0.25);
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  const stars: Array<[number, number, number]> = [
    [0.06, -0.34, 1.5],
    [-0.36, 0.22, 1.4],
    [-0.14, 0.34, 1.5],
    [0.05, 0.28, 1.6],
    [0.24, 0.38, 1.4],
    [0.42, 0.24, 1.3],
    [-0.02, 0.52, 1.3],
  ];
  for (const [sx, sy, sr] of stars) {
    ctx.beginPath();
    ctx.arc(cx + sx * r, cy + sy * r, sr, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  ctx.restore();
}

function createDoghouseDecalTexture(
  maxAnisotropy: number,
  flank: 'left' | 'right'
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const flagW = 166;
  const flagH = 114;
  const centerY = 128;

  if (flank === 'left') {
    drawBrazilFlag(ctx, 175, centerY - flagH * 0.5, flagW, flagH);
    ctx.save();
    ctx.translate(382, centerY + 4);
    ctx.scale(0.84, 1.08);
    ctx.font = '800 94px "Arial Narrow", "Roboto Condensed", "Inter", Arial, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.32)';
    ctx.shadowBlur = 4;
    ctx.fillText('PT-OPS', 0, 0);
    ctx.restore();
  } else {
    ctx.save();
    ctx.translate(642, centerY + 4);
    ctx.scale(0.84, 1.08);
    ctx.font = '800 94px "Arial Narrow", "Roboto Condensed", "Inter", Arial, sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.32)';
    ctx.shadowBlur = 4;
    ctx.fillText('PT-OPS', 0, 0);
    ctx.restore();
    drawBrazilFlag(ctx, 683, centerY - flagH * 0.5, flagW, flagH);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(maxAnisotropy, 8);
  tex.needsUpdate = true;
  return tex;
}

function createFdmaDoorTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(46, 58, 420, 20);
  ctx.fillRect(46, 178, 420, 20);
  ctx.fillRect(46, 94, 40, 68);
  ctx.fillRect(426, 94, 40, 68);

  ctx.font = '900 82px "Inter", "Segoe UI", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.25)';
  ctx.shadowBlur = 3;
  ctx.fillText('FDMA', 256, 130);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(maxAnisotropy, 8);
  tex.needsUpdate = true;
  return tex;
}

function createTailFinDecalTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  ctx.save();
  ctx.translate(256, 76);
  ctx.fillStyle = '#181c24';
  ctx.beginPath();
  ctx.arc(0, 0, 28, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 3.5;
  ctx.stroke();

  ctx.fillStyle = '#facc15';
  ctx.beginPath();
  ctx.moveTo(0, -16);
  ctx.lineTo(12, 10);
  ctx.lineTo(0, 4);
  ctx.lineTo(-12, 10);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  ctx.font = '900 58px "Inter", "Segoe UI", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#161a22';
  ctx.fillText('AS365 N3', 256, 158);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(maxAnisotropy, 8);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Builds the exclusive 3D **Airbus AS365 N3 Dauphin** model for the **Mako (Executive Transport)**
 * aircraft in the Hangar:
 * - Single continuous 360° aerodynamic teardrop loft (elliptical/oval cross-sections, zero 90°
 *   boxy corners from nose tip all the way through the slender tail boom into the circular Fenestron).
 * - Full glossy rescue-red livery (`0xcc0e18`, clearcoat 1.0, NO white belly) with only the smooth
 *   drooped dolphin radome tip in glossy white (`0xf8fafc`).
 * - Flush compound-curved wraparound dual windshield + slim center pillar + 2 bluish curved eyebrow
 *   windows + 2 small rounded chin windows + faithful 3-door sequence (1st pilot door with stacked
 *   narrower upper & small lower windows, 2nd large wide door + FDMA, 3rd aligned rear window).
 * - Semi-transparent clearcoat glass (`0x0a141e`, opacity 0.72) subtly showing the dark 3D interior.
 * - Long rounded doghouse with twin discreet front air intakes, brushed dark-metal exhausts
 *   (`#252830`, metalness 0.85), crisp Brazil flag + `PT-OPS` on both flanks, right-side red rescue
 *   hoist on thin black struts, 100% circular Fenestron (10 blades), swept horizontal stabilizer
 *   endplates, curved tail bumper, 4-blade main rotor, and clean retractable tricycle landing gear.
 */
export function createMakoDauphinRig(maxAnisotropy: number): HelicopterRig {
  const root = new THREE.Group();
  root.name = 'Mako_AS365_N3_Dauphin';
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

  // === MATERIALS (100% Glossy Rescue Red #cc0e18 + Semi-Transparent Clearcoat Glass) ===
  const DEFAULT_PRIMARY = 0xcc0e18;
  const DEFAULT_SECONDARY = 0xf8fafc;
  const DEFAULT_ACCENT = 0xfacc15;

  const primaryMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: DEFAULT_PRIMARY,
      roughness: 0.16,
      metalness: 0.12,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
      flatShading: false,
    })
  );

  const secondaryMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: DEFAULT_SECONDARY,
      roughness: 0.15,
      metalness: 0.08,
      clearcoat: 1.0,
      clearcoatRoughness: 0.1,
      flatShading: false,
    })
  );

  const accentMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: DEFAULT_ACCENT,
      roughness: 0.24,
      metalness: 0.16,
      clearcoat: 0.85,
      clearcoatRoughness: 0.16,
    })
  );

  // Semi-transparent reflective clearcoat aviation glass revealing cockpit & cabin interior
  const cockpitGlassMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x0a141e,
      roughness: 0.08,
      metalness: 0.25,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );

  // Dark bluish overhead curved eyebrow windows
  const eyebrowGlassMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x0b2c40,
      roughness: 0.08,
      metalness: 0.25,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      transparent: true,
      opacity: 0.74,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      side: THREE.DoubleSide,
    })
  );

  const darkMetalMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x202733,
      roughness: 0.36,
      metalness: 0.76,
    })
  );

  // Brushed dark metallic rear turbine exhaust pipes (#252830, metalness 0.85)
  const exhaustMetalMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x252830,
      roughness: 0.34,
      metalness: 0.85,
      side: THREE.DoubleSide,
    })
  );

  const chromeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xdbe4ef,
      roughness: 0.16,
      metalness: 0.92,
    })
  );

  const tireMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x161a20,
      roughness: 0.88,
      metalness: 0.06,
    })
  );

  const exhaustBoreMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x070a0f,
      roughness: 0.96,
      metalness: 0.15,
    })
  );

  const interiorDarkMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x111720,
      roughness: 0.9,
      metalness: 0.08,
    })
  );

  const seatMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x263244,
      roughness: 0.82,
      metalness: 0.08,
    })
  );

  const avionicsCyanMat = trackMat(new THREE.MeshBasicMaterial({ color: 0x38bdf8 }));
  const avionicsGreenMat = trackMat(new THREE.MeshBasicMaterial({ color: 0x34d399 }));

  const bladeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x242a34,
      roughness: 0.44,
      metalness: 0.32,
    })
  );

  const bladeStripeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      roughness: 0.28,
      metalness: 0.1,
    })
  );

  const orangeBucketMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.42, metalness: 0.08 })
  );
  const bucketWaterMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.14, metalness: 0.2 })
  );

  // Emissive-only aviation lighting (zero duplicate SpotLight/PointLight!)
  const beaconMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xffffff,
      emissiveIntensity: 2.6,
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
  const landingLightMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xfffef0,
      emissive: 0xfff6cf,
      emissiveIntensity: 3.4,
      roughness: 0.1,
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

  const glowTex = createGlowTexture();
  textures.push(glowTex);

  const cockpitHideOnFirstPerson: THREE.Object3D[] = [];

  // === 1. UNIFIED 360° AERODYNAMIC TEARDROP LOFT (NO BOXES, PURE SMOOTH OVALS FROM NOSE TO FENESTRON) ===
  // Top/Bottom view: classic elongated teardrop (narrow rounded nose -> swelling cabin -> continuous taper into slender tail boom)
  // Front view: pure smooth oval (roundness 2.00 .. 2.28), never rectangular!
  const teardropStations: TeardropStation[] = [
    { z: -4.95, yCenter: 0.84, halfWidth: 0.05, halfHeightTop: 0.055, halfHeightBot: 0.05, roundness: 2.0 },
    { z: -4.84, yCenter: 0.87, halfWidth: 0.34, halfHeightTop: 0.21, halfHeightBot: 0.18, roundness: 2.0 },
    { z: -4.64, yCenter: 0.92, halfWidth: 0.60, halfHeightTop: 0.33, halfHeightBot: 0.27, roundness: 2.05 },
    { z: -4.38, yCenter: 0.98, halfWidth: 0.79, halfHeightTop: 0.40, halfHeightBot: 0.35, roundness: 2.1 },
    { z: -4.10, yCenter: 1.04, halfWidth: 0.92, halfHeightTop: 0.43, halfHeightBot: 0.41, roundness: 2.15 },
    { z: -3.80, yCenter: 1.08, halfWidth: 0.99, halfHeightTop: 0.45, halfHeightBot: 0.46, roundness: 2.18 },
    { z: -3.40, yCenter: 1.22, halfWidth: 1.06, halfHeightTop: 0.62, halfHeightBot: 0.62, roundness: 2.2 },
    { z: -2.90, yCenter: 1.38, halfWidth: 1.12, halfHeightTop: 0.80, halfHeightBot: 0.80, roundness: 2.24 },
    { z: -2.38, yCenter: 1.50, halfWidth: 1.16, halfHeightTop: 0.95, halfHeightBot: 0.93, roundness: 2.28 },
    { z: -1.75, yCenter: 1.52, halfWidth: 1.18, halfHeightTop: 0.97, halfHeightBot: 0.96, roundness: 2.28 },
    { z: 0.55, yCenter: 1.52, halfWidth: 1.18, halfHeightTop: 0.97, halfHeightBot: 0.96, roundness: 2.28 },
    { z: 1.55, yCenter: 1.55, halfWidth: 1.08, halfHeightTop: 0.92, halfHeightBot: 0.90, roundness: 2.22 },
    { z: 2.35, yCenter: 1.66, halfWidth: 0.82, halfHeightTop: 0.77, halfHeightBot: 0.74, roundness: 2.14 },
    { z: 3.45, yCenter: 1.82, halfWidth: 0.53, halfHeightTop: 0.57, halfHeightBot: 0.54, roundness: 2.08 },
    { z: 4.90, yCenter: 1.96, halfWidth: 0.37, halfHeightTop: 0.43, halfHeightBot: 0.40, roundness: 2.04 },
    { z: 6.75, yCenter: 2.05, halfWidth: 0.27, halfHeightTop: 0.34, halfHeightBot: 0.32, roundness: 2.0 },
    { z: 8.94, yCenter: 2.12, halfWidth: 0.21, halfHeightTop: 0.29, halfHeightBot: 0.27, roundness: 2.0 },
  ];

  // Window cutout definitions shared between the crimson teardrop loft and the flush curved glass/bezels:
  // 5 side windows per flank (exact AS365 N3 sequence):
  //   1. Small rounded chin window right under windshield corner
  //   2. 1st pilot door UPPER window (narrower vertical window raked along windshield)
  //   3. 1st pilot door LOWER small rounded window (separated by horizontal crimson bar)
  //   4. 2nd central sliding door LARGE wide rounded-rectangle window
  //   5. 3rd rear cabin medium/large rounded-rectangle window (same height alignment)
  const sideWindowDefs: Array<{ pts: Array<[number, number]>; r: number; isChin?: boolean }> = [
    {
      // 1. Small rounded chin window below front windshield corner
      pts: [
        [-3.58, 0.90],
        [-3.02, 0.86],
        [-2.98, 1.16],
        [-3.48, 1.18],
      ],
      r: 0.1,
      isChin: true,
    },
    {
      // 2. 1st Door (Pilot/Copilot) UPPER window — narrower, raked front edge matching windshield
      pts: [
        [-2.82, 1.38],
        [-1.50, 1.38],
        [-1.50, 2.20],
        [-2.14, 2.20],
      ],
      r: 0.14,
    },
    {
      // 3. 1st Door (Pilot/Copilot) LOWER small rounded window below crimson bar
      pts: [
        [-2.38, 0.88],
        [-1.56, 0.88],
        [-1.56, 1.22],
        [-2.32, 1.22],
      ],
      r: 0.09,
    },
    {
      // 4. 2nd Door (Central Crew / Emergency) — large wide rounded-rectangle window
      pts: [
        [-1.28, 1.38],
        [0.42, 1.38],
        [0.42, 2.20],
        [-1.28, 2.20],
      ],
      r: 0.16,
    },
    {
      // 5. 3rd Window (Rear Cabin) — medium/large rounded-rectangle window aligned at same height
      pts: [
        [0.64, 1.38],
        [1.60, 1.38],
        [1.60, 2.20],
        [0.64, 2.20],
      ],
      r: 0.15,
    },
  ];

  // Wraparound windshield & overhead eyebrow boundary functions in (s = |theta - pi/2| / (pi/2))
  const evalWsZFront = (s: number): number => -3.76 + 0.56 * s * s;
  const evalWsZBack = (s: number): number => -2.44 + 0.14 * s * s;

  // 1A. Glossy White Rounded Dolphin Radome Nose Tip (z = -4.95 .. -4.14 with organic curved paint seam)
  const radomeStations: TeardropStation[] = [];
  for (let i = 0; i <= 14; i++) {
    const z = THREE.MathUtils.lerp(-4.95, -4.14, i / 14);
    radomeStations.push(sampleStation(teardropStations, z));
  }
  const radomeMesh = new THREE.Mesh(
    trackGeo(
      buildTeardropLoftGeometry(radomeStations, 48, true, true, (s, n, theta) => {
        const v = s / Math.max(1, n - 1);
        return -0.08 * Math.sin(theta) * Math.pow(v, 1.5);
      })
    ),
    secondaryMat
  );
  radomeMesh.castShadow = true;
  radomeMesh.receiveShadow = true;
  bodyGroup.add(radomeMesh);

  // 1B. Continuous 100% Red Teardrop Fuselage & Slender Tail Boom (z = -4.15 .. +8.94, zero white belly!)
  // High-resolution z-sampling across cabin/windshield so window cutouts open cleanly into the dark interior.
  const hullZList: number[] = [];
  for (let i = 0; i <= 76; i++) {
    hullZList.push(THREE.MathUtils.lerp(-4.15, 1.85, i / 76));
  }
  for (let i = 1; i <= 32; i++) {
    hullZList.push(THREE.MathUtils.lerp(1.85, 8.94, i / 32));
  }
  const crimsonHullStations: TeardropStation[] = hullZList.map((z) =>
    sampleStation(teardropStations, z)
  );

  const crimsonHullMesh = new THREE.Mesh(
    trackGeo(
      buildTeardropLoftGeometry(
        crimsonHullStations,
        64,
        true,
        true,
        (s, _n, theta) => {
          // Match the exact curved radome seam on the first 6 rings, fading smoothly to 0
          if (s >= 6) return 0;
          return -0.08 * Math.sin(theta) * (1 - s / 6);
        },
        (mx, my, mz, thetaMid) => {
          // Skip interior quads inside the 2 wraparound curved windshields (inset 0.04m so bezel seals cleanly)
          if (mz > -3.80 && mz < -2.36 && my > 1.24) {
            const s = Math.abs(thetaMid - Math.PI * 0.5) / (Math.PI * 0.5);
            if (s > 0.09 && s < 0.67) {
              const zf = evalWsZFront(s) + 0.06;
              const zb = evalWsZBack(s) - 0.06;
              if (mz > zf && mz < zb) return true;
            }
          }
          // Skip interior quads inside the 5 side windows on BOTH flanks (inset 0.035m for crisp crimson bezel seal)
          if (Math.abs(mx) > 0.55 && mz > -3.65 && mz < 1.65 && my > 0.82 && my < 2.24) {
            for (const w of sideWindowDefs) {
              if (isPointInsidePoly(mz, my, w.pts, 0.035)) return true;
            }
          }
          return false;
        }
      )
    ),
    primaryMat
  );
  crimsonHullMesh.castShadow = true;
  crimsonHullMesh.receiveShadow = true;
  bodyGroup.add(crimsonHullMesh);

  // Twin small dark-metal Pitot probes emerging cleanly from the lower sides of the nose
  for (const side of [-1, 1]) {
    const pitotMount = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.022, 0.028, 0.14, 8)),
      darkMetalMat
    );
    pitotMount.rotation.z = side * Math.PI * 0.42;
    pitotMount.position.set(side * 0.63, 0.87, -4.46);
    bodyGroup.add(pitotMount);

    const pitotTube = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.012, 0.016, 0.34, 8)),
      darkMetalMat
    );
    pitotTube.rotation.x = Math.PI / 2;
    pitotTube.position.set(side * 0.69, 0.87, -4.62);
    bodyGroup.add(pitotTube);
  }

  // === 2. INTEGRATED CURVED SIDE WINDOWS, WRAPAROUND WINDSHIELD & EYEBROW WINDOWS ===
  // 2A. Side Windows + Flush Crimson Rounded Bezels projected strictly onto the 360° oval teardrop surface!
  const buildSideWindowAndBezel = (
    side: -1 | 1,
    win: { pts: Array<[number, number]>; r: number; isChin?: boolean }
  ): void => {
    const to2d = (z: number, y: number): [number, number] => [side > 0 ? -z : z, y];

    // 1. Flush crimson bezel collar bridging the oval hull smoothly to the exact rounded window opening
    const outerPts = expandPoly2D(win.pts, 0.075);
    const outer2d = outerPts.map(([z, y]) => to2d(z, y));
    if (side > 0) outer2d.reverse();
    const bezelShape = createRoundedPolyPath(outer2d, win.r + 0.05, true) as THREE.Shape;

    const inner2d = win.pts.map(([z, y]) => to2d(z, y));
    if (side > 0) inner2d.reverse();
    bezelShape.holes.push(createRoundedPolyPath(inner2d, win.r, false));

    const rawBezel = new THREE.ShapeGeometry(bezelShape, 12);
    const subBezel = subdivideXY(rawBezel, 0.14, 3);
    rawBezel.dispose();

    const bPos = subBezel.attributes.position;
    for (let i = 0; i < bPos.count; i++) {
      const x2d = bPos.getX(i);
      const y = bPos.getY(i);
      const zWorld = side > 0 ? -x2d : x2d;
      const st = sampleStation(teardropStations, zWorld);
      // Slight 4mm proud flush blend on outer ring so it seamlessly seals the loft cutout with zero z-fight
      const xWorld = side * evalOvalSideX(st, y, 0.005);
      bPos.setXYZ(i, xWorld, y, zWorld);
    }
    bPos.needsUpdate = true;
    const bezelGeo = mergeVertices(subBezel, 1e-4);
    subBezel.dispose();
    bezelGeo.computeVertexNormals();

    const bezelMesh = new THREE.Mesh(trackGeo(bezelGeo), primaryMat);
    bezelMesh.castShadow = true;
    bezelMesh.receiveShadow = true;
    bodyGroup.add(bezelMesh);

    // 2. Smoothly curved semi-transparent recessed glass pane seated 1.4cm inside the crimson oval hull
    const paneShape = createRoundedPolyPath(inner2d, win.r, true) as THREE.Shape;
    const rawPane = new THREE.ShapeGeometry(paneShape, 12);
    const subPane = subdivideXY(rawPane, 0.16, 3);
    rawPane.dispose();

    const pPos = subPane.attributes.position;
    for (let i = 0; i < pPos.count; i++) {
      const x2d = pPos.getX(i);
      const y = pPos.getY(i);
      const zWorld = side > 0 ? -x2d : x2d;
      const st = sampleStation(teardropStations, zWorld);
      const xWorld = side * evalOvalSideX(st, y, -0.014);
      pPos.setXYZ(i, xWorld, y, zWorld);
    }
    pPos.needsUpdate = true;
    const paneGeo = mergeVertices(subPane, 1e-4);
    subPane.dispose();
    paneGeo.computeVertexNormals();

    const paneMesh = new THREE.Mesh(trackGeo(paneGeo), cockpitGlassMat);
    paneMesh.renderOrder = 2;
    bodyGroup.add(paneMesh);
    if (win.isChin) cockpitHideOnFirstPerson.push(paneMesh);
  };

  for (const side of [-1, 1] as const) {
    for (const win of sideWindowDefs) {
      buildSideWindowAndBezel(side, win);
    }
  }

  // 2B. Wraparound Compound-Curved Panoramic Dual Windshield + Slim Crimson Center Pillar + Bezel
  // Mapped directly onto the upper-front sloped oval teardrop surface (theta ∈ [0.16, pi - 0.16])!
  const mapWindshieldUVTo3D = (
    u: number, // -1 (left) .. +1 (right)
    v: number, // 0 (bottom sill) .. 1 (top brow)
    normalOffset: number,
    out: THREE.Vector3
  ): THREE.Vector3 => {
    const s = Math.abs(u) * 0.72; // 0 = center pillar, 0.72 = outer A-pillar cheek
    const theta = Math.PI * 0.5 - Math.sign(u) * s * Math.PI * 0.5;
    const zFront = evalWsZFront(s);
    const zBack = evalWsZBack(s);
    const z = THREE.MathUtils.lerp(zFront, zBack, v);
    const st = sampleStation(teardropStations, z);
    return evalOvalPoint(st, theta, normalOffset, out);
  };

  const wsFrameShape = new THREE.Shape();
  wsFrameShape.moveTo(-1.08, -0.08);
  wsFrameShape.lineTo(1.08, -0.08);
  wsFrameShape.lineTo(1.08, 1.08);
  wsFrameShape.lineTo(-1.08, 1.08);
  wsFrameShape.closePath();

  // Two large wraparound windshield apertures separated by a slim crimson center pillar (|u| <= 0.065)
  const wsApertures: Array<Array<[number, number]>> = [
    [
      [-0.96, 0.03],
      [-0.065, 0.03],
      [-0.065, 0.97],
      [-0.96, 0.97],
    ],
    [
      [0.065, 0.03],
      [0.96, 0.03],
      [0.96, 0.97],
      [0.065, 0.97],
    ],
  ];
  for (const ap of wsApertures) {
    wsFrameShape.holes.push(createRoundedPolyPath(ap, 0.09, false));
  }

  const warpUVSurface = (
    rawGeo: THREE.BufferGeometry,
    normalOffset: number,
    maxEdge: number
  ): THREE.BufferGeometry => {
    const sub = subdivideXY(rawGeo, maxEdge, 3);
    rawGeo.dispose();
    const pos = sub.attributes.position;
    const tmp = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      // Flip X sign so 2D CCW maps to outward-facing 3D normals on the front sloped hull!
      const u = -pos.getX(i);
      const v = pos.getY(i);
      mapWindshieldUVTo3D(u, v, normalOffset, tmp);
      pos.setXYZ(i, tmp.x, tmp.y, tmp.z);
    }
    pos.needsUpdate = true;
    const welded = mergeVertices(sub, 1e-4);
    sub.dispose();
    welded.computeVertexNormals();
    return welded;
  };

  const wsBezelGeo = warpUVSurface(new THREE.ShapeGeometry(wsFrameShape, 12), 0.006, 0.14);
  const wsBezelMesh = new THREE.Mesh(trackGeo(wsBezelGeo), primaryMat);
  wsBezelMesh.castShadow = true;
  wsBezelMesh.receiveShadow = true;
  bodyGroup.add(wsBezelMesh);

  for (const ap of wsApertures) {
    const paneShape = createRoundedPolyPath(ap, 0.09, true) as THREE.Shape;
    const paneGeo = warpUVSurface(new THREE.ShapeGeometry(paneShape, 14), -0.014, 0.12);
    const paneMesh = new THREE.Mesh(trackGeo(paneGeo), cockpitGlassMat);
    paneMesh.renderOrder = 2;
    bodyGroup.add(paneMesh);
    cockpitHideOnFirstPerson.push(paneMesh);
  }

  // 2C. Two Curved Dark-Bluish Overhead Eyebrow Windows molded organically onto the oval dome roof
  for (const side of [-1, 1] as const) {
    const uSegs = 10;
    const vSegs = 6;
    const cols = vSegs + 1;
    const positions: number[] = [];
    const indices: number[] = [];
    const tmp = new THREE.Vector3();

    for (let iu = 0; iu <= uSegs; iu++) {
      const uf = iu / uSegs;
      const s = THREE.MathUtils.lerp(0.06, 0.46, uf);
      const theta = Math.PI * 0.5 - side * s * Math.PI * 0.5;
      const zBrow = evalWsZBack(s);
      const edgeArch = Math.sin(Math.PI * Math.pow(uf, 0.92));
      const zFront = zBrow + 0.09 + 0.04 * (1 - edgeArch);
      const zBack = zBrow + 0.46 - 0.055 * (1 - edgeArch);

      for (let iv = 0; iv <= vSegs; iv++) {
        const vf = iv / vSegs;
        const z = THREE.MathUtils.lerp(zFront, zBack, vf);
        const st = sampleStation(teardropStations, z);
        evalOvalPoint(st, theta, 0.011, tmp);
        positions.push(tmp.x, tmp.y, tmp.z);
      }
    }

    for (let iu = 0; iu < uSegs; iu++) {
      for (let iv = 0; iv < vSegs; iv++) {
        const a = iu * cols + iv;
        const b = a + 1;
        const c = (iu + 1) * cols + iv;
        const d = c + 1;
        if (side > 0) {
          indices.push(a, b, c);
          indices.push(b, d, c);
        } else {
          indices.push(a, c, b);
          indices.push(b, c, d);
        }
      }
    }

    const browGeo = new THREE.BufferGeometry();
    browGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    browGeo.setIndex(indices);
    browGeo.computeVertexNormals();
    const browMesh = new THREE.Mesh(trackGeo(browGeo), eyebrowGlassMat);
    browMesh.renderOrder = 2;
    bodyGroup.add(browMesh);
    cockpitHideOnFirstPerson.push(browMesh);
  }

  // === 3. VISIBLE DARK 3D COCKPIT & CABIN INTERIOR (SUBTLY SEEN THROUGH 0.72 CLEARCOAT GLASS) ===
  const cabinFloor = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(1.66, 0.08, 5.25)),
    interiorDarkMat
  );
  cabinFloor.position.set(0, 0.78, -0.92);
  bodyGroup.add(cabinFloor);

  const rearBulkhead = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(1.88, 1.50, 0.14)),
    interiorDarkMat
  );
  rearBulkhead.position.set(0, 1.54, 1.72);
  bodyGroup.add(rearBulkhead);

  const ceilingHeadliner = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(1.56, 0.08, 4.0)),
    interiorDarkMat
  );
  ceilingHeadliner.position.set(0, 2.34, -0.22);
  bodyGroup.add(ceilingHeadliner);

  const glareshield = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.78, 0.88, 0.26, 20, 1, false, -Math.PI * 0.5, Math.PI)),
    interiorDarkMat
  );
  glareshield.scale.set(1.0, 1.0, 0.65);
  glareshield.position.set(0, 1.36, -3.26);
  bodyGroup.add(glareshield);

  const centerPedestal = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.28, 0.56, 0.98)),
    interiorDarkMat
  );
  centerPedestal.position.set(0, 1.08, -2.90);
  bodyGroup.add(centerPedestal);

  const mfdLeft = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(0.30, 0.15)), avionicsCyanMat);
  mfdLeft.position.set(-0.32, 1.40, -2.96);
  mfdLeft.rotation.x = -0.26;
  bodyGroup.add(mfdLeft);

  const mfdRight = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(0.30, 0.15)), avionicsGreenMat);
  mfdRight.position.set(0.32, 1.40, -2.96);
  mfdRight.rotation.x = -0.26;
  bodyGroup.add(mfdRight);

  const seatCushionGeo = trackGeo(new THREE.BoxGeometry(0.46, 0.14, 0.46));
  const seatBackGeo = trackGeo(new THREE.BoxGeometry(0.44, 0.70, 0.12));
  const headrestGeo = trackGeo(new THREE.BoxGeometry(0.26, 0.20, 0.10));
  const cyclicGeo = trackGeo(new THREE.CylinderGeometry(0.018, 0.022, 0.52, 8));
  const pedalGeo = trackGeo(new THREE.BoxGeometry(0.10, 0.15, 0.03));

  for (const sx of [-0.45, 0.45]) {
    const cushion = new THREE.Mesh(seatCushionGeo, seatMat);
    cushion.position.set(sx, 1.00, -2.20);
    bodyGroup.add(cushion);

    const backrest = new THREE.Mesh(seatBackGeo, seatMat);
    backrest.position.set(sx, 1.38, -1.96);
    backrest.rotation.x = -0.15;
    bodyGroup.add(backrest);

    const headrest = new THREE.Mesh(headrestGeo, darkMetalMat);
    headrest.position.set(sx, 1.82, -1.90);
    bodyGroup.add(headrest);

    const cyclic = new THREE.Mesh(cyclicGeo, darkMetalMat);
    cyclic.position.set(sx, 1.18, -2.66);
    cyclic.rotation.x = 0.22;
    bodyGroup.add(cyclic);

    for (const px of [-0.10, 0.10]) {
      const pedal = new THREE.Mesh(pedalGeo, darkMetalMat);
      pedal.position.set(sx + px, 0.94, -3.24);
      pedal.rotation.x = -0.35;
      bodyGroup.add(pedal);
    }
  }

  // Executive passenger bench visible through the 2nd & 3rd cabin windows
  const rearBenchSeat = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.68, 0.14, 0.46)), seatMat);
  rearBenchSeat.position.set(0, 1.00, 1.14);
  bodyGroup.add(rearBenchSeat);
  const rearBenchBack = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.68, 0.70, 0.12)), seatMat);
  rearBenchBack.position.set(0, 1.38, 1.36);
  bodyGroup.add(rearBenchBack);

  const cockpitCamLocalPos = new THREE.Vector3(0, 1.84, -2.40);

  // === 4. LONG, ROUNDED UPPER TURBINE DOGHOUSE (SEAMLESSLY FUSED TO ROOF, DISCREET INTAKES & BRUSHED EXHAUSTS) ===
  const doghouseStations: TeardropStation[] = [
    { z: -2.22, yCenter: 2.46, halfWidth: 0.44, halfHeightTop: 0.14, halfHeightBot: 0.16, roundness: 2.05 },
    { z: -1.72, yCenter: 2.64, halfWidth: 0.78, halfHeightTop: 0.37, halfHeightBot: 0.30, roundness: 2.25 },
    { z: -0.90, yCenter: 2.73, halfWidth: 0.89, halfHeightTop: 0.43, halfHeightBot: 0.36, roundness: 2.38 },
    { z: 0.78, yCenter: 2.73, halfWidth: 0.89, halfHeightTop: 0.43, halfHeightBot: 0.36, roundness: 2.4 },
    { z: 2.18, yCenter: 2.67, halfWidth: 0.80, halfHeightTop: 0.37, halfHeightBot: 0.34, roundness: 2.3 },
    { z: 3.06, yCenter: 2.52, halfWidth: 0.58, halfHeightTop: 0.27, halfHeightBot: 0.26, roundness: 2.2 },
    { z: 4.02, yCenter: 2.30, halfWidth: 0.35, halfHeightTop: 0.18, halfHeightBot: 0.18, roundness: 2.1 },
    { z: 4.92, yCenter: 2.14, halfWidth: 0.17, halfHeightTop: 0.10, halfHeightBot: 0.10, roundness: 2.05 },
    { z: 5.52, yCenter: 2.06, halfWidth: 0.05, halfHeightTop: 0.04, halfHeightBot: 0.04, roundness: 2.0 },
  ];
  const doghouseSampled: TeardropStation[] = [];
  for (let i = 0; i <= 36; i++) {
    doghouseSampled.push(sampleStation(doghouseStations, THREE.MathUtils.lerp(-2.22, 5.52, i / 36)));
  }
  const doghouseMesh = new THREE.Mesh(
    trackGeo(buildTeardropLoftGeometry(doghouseSampled, 44, true, true)),
    primaryMat
  );
  doghouseMesh.castShadow = true;
  doghouseMesh.receiveShadow = true;
  bodyGroup.add(doghouseMesh);

  // Smooth aerodynamic elevation surrounding the main rotor mast base
  const rotorCollarStations: TeardropStation[] = [
    { z: -0.96, yCenter: 3.02, halfWidth: 0.28, halfHeightTop: 0.10, halfHeightBot: 0.14, roundness: 2.05 },
    { z: -0.50, yCenter: 3.16, halfWidth: 0.52, halfHeightTop: 0.25, halfHeightBot: 0.22, roundness: 2.15 },
    { z: 0.05, yCenter: 3.20, halfWidth: 0.58, halfHeightTop: 0.27, halfHeightBot: 0.24, roundness: 2.2 },
    { z: 0.60, yCenter: 3.12, halfWidth: 0.48, halfHeightTop: 0.21, halfHeightBot: 0.22, roundness: 2.15 },
    { z: 1.08, yCenter: 2.96, halfWidth: 0.22, halfHeightTop: 0.10, halfHeightBot: 0.14, roundness: 2.05 },
  ];
  const rotorCollarMesh = new THREE.Mesh(
    trackGeo(buildTeardropLoftGeometry(rotorCollarStations, 32, true, true)),
    primaryMat
  );
  rotorCollarMesh.castShadow = true;
  rotorCollarMesh.receiveShadow = true;
  bodyGroup.add(rotorCollarMesh);

  // Discreet rounded frontal air intakes + smoothly blended teardrop lateral turbine fairings
  const frontScoopStations: TeardropStation[] = [
    { z: -2.14, yCenter: 2.78, halfWidth: 0.17, halfHeightTop: 0.14, halfHeightBot: 0.13, roundness: 2.1 },
    { z: -1.72, yCenter: 2.78, halfWidth: 0.21, halfHeightTop: 0.17, halfHeightBot: 0.16, roundness: 2.2 },
    { z: -1.04, yCenter: 2.78, halfWidth: 0.21, halfHeightTop: 0.17, halfHeightBot: 0.16, roundness: 2.2 },
    { z: -0.44, yCenter: 2.76, halfWidth: 0.11, halfHeightTop: 0.10, halfHeightBot: 0.10, roundness: 2.05 },
  ];
  const frontScoopGeo = trackGeo(buildTeardropLoftGeometry(frontScoopStations, 24, true, true));

  const lateralBulgeStations: TeardropStation[] = [
    { z: -1.00, yCenter: 2.73, halfWidth: 0.04, halfHeightTop: 0.05, halfHeightBot: 0.05, roundness: 2.0 },
    { z: -0.70, yCenter: 2.75, halfWidth: 0.19, halfHeightTop: 0.20, halfHeightBot: 0.18, roundness: 2.1 },
    { z: -0.14, yCenter: 2.75, halfWidth: 0.20, halfHeightTop: 0.20, halfHeightBot: 0.18, roundness: 2.1 },
    { z: 0.24, yCenter: 2.73, halfWidth: 0.04, halfHeightTop: 0.05, halfHeightBot: 0.05, roundness: 2.0 },
  ];
  const lateralBulgeSampled: TeardropStation[] = [];
  for (let i = 0; i <= 14; i++) {
    lateralBulgeSampled.push(
      sampleStation(lateralBulgeStations, THREE.MathUtils.lerp(-1.0, 0.24, i / 14))
    );
  }
  const lateralBulgeGeo = trackGeo(buildTeardropLoftGeometry(lateralBulgeSampled, 26, true, true));

  const intakeLipGeo = trackGeo(new THREE.TorusGeometry(0.135, 0.02, 10, 22));
  const intakeBoreGeo = trackGeo(new THREE.CircleGeometry(0.13, 20));
  const grilleBarGeo = trackGeo(new THREE.BoxGeometry(0.24, 0.015, 0.015));

  const exhaustPipeGeo = trackGeo(new THREE.CylinderGeometry(0.16, 0.19, 0.56, 22, 1, true));
  exhaustPipeGeo.rotateX(Math.PI / 2);
  const exhaustRimGeo = trackGeo(new THREE.TorusGeometry(0.16, 0.022, 8, 22));
  const exhaustBoreGeo = trackGeo(new THREE.CircleGeometry(0.152, 18));

  for (const side of [-1, 1] as const) {
    const scoop = new THREE.Mesh(frontScoopGeo, primaryMat);
    scoop.position.x = side * 0.46;
    scoop.castShadow = true;
    bodyGroup.add(scoop);

    const lip = new THREE.Mesh(intakeLipGeo, darkMetalMat);
    lip.position.set(side * 0.46, 2.78, -2.14);
    lip.scale.set(1.12, 0.9, 1.0);
    bodyGroup.add(lip);

    const bore = new THREE.Mesh(intakeBoreGeo, exhaustBoreMat);
    bore.position.set(side * 0.46, 2.78, -2.145);
    bore.rotation.y = Math.PI;
    bore.scale.set(1.1, 0.88, 1.0);
    bodyGroup.add(bore);

    for (const gy of [-0.045, 0.0, 0.045]) {
      const slat = new THREE.Mesh(grilleBarGeo, darkMetalMat);
      slat.position.set(side * 0.46, 2.78 + gy, -2.15);
      bodyGroup.add(slat);
    }

    const bulgeX = side * 0.78;
    const bulge = new THREE.Mesh(lateralBulgeGeo, primaryMat);
    bulge.position.x = bulgeX;
    bulge.castShadow = true;
    bodyGroup.add(bulge);

    const flushVentGeo = trackGeo(
      buildOvalSideDecal(lateralBulgeStations, -0.62, -0.14, 2.66, 2.84, side, 0.008, 8, 4)
    );
    flushVentGeo.translate(bulgeX, 0, 0);
    bodyGroup.add(new THREE.Mesh(flushVentGeo, exhaustBoreMat));

    // Twin brushed dark-metal rear turbine exhausts (#252830, metalness 0.85)
    const exGroup = new THREE.Group();
    exGroup.position.set(side * 0.48, 2.65, 2.70);
    exGroup.rotation.y = side * 0.22;
    exGroup.rotation.x = 0.06;

    exGroup.add(new THREE.Mesh(exhaustPipeGeo, exhaustMetalMat));
    const rim = new THREE.Mesh(exhaustRimGeo, exhaustMetalMat);
    rim.position.z = 0.28;
    exGroup.add(rim);
    const exBore = new THREE.Mesh(exhaustBoreGeo, exhaustBoreMat);
    exBore.position.z = 0.25;
    exGroup.add(exBore);
    bodyGroup.add(exGroup);
  }

  // === 5. CRISP MARKINGS: BRAZIL FLAG + PT-OPS ON DOGHOUSE & DISCREET FDMA BELOW 2ND DOOR ===
  const doghouseDecalTexLeft = createDoghouseDecalTexture(maxAnisotropy, 'left');
  const doghouseDecalTexRight = createDoghouseDecalTexture(maxAnisotropy, 'right');
  textures.push(doghouseDecalTexLeft, doghouseDecalTexRight);

  const doghouseDecalMatLeft = trackMat(
    new THREE.MeshStandardMaterial({
      map: doghouseDecalTexLeft,
      transparent: true,
      alphaTest: 0.05,
      roughness: 0.18,
      metalness: 0.08,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    })
  );
  const doghouseDecalMatRight = trackMat(
    new THREE.MeshStandardMaterial({
      map: doghouseDecalTexRight,
      transparent: true,
      alphaTest: 0.05,
      roughness: 0.18,
      metalness: 0.08,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    })
  );

  // Undistorted 1:1 aspect ratio Brazil flag + white PT-OPS on both sides of the red doghouse
  const rightDoghouseDecal = new THREE.Mesh(
    trackGeo(buildOvalSideDecal(doghouseStations, 0.38, 2.10, 2.50, 2.96, 1, 0.014, 16, 8)),
    doghouseDecalMatRight
  );
  rightDoghouseDecal.renderOrder = 3;
  bodyGroup.add(rightDoghouseDecal);

  const leftDoghouseDecal = new THREE.Mesh(
    trackGeo(buildOvalSideDecal(doghouseStations, 0.38, 2.10, 2.50, 2.96, -1, 0.014, 16, 8)),
    doghouseDecalMatLeft
  );
  leftDoghouseDecal.renderOrder = 3;
  bodyGroup.add(leftDoghouseDecal);

  // Discreet FDMA logo with two short white horizontal bars centered under the 2nd central door
  const fdmaDoorTex = createFdmaDoorTexture(maxAnisotropy);
  textures.push(fdmaDoorTex);
  const fdmaDoorMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: fdmaDoorTex,
      transparent: true,
      alphaTest: 0.05,
      roughness: 0.18,
      metalness: 0.08,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    })
  );

  for (const side of [-1, 1] as const) {
    const fdmaMesh = new THREE.Mesh(
      trackGeo(buildOvalSideDecal(teardropStations, -0.96, 0.08, 0.86, 1.28, side, 0.012, 12, 8)),
      fdmaDoorMat
    );
    fdmaMesh.renderOrder = 3;
    bodyGroup.add(fdmaMesh);
  }

  // === 6. SMALL HIGH-VISIBILITY YELLOW & BLACK DOOR HANDLES ===
  const handlePlateGeo = trackGeo(new THREE.BoxGeometry(0.022, 0.078, 0.145));
  const handleGripGeo = trackGeo(new THREE.BoxGeometry(0.034, 0.038, 0.11));

  for (const side of [-1, 1]) {
    for (const hz of [-1.56, -1.14, 0.30, 0.76]) {
      const hy = 1.28;
      const st = sampleStation(teardropStations, hz);
      const hx = side * evalOvalSideX(st, hy, 0.008);

      const plate = new THREE.Mesh(handlePlateGeo, darkMetalMat);
      plate.position.set(hx, hy, hz);
      bodyGroup.add(plate);

      const grip = new THREE.Mesh(handleGripGeo, accentMat);
      grip.position.set(hx + side * 0.014, hy, hz);
      bodyGroup.add(grip);
    }
  }

  // === 7. EXTERNAL RIGHT-SIDE RESCUE HOIST POD (RED ROUNDED POD ON THIN BLACK TUBULAR STRUTS) ===
  const hoistGroup = new THREE.Group();
  hoistGroup.position.set(0.86, 2.60, -0.84);
  bodyGroup.add(hoistGroup);

  const hoistArmFrontCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.22, -0.08, -0.22),
    new THREE.Vector3(0.14, 0.08, -0.10),
    new THREE.Vector3(0.46, 0.04, 0.0),
  ]);
  hoistGroup.add(
    new THREE.Mesh(
      trackGeo(new THREE.TubeGeometry(hoistArmFrontCurve, 12, 0.024, 10, false)),
      darkMetalMat
    )
  );

  const hoistArmRearCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.20, -0.10, 0.28),
    new THREE.Vector3(0.14, 0.0, 0.16),
    new THREE.Vector3(0.46, 0.02, 0.10),
  ]);
  hoistGroup.add(
    new THREE.Mesh(
      trackGeo(new THREE.TubeGeometry(hoistArmRearCurve, 12, 0.02, 10, false)),
      darkMetalMat
    )
  );

  const hoistBraceLower = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.017, 0.017, 0.54, 8)),
    darkMetalMat
  );
  hoistBraceLower.position.set(0.16, -0.10, 0.02);
  hoistBraceLower.rotation.z = 1.15;
  hoistGroup.add(hoistBraceLower);

  const hoistPodGeo = trackGeo(new THREE.CapsuleGeometry(0.18, 0.46, 12, 20));
  hoistPodGeo.rotateX(Math.PI / 2);
  const hoistPod = new THREE.Mesh(hoistPodGeo, primaryMat);
  hoistPod.position.set(0.46, 0.04, 0.02);
  hoistPod.castShadow = true;
  hoistGroup.add(hoistPod);

  const hoistBand = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.185, 0.185, 0.09, 20)),
    secondaryMat
  );
  hoistBand.rotation.x = Math.PI / 2;
  hoistBand.position.set(0.46, 0.04, 0.06);
  hoistGroup.add(hoistBand);

  const fairlead = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.064, 0.08, 0.12, 12)),
    chromeMat
  );
  fairlead.position.set(0.49, -0.14, -0.10);
  hoistGroup.add(fairlead);

  const stowedHook = new THREE.Mesh(
    trackGeo(new THREE.TorusGeometry(0.042, 0.013, 8, 14, Math.PI * 1.45)),
    accentMat
  );
  stowedHook.position.set(0.49, -0.24, -0.10);
  hoistGroup.add(stowedHook);

  const winchAnchor = new THREE.Object3D();
  winchAnchor.position.set(0.49, -0.20, -0.10);
  hoistGroup.add(winchAnchor);

  // === 8. HORIZONTAL STABILIZER WITH SWEPT ENDPLATES & 100% CIRCULAR FENESTRON ===
  const airfoilShape = new THREE.Shape();
  airfoilShape.moveTo(-0.46, 0);
  airfoilShape.quadraticCurveTo(-0.22, 0.082, 0.06, 0.058);
  airfoilShape.quadraticCurveTo(0.30, 0.034, 0.46, 0);
  airfoilShape.quadraticCurveTo(0.30, -0.034, 0.06, -0.058);
  airfoilShape.quadraticCurveTo(-0.22, -0.082, -0.46, 0);

  const hStabSpan = 3.44;
  const hStabGeo = trackGeo(
    new THREE.ExtrudeGeometry(airfoilShape, {
      depth: hStabSpan,
      bevelEnabled: true,
      bevelThickness: 0.03,
      bevelSize: 0.02,
      bevelSegments: 3,
      curveSegments: 14,
    })
  );
  hStabGeo.center();
  hStabGeo.rotateY(-Math.PI / 2);
  const hStab = new THREE.Mesh(hStabGeo, primaryMat);
  hStab.position.set(0, 2.06, 7.36);
  hStab.castShadow = true;
  hStab.receiveShadow = true;
  bodyGroup.add(hStab);

  const endplateShape = new THREE.Shape();
  endplateShape.moveTo(-0.40, -0.58);
  endplateShape.lineTo(0.32, -0.52);
  endplateShape.quadraticCurveTo(0.48, -0.06, 0.54, 0.44);
  endplateShape.lineTo(0.10, 0.44);
  endplateShape.quadraticCurveTo(-0.24, -0.04, -0.40, -0.58);

  const endplateGeo = trackGeo(
    new THREE.ExtrudeGeometry(endplateShape, {
      depth: 0.056,
      bevelEnabled: true,
      bevelThickness: 0.02,
      bevelSize: 0.018,
      bevelSegments: 3,
      curveSegments: 12,
    })
  );
  endplateGeo.center();
  endplateGeo.rotateY(-Math.PI / 2);

  for (const side of [-1, 1]) {
    const ep = new THREE.Mesh(endplateGeo, primaryMat);
    ep.position.set(side * (hStabSpan * 0.5 + 0.01), 2.04, 7.44);
    ep.rotation.z = side * -0.08;
    ep.castShadow = true;
    bodyGroup.add(ep);
  }

  // Tall swept vertical tail fin + 100% circular Fenestron duct
  const fenCenterY = 2.24;
  const fenCenterZ = 9.66;
  const fenHoleRadius = 0.70;

  const finShape = new THREE.Shape();
  finShape.moveTo(-1.12, -0.44);
  finShape.quadraticCurveTo(-0.74, -1.00, 0.04, -1.04);
  finShape.quadraticCurveTo(0.86, -0.98, 1.08, -0.22);
  finShape.quadraticCurveTo(1.38, 0.84, 1.72, 2.08);
  finShape.quadraticCurveTo(1.62, 2.28, 1.28, 2.24);
  finShape.lineTo(0.56, 2.16);
  finShape.quadraticCurveTo(-0.14, 1.38, -0.78, 0.54);
  finShape.quadraticCurveTo(-1.18, 0.08, -1.12, -0.44);

  const fenHole = new THREE.Path();
  fenHole.absarc(0, 0, fenHoleRadius, 0, Math.PI * 2, true);
  finShape.holes.push(fenHole);

  const finDepth = 0.28;
  const finBevelThick = 0.105;
  const fenFinGeo = trackGeo(
    new THREE.ExtrudeGeometry(finShape, {
      depth: finDepth,
      bevelEnabled: true,
      bevelThickness: finBevelThick,
      bevelSize: 0.075,
      bevelSegments: 5,
      curveSegments: 32,
    })
  );
  fenFinGeo.translate(0, 0, -finDepth * 0.5);
  fenFinGeo.rotateY(-Math.PI / 2);

  const fenFinMesh = new THREE.Mesh(fenFinGeo, primaryMat);
  fenFinMesh.position.set(0, fenCenterY, fenCenterZ);
  fenFinMesh.castShadow = true;
  fenFinMesh.receiveShadow = true;
  bodyGroup.add(fenFinMesh);

  const ductWidth = finDepth + finBevelThick * 2 - 0.04;
  const ductLinerGeo = trackGeo(
    new THREE.CylinderGeometry(fenHoleRadius - 0.015, fenHoleRadius - 0.015, ductWidth, 36, 1, true)
  );
  ductLinerGeo.rotateZ(Math.PI / 2);
  const ductLinerMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x1e2531,
      roughness: 0.42,
      metalness: 0.72,
      side: THREE.DoubleSide,
    })
  );
  const ductLiner = new THREE.Mesh(ductLinerGeo, ductLinerMat);
  ductLiner.position.set(0, fenCenterY, fenCenterZ);
  bodyGroup.add(ductLiner);

  for (const side of [-1, 1]) {
    const lipTorus = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(fenHoleRadius + 0.016, 0.058, 12, 36)),
      primaryMat
    );
    lipTorus.rotation.y = Math.PI / 2;
    lipTorus.position.set(side * (finDepth * 0.5 + 0.055), fenCenterY, fenCenterZ);
    bodyGroup.add(lipTorus);
  }

  // Curved ventral tail bumper skeg beneath Fenestron
  const bumperCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, fenCenterY - 0.96, fenCenterZ - 0.52),
    new THREE.Vector3(0, fenCenterY - 1.30, fenCenterZ - 0.14),
    new THREE.Vector3(0, fenCenterY - 1.24, fenCenterZ + 0.36),
    new THREE.Vector3(0, fenCenterY - 0.94, fenCenterZ + 0.52),
  ]);
  bodyGroup.add(
    new THREE.Mesh(trackGeo(new THREE.TubeGeometry(bumperCurve, 16, 0.036, 10, false)), darkMetalMat)
  );

  // Discreet "AS365 N3" tail fin marking on both sides
  const tailDecalTex = createTailFinDecalTexture(maxAnisotropy);
  textures.push(tailDecalTex);
  const tailDecalMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: tailDecalTex,
      transparent: true,
      alphaTest: 0.04,
      roughness: 0.22,
      metalness: 0.08,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    })
  );
  const tailDecalGeo = trackGeo(new THREE.PlaneGeometry(1.10, 0.55));
  const finOuterX = finDepth * 0.5 + finBevelThick + 0.01;
  for (const side of [-1, 1]) {
    const finDecal = new THREE.Mesh(tailDecalGeo, tailDecalMat);
    finDecal.position.set(side * finOuterX, fenCenterY + 1.42, fenCenterZ + 0.72);
    finDecal.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
    finDecal.renderOrder = 3;
    bodyGroup.add(finDecal);
  }

  // Fenestron gearbox stator arms
  const statorGeo = trackGeo(new THREE.CylinderGeometry(0.028, 0.034, fenHoleRadius * 0.96, 8));
  for (let i = 0; i < 3; i++) {
    const ang = (i * Math.PI * 2) / 3 + 0.45;
    const stator = new THREE.Mesh(statorGeo, darkMetalMat);
    stator.position.set(
      -0.08,
      fenCenterY + Math.cos(ang) * fenHoleRadius * 0.48,
      fenCenterZ + Math.sin(ang) * fenHoleRadius * 0.48
    );
    stator.rotation.x = ang;
    bodyGroup.add(stator);
  }

  // Spinning 10-blade Fenestron internal rotor
  const tailRotorGroup = new THREE.Group();
  tailRotorGroup.position.set(0.03, fenCenterY, fenCenterZ);
  bodyGroup.add(tailRotorGroup);

  const fenHubGeo = trackGeo(new THREE.CylinderGeometry(0.185, 0.185, 0.28, 20));
  fenHubGeo.rotateZ(Math.PI / 2);
  tailRotorGroup.add(new THREE.Mesh(fenHubGeo, darkMetalMat));

  const fenSpinner = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.175, 16, 12)), primaryMat);
  fenSpinner.scale.set(0.68, 1, 1);
  fenSpinner.position.x = 0.14;
  tailRotorGroup.add(fenSpinner);

  const fenBladeCount = 10;
  const fenBladeGeo = trackGeo(new THREE.CapsuleGeometry(0.032, 0.42, 4, 8));
  fenBladeGeo.scale(0.32, 1.0, 1.42);
  for (let i = 0; i < fenBladeCount; i++) {
    const stagger = i % 2 === 0 ? 0.045 : -0.045;
    const ang = (i * Math.PI * 2) / fenBladeCount + stagger;
    const bPivot = new THREE.Group();
    bPivot.rotation.x = ang;

    const blade = new THREE.Mesh(fenBladeGeo, bladeMat);
    blade.position.set(0, 0.41, 0);
    blade.rotation.y = 0.28;
    bPivot.add(blade);
    tailRotorGroup.add(bPivot);
  }

  const blurTex = createRotorBlurTexture(maxAnisotropy);
  textures.push(blurTex);

  const tailBlurMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: blurTex,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  const tailRotorBlur = new THREE.Mesh(
    trackGeo(new THREE.CircleGeometry(fenHoleRadius - 0.03, 32)),
    tailBlurMat
  );
  tailRotorBlur.rotation.y = Math.PI / 2;
  tailRotorGroup.add(tailRotorBlur);

  // === 9. DETAILED 4-BLADE MAIN ROTOR (RED HUB CAP + 4 LONG GRAPHITE BLADES WITH WHITE TIP STRIPES) ===
  const mastX = 0;
  const mastZ = 0.05;
  const mastBaseY = 3.42;

  const mastCollar = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.28, 0.44, 0.28, 24)),
    darkMetalMat
  );
  mastCollar.position.set(mastX, mastBaseY, mastZ);
  bodyGroup.add(mastCollar);

  const mastShaft = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.145, 0.165, 0.56, 18)),
    chromeMat
  );
  mastShaft.position.set(mastX, mastBaseY + 0.34, mastZ);
  mastShaft.castShadow = true;
  bodyGroup.add(mastShaft);

  const swashplate = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.35, 0.35, 0.09, 22)),
    darkMetalMat
  );
  swashplate.position.set(mastX, mastBaseY + 0.24, mastZ);
  bodyGroup.add(swashplate);

  const pushrodGeo = trackGeo(new THREE.CylinderGeometry(0.019, 0.019, 0.38, 6));
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + Math.PI / 4;
    const rod = new THREE.Mesh(pushrodGeo, chromeMat);
    rod.position.set(mastX + Math.cos(a) * 0.26, mastBaseY + 0.40, mastZ + Math.sin(a) * 0.26);
    bodyGroup.add(rod);
  }

  const mainRotorGroup = new THREE.Group();
  mainRotorGroup.position.set(mastX, mastBaseY + 0.60, mastZ);
  bodyGroup.add(mainRotorGroup);

  mainRotorGroup.add(
    new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.45, 0.36, 0.18, 24)), darkMetalMat)
  );

  const capPoints = [
    new THREE.Vector2(0.0, 0.26),
    new THREE.Vector2(0.18, 0.25),
    new THREE.Vector2(0.35, 0.19),
    new THREE.Vector2(0.47, 0.095),
    new THREE.Vector2(0.50, 0.0),
  ];
  const rotorCap = new THREE.Mesh(trackGeo(new THREE.LatheGeometry(capPoints, 28)), primaryMat);
  rotorCap.position.y = 0.065;
  rotorCap.castShadow = true;
  mainRotorGroup.add(rotorCap);

  const bladeLen = 6.68;
  const bladeSection = new THREE.Shape();
  bladeSection.moveTo(-0.155, 0);
  bladeSection.quadraticCurveTo(-0.085, 0.028, 0.045, 0.02);
  bladeSection.lineTo(0.155, 0);
  bladeSection.lineTo(0.045, -0.016);
  bladeSection.quadraticCurveTo(-0.085, -0.024, -0.155, 0);

  const bladeExtrudeGeo = trackGeo(
    new THREE.ExtrudeGeometry(bladeSection, {
      depth: bladeLen,
      bevelEnabled: false,
      curveSegments: 6,
    })
  );

  const stripeExtrudeGeo = trackGeo(
    new THREE.ExtrudeGeometry(bladeSection, {
      depth: 0.38,
      bevelEnabled: false,
      curveSegments: 6,
    })
  );
  stripeExtrudeGeo.scale(1.03, 1.18, 1.0);

  const gripGeo = trackGeo(new THREE.CylinderGeometry(0.08, 0.10, 0.56, 10));
  gripGeo.rotateX(Math.PI / 2);

  for (let i = 0; i < 4; i++) {
    const bladePivot = new THREE.Group();
    bladePivot.rotation.y = (i * Math.PI) / 2;

    const grip = new THREE.Mesh(gripGeo, darkMetalMat);
    grip.position.set(0, 0, 0.40);
    bladePivot.add(grip);

    const blade = new THREE.Mesh(bladeExtrudeGeo, bladeMat);
    blade.position.set(0, 0, 0.58);
    blade.rotation.z = -0.05;
    blade.castShadow = true;
    bladePivot.add(blade);

    const stripeInner = new THREE.Mesh(stripeExtrudeGeo, bladeStripeMat);
    stripeInner.position.set(0, 0, bladeLen - 0.56);
    stripeInner.rotation.z = -0.05;
    bladePivot.add(stripeInner);

    const stripeTip = new THREE.Mesh(stripeExtrudeGeo, bladeStripeMat);
    stripeTip.position.set(0, 0, bladeLen + 0.18);
    stripeTip.rotation.z = -0.05;
    bladePivot.add(stripeTip);

    mainRotorGroup.add(bladePivot);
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
  const mainRotorBlur = new THREE.Mesh(
    trackGeo(new THREE.CircleGeometry(bladeLen + 0.62, 40)),
    blurMat
  );
  mainRotorBlur.rotation.x = -Math.PI / 2;
  mainRotorBlur.position.y = -0.015;
  mainRotorGroup.add(mainRotorBlur);

  // === 10. CLEAN RETRACTABLE TRICYCLE LANDING GEAR (TWIN NOSE WHEELS + CLEAN SHORT MAIN STRUTS) ===
  const buildAircraftWheel = (outerRadius: number, tireTube: number): THREE.Group => {
    const wg = new THREE.Group();
    const tire = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(outerRadius - tireTube, tireTube, 12, 22)),
      tireMat
    );
    tire.rotation.y = Math.PI / 2;
    tire.castShadow = true;
    wg.add(tire);

    const rim = new THREE.Mesh(
      trackGeo(
        new THREE.CylinderGeometry(
          outerRadius - tireTube * 1.35,
          outerRadius - tireTube * 1.35,
          tireTube * 1.35,
          16
        )
      ),
      chromeMat
    );
    rim.rotation.z = Math.PI / 2;
    wg.add(rim);

    const hubCap = new THREE.Mesh(
      trackGeo(
        new THREE.CylinderGeometry(
          outerRadius * 0.24,
          outerRadius * 0.24,
          tireTube * 1.55,
          12
        )
      ),
      darkMetalMat
    );
    hubCap.rotation.z = Math.PI / 2;
    wg.add(hubCap);
    return wg;
  };

  // Flush belly wheel-well recesses
  const noseWellPlate = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.22, 0.22, 0.03, 14)),
    exhaustBoreMat
  );
  noseWellPlate.scale.set(1.0, 1.0, 1.5);
  noseWellPlate.position.set(0, 0.61, -3.72);
  bodyGroup.add(noseWellPlate);

  for (const side of [-1, 1]) {
    const mainWellPlate = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.24, 0.24, 0.03, 14)),
      exhaustBoreMat
    );
    mainWellPlate.scale.set(1.0, 1.0, 1.4);
    mainWellPlate.position.set(side * 0.62, 0.64, 1.26);
    bodyGroup.add(mainWellPlate);
  }

  // Twin Nose Wheel Assembly under nose (100% circular tires touching y = 0.00)
  const noseGearPivot = new THREE.Group();
  noseGearPivot.position.set(0, 0.66, -3.76);
  bodyGroup.add(noseGearPivot);

  const noseUpperLeg = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.05, 0.044, 0.30, 12)),
    darkMetalMat
  );
  noseUpperLeg.position.set(0, -0.15, 0);
  noseGearPivot.add(noseUpperLeg);

  const noseOleo = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.032, 0.032, 0.24, 10)),
    chromeMat
  );
  noseOleo.position.set(0, -0.34, 0);
  noseGearPivot.add(noseOleo);

  const noseAxle = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.024, 0.024, 0.34, 10)),
    chromeMat
  );
  noseAxle.rotation.z = Math.PI / 2;
  noseAxle.position.set(0, -0.46, 0);
  noseGearPivot.add(noseAxle);

  for (const side of [-1, 1]) {
    const nWheel = buildAircraftWheel(0.20, 0.068);
    nWheel.position.set(side * 0.13, -0.46, 0);
    noseGearPivot.add(nWheel);
  }

  const noseDoorGeo = trackGeo(
    new THREE.CylinderGeometry(0.14, 0.14, 0.48, 8, 1, false, 0, Math.PI * 0.45)
  );
  noseDoorGeo.rotateX(Math.PI / 2);
  const noseDoors: THREE.Group[] = [];
  for (const side of [-1, 1]) {
    const doorPivot = new THREE.Group();
    doorPivot.position.set(side * 0.20, 0.64, -3.60);
    const doorMesh = new THREE.Mesh(noseDoorGeo, primaryMat);
    doorMesh.position.set(side * -0.06, -0.02, 0);
    doorMesh.rotation.z = side > 0 ? 0.5 : -0.5;
    doorPivot.add(doorMesh);
    bodyGroup.add(doorPivot);
    noseDoors.push(doorPivot);
  }

  // Two Main Rear Wheels on short clean struts under curved red belly (touch y = 0.00)
  const mainGearPivots: Array<{ side: number; pivot: THREE.Group; door: THREE.Group }> = [];
  const mainDoorGeo = trackGeo(new THREE.CapsuleGeometry(0.10, 0.32, 4, 10));
  mainDoorGeo.scale(0.22, 1.0, 1.0);

  for (const side of [-1, 1]) {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.62, 0.68, 1.26);
    bodyGroup.add(pivot);

    const upperStrut = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.056, 0.048, 0.36, 12)),
      darkMetalMat
    );
    upperStrut.position.set(side * 0.12, -0.17, 0);
    upperStrut.rotation.z = side * 0.44;
    pivot.add(upperStrut);

    const lowerOleo = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.036, 0.036, 0.22, 10)),
      chromeMat
    );
    lowerOleo.position.set(side * 0.25, -0.35, 0);
    lowerOleo.rotation.z = side * 0.12;
    pivot.add(lowerOleo);

    const mainWheel = buildAircraftWheel(0.25, 0.09);
    mainWheel.position.set(side * 0.30, -0.43, 0);
    pivot.add(mainWheel);

    const doorPivot = new THREE.Group();
    doorPivot.position.set(side * 0.78, 0.65, 1.26);
    const doorMesh = new THREE.Mesh(mainDoorGeo, primaryMat);
    doorMesh.position.set(0, -0.15, 0);
    doorPivot.add(doorMesh);
    bodyGroup.add(doorPivot);

    mainGearPivots.push({ side, pivot, door: doorPivot });
  }

  let gearDeployState = 1.0;
  const applyGearPose = (deploy: number) => {
    const retracted = 1 - deploy;
    noseGearPivot.rotation.x = -retracted * 1.48;
    noseGearPivot.position.y = 0.66 + retracted * 0.18;
    noseGearPivot.scale.setScalar(THREE.MathUtils.lerp(0.56, 1.0, deploy));
    noseGearPivot.visible = deploy > 0.05;

    for (let i = 0; i < noseDoors.length; i++) {
      const side = i === 0 ? -1 : 1;
      noseDoors[i].rotation.z = side * deploy * 0.92;
    }

    for (let i = 0; i < mainGearPivots.length; i++) {
      const { side, pivot, door } = mainGearPivots[i];
      pivot.rotation.z = side * -retracted * 1.42;
      pivot.position.y = 0.68 + retracted * 0.18;
      pivot.scale.setScalar(THREE.MathUtils.lerp(0.54, 1.0, deploy));
      pivot.visible = deploy > 0.05;
      door.rotation.z = side * deploy * 0.76;
    }
  };
  applyGearPose(1.0);

  // === 11. ANTENNAS, EMISSIVE CHIN LAMP & AVIATION NAV / STROBE LIGHTS ===
  const landingLampHousing = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.095, 0.12, 0.16, 14)),
    darkMetalMat
  );
  landingLampHousing.rotation.x = Math.PI / 2 + 0.14;
  landingLampHousing.position.set(0, 0.66, -4.46);
  bodyGroup.add(landingLampHousing);

  const landingLampLens = new THREE.Mesh(
    trackGeo(new THREE.SphereGeometry(0.085, 12, 10)),
    landingLightMat
  );
  landingLampLens.position.set(0, 0.65, -4.53);
  bodyGroup.add(landingLampLens);

  const landingLampGlowMat = trackMat(
    new THREE.SpriteMaterial({
      map: glowTex,
      color: 0xfff4c2,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );
  const landingLampGlow = new THREE.Sprite(landingLampGlowMat);
  landingLampGlow.position.set(0, 0.65, -4.59);
  landingLampGlow.scale.set(1.1, 1.1, 1);
  bodyGroup.add(landingLampGlow);

  // Front dorsal whip antenna
  const frontWhipAntenna = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.011, 0.02, 0.64, 6)),
    darkMetalMat
  );
  frontWhipAntenna.position.set(0, 2.74, -2.14);
  frontWhipAntenna.rotation.x = -0.44;
  bodyGroup.add(frontWhipAntenna);

  // Tail boom towel-bar antenna
  const towelBarCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 1.54, 4.10),
    new THREE.Vector3(0, 1.34, 4.35),
    new THREE.Vector3(0, 1.44, 5.95),
    new THREE.Vector3(0, 1.72, 6.20),
  ]);
  bodyGroup.add(
    new THREE.Mesh(trackGeo(new THREE.TubeGeometry(towelBarCurve, 16, 0.016, 6, false)), darkMetalMat)
  );

  // Two small ventral blade antennas under curved belly
  for (const vz of [-0.45, 0.96]) {
    const vAntenna = new THREE.Mesh(
      trackGeo(new THREE.ConeGeometry(0.032, 0.30, 8)),
      darkMetalMat
    );
    vAntenna.scale.set(0.32, 1.0, 1.45);
    vAntenna.rotation.x = Math.PI - 0.32;
    vAntenna.position.set(0, 0.46, vz);
    bodyGroup.add(vAntenna);
  }

  // Port Red (-X) & Starboard Green (+X) Navigation Lights
  let navRedGlow!: THREE.Sprite;
  let navGreenGlow!: THREE.Sprite;

  for (const side of [-1, 1]) {
    const navSt = sampleStation(teardropStations, 1.34);
    const navX = side * evalOvalSideX(navSt, 1.06, 0.02);

    const navFairing = new THREE.Mesh(
      trackGeo(new THREE.CapsuleGeometry(0.052, 0.19, 6, 10)),
      darkMetalMat
    );
    navFairing.rotation.x = Math.PI / 2;
    navFairing.position.set(navX, 1.06, 1.34);
    bodyGroup.add(navFairing);

    const navBulb = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.07, 10, 8)),
      side < 0 ? navRedMat : navGreenMat
    );
    navBulb.position.set(navX + side * 0.04, 1.06, 1.24);
    bodyGroup.add(navBulb);

    const navGlowMat = trackMat(
      new THREE.SpriteMaterial({
        map: glowTex,
        color: side < 0 ? 0xff4444 : 0x22ff66,
        transparent: true,
        opacity: 0.36,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    const navGlow = new THREE.Sprite(navGlowMat);
    navGlow.position.copy(navBulb.position);
    navGlow.scale.set(1.55, 1.55, 1);
    bodyGroup.add(navGlow);
    if (side < 0) navRedGlow = navGlow;
    else navGreenGlow = navGlow;
  }

  // Rear Tail Steady White Navigation Light on Fenestron trailing edge
  const navTailBulb = new THREE.Mesh(
    trackGeo(new THREE.SphereGeometry(0.068, 10, 8)),
    navTailWhiteMat
  );
  navTailBulb.position.set(0, fenCenterY - 0.14, fenCenterZ + 1.08);
  bodyGroup.add(navTailBulb);

  const navTailGlow = new THREE.Sprite(
    trackMat(
      new THREE.SpriteMaterial({
        map: glowTex,
        color: 0xe6f2ff,
        transparent: true,
        opacity: 0.36,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    )
  );
  navTailGlow.position.copy(navTailBulb.position);
  navTailGlow.scale.set(1.25, 1.25, 1);
  bodyGroup.add(navTailGlow);

  // Dorsal & Ventral Red Anti-Collision Beacon Domes (pulsing ~1 Hz)
  const redBeaconBase = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.085, 0.105, 0.05, 12)),
    darkMetalMat
  );
  redBeaconBase.position.set(0, 3.04, 2.04);
  bodyGroup.add(redBeaconBase);

  const redBeaconDomeGeo = trackGeo(new THREE.SphereGeometry(0.095, 12, 10));
  const redBeaconTopMesh = new THREE.Mesh(redBeaconDomeGeo, redBeaconMat);
  redBeaconTopMesh.position.set(0, 3.09, 2.04);
  bodyGroup.add(redBeaconTopMesh);

  const redBeaconGlow = new THREE.Sprite(
    trackMat(
      new THREE.SpriteMaterial({
        map: glowTex,
        color: 0xff2828,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    )
  );
  redBeaconGlow.position.copy(redBeaconTopMesh.position);
  redBeaconGlow.scale.set(2.0, 2.0, 1);
  bodyGroup.add(redBeaconGlow);

  const redBeaconBellyMesh = new THREE.Mesh(redBeaconDomeGeo, redBeaconMat);
  redBeaconBellyMesh.position.set(0, 0.56, 0.48);
  bodyGroup.add(redBeaconBellyMesh);

  const redBeaconBellyGlow = new THREE.Sprite(
    trackMat(
      new THREE.SpriteMaterial({
        map: glowTex,
        color: 0xff2828,
        transparent: true,
        opacity: 0.65,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    )
  );
  redBeaconBellyGlow.position.copy(redBeaconBellyMesh.position);
  redBeaconBellyGlow.scale.set(1.75, 1.75, 1);
  bodyGroup.add(redBeaconBellyGlow);

  // White Double-Flash Strobes: Top of tall vertical tail fin + horizontal stabilizer endplate tips
  const beaconLightMesh = new THREE.Mesh(
    trackGeo(new THREE.SphereGeometry(0.115, 10, 8)),
    beaconMat
  );
  beaconLightMesh.position.set(0, fenCenterY + 2.28, fenCenterZ + 1.12);
  bodyGroup.add(beaconLightMesh);

  const beaconGlowMat = trackMat(
    new THREE.SpriteMaterial({
      map: glowTex,
      color: 0xffffff,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );
  const beaconGlow = new THREE.Sprite(beaconGlowMat);
  beaconGlow.position.copy(beaconLightMesh.position);
  beaconGlow.scale.set(2.4, 2.4, 1);
  bodyGroup.add(beaconGlow);

  const strobeGlows: THREE.Sprite[] = [beaconGlow];
  const tipStrobeGeo = trackGeo(new THREE.SphereGeometry(0.072, 10, 8));
  for (const side of [-1, 1]) {
    const tipStrobeMesh = new THREE.Mesh(tipStrobeGeo, beaconMat);
    tipStrobeMesh.position.set(side * (hStabSpan * 0.5 + 0.01), 2.50, 7.66);
    bodyGroup.add(tipStrobeMesh);

    const tipGlow = new THREE.Sprite(
      trackMat(
        new THREE.SpriteMaterial({
          map: glowTex,
          color: 0xffffff,
          transparent: true,
          opacity: 0.85,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        })
      )
    );
    tipGlow.position.copy(tipStrobeMesh.position);
    tipGlow.scale.set(2.1, 2.1, 1);
    bodyGroup.add(tipGlow);
    strobeGlows.push(tipGlow);
  }

  // === 12. 360° ARTICULATED NOSE SEARCHLIGHT GIMBAL (SINGLE SCENE-SPACE SPOTLIGHT) ===
  const gimbalMountPos = new THREE.Vector3(0.36, 0.60, -4.02);

  const gimbalBase = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.14, 0.18, 0.20, 12)),
    darkMetalMat
  );
  gimbalBase.position.set(gimbalMountPos.x, gimbalMountPos.y + 0.11, gimbalMountPos.z);
  bodyGroup.add(gimbalBase);

  const searchlightGimbal = new THREE.Group();
  searchlightGimbal.position.copy(gimbalMountPos);
  bodyGroup.add(searchlightGimbal);

  const housingGeo = trackGeo(new THREE.CylinderGeometry(0.14, 0.20, 0.36, 12));
  housingGeo.rotateX(-Math.PI / 2);
  const searchHousing = new THREE.Mesh(housingGeo, darkMetalMat);
  searchHousing.position.set(0, 0, 0.04);
  searchlightGimbal.add(searchHousing);

  const searchBulb = new THREE.Mesh(
    trackGeo(new THREE.SphereGeometry(0.145, 10, 8)),
    searchlightBulbMat
  );
  searchBulb.position.set(0, 0, 0.21);
  searchlightGimbal.add(searchBulb);

  const searchlight = new THREE.SpotLight(0xfffaf0, 0, 520, SEARCHLIGHT_SPOT_ANGLE, 0.25, 0.5);
  searchlight.position.copy(gimbalMountPos);

  const searchlightTarget = new THREE.Object3D();
  searchlightTarget.position.set(0, -18, -32);
  searchlight.target = searchlightTarget;

  const coneGeo = trackGeo(new THREE.ConeGeometry(1, 1, 24, 1, true));
  coneGeo.translate(0, -0.5, 0);
  coneGeo.rotateX(-Math.PI / 2);

  const coneCanvas = document.createElement('canvas');
  coneCanvas.width = 4;
  coneCanvas.height = 64;
  const coneCtx = coneCanvas.getContext('2d');
  if (coneCtx) {
    const grad = coneCtx.createLinearGradient(0, 0, 0, 64);
    grad.addColorStop(0.0, 'rgba(255, 248, 224, 0.95)');
    grad.addColorStop(0.18, 'rgba(255, 245, 214, 0.78)');
    grad.addColorStop(0.58, 'rgba(255, 242, 204, 0.34)');
    grad.addColorStop(0.86, 'rgba(255, 238, 196, 0.08)');
    grad.addColorStop(1.0, 'rgba(255, 238, 196, 0.0)');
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

  // === 13. VENTRAL NOZZLE & BAMBI BUCKET (COMPATIBLE WITH KEY [B]) ===
  const bellyNozzleAnchor = new THREE.Object3D();
  bellyNozzleAnchor.position.set(0, 0.56, 0.05);
  bodyGroup.add(bellyNozzleAnchor);

  const bucketPivot = new THREE.Group();
  bucketPivot.visible = false;

  const hookRing = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.13, 0.13, 0.2, 10)),
    darkMetalMat
  );
  hookRing.position.y = -0.1;
  bucketPivot.add(hookRing);

  const mainCableLen = BAMBI_CABLE_LENGTH - 1.65;
  const cableMesh = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.036, 0.036, mainCableLen, 6)),
    darkMetalMat
  );
  cableMesh.position.y = -mainCableLen / 2 - 0.1;
  bucketPivot.add(cableMesh);

  const bridleY = -mainCableLen - 0.1;
  const strapGeo = trackGeo(new THREE.CylinderGeometry(0.024, 0.024, 1.35, 6));
  for (let i = 0; i < 4; i++) {
    const ang = (i * Math.PI) / 2 + Math.PI / 4;
    const strap = new THREE.Mesh(strapGeo, accentMat);
    strap.position.set(Math.cos(ang) * 0.48, bridleY - 0.56, Math.sin(ang) * 0.48);
    strap.rotation.z = Math.cos(ang) * 0.62;
    strap.rotation.x = -Math.sin(ang) * 0.62;
    bucketPivot.add(strap);
  }

  const bucketCenterY = -BAMBI_CABLE_LENGTH;
  const bucketBody = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(1.02, 0.58, 1.48, 16)),
    orangeBucketMat
  );
  bucketBody.position.y = bucketCenterY;
  bucketBody.castShadow = true;
  bucketPivot.add(bucketBody);

  const bucketRim = new THREE.Mesh(
    trackGeo(new THREE.TorusGeometry(1.02, 0.085, 8, 20)),
    accentMat
  );
  bucketRim.rotation.x = Math.PI / 2;
  bucketRim.position.y = bucketCenterY + 0.72;
  bucketPivot.add(bucketRim);

  const bucketBand = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.86, 0.76, 0.24, 16)),
    accentMat
  );
  bucketBand.position.y = bucketCenterY + 0.05;
  bucketPivot.add(bucketBand);

  const dumpValve = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.32, 0.24, 0.32, 12)),
    darkMetalMat
  );
  dumpValve.position.y = bucketCenterY - 0.82;
  bucketPivot.add(dumpValve);

  const bucketWaterMesh = new THREE.Mesh(
    trackGeo(new THREE.CircleGeometry(0.94, 16)),
    bucketWaterMat
  );
  bucketWaterMesh.rotation.x = -Math.PI / 2;
  bucketWaterMesh.position.y = bucketCenterY + 0.66;
  bucketWaterMesh.visible = false;
  bucketPivot.add(bucketWaterMesh);

  const bucketNozzleAnchor = new THREE.Object3D();
  bucketNozzleAnchor.position.set(0, bucketCenterY - 0.95, 0);
  bucketPivot.add(bucketNozzleAnchor);

  // === 14. GROUND-PROJECTED CONTACT SHADOW & LANDING GUIDE RING ===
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
    trackGeo(new THREE.PlaneGeometry(8.2, 8.2)),
    landingMarkerMat
  );
  landingMarker.rotation.x = -Math.PI / 2;
  landingMarker.renderOrder = 6;

  // === 15. STATIC PBR MATERIAL BATCHING (MINIMAL DRAW CALLS) ===
  const cockpitExternalGroup = new THREE.Group();
  bodyGroup.add(cockpitExternalGroup);
  for (let i = 0; i < cockpitHideOnFirstPerson.length; i++) {
    cockpitExternalGroup.add(cockpitHideOnFirstPerson[i]);
  }
  const noShadows = new Set<THREE.Material>();
  mergeStaticGroupByMaterial(cockpitExternalGroup, new Set(), trackGeo, noShadows);

  mergeStaticGroupByMaterial(noseGearPivot, new Set(), trackGeo, noShadows);
  for (let i = 0; i < mainGearPivots.length; i++) {
    mergeStaticGroupByMaterial(mainGearPivots[i].pivot, new Set(), trackGeo, noShadows);
  }

  mergeStaticGroupByMaterial(
    mainRotorGroup,
    new Set<THREE.Object3D>([mainRotorBlur]),
    trackGeo,
    new Set<THREE.Material>([bladeMat])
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

  const bodyExcludes = new Set<THREE.Object3D>([
    mainRotorGroup,
    tailRotorGroup,
    cockpitExternalGroup,
    noseGearPivot,
    searchlightGimbal,
    beaconLightMesh,
    ...noseDoors,
    ...mainGearPivots.map((m) => m.pivot),
    ...mainGearPivots.map((m) => m.door),
  ]);
  mergeStaticGroupByMaterial(
    bodyGroup,
    bodyExcludes,
    trackGeo,
    new Set<THREE.Material>([primaryMat])
  );

  for (const d of noseDoors)
    d.traverse((o) => {
      if (o instanceof THREE.Mesh) o.castShadow = false;
    });
  for (const m of mainGearPivots)
    m.door.traverse((o) => {
      if (o instanceof THREE.Mesh) o.castShadow = false;
    });
  searchlightGimbal.traverse((o) => {
    if (o instanceof THREE.Mesh) o.castShadow = false;
  });
  beaconLightMesh.castShadow = false;

  return {
    helicopterId: 'mako',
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
    winchAnchor,
    cockpitCamLocalPos,
    updateLandingGear: (dt: number, deployTarget: number) => {
      const next =
        dt <= 0
          ? THREE.MathUtils.clamp(deployTarget, 0, 1)
          : THREE.MathUtils.damp(gearDeployState, deployTarget, 2.8, dt);
      if (Math.abs(next - gearDeployState) > 0.0005 || dt <= 0) {
        gearDeployState = next;
        applyGearPose(gearDeployState);
      }
    },
    applyLivery: (primaryHex, secondaryHex, accentHex) => {
      primaryMat.color.setHex(primaryHex ?? DEFAULT_PRIMARY);
      secondaryMat.color.setHex(secondaryHex ?? DEFAULT_SECONDARY);
      accentMat.color.setHex(accentHex ?? DEFAULT_ACCENT);
    },
    setCockpitView: (active) => {
      cockpitExternalGroup.visible = !active;
    },
    dispose: () => {
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      textures.forEach((t) => t.dispose());
    },
  };
}
