import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  AIRBASE_CENTER,
  BEACH_PAD_POS,
  BEACH_PIERS,
  BUILDING_SPECS,
  DAM_PAD_X,
  DAM_PAD_Z,
  DESERT_PAD_POS,
  FARM_PAD_POS,
  FARM_REGION,
  FOREST_HILLS,
  FOREST_PAD_POS,
  FOREST_REGION,
  FOREST_RIVERS,
  getFarmWeight,
  getForestWeight,
  getHighwaySample,
  getIslandCoastRadius,
  getLakeDistanceFactor,
  getRiverSample,
  getSafeFallbackAvenuePose,
  getSnowWeight,
  getTerrainHeight,
  getUrbanAxisHalfWidth,
  isMainAvenueAxis,
  isPointOnValidPavedRoad,
  LAKE_CENTER_X,
  LAKE_CENTER_Z,
  LAKE_RADIUS_X,
  LAKE_RADIUS_Z,
  LAKE_WATER_LEVEL,
  LIGHTHOUSE_POS,
  OCEAN_LEVEL,
  OIL_RIGS,
  PARK_POND_POS,
  PARK_RECT,
  PARTNER_BASE_PADS,
  PAVED_HIGHWAYS,
  PAVED_URBAN_GRAPH,
  PORT_QUAY_POS,
  RADAR_PEAK_POS,
  RESORT_HOTELS,
  RUNWAY_SPEC,
  SKI_BASE_POS,
  SNOW_PEAK_POS,
  SNOW_PLAINS_PAD_POS,
  SNOW_REGION,
  SOLAR_PAD_POS,
  URBAN_BLOCK_LAYOUT,
  URBAN_INTERSECTION_SURFACE_Y,
  URBAN_ROAD_SURFACE_Y,
  URBAN_ROUNDABOUT_SURFACE_Y,
  URBAN_ROUNDABOUTS,
  type PavedUrbanNode,
} from './WorldData';
import type { EngineStatus, WeatherMode } from './types';

export interface LivingWorldAircraftState {
  x: number;
  y: number;
  z: number;
  vy: number;
  speed: number;
  rotorRpm: number;
  engineStatus: EngineStatus;
  isJet?: boolean;
}

export interface LivingWorldWaterRescueState {
  active: boolean;
  x: number;
  z: number;
}

export interface LivingWorldDynamicContext {
  player?: LivingWorldAircraftState;
  partners?: readonly LivingWorldAircraftState[];
  waterRescue?: LivingWorldWaterRescueState;
}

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
  bodyColorHex: number;
  wingColorHex: number;
}

type PersonKind =
  | 'beach'
  | 'wader'
  | 'lifeguard'
  | 'boardwalk'
  | 'sidewalk'
  | 'plaza'
  | 'park'
  | 'ground_crew'
  | 'snow_village'
  | 'skier';

type PersonBehavior =
  | 'patrol'
  | 'signal_arrival'
  | 'observe_ops'
  | 'takeoff_retreat'
  | 'flyby_react'
  | 'swim_rescue'
  | 'idle_dwell';

type CrewRole = 'marshaller' | 'mechanic' | 'logistics';

interface LivingPerson {
  kind: PersonKind;
  crewRole?: CrewRole;
  gender: 'M' | 'F';
  behavior: PersonBehavior;
  x: number;
  y: number;
  z: number;
  yaw: number;
  targetYaw: number;
  speed: number;
  moveSpeedNow: number;
  phase: number;
  scale: number;
  torsoColorHex: number;
  pantsColorHex: number;
  armColorHex: number;
  skinColorHex: number;
  hairColorHex: number;
  vestColorHex: number; // 0 = none
  hatColorHex: number; // winter beanie/helmet or headset highlight
  hasHeadset: boolean;
  hasWinterHat: boolean;
  hasBuoy: boolean;
  // Patrol / sidewalk / logistics linear loop bounds
  anchorX: number;
  anchorZ: number;
  dirX: number;
  dirZ: number;
  walkT: number;
  walkSpan: number;
  // Ground crew helipad link & fixed orientation
  padX: number;
  padZ: number;
  padRadius: number;
  retreatX: number;
  retreatZ: number;
  stationYaw: number;
  // Lifeguard ocean direction & autonomous drill timer
  seaDirX: number;
  seaDirZ: number;
  rescueDrillEnabled: boolean;
  drillTimer: number;
  // Sidewalk rectangle perimeter walking state
  swMinX: number;
  swMaxX: number;
  swMinZ: number;
  swMaxZ: number;
  swEdge: number; // 0: +X along minZ, 1: +Z along maxX, 2: -X along maxZ, 3: -Z along minX
  swDir: 1 | -1;
  useTerrainY: boolean;
  // Smooth continuous posture blend states (zero pop)
  stridePhase: number;
  crouch01: number;
  swim01: number;
  wave01: number;
  shield01: number;
  marshalHold01: number;
  inspect01: number;
  headPitch: number;
  headYawRel: number;
  dwellTimer: number;
  dwellState: 0 | 1; // 0 = active work/walk, 1 = brief pause/break
  walkSign: 1 | -1;
  lastCheckX: number;
  lastCheckZ: number;
  stuckTimer: number;
  avoidTimer: number;
  avoidSign: 1 | -1;
  flybyReactTimer: number;
}

interface LivingAnimal {
  species: 'deer' | 'tapir' | 'cow' | 'horse' | 'caribou' | 'wolf' | 'bear' | 'jaguar';
  meshKind: 'herb' | 'pred';
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
  phase: number;
  scale: number;
  colorHex: number;
  anchorX: number;
  anchorZ: number;
  wanderR: number;
  turnTimer: number;
}

interface UnderwaterFish {
  waterKind: 'ocean' | 'lake' | 'river' | 'pond';
  centerX: number;
  centerZ: number;
  radiusX: number;
  radiusZ: number;
  baseY: number;
  depthOffset: number;
  angle: number;
  angularSpeed: number;
  phase: number;
  scale: number;
  colorHex: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  // River linear shuttle
  segAx: number;
  segAz: number;
  segBx: number;
  segBz: number;
  riverT: number;
  riverDir: 1 | -1;
  riverSpeedT: number;
}

// Pre-allocated math helpers (zero GC in render loop)
const _dummy = new THREE.Object3D();
const _childDummy = new THREE.Object3D();
const _shipMat = new THREE.Matrix4();
const _wingMat = new THREE.Matrix4();
const _gullMat = new THREE.Matrix4();
const _personRootMat = new THREE.Matrix4();
const _personHeadMat = new THREE.Matrix4();
const _personPartMat = new THREE.Matrix4();
const _zeroScaleMat = new THREE.Matrix4().makeScale(0, 0, 0);
const _tmpColor = new THREE.Color();
const _tmpVantage = new THREE.Vector3();
const _cullSphere = new THREE.Sphere();
const _rbPt = { x: 0, z: 0 };
const _rbPtNext = { x: 0, z: 0 };
const _rbPtPrev = { x: 0, z: 0 };
const _hwSample = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 };
const _shipVantageCache: Array<{ index: number; x: number; y: number; z: number }> = [];
const _aircraftPool: LivingWorldAircraftState[] = [
  { x: 0, y: 0, z: 0, vy: 0, speed: 0, rotorRpm: 0, engineStatus: 'OFF', isJet: false },
  { x: 0, y: 0, z: 0, vy: 0, speed: 0, rotorRpm: 0, engineStatus: 'OFF', isJet: false },
  { x: 0, y: 0, z: 0, vy: 0, speed: 0, rotorRpm: 0, engineStatus: 'OFF', isJet: false },
];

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

function isInsideAirbaseZone(cx: number, cz: number): boolean {
  const dx = cx - AIRBASE_CENTER.x;
  const dz = cz - AIRBASE_CENTER.z;
  return dx >= -82 && dx <= 88 && dz >= -82 && dz <= 52;
}

function isClearAirbaseCrewSpot(cx: number, cz: number): boolean {
  const dx = cx - AIRBASE_CENTER.x;
  const dz = cz - AIRBASE_CENTER.z;
  // Stay safely inside perimeter fence
  if (dx < -63 || dx > 77 || dz < -73 || dz > 41) return false;
  // Hangar 1, Hangar 2, Integrated Side Annex, Fuel Shed, Crew Annex, Tower, Radome, Fuel Tanks, Gatehouse
  if (dx >= -46.5 && dx <= -22 && dz >= -24.5 && dz <= 4.5) return false;
  if (dx >= 21 && dx <= 47 && dz >= -64 && dz <= -44) return false;
  if (dx >= -43.5 && dx <= -23.5 && dz >= -39.5 && dz <= -23) return false;
  if (dx >= -51 && dx <= -38 && dz >= 8 && dz <= 24) return false;
  if (dx >= 49 && dx <= 67 && dz >= -42 && dz <= -28) return false;
  if (dx >= 18 && dx <= 30 && dz >= -30 && dz <= -18) return false;
  if (dx >= -60 && dx <= -48 && dz >= -64 && dz <= -52) return false;
  if (dx >= -33 && dx <= -23 && dz >= 9 && dz <= 21) return false;
  if (dx >= 1.5 && dx <= 9.5 && dz >= 39.5 && dz <= 46) return false;
  // Parked Vehicles & GSE Carts
  if (dx >= -27 && dx <= -17 && dz >= 26.5 && dz <= 31.5) return false;
  if (dx >= 16 && dx <= 26 && dz >= -42.5 && dz <= -37.5) return false;
  if (dx >= -15 && dx <= -11 && dz >= -32 && dz <= -24) return false;
  if (dx >= 41 && dx <= 45 && dz >= -32 && dz <= -24) return false;
  if (dx >= 49 && dx <= 57 && dz >= -50 && dz <= -46) return false;
  if (dx >= -22 && dx <= -18 && dz >= 4 && dz <= 9) return false;
  if (dx >= 17 && dx <= 21 && dz >= -34.5 && dz <= -29.5) return false;
  // Clear of Runway & Taxiway
  if (Math.abs(cx - RUNWAY_SPEC.x) < 30) return false;
  if (
    cx >= RUNWAY_SPEC.taxiway.x1 - 3 &&
    cx <= RUNWAY_SPEC.taxiway.x2 + 4 &&
    Math.abs(cz - RUNWAY_SPEC.taxiway.z) < 10.5
  ) {
    return false;
  }
  return true;
}

function findBlockingAircraft(x: number, y: number, z: number, aircraftCount: number, margin = 0): number {
  for (let a = 0; a < aircraftCount; a++) {
    const ac = _aircraftPool[a];
    const acAgl = ac.y - y;
    if (acAgl > -2 && acAgl < 28) {
      const minSafeR = (ac.isJet ? 18.0 : ac.rotorRpm > 0.25 ? 16.5 : 13.8) + margin;
      const dx = x - ac.x;
      const dz = z - ac.z;
      if (dx * dx + dz * dz < minSafeR * minSafeR) {
        return a;
      }
    }
  }
  return -1;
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
  private readonly cityCarCount = 96;
  private readonly highwayCarCount = 40;
  private readonly maxRenderedCars = 48;
  private readonly maxCarCullDist = 265;
  private fullWorldMode = false;
  private readonly nearIndices = new Int32Array(48);
  private readonly nearDistSqs = new Float32Array(48);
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

  // Daytime coastal seagulls & Amazon tropical birds (2 InstancedMeshes total: body+beak & flapping wings)
  private gulls: AmbientGull[] = [];
  private gullBodyInst!: THREE.InstancedMesh;
  private gullWingInst!: THREE.InstancedMesh;
  private shipsKinematicsSteppedThisFrame = false;

  // Living Population: Articulated Diverse People (Base/Helipad Crew, Lifeguards, Beach, City, Park, Snow)
  private readonly maxRenderedPeople = 220;
  private readonly maxPersonCullDist = 275;
  private readonly personNearIndices = new Int32Array(220);
  private readonly personNearDistSqs = new Float32Array(220);
  private prevPersonCount = 0;
  private prevMaleTorsoCount = 0;
  private prevFemaleTorsoCount = 0;
  private prevVestCount = 0;
  private prevHairShortCount = 0;
  private prevHairLongCount = 0;
  private prevHeadsetCount = 0;
  private prevWinterHatCount = 0;
  private prevBuoyCount = 0;
  private people: LivingPerson[] = [];
  private personMaleTorsoInst!: THREE.InstancedMesh;
  private personFemaleTorsoInst!: THREE.InstancedMesh;
  private personVestInst!: THREE.InstancedMesh;
  private personLegInst!: THREE.InstancedMesh;
  private personArmInst!: THREE.InstancedMesh;
  private personHeadInst!: THREE.InstancedMesh;
  private personHairShortInst!: THREE.InstancedMesh;
  private personHairLongInst!: THREE.InstancedMesh;
  private personHeadsetInst!: THREE.InstancedMesh;
  private personWinterHatInst!: THREE.InstancedMesh;
  private personBuoyInst!: THREE.InstancedMesh;

  // Biome Fauna: Forest deer/tapir/jaguars, farm cattle/horses, snow caribou/wolves/polar bears
  private readonly maxRenderedAnimals = 120;
  private readonly maxAnimalCullDist = 265;
  private readonly animalHerbNearIndices = new Int32Array(120);
  private readonly animalHerbNearDistSqs = new Float32Array(120);
  private readonly animalPredNearIndices = new Int32Array(60);
  private readonly animalPredNearDistSqs = new Float32Array(60);
  private prevAnimalHerbCount = 0;
  private prevAnimalPredCount = 0;
  private animals: LivingAnimal[] = [];
  private animalHerbInst!: THREE.InstancedMesh;
  private animalPredInst!: THREE.InstancedMesh;

  // Underwater Fish Schools (ocean reefs/beaches, oil rigs, lake, Amazon rivers, Central Park pond)
  private readonly maxRenderedFish = 190;
  private readonly maxFishCullDist = 185;
  private readonly fishNearIndices = new Int32Array(190);
  private readonly fishNearDistSqs = new Float32Array(190);
  private prevFishCount = 0;
  private fishList: UnderwaterFish[] = [];
  private fishInst!: THREE.InstancedMesh;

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

    // === 3. DAYTIME COASTAL SEAGULLS & AMAZON TROPICAL BIRDS (2 INSTANCED MESHES) ===
    this.initCoastalGulls();

    // === 4. ANIMATED LIVING POPULATION (CITY, PARK, BEACHES, BOARDWALK, SNOW CHALETS & SKIERS) ===
    this.initPeople();

    // === 5. BIOME ANIMALS (FOREST, FARM PASTURES & SNOW PLAINS) ===
    this.initAnimals();

    // === 6. UNDERWATER FISH SCHOOLS (OCEAN SHALLOWS, LAKE, RIVERS & PARK POND) ===
    this.initFish();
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
    const gullSpecs: Array<{
      cx: number;
      cz: number;
      r: number;
      alt: number;
      speed: number;
      phase: number;
      bodyColor: number;
      wingColor: number;
    }> = [
      { cx: BEACH_PAD_POS.x + 80, cz: BEACH_PAD_POS.z + 180, r: 145, alt: 40, speed: 0.28, phase: 0.0, bodyColor: 0xf8fafc, wingColor: 0xe2e8f0 },
      { cx: PORT_QUAY_POS.x - 160, cz: PORT_QUAY_POS.z, r: 135, alt: 48, speed: -0.26, phase: 2.1, bodyColor: 0xf8fafc, wingColor: 0xe2e8f0 },
      { cx: 16250, cz: 3040, r: 220, alt: 56, speed: 0.25, phase: 4.3, bodyColor: 0xf8fafc, wingColor: 0xe2e8f0 },
      { cx: BEACH_PAD_POS.x - 120, cz: BEACH_PAD_POS.z + 240, r: 120, alt: 34, speed: -0.3, phase: 1.2, bodyColor: 0xf8fafc, wingColor: 0xe2e8f0 },
    ];

    // Extra Coastal Seagulls along Costa do Sol & Harbor
    for (let i = 0; i < 10; i++) {
      const ang = 0.58 + (i / 9) * 0.88;
      const r = getIslandCoastRadius(ang) + 25;
      gullSpecs.push({
        cx: Math.cos(ang) * r,
        cz: Math.sin(ang) * r,
        r: 95 + (i % 3) * 35,
        alt: 26 + (i % 4) * 8,
        speed: i % 2 === 0 ? 0.26 : -0.24,
        phase: i * 0.9,
        bodyColor: 0xf8fafc,
        wingColor: 0xe2e8f0,
      });
    }

    // Amazonian Macaws & Tropical Birds over rivers, Reservoir Lake & hills (0 extra draw calls!)
    const macawBodyColors = [0xdc2626, 0x0284c7, 0x16a34a, 0xeab308, 0xf97316];
    const macawWingColors = [0x2563eb, 0xfacc15, 0x15803d, 0x0ea5e9, 0xef4444];
    for (let i = 0; i < 18; i++) {
      if (i < 5) {
        const a = (i / 5) * Math.PI * 2;
        gullSpecs.push({
          cx: LAKE_CENTER_X + Math.cos(a) * 320,
          cz: LAKE_CENTER_Z + Math.sin(a) * 240,
          r: 130 + i * 18,
          alt: LAKE_WATER_LEVEL + 24 + (i % 3) * 7,
          speed: i % 2 === 0 ? 0.30 : -0.28,
          phase: i * 1.1,
          bodyColor: macawBodyColors[i % macawBodyColors.length],
          wingColor: macawWingColors[i % macawWingColors.length],
        });
      } else {
        const rev = FOREST_RIVERS[i % FOREST_RIVERS.length];
        const pt = rev.points[Math.min(rev.points.length - 2, ((i * 7) % (rev.points.length - 1)))];
        const groundY = Math.max(pt.waterY, getTerrainHeight(pt.x, pt.z));
        gullSpecs.push({
          cx: pt.x + ((i % 3) - 1) * 90,
          cz: pt.z + ((i % 2) - 0.5) * 90,
          r: 110 + (i % 4) * 26,
          alt: groundY + 26 + (i % 4) * 7,
          speed: i % 2 === 0 ? 0.32 : -0.29,
          phase: i * 0.75,
          bodyColor: macawBodyColors[i % macawBodyColors.length],
          wingColor: macawWingColors[i % macawWingColors.length],
        });
      }
    }

    // Merged body + orange beak (1 draw call for all birds)
    const bodyRaw = new THREE.ConeGeometry(0.24, 1.35, 6);
    bodyRaw.rotateX(Math.PI / 2);
    const beakRaw = new THREE.ConeGeometry(0.08, 0.32, 5);
    beakRaw.rotateX(Math.PI / 2);
    const gullParts = [
      prepColoredPart(bodyRaw, 0xffffff, 0, 0, 0),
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

    // Flapping wing InstancedMesh (2 instances per visible bird = 1 draw call total)
    const wingGeo = this.trackGeo(new THREE.BoxGeometry(1.45, 0.06, 0.42));
    wingGeo.translate(0.72, 0, 0);
    const wingMat = this.trackMat(new THREE.MeshLambertMaterial({ color: 0xffffff }));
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
        flapSpeed: 5.4 + (i % 5) * 0.65,
        flapPhase: i * 1.9,
        bodyColorHex: sp.bodyColor,
        wingColorHex: sp.wingColor,
      });
    }
  }

  private initPeople(): void {
    const humanMat = this.trackMat(
      new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true })
    );

    // 1. Male Torso (local origin at hip y = 0, broad shoulders, belt & collar)
    const maleTorsoParts = [
      prepColoredPart(new THREE.BoxGeometry(0.40, 0.13, 0.23), 0x334155, 0, 0.065, 0),
      prepColoredPart(new THREE.BoxGeometry(0.41, 0.28, 0.23), 0xf8fafc, 0, 0.27, 0),
      prepColoredPart(new THREE.BoxGeometry(0.48, 0.30, 0.25), 0xffffff, 0, 0.50, 0),
      prepColoredPart(new THREE.BoxGeometry(0.22, 0.08, 0.18), 0xe2e8f0, 0, 0.65, 0.01),
    ];
    const maleTorsoGeo = this.trackGeo(mergeGeometries(maleTorsoParts, false)!);
    for (const p of maleTorsoParts) p.dispose();
    this.personMaleTorsoInst = new THREE.InstancedMesh(
      maleTorsoGeo,
      humanMat,
      this.maxRenderedPeople
    );

    // 2. Female Torso (local origin at hip y = 0, narrower shoulders, contoured waist & hips)
    const femaleTorsoParts = [
      prepColoredPart(new THREE.BoxGeometry(0.40, 0.16, 0.235), 0xe2e8f0, 0, 0.075, 0),
      prepColoredPart(new THREE.BoxGeometry(0.31, 0.24, 0.20), 0xf8fafc, 0, 0.27, 0),
      prepColoredPart(new THREE.BoxGeometry(0.39, 0.27, 0.22), 0xffffff, 0, 0.49, 0),
      prepColoredPart(new THREE.BoxGeometry(0.19, 0.08, 0.16), 0xe2e8f0, 0, 0.64, 0.01),
    ];
    const femaleTorsoGeo = this.trackGeo(mergeGeometries(femaleTorsoParts, false)!);
    for (const p of femaleTorsoParts) p.dispose();
    this.personFemaleTorsoInst = new THREE.InstancedMesh(
      femaleTorsoGeo,
      humanMat,
      this.maxRenderedPeople
    );

    // 3. Operational Hi-Vis Vest / Lifeguard Rashguard Overlay (local origin at hip y = 0)
    const vestParts = [
      prepColoredPart(new THREE.BoxGeometry(0.48, 0.43, 0.265), 0xffffff, 0, 0.41, 0),
      prepColoredPart(new THREE.BoxGeometry(0.495, 0.065, 0.275), 0xf8fafc, 0, 0.49, 0),
      prepColoredPart(new THREE.BoxGeometry(0.08, 0.41, 0.28), 0xfef9c3, 0, 0.41, 0),
    ];
    const vestGeo = this.trackGeo(mergeGeometries(vestParts, false)!);
    for (const p of vestParts) p.dispose();
    this.personVestInst = new THREE.InstancedMesh(vestGeo, humanMat, this.maxRenderedPeople);

    // 4. Articulated Leg (pivot at hip y = 0 down to shoe sole at y = -0.74)
    const legParts = [
      prepColoredPart(new THREE.BoxGeometry(0.155, 0.35, 0.175), 0xffffff, 0, -0.175, 0),
      prepColoredPart(new THREE.BoxGeometry(0.135, 0.31, 0.155), 0xf1f5f9, 0, -0.49, 0),
      prepColoredPart(new THREE.BoxGeometry(0.15, 0.10, 0.235), 0x28303d, 0, -0.69, 0.032),
    ];
    const legGeo = this.trackGeo(mergeGeometries(legParts, false)!);
    for (const p of legParts) p.dispose();
    this.personLegInst = new THREE.InstancedMesh(legGeo, humanMat, this.maxRenderedPeople * 2);

    // 5. Articulated Arm (pivot at shoulder y = 0 down to hand at y = -0.57)
    const armParts = [
      prepColoredPart(new THREE.BoxGeometry(0.12, 0.26, 0.13), 0xffffff, 0, -0.13, 0),
      prepColoredPart(new THREE.BoxGeometry(0.105, 0.24, 0.115), 0xede6df, 0, -0.37, 0.01),
      prepColoredPart(new THREE.BoxGeometry(0.095, 0.095, 0.10), 0xdcc4b0, 0, -0.52, 0.015),
    ];
    const armGeo = this.trackGeo(mergeGeometries(armParts, false)!);
    for (const p of armParts) p.dispose();
    this.personArmInst = new THREE.InstancedMesh(armGeo, humanMat, this.maxRenderedPeople * 2);

    // 6. Anatomical Head + Neck + Facial Profile (pivot at neck base y = 0)
    const headParts = [
      prepColoredPart(new THREE.CylinderGeometry(0.062, 0.072, 0.12, 7), 0xf5f5f5, 0, 0.055, 0),
      prepColoredPart(
        new THREE.SphereGeometry(0.165, 7, 6),
        0xffffff,
        0,
        0.215,
        0,
        0,
        0,
        0,
        0.92,
        1.08,
        0.98
      ),
      prepColoredPart(new THREE.BoxGeometry(0.042, 0.055, 0.055), 0xf7f7f7, 0, 0.20, 0.158),
    ];
    const headGeo = this.trackGeo(mergeGeometries(headParts, false)!);
    for (const p of headParts) p.dispose();
    this.personHeadInst = new THREE.InstancedMesh(headGeo, humanMat, this.maxRenderedPeople);

    // 7. Male / Short Hair Cap
    const hairShortParts = [
      prepColoredPart(
        new THREE.SphereGeometry(0.172, 7, 5),
        0xffffff,
        0,
        0.275,
        -0.018,
        0,
        0,
        0,
        0.96,
        0.78,
        1.02
      ),
      prepColoredPart(new THREE.BoxGeometry(0.22, 0.11, 0.12), 0xf1f5f9, 0, 0.18, -0.105),
    ];
    const hairShortGeo = this.trackGeo(mergeGeometries(hairShortParts, false)!);
    for (const p of hairShortParts) p.dispose();
    this.personHairShortInst = new THREE.InstancedMesh(
      hairShortGeo,
      humanMat,
      this.maxRenderedPeople
    );

    // 8. Female Longer Hair / Ponytail
    const hairLongParts = [
      prepColoredPart(
        new THREE.SphereGeometry(0.174, 7, 5),
        0xffffff,
        0,
        0.275,
        -0.018,
        0,
        0,
        0,
        0.97,
        0.82,
        1.04
      ),
      prepColoredPart(new THREE.BoxGeometry(0.25, 0.26, 0.13), 0xf8fafc, 0, 0.11, -0.11),
      prepColoredPart(new THREE.BoxGeometry(0.095, 0.24, 0.095), 0xe2e8f0, 0, 0.07, -0.18, 0.24),
    ];
    const hairLongGeo = this.trackGeo(mergeGeometries(hairLongParts, false)!);
    for (const p of hairLongParts) p.dispose();
    this.personHairLongInst = new THREE.InstancedMesh(
      hairLongGeo,
      humanMat,
      this.maxRenderedPeople
    );

    // 9. Aviation Ground Crew Ear-Defender Headset + Boom Mic
    const cupLRaw = new THREE.CylinderGeometry(0.078, 0.078, 0.068, 8);
    cupLRaw.rotateZ(Math.PI * 0.5);
    const cupRRaw = new THREE.CylinderGeometry(0.078, 0.078, 0.068, 8);
    cupRRaw.rotateZ(Math.PI * 0.5);
    const headsetParts = [
      prepColoredPart(new THREE.BoxGeometry(0.36, 0.052, 0.06), 0x1e293b, 0, 0.39, 0),
      prepColoredPart(cupLRaw, 0xffffff, -0.175, 0.215, 0),
      prepColoredPart(cupRRaw, 0xffffff, 0.175, 0.215, 0),
      prepColoredPart(new THREE.BoxGeometry(0.025, 0.025, 0.18), 0x334155, 0.145, 0.155, 0.09),
    ];
    const headsetGeo = this.trackGeo(mergeGeometries(headsetParts, false)!);
    for (const p of headsetParts) p.dispose();
    this.personHeadsetInst = new THREE.InstancedMesh(
      headsetGeo,
      humanMat,
      this.maxRenderedPeople
    );

    // 10. Winter Beanie / Ski Helmet & Visor
    const winterHatParts = [
      prepColoredPart(
        new THREE.SphereGeometry(0.182, 7, 5),
        0xffffff,
        0,
        0.285,
        -0.01,
        0,
        0,
        0,
        0.99,
        0.74,
        1.03
      ),
      prepColoredPart(new THREE.BoxGeometry(0.33, 0.075, 0.34), 0x0f172a, 0, 0.24, 0.015),
    ];
    const winterHatGeo = this.trackGeo(mergeGeometries(winterHatParts, false)!);
    for (const p of winterHatParts) p.dispose();
    this.personWinterHatInst = new THREE.InstancedMesh(
      winterHatGeo,
      humanMat,
      this.maxRenderedPeople
    );

    // 11. Lifeguard Orange-Red Rescue Torpedo Buoy
    const buoyParts = [
      prepColoredPart(new THREE.BoxGeometry(0.15, 0.16, 0.68), 0xffffff, 0, 0, 0),
      prepColoredPart(new THREE.BoxGeometry(0.17, 0.045, 0.18), 0x1e293b, 0, 0.07, 0),
    ];
    const buoyGeo = this.trackGeo(mergeGeometries(buoyParts, false)!);
    for (const p of buoyParts) p.dispose();
    this.personBuoyInst = new THREE.InstancedMesh(buoyGeo, humanMat, 64);

    const allPersonInsts = [
      this.personMaleTorsoInst,
      this.personFemaleTorsoInst,
      this.personVestInst,
      this.personLegInst,
      this.personArmInst,
      this.personHeadInst,
      this.personHairShortInst,
      this.personHairLongInst,
      this.personHeadsetInst,
      this.personWinterHatInst,
      this.personBuoyInst,
    ];
    for (const inst of allPersonInsts) {
      inst.castShadow = false;
      inst.receiveShadow = false;
      inst.frustumCulled = false;
      inst.count = 0;
      inst.visible = false;
      const cap = inst.instanceMatrix.count;
      for (let s = 0; s < cap; s++) inst.setMatrixAt(s, _zeroScaleMat);
      inst.instanceMatrix.needsUpdate = true;
      this.root.add(inst);
    }

    let seed = 7919;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    const beachMaleTops = [0x0ea5e9, 0xfacc15, 0x10b981, 0xf97316, 0xf8fafc, 0x3b82f6, 0xe0ac82, 0xc6865c];
    const beachFemaleTops = [0xec4899, 0xf43f5e, 0x06b6d4, 0xfacc15, 0xa855f7, 0xf97316, 0xf8fafc, 0x14b8a6];
    const cityMaleTops = [0x1e293b, 0x334155, 0x2563eb, 0x0f766e, 0xf1f5f9, 0x475569, 0x991b1b];
    const cityFemaleTops = [0xbe123c, 0x4f46e5, 0x0284c7, 0xd97706, 0xf1f5f9, 0x0f766e, 0x7c3aed];
    const cityPantsColors = [0x1e293b, 0x334155, 0x1e3a8a, 0x475569, 0x3f3f46, 0x78716c];
    const winterParkaColors = [0xdc2626, 0x0284c7, 0xf97316, 0x1e293b, 0xeab308, 0x059669, 0xf8fafc, 0x9333ea];
    const winterHatColors = [0xe11d48, 0x0284c7, 0xf59e0b, 0x10b981, 0xf8fafc, 0x7c3aed];
    const skinTones = [0xf1c29b, 0xe0ac82, 0xc6865c, 0x8d5534, 0xf6d3b3];
    const hairTones = [0x171717, 0x3b2416, 0x6b3e26, 0xb68642, 0x8c3b20, 0x9ca3af];

    const pushPerson = (
      p: Omit<
        LivingPerson,
        | 'targetYaw'
        | 'moveSpeedNow'
        | 'stridePhase'
        | 'crouch01'
        | 'swim01'
        | 'wave01'
        | 'shield01'
        | 'marshalHold01'
        | 'inspect01'
        | 'headPitch'
        | 'headYawRel'
        | 'dwellTimer'
        | 'dwellState'
        | 'walkSign'
        | 'lastCheckX'
        | 'lastCheckZ'
        | 'stuckTimer'
        | 'avoidTimer'
        | 'avoidSign'
        | 'flybyReactTimer'
        | 'behavior'
        | 'stationYaw'
      > & { stationYaw?: number }
    ) => {
      const idx = this.people.length;
      this.people.push({
        ...p,
        stationYaw: p.stationYaw ?? p.yaw,
        behavior: 'patrol',
        targetYaw: p.yaw,
        moveSpeedNow: p.speed,
        stridePhase: p.phase,
        crouch01: 0,
        swim01: 0,
        wave01: 0,
        shield01: 0,
        marshalHold01: 0,
        inspect01: 0,
        headPitch: 0,
        headYawRel: 0,
        dwellTimer: 2.0 + rand() * 4.5,
        dwellState: 0,
        walkSign: idx % 2 === 0 ? 1 : -1,
        lastCheckX: p.x,
        lastCheckZ: p.z,
        stuckTimer: 0,
        avoidTimer: 0,
        avoidSign: idx % 2 === 0 ? 1 : -1,
        flybyReactTimer: 0,
      });
    };

    const isClearBeachActorSpot = (bx: number, bz: number): boolean => {
      if (Math.hypot(bx - BEACH_PAD_POS.x, bz - BEACH_PAD_POS.z) < 32) return false;
      if (Math.hypot(bx - LIGHTHOUSE_POS.x, bz - LIGHTHOUSE_POS.z) < 26) return false;
      if (getHighwaySample(bx, bz).dist < 17) return false;
      if (getRiverSample(bx, bz).dist < 42) return false;
      for (const bp of BEACH_PIERS) {
        if (Math.hypot(bx - bp.x1, bz - bp.z1) < 22) return false;
      }
      for (const res of RESORT_HOTELS) {
        if (Math.hypot(bx - res.x, bz - res.z) < 42) return false;
      }
      return true;
    };

    // A. Costa do Sol Sand Walkers (~155 men & women in swimwear/summer attire)
    for (let i = 0; i < 280 && this.people.length < 155; i++) {
      const ang = 0.58 + rand() * (1.46 - 0.58);
      const coastR = getIslandCoastRadius(ang);
      const rr = coastR - (14 + rand() * 108);
      const px = Math.cos(ang) * rr;
      const pz = Math.sin(ang) * rr;
      if (!isClearBeachActorSpot(px, pz)) continue;
      const py = getTerrainHeight(px, pz);
      if (py < 0.55 || py > 7.2) continue;
      const gender: 'M' | 'F' = i % 2 === 0 ? 'M' : 'F';
      const skin = skinTones[i % skinTones.length];
      const top =
        gender === 'M'
          ? beachMaleTops[i % beachMaleTops.length]
          : beachFemaleTops[i % beachFemaleTops.length];
      const moveAng = ang + Math.PI * 0.5 + (rand() - 0.5) * 0.55;
      pushPerson({
        kind: 'beach',
        gender,
        x: px,
        y: py,
        z: pz,
        yaw: moveAng,
        speed: 1.0 + rand() * 0.72,
        phase: rand() * Math.PI * 2,
        scale: gender === 'F' ? 0.91 + rand() * 0.10 : 0.96 + rand() * 0.12,
        torsoColorHex: top,
        pantsColorHex: skin,
        armColorHex: skin,
        skinColorHex: skin,
        hairColorHex: hairTones[(i + 2) % hairTones.length],
        vestColorHex: 0,
        hatColorHex: 0,
        hasHeadset: false,
        hasWinterHat: false,
        hasBuoy: false,
        anchorX: px,
        anchorZ: pz,
        dirX: Math.sin(moveAng),
        dirZ: Math.cos(moveAng),
        walkT: (rand() - 0.5) * 2,
        walkSpan: 8 + rand() * 14,
        padX: 0,
        padZ: 0,
        padRadius: 0,
        retreatX: px,
        retreatZ: pz,
        seaDirX: Math.cos(ang),
        seaDirZ: Math.sin(ang),
        rescueDrillEnabled: false,
        drillTimer: 0,
        swMinX: 0,
        swMaxX: 0,
        swMinZ: 0,
        swMaxZ: 0,
        swEdge: 0,
        swDir: 1,
        useTerrainY: true,
      });
    }

    // B. Uniformed Red Beach Lifeguards w/ Rescue Torpedo Buoys (~28 along Costa do Sol sand/shore)
    let lgAdded = 0;
    for (let i = 0; i < 64 && lgAdded < 28; i++) {
      const ang = 0.60 + (i / 63) * (1.44 - 0.60);
      const coastR = getIslandCoastRadius(ang);
      const rr = coastR - (9 + rand() * 16);
      const px = Math.cos(ang) * rr;
      const pz = Math.sin(ang) * rr;
      if (!isClearBeachActorSpot(px, pz)) continue;
      const py = getTerrainHeight(px, pz);
      if (py < 0.28 || py > 4.2) continue;
      const gender: 'M' | 'F' = lgAdded % 3 === 1 ? 'F' : 'M';
      const skin = skinTones[(lgAdded + 1) % skinTones.length];
      const tanX = -Math.sin(ang);
      const tanZ = Math.cos(ang);
      const patrolSign = lgAdded % 2 === 0 ? 1 : -1;
      pushPerson({
        kind: 'lifeguard',
        gender,
        x: px,
        y: py,
        z: pz,
        yaw: ang, // Watch ocean horizon by default
        speed: 1.25 + rand() * 0.45,
        phase: rand() * Math.PI * 2,
        scale: gender === 'F' ? 0.94 + rand() * 0.08 : 0.99 + rand() * 0.09,
        torsoColorHex: 0xdc2626, // Rescue Red top
        pantsColorHex: 0x991b1b, // Red lifeguard trunks
        armColorHex: skin,
        skinColorHex: skin,
        hairColorHex: hairTones[(lgAdded + 3) % hairTones.length],
        vestColorHex: 0xdc2626, // Lifeguard uniform badge/vest
        hatColorHex: 0,
        hasHeadset: false,
        hasWinterHat: false,
        hasBuoy: true, // Carries rescue torpedo buoy
        anchorX: px,
        anchorZ: pz,
        dirX: tanX * patrolSign,
        dirZ: tanZ * patrolSign,
        walkT: (rand() - 0.5) * 2,
        walkSpan: 9 + rand() * 9,
        padX: 0,
        padZ: 0,
        padRadius: 0,
        retreatX: px,
        retreatZ: pz,
        seaDirX: Math.cos(ang),
        seaDirZ: Math.sin(ang),
        rescueDrillEnabled: lgAdded % 7 === 1, // 4 coastal lifeguards periodically swim drills out & back
        drillTimer: 8 + (lgAdded % 7) * 9,
        swMinX: 0,
        swMaxX: 0,
        swMinZ: 0,
        swMaxZ: 0,
        swEdge: 0,
        swDir: 1,
        useTerrainY: true,
      });
      lgAdded++;
    }

    // C. Costa do Sol Shallow Shoreline Waders (~105, ankle-to-waist depth)
    let waderCount = 0;
    for (let i = 0; i < 240 && waderCount < 105; i++) {
      const ang = 0.58 + rand() * (1.46 - 0.58);
      const coastR = getIslandCoastRadius(ang);
      const rr = coastR - (1 + rand() * 14);
      const px = Math.cos(ang) * rr;
      const pz = Math.sin(ang) * rr;
      if (!isClearBeachActorSpot(px, pz)) continue;
      const py = getTerrainHeight(px, pz);
      if (py < -0.72 || py > 0.48) continue;
      const gender: 'M' | 'F' = i % 2 === 0 ? 'M' : 'F';
      const skin = skinTones[(i + 1) % skinTones.length];
      const top =
        gender === 'M'
          ? beachMaleTops[(i + 3) % beachMaleTops.length]
          : beachFemaleTops[(i + 3) % beachFemaleTops.length];
      const yaw = ang + (rand() - 0.5) * 0.8;
      pushPerson({
        kind: 'wader',
        gender,
        x: px,
        y: Math.max(py, OCEAN_LEVEL - 0.55),
        z: pz,
        yaw,
        speed: 0.55 + rand() * 0.45,
        phase: rand() * Math.PI * 2,
        scale: gender === 'F' ? 0.91 + rand() * 0.10 : 0.96 + rand() * 0.11,
        torsoColorHex: top,
        pantsColorHex: skin,
        armColorHex: skin,
        skinColorHex: skin,
        hairColorHex: hairTones[(i + 4) % hairTones.length],
        vestColorHex: 0,
        hatColorHex: 0,
        hasHeadset: false,
        hasWinterHat: false,
        hasBuoy: false,
        anchorX: px,
        anchorZ: pz,
        dirX: -Math.sin(ang),
        dirZ: Math.cos(ang),
        walkT: rand() * Math.PI * 2,
        walkSpan: 3.5 + rand() * 4.5,
        padX: 0,
        padZ: 0,
        padRadius: 0,
        retreatX: px,
        retreatZ: pz,
        seaDirX: Math.cos(ang),
        seaDirZ: Math.sin(ang),
        rescueDrillEnabled: false,
        drillTimer: 0,
        swMinX: 0,
        swMaxX: 0,
        swMinZ: 0,
        swMaxZ: 0,
        swEdge: 0,
        swDir: 1,
        useTerrainY: false,
      });
      waderCount++;
    }

    // D. Costa do Sol Boardwalk Strollers & Joggers (~135)
    let bwCount = 0;
    for (let i = 0; i < 180 && bwCount < 135; i++) {
      const ang = i < 150 ? 0.76 + (i / 149) * (1.43 - 0.76) : 0.575 + ((i - 150) / 29) * (0.65 - 0.575);
      const r = getIslandCoastRadius(ang) - 134 + (rand() - 0.5) * 3.2;
      const px = Math.cos(ang) * r;
      const pz = Math.sin(ang) * r;
      if (getRiverSample(px, pz).dist < 42 || getHighwaySample(px, pz).dist < 14) continue;
      const py = getTerrainHeight(px, pz);
      if (py < 1.1 || py > 9.6) continue;
      const gender: 'M' | 'F' = i % 2 === 0 ? 'M' : 'F';
      const skin = skinTones[(i + 2) % skinTones.length];
      const top =
        gender === 'M'
          ? beachMaleTops[(i + 2) % beachMaleTops.length]
          : beachFemaleTops[(i + 2) % beachFemaleTops.length];
      const tanX = -Math.sin(ang);
      const tanZ = Math.cos(ang);
      const dirSign = i % 2 === 0 ? 1 : -1;
      pushPerson({
        kind: 'boardwalk',
        gender,
        x: px,
        y: py + 0.22,
        z: pz,
        yaw: Math.atan2(tanX * dirSign, tanZ * dirSign),
        speed: i % 5 === 0 ? 2.4 + rand() * 0.8 : 1.2 + rand() * 0.55,
        phase: rand() * Math.PI * 2,
        scale: gender === 'F' ? 0.92 + rand() * 0.10 : 0.97 + rand() * 0.11,
        torsoColorHex: top,
        pantsColorHex: i % 3 === 0 ? skin : cityPantsColors[i % cityPantsColors.length],
        armColorHex: skin,
        skinColorHex: skin,
        hairColorHex: hairTones[(i + 1) % hairTones.length],
        vestColorHex: 0,
        hatColorHex: 0,
        hasHeadset: false,
        hasWinterHat: false,
        hasBuoy: false,
        anchorX: px,
        anchorZ: pz,
        dirX: tanX * dirSign,
        dirZ: tanZ * dirSign,
        walkT: (rand() - 0.5) * 2,
        walkSpan: 12 + rand() * 14,
        padX: 0,
        padZ: 0,
        padRadius: 0,
        retreatX: px,
        retreatZ: pz,
        seaDirX: Math.cos(ang),
        seaDirZ: Math.sin(ang),
        rescueDrillEnabled: false,
        drillTimer: 0,
        swMinX: 0,
        swMaxX: 0,
        swMinZ: 0,
        swMaxZ: 0,
        swEdge: 0,
        swDir: 1,
        useTerrainY: true,
      });
      bwCount++;
    }

    // E. Urban Sidewalk Pedestrians (~250 walking strictly on raised concrete sidewalks)
    const swRects = URBAN_BLOCK_LAYOUT.sidewalkRects;
    const swInset = 1.65;
    const sidewalkY = URBAN_ROAD_SURFACE_Y + 0.25;
    let swAdded = 0;
    for (let i = 0; i < swRects.length && swAdded < 250; i++) {
      const sr = swRects[i];
      if (sr.maxX - sr.minX < 34 || sr.maxZ - sr.minZ < 34) continue;
      let nearRb = false;
      for (const rb of URBAN_ROUNDABOUTS) {
        if (
          sr.minX < rb.x + rb.outerRadius + 2 &&
          sr.maxX > rb.x - rb.outerRadius - 2 &&
          sr.minZ < rb.z + rb.outerRadius + 2 &&
          sr.maxZ > rb.z - rb.outerRadius - 2
        ) {
          nearRb = true;
          break;
        }
      }
      if (nearRb) continue;

      const sMinX = sr.minX + swInset;
      const sMaxX = sr.maxX - swInset;
      const sMinZ = sr.minZ + swInset;
      const sMaxZ = sr.maxZ - swInset;
      const perBlock = swAdded < 175 ? 2 : 1;

      for (let p = 0; p < perBlock && swAdded < 250; p++) {
        const edge = (i + p * 2) % 4;
        const t = 0.15 + rand() * 0.7;
        let px = sMinX;
        let pz = sMinZ;
        if (edge === 0) {
          px = THREE.MathUtils.lerp(sMinX, sMaxX, t);
          pz = sMinZ;
        } else if (edge === 1) {
          px = sMaxX;
          pz = THREE.MathUtils.lerp(sMinZ, sMaxZ, t);
        } else if (edge === 2) {
          px = THREE.MathUtils.lerp(sMaxX, sMinX, t);
          pz = sMaxZ;
        } else {
          px = sMinX;
          pz = THREE.MathUtils.lerp(sMaxZ, sMinZ, t);
        }

        let blocked = false;
        for (let b = 0; b < BUILDING_SPECS.length; b++) {
          const bs = BUILDING_SPECS[b];
          if (Math.abs(px - bs.x) < bs.width * 0.5 + 1.2 && Math.abs(pz - bs.z) < bs.depth * 0.5 + 1.2) {
            blocked = true;
            break;
          }
        }
        if (blocked) continue;

        const swDir: 1 | -1 = p % 2 === 0 ? 1 : -1;
        const gender: 'M' | 'F' = (swAdded + p) % 2 === 0 ? 'M' : 'F';
        const top =
          gender === 'M'
            ? cityMaleTops[(swAdded + i) % cityMaleTops.length]
            : cityFemaleTops[(swAdded + i) % cityFemaleTops.length];
        pushPerson({
          kind: 'sidewalk',
          gender,
          x: px,
          y: sidewalkY,
          z: pz,
          yaw: 0,
          speed: 1.2 + rand() * 0.55,
          phase: rand() * Math.PI * 2,
          scale: gender === 'F' ? 0.92 + rand() * 0.10 : 0.97 + rand() * 0.11,
          torsoColorHex: top,
          pantsColorHex: cityPantsColors[swAdded % cityPantsColors.length],
          armColorHex: top,
          skinColorHex: skinTones[swAdded % skinTones.length],
          hairColorHex: hairTones[(swAdded + i) % hairTones.length],
          vestColorHex: 0,
          hatColorHex: 0,
          hasHeadset: false,
          hasWinterHat: false,
          hasBuoy: false,
          anchorX: px,
          anchorZ: pz,
          dirX: 0,
          dirZ: 1,
          walkT: 0,
          walkSpan: 0,
          padX: 0,
          padZ: 0,
          padRadius: 0,
          retreatX: px,
          retreatZ: pz,
          seaDirX: 0,
          seaDirZ: 1,
          rescueDrillEnabled: false,
          drillTimer: 0,
          swMinX: sMinX,
          swMaxX: sMaxX,
          swMinZ: sMinZ,
          swMaxZ: sMaxZ,
          swEdge: edge,
          swDir,
          useTerrainY: false,
        });
        swAdded++;
      }
    }

    // F. Urban Pocket Plazas + Grand Central Park (~115)
    const plazas = URBAN_BLOCK_LAYOUT.urbanPlazas;
    let plazaAdded = 0;
    for (let i = 0; i < plazas.length && plazaAdded < 60; i++) {
      const pl = plazas[i];
      const ang = rand() * Math.PI * 2;
      const rx = (rand() - 0.5) * Math.max(6, pl.width - 8);
      const rz = (rand() - 0.5) * Math.max(6, pl.depth - 8);
      const px = pl.x + rx;
      const pz = pl.z + rz;
      if (pl.hasFountain && Math.hypot(rx, rz) < 4.8) continue;
      const gender: 'M' | 'F' = plazaAdded % 2 === 0 ? 'M' : 'F';
      const top =
        gender === 'M'
          ? cityMaleTops[(i + 3) % cityMaleTops.length]
          : cityFemaleTops[(i + 3) % cityFemaleTops.length];
      pushPerson({
        kind: 'plaza',
        gender,
        x: px,
        y: sidewalkY,
        z: pz,
        yaw: ang,
        speed: 0.95 + rand() * 0.45,
        phase: rand() * Math.PI * 2,
        scale: gender === 'F' ? 0.92 + rand() * 0.10 : 0.97 + rand() * 0.11,
        torsoColorHex: top,
        pantsColorHex: cityPantsColors[(i + 2) % cityPantsColors.length],
        armColorHex: top,
        skinColorHex: skinTones[(i + 1) % skinTones.length],
        hairColorHex: hairTones[(i + 2) % hairTones.length],
        vestColorHex: 0,
        hatColorHex: 0,
        hasHeadset: false,
        hasWinterHat: false,
        hasBuoy: false,
        anchorX: px,
        anchorZ: pz,
        dirX: Math.sin(ang),
        dirZ: Math.cos(ang),
        walkT: (rand() - 0.5) * 2,
        walkSpan: 4.5 + rand() * 4.5,
        padX: 0,
        padZ: 0,
        padRadius: 0,
        retreatX: px,
        retreatZ: pz,
        seaDirX: 0,
        seaDirZ: 1,
        rescueDrillEnabled: false,
        drillTimer: 0,
        swMinX: 0,
        swMaxX: 0,
        swMinZ: 0,
        swMaxZ: 0,
        swEdge: 0,
        swDir: 1,
        useTerrainY: false,
      });
      plazaAdded++;
    }

    let parkAdded = 0;
    for (let i = 0; i < 120 && parkAdded < 55; i++) {
      const px = THREE.MathUtils.lerp(PARK_RECT.minX + 18, PARK_RECT.maxX - 18, rand());
      const pz = THREE.MathUtils.lerp(PARK_RECT.minZ + 18, PARK_RECT.maxZ - 18, rand());
      const pondNorm = Math.hypot(
        (px - PARK_POND_POS.x) / (PARK_POND_POS.rx + 9),
        (pz - PARK_POND_POS.z) / (PARK_POND_POS.rz + 9)
      );
      if (pondNorm < 1.0) continue;
      const ang = rand() * Math.PI * 2;
      const gender: 'M' | 'F' = parkAdded % 2 === 0 ? 'M' : 'F';
      const top =
        gender === 'M'
          ? cityMaleTops[(i + 5) % cityMaleTops.length]
          : cityFemaleTops[(i + 5) % cityFemaleTops.length];
      pushPerson({
        kind: 'park',
        gender,
        x: px,
        y: 3.22,
        z: pz,
        yaw: ang,
        speed: 1.0 + rand() * 0.55,
        phase: rand() * Math.PI * 2,
        scale: gender === 'F' ? 0.92 + rand() * 0.10 : 0.97 + rand() * 0.11,
        torsoColorHex: top,
        pantsColorHex: cityPantsColors[(i + 4) % cityPantsColors.length],
        armColorHex: top,
        skinColorHex: skinTones[(i + 2) % skinTones.length],
        hairColorHex: hairTones[(i + 3) % hairTones.length],
        vestColorHex: 0,
        hatColorHex: 0,
        hasHeadset: false,
        hasWinterHat: false,
        hasBuoy: false,
        anchorX: px,
        anchorZ: pz,
        dirX: Math.sin(ang),
        dirZ: Math.cos(ang),
        walkT: (rand() - 0.5) * 2,
        walkSpan: 8 + rand() * 12,
        padX: 0,
        padZ: 0,
        padRadius: 0,
        retreatX: px,
        retreatZ: pz,
        seaDirX: 0,
        seaDirZ: 1,
        rescueDrillEnabled: false,
        drillTimer: 0,
        swMinX: 0,
        swMaxX: 0,
        swMinZ: 0,
        swMaxZ: 0,
        swEdge: 0,
        swDir: 1,
        useTerrainY: false,
      });
      parkAdded++;
    }

    // G. Role-Separated Aviation Ground Crew (Fixed Marshallers, Hangar/Fuel Mechanics, Linear Logistics)
    let crewSerial = 0;
    const spawnCrewMember = (opts: {
      role: CrewRole;
      x: number;
      z: number;
      yaw: number;
      padX: number;
      padZ: number;
      padRadius: number;
      retreatX?: number;
      retreatZ?: number;
      dirX?: number;
      dirZ?: number;
      walkSpan?: number;
      walkT?: number;
      winterUniform?: boolean;
      baseCheck?: boolean;
    }) => {
      if (opts.baseCheck && !isClearAirbaseCrewSpot(opts.x, opts.z)) return;
      const idx = crewSerial++;
      const py = getTerrainHeight(opts.x, opts.z);
      const gender: 'M' | 'F' = idx % 3 === 1 ? 'F' : 'M';
      const vestColor =
        opts.role === 'marshaller' ? 0xf97316 : opts.role === 'logistics' ? 0xcbef24 : 0x38bdf8;
      const coverallColor = opts.winterUniform ? 0x0f172a : opts.role === 'mechanic' ? 0x334155 : 0x1e3a8a;
      pushPerson({
        kind: 'ground_crew',
        crewRole: opts.role,
        gender,
        x: opts.x,
        y: py,
        z: opts.z,
        yaw: opts.yaw,
        stationYaw: opts.yaw,
        speed: opts.role === 'logistics' ? 1.18 + (idx % 3) * 0.1 : 1.0,
        phase: rand() * Math.PI * 2,
        scale: gender === 'F' ? 0.94 + rand() * 0.06 : 0.99 + rand() * 0.08,
        torsoColorHex: coverallColor,
        pantsColorHex: 0x1e293b,
        armColorHex: coverallColor,
        skinColorHex: skinTones[idx % skinTones.length],
        hairColorHex: hairTones[(idx + 2) % hairTones.length],
        vestColorHex: vestColor,
        hatColorHex: opts.role === 'marshaller' ? 0xfacc15 : 0xf97316,
        hasHeadset: true,
        hasWinterHat: false,
        hasBuoy: false,
        anchorX: opts.x,
        anchorZ: opts.z,
        dirX: opts.dirX ?? 0,
        dirZ: opts.dirZ ?? 1,
        walkT: opts.walkT ?? 0,
        walkSpan: opts.walkSpan ?? 0,
        padX: opts.padX,
        padZ: opts.padZ,
        padRadius: opts.padRadius,
        retreatX: opts.retreatX ?? opts.x,
        retreatZ: opts.retreatZ ?? opts.z,
        seaDirX: 0,
        seaDirZ: 1,
        rescueDrillEnabled: false,
        drillTimer: 0,
        swMinX: 0,
        swMaxX: 0,
        swMinZ: 0,
        swMaxZ: 0,
        swEdge: 0,
        swDir: 1,
        useTerrainY: true,
      });
    };

    const spawnPadMarshaller = (
      padX: number,
      padZ: number,
      padRadius: number,
      postAngle: number,
      standoffR: number,
      winterUniform = false,
      baseCheck = false
    ) => {
      const mx = padX + Math.cos(postAngle) * standoffR;
      const mz = padZ + Math.sin(postAngle) * standoffR;
      const rx = padX + Math.cos(postAngle) * (standoffR + 5.5);
      const rz = padZ + Math.sin(postAngle) * (standoffR + 5.5);
      spawnCrewMember({
        role: 'marshaller',
        x: mx,
        z: mz,
        yaw: Math.atan2(padX - mx, padZ - mz),
        padX,
        padZ,
        padRadius,
        retreatX: baseCheck && !isClearAirbaseCrewSpot(rx, rz) ? mx : rx,
        retreatZ: baseCheck && !isClearAirbaseCrewSpot(rx, rz) ? mz : rz,
        winterUniform,
        baseCheck,
      });
    };

    // 1. Airbase HQ: Strictly 1 Marshaller per Active Pad/Ramp (Fixed Front Edge Post)
    spawnPadMarshaller(AIRBASE_CENTER.x, AIRBASE_CENTER.z, 14.0, 0.04, 16.0, false, true); // Main HQ Pad
    for (const wp of PARTNER_BASE_PADS) {
      // 1 Marshaller per Wingman Pad (Eli 1 Mako & Eli 2 CH-47 Chinook), facing pad from safe outer margin
      const isChinookPad = wp.partnerId === 'wingman_2';
      const postAng = isChinookPad ? Math.PI : 0.0;
      spawnPadMarshaller(
        wp.x,
        wp.z,
        isChinookPad ? 12.6 : 11.2,
        postAng,
        isChinookPad ? 15.6 : 14.2,
        false,
        true
      );
    }
    // 1 Jet Taxiway / Runway Ramp Marshaller south of taxiway mouth
    spawnCrewMember({
      role: 'marshaller',
      x: AIRBASE_CENTER.x + 44,
      z: AIRBASE_CENTER.z + 27,
      yaw: Math.PI, // Facing north toward taxiway & runway apron
      padX: AIRBASE_CENTER.x + 44,
      padZ: RUNWAY_SPEC.taxiway.z,
      padRadius: 12.0,
      retreatX: AIRBASE_CENTER.x + 44,
      retreatZ: AIRBASE_CENTER.z + 33,
      baseCheck: true,
    });

    // 2. Airbase HQ: Hangar, Fuel Depot & Equipment Mechanics (Working at Fixed Support Stations)
    // Hangar bay front maintenance techs (facing hangar doors, clear of Main Pad)
    spawnCrewMember({
      role: 'mechanic',
      x: AIRBASE_CENTER.x - 18.8,
      z: AIRBASE_CENTER.z - 14.0,
      yaw: -Math.PI * 0.5,
      padX: AIRBASE_CENTER.x,
      padZ: AIRBASE_CENTER.z,
      padRadius: 14.0,
      baseCheck: true,
    });
    spawnCrewMember({
      role: 'mechanic',
      x: AIRBASE_CENTER.x - 18.8,
      z: AIRBASE_CENTER.z - 6.0,
      yaw: -Math.PI * 0.5,
      padX: AIRBASE_CENTER.x,
      padZ: AIRBASE_CENTER.z,
      padRadius: 14.0,
      baseCheck: true,
    });
    spawnCrewMember({
      role: 'mechanic',
      x: AIRBASE_CENTER.x - 21.5,
      z: AIRBASE_CENTER.z - 26.5,
      yaw: -Math.PI * 0.5,
      padX: AIRBASE_CENTER.x,
      padZ: AIRBASE_CENTER.z,
      padRadius: 14.0,
      baseCheck: true,
    });
    // Yellow Fuel Tank technicians
    spawnCrewMember({
      role: 'mechanic',
      x: AIRBASE_CENTER.x - 21.8,
      z: AIRBASE_CENTER.z + 12.0,
      yaw: -Math.PI * 0.5,
      padX: AIRBASE_CENTER.x,
      padZ: AIRBASE_CENTER.z,
      padRadius: 14.0,
      baseCheck: true,
    });
    spawnCrewMember({
      role: 'mechanic',
      x: AIRBASE_CENTER.x - 21.8,
      z: AIRBASE_CENTER.z + 18.5,
      yaw: -Math.PI * 0.5,
      padX: AIRBASE_CENTER.x,
      padZ: AIRBASE_CENTER.z,
      padRadius: 14.0,
      baseCheck: true,
    });
    // Control Tower & Windsock support technicians
    spawnCrewMember({
      role: 'mechanic',
      x: AIRBASE_CENTER.x + 21.0,
      z: AIRBASE_CENTER.z - 14.0,
      yaw: Math.PI,
      padX: AIRBASE_CENTER.x,
      padZ: AIRBASE_CENTER.z,
      padRadius: 14.0,
      baseCheck: true,
    });
    spawnCrewMember({
      role: 'mechanic',
      x: AIRBASE_CENTER.x + 25.8,
      z: AIRBASE_CENTER.z + 32.0,
      yaw: Math.PI * 0.5,
      padX: AIRBASE_CENTER.x,
      padZ: AIRBASE_CENTER.z,
      padRadius: 14.0,
      baseCheck: true,
    });

    // 3. Airbase HQ: Logistics / Transit Staff Walking Linear Service Lanes (Never Circling Pads)
    // Lane A: North Ops–Eli 1 corridor (East-West, clear of Hangar 1 & Van 1)
    for (const wt of [-0.6, 0.7]) {
      spawnCrewMember({
        role: 'logistics',
        x: AIRBASE_CENTER.x - 12,
        z: AIRBASE_CENTER.z - 35,
        yaw: Math.PI * 0.5,
        padX: AIRBASE_CENTER.x,
        padZ: AIRBASE_CENTER.z,
        padRadius: 14.0,
        dirX: 1,
        dirZ: 0,
        walkSpan: 7.0,
        walkT: wt,
        baseCheck: true,
      });
    }
    // Lane B: Hangar-to-Fuel-Depot North-South apron path
    for (const wt of [-0.8, 0.45]) {
      spawnCrewMember({
        role: 'logistics',
        x: AIRBASE_CENTER.x - 16.8,
        z: AIRBASE_CENTER.z - 2,
        yaw: 0,
        padX: AIRBASE_CENTER.x,
        padZ: AIRBASE_CENTER.z,
        padRadius: 14.0,
        dirX: 0,
        dirZ: 1,
        walkSpan: 14.5,
        walkT: wt,
        baseCheck: true,
      });
    }
    // Lane C: South Apron Perimeter East-West service lane (clear of Fuel Truck 1 & Floor Sign)
    for (const wt of [-0.5, 0.65]) {
      spawnCrewMember({
        role: 'logistics',
        x: AIRBASE_CENTER.x + 2,
        z: AIRBASE_CENTER.z + 25.5,
        yaw: Math.PI * 0.5,
        padX: AIRBASE_CENTER.x,
        padZ: AIRBASE_CENTER.z,
        padRadius: 14.0,
        dirX: 1,
        dirZ: 0,
        walkSpan: 14.0,
        walkT: wt,
        baseCheck: true,
      });
    }
    // Lane D: East Tower-to-Taxiway North-South walkway (west of taxiway mouth & Eli 2)
    spawnCrewMember({
      role: 'logistics',
      x: AIRBASE_CENTER.x + 31.5,
      z: AIRBASE_CENTER.z - 6.0,
      yaw: 0,
      padX: AIRBASE_CENTER.x,
      padZ: AIRBASE_CENTER.z,
      padRadius: 14.0,
      dirX: 0,
      dirZ: 1,
      walkSpan: 9.0,
      walkT: 0.2,
      baseCheck: true,
    });

    // 4. Regional Auxiliary Helipads: Strictly 1 Marshaller at Outer Front Edge + Outpost Mechanics/Logistics
    spawnPadMarshaller(BEACH_PAD_POS.x, BEACH_PAD_POS.z, 11.2, 1.08, 14.5, false);
    spawnPadMarshaller(FOREST_PAD_POS.x, FOREST_PAD_POS.z, 11.2, 2.7, 14.5, false);
    spawnCrewMember({
      role: 'mechanic',
      x: FOREST_PAD_POS.x + 12.5,
      z: FOREST_PAD_POS.z - 4.0,
      yaw: Math.PI * 0.5,
      padX: FOREST_PAD_POS.x,
      padZ: FOREST_PAD_POS.z,
      padRadius: 11.2,
    });
    spawnPadMarshaller(FARM_PAD_POS.x, FARM_PAD_POS.z, 11.2, 1.2, 14.5, false);
    spawnCrewMember({
      role: 'logistics',
      x: FARM_PAD_POS.x - 16.0,
      z: FARM_PAD_POS.z - 16.0,
      yaw: 0,
      padX: FARM_PAD_POS.x,
      padZ: FARM_PAD_POS.z,
      padRadius: 11.2,
      dirX: 1,
      dirZ: 0,
      walkSpan: 8.0,
    });
    spawnPadMarshaller(DAM_PAD_X, DAM_PAD_Z, 11.0, 3.3, 14.0, false);
    spawnPadMarshaller(DESERT_PAD_POS.x, DESERT_PAD_POS.z, 11.2, 2.9, 14.5, false);
    spawnCrewMember({
      role: 'mechanic',
      x: DESERT_PAD_POS.x + 13.5,
      z: DESERT_PAD_POS.z - 2.0,
      yaw: Math.PI * 0.5,
      padX: DESERT_PAD_POS.x,
      padZ: DESERT_PAD_POS.z,
      padRadius: 11.2,
    });
    spawnPadMarshaller(SOLAR_PAD_POS.x, SOLAR_PAD_POS.z, 11.2, 3.1, 14.5, false);
    spawnPadMarshaller(SKI_BASE_POS.x, SKI_BASE_POS.z, 11.5, 0.25, 14.6, true);
    spawnCrewMember({
      role: 'mechanic',
      x: SKI_BASE_POS.x - 12.8,
      z: SKI_BASE_POS.z + 1.0,
      yaw: -Math.PI * 0.5,
      padX: SKI_BASE_POS.x,
      padZ: SKI_BASE_POS.z,
      padRadius: 11.5,
      winterUniform: true,
    });
    spawnPadMarshaller(SNOW_PLAINS_PAD_POS.x, SNOW_PLAINS_PAD_POS.z, 11.5, 0.9, 14.5, true);
    spawnPadMarshaller(SNOW_PEAK_POS.x, SNOW_PEAK_POS.z, 11.2, 1.5, 14.5, true);

    // H. Snow Biome Coherent People (~55 villagers in heavy winter parkas + knit beanies/earmuffs)
    const snowAnchors = [
      { cx: SKI_BASE_POS.x + 8, cz: SKI_BASE_POS.z + 18, rMin: 16, rMax: 52, count: 28 },
      { cx: SNOW_PLAINS_PAD_POS.x, cz: SNOW_PLAINS_PAD_POS.z, rMin: 20, rMax: 44, count: 14 },
      { cx: SNOW_PEAK_POS.x, cz: SNOW_PEAK_POS.z, rMin: 20, rMax: 35, count: 7 },
      { cx: RADAR_PEAK_POS.x, cz: RADAR_PEAK_POS.z, rMin: 14, rMax: 26, count: 6 },
    ];
    for (const sa of snowAnchors) {
      for (let i = 0; i < sa.count; i++) {
        const a = rand() * Math.PI * 2;
        const r = sa.rMin + rand() * (sa.rMax - sa.rMin);
        const px = sa.cx + Math.cos(a) * r;
        const pz = sa.cz + Math.sin(a) * r;
        const py = getTerrainHeight(px, pz);
        if (py < 18) continue;
        const walkAng = rand() * Math.PI * 2;
        const gender: 'M' | 'F' = i % 2 === 0 ? 'M' : 'F';
        const parka = winterParkaColors[i % winterParkaColors.length];
        pushPerson({
          kind: 'snow_village',
          gender,
          x: px,
          y: py,
          z: pz,
          yaw: walkAng,
          speed: 0.9 + rand() * 0.45,
          phase: rand() * Math.PI * 2,
          scale: gender === 'F' ? 0.94 + rand() * 0.09 : 0.99 + rand() * 0.11,
          torsoColorHex: parka,
          pantsColorHex: 0x0f172a,
          armColorHex: parka,
          skinColorHex: skinTones[i % skinTones.length],
          hairColorHex: hairTones[(i + 2) % hairTones.length],
          vestColorHex: 0,
          hatColorHex: winterHatColors[i % winterHatColors.length],
          hasHeadset: false,
          hasWinterHat: true,
          hasBuoy: false,
          anchorX: px,
          anchorZ: pz,
          dirX: Math.sin(walkAng),
          dirZ: Math.cos(walkAng),
          walkT: (rand() - 0.5) * 2,
          walkSpan: 5 + rand() * 8,
          padX: 0,
          padZ: 0,
          padRadius: 0,
          retreatX: px,
          retreatZ: pz,
          seaDirX: 0,
          seaDirZ: 1,
          rescueDrillEnabled: false,
          drillTimer: 0,
          swMinX: 0,
          swMaxX: 0,
          swMinZ: 0,
          swMaxZ: 0,
          swEdge: 0,
          swDir: 1,
          useTerrainY: true,
        });
      }
    }

    // Active Alpine Slalom Skiers gliding from SNOW_PEAK_POS down to SKI_BASE_POS (~40)
    const runDx = SKI_BASE_POS.x - SNOW_PEAK_POS.x;
    const runDz = SKI_BASE_POS.z - SNOW_PEAK_POS.z;
    const runLen = Math.hypot(runDx, runDz) || 1;
    const runNx = -runDz / runLen;
    const runNz = runDx / runLen;
    for (let i = 0; i < 40; i++) {
      const t = 0.08 + (i / 39) * 0.84;
      const laneOffset = i % 2 === 0 ? 42 : -44;
      const sway = Math.sin(t * Math.PI * 9 + i) * 14;
      const sx = THREE.MathUtils.lerp(SNOW_PEAK_POS.x, SKI_BASE_POS.x, t) + runNx * (laneOffset + sway);
      const sz = THREE.MathUtils.lerp(SNOW_PEAK_POS.z, SKI_BASE_POS.z, t) + runNz * (laneOffset + sway);
      const sy = getTerrainHeight(sx, sz);
      const gender: 'M' | 'F' = i % 2 === 0 ? 'M' : 'F';
      const parka = winterParkaColors[i % winterParkaColors.length];
      pushPerson({
        kind: 'skier',
        gender,
        x: sx,
        y: sy,
        z: sz,
        yaw: Math.atan2(runDx, runDz),
        speed: 14 + rand() * 7,
        phase: i * 1.37,
        scale: gender === 'F' ? 0.95 + rand() * 0.08 : 1.0 + rand() * 0.1,
        torsoColorHex: parka,
        pantsColorHex: 0x0f172a,
        armColorHex: parka,
        skinColorHex: skinTones[(i + 1) % skinTones.length],
        hairColorHex: 0x171717,
        vestColorHex: 0,
        hatColorHex: 0x1e293b, // Ski helmet + goggles rim
        hasHeadset: false,
        hasWinterHat: true,
        hasBuoy: false,
        anchorX: laneOffset,
        anchorZ: 0,
        dirX: runNx,
        dirZ: runNz,
        walkT: t,
        walkSpan: runLen,
        padX: 0,
        padZ: 0,
        padRadius: 0,
        retreatX: sx,
        retreatZ: sz,
        seaDirX: 0,
        seaDirZ: 1,
        rescueDrillEnabled: false,
        drillTimer: 0,
        swMinX: 0,
        swMaxX: 0,
        swMinZ: 0,
        swMaxZ: 0,
        swEdge: 0,
        swDir: 1,
        useTerrainY: true,
      });
    }
  }

  private initAnimals(): void {
    // 1. Herbivore / Cervid Composite Silhouette (Deer, Tapir, Farm Cattle/Horses, Snow Caribou) — grounded at y=0
    const herbParts = [
      prepColoredPart(new THREE.BoxGeometry(0.62, 0.56, 1.48), 0xffffff, 0, 0.88, 0), // torso
      prepColoredPart(new THREE.BoxGeometry(0.32, 0.52, 0.34), 0xf8fafc, 0, 1.24, 0.64, 0.34), // neck
      prepColoredPart(new THREE.BoxGeometry(0.30, 0.28, 0.46), 0xf1f5f9, 0, 1.48, 0.84), // head
      prepColoredPart(new THREE.BoxGeometry(0.08, 0.22, 0.08), 0xd4c4b0, -0.14, 1.66, 0.72, 0, 0, 0.2), // ear/antler L
      prepColoredPart(new THREE.BoxGeometry(0.08, 0.22, 0.08), 0xd4c4b0, 0.14, 1.66, 0.72, 0, 0, -0.2), // ear/antler R
      prepColoredPart(new THREE.BoxGeometry(0.14, 0.62, 0.14), 0xd1d5db, -0.21, 0.31, 0.52), // FL leg
      prepColoredPart(new THREE.BoxGeometry(0.14, 0.62, 0.14), 0xd1d5db, 0.21, 0.31, 0.52), // FR leg
      prepColoredPart(new THREE.BoxGeometry(0.15, 0.62, 0.15), 0xd1d5db, -0.21, 0.31, -0.52), // BL leg
      prepColoredPart(new THREE.BoxGeometry(0.15, 0.62, 0.15), 0xd1d5db, 0.21, 0.31, -0.52), // BR leg
      prepColoredPart(new THREE.BoxGeometry(0.12, 0.24, 0.14), 0xe2e8f0, 0, 0.94, -0.78, -0.4), // tail
    ];
    const herbGeo = this.trackGeo(mergeGeometries(herbParts, false)!);
    for (const p of herbParts) p.dispose();
    const animalMat = this.trackMat(new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true }));
    this.animalHerbInst = new THREE.InstancedMesh(herbGeo, animalMat, this.maxRenderedAnimals);

    // 2. Predator / Stout Quadruped Silhouette (Arctic Wolf, Polar Bear, Forest Jaguar) — grounded at y=0
    const predParts = [
      prepColoredPart(new THREE.BoxGeometry(0.68, 0.58, 1.42), 0xffffff, 0, 0.72, 0), // stout torso
      prepColoredPart(new THREE.BoxGeometry(0.46, 0.42, 0.48), 0xf8fafc, 0, 0.86, 0.80), // head
      prepColoredPart(new THREE.BoxGeometry(0.26, 0.22, 0.28), 0xe2e8f0, 0, 0.78, 1.06), // muzzle
      prepColoredPart(new THREE.BoxGeometry(0.10, 0.14, 0.08), 0xe2e8f0, -0.16, 1.11, 0.74), // ear L
      prepColoredPart(new THREE.BoxGeometry(0.10, 0.14, 0.08), 0xe2e8f0, 0.16, 1.11, 0.74), // ear R
      prepColoredPart(new THREE.BoxGeometry(0.18, 0.46, 0.18), 0xe5e7eb, -0.22, 0.23, 0.48), // FL
      prepColoredPart(new THREE.BoxGeometry(0.18, 0.46, 0.18), 0xe5e7eb, 0.22, 0.23, 0.48), // FR
      prepColoredPart(new THREE.BoxGeometry(0.18, 0.46, 0.18), 0xe5e7eb, -0.22, 0.23, -0.48), // BL
      prepColoredPart(new THREE.BoxGeometry(0.18, 0.46, 0.18), 0xe5e7eb, 0.22, 0.23, -0.48), // BR
      prepColoredPart(new THREE.BoxGeometry(0.14, 0.14, 0.36), 0xe5e7eb, 0, 0.76, -0.82, -0.35), // tail
    ];
    const predGeo = this.trackGeo(mergeGeometries(predParts, false)!);
    for (const p of predParts) p.dispose();
    this.animalPredInst = new THREE.InstancedMesh(predGeo, animalMat, 60);

    for (const inst of [this.animalHerbInst, this.animalPredInst]) {
      inst.castShadow = false;
      inst.receiveShadow = false;
      inst.frustumCulled = false;
      inst.count = 0;
      inst.visible = false;
      const cap = inst.instanceMatrix.count;
      for (let s = 0; s < cap; s++) inst.setMatrixAt(s, _zeroScaleMat);
      inst.instanceMatrix.needsUpdate = true;
    }
    this.root.add(this.animalHerbInst, this.animalPredInst);

    let seed = 13579;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    const isGentleDryGround = (x: number, z: number, minY: number, maxY: number, maxSlope: number): number | null => {
      const dist = Math.hypot(x, z);
      if (dist > getIslandCoastRadius(Math.atan2(z, x)) - 85) return null;
      if (getLakeDistanceFactor(x, z) < 1.15) return null;
      const rs = getRiverSample(x, z);
      if (rs.dist < rs.halfWidth + 10) return null;
      if (getHighwaySample(x, z).dist < 22) return null;
      const h0 = getTerrainHeight(x, z);
      if (h0 < minY || h0 > maxY) return null;
      const hx = Math.abs(getTerrainHeight(x + 4, z) - getTerrainHeight(x - 4, z));
      const hz = Math.abs(getTerrainHeight(x, z + 4) - getTerrainHeight(x, z - 4));
      if (hx > maxSlope || hz > maxSlope) return null;
      return h0;
    };

    // A. Amazon Forest & Natural Meadow Fauna (~145 herbivores: deer & tapirs + 18 jaguars)
    const deerColors = [0xb47b44, 0x9b6432, 0xc98f55, 0x7a4b2a];
    const tapirColors = [0x5c493e, 0x4a3b33, 0x6b5344];
    let forestAdded = 0;
    for (let i = 0; i < 650 && forestAdded < 145; i++) {
      let ax: number;
      let az: number;
      if (i < 220) {
        const hill = FOREST_HILLS[i % FOREST_HILLS.length];
        const a = rand() * Math.PI * 2;
        const r = (0.25 + rand() * 0.85) * hill.r;
        ax = hill.x + Math.cos(a) * r;
        az = hill.z + Math.sin(a) * r;
      } else {
        const a = rand() * Math.PI * 2;
        const r = Math.sqrt(rand());
        ax = FOREST_REGION.x + Math.cos(a) * FOREST_REGION.rx * r * 0.96;
        az = FOREST_REGION.z + Math.sin(a) * FOREST_REGION.rz * r * 0.96;
      }
      if (getForestWeight(ax, az) < 0.25 || getFarmWeight(ax, az) > 0.15) continue;
      const ay = isGentleDryGround(ax, az, 4.5, 165, 3.3);
      if (ay === null) continue;
      const isTapir = i % 3 === 0;
      const yaw = rand() * Math.PI * 2;
      this.animals.push({
        species: isTapir ? 'tapir' : 'deer',
        meshKind: 'herb',
        x: ax,
        y: ay,
        z: az,
        yaw,
        speed: isTapir ? 1.45 + rand() * 0.7 : 2.1 + rand() * 1.1,
        phase: rand() * Math.PI * 2,
        scale: isTapir ? 0.88 + rand() * 0.16 : 0.92 + rand() * 0.2,
        colorHex: isTapir ? tapirColors[forestAdded % tapirColors.length] : deerColors[forestAdded % deerColors.length],
        anchorX: ax,
        anchorZ: az,
        wanderR: 18 + rand() * 24,
        turnTimer: 2 + rand() * 4,
      });
      forestAdded++;
    }
    let jagAdded = 0;
    for (let i = 0; i < 140 && jagAdded < 18; i++) {
      const a = rand() * Math.PI * 2;
      const r = Math.sqrt(rand());
      const ax = FOREST_REGION.x + Math.cos(a) * FOREST_REGION.rx * r * 0.9;
      const az = FOREST_REGION.z + Math.sin(a) * FOREST_REGION.rz * r * 0.9;
      if (getForestWeight(ax, az) < 0.35) continue;
      const ay = isGentleDryGround(ax, az, 6, 150, 3.0);
      if (ay === null) continue;
      this.animals.push({
        species: 'jaguar',
        meshKind: 'pred',
        x: ax,
        y: ay,
        z: az,
        yaw: rand() * Math.PI * 2,
        speed: 2.3 + rand() * 0.9,
        phase: rand() * Math.PI * 2,
        scale: 0.92 + rand() * 0.16,
        colorHex: 0xd99b26,
        anchorX: ax,
        anchorZ: az,
        wanderR: 22 + rand() * 24,
        turnTimer: 2 + rand() * 4,
      });
      jagAdded++;
    }

    // B. Farm Valley Pastures (~56 cattle & horses grazing peacefully around Fazenda Vale Verde)
    const farmColors = [0xf8fafc, 0x7c4a27, 0xa86c3a, 0x3b2a22, 0xc9a075];
    let farmAdded = 0;
    for (let i = 0; i < 220 && farmAdded < 56; i++) {
      const ang = rand() * Math.PI * 2;
      const r = 0.2 + rand() * 0.68;
      const fx = FARM_REGION.x + Math.cos(ang) * FARM_REGION.rx * r;
      const fz = FARM_REGION.z + Math.sin(ang) * FARM_REGION.rz * r;
      // Avoid central barn/pad structures immediately around (FARM_REGION.x, FARM_REGION.z)
      if (Math.hypot(fx - FARM_REGION.x, fz - FARM_REGION.z) < 85) continue;
      const fy = isGentleDryGround(fx, fz, 8, 22, 2.2);
      if (fy === null) continue;
      const isHorse = i % 4 === 0;
      this.animals.push({
        species: isHorse ? 'horse' : 'cow',
        meshKind: 'herb',
        x: fx,
        y: fy,
        z: fz,
        yaw: rand() * Math.PI * 2,
        speed: isHorse ? 1.8 + rand() * 0.9 : 0.75 + rand() * 0.45,
        phase: rand() * Math.PI * 2,
        scale: isHorse ? 1.18 + rand() * 0.14 : 1.05 + rand() * 0.16,
        colorHex: farmColors[farmAdded % farmColors.length],
        anchorX: fx,
        anchorZ: fz,
        wanderR: 16 + rand() * 22,
        turnTimer: 3 + rand() * 5,
      });
      farmAdded++;
    }

    // C. Snow Biome Fauna (~65 Caribou/Reindeer + 24 Arctic Wolves + 18 Polar Bears on gentle snow plains)
    const caribouColors = [0xc2b29f, 0xa99987, 0xd4c7b4, 0x8c7d6e];
    let snowHerbAdded = 0;
    for (let i = 0; i < 480 && snowHerbAdded < 65; i++) {
      const sx = SNOW_REGION.x + (rand() - 0.5) * SNOW_REGION.rx * 1.48;
      const sz = SNOW_REGION.z + 2550 + (rand() - 0.5) * 3200;
      if (getSnowWeight(sx, sz) < 0.34) continue;
      if (Math.hypot(sx - SKI_BASE_POS.x, sz - SKI_BASE_POS.z) < 98) continue;
      if (Math.hypot(sx - SNOW_PLAINS_PAD_POS.x, sz - SNOW_PLAINS_PAD_POS.z) < 62) continue;
      const sy = isGentleDryGround(sx, sz, 18, 120, 2.8);
      if (sy === null) continue;
      this.animals.push({
        species: 'caribou',
        meshKind: 'herb',
        x: sx,
        y: sy,
        z: sz,
        yaw: rand() * Math.PI * 2,
        speed: 1.65 + rand() * 0.85,
        phase: rand() * Math.PI * 2,
        scale: 1.02 + rand() * 0.18,
        colorHex: caribouColors[snowHerbAdded % caribouColors.length],
        anchorX: sx,
        anchorZ: sz,
        wanderR: 20 + rand() * 26,
        turnTimer: 2.5 + rand() * 4.5,
      });
      snowHerbAdded++;
    }

    let snowPredAdded = 0;
    for (let i = 0; i < 320 && snowPredAdded < 42; i++) {
      const sx = SNOW_REGION.x + (rand() - 0.5) * SNOW_REGION.rx * 1.44;
      const sz = SNOW_REGION.z + 2450 + (rand() - 0.5) * 3400;
      if (getSnowWeight(sx, sz) < 0.35) continue;
      if (Math.hypot(sx - SKI_BASE_POS.x, sz - SKI_BASE_POS.z) < 110) continue;
      if (Math.hypot(sx - SNOW_PLAINS_PAD_POS.x, sz - SNOW_PLAINS_PAD_POS.z) < 70) continue;
      const sy = isGentleDryGround(sx, sz, 18, 108, 2.7);
      if (sy === null) continue;
      const isBear = snowPredAdded < 18;
      this.animals.push({
        species: isBear ? 'bear' : 'wolf',
        meshKind: 'pred',
        x: sx,
        y: sy,
        z: sz,
        yaw: rand() * Math.PI * 2,
        speed: isBear ? 1.35 + rand() * 0.55 : 2.25 + rand() * 0.9,
        phase: rand() * Math.PI * 2,
        scale: isBear ? 1.34 + rand() * 0.22 : 0.88 + rand() * 0.14,
        colorHex: isBear ? 0xf8fafc : i % 2 === 0 ? 0x94a3b8 : 0xcbd5e1,
        anchorX: sx,
        anchorZ: sz,
        wanderR: 20 + rand() * 26,
        turnTimer: 2 + rand() * 4,
      });
      snowPredAdded++;
    }
  }

  private initFish(): void {
    // Streamlined fusiform fish + tail fin + dorsal fin (+Z forward)
    const fishParts = [
      prepColoredPart(new THREE.ConeGeometry(0.18, 0.72, 6), 0xffffff, 0, 0, 0.16, Math.PI * 0.5),
      prepColoredPart(new THREE.ConeGeometry(0.18, 0.42, 6), 0xf1f5f9, 0, 0, -0.34, -Math.PI * 0.5),
      prepColoredPart(new THREE.BoxGeometry(0.05, 0.34, 0.28), 0xe2e8f0, 0, 0, -0.62, 0, 0, 0),
      prepColoredPart(new THREE.BoxGeometry(0.04, 0.18, 0.26), 0xe2e8f0, 0, 0.16, -0.05),
    ];
    const fishGeo = this.trackGeo(mergeGeometries(fishParts, false)!);
    for (const p of fishParts) p.dispose();
    const fishMat = this.trackMat(new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true }));
    this.fishInst = new THREE.InstancedMesh(fishGeo, fishMat, this.maxRenderedFish);
    this.fishInst.castShadow = false;
    this.fishInst.receiveShadow = false;
    this.fishInst.frustumCulled = false;
    this.fishInst.count = 0;
    this.fishInst.visible = false;
    for (let s = 0; s < this.maxRenderedFish; s++) this.fishInst.setMatrixAt(s, _zeroScaleMat);
    this.fishInst.instanceMatrix.needsUpdate = true;
    this.root.add(this.fishInst);

    let seed = 99371;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    const reefPalette = [0x38bdf8, 0xfacc15, 0xf97316, 0x2dd4bf, 0xe2e8f0, 0xfb7185];
    const riverPalette = [0x94a3b8, 0xcbd5e1, 0x34d399, 0x60a5fa, 0xfde047];
    const koiPalette = [0xf97316, 0xef4444, 0xfacc15, 0xf8fafc, 0xfb923c];

    // 1. Ocean Coastal Reefs, Piers & Oil Rigs (~220 in schools where bed < -1.1m)
    const addOceanSchool = (cx: number, cz: number, count: number, rx: number, rz: number, depthMin: number, depthMax: number, scaleMin: number, scaleMax: number) => {
      for (let k = 0; k < count; k++) {
        const a = rand() * Math.PI * 2;
        const bed = getTerrainHeight(cx, cz);
        const depth = Math.min(Math.max(0.45, -(bed + 0.35)), depthMin + rand() * (depthMax - depthMin));
        this.fishList.push({
          waterKind: 'ocean',
          centerX: cx,
          centerZ: cz,
          radiusX: rx * (0.45 + rand() * 0.55),
          radiusZ: rz * (0.45 + rand() * 0.55),
          baseY: OCEAN_LEVEL,
          depthOffset: depth,
          angle: a,
          angularSpeed: (k % 2 === 0 ? 1 : -1) * (0.38 + rand() * 0.32),
          phase: rand() * Math.PI * 2,
          scale: scaleMin + rand() * (scaleMax - scaleMin),
          colorHex: reefPalette[(this.fishList.length + k) % reefPalette.length],
          x: cx + Math.cos(a) * rx * 0.5,
          y: OCEAN_LEVEL - depth,
          z: cz + Math.sin(a) * rz * 0.5,
          yaw: 0,
          segAx: 0,
          segAz: 0,
          segBx: 0,
          segBz: 0,
          riverT: 0,
          riverDir: 1,
          riverSpeedT: 0,
        });
      }
    };

    // Costa do Sol shallow reef schools (just offshore where water is 1.2m..5.5m deep)
    for (let s = 0; s < 16; s++) {
      const ang = 0.57 + (s / 15) * (1.46 - 0.57);
      const coastR = getIslandCoastRadius(ang);
      for (let offset = 16; offset <= 110; offset += 16) {
        const sx = Math.cos(ang) * (coastR + offset);
        const sz = Math.sin(ang) * (coastR + offset);
        const bed = getTerrainHeight(sx, sz);
        if (bed < -1.15 && bed > -7.5) {
          addOceanSchool(sx, sz, 8, 9, 9, 0.32, 0.95, 0.85, 1.35);
          break;
        }
      }
    }
    // Beach piers & West Harbor Quay schools
    for (const bp of BEACH_PIERS) {
      addOceanSchool(bp.x2, bp.z2, 14, 14, 14, 0.35, 1.2, 0.95, 1.45);
    }
    addOceanSchool(PORT_QUAY_POS.x - 52, PORT_QUAY_POS.z - 80, 12, 16, 16, 0.4, 1.4, 0.95, 1.4);
    addOceanSchool(PORT_QUAY_POS.x - 58, PORT_QUAY_POS.z + 95, 12, 16, 16, 0.4, 1.4, 0.95, 1.4);
    // Oil Rig Reef Schools
    for (const rig of OIL_RIGS) {
      addOceanSchool(rig.x + 26, rig.z + 18, 12, 16, 16, 0.45, 1.6, 1.1, 1.65);
    }

    // 2. Reservoir Lake Schools (~96)
    for (let s = 0; s < 12; s++) {
      const a = (s / 12) * Math.PI * 2 + 0.25;
      const distFrac = 0.28 + (s % 3) * 0.22;
      const lx = LAKE_CENTER_X + Math.cos(a) * LAKE_RADIUS_X * distFrac;
      const lz = LAKE_CENTER_Z + Math.sin(a) * LAKE_RADIUS_Z * distFrac;
      if (getLakeDistanceFactor(lx, lz) > 0.82) continue;
      for (let k = 0; k < 8; k++) {
        const fa = rand() * Math.PI * 2;
        const depth = 0.32 + rand() * 0.95;
        this.fishList.push({
          waterKind: 'lake',
          centerX: lx,
          centerZ: lz,
          radiusX: 10 + rand() * 12,
          radiusZ: 10 + rand() * 12,
          baseY: LAKE_WATER_LEVEL,
          depthOffset: depth,
          angle: fa,
          angularSpeed: (s % 2 === 0 ? 1 : -1) * (0.35 + rand() * 0.3),
          phase: rand() * Math.PI * 2,
          scale: 0.9 + rand() * 0.45,
          colorHex: riverPalette[(s + k) % riverPalette.length],
          x: lx,
          y: LAKE_WATER_LEVEL - depth,
          z: lz,
          yaw: 0,
          segAx: 0,
          segAz: 0,
          segBx: 0,
          segBz: 0,
          riverT: 0,
          riverDir: 1,
          riverSpeedT: 0,
        });
      }
    }

    // 3. Amazon River Fish Schools (~110 swimming cleanly inside carved river channels!)
    for (const rev of FOREST_RIVERS) {
      const pts = rev.points;
      const step = Math.max(2, Math.floor((pts.length - 3) / 10));
      for (let idx = 2; idx < pts.length - 3; idx += step) {
        const pA = pts[idx];
        const pB = pts[idx + 2];
        const dx = pB.x - pA.x;
        const dz = pB.z - pA.z;
        const segLen = Math.hypot(dx, dz) || 1;
        const nx = -dz / segLen;
        const nz = dx / segLen;
        const waterY = Math.max(OCEAN_LEVEL, (pA.waterY + pB.waterY) * 0.5);
        for (let k = 0; k < 6; k++) {
          const lat = (rand() - 0.5) * rev.width * 0.42;
          const depth = 0.28 + rand() * 0.85;
          const t0 = rand();
          const ax = pA.x + nx * lat;
          const az = pA.z + nz * lat;
          const bx = pB.x + nx * lat;
          const bz = pB.z + nz * lat;
          this.fishList.push({
            waterKind: 'river',
            centerX: ax,
            centerZ: az,
            radiusX: 0,
            radiusZ: 0,
            baseY: waterY,
            depthOffset: depth,
            angle: 0,
            angularSpeed: 0,
            phase: rand() * Math.PI * 2,
            scale: 0.85 + rand() * 0.42,
            colorHex: riverPalette[(idx + k) % riverPalette.length],
            x: THREE.MathUtils.lerp(ax, bx, t0),
            y: waterY - depth,
            z: THREE.MathUtils.lerp(az, bz, t0),
            yaw: Math.atan2(bx - ax, bz - az),
            segAx: ax,
            segAz: az,
            segBx: bx,
            segBz: bz,
            riverT: t0,
            riverDir: k % 2 === 0 ? 1 : -1,
            riverSpeedT: (2.2 + rand() * 1.6) / segLen,
          });
        }
      }
    }

    // 4. Grand Central Park Pond Koi Fish (~36 swimming just below pondWater surface at 3.52m)
    for (let s = 0; s < 6; s++) {
      const a = (s / 6) * Math.PI * 2 + 0.4;
      const cx = PARK_POND_POS.x + Math.cos(a) * PARK_POND_POS.rx * 0.45;
      const cz = PARK_POND_POS.z + Math.sin(a) * PARK_POND_POS.rz * 0.45;
      for (let k = 0; k < 6; k++) {
        const fa = rand() * Math.PI * 2;
        const depth = 0.16 + rand() * 0.22;
        this.fishList.push({
          waterKind: 'pond',
          centerX: cx,
          centerZ: cz,
          radiusX: 8 + rand() * 8,
          radiusZ: 8 + rand() * 8,
          baseY: 3.50,
          depthOffset: depth,
          angle: fa,
          angularSpeed: (s % 2 === 0 ? 1 : -1) * (0.42 + rand() * 0.35),
          phase: rand() * Math.PI * 2,
          scale: 0.78 + rand() * 0.32,
          colorHex: koiPalette[(s + k) % koiPalette.length],
          x: cx,
          y: 3.50 - depth,
          z: cz,
          yaw: 0,
          segAx: 0,
          segAz: 0,
          segBx: 0,
          segBz: 0,
          riverT: 0,
          riverDir: 1,
          riverSpeedT: 0,
        });
      }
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
    const cullDistSqMax = this.fullWorldMode
      ? Infinity
      : this.maxCarCullDist * this.maxCarCullDist;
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

      if (!this.fullWorldMode && cameraFrustum) {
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
    rawDt: number,
    nightFactor: number,
    duskFactor: number,
    weather: WeatherMode,
    cameraPos?: THREE.Vector3,
    cameraFrustum?: THREE.Frustum,
    dynamicCtx?: LivingWorldDynamicContext
  ): void {
    const dt = Number.isFinite(rawDt) ? Math.min(Math.max(rawDt, 0.001), 0.05) : 0.016;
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
      if (!this.fullWorldMode && cameraFrustum) {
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

      // Wake plane (only within 680m unless fullWorldMode is active)
      if (this.fullWorldMode || !cameraPos || shipDistSq < 680 * 680) {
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
        _tmpColor.setHex(g.bodyColorHex);
        this.gullBodyInst.setColorAt(gullVisIdx, _tmpColor);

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
        _tmpColor.setHex(g.wingColorHex);
        this.gullWingInst.setColorAt(gullVisIdx * 2, _tmpColor);

        // Right wing (-X, mirrored via rotation.y = PI so +X geometry extends along -X)
        _childDummy.position.set(-0.14, 0.06, 0.05);
        _childDummy.rotation.set(0, Math.PI, flap);
        _childDummy.scale.set(1, 1, 1);
        _childDummy.updateMatrix();
        _wingMat.multiplyMatrices(_gullMat, _childDummy.matrix);
        this.gullWingInst.setMatrixAt(gullVisIdx * 2 + 1, _wingMat);
        this.gullWingInst.setColorAt(gullVisIdx * 2 + 1, _tmpColor);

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
      if (this.gullBodyInst.instanceColor) this.gullBodyInst.instanceColor.needsUpdate = true;
      this.gullWingInst.instanceMatrix.needsUpdate = true;
      if (this.gullWingInst.instanceColor) this.gullWingInst.instanceColor.needsUpdate = true;
    }

    // 5. Update & Distance-Cull People, Animals & Underwater Fish (Zero GC)
    this.updatePeople(elapsed, dt, cameraPos, cameraFrustum, dynamicCtx);
    this.updateAnimals(elapsed, dt, cameraPos, cameraFrustum);
    this.updateFish(elapsed, dt, cameraPos, cameraFrustum);
  }

  private updatePeople(
    elapsed: number,
    dt: number,
    cameraPos?: THREE.Vector3,
    cameraFrustum?: THREE.Frustum,
    dynamicCtx?: LivingWorldDynamicContext
  ): void {
    const cullDistSqMax = this.maxPersonCullDist * this.maxPersonCullDist;
    const terrainSampleSqMax = 320 * 320;
    const maxSlots = this.maxRenderedPeople;
    let nearCount = 0;

    // Populate zero-GC active aircraft snapshot pool (Player + Wingman 1 + Wingman 2)
    let aircraftCount = 0;
    if (dynamicCtx?.player) {
      const dst = _aircraftPool[aircraftCount++];
      const src = dynamicCtx.player;
      dst.x = src.x;
      dst.y = src.y;
      dst.z = src.z;
      dst.vy = src.vy;
      dst.speed = src.speed;
      dst.rotorRpm = src.rotorRpm;
      dst.engineStatus = src.engineStatus;
      dst.isJet = src.isJet;
    }
    if (dynamicCtx?.partners) {
      for (let k = 0; k < dynamicCtx.partners.length && aircraftCount < _aircraftPool.length; k++) {
        const src = dynamicCtx.partners[k];
        const dst = _aircraftPool[aircraftCount++];
        dst.x = src.x;
        dst.y = src.y;
        dst.z = src.z;
        dst.vy = src.vy;
        dst.speed = src.speed;
        dst.rotorRpm = src.rotorRpm;
        dst.engineStatus = src.engineStatus;
        dst.isJet = src.isJet;
      }
    }

    const seaRescueActive = Boolean(dynamicCtx?.waterRescue?.active);
    const seaRescueX = dynamicCtx?.waterRescue?.x ?? 0;
    const seaRescueZ = dynamicCtx?.waterRescue?.z ?? 0;

    const postureBlend = 1 - Math.exp(-6.5 * dt);
    const yawBlend = 1 - Math.exp(-7.5 * dt);

    for (let i = 0; i < this.people.length; i++) {
      const p = this.people[i];
      const preX = p.x;
      const preZ = p.z;
      if (p.avoidTimer > 0) p.avoidTimer = Math.max(0, p.avoidTimer - dt);

      let desiredBehavior: PersonBehavior = 'patrol';
      let targetX = p.anchorX;
      let targetZ = p.anchorZ;
      let lookTargetX = p.x + Math.sin(p.yaw);
      let lookTargetZ = p.z + Math.cos(p.yaw);
      let desiredHeadPitch = 0;
      let desiredHeadYawRel = Math.sin(elapsed * 0.65 + p.phase) * 0.14;
      let desiredCrouch = 0;
      let desiredWave = 0;
      let desiredShield = 0;
      let desiredMarshalHold = 0;
      let desiredInspect = 0;
      let desiredMoveSpeed = p.speed;
      let swimMode = false;

      // Determine closest aircraft near this NPC (Zero-GC linear scan over 1..3 aircraft)
      let nearAcIdx = -1;
      let nearAcDistHoriz = 9999;
      let nearAcAgl = 999;
      for (let a = 0; a < aircraftCount; a++) {
        const ac = _aircraftPool[a];
        const dx = ac.x - p.x;
        const dz = ac.z - p.z;
        const dH = Math.hypot(dx, dz);
        if (dH < 170 && dH < nearAcDistHoriz) {
          nearAcDistHoriz = dH;
          nearAcIdx = a;
          nearAcAgl = Math.max(0, ac.y - p.y);
        }
      }

      if (p.kind === 'ground_crew') {
        const role = p.crewRole ?? 'mechanic';
        const inHqBase = isInsideAirbaseZone(p.anchorX, p.anchorZ);
        const tryCrewStep = (sx: number, sz: number, stepLen: number): boolean => {
          const dirLen = Math.hypot(sx, sz);
          if (dirLen < 1e-4) return false;
          const ux = sx / dirLen;
          const uz = sz / dirLen;
          // Primary direction, or tangential steering around rotor/obstacles when avoidTimer > 0
          const tx = -uz * p.avoidSign;
          const tz = ux * p.avoidSign;
          const angleCount = p.avoidTimer > 0 ? 5 : 4;
          for (let k = 0; k < angleCount; k++) {
            let cxDir = ux;
            let czDir = uz;
            if (p.avoidTimer > 0) {
              if (k === 0) {
                cxDir = ux * 0.45 + tx * 0.89;
                czDir = uz * 0.45 + tz * 0.89;
              } else if (k === 1) {
                cxDir = tx;
                czDir = tz;
              } else if (k === 2) {
                cxDir = ux;
                czDir = uz;
              } else if (k === 3) {
                cxDir = ux * 0.45 - tx * 0.89;
                czDir = uz * 0.45 - tz * 0.89;
              } else {
                cxDir = -tx;
                czDir = -tz;
              }
            } else {
              if (k === 1) {
                cxDir = ux * 0.55 + tx * 0.83;
                czDir = uz * 0.55 + tz * 0.83;
              } else if (k === 2) {
                cxDir = ux * 0.55 - tx * 0.83;
                czDir = uz * 0.55 - tz * 0.83;
              } else if (k === 3) {
                cxDir = tx;
                czDir = tz;
              }
            }
            const candX = p.x + cxDir * stepLen;
            const candZ = p.z + czDir * stepLen;
            if (inHqBase && !isClearAirbaseCrewSpot(candX, candZ)) continue;
            if (findBlockingAircraft(candX, p.y, candZ, aircraftCount, 0.4) >= 0) continue;
            p.x = candX;
            p.z = candZ;
            return true;
          }
          return false;
        };

        if (role === 'marshaller') {
          // 1 Dedicated Marshaller per Helipad/Ramp — FIXED Outer Edge Post, NEVER circles aircraft
          let padAcIdx = -1;
          let padAcDist = 9999;
          for (let a = 0; a < aircraftCount; a++) {
            const ac = _aircraftPool[a];
            const dp = Math.hypot(ac.x - p.padX, ac.z - p.padZ);
            if (dp < 155 && dp < padAcDist) {
              padAcDist = dp;
              padAcIdx = a;
            }
          }

          desiredMoveSpeed = 0;
          targetX = p.anchorX;
          targetZ = p.anchorZ;

          if (padAcIdx >= 0) {
            const ac = _aircraftPool[padAcIdx];
            const acAgl = Math.max(0, ac.y - p.y);
            const dAcCrew = Math.hypot(ac.x - p.x, ac.z - p.z);
            const spoolingOrRunning =
              ac.engineStatus === 'STARTING' ||
              ac.engineStatus === 'RUNNING' ||
              ac.engineStatus === 'STOPPING' ||
              ac.rotorRpm > 0.08;

            const highPowerDeparture =
              ac.rotorRpm > 0.72 &&
              padAcDist < 85 &&
              acAgl < 42 &&
              (ac.vy > 1.2 || ac.speed > 5.0);

            const approachingArrival =
              padAcDist > 12 &&
              padAcDist < 145 &&
              acAgl < 72 &&
              (ac.vy < -0.35 || (ac.speed > 2.4 && acAgl > 2.2));

            if (highPowerDeparture) {
              desiredBehavior = 'takeoff_retreat';
              targetX = p.retreatX;
              targetZ = p.retreatZ;
              desiredMarshalHold = 1.0;
              desiredCrouch = dAcCrew < 22 ? 0.42 : 0.15;
              desiredShield = dAcCrew < 20 ? 0.65 : 0;
              lookTargetX = ac.x;
              lookTargetZ = ac.z;
            } else if (approachingArrival) {
              desiredBehavior = 'signal_arrival';
              desiredWave = 1.0;
              lookTargetX = ac.x;
              lookTargetZ = ac.z;
              desiredHeadPitch = THREE.MathUtils.clamp(Math.atan2(acAgl, Math.max(4, dAcCrew)) * 0.72, 0, 0.65);
            } else if (spoolingOrRunning && padAcDist < 55 && acAgl < 14) {
              desiredBehavior = 'observe_ops';
              desiredMarshalHold = 1.0;
              desiredCrouch = ac.rotorRpm > 0.7 ? 0.16 : 0;
              lookTargetX = ac.x;
              lookTargetZ = ac.z;
              desiredHeadPitch = THREE.MathUtils.clamp(Math.atan2(acAgl, Math.max(4, dAcCrew)) * 0.5, 0, 0.42);
            } else {
              p.targetYaw = p.stationYaw;
            }
          } else {
            p.targetYaw = p.stationYaw;
          }

          // Step smoothly between post and retreat ONLY if target is clear of rotor exclusion
          const dxP = targetX - p.x;
          const dzP = targetZ - p.z;
          const dP = Math.hypot(dxP, dzP);
          if (dP > 0.25 && findBlockingAircraft(targetX, p.y, targetZ, aircraftCount, 0.35) < 0) {
            const step = Math.min(dP, 2.2 * dt);
            if (tryCrewStep(dxP, dzP, step)) {
              desiredMoveSpeed = step / dt;
            }
          }
          if (desiredBehavior !== 'patrol') {
            p.targetYaw = Math.atan2(lookTargetX - p.x, lookTargetZ - p.z);
            desiredHeadYawRel = THREE.MathUtils.clamp(
              shortestAngleDiff(p.yaw, p.targetYaw),
              -0.75,
              0.75
            );
          } else {
            desiredHeadYawRel = Math.sin(elapsed * 0.55 + p.phase) * 0.26;
          }
        } else if (role === 'mechanic') {
          // Hangar / Fuel Depot / Equipment Mechanics: Clean dual-phase inspection & workstation check (NEVER freeze)
          p.dwellTimer -= dt;
          if (p.dwellTimer <= 0) {
            p.dwellState = p.dwellState === 0 ? 1 : 0;
            p.dwellTimer = p.dwellState === 0 ? 4.8 + (i % 4) * 1.4 : 2.2 + (i % 3) * 0.9;
          }
          const isInspecting = p.dwellState === 0;
          desiredBehavior = isInspecting ? 'observe_ops' : 'idle_dwell';
          desiredInspect = isInspecting ? 1.0 : 0.25;
          desiredCrouch = isInspecting ? 0.14 : 0;
          desiredMoveSpeed = 0;

          // Subtle side-to-side workstation shift (~0.75m along station tangent) when clear
          const tanX = Math.cos(p.stationYaw);
          const tanZ = -Math.sin(p.stationYaw);
          const stationShift = isInspecting ? 0 : Math.sin(p.phase + elapsed * 0.35) * 0.75;
          const workX = p.anchorX + tanX * stationShift;
          const workZ = p.anchorZ + tanZ * stationShift;
          const finalWorkX = !inHqBase || isClearAirbaseCrewSpot(workX, workZ) ? workX : p.anchorX;
          const finalWorkZ = !inHqBase || isClearAirbaseCrewSpot(workX, workZ) ? workZ : p.anchorZ;

          const dxW = finalWorkX - p.x;
          const dzW = finalWorkZ - p.z;
          const dW = Math.hypot(dxW, dzW);
          const anchorBlocked = findBlockingAircraft(finalWorkX, p.y, finalWorkZ, aircraftCount, 0.5) >= 0;
          if (dW > 0.32 && !anchorBlocked) {
            const step = Math.min(dW, 1.55 * dt);
            if (tryCrewStep(dxW, dzW, step)) {
              desiredMoveSpeed = step / dt;
              p.targetYaw = Math.atan2(dxW, dzW);
            } else {
              p.targetYaw = p.stationYaw + Math.sin(elapsed * 0.5 + p.phase) * 0.22;
            }
          } else {
            p.targetYaw = p.stationYaw + Math.sin(elapsed * 0.5 + p.phase) * 0.2;
            desiredHeadYawRel = Math.sin(elapsed * 0.85 + p.phase) * 0.28;
          }
        } else {
          // Logistics / Transit Staff: Clean dual-phase walk/pause along linear service lanes (NEVER locks permanently)
          p.dwellTimer -= dt;
          if (p.dwellTimer <= 0) {
            if (p.dwellState === 0) {
              p.dwellState = 1;
              p.dwellTimer = 1.4 + (i % 3) * 0.65; // Brief natural pause/clipboard check
            } else {
              p.dwellState = 0;
              p.dwellTimer = 4.6 + (i % 4) * 1.35; // Continuous walking segment
              p.lastCheckX = p.x;
              p.lastCheckZ = p.z;
              p.stuckTimer = 0;
            }
          }

          if (p.dwellState === 1) {
            desiredBehavior = 'idle_dwell';
            desiredInspect = 0.55;
            desiredMoveSpeed = 0;
            desiredHeadYawRel = Math.sin(elapsed * 1.1 + p.phase) * 0.32;
          } else {
            p.walkT += p.speed * 0.14 * p.walkSign * dt;
            if (p.walkT > Math.PI * 2) p.walkT -= Math.PI * 2;
            if (p.walkT < -Math.PI * 2) p.walkT += Math.PI * 2;
            const s = Math.sin(p.walkT);
            const travelSign = Math.cos(p.walkT) * p.walkSign >= 0 ? 1 : -1;
            targetX = p.anchorX + p.dirX * s * p.walkSpan;
            targetZ = p.anchorZ + p.dirZ * s * p.walkSpan;
            const dxL = targetX - p.x;
            const dzL = targetZ - p.z;
            const dL = Math.hypot(dxL, dzL);

            if (dL > 0.08) {
              const step = Math.min(dL, p.speed * 1.12 * dt);
              if (tryCrewStep(dxL, dzL, step)) {
                desiredMoveSpeed = step / dt;
                p.targetYaw = Math.atan2(p.dirX * travelSign, p.dirZ * travelSign);
              } else {
                // Path straight ahead blocked by aircraft exclusion or base building -> reverse lane or pause cleanly
                p.walkSign = p.walkSign === 1 ? -1 : 1;
                p.avoidSign = p.avoidSign === 1 ? -1 : 1;
                p.avoidTimer = 0.9;
                desiredBehavior = 'observe_ops';
                desiredInspect = 0.4;
                desiredMoveSpeed = 0;
              }
            } else {
              desiredMoveSpeed = 0;
              p.targetYaw = Math.atan2(p.dirX * travelSign, p.dirZ * travelSign);
            }
          }
        }

        // RIGID ROTOR & JET BLAST EXCLUSION ZONE: Push outside minSafeR along obstacle-clear escape directions
        for (let a = 0; a < aircraftCount; a++) {
          const ac = _aircraftPool[a];
          const acAgl = ac.y - p.y;
          if (acAgl > -2 && acAgl < 28) {
            const minSafeR = ac.isJet ? 18.0 : ac.rotorRpm > 0.25 ? 16.5 : 13.8;
            const exX = p.x - ac.x;
            const exZ = p.z - ac.z;
            const exDist = Math.hypot(exX, exZ);
            if (exDist < minSafeR) {
              const nx = exDist > 0.05 ? exX / exDist : Math.cos(p.phase);
              const nz = exDist > 0.05 ? exZ / exDist : Math.sin(p.phase);
              const tx = -nz * p.avoidSign;
              const tz = nx * p.avoidSign;
              const pushDist = Math.min(minSafeR - exDist + 0.45, 3.8 * dt + 0.35);
              let pushed = false;
              for (let k = 0; k < 5; k++) {
                let pxDir = nx;
                let pzDir = nz;
                if (k === 1) {
                  pxDir = nx * 0.707 + tx * 0.707;
                  pzDir = nz * 0.707 + tz * 0.707;
                } else if (k === 2) {
                  pxDir = nx * 0.707 - tx * 0.707;
                  pzDir = nz * 0.707 - tz * 0.707;
                } else if (k === 3) {
                  pxDir = tx;
                  pzDir = tz;
                } else if (k === 4) {
                  pxDir = -tx;
                  pzDir = -tz;
                }
                const candX = p.x + pxDir * pushDist;
                const candZ = p.z + pzDir * pushDist;
                if (!inHqBase || isClearAirbaseCrewSpot(candX, candZ)) {
                  p.x = candX;
                  p.z = candZ;
                  pushed = true;
                  break;
                }
              }
              if (!pushed) {
                p.x += nx * pushDist;
                p.z += nz * pushDist;
              }
              desiredCrouch = Math.max(desiredCrouch, 0.45);
              desiredShield = Math.max(desiredShield, 0.75);
              desiredMoveSpeed = Math.max(desiredMoveSpeed, Math.min(2.6, pushDist / dt));
            }
          }
        }
      } else if (p.kind === 'lifeguard') {
        // Beach Lifeguard: Responds to Active Sea Rescue Missions + Periodic Coastal Swims
        const dMission = seaRescueActive ? Math.hypot(seaRescueX - p.x, seaRescueZ - p.z) : 9999;
        const missionResponds = seaRescueActive && dMission < 1250;

        if (!missionResponds && p.rescueDrillEnabled) {
          p.drillTimer -= dt;
          if (p.drillTimer < -22) p.drillTimer = 28 + (i % 5) * 7;
        }
        const drillActive = !missionResponds && p.rescueDrillEnabled && p.drillTimer < 0;

        if (missionResponds || drillActive) {
          p.flybyReactTimer = 0;
          desiredBehavior = 'swim_rescue';
          if (missionResponds) {
            const dxM = seaRescueX - p.x;
            const dzM = seaRescueZ - p.z;
            const dM = Math.hypot(dxM, dzM) || 1;
            const reachDist = Math.min(dM, 240);
            targetX = p.x + (dxM / dM) * reachDist;
            targetZ = p.z + (dzM / dM) * reachDist;
          } else {
            const outPhase = p.drillTimer > -12 ? 1.0 : 0.0;
            targetX = p.anchorX + p.seaDirX * 52 * outPhase;
            targetZ = p.anchorZ + p.seaDirZ * 52 * outPhase;
          }
          const dx = targetX - p.x;
          const dz = targetZ - p.z;
          const dist = Math.hypot(dx, dz);
          const inWater = getTerrainHeight(p.x, p.z) < OCEAN_LEVEL - 0.35;
          swimMode = inWater;
          const swimOrRunSpeed = inWater ? 2.15 : 3.2;
          if (dist > (missionResponds ? 16 : 1.5)) {
            const step = Math.min(dist, swimOrRunSpeed * dt);
            p.x += (dx / dist) * step;
            p.z += (dz / dist) * step;
            desiredMoveSpeed = step / dt;
            p.targetYaw = Math.atan2(dx, dz);
          } else {
            desiredMoveSpeed = 0.4;
            p.targetYaw = Math.atan2(p.seaDirX, p.seaDirZ);
          }
        } else if (nearAcIdx >= 0 && nearAcDistHoriz < 105 && nearAcAgl < 56) {
          const ac = _aircraftPool[nearAcIdx];
          p.flybyReactTimer += dt;
          desiredBehavior = 'flyby_react';
          p.targetYaw = Math.atan2(ac.x - p.x, ac.z - p.z);
          desiredHeadPitch = THREE.MathUtils.clamp(Math.atan2(nearAcAgl, Math.max(4, nearAcDistHoriz)) * 0.72, 0.1, 0.65);
          if (nearAcDistHoriz < 24 && nearAcAgl < 24) {
            desiredShield = 0.85;
            desiredCrouch = 0.32;
            const awayX = p.x - ac.x;
            const awayZ = p.z - ac.z;
            const awayD = Math.hypot(awayX, awayZ) || 1;
            const ux = awayX / awayD;
            const uz = awayZ / awayD;
            const tx = -uz * p.avoidSign;
            const tz = ux * p.avoidSign;
            const nx = p.x + ux * 2.1 * dt;
            const nz = p.z + uz * 2.1 * dt;
            const sx = p.x + (ux * 0.35 + tx * 0.93) * 2.1 * dt;
            const sz = p.z + (uz * 0.35 + tz * 0.93) * 2.1 * dt;
            if (getTerrainHeight(nx, nz) > 0.25) {
              p.x = nx;
              p.z = nz;
              desiredMoveSpeed = 2.1;
            } else if (getTerrainHeight(sx, sz) > 0.25) {
              p.x = sx;
              p.z = sz;
              desiredMoveSpeed = 2.1;
            } else {
              desiredMoveSpeed = 0;
            }
          } else if (p.flybyReactTimer < 4.5) {
            desiredMoveSpeed = 0;
            desiredWave = 0.45;
          } else {
            // Aircraft parked/hovering nearby > 4.5s: resume shoreline patrol while glancing up at aircraft
            p.walkT += p.speed * 0.14 * p.walkSign * dt;
            if (p.walkT > Math.PI * 2) p.walkT -= Math.PI * 2;
            if (p.walkT < -Math.PI * 2) p.walkT += Math.PI * 2;
            const s = Math.sin(p.walkT);
            const dirSign = Math.cos(p.walkT) * p.walkSign >= 0 ? 1 : -1;
            const nextX = p.anchorX + p.dirX * s * p.walkSpan;
            const nextZ = p.anchorZ + p.dirZ * s * p.walkSpan;
            const dx = nextX - p.x;
            const dz = nextZ - p.z;
            const d = Math.hypot(dx, dz);
            if (d > 0.05) {
              const step = Math.min(d, p.speed * dt * 1.15);
              const candX = p.x + (dx / d) * step;
              const candZ = p.z + (dz / d) * step;
              if (findBlockingAircraft(candX, p.y, candZ, aircraftCount, 0.25) < 0) {
                p.x = candX;
                p.z = candZ;
                desiredMoveSpeed = step / dt;
              } else {
                desiredMoveSpeed = 0;
              }
            } else {
              desiredMoveSpeed = 0;
            }
            p.targetYaw = Math.atan2(p.dirX * dirSign, p.dirZ * dirSign);
            desiredHeadYawRel = THREE.MathUtils.clamp(
              shortestAngleDiff(p.yaw, Math.atan2(ac.x - p.x, ac.z - p.z)),
              -0.85,
              0.85
            );
          }
        } else {
          p.flybyReactTimer = 0;
          // Relaxed shoreline lifeguard patrol
          p.walkT += p.speed * 0.14 * p.walkSign * dt;
          if (p.walkT > Math.PI * 2) p.walkT -= Math.PI * 2;
          if (p.walkT < -Math.PI * 2) p.walkT += Math.PI * 2;
          const s = Math.sin(p.walkT);
          const dirSign = Math.cos(p.walkT) * p.walkSign >= 0 ? 1 : -1;
          const nextX = p.anchorX + p.dirX * s * p.walkSpan;
          const nextZ = p.anchorZ + p.dirZ * s * p.walkSpan;
          const dx = nextX - p.x;
          const dz = nextZ - p.z;
          const d = Math.hypot(dx, dz);
          if (d > 0.05) {
            const step = Math.min(d, p.speed * dt * 1.4);
            const ux = dx / d;
            const uz = dz / d;
            const candX = p.x + ux * step;
            const candZ = p.z + uz * step;
            if (findBlockingAircraft(candX, p.y, candZ, aircraftCount, 0.2) < 0) {
              p.x = candX;
              p.z = candZ;
              desiredMoveSpeed = step / dt;
            } else {
              const tx = -uz * p.avoidSign;
              const tz = ux * p.avoidSign;
              p.x += tx * step;
              p.z += tz * step;
              desiredMoveSpeed = step / dt;
            }
          } else {
            desiredMoveSpeed = 0;
          }
          p.targetYaw = Math.atan2(p.dirX * dirSign, p.dirZ * dirSign);
        }
      } else if (p.kind === 'sidewalk') {
        const edgeDx = p.swEdge === 0 ? 1 : p.swEdge === 2 ? -1 : 0;
        const edgeDz = p.swEdge === 1 ? 1 : p.swEdge === 3 ? -1 : 0;
        const stepLen = p.speed * dt;
        const nextX = p.x + edgeDx * p.swDir * stepLen;
        const nextZ = p.z + edgeDz * p.swDir * stepLen;
        if (findBlockingAircraft(nextX, p.y, nextZ, aircraftCount, 0.2) >= 0) {
          // Aircraft parked/hovering across this sidewalk corner -> turn around cleanly instead of walking into rotor
          p.swDir = p.swDir === 1 ? -1 : 1;
          desiredMoveSpeed = 0;
          desiredBehavior = 'observe_ops';
        } else {
          p.x = nextX;
          p.z = nextZ;
          desiredMoveSpeed = p.speed;
        }
        p.targetYaw = Math.atan2(edgeDx * p.swDir, edgeDz * p.swDir);

        if (p.swEdge === 0 && ((p.swDir === 1 && p.x >= p.swMaxX) || (p.swDir === -1 && p.x <= p.swMinX))) {
          p.x = p.swDir === 1 ? p.swMaxX : p.swMinX;
          p.swEdge = p.swDir === 1 ? 1 : 3;
        } else if (p.swEdge === 1 && ((p.swDir === 1 && p.z >= p.swMaxZ) || (p.swDir === -1 && p.z <= p.swMinZ))) {
          p.z = p.swDir === 1 ? p.swMaxZ : p.swMinZ;
          p.swEdge = p.swDir === 1 ? 2 : 0;
        } else if (p.swEdge === 2 && ((p.swDir === 1 && p.x <= p.swMinX) || (p.swDir === -1 && p.x >= p.swMaxX))) {
          p.x = p.swDir === 1 ? p.swMinX : p.swMaxX;
          p.swEdge = p.swDir === 1 ? 3 : 1;
        } else if (p.swEdge === 3 && ((p.swDir === 1 && p.z <= p.swMinZ) || (p.swDir === -1 && p.z >= p.swMaxZ))) {
          p.z = p.swDir === 1 ? p.swMinZ : p.swMaxZ;
          p.swEdge = p.swDir === 1 ? 0 : 2;
        }
      } else if (p.kind === 'skier') {
        p.walkT += (p.speed * dt) / p.walkSpan;
        if (p.walkT > 0.93) p.walkT = 0.08;
        const sway = Math.sin(p.walkT * Math.PI * 9 + p.phase) * 14;
        p.x = THREE.MathUtils.lerp(SNOW_PEAK_POS.x, SKI_BASE_POS.x, p.walkT) + p.dirX * (p.anchorX + sway);
        p.z = THREE.MathUtils.lerp(SNOW_PEAK_POS.z, SKI_BASE_POS.z, p.walkT) + p.dirZ * (p.anchorX + sway);
        const swaySlope = Math.cos(p.walkT * Math.PI * 9 + p.phase) * 0.32;
        p.targetYaw = Math.atan2(SKI_BASE_POS.x - SNOW_PEAK_POS.x, SKI_BASE_POS.z - SNOW_PEAK_POS.z) + swaySlope;
        desiredCrouch = 0.25;
      } else if (p.kind === 'wader') {
        p.walkT = (p.walkT + p.speed * 0.35 * dt) % (Math.PI * 2);
        const off = Math.sin(p.walkT) * p.walkSpan;
        p.x = p.anchorX + p.dirX * off;
        p.z = p.anchorZ + p.dirZ * off;
        if (nearAcIdx >= 0 && nearAcDistHoriz < 105 && nearAcAgl < 56) {
          const ac = _aircraftPool[nearAcIdx];
          p.targetYaw = Math.atan2(ac.x - p.x, ac.z - p.z);
          desiredHeadPitch = THREE.MathUtils.clamp(Math.atan2(nearAcAgl, Math.max(4, nearAcDistHoriz)) * 0.72, 0.1, 0.65);
          desiredMoveSpeed = 0.22;
        } else {
          p.targetYaw = Math.atan2(p.seaDirX, p.seaDirZ);
          desiredMoveSpeed = Math.abs(Math.cos(p.walkT)) * p.speed;
        }
      } else {
        // Beach walkers, boardwalk strollers/joggers, urban plazas, park & snow villagers
        const canFlybyReact =
          (p.kind === 'beach' || p.kind === 'boardwalk' || p.kind === 'snow_village' || p.kind === 'park') &&
          nearAcIdx >= 0 &&
          nearAcDistHoriz < 108 &&
          nearAcAgl < 58;

        if (canFlybyReact) {
          const ac = _aircraftPool[nearAcIdx];
          p.flybyReactTimer += dt;
          desiredBehavior = 'flyby_react';
          p.targetYaw = Math.atan2(ac.x - p.x, ac.z - p.z);
          desiredHeadPitch = THREE.MathUtils.clamp(Math.atan2(nearAcAgl, Math.max(4, nearAcDistHoriz)) * 0.74, 0.12, 0.66);

          if (p.kind === 'beach' && nearAcDistHoriz < 27 && nearAcAgl < 26) {
            // Intense downwash cone right over beach sand: step back or tangentially along dry sand & shield eyes
            desiredShield = 0.9;
            desiredCrouch = 0.35;
            const awayX = p.x - ac.x;
            const awayZ = p.z - ac.z;
            const awayD = Math.hypot(awayX, awayZ) || 1;
            const ux = awayX / awayD;
            const uz = awayZ / awayD;
            const tx = -uz * p.avoidSign;
            const tz = ux * p.avoidSign;
            const stepX = p.x + ux * 2.2 * dt;
            const stepZ = p.z + uz * 2.2 * dt;
            const sideX = p.x + (ux * 0.3 + tx * 0.95) * 2.2 * dt;
            const sideZ = p.z + (uz * 0.3 + tz * 0.95) * 2.2 * dt;
            if (
              Math.hypot(stepX - p.anchorX, stepZ - p.anchorZ) < p.walkSpan + 16 &&
              getTerrainHeight(stepX, stepZ) > 0.35
            ) {
              p.x = stepX;
              p.z = stepZ;
              desiredMoveSpeed = 2.2;
            } else if (
              Math.hypot(sideX - p.anchorX, sideZ - p.anchorZ) < p.walkSpan + 16 &&
              getTerrainHeight(sideX, sideZ) > 0.35
            ) {
              p.x = sideX;
              p.z = sideZ;
              desiredMoveSpeed = 2.2;
            } else {
              desiredMoveSpeed = 0;
            }
          } else if (p.flybyReactTimer < 3.6 + (i % 3) * 0.75) {
            // Brief natural flyby reaction pause (~3.6..5.1s) before resuming relaxed walk
            desiredMoveSpeed = 0;
            desiredWave = (i & 3) === 0 ? 0.55 : 0;
          } else {
            // Aircraft hovering/parked nearby long-term: resume walking calmly while glancing at aircraft
            p.walkT += p.speed * 0.14 * p.walkSign * dt;
            if (p.walkT > Math.PI * 2) p.walkT -= Math.PI * 2;
            if (p.walkT < -Math.PI * 2) p.walkT += Math.PI * 2;
            const s = Math.sin(p.walkT);
            const dirSign = Math.cos(p.walkT) * p.walkSign >= 0 ? 1 : -1;
            const destX = p.anchorX + p.dirX * s * p.walkSpan;
            const destZ = p.anchorZ + p.dirZ * s * p.walkSpan;
            const dx = destX - p.x;
            const dz = destZ - p.z;
            const dist = Math.hypot(dx, dz);
            if (dist > 0.05) {
              const step = Math.min(dist, p.speed * 1.15 * dt);
              const candX = p.x + (dx / dist) * step;
              const candZ = p.z + (dz / dist) * step;
              const clearDryBeach = p.kind !== 'beach' || getTerrainHeight(candX, candZ) > 0.35;
              if (clearDryBeach && findBlockingAircraft(candX, p.y, candZ, aircraftCount, 0.3) < 0) {
                p.x = candX;
                p.z = candZ;
                desiredMoveSpeed = step / dt;
              } else {
                desiredMoveSpeed = 0;
              }
            } else {
              desiredMoveSpeed = 0;
            }
            p.targetYaw = Math.atan2(p.dirX * dirSign, p.dirZ * dirSign);
            desiredHeadYawRel = THREE.MathUtils.clamp(
              shortestAngleDiff(p.yaw, Math.atan2(ac.x - p.x, ac.z - p.z)),
              -0.85,
              0.85
            );
          }
        } else {
          p.flybyReactTimer = 0;
          p.walkT += p.speed * 0.14 * p.walkSign * dt;
          if (p.walkT > Math.PI * 2) p.walkT -= Math.PI * 2;
          if (p.walkT < -Math.PI * 2) p.walkT += Math.PI * 2;
          const s = Math.sin(p.walkT);
          const dirSign = Math.cos(p.walkT) * p.walkSign >= 0 ? 1 : -1;
          const destX = p.anchorX + p.dirX * s * p.walkSpan;
          const destZ = p.anchorZ + p.dirZ * s * p.walkSpan;
          const dx = destX - p.x;
          const dz = destZ - p.z;
          const dist = Math.hypot(dx, dz);
          if (dist > 0.04) {
            const step = Math.min(dist, p.speed * 1.45 * dt);
            const ux = dx / dist;
            const uz = dz / dist;
            const tx = -uz * p.avoidSign;
            const tz = ux * p.avoidSign;
            const steerX = p.avoidTimer > 0 ? ux * 0.5 + tx * 0.866 : ux;
            const steerZ = p.avoidTimer > 0 ? uz * 0.5 + tz * 0.866 : uz;
            const candX = p.x + steerX * step;
            const candZ = p.z + steerZ * step;
            const clearDryBeach = p.kind !== 'beach' || getTerrainHeight(candX, candZ) > 0.35;
            if (clearDryBeach && findBlockingAircraft(candX, p.y, candZ, aircraftCount, 0.25) < 0) {
              p.x = candX;
              p.z = candZ;
              desiredMoveSpeed = step / dt;
            } else {
              const sidestepX = p.x + tx * step;
              const sidestepZ = p.z + tz * step;
              const clearSide = p.kind !== 'beach' || getTerrainHeight(sidestepX, sidestepZ) > 0.35;
              if (clearSide && findBlockingAircraft(sidestepX, p.y, sidestepZ, aircraftCount, 0.25) < 0) {
                p.x = sidestepX;
                p.z = sidestepZ;
                desiredMoveSpeed = step / dt;
              } else {
                p.walkSign = p.walkSign === 1 ? -1 : 1;
                p.avoidSign = p.avoidSign === 1 ? -1 : 1;
                desiredMoveSpeed = 0;
              }
            }
          } else {
            desiredMoveSpeed = 0;
          }
          p.targetYaw = Math.atan2(p.dirX * dirSign, p.dirZ * dirSign);
        }
      }

      // Unified STUCK Monitor & Auto-Unblock: prevents any walking NPC from ever pinning or freezing in place
      if (p.kind !== 'skier' && p.kind !== 'wader') {
        const movedThisFrame = Math.hypot(p.x - preX, p.z - preZ);
        if (desiredMoveSpeed > 0.25) {
          p.stuckTimer += dt;
          if (p.stuckTimer >= 0.65) {
            const netMoved = Math.hypot(p.x - p.lastCheckX, p.z - p.lastCheckZ);
            p.lastCheckX = p.x;
            p.lastCheckZ = p.z;
            p.stuckTimer = 0;
            if (netMoved < 0.22) {
              p.avoidSign = p.avoidSign === 1 ? -1 : 1;
              p.avoidTimer = 1.15;
              if (p.kind === 'ground_crew') {
                if (p.crewRole === 'logistics') {
                  p.walkSign = p.walkSign === 1 ? -1 : 1;
                  p.walkT += p.walkSign * 0.65;
                  p.dwellState = 1;
                  p.dwellTimer = 1.15;
                } else {
                  p.dwellState = p.dwellState === 0 ? 1 : 0;
                  p.dwellTimer = 2.6;
                }
              } else if (p.kind === 'sidewalk') {
                p.swDir = p.swDir === 1 ? -1 : 1;
              } else {
                p.walkSign = p.walkSign === 1 ? -1 : 1;
                p.walkT += p.walkSign * 0.75;
              }
              desiredMoveSpeed = 0;
            }
          }
          if (movedThisFrame < 0.04 * dt) {
            desiredMoveSpeed = 0;
          }
        } else {
          p.stuckTimer = 0;
          p.lastCheckX = p.x;
          p.lastCheckZ = p.z;
        }
      }

      p.behavior = desiredBehavior;
      p.yaw += shortestAngleDiff(p.yaw, p.targetYaw) * yawBlend;
      p.moveSpeedNow += (desiredMoveSpeed - p.moveSpeedNow) * postureBlend;
      p.crouch01 += (desiredCrouch - p.crouch01) * postureBlend;
      p.swim01 += ((swimMode ? 1 : 0) - p.swim01) * postureBlend;
      p.wave01 += (desiredWave - p.wave01) * postureBlend;
      p.shield01 += (desiredShield - p.shield01) * postureBlend;
      p.marshalHold01 += (desiredMarshalHold - p.marshalHold01) * postureBlend;
      p.inspect01 += (desiredInspect - p.inspect01) * postureBlend;
      p.headPitch += (desiredHeadPitch - p.headPitch) * postureBlend;
      p.headYawRel += (desiredHeadYawRel - p.headYawRel) * postureBlend;
      if (p.moveSpeedNow > 0.08 || p.swim01 > 0.1) {
        p.stridePhase += (1.9 + p.moveSpeedNow * 2.2) * dt;
        if (p.stridePhase > 1000) p.stridePhase -= 1000;
      }

      let distSq = 0;
      const apronYOffset =
        p.kind === 'boardwalk'
          ? 0.22
          : p.kind === 'ground_crew' &&
              p.x >= AIRBASE_CENTER.x - 49 &&
              p.x <= AIRBASE_CENTER.x + 41 &&
              p.z >= AIRBASE_CENTER.z - 36 &&
              p.z <= AIRBASE_CENTER.z + 28
            ? 0.21
            : 0;
      if (cameraPos) {
        const dx = p.x - cameraPos.x;
        const dy = p.y - cameraPos.y;
        const dz = p.z - cameraPos.z;
        distSq = dx * dx + dy * dy + dz * dz;
        if (p.useTerrainY && distSq < terrainSampleSqMax) {
          const groundY = getTerrainHeight(p.x, p.z) + apronYOffset;
          p.y =
            p.swim01 > 0.05
              ? THREE.MathUtils.lerp(groundY, OCEAN_LEVEL - 0.30, p.swim01)
              : groundY;
        }
        if (distSq > cullDistSqMax) continue;
      } else if (p.useTerrainY) {
        const groundY = getTerrainHeight(p.x, p.z) + apronYOffset;
        p.y =
          p.swim01 > 0.05
            ? THREE.MathUtils.lerp(groundY, OCEAN_LEVEL - 0.30, p.swim01)
            : groundY;
      }

      if (cameraFrustum) {
        _cullSphere.center.set(p.x, p.y + 0.9, p.z);
        _cullSphere.radius = 2.6;
        if (!cameraFrustum.intersectsSphere(_cullSphere)) continue;
      }

      if (nearCount < maxSlots) {
        let pos = nearCount;
        while (pos > 0 && this.personNearDistSqs[pos - 1] > distSq) {
          this.personNearDistSqs[pos] = this.personNearDistSqs[pos - 1];
          this.personNearIndices[pos] = this.personNearIndices[pos - 1];
          pos--;
        }
        this.personNearDistSqs[pos] = distSq;
        this.personNearIndices[pos] = i;
        nearCount++;
      } else if (distSq < this.personNearDistSqs[maxSlots - 1]) {
        let pos = maxSlots - 1;
        while (pos > 0 && this.personNearDistSqs[pos - 1] > distSq) {
          this.personNearDistSqs[pos] = this.personNearDistSqs[pos - 1];
          this.personNearIndices[pos] = this.personNearIndices[pos - 1];
          pos--;
        }
        this.personNearDistSqs[pos] = distSq;
        this.personNearIndices[pos] = i;
      }
    }

    if (nearCount === 0 && this.prevPersonCount === 0) {
      this.personMaleTorsoInst.visible = false;
      this.personFemaleTorsoInst.visible = false;
      this.personVestInst.visible = false;
      this.personLegInst.visible = false;
      this.personArmInst.visible = false;
      this.personHeadInst.visible = false;
      this.personHairShortInst.visible = false;
      this.personHairLongInst.visible = false;
      this.personHeadsetInst.visible = false;
      this.personWinterHatInst.visible = false;
      this.personBuoyInst.visible = false;
      return;
    }

    let maleIdx = 0;
    let femaleIdx = 0;
    let vestIdx = 0;
    let legIdx = 0;
    let armIdx = 0;
    let hairShortIdx = 0;
    let hairLongIdx = 0;
    let headsetIdx = 0;
    let winterHatIdx = 0;
    let buoyIdx = 0;

    for (let slot = 0; slot < nearCount; slot++) {
      const p = this.people[this.personNearIndices[slot]];
      const isSkier = p.kind === 'skier';
      const walkAmp = isSkier ? 0 : Math.min(1, p.moveSpeedNow / 1.4);
      const stride = Math.sin(p.stridePhase) * 0.56 * walkAmp;
      const idleBreath = (1 - walkAmp) * (1 - p.swim01) * Math.sin(elapsed * 2.1 + p.phase) * 0.014;
      const walkBob = isSkier
        ? Math.sin(elapsed * 4.5 + p.phase) * 0.03
        : Math.abs(Math.sin(p.stridePhase)) * 0.055 * walkAmp * (1 - p.swim01) + idleBreath;
      const swimBob = p.swim01 * Math.sin(elapsed * 3.8 + p.phase) * 0.06;
      const bodyPitch = isSkier
        ? 0.25
        : p.swim01 * 1.40 + p.crouch01 * 0.22;
      const bodyRoll = isSkier
        ? Math.sin(p.walkT * Math.PI * 9 + p.phase) * 0.20
        : p.swim01 * Math.sin(p.stridePhase * 0.9) * 0.22;

      _dummy.position.set(p.x, p.y + walkBob + swimBob, p.z);
      _dummy.rotation.set(bodyPitch, p.yaw, bodyRoll, 'YXZ');
      _dummy.scale.setScalar(p.scale);
      _dummy.updateMatrix();
      _personRootMat.copy(_dummy.matrix);

      const hipY = 0.74 - p.crouch01 * 0.16;
      const shoulderX = p.gender === 'F' ? 0.235 : 0.275;
      const hipX = p.gender === 'F' ? 0.095 : 0.11;

      // 1. Male or Female Torso
      _childDummy.position.set(0, hipY, 0);
      _childDummy.rotation.set(0, 0, 0, 'YXZ');
      _childDummy.scale.set(1, 1, 1);
      _childDummy.updateMatrix();
      _personPartMat.multiplyMatrices(_personRootMat, _childDummy.matrix);
      _tmpColor.setHex(p.torsoColorHex);
      if (p.gender === 'M') {
        this.personMaleTorsoInst.setMatrixAt(maleIdx, _personPartMat);
        this.personMaleTorsoInst.setColorAt(maleIdx, _tmpColor);
        maleIdx++;
      } else {
        this.personFemaleTorsoInst.setMatrixAt(femaleIdx, _personPartMat);
        this.personFemaleTorsoInst.setColorAt(femaleIdx, _tmpColor);
        femaleIdx++;
      }

      // 2. Operational Safety Vest / Red Lifeguard Shirt Overlay
      if (p.vestColorHex !== 0) {
        if (p.gender === 'F') {
          _childDummy.scale.set(0.84, 0.96, 0.9);
          _childDummy.updateMatrix();
          _personPartMat.multiplyMatrices(_personRootMat, _childDummy.matrix);
        }
        this.personVestInst.setMatrixAt(vestIdx, _personPartMat);
        _tmpColor.setHex(p.vestColorHex);
        this.personVestInst.setColorAt(vestIdx, _tmpColor);
        vestIdx++;
      }

      // 3. Articulated Left & Right Legs
      const legKickL = Math.sin(p.stridePhase * 1.9) * 0.34;
      const legRotXL = isSkier
        ? -0.24
        : p.swim01 > 0.15
          ? THREE.MathUtils.lerp(-stride, 0.15 + legKickL, p.swim01)
          : -stride - p.crouch01 * 0.22;
      const legRotXR = isSkier
        ? -0.24
        : p.swim01 > 0.15
          ? THREE.MathUtils.lerp(stride, 0.15 - legKickL, p.swim01)
          : stride - p.crouch01 * 0.22;

      _tmpColor.setHex(p.pantsColorHex);
      _childDummy.scale.set(1, 1 - p.crouch01 * 0.18, 1);

      _childDummy.position.set(-hipX, hipY, 0);
      _childDummy.rotation.set(legRotXL, 0, 0, 'YXZ');
      _childDummy.updateMatrix();
      _personPartMat.multiplyMatrices(_personRootMat, _childDummy.matrix);
      this.personLegInst.setMatrixAt(legIdx, _personPartMat);
      this.personLegInst.setColorAt(legIdx, _tmpColor);
      legIdx++;

      _childDummy.position.set(hipX, hipY, 0);
      _childDummy.rotation.set(legRotXR, 0, 0, 'YXZ');
      _childDummy.updateMatrix();
      _personPartMat.multiplyMatrices(_personRootMat, _childDummy.matrix);
      this.personLegInst.setMatrixAt(legIdx, _personPartMat);
      this.personLegInst.setColorAt(legIdx, _tmpColor);
      legIdx++;

      // 4. Articulated Left & Right Arms (Walk swing / Idle micro-sway / Arrival Wave / Rotor-Wash Shield / Freestyle Swim)
      const waveSweepL = -2.42 + Math.sin(elapsed * 7.2 + p.phase) * 0.42;
      const waveSweepR = 2.42 - Math.sin(elapsed * 7.2 + p.phase) * 0.42;
      const swimStrokeL = -(elapsed * 6.8 + p.phase);
      const swimStrokeR = -(elapsed * 6.8 + p.phase + Math.PI);
      const idleArmMicro = (1 - walkAmp) * Math.sin(elapsed * 1.85 + p.phase) * 0.045;

      let armLRotX = stride * 0.85 + idleArmMicro;
      let armRRotX = -stride * 0.85 - idleArmMicro;
      let armLRotZ = -0.07;
      let armRRotZ = 0.07;

      if (isSkier) {
        armLRotX = -0.78;
        armRRotX = -0.78;
        armLRotZ = -0.22;
        armRRotZ = 0.22;
      } else {
        if (p.inspect01 > 0.02) {
          const toolWorkL = -0.78 + Math.sin(elapsed * 4.4 + p.phase) * 0.22;
          const toolWorkR = -0.92 + Math.cos(elapsed * 5.0 + p.phase) * 0.26;
          armLRotX = THREE.MathUtils.lerp(armLRotX, toolWorkL, p.inspect01);
          armRRotX = THREE.MathUtils.lerp(armRRotX, toolWorkR, p.inspect01);
          armLRotZ = THREE.MathUtils.lerp(armLRotZ, 0.14, p.inspect01);
          armRRotZ = THREE.MathUtils.lerp(armRRotZ, -0.14, p.inspect01);
        }
        if (p.marshalHold01 > 0.02) {
          const takeoffSignal = p.behavior === 'takeoff_retreat';
          const rRotX = takeoffSignal ? -2.05 : -1.38;
          const rRotZ = takeoffSignal ? 0.18 : 0.38;
          armLRotX = THREE.MathUtils.lerp(armLRotX, 0.06, p.marshalHold01);
          armRRotX = THREE.MathUtils.lerp(armRRotX, rRotX, p.marshalHold01);
          armLRotZ = THREE.MathUtils.lerp(armLRotZ, -0.12, p.marshalHold01);
          armRRotZ = THREE.MathUtils.lerp(armRRotZ, rRotZ, p.marshalHold01);
        }
        if (p.wave01 > 0.02) {
          armLRotX = THREE.MathUtils.lerp(armLRotX, -0.35, p.wave01);
          armRRotX = THREE.MathUtils.lerp(armRRotX, -0.35, p.wave01);
          armLRotZ = THREE.MathUtils.lerp(armLRotZ, waveSweepL, p.wave01);
          armRRotZ = THREE.MathUtils.lerp(armRRotZ, waveSweepR, p.wave01);
        }
        if (p.shield01 > 0.02) {
          armLRotX = THREE.MathUtils.lerp(armLRotX, -1.72, p.shield01);
          armRRotX = THREE.MathUtils.lerp(armRRotX, -1.45, p.shield01);
          armLRotZ = THREE.MathUtils.lerp(armLRotZ, 0.36, p.shield01);
          armRRotZ = THREE.MathUtils.lerp(armRRotZ, -0.32, p.shield01);
        }
        if (p.swim01 > 0.05) {
          armLRotX = THREE.MathUtils.lerp(armLRotX, swimStrokeL, p.swim01);
          armRRotX = THREE.MathUtils.lerp(armRRotX, swimStrokeR, p.swim01);
          armLRotZ = THREE.MathUtils.lerp(armLRotZ, -0.18, p.swim01);
          armRRotZ = THREE.MathUtils.lerp(armRRotZ, 0.18, p.swim01);
        }
      }

      _tmpColor.setHex(p.armColorHex);
      _childDummy.scale.set(1, 1, 1);

      _childDummy.position.set(-shoulderX, hipY + 0.56, 0);
      _childDummy.rotation.set(armLRotX, 0, armLRotZ, 'YXZ');
      _childDummy.updateMatrix();
      _personPartMat.multiplyMatrices(_personRootMat, _childDummy.matrix);
      this.personArmInst.setMatrixAt(armIdx, _personPartMat);
      this.personArmInst.setColorAt(armIdx, _tmpColor);
      armIdx++;

      _childDummy.position.set(shoulderX, hipY + 0.56, 0);
      _childDummy.rotation.set(armRRotX, 0, armRRotZ, 'YXZ');
      _childDummy.updateMatrix();
      _personPartMat.multiplyMatrices(_personRootMat, _childDummy.matrix);
      this.personArmInst.setMatrixAt(armIdx, _personPartMat);
      this.personArmInst.setColorAt(armIdx, _tmpColor);
      armIdx++;

      // 5. Head (looks up toward aircraft or lifts above water while swimming)
      const effectiveHeadPitch = -p.headPitch - p.swim01 * 0.78;
      _childDummy.position.set(0, hipY + 0.65, 0);
      _childDummy.rotation.set(effectiveHeadPitch, p.headYawRel, 0, 'YXZ');
      _childDummy.scale.set(1, 1, 1);
      _childDummy.updateMatrix();
      _personHeadMat.multiplyMatrices(_personRootMat, _childDummy.matrix);
      this.personHeadInst.setMatrixAt(slot, _personHeadMat);
      _tmpColor.setHex(p.skinColorHex);
      this.personHeadInst.setColorAt(slot, _tmpColor);

      // 6. Hair & Headgear attached seamlessly to Head Transform
      if (p.hasWinterHat) {
        this.personWinterHatInst.setMatrixAt(winterHatIdx, _personHeadMat);
        _tmpColor.setHex(p.hatColorHex);
        this.personWinterHatInst.setColorAt(winterHatIdx, _tmpColor);
        winterHatIdx++;
      } else if (p.gender === 'F') {
        this.personHairLongInst.setMatrixAt(hairLongIdx, _personHeadMat);
        _tmpColor.setHex(p.hairColorHex);
        this.personHairLongInst.setColorAt(hairLongIdx, _tmpColor);
        hairLongIdx++;
      } else {
        this.personHairShortInst.setMatrixAt(hairShortIdx, _personHeadMat);
        _tmpColor.setHex(p.hairColorHex);
        this.personHairShortInst.setColorAt(hairShortIdx, _tmpColor);
        hairShortIdx++;
      }

      if (p.hasHeadset) {
        this.personHeadsetInst.setMatrixAt(headsetIdx, _personHeadMat);
        _tmpColor.setHex(p.hatColorHex || 0xfacc15);
        this.personHeadsetInst.setColorAt(headsetIdx, _tmpColor);
        headsetIdx++;
      }

      // 7. Lifeguard Rescue Torpedo Buoy (carried in hand on beach, towed beside swimmer in ocean)
      if (p.hasBuoy && buoyIdx < 64) {
        if (p.swim01 > 0.25) {
          _childDummy.position.set(0.32, hipY + 0.15, -0.42);
          _childDummy.rotation.set(-bodyPitch * 0.85, 0.15, 0, 'YXZ');
        } else {
          _childDummy.position.set(shoulderX + 0.06, hipY + 0.06, 0.04);
          _childDummy.rotation.set(0.35 + armRRotX * 0.4, 0, 0.15, 'YXZ');
        }
        _childDummy.scale.set(1, 1, 1);
        _childDummy.updateMatrix();
        _personPartMat.multiplyMatrices(_personRootMat, _childDummy.matrix);
        this.personBuoyInst.setMatrixAt(buoyIdx, _personPartMat);
        _tmpColor.setHex(0xff4500);
        this.personBuoyInst.setColorAt(buoyIdx, _tmpColor);
        buoyIdx++;
      }
    }

    // Clear trailing stale slots & sync InstancedMeshes cleanly
    const clearSlots = (inst: THREE.InstancedMesh, activeCount: number, prevCount: number) => {
      const cap = inst.instanceMatrix.count;
      const clearEnd = Math.min(cap, Math.max(activeCount, prevCount));
      for (let s = activeCount; s < clearEnd; s++) {
        inst.setMatrixAt(s, _zeroScaleMat);
      }
      inst.count = activeCount;
      inst.visible = activeCount > 0;
      if (activeCount > 0 || prevCount > 0) {
        inst.instanceMatrix.needsUpdate = true;
      }
      if (activeCount > 0 && inst.instanceColor) {
        inst.instanceColor.needsUpdate = true;
      }
    };

    clearSlots(this.personMaleTorsoInst, maleIdx, this.prevMaleTorsoCount);
    clearSlots(this.personFemaleTorsoInst, femaleIdx, this.prevFemaleTorsoCount);
    clearSlots(this.personVestInst, vestIdx, this.prevVestCount);
    clearSlots(this.personLegInst, legIdx, this.prevPersonCount * 2);
    clearSlots(this.personArmInst, armIdx, this.prevPersonCount * 2);
    clearSlots(this.personHeadInst, nearCount, this.prevPersonCount);
    clearSlots(this.personHairShortInst, hairShortIdx, this.prevHairShortCount);
    clearSlots(this.personHairLongInst, hairLongIdx, this.prevHairLongCount);
    clearSlots(this.personHeadsetInst, headsetIdx, this.prevHeadsetCount);
    clearSlots(this.personWinterHatInst, winterHatIdx, this.prevWinterHatCount);
    clearSlots(this.personBuoyInst, buoyIdx, this.prevBuoyCount);

    this.prevPersonCount = nearCount;
    this.prevMaleTorsoCount = maleIdx;
    this.prevFemaleTorsoCount = femaleIdx;
    this.prevVestCount = vestIdx;
    this.prevHairShortCount = hairShortIdx;
    this.prevHairLongCount = hairLongIdx;
    this.prevHeadsetCount = headsetIdx;
    this.prevWinterHatCount = winterHatIdx;
    this.prevBuoyCount = buoyIdx;
  }

  private updateAnimals(
    elapsed: number,
    dt: number,
    cameraPos?: THREE.Vector3,
    cameraFrustum?: THREE.Frustum
  ): void {
    const cullDistSqMax = this.maxAnimalCullDist * this.maxAnimalCullDist;
    const terrainSampleSqMax = 290 * 290;
    const maxHerbSlots = this.maxRenderedAnimals;
    const maxPredSlots = 60;
    let herbCount = 0;
    let predCount = 0;

    for (let i = 0; i < this.animals.length; i++) {
      const a = this.animals[i];
      a.turnTimer -= dt;
      if (a.turnTimer <= 0) {
        a.turnTimer = 2.2 + ((i % 5) + 1) * 0.7;
        const dxA = a.anchorX - a.x;
        const dzA = a.anchorZ - a.z;
        const distA = Math.hypot(dxA, dzA);
        if (distA > a.wanderR * 0.78) {
          a.yaw = Math.atan2(dxA, dzA) + Math.sin(elapsed + i) * 0.35;
        } else {
          a.yaw += Math.sin(elapsed * 1.7 + a.phase) * 1.1;
        }
      }

      const nextX = a.x + Math.sin(a.yaw) * a.speed * dt;
      const nextZ = a.z + Math.cos(a.yaw) * a.speed * dt;
      if (Math.hypot(nextX - a.anchorX, nextZ - a.anchorZ) <= a.wanderR) {
        a.x = nextX;
        a.z = nextZ;
      } else {
        a.yaw += Math.PI * 0.65;
      }

      let distSq = 0;
      if (cameraPos) {
        const dx = a.x - cameraPos.x;
        const dy = a.y - cameraPos.y;
        const dz = a.z - cameraPos.z;
        distSq = dx * dx + dy * dy + dz * dz;
        if (distSq < terrainSampleSqMax) {
          a.y = getTerrainHeight(a.x, a.z);
        }
        if (distSq > cullDistSqMax) continue;
      } else {
        a.y = getTerrainHeight(a.x, a.z);
      }

      if (cameraFrustum) {
        _cullSphere.center.set(a.x, a.y + 0.8, a.z);
        _cullSphere.radius = 2.8;
        if (!cameraFrustum.intersectsSphere(_cullSphere)) continue;
      }

      if (a.meshKind === 'herb') {
        if (herbCount < maxHerbSlots) {
          let pos = herbCount;
          while (pos > 0 && this.animalHerbNearDistSqs[pos - 1] > distSq) {
            this.animalHerbNearDistSqs[pos] = this.animalHerbNearDistSqs[pos - 1];
            this.animalHerbNearIndices[pos] = this.animalHerbNearIndices[pos - 1];
            pos--;
          }
          this.animalHerbNearDistSqs[pos] = distSq;
          this.animalHerbNearIndices[pos] = i;
          herbCount++;
        } else if (distSq < this.animalHerbNearDistSqs[maxHerbSlots - 1]) {
          let pos = maxHerbSlots - 1;
          while (pos > 0 && this.animalHerbNearDistSqs[pos - 1] > distSq) {
            this.animalHerbNearDistSqs[pos] = this.animalHerbNearDistSqs[pos - 1];
            this.animalHerbNearIndices[pos] = this.animalHerbNearIndices[pos - 1];
            pos--;
          }
          this.animalHerbNearDistSqs[pos] = distSq;
          this.animalHerbNearIndices[pos] = i;
        }
      } else {
        if (predCount < maxPredSlots) {
          let pos = predCount;
          while (pos > 0 && this.animalPredNearDistSqs[pos - 1] > distSq) {
            this.animalPredNearDistSqs[pos] = this.animalPredNearDistSqs[pos - 1];
            this.animalPredNearIndices[pos] = this.animalPredNearIndices[pos - 1];
            pos--;
          }
          this.animalPredNearDistSqs[pos] = distSq;
          this.animalPredNearIndices[pos] = i;
          predCount++;
        } else if (distSq < this.animalPredNearDistSqs[maxPredSlots - 1]) {
          let pos = maxPredSlots - 1;
          while (pos > 0 && this.animalPredNearDistSqs[pos - 1] > distSq) {
            this.animalPredNearDistSqs[pos] = this.animalPredNearDistSqs[pos - 1];
            this.animalPredNearIndices[pos] = this.animalPredNearIndices[pos - 1];
            pos--;
          }
          this.animalPredNearDistSqs[pos] = distSq;
          this.animalPredNearIndices[pos] = i;
        }
      }
    }

    // Sync Herbivore InstancedMesh
    if (herbCount > 0 || this.prevAnimalHerbCount > 0) {
      for (let slot = 0; slot < herbCount; slot++) {
        const a = this.animals[this.animalHerbNearIndices[slot]];
        const trot = Math.abs(Math.sin(elapsed * (3.2 + a.speed * 1.6) + a.phase)) * 0.1;
        _dummy.position.set(a.x, a.y + trot, a.z);
        _dummy.rotation.set(0, a.yaw, 0);
        _dummy.scale.setScalar(a.scale);
        _dummy.updateMatrix();
        this.animalHerbInst.setMatrixAt(slot, _dummy.matrix);
        _tmpColor.setHex(a.colorHex);
        this.animalHerbInst.setColorAt(slot, _tmpColor);
      }
      const clearEnd = Math.min(maxHerbSlots, Math.max(herbCount, this.prevAnimalHerbCount));
      for (let slot = herbCount; slot < clearEnd; slot++) {
        this.animalHerbInst.setMatrixAt(slot, _zeroScaleMat);
      }
      this.animalHerbInst.count = herbCount;
      this.animalHerbInst.visible = herbCount > 0;
      this.animalHerbInst.instanceMatrix.needsUpdate = true;
      if (herbCount > 0 && this.animalHerbInst.instanceColor) {
        this.animalHerbInst.instanceColor.needsUpdate = true;
      }
    } else {
      this.animalHerbInst.visible = false;
    }
    this.prevAnimalHerbCount = herbCount;

    // Sync Predator InstancedMesh
    if (predCount > 0 || this.prevAnimalPredCount > 0) {
      for (let slot = 0; slot < predCount; slot++) {
        const a = this.animals[this.animalPredNearIndices[slot]];
        const trot = Math.abs(Math.sin(elapsed * (3.4 + a.speed * 1.5) + a.phase)) * 0.08;
        _dummy.position.set(a.x, a.y + trot, a.z);
        _dummy.rotation.set(0, a.yaw, 0);
        _dummy.scale.setScalar(a.scale);
        _dummy.updateMatrix();
        this.animalPredInst.setMatrixAt(slot, _dummy.matrix);
        _tmpColor.setHex(a.colorHex);
        this.animalPredInst.setColorAt(slot, _tmpColor);
      }
      const clearEnd = Math.min(maxPredSlots, Math.max(predCount, this.prevAnimalPredCount));
      for (let slot = predCount; slot < clearEnd; slot++) {
        this.animalPredInst.setMatrixAt(slot, _zeroScaleMat);
      }
      this.animalPredInst.count = predCount;
      this.animalPredInst.visible = predCount > 0;
      this.animalPredInst.instanceMatrix.needsUpdate = true;
      if (predCount > 0 && this.animalPredInst.instanceColor) {
        this.animalPredInst.instanceColor.needsUpdate = true;
      }
    } else {
      this.animalPredInst.visible = false;
    }
    this.prevAnimalPredCount = predCount;
  }

  private updateFish(
    elapsed: number,
    dt: number,
    cameraPos?: THREE.Vector3,
    cameraFrustum?: THREE.Frustum
  ): void {
    const cullDistSqMax = this.maxFishCullDist * this.maxFishCullDist;
    const maxSlots = this.maxRenderedFish;
    let nearCount = 0;

    for (let i = 0; i < this.fishList.length; i++) {
      const f = this.fishList[i];
      if (f.waterKind === 'river') {
        f.riverT += f.riverSpeedT * f.riverDir * dt;
        if (f.riverT >= 1) {
          f.riverT = 1;
          f.riverDir = -1;
        } else if (f.riverT <= 0) {
          f.riverT = 0;
          f.riverDir = 1;
        }
        f.x = THREE.MathUtils.lerp(f.segAx, f.segBx, f.riverT);
        f.z = THREE.MathUtils.lerp(f.segAz, f.segBz, f.riverT);
        f.y = f.baseY - f.depthOffset + Math.sin(elapsed * 2.1 + f.phase) * 0.08;
        f.yaw = Math.atan2((f.segBx - f.segAx) * f.riverDir, (f.segBz - f.segAz) * f.riverDir);
      } else {
        f.angle += f.angularSpeed * dt;
        f.x = f.centerX + Math.cos(f.angle) * f.radiusX;
        f.z = f.centerZ + Math.sin(f.angle) * f.radiusZ;
        f.y = f.baseY - f.depthOffset + Math.sin(elapsed * 2.4 + f.phase) * 0.09;
        const vx = -Math.sin(f.angle) * f.radiusX * f.angularSpeed;
        const vz = Math.cos(f.angle) * f.radiusZ * f.angularSpeed;
        f.yaw = Math.atan2(vx, vz);
      }

      let distSq = 0;
      if (cameraPos) {
        const dx = f.x - cameraPos.x;
        const dy = f.y - cameraPos.y;
        const dz = f.z - cameraPos.z;
        distSq = dx * dx + dy * dy + dz * dz;
        if (distSq > cullDistSqMax) continue;
      }
      if (cameraFrustum) {
        _cullSphere.center.set(f.x, f.y, f.z);
        _cullSphere.radius = 2.0;
        if (!cameraFrustum.intersectsSphere(_cullSphere)) continue;
      }

      if (nearCount < maxSlots) {
        let pos = nearCount;
        while (pos > 0 && this.fishNearDistSqs[pos - 1] > distSq) {
          this.fishNearDistSqs[pos] = this.fishNearDistSqs[pos - 1];
          this.fishNearIndices[pos] = this.fishNearIndices[pos - 1];
          pos--;
        }
        this.fishNearDistSqs[pos] = distSq;
        this.fishNearIndices[pos] = i;
        nearCount++;
      } else if (distSq < this.fishNearDistSqs[maxSlots - 1]) {
        let pos = maxSlots - 1;
        while (pos > 0 && this.fishNearDistSqs[pos - 1] > distSq) {
          this.fishNearDistSqs[pos] = this.fishNearDistSqs[pos - 1];
          this.fishNearIndices[pos] = this.fishNearIndices[pos - 1];
          pos--;
        }
        this.fishNearDistSqs[pos] = distSq;
        this.fishNearIndices[pos] = i;
      }
    }

    if (nearCount === 0 && this.prevFishCount === 0) {
      this.fishInst.visible = false;
      return;
    }

    for (let slot = 0; slot < nearCount; slot++) {
      const f = this.fishList[this.fishNearIndices[slot]];
      const swimWiggle = Math.sin(elapsed * 7.5 + f.phase) * 0.16;
      _dummy.position.set(f.x, f.y, f.z);
      _dummy.rotation.set(0, f.yaw + swimWiggle, 0);
      _dummy.scale.setScalar(f.scale);
      _dummy.updateMatrix();
      this.fishInst.setMatrixAt(slot, _dummy.matrix);
      _tmpColor.setHex(f.colorHex);
      this.fishInst.setColorAt(slot, _tmpColor);
    }

    const clearEnd = Math.min(maxSlots, Math.max(nearCount, this.prevFishCount));
    for (let slot = nearCount; slot < clearEnd; slot++) {
      this.fishInst.setMatrixAt(slot, _zeroScaleMat);
    }

    const hasFish = nearCount > 0;
    this.fishInst.count = nearCount;
    this.fishInst.visible = hasFish;
    this.fishInst.instanceMatrix.needsUpdate = true;
    if (hasFish && this.fishInst.instanceColor) {
      this.fishInst.instanceColor.needsUpdate = true;
    }
    this.prevFishCount = nearCount;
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

  public setFullWorldMode(enabled: boolean): void {
    this.fullWorldMode = enabled;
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
