import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  BEACH_PAD_POS,
  getIslandCoastRadius,
  getSafeFallbackAvenuePose,
  getUrbanAxisHalfWidth,
  isMainAvenueAxis,
  isPointOnValidPavedRoad,
  OCEAN_LEVEL,
  OIL_RIGS,
  PAVED_HIGHWAYS,
  PAVED_URBAN_GRAPH,
  PORT_QUAY_POS,
  URBAN_INTERSECTION_SURFACE_Y,
  URBAN_ROAD_SURFACE_Y,
  URBAN_ROUNDABOUT_SURFACE_Y,
  URBAN_ROUNDABOUTS,
  type PavedUrbanNode,
} from './WorldData';
import type { WeatherMode } from './types';

const AMBIENT_ROAD_NODES: PavedUrbanNode[] = PAVED_URBAN_GRAPH.nodes;

const VALID_CITY_NODE_IDS: number[] = AMBIENT_ROAD_NODES.filter((n) => n.neighbors.length > 0).map(
  (n) => n.id
);

function findRoundaboutAt(x: number, z: number) {
  for (let i = 0; i < URBAN_ROUNDABOUTS.length; i++) {
    const rb = URBAN_ROUNDABOUTS[i];
    if (Math.abs(rb.x - x) < 1 && Math.abs(rb.z - z) < 1) return rb;
  }
  return null;
}

const PRECOMPUTED_HIGHWAYS = PAVED_HIGHWAYS;

const CAR_PALETTE = [
  0xeab308, // City Taxi Yellow
  0xef4444, // Coral Red
  0x3b82f6, // Cobalt Blue
  0xf8fafc, // Pearl White
  0x10b981, // Emerald Green
  0xf97316, // Tangerine
  0x94a3b8, // Metallic Silver
  0x06b6d4, // Cyan
  0x6366f1, // Indigo
  0xd97706, // Amber
  0xe2e8f0, // Ice Gray
  0x14b8a6, // Teal
];

const TRUCK_CAB_PALETTE = [0xf8fafc, 0x2563eb, 0xdc2626, 0xeab308, 0x475569, 0x0f766e];
const TRUCK_CARGO_PALETTE = [0xf1f5f9, 0xe2e8f0, 0xfef3c7, 0xdbeafe, 0xfed7aa];

interface AmbientCar {
  kind: 'city' | 'highway';
  isTruck: boolean;
  // City graph state machine
  cityPhase: 'straight' | 'turn';
  fromNode: number;
  toNode: number;
  nextNode: number;
  laneSlot: 0 | 1;
  nextLaneSlot: 0 | 1;
  distAlong: number;
  segStartS: number;
  segEndS: number;
  segTotalLen: number;
  turnU: number;
  turnLen: number;
  turnIsRoundabout: boolean;
  turnIsStraight: boolean;
  p0x: number;
  p0z: number;
  p1x: number;
  p1z: number;
  p2x: number;
  p2z: number;
  rbX: number;
  rbZ: number;
  rbR0: number;
  rbR2: number;
  rbRMid: number;
  rbTheta0: number;
  rbDTheta: number;
  // Highway state machine
  hwPhase: 'drive' | 'end_uturn' | 'rb_loop';
  hwIdx: number;
  segIdx: number;
  dir: 1 | -1;
  progress: number;
  turnAngleStart: number;
  uturnCx: number;
  uturnCz: number;
  uturnY: number;
  uturnR: number;
  // Shared kinematics & appearance
  speed: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  laneOffset: number;
  lengthScale: number;
  colorHex: number;
  cargoColorHex: number;
}

interface AmbientShip {
  x: number;
  y: number;
  z: number;
  heading: number;
  scale: number;
  hullColor: number;
  deckColor: number;
  accentColor: number;
  hullLen: number;
  hullW: number;
  hullH: number;
  bridgeZ: number;
  bridgeH: number;
  centerX: number;
  centerZ: number;
  radiusX: number;
  radiusZ: number;
  angle: number;
  angularSpeed: number;
  bobPhase: number;
  isCargo: boolean;
}

interface AmbientGull {
  centerX: number;
  centerZ: number;
  radius: number;
  altitude: number;
  angle: number;
  angularSpeed: number;
  flapSpeed: number;
  flapPhase: number;
}

// Pre-allocated math helpers (zero GC in render loop)
const _dummy = new THREE.Object3D();
const _childDummy = new THREE.Object3D();
const _shipMat = new THREE.Matrix4();
const _wingMat = new THREE.Matrix4();
const _gullMat = new THREE.Matrix4();
const _zeroScaleMat = new THREE.Matrix4().makeScale(0, 0, 0);
const _tmpColor = new THREE.Color();
const _tmpVantage = new THREE.Vector3();
const _cullSphere = new THREE.Sphere();
const _rbPt = { x: 0, z: 0 };
const _rbPtNext = { x: 0, z: 0 };
const _rbPtPrev = { x: 0, z: 0 };
const _hwSample = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 };
const _shipVantageCache: Array<{ index: number; x: number; y: number; z: number }> = [];

function prepColoredPart(
  raw: THREE.BufferGeometry,
  colorHex: number,
  tx = 0,
  ty = 0,
  tz = 0,
  rx = 0,
  ry = 0,
  rz = 0,
  sx = 1,
  sy = 1,
  sz = 1
): THREE.BufferGeometry {
  const g = raw.index ? raw.toNonIndexed() : raw.clone();
  if (g.getAttribute('uv')) g.deleteAttribute('uv');
  if (sx !== 1 || sy !== 1 || sz !== 1) g.scale(sx, sy, sz);
  if (rx !== 0) g.rotateX(rx);
  if (ry !== 0) g.rotateY(ry);
  if (rz !== 0) g.rotateZ(rz);
  if (tx !== 0 || ty !== 0 || tz !== 0) g.translate(tx, ty, tz);
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  const count = g.getAttribute('position').count;
  const col = new THREE.Color(colorHex);
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    colors[i * 3] = col.r;
    colors[i * 3 + 1] = col.g;
    colors[i * 3 + 2] = col.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  raw.dispose();
  return g;
}

function shortestAngleDiff(from: number, to: number): number {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/**
 * Living World System (60 FPS):
 * - Simulated urban + highway vehicles (cars & light box trucks) strictly locked to PAVED_URBAN_GRAPH
 *   & PAVED_HIGHWAYS, rendering up to the 48 closest frustum-visible vehicles within 250m with unified
 *   chassis, headlights, taillights, and asphalt glow pools (zero ghost headlights, zero shadows).
 * - 7 offshore ships/boats cruising shipping routes with animated foam wakes & night nav lights.
 * - Daytime coastal seagulls soaring in graceful circles near the shores.
 */
export class LivingWorldSystem {
  public readonly root = new THREE.Group();

  private geometries: THREE.BufferGeometry[] = [];
  private materials: THREE.Material[] = [];
  private textures: THREE.Texture[] = [];

  // Instanced city + highway traffic (cars + light box trucks)
  private readonly cityCarCount = 24;
  private readonly highwayCarCount = 12;
  private readonly maxRenderedCars = 20;
  private readonly maxCarCullDist = 175;
  private readonly nearIndices = new Int32Array(20);
  private readonly nearDistSqs = new Float32Array(20);
  private prevNearCount = 0;
  private roadCheckTick = 0;
  private cars: AmbientCar[] = [];
  private carBodyInst: THREE.InstancedMesh;
  private carCabinInst: THREE.InstancedMesh;
  private truckCargoInst: THREE.InstancedMesh;
  private carHeadlightInst: THREE.InstancedMesh;
  private carTaillightInst: THREE.InstancedMesh;
  private carBeamInst: THREE.InstancedMesh;

  private carHeadlightMat: THREE.MeshLambertMaterial;
  private carTaillightMat: THREE.MeshLambertMaterial;
  private carBeamMat: THREE.MeshBasicMaterial;

  // Maritime traffic vessels (1 merged cargo mesh + 3 InstancedMeshes for boats + 1 wake + 3 night nav InstancedMeshes)
  private ships: AmbientShip[] = [];
  private cargoShipMesh!: THREE.Mesh;
  private boatHullInst!: THREE.InstancedMesh;
  private boatDeckInst!: THREE.InstancedMesh;
  private boatBridgeInst!: THREE.InstancedMesh;
  private shipWakeInst!: THREE.InstancedMesh;
  private shipWakeMat!: THREE.MeshBasicMaterial;
  private shipNavRedInst!: THREE.InstancedMesh;
  private shipNavGreenInst!: THREE.InstancedMesh;
  private shipNavWhiteInst!: THREE.InstancedMesh;

  // Daytime coastal seagulls (2 InstancedMeshes total: body+beak & flapping wings)
  private gulls: AmbientGull[] = [];
  private gullBodyInst!: THREE.InstancedMesh;
  private gullWingInst!: THREE.InstancedMesh;
  private shipsKinematicsSteppedThisFrame = false;

  constructor() {
    this.root.name = 'LivingWorldSystem';

    // === 1. INSTANCED URBAN & HIGHWAY TRAFFIC (CARS + LIGHT TRUCKS WITH GROUNDED WHEELS) ===
    const bodyParts: THREE.BufferGeometry[] = [
      prepColoredPart(new THREE.BoxGeometry(1.72, 0.5, 3.58), 0xffffff, 0, 0.48, 0),
    ];
    for (const wx of [-0.74, 0.74]) {
      for (const wz of [-1.1, 1.1]) {
        const wheelRaw = new THREE.CylinderGeometry(0.25, 0.25, 0.22, 8);
        wheelRaw.rotateZ(Math.PI / 2);
        bodyParts.push(prepColoredPart(wheelRaw, 0x111827, wx, 0.25, wz));
      }
    }
    const bodyGeo = this.trackGeo(mergeGeometries(bodyParts, false)!);
    for (const p of bodyParts) p.dispose();
    const bodyMat = this.trackMat(
      new THREE.MeshLambertMaterial({
        color: 0xffffff,
        vertexColors: true,
      })
    );
    this.carBodyInst = new THREE.InstancedMesh(bodyGeo, bodyMat, this.maxRenderedCars);

    const cabinGeo = this.trackGeo(new THREE.BoxGeometry(1.44, 0.48, 1.82));
    const cabinMat = this.trackMat(
      new THREE.MeshLambertMaterial({
        color: 0x1e293b,
      })
    );
    this.carCabinInst = new THREE.InstancedMesh(cabinGeo, cabinMat, this.maxRenderedCars);

    const truckCargoGeo = this.trackGeo(new THREE.BoxGeometry(1.88, 1.38, 2.75));
    const truckCargoMat = this.trackMat(
      new THREE.MeshLambertMaterial({
        color: 0xffffff,
      })
    );
    this.truckCargoInst = new THREE.InstancedMesh(
      truckCargoGeo,
      truckCargoMat,
      this.maxRenderedCars
    );

    const headlightGeo = this.trackGeo(new THREE.BoxGeometry(1.38, 0.15, 0.12));
    this.carHeadlightMat = this.trackMat(
      new THREE.MeshLambertMaterial({
        color: 0xfef9c3,
        emissive: 0xfff3b0,
        emissiveIntensity: 0.15,
      })
    );
    this.carHeadlightInst = new THREE.InstancedMesh(
      headlightGeo,
      this.carHeadlightMat,
      this.maxRenderedCars
    );

    const taillightGeo = this.trackGeo(new THREE.BoxGeometry(1.38, 0.14, 0.12));
    this.carTaillightMat = this.trackMat(
      new THREE.MeshLambertMaterial({
        color: 0x991b1b,
        emissive: 0xff1f1f,
        emissiveIntensity: 0.12,
      })
    );
    this.carTaillightInst = new THREE.InstancedMesh(
      taillightGeo,
      this.carTaillightMat,
      this.maxRenderedCars
    );

    const beamGeo = this.trackGeo(new THREE.PlaneGeometry(2.3, 6.8));
    beamGeo.rotateX(-Math.PI / 2);
    this.carBeamMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xfff5c2,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
      })
    );
    this.carBeamInst = new THREE.InstancedMesh(beamGeo, this.carBeamMat, this.maxRenderedCars);

    // Zero shadow casting/receiving and zero orphaned slots across all traffic meshes
    for (const inst of [
      this.carBodyInst,
      this.carCabinInst,
      this.truckCargoInst,
      this.carHeadlightInst,
      this.carTaillightInst,
      this.carBeamInst,
    ]) {
      inst.castShadow = false;
      inst.receiveShadow = false;
      inst.frustumCulled = false;
      inst.count = 0;
      inst.visible = false;
      for (let s = 0; s < this.maxRenderedCars; s++) {
        inst.setMatrixAt(s, _zeroScaleMat);
      }
      inst.instanceMatrix.needsUpdate = true;
    }

    this.root.add(
      this.carBodyInst,
      this.carCabinInst,
      this.truckCargoInst,
      this.carHeadlightInst,
      this.carTaillightInst,
      this.carBeamInst
    );

    this.initAmbientCars();

    // === 2. MARITIME TRAFFIC (INSTANCED / MERGED SHIPS & BOATS) ===
    this.initAmbientShips();

    // === 3. DAYTIME COASTAL SEAGULLS (2 INSTANCED MESHES) ===
    this.initCoastalGulls();
  }

  private trackGeo<T extends THREE.BufferGeometry>(g: T): T {
    this.geometries.push(g);
    return g;
  }

  private trackMat<T extends THREE.Material>(m: T): T {
    this.materials.push(m);
    return m;
  }

  private isSegmentMainAvenue(fromNode: PavedUrbanNode, toNode: PavedUrbanNode): boolean {
    if (Math.abs(fromNode.x - toNode.x) < 1) {
      return isMainAvenueAxis('ns', fromNode.x);
    }
    return isMainAvenueAxis('ew', fromNode.z);
  }

  private getCityLaneOffset(
    fromNode: PavedUrbanNode,
    toNode: PavedUrbanNode,
    laneSlot: 0 | 1
  ): number {
    if (this.isSegmentMainAvenue(fromNode, toNode)) {
      // Exact centers of inner & middle painted lanes on 22m Main Avenues
      return laneSlot === 0 ? 2.25 : 5.05;
    }
    // Exact center of right-hand lane on 13m Secondary Streets
    return 2.6;
  }

  private getNodeExitTrim(node: PavedUrbanNode, dirX: number, dirZ: number): number {
    const rb = findRoundaboutAt(node.x, node.z);
    if (rb) return rb.outerRadius - 2.0; // 32.0m seamless asphalt join with 34m roundabout ring
    if (Math.abs(dirX) > Math.abs(dirZ)) {
      // Travelling E-W across a N-S street
      return getUrbanAxisHalfWidth('ns', node.x) + 1.0;
    }
    // Travelling N-S across an E-W street
    return getUrbanAxisHalfWidth('ew', node.z) + 1.0;
  }

  private pickNextCityNeighbor(arrivedId: number, prevId: number, rng: () => number): number {
    const arrivedNode = AMBIENT_ROAD_NODES[arrivedId];
    const neighbors = arrivedNode.neighbors;
    let validMainCount = 0;
    let validOtherCount = 0;
    for (let n = 0; n < neighbors.length; n++) {
      const nbId = neighbors[n];
      if (nbId === prevId) continue;
      if (this.isSegmentMainAvenue(arrivedNode, AMBIENT_ROAD_NODES[nbId])) {
        validMainCount++;
      } else {
        validOtherCount++;
      }
    }
    const useMain = validMainCount > 0 && (validOtherCount === 0 || rng() < 0.74);
    const countPool = useMain ? validMainCount : validOtherCount;
    if (countPool > 0) {
      let pick = Math.floor(rng() * countPool);
      for (let n = 0; n < neighbors.length; n++) {
        const nbId = neighbors[n];
        if (nbId === prevId) continue;
        const isMain = this.isSegmentMainAvenue(arrivedNode, AMBIENT_ROAD_NODES[nbId]);
        if (isMain === useMain) {
          if (pick === 0) return nbId;
          pick--;
        }
      }
    }
    return neighbors[0];
  }

  private evalCityRoundaboutPoint(
    c: AmbientCar,
    u: number,
    out: { x: number; z: number } = _rbPt
  ): { x: number; z: number } {
    const theta = c.rbTheta0 + c.rbDTheta * u;
    const baseR = THREE.MathUtils.lerp(c.rbR0, c.rbR2, u);
    const blend = Math.pow(Math.sin(Math.PI * u), 0.72);
    // Stay strictly inside paved roundabout lanes [15.5m..31.0m], never crossing the 12.5m green center island
    const r = Math.max(15.5, Math.min(32.5, THREE.MathUtils.lerp(baseR, c.rbRMid, blend)));
    out.x = c.rbX + Math.cos(theta) * r;
    out.z = c.rbZ + Math.sin(theta) * r;
    return out;
  }

  private beginCityTurn(c: AmbientCar, rng: () => number): void {
    const nodeA = AMBIENT_ROAD_NODES[c.fromNode];
    const nodeB = AMBIENT_ROAD_NODES[c.toNode];
    const nextId = this.pickNextCityNeighbor(c.toNode, c.fromNode, rng);
    const nodeC = AMBIENT_ROAD_NODES[nextId];

    const dxIn = nodeB.x - nodeA.x;
    const dzIn = nodeB.z - nodeA.z;
    const lenIn = Math.max(1, Math.hypot(dxIn, dzIn));
    const dirInX = dxIn / lenIn;
    const dirInZ = dzIn / lenIn;
    const rightInX = -dirInZ;
    const rightInZ = dirInX;

    const dxOut = nodeC.x - nodeB.x;
    const dzOut = nodeC.z - nodeB.z;
    const lenOut = Math.max(1, Math.hypot(dxOut, dzOut));
    const dirOutX = dxOut / lenOut;
    const dirOutZ = dzOut / lenOut;
    const rightOutX = -dirOutZ;
    const rightOutZ = dirOutX;

    const trimIn = this.getNodeExitTrim(nodeB, dirInX, dirInZ);
    const trimOut = this.getNodeExitTrim(nodeB, dirOutX, dirOutZ);

    const nextSlot: 0 | 1 = rng() < 0.55 ? 0 : 1;
    const laneIn = c.laneOffset;
    const laneOut = this.getCityLaneOffset(nodeB, nodeC, nextSlot);

    const p0x = nodeB.x - dirInX * trimIn + rightInX * laneIn;
    const p0z = nodeB.z - dirInZ * trimIn + rightInZ * laneIn;
    const p2x = nodeB.x + dirOutX * trimOut + rightOutX * laneOut;
    const p2z = nodeB.z + dirOutZ * trimOut + rightOutZ * laneOut;

    c.nextNode = nextId;
    c.nextLaneSlot = nextSlot;
    c.p0x = p0x;
    c.p0z = p0z;
    c.p2x = p2x;
    c.p2z = p2z;
    c.turnU = 0;

    const rb = findRoundaboutAt(nodeB.x, nodeB.z);
    if (rb) {
      c.turnIsRoundabout = true;
      c.turnIsStraight = false;
      c.rbX = rb.x;
      c.rbZ = rb.z;
      c.rbR0 = Math.hypot(p0x - rb.x, p0z - rb.z);
      c.rbR2 = Math.hypot(p2x - rb.x, p2z - rb.z);
      // Inner lane (19.0m) or outer lane (27.2m) strictly inside paved roundabout ring (12.5m..34.0m)
      c.rbRMid = c.laneSlot === 0 ? 19.2 : 27.0;
      const theta0 = Math.atan2(p0z - rb.z, p0x - rb.x);
      const theta2 = Math.atan2(p2z - rb.z, p2x - rb.x);
      let dTheta = theta2 - theta0;
      while (dTheta >= 0) dTheta -= Math.PI * 2;
      if (dTheta > -0.25) dTheta -= Math.PI * 2;
      c.rbTheta0 = theta0;
      c.rbDTheta = dTheta;

      // Exact chord-summed arc length across 10 steps for smooth constant-speed circulation
      let arcLen = 0;
      let prevX = p0x;
      let prevZ = p0z;
      for (let s = 1; s <= 10; s++) {
        const pt = this.evalCityRoundaboutPoint(c, s / 10);
        arcLen += Math.hypot(pt.x - prevX, pt.z - prevZ);
        prevX = pt.x;
        prevZ = pt.z;
      }
      c.turnLen = Math.max(8, arcLen);
    } else {
      c.turnIsRoundabout = false;
      const dot = dirInX * dirOutX + dirInZ * dirOutZ;
      if (dot > 0.9) {
        c.turnIsStraight = true;
        c.p1x = (p0x + p2x) * 0.5;
        c.p1z = (p0z + p2z) * 0.5;
        c.turnLen = Math.max(4, Math.hypot(p2x - p0x, p2z - p0z));
      } else {
        c.turnIsStraight = false;
        // Exact intersection of incoming & outgoing lane lines (guaranteed strictly inside intersection pad!)
        const alongIn = dirInX * (p2x - nodeB.x) + dirInZ * (p2z - nodeB.z);
        const alongOut = dirOutX * (p0x - nodeB.x) + dirOutZ * (p0z - nodeB.z);
        c.p1x = nodeB.x + dirInX * alongIn + dirOutX * alongOut;
        c.p1z = nodeB.z + dirInZ * alongIn + dirOutZ * alongOut;
        const d01 = Math.hypot(c.p1x - p0x, c.p1z - p0z);
        const d12 = Math.hypot(p2x - c.p1x, p2z - c.p1z);
        const d02 = Math.hypot(p2x - p0x, p2z - p0z);
        c.turnLen = Math.max(4, 0.5 * (d01 + d12 + d02));
      }
    }
    c.cityPhase = 'turn';
  }

  private evalHighwaySample(
    hwIdx: number,
    segIdx: number,
    dir: 1 | -1,
    progress: number,
    laneOffset: number
  ): { x: number; y: number; z: number; yaw: number; pitch: number } {
    const pts = PRECOMPUTED_HIGHWAYS[hwIdx].pts;
    const pA = pts[segIdx];
    const pB = pts[Math.min(pts.length - 1, segIdx + 1)];
    const t = dir === 1 ? progress : 1 - progress;

    // Interpolate smooth mitered right-hand normal from segment endpoints so curve transitions have zero jump
    const nx = THREE.MathUtils.lerp(pA.nx, pB.nx, t) * dir;
    const nz = THREE.MathUtils.lerp(pA.nz, pB.nz, t) * dir;
    const nLen = Math.hypot(nx, nz) || 1;
    const rx = nx / nLen;
    const rz = nz / nLen;

    _hwSample.x = THREE.MathUtils.lerp(pA.x, pB.x, t) + rx * laneOffset;
    _hwSample.y = THREE.MathUtils.lerp(pA.y, pB.y, t);
    _hwSample.z = THREE.MathUtils.lerp(pA.z, pB.z, t) + rz * laneOffset;

    const dx = (pB.x - pA.x) * dir;
    const dz = (pB.z - pA.z) * dir;
    const segLen = Math.max(1, Math.hypot(dx, dz));
    _hwSample.yaw = Math.atan2(dx, dz);
    _hwSample.pitch = -Math.atan2((pB.y - pA.y) * dir, segLen);
    return _hwSample;
  }

  private initAmbientCars(): void {
    let seed = 4219;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    // 1. City Traffic (82 vehicles strictly inside paved right-hand lanes)
    for (let i = 0; i < this.cityCarCount; i++) {
      const fromIdx = VALID_CITY_NODE_IDS[i % VALID_CITY_NODE_IDS.length];
      const fromNode = AMBIENT_ROAD_NODES[fromIdx];
      const mainNbs = fromNode.neighbors.filter((nbId) =>
        this.isSegmentMainAvenue(fromNode, AMBIENT_ROAD_NODES[nbId])
      );
      const pool = mainNbs.length > 0 && rand() < 0.72 ? mainNbs : fromNode.neighbors;
      const toIdx = pool[Math.floor(rand() * pool.length)];
      const toNode = AMBIENT_ROAD_NODES[toIdx];
      const laneSlot: 0 | 1 = rand() < 0.55 ? 0 : 1;
      const laneOffset = this.getCityLaneOffset(fromNode, toNode, laneSlot);

      const dx = toNode.x - fromNode.x;
      const dz = toNode.z - fromNode.z;
      const segTotalLen = Math.max(1, Math.hypot(dx, dz));
      const dirX = dx / segTotalLen;
      const dirZ = dz / segTotalLen;
      const rightX = -dirZ;
      const rightZ = dirX;

      const segStartS = this.getNodeExitTrim(fromNode, dirX, dirZ);
      const segEndS = Math.max(segStartS + 10, segTotalLen - this.getNodeExitTrim(toNode, dirX, dirZ));
      const distAlong = segStartS + rand() * (segEndS - segStartS);

      const x = fromNode.x + dirX * distAlong + rightX * laneOffset;
      const z = fromNode.z + dirZ * distAlong + rightZ * laneOffset;
      const yaw = Math.atan2(dirX, dirZ);

      const isTruck = i % 4 === 3;
      const colorHex = isTruck
        ? TRUCK_CAB_PALETTE[i % TRUCK_CAB_PALETTE.length]
        : CAR_PALETTE[i % CAR_PALETTE.length];
      const cargoColorHex = TRUCK_CARGO_PALETTE[i % TRUCK_CARGO_PALETTE.length];

      this.cars.push({
        kind: 'city',
        isTruck,
        cityPhase: 'straight',
        fromNode: fromIdx,
        toNode: toIdx,
        nextNode: toIdx,
        laneSlot,
        nextLaneSlot: laneSlot,
        distAlong,
        segStartS,
        segEndS,
        segTotalLen,
        turnU: 0,
        turnLen: 16,
        turnIsRoundabout: false,
        turnIsStraight: true,
        p0x: x,
        p0z: z,
        p1x: x,
        p1z: z,
        p2x: x,
        p2z: z,
        rbX: 0,
        rbZ: 0,
        rbR0: 33,
        rbR2: 33,
        rbRMid: 23,
        rbTheta0: 0,
        rbDTheta: 0,
        hwPhase: 'drive',
        hwIdx: 0,
        segIdx: 0,
        dir: 1,
        progress: 0,
        turnAngleStart: 0,
        uturnCx: 0,
        uturnCz: 0,
        uturnY: 0,
        uturnR: 3.6,
        speed: isTruck ? 7.4 + rand() * 2.2 : 8.5 + rand() * 3.4,
        x,
        y: URBAN_ROAD_SURFACE_Y,
        z,
        yaw,
        pitch: 0,
        laneOffset,
        lengthScale: isTruck ? 1.26 + rand() * 0.12 : 0.92 + rand() * 0.18,
        colorHex,
        cargoColorHex,
      });
    }

    // 2. Highway Traffic (46 vehicles strictly inside right-hand lanes of all 5 paved highways)
    for (let j = 0; j < this.highwayCarCount; j++) {
      const hwIdx = j % PRECOMPUTED_HIGHWAYS.length;
      const pts = PRECOMPUTED_HIGHWAYS[hwIdx].pts;
      const maxSeg = Math.max(0, pts.length - 2);
      const segIdx = maxSeg > 0 ? Math.floor(rand() * (maxSeg + 1)) : 0;
      const dir: 1 | -1 = j % 2 === 0 ? 1 : -1;
      const progress = 0.1 + rand() * 0.8;
      const laneOffset = 3.6; // Exact tire-track center inside highway half-width (8..9m)

      const sample = this.evalHighwaySample(hwIdx, segIdx, dir, progress, laneOffset);

      const isTruck = j % 3 === 2;
      const colorHex = isTruck
        ? TRUCK_CAB_PALETTE[j % TRUCK_CAB_PALETTE.length]
        : CAR_PALETTE[(j + 3) % CAR_PALETTE.length];
      const cargoColorHex = TRUCK_CARGO_PALETTE[j % TRUCK_CARGO_PALETTE.length];

      this.cars.push({
        kind: 'highway',
        isTruck,
        cityPhase: 'straight',
        fromNode: 0,
        toNode: 0,
        nextNode: 0,
        laneSlot: 0,
        nextLaneSlot: 0,
        distAlong: 0,
        segStartS: 0,
        segEndS: 1,
        segTotalLen: 1,
        turnU: 0,
        turnLen: 10,
        turnIsRoundabout: false,
        turnIsStraight: true,
        p0x: 0,
        p0z: 0,
        p1x: 0,
        p1z: 0,
        p2x: 0,
        p2z: 0,
        rbX: 0,
        rbZ: 0,
        rbR0: 33,
        rbR2: 33,
        rbRMid: 23,
        rbTheta0: 0,
        rbDTheta: 0,
        hwPhase: 'drive',
        hwIdx,
        segIdx,
        dir,
        progress,
        turnAngleStart: 0,
        uturnCx: 0,
        uturnCz: 0,
        uturnY: sample.y,
        uturnR: laneOffset,
        speed: isTruck ? 16.5 + rand() * 3.8 : 20.5 + rand() * 5.2,
        x: sample.x,
        y: sample.y,
        z: sample.z,
        yaw: sample.yaw,
        pitch: sample.pitch,
        laneOffset,
        lengthScale: isTruck ? 1.3 + rand() * 0.12 : 0.96 + rand() * 0.16,
        colorHex,
        cargoColorHex,
      });
    }

    this.syncCarInstances(0, undefined, undefined);
  }

  private initAmbientShips(): void {
    const shipConfigs: Array<{
      kind: 'cargo' | 'yacht' | 'trawler' | 'supply' | 'cruiser';
      hullColor: number;
      deckColor: number;
      accentColor: number;
      scale: number;
      centerX: number;
      centerZ: number;
      radiusX: number;
      radiusZ: number;
      startAngle: number;
      angularSpeed: number;
    }> = [
      // 1. Large Container Cargo Ship cruising outer South-East shipping lane past Oil Rig Alpha
      {
        kind: 'cargo',
        hullColor: 0x991b1b,
        deckColor: 0x334155,
        accentColor: 0xf8fafc,
        scale: 1.85,
        centerX: 120,
        centerZ: 80,
        radiusX: 17400,
        radiusZ: 17000,
        startAngle: 0.42,
        angularSpeed: 0.0007,
      },
      // 2. Offshore Supply Boat looping near Oil Rig Alpha (Far SE)
      {
        kind: 'supply',
        hullColor: 0xea580c,
        deckColor: 0x475569,
        accentColor: 0xfef08a,
        scale: 1.12,
        centerX: OIL_RIGS[0].x,
        centerZ: OIL_RIGS[0].z,
        radiusX: 235,
        radiusZ: 215,
        startAngle: 2.1,
        angularSpeed: -0.025,
      },
      // 3. Offshore Supply Boat looping near Oil Rig Bravo (Far NE)
      {
        kind: 'supply',
        hullColor: 0x0284c7,
        deckColor: 0x334155,
        accentColor: 0xfacc15,
        scale: 1.1,
        centerX: OIL_RIGS[1].x,
        centerZ: OIL_RIGS[1].z,
        radiusX: 245,
        radiusZ: 220,
        startAngle: 0.6,
        angularSpeed: 0.024,
      },
      // 4. Offshore Supply Boat looping near Oil Rig Charlie (Far W/SW)
      {
        kind: 'supply',
        hullColor: 0x15803d,
        deckColor: 0x475569,
        accentColor: 0xf8fafc,
        scale: 1.1,
        centerX: OIL_RIGS[2].x,
        centerZ: OIL_RIGS[2].z,
        radiusX: 230,
        radiusZ: 210,
        startAngle: 4.1,
        angularSpeed: -0.026,
      },
      // 5. Sleek White Coastal Yacht sailing off Costa do Sol Golden Bay
      {
        kind: 'yacht',
        hullColor: 0xf8fafc,
        deckColor: 0x0284c7,
        accentColor: 0x1e293b,
        scale: 1.04,
        centerX: 6150,
        centerZ: 11350,
        radiusX: 1650,
        radiusZ: 780,
        startAngle: 0.4,
        angularSpeed: 0.011,
      },
      // 6. Coastal Fishing Trawler patrolling West Harbor Bay off Port Quay
      {
        kind: 'trawler',
        hullColor: 0x0f766e,
        deckColor: 0xfef3c7,
        accentColor: 0xd97706,
        scale: 1.1,
        centerX: -9100,
        centerZ: -70,
        radiusX: 1650,
        radiusZ: 1900,
        startAngle: 2.2,
        angularSpeed: -0.008,
      },
      // 7. Blue & Yellow Island Cruiser cruising North-East outer coastline & Bravo Gulf
      {
        kind: 'cruiser',
        hullColor: 0x1d4ed8,
        deckColor: 0xf8fafc,
        accentColor: 0xfacc15,
        scale: 1.0,
        centerX: 12400,
        centerZ: -10400,
        radiusX: 1650,
        radiusZ: 1550,
        startAngle: -0.5,
        angularSpeed: 0.009,
      },
    ];

    // 1. Build 1 merged vertex-colored Cargo Ship mesh (1 draw call total for cargo vessel)
    const cargoCfg = shipConfigs[0];
    {
      const hullLen = 18;
      const hullW = 5.2;
      const hullH = 2.4;
      const bridgeZ = -hullLen * 0.3;
      const bridgeH = 4.4;
      const parts: THREE.BufferGeometry[] = [];
      parts.push(
        prepColoredPart(new THREE.BoxGeometry(hullW, hullH, hullLen), cargoCfg.hullColor, 0, hullH * 0.4, 0)
      );
      const bowRaw = new THREE.CylinderGeometry(0.1, hullW * 0.68, hullH, 4);
      bowRaw.rotateY(Math.PI / 4);
      parts.push(
        prepColoredPart(bowRaw, cargoCfg.hullColor, 0, hullH * 0.4, hullLen * 0.5 + hullW * 0.26, 0, 0, 0, 1, 1, 1.35)
      );
      parts.push(
        prepColoredPart(new THREE.BoxGeometry(hullW * 0.9, 0.24, hullLen * 0.92), cargoCfg.deckColor, 0, hullH * 0.9, 0)
      );
      parts.push(
        prepColoredPart(
          new THREE.BoxGeometry(hullW * 0.72, bridgeH, hullLen * 0.26),
          cargoCfg.accentColor,
          0,
          hullH * 0.9 + bridgeH * 0.5,
          bridgeZ
        )
      );
      parts.push(
        prepColoredPart(
          new THREE.BoxGeometry(hullW * 0.74, 0.75, hullLen * 0.22),
          0x0f172a,
          0,
          hullH * 0.9 + bridgeH * 0.72,
          bridgeZ + 0.16
        )
      );
      const containerColors = [0x2563eb, 0xf97316, 0x16a34a, 0xeab308];
      for (let row = 0; row < 2; row++) {
        for (let col = 0; col < 2; col++) {
          parts.push(
            prepColoredPart(
              new THREE.BoxGeometry(1.9, 1.5, 4.2),
              containerColors[(row * 2 + col) % containerColors.length],
              col === 0 ? -1.1 : 1.1,
              hullH * 0.9 + 0.85,
              1.8 + row * 4.5
            )
          );
        }
      }
      const cargoGeo = this.trackGeo(mergeGeometries(parts, false)!);
      for (const p of parts) p.dispose();
      const cargoMat = this.trackMat(
        new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true })
      );
      this.cargoShipMesh = new THREE.Mesh(cargoGeo, cargoMat);
      this.cargoShipMesh.scale.setScalar(cargoCfg.scale);
      this.cargoShipMesh.castShadow = false;
      this.cargoShipMesh.receiveShadow = false;
      this.cargoShipMesh.frustumCulled = true;
      this.root.add(this.cargoShipMesh);
    }

    // 2. Build 3 InstancedMeshes for the 6 medium ships (hull, deck+mast, bridge+glass)
    const boatCount = shipConfigs.length - 1;
    const bLen = 11.5;
    const bW = 3.6;
    const bH = 1.5;
    const bBridgeZ = -bLen * 0.1;
    const bBridgeH = 2.3;

    const hullParts: THREE.BufferGeometry[] = [
      prepColoredPart(new THREE.BoxGeometry(bW, bH, bLen), 0xffffff, 0, bH * 0.4, 0),
    ];
    const bBowRaw = new THREE.CylinderGeometry(0.1, bW * 0.68, bH, 4);
    bBowRaw.rotateY(Math.PI / 4);
    hullParts.push(
      prepColoredPart(bBowRaw, 0xffffff, 0, bH * 0.4, bLen * 0.5 + bW * 0.26, 0, 0, 0, 1, 1, 1.35)
    );
    const boatHullGeo = this.trackGeo(mergeGeometries(hullParts, false)!);
    for (const p of hullParts) p.dispose();

    const deckParts: THREE.BufferGeometry[] = [
      prepColoredPart(new THREE.BoxGeometry(bW * 0.9, 0.24, bLen * 0.92), 0xffffff, 0, bH * 0.9, 0),
      prepColoredPart(
        new THREE.CylinderGeometry(0.08, 0.12, 3.2, 6),
        0xffffff,
        0,
        bH * 0.9 + bBridgeH + 1.4,
        bBridgeZ
      ),
    ];
    const boatDeckGeo = this.trackGeo(mergeGeometries(deckParts, false)!);
    for (const p of deckParts) p.dispose();

    // Bridge uses vertexColors so dark bridge windows stay dark while accentColor tints the superstructure
    const bridgeParts: THREE.BufferGeometry[] = [
      prepColoredPart(
        new THREE.BoxGeometry(bW * 0.72, bBridgeH, bLen * 0.26),
        0xffffff,
        0,
        bH * 0.9 + bBridgeH * 0.5,
        bBridgeZ
      ),
      prepColoredPart(
        new THREE.BoxGeometry(bW * 0.74, 0.75, bLen * 0.22),
        0x111827,
        0,
        bH * 0.9 + bBridgeH * 0.72,
        bBridgeZ + 0.16
      ),
    ];
    const boatBridgeGeo = this.trackGeo(mergeGeometries(bridgeParts, false)!);
    for (const p of bridgeParts) p.dispose();

    const boatTintMat = this.trackMat(new THREE.MeshLambertMaterial({ color: 0xffffff }));
    const boatBridgeMat = this.trackMat(
      new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true })
    );

    this.boatHullInst = new THREE.InstancedMesh(boatHullGeo, boatTintMat, boatCount);
    this.boatDeckInst = new THREE.InstancedMesh(boatDeckGeo, boatTintMat, boatCount);
    this.boatBridgeInst = new THREE.InstancedMesh(boatBridgeGeo, boatBridgeMat, boatCount);
    for (const inst of [this.boatHullInst, this.boatDeckInst, this.boatBridgeInst]) {
      inst.castShadow = false;
      inst.receiveShadow = false;
      inst.frustumCulled = false;
      this.root.add(inst);
    }

    // 3. Shared InstancedMesh for all 7 ship wakes (1 draw call, hidden when far)
    this.shipWakeMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xe0f2fe,
        transparent: true,
        opacity: 0.36,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );
    const wakeGeo = this.trackGeo(new THREE.PlaneGeometry(1, 1));
    wakeGeo.rotateX(-Math.PI / 2);
    this.shipWakeInst = new THREE.InstancedMesh(wakeGeo, this.shipWakeMat, shipConfigs.length);
    this.shipWakeInst.castShadow = false;
    this.shipWakeInst.receiveShadow = false;
    this.shipWakeInst.frustumCulled = false;
    this.root.add(this.shipWakeInst);

    // 4. Shared InstancedMeshes for ship navigation lights (hidden during clear daylight = 0 draw calls!)
    const navGeo = this.trackGeo(new THREE.SphereGeometry(0.26, 6, 5));
    const navRedMat = this.trackMat(new THREE.MeshBasicMaterial({ color: 0xff3b3b }));
    const navGreenMat = this.trackMat(new THREE.MeshBasicMaterial({ color: 0x22ff66 }));
    const navWhiteMat = this.trackMat(new THREE.MeshBasicMaterial({ color: 0xfff8d6 }));

    this.shipNavRedInst = new THREE.InstancedMesh(navGeo, navRedMat, shipConfigs.length);
    this.shipNavGreenInst = new THREE.InstancedMesh(navGeo, navGreenMat, shipConfigs.length);
    this.shipNavWhiteInst = new THREE.InstancedMesh(navGeo, navWhiteMat, shipConfigs.length);
    for (const inst of [this.shipNavRedInst, this.shipNavGreenInst, this.shipNavWhiteInst]) {
      inst.castShadow = false;
      inst.receiveShadow = false;
      inst.frustumCulled = false;
      inst.visible = false;
      this.root.add(inst);
    }

    for (let i = 0; i < shipConfigs.length; i++) {
      const cfg = shipConfigs[i];
      const isCargo = cfg.kind === 'cargo';
      const hullLen = isCargo ? 18 : 11.5;
      const hullW = isCargo ? 5.2 : 3.6;
      const hullH = isCargo ? 2.4 : 1.5;
      const bridgeZ = isCargo ? -hullLen * 0.3 : -hullLen * 0.1;
      const bridgeH = isCargo ? 4.4 : 2.3;

      this.ships.push({
        x: cfg.centerX + Math.cos(cfg.startAngle) * cfg.radiusX,
        y: OCEAN_LEVEL,
        z: cfg.centerZ + Math.sin(cfg.startAngle) * cfg.radiusZ,
        heading: 0,
        scale: cfg.scale,
        hullColor: cfg.hullColor,
        deckColor: cfg.deckColor,
        accentColor: cfg.accentColor,
        hullLen,
        hullW,
        hullH,
        bridgeZ,
        bridgeH,
        centerX: cfg.centerX,
        centerZ: cfg.centerZ,
        radiusX: cfg.radiusX,
        radiusZ: cfg.radiusZ,
        angle: cfg.startAngle,
        angularSpeed: cfg.angularSpeed,
        bobPhase: i * 1.37,
        isCargo,
      });
    }
    this.stepShipKinematics(0);
  }

  private initCoastalGulls(): void {
    const gullSpecs = [
      { cx: BEACH_PAD_POS.x + 80, cz: BEACH_PAD_POS.z + 180, r: 145, alt: 40, speed: 0.28, phase: 0.0 },
      { cx: PORT_QUAY_POS.x - 160, cz: PORT_QUAY_POS.z, r: 135, alt: 48, speed: -0.26, phase: 2.1 },
      { cx: 16250, cz: 3040, r: 220, alt: 56, speed: 0.25, phase: 4.3 },
      { cx: BEACH_PAD_POS.x - 120, cz: BEACH_PAD_POS.z + 240, r: 120, alt: 34, speed: -0.3, phase: 1.2 },
    ];

    // Merged body + orange beak (1 draw call for all gulls)
    const bodyRaw = new THREE.ConeGeometry(0.24, 1.35, 6);
    bodyRaw.rotateX(Math.PI / 2);
    const beakRaw = new THREE.ConeGeometry(0.08, 0.32, 5);
    beakRaw.rotateX(Math.PI / 2);
    const gullParts = [
      prepColoredPart(bodyRaw, 0xf8fafc, 0, 0, 0),
      prepColoredPart(beakRaw, 0xf59e0b, 0, 0, 0.78),
    ];
    const mergedBodyGeo = this.trackGeo(mergeGeometries(gullParts, false)!);
    for (const p of gullParts) p.dispose();
    const gullBodyMat = this.trackMat(
      new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true })
    );
    this.gullBodyInst = new THREE.InstancedMesh(mergedBodyGeo, gullBodyMat, gullSpecs.length);
    this.gullBodyInst.castShadow = false;
    this.gullBodyInst.receiveShadow = false;
    this.gullBodyInst.frustumCulled = false;
    this.gullBodyInst.count = 0;
    this.gullBodyInst.visible = false;
    this.root.add(this.gullBodyInst);

    // Flapping wing InstancedMesh (2 instances per visible gull = 1 draw call total)
    const wingGeo = this.trackGeo(new THREE.BoxGeometry(1.45, 0.06, 0.42));
    wingGeo.translate(0.72, 0, 0);
    const wingMat = this.trackMat(new THREE.MeshLambertMaterial({ color: 0xe2e8f0 }));
    this.gullWingInst = new THREE.InstancedMesh(wingGeo, wingMat, gullSpecs.length * 2);
    this.gullWingInst.castShadow = false;
    this.gullWingInst.receiveShadow = false;
    this.gullWingInst.frustumCulled = false;
    this.gullWingInst.count = 0;
    this.gullWingInst.visible = false;
    this.root.add(this.gullWingInst);

    for (let i = 0; i < gullSpecs.length; i++) {
      const sp = gullSpecs[i];
      this.gulls.push({
        centerX: sp.cx,
        centerZ: sp.cz,
        radius: sp.r,
        altitude: sp.alt,
        angle: sp.phase,
        angularSpeed: sp.speed,
        flapSpeed: 5.4 + i * 0.65,
        flapPhase: i * 1.9,
      });
    }
  }

  private teleportCarToValidAvenue(c: AmbientCar, fallbackSeed: number): void {
    const pose = getSafeFallbackAvenuePose(fallbackSeed);
    c.kind = 'city';
    c.cityPhase = 'straight';
    c.fromNode = pose.fromNode;
    c.toNode = pose.toNode;
    c.nextNode = pose.toNode;
    c.laneSlot = pose.laneSlot;
    c.nextLaneSlot = pose.laneSlot;
    c.laneOffset = pose.laneOffset;
    c.distAlong = pose.distAlong;
    c.segStartS = pose.segStartS;
    c.segEndS = pose.segEndS;
    c.segTotalLen = pose.segTotalLen;
    c.turnU = 0;
    c.x = pose.x;
    c.y = pose.y;
    c.z = pose.z;
    c.yaw = pose.yaw;
    c.pitch = 0;
  }

  private syncCarInstances(
    lightsFactor: number,
    cameraPos?: THREE.Vector3,
    cameraFrustum?: THREE.Frustum
  ): void {
    const cullDistSqMax = this.maxCarCullDist * this.maxCarCullDist;
    const showBeams = lightsFactor > 0.08;
    const maxSlots = this.maxRenderedCars;

    let nearCount = 0;

    for (let i = 0; i < this.cars.length; i++) {
      const c = this.cars[i];
      const roadY = c.y;

      let distSq = 0;
      if (cameraPos) {
        const dx = c.x - cameraPos.x;
        const dy = roadY + 0.8 - cameraPos.y;
        const dz = c.z - cameraPos.z;
        distSq = dx * dx + dy * dy + dz * dz;
        if (distSq > cullDistSqMax) continue;
      }

      if (cameraFrustum) {
        _cullSphere.center.set(c.x, roadY + 0.9, c.z);
        _cullSphere.radius = c.isTruck ? 6.5 : 5.5;
        if (!cameraFrustum.intersectsSphere(_cullSphere)) continue;
      }

      // Insertion-sort up to maxRenderedCars (48) closest visible vehicles
      if (nearCount < maxSlots) {
        let pos = nearCount;
        while (pos > 0 && this.nearDistSqs[pos - 1] > distSq) {
          this.nearDistSqs[pos] = this.nearDistSqs[pos - 1];
          this.nearIndices[pos] = this.nearIndices[pos - 1];
          pos--;
        }
        this.nearDistSqs[pos] = distSq;
        this.nearIndices[pos] = i;
        nearCount++;
      } else if (distSq < this.nearDistSqs[maxSlots - 1]) {
        let pos = maxSlots - 1;
        while (pos > 0 && this.nearDistSqs[pos - 1] > distSq) {
          this.nearDistSqs[pos] = this.nearDistSqs[pos - 1];
          this.nearIndices[pos] = this.nearIndices[pos - 1];
          pos--;
        }
        this.nearDistSqs[pos] = distSq;
        this.nearIndices[pos] = i;
      }
    }

    let truckIdx = 0;

    for (let slot = 0; slot < nearCount; slot++) {
      const c = this.cars[this.nearIndices[slot]];
      const roadY = c.y;
      const sinY = Math.sin(c.yaw);
      const cosY = Math.cos(c.yaw);
      const widthScale = c.isTruck ? 1.1 : 1.0;

      // 1. Grounded Chassis + 4 Tires (tire bottoms sit flush at local y = 0.0 -> roadY)
      _dummy.position.set(c.x, roadY, c.z);
      _dummy.rotation.set(c.pitch, c.yaw, 0, 'YXZ');
      _dummy.scale.set(widthScale, c.isTruck ? 1.05 : 1, c.lengthScale);
      _dummy.updateMatrix();
      this.carBodyInst.setMatrixAt(slot, _dummy.matrix);
      _tmpColor.setHex(c.colorHex);
      this.carBodyInst.setColorAt(slot, _tmpColor);

      // 2. Cabin (forward elevated cab for trucks, mid-aft greenhouse for cars)
      if (c.isTruck) {
        const cabFwd = 1.12 * c.lengthScale;
        _dummy.position.set(c.x + sinY * cabFwd, roadY + 1.07, c.z + cosY * cabFwd);
        _dummy.rotation.set(c.pitch, c.yaw, 0, 'YXZ');
        _dummy.scale.set(1.12, 1.36, 0.72);
        _dummy.updateMatrix();
        this.carCabinInst.setMatrixAt(slot, _dummy.matrix);

        // Rear box cargo module seated flush on truck bed
        const cargoAft = 0.64 * c.lengthScale;
        _dummy.position.set(c.x - sinY * cargoAft, roadY + 1.42, c.z - cosY * cargoAft);
        _dummy.rotation.set(c.pitch, c.yaw, 0, 'YXZ');
        _dummy.scale.set(1, 1, c.lengthScale * 0.85);
        _dummy.updateMatrix();
        this.truckCargoInst.setMatrixAt(truckIdx, _dummy.matrix);
        _tmpColor.setHex(c.cargoColorHex);
        this.truckCargoInst.setColorAt(truckIdx, _tmpColor);
        truckIdx++;
      } else {
        _dummy.position.set(c.x - sinY * 0.16, roadY + 0.96, c.z - cosY * 0.16);
        _dummy.rotation.set(c.pitch, c.yaw, 0, 'YXZ');
        _dummy.scale.set(1, 1, c.lengthScale);
        _dummy.updateMatrix();
        this.carCabinInst.setMatrixAt(slot, _dummy.matrix);
      }

      // 3. Front Headlights (+Z) — strictly bound to same car transform
      const frontDist = 1.8 * c.lengthScale;
      _dummy.position.set(c.x + sinY * frontDist, roadY + 0.5, c.z + cosY * frontDist);
      _dummy.rotation.set(c.pitch, c.yaw, 0, 'YXZ');
      _dummy.scale.set(widthScale, 1, 1);
      _dummy.updateMatrix();
      this.carHeadlightInst.setMatrixAt(slot, _dummy.matrix);

      // 4. Rear Taillights (-Z) — strictly bound to same car transform
      const rearDist = 1.8 * c.lengthScale;
      _dummy.position.set(c.x - sinY * rearDist, roadY + 0.52, c.z - cosY * rearDist);
      _dummy.rotation.set(c.pitch, c.yaw, 0, 'YXZ');
      _dummy.scale.set(widthScale, 1, 1);
      _dummy.updateMatrix();
      this.carTaillightInst.setMatrixAt(slot, _dummy.matrix);

      // 5. Forward Headlight Asphalt Glow Pool — strictly bound to same car transform
      if (showBeams) {
        const beamDist = 5.1 * c.lengthScale;
        _dummy.position.set(c.x + sinY * beamDist, roadY + 0.06, c.z + cosY * beamDist);
        _dummy.rotation.set(c.pitch, c.yaw, 0, 'YXZ');
        _dummy.scale.set(widthScale, 1, 1);
        _dummy.updateMatrix();
        this.carBeamInst.setMatrixAt(slot, _dummy.matrix);
      } else {
        this.carBeamInst.setMatrixAt(slot, _zeroScaleMat);
      }
    }

    if (nearCount === 0 && this.prevNearCount === 0) {
      this.carBodyInst.visible = false;
      this.carCabinInst.visible = false;
      this.carHeadlightInst.visible = false;
      this.carTaillightInst.visible = false;
      this.carBeamInst.visible = false;
      this.truckCargoInst.visible = false;
      return;
    }

    // Zero-scale only previously active trailing slots so zero orphaned headlights or bodies can linger
    const clearEnd = Math.min(maxSlots, Math.max(nearCount, this.prevNearCount));
    for (let slot = nearCount; slot < clearEnd; slot++) {
      this.carBodyInst.setMatrixAt(slot, _zeroScaleMat);
      this.carCabinInst.setMatrixAt(slot, _zeroScaleMat);
      this.carHeadlightInst.setMatrixAt(slot, _zeroScaleMat);
      this.carTaillightInst.setMatrixAt(slot, _zeroScaleMat);
      this.carBeamInst.setMatrixAt(slot, _zeroScaleMat);
    }
    for (let slot = truckIdx; slot < clearEnd; slot++) {
      this.truckCargoInst.setMatrixAt(slot, _zeroScaleMat);
    }

    const hasNear = nearCount > 0;
    this.carBodyInst.count = nearCount;
    this.carCabinInst.count = nearCount;
    this.carHeadlightInst.count = nearCount;
    this.carTaillightInst.count = nearCount;
    this.carBeamInst.count = hasNear && showBeams ? nearCount : 0;

    this.carBodyInst.visible = hasNear;
    this.carCabinInst.visible = hasNear;
    this.carHeadlightInst.visible = hasNear;
    this.carTaillightInst.visible = hasNear;
    this.carBeamInst.visible = hasNear && showBeams;

    this.truckCargoInst.count = truckIdx;
    this.truckCargoInst.visible = truckIdx > 0;

    this.carBodyInst.instanceMatrix.needsUpdate = true;
    if (hasNear && this.carBodyInst.instanceColor) this.carBodyInst.instanceColor.needsUpdate = true;
    this.carCabinInst.instanceMatrix.needsUpdate = true;
    this.carHeadlightInst.instanceMatrix.needsUpdate = true;
    this.carTaillightInst.instanceMatrix.needsUpdate = true;
    this.carBeamInst.instanceMatrix.needsUpdate = true;
    if (truckIdx > 0 || this.prevNearCount > 0) {
      this.truckCargoInst.instanceMatrix.needsUpdate = true;
    }
    if (truckIdx > 0 && this.truckCargoInst.instanceColor) {
      this.truckCargoInst.instanceColor.needsUpdate = true;
    }
    this.prevNearCount = nearCount;
  }

  /**
   * Advances lightweight offshore ship orbital positions before camera update so
   * Fly-By ship vantages remain 100% locked with zero 1-frame lag.
   */
  public stepShipKinematics(dt: number): void {
    this.shipsKinematicsSteppedThisFrame = true;
    for (let i = 0; i < this.ships.length; i++) {
      const s = this.ships[i];
      s.angle += s.angularSpeed * dt;

      let sx = s.centerX + Math.cos(s.angle) * s.radiusX;
      let sz = s.centerZ + Math.sin(s.angle) * s.radiusZ;

      const distFromOrigin = Math.hypot(sx, sz);
      const polar = Math.atan2(sz, sx);
      const minSafeR = getIslandCoastRadius(polar) + 46;
      if (distFromOrigin < minSafeR) {
        const push = minSafeR / Math.max(1, distFromOrigin);
        sx *= push;
        sz *= push;
      }

      const vx = -Math.sin(s.angle) * s.radiusX * s.angularSpeed;
      const vz = Math.cos(s.angle) * s.radiusZ * s.angularSpeed;
      const heading = Math.atan2(vx, vz);

      s.x = sx;
      s.z = sz;
      s.heading = heading;
    }
  }

  public update(
    elapsed: number,
    dt: number,
    nightFactor: number,
    duskFactor: number,
    weather: WeatherMode,
    cameraPos?: THREE.Vector3,
    cameraFrustum?: THREE.Frustum
  ): void {
    const lightsFactor = THREE.MathUtils.clamp(
      Math.max(
        nightFactor,
        duskFactor * 0.85,
        weather === 'STORM' ? 0.94 : weather === 'BLIZZARD' ? 0.68 : weather === 'FOG' ? 0.55 : 0
      ),
      0,
      1
    );

    // 1. Update Car Headlights, Taillights & Asphalt Glow Pools
    this.carHeadlightMat.emissiveIntensity = 0.12 + lightsFactor * 4.6;
    this.carTaillightMat.emissiveIntensity = 0.1 + lightsFactor * 4.0;
    this.carBeamMat.opacity = lightsFactor * (weather === 'STORM' ? 0.28 : 0.24);

    // 2. Advance City & Inter-Biome Highway Vehicles strictly along asphalt lanes & clean turns
    const yawBlend = 1 - Math.exp(-12.0 * dt);
    const pitchBlend = 1 - Math.exp(-14.0 * dt);
    this.roadCheckTick = (this.roadCheckTick + 1) & 1023;

    for (let i = 0; i < this.cars.length; i++) {
      const c = this.cars[i];

      if (c.kind === 'city') {
        if (c.cityPhase === 'straight') {
          c.distAlong += c.speed * dt;
          if (c.distAlong >= c.segEndS) {
            const overshoot = c.distAlong - c.segEndS;
            this.beginCityTurn(c, Math.random);
            c.turnU = Math.min(0.95, overshoot / c.turnLen);
          } else {
            const fromNode = AMBIENT_ROAD_NODES[c.fromNode];
            const toNode = AMBIENT_ROAD_NODES[c.toNode];
            const dirX = (toNode.x - fromNode.x) / c.segTotalLen;
            const dirZ = (toNode.z - fromNode.z) / c.segTotalLen;
            const rightX = -dirZ;
            const rightZ = dirX;

            c.x = fromNode.x + dirX * c.distAlong + rightX * c.laneOffset;
            c.y = URBAN_ROAD_SURFACE_Y;
            c.z = fromNode.z + dirZ * c.distAlong + rightZ * c.laneOffset;
            c.yaw = Math.atan2(dirX, dirZ);
            c.pitch = 0;
          }
        }

        if (c.cityPhase === 'turn') {
          c.turnU += (c.speed * dt) / c.turnLen;
          if (c.turnU >= 1) {
            const leftoverDist = (c.turnU - 1) * c.turnLen;
            c.fromNode = c.toNode;
            c.toNode = c.nextNode;
            c.laneSlot = c.nextLaneSlot;
            const newFrom = AMBIENT_ROAD_NODES[c.fromNode];
            const newTo = AMBIENT_ROAD_NODES[c.toNode];
            const dx = newTo.x - newFrom.x;
            const dz = newTo.z - newFrom.z;
            const totalLen = Math.max(1, Math.hypot(dx, dz));
            const dirX = dx / totalLen;
            const dirZ = dz / totalLen;
            const rightX = -dirZ;
            const rightZ = dirX;

            c.laneOffset = this.getCityLaneOffset(newFrom, newTo, c.laneSlot);
            c.segTotalLen = totalLen;
            c.segStartS = this.getNodeExitTrim(newFrom, dirX, dirZ);
            c.segEndS = Math.max(
              c.segStartS + 10,
              totalLen - this.getNodeExitTrim(newTo, dirX, dirZ)
            );
            c.distAlong = Math.min(c.segEndS - 0.5, c.segStartS + leftoverDist);
            c.cityPhase = 'straight';

            c.x = newFrom.x + dirX * c.distAlong + rightX * c.laneOffset;
            c.y = URBAN_ROAD_SURFACE_Y;
            c.z = newFrom.z + dirZ * c.distAlong + rightZ * c.laneOffset;
            c.yaw = Math.atan2(dirX, dirZ);
            c.pitch = 0;
          } else {
            const u = c.turnU;
            if (c.turnIsRoundabout) {
              const p = this.evalCityRoundaboutPoint(c, u, _rbPt);
              const uNext = Math.min(1, u + 0.02);
              const uPrev = Math.max(0, u - 0.02);
              const pNext = this.evalCityRoundaboutPoint(c, uNext, _rbPtNext);
              const pPrev = this.evalCityRoundaboutPoint(c, uPrev, _rbPtPrev);
              c.x = p.x;
              c.y = URBAN_ROUNDABOUT_SURFACE_Y;
              c.z = p.z;
              c.yaw = Math.atan2(pNext.x - pPrev.x, pNext.z - pPrev.z);
              c.pitch = 0;
            } else if (c.turnIsStraight) {
              c.x = THREE.MathUtils.lerp(c.p0x, c.p2x, u);
              c.y = URBAN_INTERSECTION_SURFACE_Y;
              c.z = THREE.MathUtils.lerp(c.p0z, c.p2z, u);
              c.yaw = Math.atan2(c.p2x - c.p0x, c.p2z - c.p0z);
              c.pitch = 0;
            } else {
              // Exact quadratic Bezier arc strictly inside the paved intersection pad
              const omt = 1 - u;
              c.x = omt * omt * c.p0x + 2 * omt * u * c.p1x + u * u * c.p2x;
              c.y = URBAN_INTERSECTION_SURFACE_Y;
              c.z = omt * omt * c.p0z + 2 * omt * u * c.p1z + u * u * c.p2z;
              const tx = 2 * omt * (c.p1x - c.p0x) + 2 * u * (c.p2x - c.p1x);
              const tz = 2 * omt * (c.p1z - c.p0z) + 2 * u * (c.p2z - c.p1z);
              c.yaw = Math.atan2(tx, tz);
              c.pitch = 0;
            }
          }
        }
      } else {
        // Inter-Biome Highway Vehicle (strictly lane-locked with clean asphalt U-turns & roundabout loops)
        const hw = PRECOMPUTED_HIGHWAYS[c.hwIdx];
        const pts = hw.pts;
        const maxSeg = Math.max(0, pts.length - 2);

        if (c.hwPhase === 'drive') {
          const segLen = pts[c.segIdx].segLen;
          c.progress += (c.speed * dt) / segLen;

          if (c.dir === 1 && c.segIdx === maxSeg) {
            // Stop slightly before end cap to execute a clean 180° asphalt U-turn on the roadway
            const endStopT = Math.max(0.25, (segLen - 4.5) / segLen);
            if (c.progress >= endStopT) {
              const pLast = pts[pts.length - 1];
              const pPrev = pts[pts.length - 2];
              const dx = pLast.x - pPrev.x;
              const dz = pLast.z - pPrev.z;
              const lastLen = Math.max(1, Math.hypot(dx, dz));
              const dirX = dx / lastLen;
              const dirZ = dz / lastLen;
              c.uturnCx = pLast.x - dirX * 4.5;
              c.uturnCz = pLast.z - dirZ * 4.5;
              c.uturnY = THREE.MathUtils.lerp(pPrev.y, pLast.y, endStopT);
              c.uturnR = c.laneOffset;
              // Right-hand side normal of outbound direction -> angle around U-turn center
              c.turnAngleStart = Math.atan2(dirX, -dirZ);
              c.turnLen = Math.PI * c.uturnR;
              c.turnU = ((c.progress - endStopT) * segLen) / c.turnLen;
              c.hwPhase = 'end_uturn';
            }
          } else {
            while (c.progress >= 1 && c.hwPhase === 'drive') {
              c.progress -= 1;
              if (c.dir === 1) {
                if (c.segIdx < maxSeg) {
                  c.segIdx++;
                }
              } else {
                if (c.segIdx > 0) {
                  c.segIdx--;
                } else {
                  // Arrived back at highway's Roundabout entrance: loop counter-clockwise on roundabout asphalt!
                  const p0 = pts[0];
                  const p0InX = p0.x - p0.nx * c.laneOffset;
                  const p0InZ = p0.z - p0.nz * c.laneOffset;
                  const p0OutX = p0.x + p0.nx * c.laneOffset;
                  const p0OutZ = p0.z + p0.nz * c.laneOffset;

                  c.rbX = hw.rbX;
                  c.rbZ = hw.rbZ;
                  c.rbR0 = Math.hypot(p0InX - hw.rbX, p0InZ - hw.rbZ);
                  c.rbR2 = Math.hypot(p0OutX - hw.rbX, p0OutZ - hw.rbZ);
                  c.rbRMid = (hw.rbInnerR + hw.rbOuterR) * 0.5;
                  c.uturnY = p0.y;
                  c.rbTheta0 = Math.atan2(p0InZ - hw.rbZ, p0InX - hw.rbX);
                  const theta2 = Math.atan2(p0OutZ - hw.rbZ, p0OutX - hw.rbX);
                  let dTheta = theta2 - c.rbTheta0;
                  while (dTheta >= 0) dTheta -= Math.PI * 2;
                  if (dTheta > -0.35) dTheta -= Math.PI * 2;
                  c.rbDTheta = dTheta;
                  c.turnLen = Math.max(24, Math.abs(dTheta) * c.rbRMid);
                  c.turnU = (c.progress * pts[0].segLen) / c.turnLen;
                  c.hwPhase = 'rb_loop';
                  break;
                }
              }
            }
          }

          if (c.hwPhase === 'drive') {
            const sample = this.evalHighwaySample(
              c.hwIdx,
              c.segIdx,
              c.dir,
              c.progress,
              c.laneOffset
            );
            c.x = sample.x;
            c.y = sample.y;
            c.z = sample.z;
            c.yaw += shortestAngleDiff(c.yaw, sample.yaw) * yawBlend;
            c.pitch += (sample.pitch - c.pitch) * pitchBlend;
          }
        }

        if (c.hwPhase === 'end_uturn') {
          c.turnU += (c.speed * dt) / c.turnLen;
          if (c.turnU >= 1) {
            const leftover = (c.turnU - 1) * c.turnLen;
            c.hwPhase = 'drive';
            c.dir = -1;
            c.segIdx = maxSeg;
            const segLen = pts[maxSeg].segLen;
            const endStopT = Math.max(0.25, (segLen - 4.5) / segLen);
            c.progress = Math.min(0.95, 1 - endStopT + leftover / segLen);
            const sample = this.evalHighwaySample(c.hwIdx, c.segIdx, c.dir, c.progress, c.laneOffset);
            c.x = sample.x;
            c.y = sample.y;
            c.z = sample.z;
            c.yaw = sample.yaw;
            c.pitch = sample.pitch;
          } else {
            // Sweeps counter-clockwise 180° inside the highway pavement (max offset <= laneOffset = 3.6m << 8m)
            const a = c.turnAngleStart - c.turnU * Math.PI;
            c.x = c.uturnCx + Math.cos(a) * c.uturnR;
            c.y = c.uturnY;
            c.z = c.uturnCz + Math.sin(a) * c.uturnR;
            c.yaw = Math.atan2(Math.sin(a), -Math.cos(a));
            c.pitch = 0;
          }
        } else if (c.hwPhase === 'rb_loop') {
          c.turnU += (c.speed * dt) / c.turnLen;
          if (c.turnU >= 1) {
            const leftover = (c.turnU - 1) * c.turnLen;
            c.hwPhase = 'drive';
            c.dir = 1;
            c.segIdx = 0;
            c.progress = Math.min(0.9, leftover / pts[0].segLen);
            const sample = this.evalHighwaySample(c.hwIdx, c.segIdx, c.dir, c.progress, c.laneOffset);
            c.x = sample.x;
            c.y = sample.y;
            c.z = sample.z;
            c.yaw = sample.yaw;
            c.pitch = sample.pitch;
          } else {
            const u = c.turnU;
            const p = this.evalCityRoundaboutPoint(c, u, _rbPt);
            const pNext = this.evalCityRoundaboutPoint(c, Math.min(1, u + 0.015), _rbPtNext);
            const pPrev = this.evalCityRoundaboutPoint(c, Math.max(0, u - 0.015), _rbPtPrev);
            c.x = p.x;
            c.y = THREE.MathUtils.lerp(c.uturnY, URBAN_ROUNDABOUT_SURFACE_Y, Math.sin(Math.PI * u));
            c.z = p.z;
            c.yaw = Math.atan2(pNext.x - pPrev.x, pNext.z - pPrev.z);
            c.pitch = 0;
          }
        }
      }

      // Staggered paved-road verification (checks each car every 32 frames instead of all 58 every frame)
      if (((i + this.roadCheckTick) & 31) === 0 && !isPointOnValidPavedRoad(c.x, c.z, 0.25)) {
        this.teleportCarToValidAvenue(c, i + Math.floor(elapsed * 7));
      }
    }

    this.syncCarInstances(lightsFactor, cameraPos, cameraFrustum);

    // 3. Advance Offshore Ships/Boats (batched InstancedMesh + 1 merged Cargo Mesh)
    if (!this.shipsKinematicsSteppedThisFrame) {
      this.stepShipKinematics(dt);
    }
    this.shipsKinematicsSteppedThisFrame = false;

    const stormWaveMult = weather === 'STORM' ? 2.55 : weather === 'BLIZZARD' ? 1.45 : 1.0;
    const showNavLights = lightsFactor > 0.08;
    this.shipWakeMat.opacity = 0.36 * (1 - nightFactor * 0.45);

    let boatVisIdx = 0;
    let wakeVisIdx = 0;
    let navVisIdx = 0;
    this.cargoShipMesh.visible = false;

    for (let i = 0; i < this.ships.length; i++) {
      const s = this.ships[i];
      let shipInView = true;
      let shipDistSq = 0;

      if (cameraPos) {
        const dx = s.x - cameraPos.x;
        const dz = s.z - cameraPos.z;
        shipDistSq = dx * dx + dz * dz;
      }
      if (cameraFrustum) {
        _cullSphere.center.set(s.x, OCEAN_LEVEL + 2, s.z);
        _cullSphere.radius = s.isCargo ? 58 : 34;
        shipInView = cameraFrustum.intersectsSphere(_cullSphere);
      }

      if (!shipInView) continue;

      const bob = Math.sin(elapsed * 1.65 + s.bobPhase) * 0.26 * stormWaveMult;
      const roll = Math.sin(elapsed * 1.25 + s.bobPhase) * 0.055 * stormWaveMult;
      const pitch = Math.cos(elapsed * 1.45 + s.bobPhase) * 0.032 * stormWaveMult;
      s.y = OCEAN_LEVEL + bob;

      _dummy.position.set(s.x, s.y, s.z);
      _dummy.rotation.set(pitch, s.heading, roll);
      _dummy.scale.setScalar(s.scale);
      _dummy.updateMatrix();
      _shipMat.copy(_dummy.matrix);

      if (s.isCargo) {
        this.cargoShipMesh.visible = true;
        this.cargoShipMesh.position.set(s.x, s.y, s.z);
        this.cargoShipMesh.rotation.set(pitch, s.heading, roll);
      } else {
        this.boatHullInst.setMatrixAt(boatVisIdx, _shipMat);
        _tmpColor.setHex(s.hullColor);
        this.boatHullInst.setColorAt(boatVisIdx, _tmpColor);

        this.boatDeckInst.setMatrixAt(boatVisIdx, _shipMat);
        _tmpColor.setHex(s.deckColor);
        this.boatDeckInst.setColorAt(boatVisIdx, _tmpColor);

        this.boatBridgeInst.setMatrixAt(boatVisIdx, _shipMat);
        _tmpColor.setHex(s.accentColor);
        this.boatBridgeInst.setColorAt(boatVisIdx, _tmpColor);
        boatVisIdx++;
      }

      // Wake plane (only within 680m)
      if (!cameraPos || shipDistSq < 680 * 680) {
        const wakePulse = 0.92 + Math.sin(elapsed * 3.6 + s.bobPhase) * 0.14;
        const wakeLenPulse = 0.94 + Math.cos(elapsed * 2.8 + s.bobPhase) * 0.1;
        _childDummy.position.set(0, 0.18, -s.hullLen * 1.28);
        _childDummy.rotation.set(0, 0, 0);
        _childDummy.scale.set(s.hullW * 1.15 * wakePulse, 1, s.hullLen * 1.65 * wakeLenPulse);
        _childDummy.updateMatrix();
        _wingMat.multiplyMatrices(_shipMat, _childDummy.matrix);
        this.shipWakeInst.setMatrixAt(wakeVisIdx++, _wingMat);
      }

      // Navigation lights (visible at dusk/night/storm)
      if (showNavLights) {
        _childDummy.rotation.set(0, 0, 0);
        _childDummy.scale.set(1, 1, 1);

        _childDummy.position.set(s.hullW * 0.48, s.hullH + 0.6, s.hullLen * 0.25);
        _childDummy.updateMatrix();
        _wingMat.multiplyMatrices(_shipMat, _childDummy.matrix);
        this.shipNavRedInst.setMatrixAt(navVisIdx, _wingMat);

        _childDummy.position.set(-s.hullW * 0.48, s.hullH + 0.6, s.hullLen * 0.25);
        _childDummy.updateMatrix();
        _wingMat.multiplyMatrices(_shipMat, _childDummy.matrix);
        this.shipNavGreenInst.setMatrixAt(navVisIdx, _wingMat);

        _childDummy.position.set(0, s.hullH * 0.9 + s.bridgeH + (s.isCargo ? 1.2 : 3.0), s.bridgeZ);
        _childDummy.updateMatrix();
        _wingMat.multiplyMatrices(_shipMat, _childDummy.matrix);
        this.shipNavWhiteInst.setMatrixAt(navVisIdx, _wingMat);
        navVisIdx++;
      }
    }

    const hasBoats = boatVisIdx > 0;
    this.boatHullInst.count = boatVisIdx;
    this.boatDeckInst.count = boatVisIdx;
    this.boatBridgeInst.count = boatVisIdx;
    this.boatHullInst.visible = hasBoats;
    this.boatDeckInst.visible = hasBoats;
    this.boatBridgeInst.visible = hasBoats;
    if (hasBoats) {
      this.boatHullInst.instanceMatrix.needsUpdate = true;
      if (this.boatHullInst.instanceColor) this.boatHullInst.instanceColor.needsUpdate = true;
      this.boatDeckInst.instanceMatrix.needsUpdate = true;
      if (this.boatDeckInst.instanceColor) this.boatDeckInst.instanceColor.needsUpdate = true;
      this.boatBridgeInst.instanceMatrix.needsUpdate = true;
      if (this.boatBridgeInst.instanceColor) this.boatBridgeInst.instanceColor.needsUpdate = true;
    }

    this.shipWakeInst.count = wakeVisIdx;
    this.shipWakeInst.visible = wakeVisIdx > 0;
    if (wakeVisIdx > 0) this.shipWakeInst.instanceMatrix.needsUpdate = true;

    const hasNav = showNavLights && navVisIdx > 0;
    this.shipNavRedInst.count = navVisIdx;
    this.shipNavGreenInst.count = navVisIdx;
    this.shipNavWhiteInst.count = navVisIdx;
    this.shipNavRedInst.visible = hasNav;
    this.shipNavGreenInst.visible = hasNav;
    this.shipNavWhiteInst.visible = hasNav;
    if (hasNav) {
      this.shipNavRedInst.instanceMatrix.needsUpdate = true;
      this.shipNavGreenInst.instanceMatrix.needsUpdate = true;
      this.shipNavWhiteInst.instanceMatrix.needsUpdate = true;
    }

    // 4. Daytime Coastal Seagulls (2 InstancedMeshes total, hidden > 480m or outside frustum)
    const showGulls = nightFactor < 0.72 && weather !== 'STORM' && weather !== 'BLIZZARD';
    let gullVisIdx = 0;
    if (showGulls) {
      for (let i = 0; i < this.gulls.length; i++) {
        const g = this.gulls[i];
        g.angle += g.angularSpeed * dt;
        const gx = g.centerX + Math.cos(g.angle) * g.radius;
        const gz = g.centerZ + Math.sin(g.angle) * g.radius;
        const gy = g.altitude + Math.sin(elapsed * 0.9 + g.flapPhase) * 2.8;

        if (cameraPos) {
          const dx = gx - cameraPos.x;
          const dy = gy - cameraPos.y;
          const dz = gz - cameraPos.z;
          if (dx * dx + dy * dy + dz * dz > 480 * 480) continue;
        }
        if (cameraFrustum) {
          _cullSphere.center.set(gx, gy, gz);
          _cullSphere.radius = 6;
          if (!cameraFrustum.intersectsSphere(_cullSphere)) continue;
        }

        const vx = -Math.sin(g.angle) * g.radius * g.angularSpeed;
        const vz = Math.cos(g.angle) * g.radius * g.angularSpeed;
        const heading = Math.atan2(vx, vz);
        const bank = g.angularSpeed > 0 ? -0.26 : 0.26;

        _dummy.position.set(gx, gy, gz);
        _dummy.rotation.set(0, heading, bank);
        _dummy.scale.set(1, 1, 1);
        _dummy.updateMatrix();
        _gullMat.copy(_dummy.matrix);
        this.gullBodyInst.setMatrixAt(gullVisIdx, _gullMat);

        const glideCycle = Math.sin(elapsed * 0.7 + g.flapPhase);
        const flapAmp = glideCycle > -0.15 ? 0.52 : 0.08;
        const flap = Math.sin(elapsed * g.flapSpeed + g.flapPhase) * flapAmp;

        // Left wing (+X)
        _childDummy.position.set(0.14, 0.06, 0.05);
        _childDummy.rotation.set(0, 0, flap);
        _childDummy.scale.set(1, 1, 1);
        _childDummy.updateMatrix();
        _wingMat.multiplyMatrices(_gullMat, _childDummy.matrix);
        this.gullWingInst.setMatrixAt(gullVisIdx * 2, _wingMat);

        // Right wing (-X, mirrored via rotation.y = PI so +X geometry extends along -X)
        _childDummy.position.set(-0.14, 0.06, 0.05);
        _childDummy.rotation.set(0, Math.PI, flap);
        _childDummy.scale.set(1, 1, 1);
        _childDummy.updateMatrix();
        _wingMat.multiplyMatrices(_gullMat, _childDummy.matrix);
        this.gullWingInst.setMatrixAt(gullVisIdx * 2 + 1, _wingMat);

        gullVisIdx++;
      }
    }

    const hasGulls = gullVisIdx > 0;
    this.gullBodyInst.count = gullVisIdx;
    this.gullWingInst.count = gullVisIdx * 2;
    this.gullBodyInst.visible = hasGulls;
    this.gullWingInst.visible = hasGulls;
    if (hasGulls) {
      this.gullBodyInst.instanceMatrix.needsUpdate = true;
      this.gullWingInst.instanceMatrix.needsUpdate = true;
    }
  }

  public getShipVantageByIndex(index: number, out: THREE.Vector3): boolean {
    const s = this.ships[index];
    if (!s) return false;
    const sc = s.scale;
    const heading = s.heading;
    // Place camera on elevated forward bow/bridge deck looking cleanly above deck structures
    const localForward = (s.isCargo ? 6.8 : 4.2) * sc;
    const localUp = (s.isCargo ? 5.8 : 4.1) * sc;
    out.set(
      s.x + Math.sin(heading) * localForward,
      s.y + localUp,
      s.z + Math.cos(heading) * localForward
    );
    return true;
  }

  public getShipCameraVantages(): Array<{ index: number; x: number; y: number; z: number }> {
    _shipVantageCache.length = 0;
    for (let i = 0; i < this.ships.length; i++) {
      if (this.getShipVantageByIndex(i, _tmpVantage)) {
        _shipVantageCache.push({ index: i, x: _tmpVantage.x, y: _tmpVantage.y, z: _tmpVantage.z });
      }
    }
    return _shipVantageCache;
  }

  public dispose(): void {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    for (const t of this.textures) t.dispose();
    this.geometries = [];
    this.materials = [];
    this.textures = [];
  }
}
