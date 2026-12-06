import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { createLandingMarkerTexture, createRotorBlurTexture } from './ProceduralTextures';
import { BAMBI_CABLE_LENGTH, SEARCHLIGHT_SPOT_ANGLE, type HelicopterRig } from './HelicopterModel';

/**
 * Merges static sibling/descendant THREE.Mesh nodes inside `container` that share the exact same
 * Material & renderOrder into a single BufferGeometry per material, eliminating redundant draw calls
 * while preserving PBR materials, decals, animations, and livery color updates 100% intact.
 */
export function mergeStaticGroupByMaterial(
  container: THREE.Group,
  excludeSubtrees: Set<THREE.Object3D>,
  trackGeo: <T extends THREE.BufferGeometry>(g: T) => T,
  shadowMaterials: Set<THREE.Material>
): void {
  container.updateWorldMatrix(true, true);
  const invContainer = container.matrixWorld.clone().invert();
  const relMat = new THREE.Matrix4();

  interface Bucket {
    material: THREE.Material;
    renderOrder: number;
    meshes: THREE.Mesh[];
    receiveShadow: boolean;
  }

  const buckets = new Map<string, Bucket>();

  const collect = (node: THREE.Object3D): void => {
    for (let i = 0; i < node.children.length; i++) {
      const child = node.children[i];
      if (excludeSubtrees.has(child)) continue;

      if (child instanceof THREE.Mesh && !(child instanceof THREE.InstancedMesh)) {
        const mat = child.material;
        if (!Array.isArray(mat)) {
          const key = `${mat.uuid}|${child.renderOrder}`;
          let bucket = buckets.get(key);
          if (!bucket) {
            bucket = {
              material: mat,
              renderOrder: child.renderOrder,
              meshes: [],
              receiveShadow: false,
            };
            buckets.set(key, bucket);
          }
          bucket.meshes.push(child);
          if (child.receiveShadow) bucket.receiveShadow = true;
        }
      }
      if (child.children.length > 0) {
        collect(child);
      }
    }
  };

  collect(container);

  for (const bucket of buckets.values()) {
    const { material, renderOrder, meshes, receiveShadow } = bucket;
    const castShadow = shadowMaterials.has(material);

    if (meshes.length === 1) {
      meshes[0].castShadow = castShadow;
      meshes[0].frustumCulled = true;
      continue;
    }

    const needsUV = 'map' in material && Boolean((material as THREE.MeshStandardMaterial).map);
    const preparedGeos: THREE.BufferGeometry[] = [];
    let mergeOk = true;

    for (let i = 0; i < meshes.length; i++) {
      const mesh = meshes[i];
      const src = mesh.geometry;
      if (!src || !src.getAttribute('position')) {
        mergeOk = false;
        break;
      }
      const g = src.index ? src.toNonIndexed() : src.clone();

      for (const attrName of Object.keys(g.attributes)) {
        if (attrName === 'position' || attrName === 'normal') continue;
        if (attrName === 'uv' && needsUV) continue;
        g.deleteAttribute(attrName);
      }
      if (needsUV && !g.getAttribute('uv')) {
        const vCount = g.getAttribute('position').count;
        g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(vCount * 2), 2));
      }

      relMat.multiplyMatrices(invContainer, mesh.matrixWorld);
      g.applyMatrix4(relMat);

      if (relMat.determinant() < 0) {
        const pos = g.getAttribute('position');
        for (let k = 0; k < pos.count; k += 3) {
          const x1 = pos.getX(k + 1),
            y1 = pos.getY(k + 1),
            z1 = pos.getZ(k + 1);
          pos.setXYZ(k + 1, pos.getX(k + 2), pos.getY(k + 2), pos.getZ(k + 2));
          pos.setXYZ(k + 2, x1, y1, z1);
        }
        pos.needsUpdate = true;
        if (needsUV) {
          const uv = g.getAttribute('uv');
          for (let k = 0; k < uv.count; k += 3) {
            const u1 = uv.getX(k + 1),
              v1 = uv.getY(k + 1);
            uv.setXY(k + 1, uv.getX(k + 2), uv.getY(k + 2));
            uv.setXY(k + 2, u1, v1);
          }
          uv.needsUpdate = true;
        }
        g.computeVertexNormals();
      } else if (!g.getAttribute('normal')) {
        g.computeVertexNormals();
      }

      preparedGeos.push(g);
    }

    if (!mergeOk || preparedGeos.length === 0) {
      for (const pg of preparedGeos) pg.dispose();
      for (const m of meshes) m.castShadow = castShadow;
      continue;
    }

    const merged = mergeGeometries(preparedGeos, false);
    for (const pg of preparedGeos) pg.dispose();

    if (!merged) {
      for (const m of meshes) m.castShadow = castShadow;
      continue;
    }

    for (let i = 0; i < meshes.length; i++) {
      meshes[i].parent?.remove(meshes[i]);
    }

    const mergedMesh = new THREE.Mesh(trackGeo(merged), material);
    mergedMesh.renderOrder = renderOrder;
    mergedMesh.castShadow = castShadow;
    mergedMesh.receiveShadow = receiveShadow;
    mergedMesh.frustumCulled = true;
    container.add(mergedMesh);
  }
}

interface LoftStation {
  z: number;
  yCenter: number;
  halfWidth: number;
  halfHeightTop: number;
  halfHeightBot: number;
  roundness: number;
  bellyFlat: number;
}

function evalStationPoint(
  st: LoftStation,
  theta: number,
  outwardOffset: number,
  out: THREE.Vector3
): THREE.Vector3 {
  const exp = 2 / Math.max(1.4, st.roundness);
  const c = Math.cos(theta);
  const sn = Math.sin(theta);

  const sx = Math.sign(c) * Math.pow(Math.abs(c), exp);
  const syRaw = Math.sign(sn) * Math.pow(Math.abs(sn), exp);

  const x = sx * (st.halfWidth + outwardOffset);
  let yOff =
    syRaw >= 0
      ? syRaw * (st.halfHeightTop + outwardOffset)
      : syRaw * (st.halfHeightBot + outwardOffset);

  if (syRaw < 0 && st.bellyFlat > 0) {
    const flatBlend = Math.pow(Math.abs(syRaw), 2.0) * st.bellyFlat;
    yOff = THREE.MathUtils.lerp(
      yOff,
      -(st.halfHeightBot + outwardOffset) * 0.94,
      flatBlend * 0.52
    );
  }

  return out.set(x, st.yCenter + yOff, st.z);
}

function evalSideWallX(st: LoftStation, y: number, outwardOffset: number): number {
  const dy = y - st.yCenter;
  const h = dy >= 0 ? st.halfHeightTop : st.halfHeightBot;
  const sy = THREE.MathUtils.clamp(Math.abs(dy) / Math.max(0.05, h), 0, 0.96);
  const p = Math.max(1.4, st.roundness);
  const sx = Math.pow(Math.max(0.015, 1 - Math.pow(sy, p)), 1 / p);
  return sx * st.halfWidth + outwardOffset;
}

function sampleStationAtZ(stations: LoftStation[], z: number): LoftStation {
  if (z <= stations[0].z) return { ...stations[0], z };
  const last = stations[stations.length - 1];
  if (z >= last.z) return { ...last, z };

  for (let i = 0; i < stations.length - 1; i++) {
    const a = stations[i];
    const b = stations[i + 1];
    if (z >= a.z && z <= b.z) {
      const t = (z - a.z) / Math.max(0.0001, b.z - a.z);
      const sm = THREE.MathUtils.lerp(t, t * t * (3 - 2 * t), 0.42);
      return {
        z,
        yCenter: THREE.MathUtils.lerp(a.yCenter, b.yCenter, sm),
        halfWidth: THREE.MathUtils.lerp(a.halfWidth, b.halfWidth, sm),
        halfHeightTop: THREE.MathUtils.lerp(a.halfHeightTop, b.halfHeightTop, sm),
        halfHeightBot: THREE.MathUtils.lerp(a.halfHeightBot, b.halfHeightBot, sm),
        roundness: THREE.MathUtils.lerp(a.roundness, b.roundness, sm),
        bellyFlat: THREE.MathUtils.lerp(a.bellyFlat, b.bellyFlat, sm),
      };
    }
  }
  return { ...last, z };
}

/**
 * Watertight outward-wound lofted hull geometry ordered along +Z (nose -> tail).
 */
function buildLoftedHullGeometry(
  stations: LoftStation[],
  radialSegments = 40,
  capFront = true,
  capBack = true,
  ringZOffset?: (stationIdx: number, numStations: number, theta: number) => number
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
      evalStationPoint(st, theta, 0, tmp);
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
 * Projects a distortion-free transparent decal onto a lofted sidewall in exact (z, y) coordinates.
 */
function buildSideDecalOnHull(
  stations: LoftStation[],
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
    const st = sampleStationAtZ(stations, z);

    for (let i = 0; i <= ySegs; i++) {
      const vFrac = i / ySegs;
      const y = THREE.MathUtils.lerp(yBottom, yTop, vFrac);
      const x = side * evalSideWallX(st, y, outwardOffset);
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

/** Creates a clockwise rounded-rectangle THREE.Path hole (or CCW shape) from corner coordinates. */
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

    const r = Math.min(cornerRadius, l1 * 0.4, l2 * 0.4);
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
 * Watertight, T-junction-free XY edge-midpoint subdivision for planar 2D/extruded shapes before
 * warping onto compound-curved 3D aircraft surfaces. Because each edge split depends purely on its
 * two endpoint coordinates, adjacent triangles always agree on splits and midpoints.
 */
function subdivideGeometryXY(
  sourceGeo: THREE.BufferGeometry,
  maxEdgeLen: number,
  passes = 2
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
          // Rotate so the single UNSPLIT edge is (c -> a), meaning (a -> b) and (b -> c) ARE split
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

/**
 * Organic aerodynamic barrel cross-section for the AS365 N3 Dauphin:
 * Fullest at the door beltline (1.19m) and smoothly curving inward both upward toward the rounded
 * dome roof crown and downward toward the hydrodynamic dolphin belly — zero boxy 90° edges!
 */
function evalCabinHalfWidth(z: number, y: number): number {
  const yMid = 1.48;
  const ny =
    y >= yMid
      ? THREE.MathUtils.clamp((y - yMid) / 1.0, 0, 1)
      : THREE.MathUtils.clamp((yMid - y) / 0.84, 0, 1);

  const tuck = y >= yMid ? 0.28 * Math.pow(ny, 1.85) : 0.33 * Math.pow(ny, 1.8);
  const baseW = 1.19 * (1 - tuck);

  let taper = 1.0;
  // Smooth aerodynamic forward taper ahead of z = -1.90 into the rounded dolphin nose (z = -4.12)
  if (z < -1.90) {
    const tFront = THREE.MathUtils.clamp((-1.90 - z) / 2.22, 0, 1);
    const sm = tFront * tFront * (3 - 2 * tFront);
    taper *= 1 - 0.24 * Math.pow(sm, 0.95);
  }
  // Gentle aft cabin taper behind z = 1.15 so cabin flows seamlessly into the tail boom
  if (z > 1.15) {
    const tAft = THREE.MathUtils.clamp((z - 1.15) / 0.9, 0, 1);
    const sm = tAft * tAft * (3 - 2 * tAft);
    taper *= 1 - 0.09 * sm;
  }
  return baseW * taper;
}

/**
 * Evaluates compound-curved panoramic windshield wraparound Z along (x, y) so the glass hugs the
 * rounded dolphin nose at centerline (z = -3.86 sill -> -2.64 brow) and wraps back seamlessly to
 * meet the side A-pillar at outer edges (z = -3.14 sill -> -2.36 brow).
 */
function evalWindshieldBowZ(x: number, y: number): number {
  const frac = THREE.MathUtils.clamp((y - 1.34) / (2.38 - 1.34), 0, 1);
  const baseZ = THREE.MathUtils.lerp(-3.14, -2.36, frac);
  const halfW = Math.max(0.45, evalCabinHalfWidth(baseZ, y));
  const nx = THREE.MathUtils.clamp(Math.abs(x) / halfW, 0, 1);
  const bow = THREE.MathUtils.lerp(0.72, 0.28, frac) * (1 - nx * nx);
  return baseZ - bow;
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

/**
 * Draws an ultra-crisp Brazilian national flag (emerald green field, golden diamond,
 * royal blue globe with curved white equatorial band & stars).
 */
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

/**
 * Generates crisp transparent CanvasTexture for BOTH sides of the upper crimson doghouse
 * (right behind the lateral turbine filter bulges): Small Brazilian flag + condensed white "PT-OPS".
 */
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
    // [BRAZIL FLAG]  PT-OPS (flag forward behind turbine bulge, condensed white registration aft)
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
    // PT-OPS  [BRAZIL FLAG] (symmetric longitudinal placement, still reads left-to-right!)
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

/**
 * Generates crisp compact "FDMA" block logo with two short white horizontal bars
 * concentrated strictly on the lower panel of the central sliding door (no long full-length stripe).
 */
function createCenterDoorFdmaTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // Two crisp short horizontal white accent bars framing the classic FDMA rescue block
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(46, 56, 420, 22);
  ctx.fillRect(46, 178, 420, 22);

  // Subtle compact rescue badge bars flanking FDMA
  ctx.fillRect(46, 94, 42, 68);
  ctx.fillRect(424, 94, 42, 68);

  // Bold white "FDMA" agency typography centered cleanly between the two horizontal bars
  ctx.font = '900 84px "Inter", "Segoe UI", Arial, sans-serif';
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

/**
 * Generates crisp tail-fin livery decal: dark charcoal/black "AS 365 N3" + stylized emblem above it.
 */
function createTailFinDecalTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // Small stylized aerodynamic rescue emblem above model text
  ctx.save();
  ctx.translate(256, 74);
  ctx.fillStyle = '#181c24';
  ctx.beginPath();
  ctx.arc(0, 0, 32, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 4;
  ctx.stroke();

  ctx.fillStyle = '#facc15';
  ctx.beginPath();
  ctx.moveTo(0, -19);
  ctx.lineTo(14, 12);
  ctx.lineTo(0, 5);
  ctx.lineTo(-14, 12);
  ctx.closePath();
  ctx.fill();

  // Subtle stylized wing chevrons flanking the emblem
  ctx.fillStyle = '#181c24';
  for (const s of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(s * 38, -8);
    ctx.lineTo(s * 86, -14);
    ctx.lineTo(s * 76, -2);
    ctx.lineTo(s * 38, 0);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(s * 38, 6);
    ctx.lineTo(s * 74, 4);
    ctx.lineTo(s * 64, 14);
    ctx.lineTo(s * 38, 13);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // Crisp dark charcoal/black "AS 365 N3" model designation
  ctx.font = '900 62px "Inter", "Segoe UI", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#161a22';
  ctx.fillText('AS 365 N3', 256, 158);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(maxAnisotropy, 8);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Builds an ultra-detailed, muscular, true-to-scale **Airbus AS365 N3 Dauphin** rescue helicopter:
 * - Tall, wide, full-bodied cabin (+35% height & +20% width vs slender revision) with real punched
 *   3D crimson window cutouts, semi-transparent reflective glass, and full visible 3D cockpit/cabin
 *   interior (glareshield, MFDs, 2 pilot seats, rear bench, dark floor & bulkhead).
 * - Short, blunt, rounded, slightly drooped white dolphin radome nose with twin Pitot tubes & nose lamp.
 * - Steep 45° panoramic dual front windshields (firm crimson center pillar) + 2 curved teal eyebrow
 *   windows + 2 lower chin windows + 3 large side window bays per side (pilot tall + lower small door
 *   window, wide central sliding-door window, medium rear window).
 * - Multi-layered sculpted crimson doghouse with recessed frontal air intakes, tall central rotor
 *   mast collar, protruding lateral turbine filter bulges, twin burned-metal rear exhausts, and
 *   high-res Brazilian flag + condensed white "PT-OPS" on both flanks.
 * - Compact "FDMA" block with two short white horizontal bars solely on the lower central sliding doors,
 *   high-visibility yellow/black door handles, raised right-side crimson rescue hoist pod, antennas,
 *   muscular continuous tail boom, +25% larger solid Fenestron (10 spinning blades) with "AS 365 N3" +
 *   emblem, airfoil horizontal stabilizer with large bottom-heavy swept endplates, 4-blade main rotor,
 *   and clean belly-retracting tricycle wheeled landing gear.
 */
export function createDauphinAS365Rig(maxAnisotropy: number): HelicopterRig {
  const root = new THREE.Group();
  root.name = 'AS365_N3_Dauphin';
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

  // === MATERIALS (Vivid Glossy Rescue Crimson #d10e18 + Semi-Transparent Clearcoat Glass) ===
  const DEFAULT_PRIMARY = 0xd10e18;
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

  // Realistic semi-transparent reflective aviation glass revealing cockpit & cabin interior
  const cockpitGlassMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x0a1520,
      roughness: 0.08,
      metalness: 0.2,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      transparent: true,
      opacity: 0.68,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );

  // Authentic dark teal-blue tinted curved overhead eyebrow windows (#0d3b4c, opacity 0.72)
  const eyebrowGlassMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x0d3b4c,
      roughness: 0.08,
      metalness: 0.22,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      transparent: true,
      opacity: 0.72,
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

  const exhaustMetalMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x2a2d34,
      roughness: 0.35,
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
      color: 0x121822,
      roughness: 0.88,
      metalness: 0.1,
    })
  );

  const seatMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x283446,
      roughness: 0.8,
      metalness: 0.08,
    })
  );

  const avionicsCyanMat = trackMat(new THREE.MeshBasicMaterial({ color: 0x38bdf8 }));
  const avionicsGreenMat = trackMat(new THREE.MeshBasicMaterial({ color: 0x34d399 }));

  const bladeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x1e242e,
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

  // Purely emissive aviation lights (zero extra real SpotLight/PointLight!)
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

  // === 1. ORGANICALLY ROUNDED, DROOPED WHITE DOLPHIN RADOME NOSE (CURVED SEAM INTO CRIMSON COWL) ===
  const noseProfileStations: LoftStation[] = [
    { z: -4.92, yCenter: 0.83, halfWidth: 0.07, halfHeightTop: 0.06, halfHeightBot: 0.055, roundness: 2.0, bellyFlat: 0.0 },
    { z: -4.83, yCenter: 0.86, halfWidth: 0.35, halfHeightTop: 0.21, halfHeightBot: 0.18, roundness: 2.05, bellyFlat: 0.05 },
    { z: -4.64, yCenter: 0.92, halfWidth: 0.62, halfHeightTop: 0.33, halfHeightBot: 0.27, roundness: 2.15, bellyFlat: 0.12 },
    { z: -4.38, yCenter: 0.99, halfWidth: 0.80, halfHeightTop: 0.41, halfHeightBot: 0.35, roundness: 2.25, bellyFlat: 0.22 },
    { z: -4.12, yCenter: 1.05, halfWidth: 0.90, halfHeightTop: 0.44, halfHeightBot: 0.40, roundness: 2.35, bellyFlat: 0.28 },
    { z: -3.68, yCenter: 1.08, halfWidth: 0.96, halfHeightTop: 0.45, halfHeightBot: 0.44, roundness: 2.45, bellyFlat: 0.32 },
  ];

  // Glossy white rounded dolphin radome cap with curved aerodynamic paint boundary (no vertical slice!)
  const whiteRadomeStations: LoftStation[] = [];
  for (let i = 0; i <= 14; i++) {
    const z = THREE.MathUtils.lerp(-4.92, -4.14, i / 14);
    whiteRadomeStations.push(sampleStationAtZ(noseProfileStations, z));
  }
  const radomeMesh = new THREE.Mesh(
    trackGeo(
      buildLoftedHullGeometry(whiteRadomeStations, 42, true, true, (s, n, theta) => {
        const v = s / Math.max(1, n - 1);
        return -0.09 * Math.sin(theta) * Math.pow(v, 1.5);
      })
    ),
    secondaryMat
  );
  radomeMesh.castShadow = true;
  radomeMesh.receiveShadow = true;
  bodyGroup.add(radomeMesh);

  // Seamless organic crimson nose collar matching the exact curved radome seam (ends cleanly ahead of chin windows)
  const redNoseStations: LoftStation[] = [];
  for (let i = 0; i <= 10; i++) {
    const z = THREE.MathUtils.lerp(-4.155, -3.68, i / 10);
    redNoseStations.push(sampleStationAtZ(noseProfileStations, z));
  }
  const redNoseCollar = new THREE.Mesh(
    trackGeo(
      buildLoftedHullGeometry(redNoseStations, 42, true, true, (s, n, theta) => {
        const v = s / Math.max(1, n - 1);
        return -0.09 * Math.sin(theta) * (1 - v);
      })
    ),
    primaryMat
  );
  redNoseCollar.castShadow = true;
  redNoseCollar.receiveShadow = true;
  bodyGroup.add(redNoseCollar);

  // Curved upper crimson nose hood bridging radome to the wraparound windshield sill (leaves chin footwell open!)
  const noseDeckStations: LoftStation[] = [
    { z: -4.10, yCenter: 1.24, halfWidth: 0.78, halfHeightTop: 0.14, halfHeightBot: 0.06, roundness: 2.2, bellyFlat: 0.0 },
    { z: -3.72, yCenter: 1.27, halfWidth: 0.89, halfHeightTop: 0.15, halfHeightBot: 0.06, roundness: 2.3, bellyFlat: 0.0 },
    { z: -3.38, yCenter: 1.30, halfWidth: 0.95, halfHeightTop: 0.14, halfHeightBot: 0.06, roundness: 2.35, bellyFlat: 0.0 },
    { z: -3.08, yCenter: 1.32, halfWidth: 0.99, halfHeightTop: 0.12, halfHeightBot: 0.05, roundness: 2.35, bellyFlat: 0.0 },
  ];
  const noseDeckMesh = new THREE.Mesh(
    trackGeo(buildLoftedHullGeometry(noseDeckStations, 32, true, true)),
    primaryMat
  );
  noseDeckMesh.castShadow = true;
  noseDeckMesh.receiveShadow = true;
  bodyGroup.add(noseDeckMesh);

  // Twin small dark-metal Pitot probes emerging cleanly from the lower sides of the nose
  for (const side of [-1, 1]) {
    const pitotMount = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.022, 0.028, 0.14, 8)),
      darkMetalMat
    );
    pitotMount.rotation.z = side * Math.PI * 0.42;
    pitotMount.position.set(side * 0.65, 0.88, -4.46);
    bodyGroup.add(pitotMount);

    const pitotTube = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.012, 0.016, 0.34, 8)),
      darkMetalMat
    );
    pitotTube.rotation.x = Math.PI / 2;
    pitotTube.position.set(side * 0.71, 0.88, -4.62);
    bodyGroup.add(pitotTube);
  }

  // === 2. ORGANIC BARREL-CURVED CABIN SHELL WITH HYDRODYNAMIC BELLY, DOME ROOF & 5 REAL WINDOW CUTOUTS ===
  // 2A. Rounded Hydrodynamic Dolphin Belly (no flat shoebox!) & Smooth Rounded Dome Roof Crown
  const bellyStations: LoftStation[] = [
    { z: -4.08, yCenter: 0.86, halfWidth: 0.72, halfHeightTop: 0.10, halfHeightBot: 0.24, roundness: 2.25, bellyFlat: 0.20 },
    { z: -3.35, yCenter: 0.88, halfWidth: 0.83, halfHeightTop: 0.11, halfHeightBot: 0.29, roundness: 2.35, bellyFlat: 0.28 },
    { z: -2.15, yCenter: 0.88, halfWidth: 0.94, halfHeightTop: 0.12, halfHeightBot: 0.32, roundness: 2.45, bellyFlat: 0.32 },
    { z: 1.15, yCenter: 0.88, halfWidth: 0.95, halfHeightTop: 0.12, halfHeightBot: 0.32, roundness: 2.45, bellyFlat: 0.32 },
    { z: 1.65, yCenter: 0.92, halfWidth: 0.91, halfHeightTop: 0.12, halfHeightBot: 0.30, roundness: 2.40, bellyFlat: 0.28 },
    { z: 2.02, yCenter: 0.98, halfWidth: 0.84, halfHeightTop: 0.12, halfHeightBot: 0.26, roundness: 2.35, bellyFlat: 0.22 },
  ];
  const bellySampled: LoftStation[] = [];
  for (let i = 0; i <= 20; i++) {
    const z = THREE.MathUtils.lerp(-4.08, 2.02, i / 20);
    bellySampled.push(sampleStationAtZ(bellyStations, z));
  }
  const bellyMesh = new THREE.Mesh(
    trackGeo(buildLoftedHullGeometry(bellySampled, 38, true, true)),
    primaryMat
  );
  bellyMesh.castShadow = true;
  bellyMesh.receiveShadow = true;
  bodyGroup.add(bellyMesh);

  const roofStations: LoftStation[] = [
    { z: -2.68, yCenter: 2.30, halfWidth: 0.76, halfHeightTop: 0.22, halfHeightBot: 0.08, roundness: 2.2, bellyFlat: 0.0 },
    { z: -2.32, yCenter: 2.28, halfWidth: 0.88, halfHeightTop: 0.28, halfHeightBot: 0.10, roundness: 2.3, bellyFlat: 0.0 },
    { z: -1.78, yCenter: 2.26, halfWidth: 0.97, halfHeightTop: 0.31, halfHeightBot: 0.11, roundness: 2.35, bellyFlat: 0.0 },
    { z: 1.18, yCenter: 2.26, halfWidth: 0.97, halfHeightTop: 0.31, halfHeightBot: 0.11, roundness: 2.35, bellyFlat: 0.0 },
    { z: 1.98, yCenter: 2.26, halfWidth: 0.90, halfHeightTop: 0.29, halfHeightBot: 0.11, roundness: 2.3, bellyFlat: 0.0 },
  ];
  const roofSampled: LoftStation[] = [];
  for (let i = 0; i <= 20; i++) {
    const z = THREE.MathUtils.lerp(-2.68, 1.98, i / 20);
    roofSampled.push(sampleStationAtZ(roofStations, z));
  }
  const roofMesh = new THREE.Mesh(
    trackGeo(buildLoftedHullGeometry(roofSampled, 38, true, true)),
    primaryMat
  );
  roofMesh.castShadow = true;
  roofMesh.receiveShadow = true;
  bodyGroup.add(roofMesh);

  // 2B. Left & Right Compound Barrel-Curved Cabin Side Walls WITH 5 FAITHFUL PUNCHED WINDOW HOLES PER SIDE!
  //   1. Small slightly-angled rounded Chin/Footwell Window right behind white dolphin nose
  //   2. 1st Pilot Door UPPER Window (narrower vertical window with raked front matching A-pillar)
  //   3. 1st Pilot Door LOWER Window (small rounded visor below crimson horizontal bar)
  //   4. 2nd Central Crew/Emergency Door Window (largest & widest, with FDMA logo directly below)
  //   5. 3rd Rear Cabin Window (aligned height, smooth rounded corners)
  const wallDepth = 0.085;
  const wallBevelThick = 0.015;

  const sideHoleDefs: Array<{ pts: Array<[number, number]>; r: number }> = [
    // 1. Small angled rounded Chin / Footwell Window right below front windshield corner
    {
      pts: [
        [-3.64, 0.90],
        [-3.04, 0.86],
        [-3.00, 1.18],
        [-3.52, 1.20],
      ],
      r: 0.11,
    },
    // 2. 1st Door (Pilot/Copilot) UPPER Window — narrower vertical window raked along A-pillar
    {
      pts: [
        [-2.90, 1.38],
        [-1.54, 1.38],
        [-1.54, 2.22],
        [-2.28, 2.22],
      ],
      r: 0.15,
    },
    // 3. 1st Door (Pilot/Copilot) LOWER Window — compact rounded lower visor below crimson horizontal bar
    {
      pts: [
        [-2.42, 0.86],
        [-1.60, 0.86],
        [-1.60, 1.22],
        [-2.36, 1.22],
      ],
      r: 0.10,
    },
    // 4. 2nd Door (Central Sliding Door) — LARGEST & WIDEST window with FDMA block directly underneath
    {
      pts: [
        [-1.32, 1.38],
        [0.42, 1.38],
        [0.42, 2.22],
        [-1.32, 2.22],
      ],
      r: 0.16,
    },
    // 5. 3rd Door / Rear Cabin Window — matched height & smooth rounded corners
    {
      pts: [
        [0.64, 1.38],
        [1.62, 1.38],
        [1.62, 2.22],
        [0.64, 2.22],
      ],
      r: 0.16,
    },
  ];

  const buildSideWallAndGlass = (side: -1 | 1): void => {
    // Map world Z -> 2D X so determinant stays +1 on BOTH sides (outward normals preserved!)
    const to2d = (z: number, y: number): [number, number] => [side > 0 ? -z : z, y];

    // Outer boundary aligned cleanly between curved lower chine (y=0.78) and rounded dome roof rail (y=2.38)
    const outerPts2d: Array<[number, number]> =
      side > 0
        ? [
            to2d(1.94, 0.78),
            to2d(-3.92, 0.78),
            to2d(-3.88, 1.24),
            to2d(-3.14, 1.34),
            to2d(-2.36, 2.38),
            to2d(1.94, 2.38),
          ]
        : [
            to2d(-3.92, 0.78),
            to2d(1.94, 0.78),
            to2d(1.94, 2.38),
            to2d(-2.36, 2.38),
            to2d(-3.14, 1.34),
            to2d(-3.88, 1.24),
          ];

    const wallShape = new THREE.Shape();
    wallShape.moveTo(outerPts2d[0][0], outerPts2d[0][1]);
    for (let i = 1; i < outerPts2d.length; i++) {
      wallShape.lineTo(outerPts2d[i][0], outerPts2d[i][1]);
    }
    wallShape.closePath();

    for (const h of sideHoleDefs) {
      const holePts = h.pts.map(([z, y]) => to2d(z, y));
      if (side > 0) holePts.reverse();
      wallShape.holes.push(createRoundedPolyPath(holePts, h.r, false));
    }

    const rawWallGeo = new THREE.ExtrudeGeometry(wallShape, {
      depth: wallDepth,
      bevelEnabled: true,
      bevelThickness: wallBevelThick,
      bevelSize: 0.012,
      bevelSegments: 3,
      curveSegments: 12,
      steps: 1,
    });

    // Subdivide large door/pillar triangles cleanly BEFORE warping so barrel bulge is butter-smooth!
    const subWallGeo = subdivideGeometryXY(rawWallGeo, 0.22, 3);
    rawWallGeo.dispose();

    const pos = subWallGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x2d = pos.getX(i);
      const y = pos.getY(i);
      const z2d = pos.getZ(i); // -bevelThick .. wallDepth + bevelThick
      const zWorld = side > 0 ? -x2d : x2d;
      const halfW = evalCabinHalfWidth(zWorld, y);
      const xWorld = side * (halfW - (wallDepth + wallBevelThick - z2d));
      pos.setXYZ(i, xWorld, y, zWorld);
    }
    pos.needsUpdate = true;

    const wallGeo = mergeVertices(subWallGeo, 1e-4);
    subWallGeo.dispose();
    wallGeo.computeVertexNormals();

    const wallMesh = new THREE.Mesh(trackGeo(wallGeo), primaryMat);
    wallMesh.castShadow = true;
    wallMesh.receiveShadow = true;
    bodyGroup.add(wallMesh);

    // Build smoothly curved recessed semi-transparent glass panes seated inside each of the 5 cutouts!
    for (let hIdx = 0; hIdx < sideHoleDefs.length; hIdx++) {
      const h = sideHoleDefs[hIdx];
      const panePts = h.pts.map(([z, y]) => to2d(z, y));
      if (side > 0) panePts.reverse();
      const paneShape = createRoundedPolyPath(panePts, h.r, true) as THREE.Shape;
      const rawPaneGeo = new THREE.ShapeGeometry(paneShape, 12);
      const subPaneGeo = subdivideGeometryXY(rawPaneGeo, 0.20, 3);
      rawPaneGeo.dispose();

      const pPos = subPaneGeo.attributes.position;
      for (let i = 0; i < pPos.count; i++) {
        const x2d = pPos.getX(i);
        const y = pPos.getY(i);
        const zWorld = side > 0 ? -x2d : x2d;
        // Recessed 3.0cm inside the beveled crimson door skin for authentic 3D window depth
        const halfW = evalCabinHalfWidth(zWorld, y) - 0.03;
        pPos.setXYZ(i, side * halfW, y, zWorld);
      }
      pPos.needsUpdate = true;

      const paneGeo = mergeVertices(subPaneGeo, 1e-4);
      subPaneGeo.dispose();
      paneGeo.computeVertexNormals();

      const paneMesh = new THREE.Mesh(trackGeo(paneGeo), cockpitGlassMat);
      paneMesh.renderOrder = 2;
      bodyGroup.add(paneMesh);
      if (hIdx === 0) cockpitHideOnFirstPerson.push(paneMesh);
    }
  };

  buildSideWallAndGlass(1);
  buildSideWallAndGlass(-1);

  // 2C. Compound-Curved Wraparound Panoramic Dual Windshield Frame (Slim Crimson Center Pillar + Smooth Glass!)
  const wsDepth = 0.08;
  const wsBevelThick = 0.014;
  const wsFrameShape = new THREE.Shape();
  wsFrameShape.moveTo(-1.16, 0.0);
  wsFrameShape.lineTo(1.16, 0.0);
  wsFrameShape.lineTo(1.06, 1.0);
  wsFrameShape.lineTo(-1.06, 1.0);
  wsFrameShape.closePath();

  // Two large curved panoramic windshield cutouts divided by a sleek slim crimson center pillar
  const wsHoleDefs: Array<Array<[number, number]>> = [
    [
      [-0.98, 0.07],
      [-0.055, 0.07],
      [-0.055, 0.90],
      [-0.90, 0.90],
    ],
    [
      [0.055, 0.07],
      [0.98, 0.07],
      [0.90, 0.90],
      [0.055, 0.90],
    ],
  ];
  for (const hPts of wsHoleDefs) {
    wsFrameShape.holes.push(createRoundedPolyPath(hPts, 0.09, false));
  }

  const rawWsFrameGeo = new THREE.ExtrudeGeometry(wsFrameShape, {
    depth: wsDepth,
    bevelEnabled: true,
    bevelThickness: wsBevelThick,
    bevelSize: 0.01,
    bevelSegments: 3,
    curveSegments: 12,
    steps: 1,
  });
  const subWsFrameGeo = subdivideGeometryXY(rawWsFrameGeo, 0.16, 3);
  rawWsFrameGeo.dispose();

  // Warp subdivided 2D frame/panes onto the compound-curved wraparound dolphin windshield surface
  const warpWindshieldVerts = (geo: THREE.BufferGeometry, insetFromOuter: number | null): void => {
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x2d = pos.getX(i); // -1.16 .. +1.16
      const vFrac = THREE.MathUtils.clamp(pos.getY(i), 0, 1); // 0 = sill (y=1.34), 1 = brow (y=2.38)
      const z2d = pos.getZ(i);

      const y = THREE.MathUtils.lerp(1.34, 2.38, vFrac);
      const zRef = THREE.MathUtils.lerp(-3.14, -2.36, vFrac);
      const maxHalfW = evalCabinHalfWidth(zRef, y);
      const normX = THREE.MathUtils.clamp(x2d / THREE.MathUtils.lerp(1.16, 1.06, vFrac), -1, 1);
      const xWorld = -normX * maxHalfW;

      const outerZ = evalWindshieldBowZ(xWorld, y);
      const offsetInward =
        insetFromOuter !== null ? insetFromOuter : wsDepth + wsBevelThick - z2d;
      const zWorld = outerZ + offsetInward * 0.72;
      const yWorld = y - offsetInward * 0.44;
      pos.setXYZ(i, xWorld, yWorld, zWorld);
    }
    pos.needsUpdate = true;
  };

  warpWindshieldVerts(subWsFrameGeo, null);
  const wsFrameGeo = mergeVertices(subWsFrameGeo, 1e-4);
  subWsFrameGeo.dispose();
  wsFrameGeo.computeVertexNormals();
  const wsFrameMesh = new THREE.Mesh(trackGeo(wsFrameGeo), primaryMat);
  wsFrameMesh.castShadow = true;
  wsFrameMesh.receiveShadow = true;
  bodyGroup.add(wsFrameMesh);

  // Two smoothly compound-curved semi-transparent windshield glass panes (hidden in 1st-person Cockpit mode)
  for (const hPts of wsHoleDefs) {
    const paneShape = createRoundedPolyPath(hPts, 0.09, true) as THREE.Shape;
    const rawPaneGeo = new THREE.ShapeGeometry(paneShape, 14);
    const subPaneGeo = subdivideGeometryXY(rawPaneGeo, 0.14, 3);
    rawPaneGeo.dispose();
    warpWindshieldVerts(subPaneGeo, 0.03);
    const paneGeo = mergeVertices(subPaneGeo, 1e-4);
    subPaneGeo.dispose();
    paneGeo.computeVertexNormals();
    const paneMesh = new THREE.Mesh(trackGeo(paneGeo), cockpitGlassMat);
    paneMesh.renderOrder = 2;
    bodyGroup.add(paneMesh);
    cockpitHideOnFirstPerson.push(paneMesh);
  }

  // 2D. Two Curved Overhead Eyebrow Windows molded organically onto the dome roof curve (#0d3b4c, opacity 0.72)
  const buildCurvedEyebrowWindow = (side: -1 | 1): THREE.Mesh => {
    const uSegs = 10;
    const vSegs = 6;
    const cols = vSegs + 1;
    const positions: number[] = [];
    const indices: number[] = [];

    for (let iu = 0; iu <= uSegs; iu++) {
      const u = iu / uSegs; // 0 = inner center divider, 1 = outer roof shoulder
      const xMag = THREE.MathUtils.lerp(0.08, 0.76, u);
      const x = side * xMag;
      const zBrow = evalWindshieldBowZ(x, 2.38);
      // Gentle rounded-corner chord taper near inner/outer edges for smooth aviation eyebrow shape
      const edgeArch = Math.sin(Math.PI * Math.pow(u, 0.92));
      const zFront = zBrow + 0.09 + 0.045 * (1 - edgeArch);
      const zBack = zBrow + 0.50 - 0.065 * (1 - edgeArch);

      for (let iv = 0; iv <= vSegs; iv++) {
        const v = iv / vSegs;
        const z = THREE.MathUtils.lerp(zFront, zBack, v);
        const st = sampleStationAtZ(roofStations, z);
        const sx = THREE.MathUtils.clamp(Math.abs(x) / Math.max(0.1, st.halfWidth), 0, 0.94);
        const p = Math.max(1.6, st.roundness);
        const sy = Math.pow(Math.max(0.01, 1 - Math.pow(sx, p)), 1 / p);
        const y = st.yCenter + sy * st.halfHeightTop + 0.012;
        positions.push(x, y, z);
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

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(trackGeo(geo), eyebrowGlassMat);
    mesh.renderOrder = 2;
    return mesh;
  };
  for (const side of [-1, 1] as const) {
    const browMesh = buildCurvedEyebrowWindow(side);
    bodyGroup.add(browMesh);
    cockpitHideOnFirstPerson.push(browMesh);
  }

  // 2E. Visible 3D Cabin & Cockpit Interior (Glareshield, MFDs, Rudder Pedals, 2 Pilot Seats, Rear Bench, Dark Floor)
  const cabinFloor = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(1.72, 0.08, 5.45)),
    interiorDarkMat
  );
  cabinFloor.position.set(0, 0.78, -0.95);
  bodyGroup.add(cabinFloor);

  const rearBulkhead = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(1.94, 1.54, 0.14)),
    interiorDarkMat
  );
  rearBulkhead.position.set(0, 1.56, 1.76);
  bodyGroup.add(rearBulkhead);

  const ceilingHeadliner = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(1.68, 0.08, 4.18)),
    interiorDarkMat
  );
  ceilingHeadliner.position.set(0, 2.34, -0.28);
  bodyGroup.add(ceilingHeadliner);

  // Cockpit Glareshield & Instrument Console (always visible through curved windshield AND in Cockpit view!)
  const glareshield = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.82, 0.92, 0.28, 20, 1, false, -Math.PI * 0.5, Math.PI)),
    interiorDarkMat
  );
  glareshield.scale.set(1.0, 1.0, 0.68);
  glareshield.position.set(0, 1.36, -3.32);
  bodyGroup.add(glareshield);

  const centerPedestal = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.30, 0.58, 1.02)),
    interiorDarkMat
  );
  centerPedestal.position.set(0, 1.08, -2.96);
  bodyGroup.add(centerPedestal);

  const mfdLeft = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(0.32, 0.16)), avionicsCyanMat);
  mfdLeft.position.set(-0.34, 1.40, -3.02);
  mfdLeft.rotation.x = -0.26;
  bodyGroup.add(mfdLeft);

  const mfdRight = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(0.32, 0.16)), avionicsGreenMat);
  mfdRight.position.set(0.34, 1.40, -3.02);
  mfdRight.rotation.x = -0.26;
  bodyGroup.add(mfdRight);

  // 2 Sculpted Pilot & Copilot Seats + Headrests + Cyclic Sticks + Forward Rudder Pedals (visible through chin windows!)
  const seatCushionGeo = trackGeo(new THREE.BoxGeometry(0.48, 0.14, 0.48));
  const seatBackGeo = trackGeo(new THREE.BoxGeometry(0.46, 0.72, 0.13));
  const headrestGeo = trackGeo(new THREE.BoxGeometry(0.28, 0.22, 0.11));
  const cyclicGeo = trackGeo(new THREE.CylinderGeometry(0.018, 0.022, 0.54, 8));
  const pedalBarGeo = trackGeo(new THREE.BoxGeometry(0.10, 0.16, 0.03));

  for (const sx of [-0.46, 0.46]) {
    const cushion = new THREE.Mesh(seatCushionGeo, seatMat);
    cushion.position.set(sx, 1.00, -2.26);
    bodyGroup.add(cushion);

    const backrest = new THREE.Mesh(seatBackGeo, seatMat);
    backrest.position.set(sx, 1.40, -2.02);
    backrest.rotation.x = -0.15;
    bodyGroup.add(backrest);

    const headrest = new THREE.Mesh(headrestGeo, darkMetalMat);
    headrest.position.set(sx, 1.84, -1.96);
    bodyGroup.add(headrest);

    const cyclic = new THREE.Mesh(cyclicGeo, darkMetalMat);
    cyclic.position.set(sx, 1.20, -2.72);
    cyclic.rotation.x = 0.22;
    bodyGroup.add(cyclic);

    // Twin pilot rudder pedals in forward footwell visible through the angled chin windows
    for (const px of [-0.11, 0.11]) {
      const pedal = new THREE.Mesh(pedalBarGeo, darkMetalMat);
      pedal.position.set(sx + px, 0.94, -3.28);
      pedal.rotation.x = -0.35;
      bodyGroup.add(pedal);
    }
  }

  // Rear rescue cabin passenger bench visible through the big 2nd & 3rd windows
  const rearBenchSeat = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.74, 0.14, 0.46)), seatMat);
  rearBenchSeat.position.set(0, 1.00, 1.18);
  bodyGroup.add(rearBenchSeat);
  const rearBenchBack = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.74, 0.72, 0.12)), seatMat);
  rearBenchBack.position.set(0, 1.40, 1.40);
  bodyGroup.add(rearBenchBack);

  // Cockpit camera eye position inside the spacious cabin behind the wraparound curved windshield
  const cockpitCamLocalPos = new THREE.Vector3(0, 1.84, -2.42);

  // === 3. ORGANIC HYDRODYNAMIC REAR FUSELAGE & ELONGATED TAIL BOOM (+40% LONGER: z = +1.68 .. +8.92) ===
  const tailHullStations: LoftStation[] = [
    { z: 1.68, yCenter: 1.50, halfWidth: 1.12, halfHeightTop: 0.96, halfHeightBot: 0.90, roundness: 2.65, bellyFlat: 0.32 },
    { z: 2.10, yCenter: 1.56, halfWidth: 1.02, halfHeightTop: 0.90, halfHeightBot: 0.80, roundness: 2.45, bellyFlat: 0.24 },
    { z: 2.82, yCenter: 1.70, halfWidth: 0.78, halfHeightTop: 0.74, halfHeightBot: 0.62, roundness: 2.25, bellyFlat: 0.10 },
    { z: 3.80, yCenter: 1.85, halfWidth: 0.54, halfHeightTop: 0.56, halfHeightBot: 0.48, roundness: 2.15, bellyFlat: 0.0 },
    { z: 5.10, yCenter: 1.97, halfWidth: 0.40, halfHeightTop: 0.45, halfHeightBot: 0.40, roundness: 2.1, bellyFlat: 0.0 },
    { z: 6.58, yCenter: 2.05, halfWidth: 0.31, halfHeightTop: 0.38, halfHeightBot: 0.34, roundness: 2.05, bellyFlat: 0.0 },
    { z: 7.90, yCenter: 2.09, halfWidth: 0.26, halfHeightTop: 0.33, halfHeightBot: 0.30, roundness: 2.0, bellyFlat: 0.0 },
    { z: 8.92, yCenter: 2.12, halfWidth: 0.22, halfHeightTop: 0.30, halfHeightBot: 0.28, roundness: 2.0, bellyFlat: 0.0 },
  ];
  const tailHullSampled: LoftStation[] = [];
  for (let i = 0; i <= 36; i++) {
    const z = THREE.MathUtils.lerp(1.68, 8.92, i / 36);
    tailHullSampled.push(sampleStationAtZ(tailHullStations, z));
  }
  const rearTailMesh = new THREE.Mesh(
    trackGeo(buildLoftedHullGeometry(tailHullSampled, 42, true, true)),
    primaryMat
  );
  rearTailMesh.castShadow = true;
  rearTailMesh.receiveShadow = true;
  bodyGroup.add(rearTailMesh);

  // === 4. SMOOTHLY SCULPTED ORGANIC UPPER TURBINE DOGHOUSE & BLENDED LATERAL TURBINE BULGES ===
  // Layer 1: Smoothly rounded volumetric doghouse flowing seamlessly from rounded dome roof into tail boom
  const doghouseStations: LoftStation[] = [
    { z: -2.24, yCenter: 2.48, halfWidth: 0.46, halfHeightTop: 0.14, halfHeightBot: 0.16, roundness: 2.2, bellyFlat: 0 },
    { z: -1.78, yCenter: 2.66, halfWidth: 0.80, halfHeightTop: 0.38, halfHeightBot: 0.30, roundness: 2.5, bellyFlat: 0 },
    { z: -0.92, yCenter: 2.74, halfWidth: 0.90, halfHeightTop: 0.44, halfHeightBot: 0.36, roundness: 2.75, bellyFlat: 0 },
    { z: 0.75, yCenter: 2.74, halfWidth: 0.90, halfHeightTop: 0.44, halfHeightBot: 0.36, roundness: 2.8, bellyFlat: 0 },
    { z: 2.16, yCenter: 2.68, halfWidth: 0.82, halfHeightTop: 0.38, halfHeightBot: 0.34, roundness: 2.6, bellyFlat: 0 },
    { z: 3.02, yCenter: 2.52, halfWidth: 0.60, halfHeightTop: 0.28, halfHeightBot: 0.26, roundness: 2.4, bellyFlat: 0 },
    { z: 3.96, yCenter: 2.30, halfWidth: 0.36, halfHeightTop: 0.18, halfHeightBot: 0.18, roundness: 2.2, bellyFlat: 0 },
    { z: 4.86, yCenter: 2.14, halfWidth: 0.18, halfHeightTop: 0.10, halfHeightBot: 0.10, roundness: 2.1, bellyFlat: 0 },
    { z: 5.44, yCenter: 2.06, halfWidth: 0.05, halfHeightTop: 0.04, halfHeightBot: 0.04, roundness: 2.0, bellyFlat: 0 },
  ];
  const doghouseSampled: LoftStation[] = [];
  for (let i = 0; i <= 34; i++) {
    const z = THREE.MathUtils.lerp(-2.24, 5.44, i / 34);
    doghouseSampled.push(sampleStationAtZ(doghouseStations, z));
  }
  const doghouseMesh = new THREE.Mesh(
    trackGeo(buildLoftedHullGeometry(doghouseSampled, 40, true, true)),
    primaryMat
  );
  doghouseMesh.castShadow = true;
  doghouseMesh.receiveShadow = true;
  bodyGroup.add(doghouseMesh);

  // Layer 2: Smoothly sculpted central rotor gearbox collar wrapping the balanced rotor mast (z = +0.05)
  const rotorCollarStations: LoftStation[] = [
    { z: -0.96, yCenter: 3.04, halfWidth: 0.30, halfHeightTop: 0.10, halfHeightBot: 0.14, roundness: 2.1, bellyFlat: 0 },
    { z: -0.52, yCenter: 3.18, halfWidth: 0.54, halfHeightTop: 0.26, halfHeightBot: 0.22, roundness: 2.3, bellyFlat: 0 },
    { z: 0.05, yCenter: 3.22, halfWidth: 0.60, halfHeightTop: 0.28, halfHeightBot: 0.24, roundness: 2.35, bellyFlat: 0 },
    { z: 0.60, yCenter: 3.14, halfWidth: 0.50, halfHeightTop: 0.22, halfHeightBot: 0.22, roundness: 2.25, bellyFlat: 0 },
    { z: 1.08, yCenter: 2.98, halfWidth: 0.24, halfHeightTop: 0.10, halfHeightBot: 0.14, roundness: 2.1, bellyFlat: 0 },
  ];
  const rotorCollarMesh = new THREE.Mesh(
    trackGeo(buildLoftedHullGeometry(rotorCollarStations, 30, true, true)),
    primaryMat
  );
  rotorCollarMesh.castShadow = true;
  rotorCollarMesh.receiveShadow = true;
  bodyGroup.add(rotorCollarMesh);

  // Layer 3: Two Rounded Frontal Air Intakes + Two Smoothly Blended Teardrop Lateral Turbine Bulges
  const frontScoopStations: LoftStation[] = [
    { z: -2.18, yCenter: 2.80, halfWidth: 0.20, halfHeightTop: 0.16, halfHeightBot: 0.15, roundness: 2.3, bellyFlat: 0 },
    { z: -1.78, yCenter: 2.80, halfWidth: 0.24, halfHeightTop: 0.19, halfHeightBot: 0.18, roundness: 2.45, bellyFlat: 0 },
    { z: -1.04, yCenter: 2.80, halfWidth: 0.25, halfHeightTop: 0.19, halfHeightBot: 0.18, roundness: 2.45, bellyFlat: 0 },
    { z: -0.42, yCenter: 2.78, halfWidth: 0.13, halfHeightTop: 0.12, halfHeightBot: 0.12, roundness: 2.2, bellyFlat: 0 },
  ];
  const frontScoopGeo = trackGeo(buildLoftedHullGeometry(frontScoopStations, 24, true, true));

  // Smoothly blended aerodynamic teardrop lateral turbine bulges (no protruding boxy blocks!)
  const lateralBulgeStations: LoftStation[] = [
    { z: -1.02, yCenter: 2.74, halfWidth: 0.04, halfHeightTop: 0.05, halfHeightBot: 0.05, roundness: 2.0, bellyFlat: 0 },
    { z: -0.74, yCenter: 2.76, halfWidth: 0.22, halfHeightTop: 0.22, halfHeightBot: 0.20, roundness: 2.2, bellyFlat: 0 },
    { z: -0.14, yCenter: 2.76, halfWidth: 0.23, halfHeightTop: 0.22, halfHeightBot: 0.20, roundness: 2.25, bellyFlat: 0 },
    { z: 0.24, yCenter: 2.74, halfWidth: 0.04, halfHeightTop: 0.05, halfHeightBot: 0.05, roundness: 2.0, bellyFlat: 0 },
  ];
  const lateralBulgeSampled: LoftStation[] = [];
  for (let i = 0; i <= 14; i++) {
    lateralBulgeSampled.push(
      sampleStationAtZ(lateralBulgeStations, THREE.MathUtils.lerp(-1.02, 0.24, i / 14))
    );
  }
  const lateralBulgeGeo = trackGeo(buildLoftedHullGeometry(lateralBulgeSampled, 26, true, true));

  const intakeLipGeo = trackGeo(new THREE.TorusGeometry(0.16, 0.022, 10, 22));
  const intakeBoreGeo = trackGeo(new THREE.CircleGeometry(0.155, 20));
  const grilleBarGeo = trackGeo(new THREE.BoxGeometry(0.28, 0.016, 0.016));

  // Short burned-metal twin rear turbine exhaust pipes
  const exhaustPipeGeo = trackGeo(new THREE.CylinderGeometry(0.165, 0.195, 0.56, 20, 1, true));
  exhaustPipeGeo.rotateX(Math.PI / 2);
  const exhaustRimGeo = trackGeo(new THREE.TorusGeometry(0.165, 0.022, 8, 20));
  const exhaustBoreGeo = trackGeo(new THREE.CircleGeometry(0.158, 18));

  for (const side of [-1, 1] as const) {
    // Frontal integrated crimson intake scoop + recessed dark grille with louver bars
    const scoop = new THREE.Mesh(frontScoopGeo, primaryMat);
    scoop.position.x = side * 0.50;
    scoop.castShadow = true;
    bodyGroup.add(scoop);

    const lip = new THREE.Mesh(intakeLipGeo, darkMetalMat);
    lip.position.set(side * 0.50, 2.80, -2.18);
    lip.scale.set(1.12, 0.9, 1.0);
    bodyGroup.add(lip);

    const bore = new THREE.Mesh(intakeBoreGeo, exhaustBoreMat);
    bore.position.set(side * 0.50, 2.80, -2.185);
    bore.rotation.y = Math.PI;
    bore.scale.set(1.1, 0.88, 1.0);
    bodyGroup.add(bore);

    for (const gy of [-0.055, 0.0, 0.055]) {
      const slat = new THREE.Mesh(grilleBarGeo, darkMetalMat);
      slat.position.set(side * 0.50, 2.80 + gy, -2.19);
      bodyGroup.add(slat);
    }

    // Smoothly blended teardrop lateral turbine bulge + flush curved dark intake screen (no rectangular box!)
    const bulgeX = side * 0.80;
    const bulge = new THREE.Mesh(lateralBulgeGeo, primaryMat);
    bulge.position.x = bulgeX;
    bulge.castShadow = true;
    bodyGroup.add(bulge);

    const flushVentGeo = trackGeo(
      buildSideDecalOnHull(lateralBulgeStations, -0.64, -0.14, 2.66, 2.86, side, 0.008, 8, 4)
    );
    flushVentGeo.translate(bulgeX, 0, 0);
    const flushVent = new THREE.Mesh(flushVentGeo, exhaustBoreMat);
    bodyGroup.add(flushVent);

    // Short burned-steel rear exhaust pipe exiting cleanly from sloped rear doghouse
    const exGroup = new THREE.Group();
    exGroup.position.set(side * 0.50, 2.66, 2.68);
    exGroup.rotation.y = side * 0.22;
    exGroup.rotation.x = 0.06;

    const pipe = new THREE.Mesh(exhaustPipeGeo, exhaustMetalMat);
    exGroup.add(pipe);

    const rim = new THREE.Mesh(exhaustRimGeo, exhaustMetalMat);
    rim.position.z = 0.28;
    exGroup.add(rim);

    const exBore = new THREE.Mesh(exhaustBoreGeo, exhaustBoreMat);
    exBore.position.z = 0.25;
    exGroup.add(exBore);

    bodyGroup.add(exGroup);
  }

  // === 5. CRISP HIGH-RES MARKINGS: BRAZIL FLAG + PT-OPS ON DOGHOUSE & COMPACT FDMA ON 2ND CENTRAL DOOR ===
  // 5A. Small Sharp Brazilian Flag + Condensed White "PT-OPS" on BOTH doghouse flanks (behind lateral bulges!)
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

  // Placed strictly behind the blended lateral turbine bulges with unstretched 1:1 aspect ratio
  const rightDoghouseDecal = new THREE.Mesh(
    trackGeo(buildSideDecalOnHull(doghouseStations, 0.38, 2.10, 2.52, 2.98, 1, 0.015, 16, 8)),
    doghouseDecalMatRight
  );
  rightDoghouseDecal.renderOrder = 3;
  bodyGroup.add(rightDoghouseDecal);

  const leftDoghouseDecal = new THREE.Mesh(
    trackGeo(buildSideDecalOnHull(doghouseStations, 0.38, 2.10, 2.52, 2.98, -1, 0.015, 16, 8)),
    doghouseDecalMatLeft
  );
  leftDoghouseDecal.renderOrder = 3;
  bodyGroup.add(leftDoghouseDecal);

  // 5B. Compact "FDMA" Block with Two Short Horizontal White Bars centered cleanly on Lower 2nd Central Door
  const fdmaDoorTex = createCenterDoorFdmaTexture(maxAnisotropy);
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

  const buildCenterDoorFdmaPatch = (side: -1 | 1): THREE.Mesh => {
    const zSegs = 10;
    const ySegs = 8;
    const cols = ySegs + 1;
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    for (let s = 0; s <= zSegs; s++) {
      const uFrac = s / zSegs;
      const z = THREE.MathUtils.lerp(-1.01, 0.11, uFrac);
      for (let i = 0; i <= ySegs; i++) {
        const vFrac = i / ySegs;
        const y = THREE.MathUtils.lerp(0.82, 1.28, vFrac);
        const x = side * (evalCabinHalfWidth(z, y) + 0.012);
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
    const mesh = new THREE.Mesh(trackGeo(geo), fdmaDoorMat);
    mesh.renderOrder = 3;
    return mesh;
  };
  bodyGroup.add(buildCenterDoorFdmaPatch(1));
  bodyGroup.add(buildCenterDoorFdmaPatch(-1));

  // === 6. HIGH-VISIBILITY YELLOW & BLACK DOOR HANDLES & SIDE MICRO-DETAILS ===
  const handlePlateGeo = trackGeo(new THREE.BoxGeometry(0.024, 0.082, 0.155));
  const handleGripGeo = trackGeo(new THREE.BoxGeometry(0.036, 0.04, 0.115));

  for (const side of [-1, 1]) {
    // 1st pilot door handle, 2nd central sliding door handles, and 3rd rear door handle
    for (const hz of [-1.58, -1.16, 0.30, 0.76]) {
      const hy = 1.28;
      const hx = side * (evalCabinHalfWidth(hz, hy) + 0.008);

      const plate = new THREE.Mesh(handlePlateGeo, darkMetalMat);
      plate.position.set(hx, hy, hz);
      bodyGroup.add(plate);

      const grip = new THREE.Mesh(handleGripGeo, accentMat);
      grip.position.set(hx + side * 0.015, hy, hz);
      bodyGroup.add(grip);
    }
  }

  // === 7. EXTERNAL RIGHT-SIDE RESCUE HOIST POD (ABOVE 1ST/2ND DOOR ON SLEEK BLACK TUBULAR STRUTS) ===
  const hoistGroup = new THREE.Group();
  hoistGroup.position.set(0.88, 2.62, -0.88);
  bodyGroup.add(hoistGroup);

  // Sleek thin black metallic tubular struts anchored cleanly into the upper fuselage/doghouse frame
  const hoistArmFrontCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.24, -0.08, -0.24),
    new THREE.Vector3(0.14, 0.08, -0.10),
    new THREE.Vector3(0.46, 0.04, 0.0),
  ]);
  const hoistArmFront = new THREE.Mesh(
    trackGeo(new THREE.TubeGeometry(hoistArmFrontCurve, 12, 0.026, 10, false)),
    darkMetalMat
  );
  hoistGroup.add(hoistArmFront);

  const hoistArmRearCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.22, -0.10, 0.30),
    new THREE.Vector3(0.14, 0.0, 0.18),
    new THREE.Vector3(0.46, 0.02, 0.10),
  ]);
  const hoistArmRear = new THREE.Mesh(
    trackGeo(new THREE.TubeGeometry(hoistArmRearCurve, 12, 0.022, 10, false)),
    darkMetalMat
  );
  hoistGroup.add(hoistArmRear);

  const hoistBraceLower = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.018, 0.018, 0.56, 8)),
    darkMetalMat
  );
  hoistBraceLower.position.set(0.16, -0.10, 0.02);
  hoistBraceLower.rotation.z = 1.15;
  hoistGroup.add(hoistBraceLower);

  // Smooth rounded glossy crimson aerodynamic rescue hoist motor pod
  const hoistPodGeo = trackGeo(new THREE.CapsuleGeometry(0.185, 0.48, 12, 20));
  hoistPodGeo.rotateX(Math.PI / 2);
  const hoistPod = new THREE.Mesh(hoistPodGeo, primaryMat);
  hoistPod.position.set(0.46, 0.04, 0.02);
  hoistPod.castShadow = true;
  hoistGroup.add(hoistPod);

  const hoistBand = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.19, 0.19, 0.095, 20)),
    secondaryMat
  );
  hoistBand.rotation.x = Math.PI / 2;
  hoistBand.position.set(0.46, 0.04, 0.06);
  hoistGroup.add(hoistBand);

  const fairlead = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.068, 0.085, 0.13, 12)),
    chromeMat
  );
  fairlead.position.set(0.49, -0.14, -0.10);
  hoistGroup.add(fairlead);

  const stowedHook = new THREE.Mesh(
    trackGeo(new THREE.TorusGeometry(0.044, 0.014, 8, 14, Math.PI * 1.45)),
    accentMat
  );
  stowedHook.position.set(0.49, -0.24, -0.10);
  hoistGroup.add(stowedHook);

  const winchAnchor = new THREE.Object3D();
  winchAnchor.position.set(0.49, -0.20, -0.10);
  hoistGroup.add(winchAnchor);

  // === 8. HORIZONTAL STABILIZER WITH LARGE BOTTOM-HEAVY ENDPLATES & IMPOSING FENESTRON (+25%) ===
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

  // Large swept vertical endplates — notably deeper/larger on the lower portion and canted aft!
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

  // === IMPOSING 100% CIRCULAR CLOSED FENESTRON SHROUD & SWEPT VERTICAL TAIL FIN AT ELONGATED TAIL TIP ===
  const fenCenterY = 2.24;
  const fenCenterZ = 9.66;
  const fenHoleRadius = 0.70; // 100% circular undistorted Fenestron duct!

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

  // Full-depth inner metallic duct shroud + thick seamless outer crimson circular lips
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

  // Curved ventral tail bumper/skeg protector directly beneath the Fenestron shroud
  const bumperCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, fenCenterY - 0.96, fenCenterZ - 0.52),
    new THREE.Vector3(0, fenCenterY - 1.30, fenCenterZ - 0.14),
    new THREE.Vector3(0, fenCenterY - 1.24, fenCenterZ + 0.36),
    new THREE.Vector3(0, fenCenterY - 0.94, fenCenterZ + 0.52),
  ]);
  const tailBumper = new THREE.Mesh(
    trackGeo(new THREE.TubeGeometry(bumperCurve, 16, 0.036, 10, false)),
    darkMetalMat
  );
  bodyGroup.add(tailBumper);

  // Dark charcoal "AS 365 N3" + stylized emblem on BOTH flanks of the swept upper vertical fin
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
  const tailDecalGeo = trackGeo(new THREE.PlaneGeometry(1.12, 0.56));
  const finOuterX = finDepth * 0.5 + finBevelThick + 0.01;
  for (const side of [-1, 1]) {
    const finDecal = new THREE.Mesh(tailDecalGeo, tailDecalMat);
    finDecal.position.set(side * finOuterX, fenCenterY + 1.42, fenCenterZ + 0.72);
    finDecal.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
    finDecal.renderOrder = 3;
    bodyGroup.add(finDecal);
  }

  // Static Fenestron gearbox stator arms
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

  // Spinning Fenestron 10-Blade Internal Rotor Assembly
  const tailRotorGroup = new THREE.Group();
  tailRotorGroup.position.set(0.03, fenCenterY, fenCenterZ);
  bodyGroup.add(tailRotorGroup);

  const fenHubGeo = trackGeo(new THREE.CylinderGeometry(0.185, 0.185, 0.28, 20));
  fenHubGeo.rotateZ(Math.PI / 2);
  const fenHub = new THREE.Mesh(fenHubGeo, darkMetalMat);
  tailRotorGroup.add(fenHub);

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

  // === 9. DETAILED 4-BLADE MAIN ROTOR (BALANCED OVER CABIN, +14% PROPORTIONAL BLADE SPAN) ===
  const mastX = 0;
  const mastZ = 0.05;
  const mastBaseY = 3.44;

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

  const hubBase = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.45, 0.36, 0.18, 24)),
    darkMetalMat
  );
  mainRotorGroup.add(hubBase);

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

  // === 10. CLEAN RETRACTABLE TRICYCLE LANDING GEAR (DIRECTLY FROM FLAT BELLY — NO SIDE PODS) ===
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

  // Flush dark belly wheel-well recesses (repositioned for longer wheelbase)
  const noseWellPlate = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.22, 0.22, 0.03, 14)),
    exhaustBoreMat
  );
  noseWellPlate.scale.set(1.0, 1.0, 1.5);
  noseWellPlate.position.set(0, 0.59, -3.72);
  bodyGroup.add(noseWellPlate);

  for (const side of [-1, 1]) {
    const mainWellPlate = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.24, 0.24, 0.03, 14)),
      exhaustBoreMat
    );
    mainWellPlate.scale.set(1.0, 1.0, 1.4);
    mainWellPlate.position.set(side * 0.68, 0.59, 1.30);
    bodyGroup.add(mainWellPlate);
  }

  // 10A. Twin Nose Wheel Assembly under advanced nose (100% circular tires touching y = 0.00)
  const noseGearPivot = new THREE.Group();
  noseGearPivot.position.set(0, 0.66, -3.76);
  bodyGroup.add(noseGearPivot);

  const noseUpperLeg = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.052, 0.046, 0.30, 12)),
    darkMetalMat
  );
  noseUpperLeg.position.set(0, -0.15, 0);
  noseGearPivot.add(noseUpperLeg);

  const noseOleo = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.034, 0.034, 0.24, 10)),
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
    new THREE.CylinderGeometry(0.14, 0.14, 0.50, 8, 1, false, 0, Math.PI * 0.45)
  );
  noseDoorGeo.rotateX(Math.PI / 2);
  const noseDoors: THREE.Group[] = [];
  for (const side of [-1, 1]) {
    const doorPivot = new THREE.Group();
    doorPivot.position.set(side * 0.21, 0.62, -3.60);
    const doorMesh = new THREE.Mesh(noseDoorGeo, primaryMat);
    doorMesh.position.set(side * -0.06, -0.02, 0);
    doorMesh.rotation.z = side > 0 ? 0.5 : -0.5;
    doorPivot.add(doorMesh);
    bodyGroup.add(doorPivot);
    noseDoors.push(doorPivot);
  }

  // 10B. Two Main Rear Wheels cleanly shifted aft with elongated cabin wheelbase (100% circular, touch y = 0.00)
  const mainGearPivots: Array<{ side: number; pivot: THREE.Group; door: THREE.Group }> = [];
  const mainDoorGeo = trackGeo(new THREE.CapsuleGeometry(0.10, 0.34, 4, 10));
  mainDoorGeo.scale(0.22, 1.0, 1.0);

  for (const side of [-1, 1]) {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.68, 0.64, 1.30);
    bodyGroup.add(pivot);

    const upperStrut = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.058, 0.05, 0.34, 12)),
      darkMetalMat
    );
    upperStrut.position.set(side * 0.11, -0.15, 0);
    upperStrut.rotation.z = side * 0.46;
    pivot.add(upperStrut);

    const lowerOleo = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.038, 0.038, 0.22, 10)),
      chromeMat
    );
    lowerOleo.position.set(side * 0.24, -0.32, 0);
    lowerOleo.rotation.z = side * 0.12;
    pivot.add(lowerOleo);

    const mainWheel = buildAircraftWheel(0.25, 0.09);
    mainWheel.position.set(side * 0.29, -0.39, 0);
    pivot.add(mainWheel);

    const doorPivot = new THREE.Group();
    doorPivot.position.set(side * 0.84, 0.60, 1.30);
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
    noseGearPivot.position.y = 0.66 + retracted * 0.16;
    noseGearPivot.scale.setScalar(THREE.MathUtils.lerp(0.56, 1.0, deploy));
    noseGearPivot.visible = deploy > 0.05;

    for (let i = 0; i < noseDoors.length; i++) {
      const side = i === 0 ? -1 : 1;
      noseDoors[i].rotation.z = side * deploy * 0.92;
    }

    for (let i = 0; i < mainGearPivots.length; i++) {
      const { side, pivot, door } = mainGearPivots[i];
      pivot.rotation.z = side * -retracted * 1.42;
      pivot.position.y = 0.64 + retracted * 0.16;
      pivot.scale.setScalar(THREE.MathUtils.lerp(0.54, 1.0, deploy));
      pivot.visible = deploy > 0.05;
      door.rotation.z = side * deploy * 0.76;
    }
  };
  applyGearPose(1.0);

  // === 11. ANTENNAS, CHIN LANDING LAMP (EMISSIVE ONLY) & AVIATION NAV / STROBE LIGHTS ===
  // Bright circular landing/taxi light recessed under the white dolphin chin
  const landingLampHousing = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.10, 0.125, 0.16, 14)),
    darkMetalMat
  );
  landingLampHousing.rotation.x = Math.PI / 2 + 0.14;
  landingLampHousing.position.set(0, 0.66, -4.46);
  bodyGroup.add(landingLampHousing);

  const landingLampLens = new THREE.Mesh(
    trackGeo(new THREE.SphereGeometry(0.088, 12, 10)),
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

  // 1. Angled front dorsal whip antenna on upper forward roof
  const frontWhipAntenna = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.011, 0.02, 0.64, 6)),
    darkMetalMat
  );
  frontWhipAntenna.position.set(0, 2.78, -2.16);
  frontWhipAntenna.rotation.x = -0.44;
  bodyGroup.add(frontWhipAntenna);

  // 2. Black towel-bar (barra/toalheiro) antenna under the elongated tail boom
  const towelBarCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 1.54, 4.10),
    new THREE.Vector3(0, 1.34, 4.35),
    new THREE.Vector3(0, 1.44, 5.95),
    new THREE.Vector3(0, 1.72, 6.20),
  ]);
  const towelBar = new THREE.Mesh(
    trackGeo(new THREE.TubeGeometry(towelBarCurve, 16, 0.016, 6, false)),
    darkMetalMat
  );
  bodyGroup.add(towelBar);

  // 3. Two small ventral blade/sensor antennas under the flat belly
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

  // Port Red (-X) & Starboard Green (+X) Navigation Lights on fuselage sides
  let navRedGlow!: THREE.Sprite;
  let navGreenGlow!: THREE.Sprite;

  for (const side of [-1, 1]) {
    const navFairing = new THREE.Mesh(
      trackGeo(new THREE.CapsuleGeometry(0.055, 0.2, 6, 10)),
      darkMetalMat
    );
    navFairing.rotation.x = Math.PI / 2;
    navFairing.position.set(side * 1.18, 1.06, 1.36);
    bodyGroup.add(navFairing);

    const navBulb = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.072, 10, 8)),
      side < 0 ? navRedMat : navGreenMat
    );
    navBulb.position.set(side * 1.22, 1.06, 1.26);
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
  redBeaconBase.position.set(0, 3.05, 2.04);
  bodyGroup.add(redBeaconBase);

  const redBeaconDomeGeo = trackGeo(new THREE.SphereGeometry(0.095, 12, 10));
  const redBeaconTopMesh = new THREE.Mesh(redBeaconDomeGeo, redBeaconMat);
  redBeaconTopMesh.position.set(0, 3.10, 2.04);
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

  // White Double-Flash Strobes: Top of tall swept Fenestron vertical tail fin + horizontal stabilizer endplate tips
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

  // === 12. 360° ARTICULATED NOSE SEARCHLIGHT GIMBAL (SINGLE REAL SPOTLIGHT IN SCENE SPACE) ===
  const gimbalMountPos = new THREE.Vector3(0.36, 0.56, -4.02);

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

  // Single real SpotLight — added directly to scene (and NOT bodyGroup) by HelicopterEngine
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

  // === 15. STATIC PBR MATERIAL BATCHING (MINIMAL DRAW CALLS + 2 SHADOW CASTERS) ===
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
    helicopterId: 'wren',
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
      // Real interior glareshield/MFDs stay visible; hide front windshield glass in 1st-person for crisp view
      cockpitExternalGroup.visible = !active;
    },
    dispose: () => {
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      textures.forEach((t) => t.dispose());
    },
  };
}
