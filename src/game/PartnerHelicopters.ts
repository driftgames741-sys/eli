import * as THREE from 'three';
import type { PartnerSoundSample } from './AudioEngine';
import {
  animateAviationLights,
  createPartnerHelicopterRig,
  type PartnerHelicopterRig,
  type PartnerHelicopterVariant,
} from './HelicopterModel';
import {
  getSurfaceHeightAt,
  getTerrainHeight,
  getWaterLevelAt,
  isOverWater,
  OCEAN_LEVEL,
  PARTNER_BASE_PADS,
  WORLD_MAP_BOUNDS,
} from './WorldData';
import {
  clampPartnerFlightTuning,
  DEFAULT_PARTNER_FLIGHT_TUNING,
} from './FlightTuning';
import type {
  BuildingCollider,
  EngineStatus,
  GamePhase,
  PartnerCommandMode,
  PartnerHelicopterTelemetry,
  PartnerId,
  PartnerUnitFlightTuning,
  TreeCollider,
  WeatherMode,
} from './types';

export interface PartnerImpactCallback {
  (
    x: number,
    y: number,
    z: number,
    severity: number,
    callsign: string,
    structureLabel: string,
    hullPercent: number,
    criticalRtb: boolean
  ): void;
}

interface PartnerUnit {
  id: PartnerId;
  callsign: string;
  label: string;
  accentColor: string;
  rig: PartnerHelicopterRig;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  prevVelX: number;
  prevVelZ: number;
  smoothedFwdAccel: number;
  yaw: number;
  yawRate: number;
  pitch: number;
  roll: number;
  rotorRpm: number;
  engineState: EngineStatus;
  engineSpoolDelay: number;
  wobblePitch: number;
  wobbleRoll: number;
  wobbleYawRate: number;
  collisionRadius: number;
  collisionHeight: number;
  mode: PartnerCommandMode;
  postTakeoffMode: 'FOLLOW' | 'GOTO_ORBIT' | 'RETURN_TO_PLAYER';
  takeoffClimbTimer: number;
  takeoffClearAlt: number;
  homePadX: number;
  homePadY: number;
  homePadZ: number;
  homePadYaw: number;
  targetX: number;
  targetZ: number;
  orbitAngle: number;
  orbitPhaseOffset: number;
  formationLateral: number;
  formationBack: number;
  altitudeBias: number;
  cruiseAltSeed: number;
  approachSign: number;
  spotlightOn: boolean;
  spotlightHitPos: THREE.Vector3;
  collisionRecoveryTimer: number;
  playerCollisionCooldown: number;
  impactCooldown: number;
  hull: number;
  criticalRtbNotified: boolean;
  lightPhaseOffset: number;
}

const PARTNER_SPECS: ReadonlyArray<{
  id: PartnerId;
  callsign: string;
  label: string;
  variant: PartnerHelicopterVariant;
  accentColor: string;
  collisionRadius: number;
  collisionHeight: number;
  groundPadOffset: number;
  formationLateral: number;
  formationBack: number;
  altitudeBias: number;
  orbitPhaseOffset: number;
  lightPhaseOffset: number;
  approachSign: number;
  takeoffClearOffset: number;
}> = [
  {
    id: 'wingman_1',
    callsign: 'ELI-1',
    label: 'Eli 1',
    variant: 'mako_eli1',
    accentColor: '#10b981',
    collisionRadius: 3.45,
    collisionHeight: 4.35,
    groundPadOffset: 0.28,
    formationLateral: -34,
    formationBack: 26,
    altitudeBias: 14,
    orbitPhaseOffset: 0,
    lightPhaseOffset: 0.43,
    approachSign: -1,
    takeoffClearOffset: 24,
  },
  {
    id: 'wingman_2',
    callsign: 'ELI-2',
    label: 'Eli 2',
    variant: 'chinook_rfs',
    accentColor: '#f59e0b',
    collisionRadius: 4.5,
    collisionHeight: 4.6,
    groundPadOffset: 0.28,
    formationLateral: 36,
    formationBack: 34,
    altitudeBias: 28,
    orbitPhaseOffset: Math.PI,
    lightPhaseOffset: 0.91,
    approachSign: 1,
    takeoffClearOffset: 38,
  },
];

// Reusable scratch objects (zero per-frame GC allocations)
const _upVec = new THREE.Vector3(0, 1, 0);
const _cullSphere = new THREE.Sphere(new THREE.Vector3(), 24);
const _lensWorld = new THREE.Vector3();
const _beamDir = new THREE.Vector3();
const _beamTarget = new THREE.Vector3();

const ORBIT_RADIUS = 58;
const ORBIT_ARRIVAL_DIST = 92;
const IDLE_ROTOR_RPM = 0;
const GRID_CELL_SIZE = 150;

function gridCellKey(cx: number, cz: number): number {
  return (cx + 512) * 1024 + (cz + 512);
}

export class PartnerHelicopters {
  public readonly root = new THREE.Group();

  private fullWorldMode = false;

  public setFullWorldMode(enabled: boolean): void {
    this.fullWorldMode = enabled;
    if (enabled) {
      for (let i = 0; i < this.units.length; i++) {
        this.units[i].rig.root.visible = true;
      }
    }
  }

  private readonly units: PartnerUnit[] = [];
  private readonly colliders: BuildingCollider[];
  private readonly treeColliders: TreeCollider[];
  private readonly buildingGrid = new Map<number, number[]>();
  private readonly treeGrid = new Map<number, number[]>();
  private readonly buildingVisitedStamp: Int32Array;
  private readonly treeVisitedStamp: Int32Array;
  private readonly nearBuildingIndices: number[] = [];
  private readonly nearTreeIndices: number[] = [];
  private queryStamp = 1;

  private readonly telemetryCache: PartnerHelicopterTelemetry[];
  private readonly audioSnapshots: PartnerSoundSample[] = [
    { posX: 0, posY: 0, posZ: 0, rotorRpm: 0, speedNorm: 0 },
    { posX: 0, posY: 0, posZ: 0, rotorRpm: 0, speedNorm: 0 },
  ];
  private readonly livingWorldSnapshots: Array<{
    x: number;
    y: number;
    z: number;
    vy: number;
    speed: number;
    rotorRpm: number;
    engineStatus: EngineStatus;
    isJet: boolean;
  }> = [
    { x: 0, y: 0, z: 0, vy: 0, speed: 0, rotorRpm: 0, engineStatus: 'OFF', isJet: false },
    { x: 0, y: 0, z: 0, vy: 0, speed: 0, rotorRpm: 0, engineStatus: 'OFF', isJet: false },
  ];
  private playerHoverLoiterTimer = 0;
  private eli1Tuning: PartnerUnitFlightTuning = { ...DEFAULT_PARTNER_FLIGHT_TUNING };
  private eli2Tuning: PartnerUnitFlightTuning = { ...DEFAULT_PARTNER_FLIGHT_TUNING };

  constructor(
    colliders: BuildingCollider[],
    treeColliders: TreeCollider[],
    maxAnisotropy: number,
    baseSpawnX = -4860,
    baseSpawnZ = 2260
  ) {
    this.colliders = colliders;
    this.treeColliders = treeColliders;
    this.buildingVisitedStamp = new Int32Array(colliders.length);
    this.treeVisitedStamp = new Int32Array(treeColliders.length);

    // Populate O(1) 2D Spatial Hash Grids once at startup (60 FPS collision & obstacle lookahead)
    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i];
      const cx0 = Math.floor(c.minX / GRID_CELL_SIZE);
      const cx1 = Math.floor(c.maxX / GRID_CELL_SIZE);
      const cz0 = Math.floor(c.minZ / GRID_CELL_SIZE);
      const cz1 = Math.floor(c.maxZ / GRID_CELL_SIZE);
      for (let cx = cx0; cx <= cx1; cx++) {
        for (let cz = cz0; cz <= cz1; cz++) {
          const key = gridCellKey(cx, cz);
          let bucket = this.buildingGrid.get(key);
          if (!bucket) {
            bucket = [];
            this.buildingGrid.set(key, bucket);
          }
          bucket.push(i);
        }
      }
    }

    for (let i = 0; i < treeColliders.length; i++) {
      const t = treeColliders[i];
      const cx0 = Math.floor((t.x - t.canopyRadius) / GRID_CELL_SIZE);
      const cx1 = Math.floor((t.x + t.canopyRadius) / GRID_CELL_SIZE);
      const cz0 = Math.floor((t.z - t.canopyRadius) / GRID_CELL_SIZE);
      const cz1 = Math.floor((t.z + t.canopyRadius) / GRID_CELL_SIZE);
      for (let cx = cx0; cx <= cx1; cx++) {
        for (let cz = cz0; cz <= cz1; cz++) {
          const key = gridCellKey(cx, cz);
          let bucket = this.treeGrid.get(key);
          if (!bucket) {
            bucket = [];
            this.treeGrid.set(key, bucket);
          }
          bucket.push(i);
        }
      }
    }

    this.telemetryCache = PARTNER_SPECS.map((spec, idx) => {
      const rig = createPartnerHelicopterRig(maxAnisotropy, spec.variant);
      this.root.add(rig.root);
      this.root.add(rig.searchlightCone);
      this.root.add(rig.searchlightGroundPool);

      const padSpec = PARTNER_BASE_PADS.find((p) => p.partnerId === spec.id);
      const homeX = padSpec?.x ?? baseSpawnX + (idx === 0 ? -2 : 56);
      const homeZ = padSpec?.z ?? baseSpawnZ + (idx === 0 ? -48 : -6);
      const homeYaw = padSpec?.yaw ?? -Math.PI * 0.28;
      const homeY = getTerrainHeight(homeX, homeZ) + spec.groundPadOffset;

      rig.updateLandingGear?.(0, 1);
      rig.root.position.set(homeX, homeY, homeZ);
      rig.root.rotation.order = 'YXZ';
      rig.root.rotation.set(0, homeYaw, 0);

      const unit: PartnerUnit = {
        id: spec.id,
        callsign: spec.callsign,
        label: spec.label,
        accentColor: spec.accentColor,
        rig,
        pos: new THREE.Vector3(homeX, homeY, homeZ),
        vel: new THREE.Vector3(0, 0, 0),
        prevVelX: 0,
        prevVelZ: 0,
        smoothedFwdAccel: 0,
        yaw: homeYaw,
        yawRate: 0,
        pitch: 0,
        roll: 0,
        rotorRpm: IDLE_ROTOR_RPM,
        engineState: 'OFF',
        engineSpoolDelay: 0,
        wobblePitch: 0,
        wobbleRoll: 0,
        wobbleYawRate: 0,
        collisionRadius: spec.collisionRadius,
        collisionHeight: spec.collisionHeight,
        mode: 'LANDED_AT_BASE',
        postTakeoffMode: 'FOLLOW',
        takeoffClimbTimer: 0,
        takeoffClearAlt: homeY + spec.takeoffClearOffset,
        homePadX: homeX,
        homePadY: homeY,
        homePadZ: homeZ,
        homePadYaw: homeYaw,
        targetX: homeX,
        targetZ: homeZ,
        orbitAngle: spec.orbitPhaseOffset,
        orbitPhaseOffset: spec.orbitPhaseOffset,
        formationLateral: spec.formationLateral,
        formationBack: spec.formationBack,
        altitudeBias: spec.altitudeBias,
        cruiseAltSeed: spec.id === 'wingman_1' ? 0.0 : 2.1,
        approachSign: spec.approachSign,
        spotlightOn: false,
        spotlightHitPos: new THREE.Vector3(homeX, homeY, homeZ - 24),
        collisionRecoveryTimer: 0,
        playerCollisionCooldown: 0,
        impactCooldown: 0,
        hull: 100,
        criticalRtbNotified: false,
        lightPhaseOffset: spec.lightPhaseOffset,
      };
      this.units.push(unit);
      this.audioSnapshots[idx].posX = homeX;
      this.audioSnapshots[idx].posY = homeY;
      this.audioSnapshots[idx].posZ = homeZ;
      this.audioSnapshots[idx].rotorRpm = 0;
      this.audioSnapshots[idx].speedNorm = 0;

      return {
        id: spec.id,
        callsign: spec.callsign,
        label: spec.label,
        x: homeX,
        y: homeY,
        z: homeZ,
        yawRad: unit.yaw,
        mode: 'LANDED_AT_BASE',
        engineStatus: 'OFF',
        targetX: null,
        targetZ: null,
        spotlightOn: false,
        accentColor: spec.accentColor,
        distanceToPlayer: 0,
        hullPercent: 100,
      };
    });
  }

  private queryNearbyStructures(x: number, z: number, radius: number): void {
    this.nearBuildingIndices.length = 0;
    const stamp = ++this.queryStamp;
    if (stamp > 2000000000) {
      this.buildingVisitedStamp.fill(0);
      this.treeVisitedStamp.fill(0);
      this.queryStamp = 1;
    }
    const cx0 = Math.floor((x - radius) / GRID_CELL_SIZE);
    const cx1 = Math.floor((x + radius) / GRID_CELL_SIZE);
    const cz0 = Math.floor((z - radius) / GRID_CELL_SIZE);
    const cz1 = Math.floor((z + radius) / GRID_CELL_SIZE);
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cz = cz0; cz <= cz1; cz++) {
        const bucket = this.buildingGrid.get(gridCellKey(cx, cz));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const idx = bucket[i];
          if (this.buildingVisitedStamp[idx] !== this.queryStamp) {
            this.buildingVisitedStamp[idx] = this.queryStamp;
            this.nearBuildingIndices.push(idx);
          }
        }
      }
    }
  }

  private queryNearbyTrees(x: number, z: number, radius: number): void {
    this.nearTreeIndices.length = 0;
    const stamp = ++this.queryStamp;
    if (stamp > 2000000000) {
      this.buildingVisitedStamp.fill(0);
      this.treeVisitedStamp.fill(0);
      this.queryStamp = 1;
    }
    const cx0 = Math.floor((x - radius) / GRID_CELL_SIZE);
    const cx1 = Math.floor((x + radius) / GRID_CELL_SIZE);
    const cz0 = Math.floor((z - radius) / GRID_CELL_SIZE);
    const cz1 = Math.floor((z + radius) / GRID_CELL_SIZE);
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cz = cz0; cz <= cz1; cz++) {
        const bucket = this.treeGrid.get(gridCellKey(cx, cz));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const idx = bucket[i];
          if (this.treeVisitedStamp[idx] !== this.queryStamp) {
            this.treeVisitedStamp[idx] = this.queryStamp;
            this.nearTreeIndices.push(idx);
          }
        }
      }
    }
  }

  private issueAirborneOrder(
    u: PartnerUnit,
    nextMode: 'FOLLOW' | 'GOTO_ORBIT' | 'RETURN_TO_PLAYER',
    targetX: number,
    targetZ: number
  ): void {
    u.targetX = targetX;
    u.targetZ = targetZ;

    if (u.mode === 'LANDED_AT_BASE') {
      u.mode = 'TAKING_OFF';
      u.engineState = 'STARTING';
      u.engineSpoolDelay = u.id === 'wingman_1' ? 0.0 : 0.6;
      u.postTakeoffMode = nextMode;
      u.takeoffClimbTimer = 0;
      u.vel.set(0, 0, 0);
      u.criticalRtbNotified = false;
    } else if (u.mode === 'TAKING_OFF') {
      u.postTakeoffMode = nextMode;
    } else {
      u.mode = nextMode;
    }
  }

  public sendToPoint(ids: PartnerId[], worldX: number, worldZ: number): void {
    const clampedX = THREE.MathUtils.clamp(worldX, WORLD_MAP_BOUNDS.minX + 300, WORLD_MAP_BOUNDS.maxX - 300);
    const clampedZ = THREE.MathUtils.clamp(worldZ, WORLD_MAP_BOUNDS.minZ + 300, WORLD_MAP_BOUNDS.maxZ - 300);
    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i];
      if (!ids.includes(u.id)) continue;
      this.issueAirborneOrder(u, 'GOTO_ORBIT', clampedX, clampedZ);
      u.orbitAngle = Math.atan2(u.pos.z - clampedZ, u.pos.x - clampedX);
    }
  }

  public callToPlayer(ids: PartnerId[], playerX: number, playerZ: number): void {
    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i];
      if (!ids.includes(u.id)) continue;
      this.issueAirborneOrder(u, 'RETURN_TO_PLAYER', playerX, playerZ);
    }
  }

  public returnToPatrol(ids: PartnerId[], playerX = 0, playerZ = 0): void {
    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i];
      if (!ids.includes(u.id)) continue;
      this.issueAirborneOrder(u, 'FOLLOW', playerX, playerZ);
    }
  }

  public setFlightTuning(
    eli1: PartnerUnitFlightTuning,
    eli2: PartnerUnitFlightTuning
  ): void {
    this.eli1Tuning = clampPartnerFlightTuning(eli1);
    this.eli2Tuning = clampPartnerFlightTuning(eli2);
  }

  public returnToBase(ids: PartnerId[]): void {
    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i];
      if (!ids.includes(u.id)) continue;
      if (u.mode === 'LANDED_AT_BASE') continue;
      u.mode = 'RETURNING_TO_BASE';
      u.targetX = u.homePadX;
      u.targetZ = u.homePadZ;
    }
  }

  public resetToBase(): void {
    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i];
      u.mode = 'LANDED_AT_BASE';
      u.postTakeoffMode = 'FOLLOW';
      u.takeoffClimbTimer = 0;
      u.pos.set(u.homePadX, u.homePadY, u.homePadZ);
      u.vel.set(0, 0, 0);
      u.prevVelX = 0;
      u.prevVelZ = 0;
      u.smoothedFwdAccel = 0;
      u.yaw = u.homePadYaw;
      u.yawRate = 0;
      u.pitch = 0;
      u.roll = 0;
      u.rotorRpm = IDLE_ROTOR_RPM;
      u.engineState = 'OFF';
      u.engineSpoolDelay = 0;
      u.wobblePitch = 0;
      u.wobbleRoll = 0;
      u.wobbleYawRate = 0;
      u.targetX = u.homePadX;
      u.targetZ = u.homePadZ;
      u.collisionRecoveryTimer = 0;
      u.playerCollisionCooldown = 0;
      u.impactCooldown = 0;
      u.hull = 100;
      u.criticalRtbNotified = false;

      u.rig.updateLandingGear?.(0, 1);
      u.rig.root.position.copy(u.pos);
      u.rig.root.rotation.order = 'YXZ';
      u.rig.root.rotation.set(0, u.yaw, 0);

      const tel = this.telemetryCache[i];
      tel.x = u.pos.x;
      tel.y = u.pos.y;
      tel.z = u.pos.z;
      tel.yawRad = u.yaw;
      tel.mode = 'LANDED_AT_BASE';
      tel.engineStatus = 'OFF';
      tel.targetX = null;
      tel.targetZ = null;
      tel.hullPercent = 100;

      this.audioSnapshots[i].posX = u.pos.x;
      this.audioSnapshots[i].posY = u.pos.y;
      this.audioSnapshots[i].posZ = u.pos.z;
      this.audioSnapshots[i].rotorRpm = 0;
      this.audioSnapshots[i].speedNorm = 0;
    }
  }

  public syncSearchlightsImmediate(wingmenSpotlightOn: boolean): void {
    const shouldBeOn = wingmenSpotlightOn;
    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i];
      const rig = u.rig;
      u.spotlightOn = shouldBeOn;
      this.telemetryCache[i].spotlightOn = shouldBeOn;
      if (!shouldBeOn) {
        rig.searchlightCone.visible = false;
        (rig.searchlightCone.material as THREE.MeshBasicMaterial).opacity = 0;
        rig.searchlightGroundPool.visible = false;
        (rig.searchlightGroundPool.material as THREE.MeshBasicMaterial).opacity = 0;
        rig.searchlightBulbMat.emissiveIntensity = 0;
      } else {
        rig.searchlightBulbMat.emissiveIntensity = 2.8;
      }
    }
  }

  private applyImpactDamage(
    u: PartnerUnit,
    hitX: number,
    hitY: number,
    hitZ: number,
    impactSpeed: number,
    structureLabel: string,
    onPartnerImpact?: PartnerImpactCallback
  ): void {
    if (u.impactCooldown > 0 || impactSpeed < 3.2) return;
    u.impactCooldown = 0.72;
    const dmg = THREE.MathUtils.clamp(Math.round(impactSpeed * 0.85), 3, 20);
    u.hull = Math.max(10, u.hull - dmg);

    let criticalRtb = false;
    if (
      u.hull <= 28 &&
      !u.criticalRtbNotified &&
      u.mode !== 'RETURNING_TO_BASE' &&
      u.mode !== 'LANDED_AT_BASE'
    ) {
      u.criticalRtbNotified = true;
      u.mode = 'RETURNING_TO_BASE';
      u.targetX = u.homePadX;
      u.targetZ = u.homePadZ;
      criticalRtb = true;
    }

    onPartnerImpact?.(
      hitX,
      hitY,
      hitZ,
      impactSpeed,
      u.callsign,
      structureLabel,
      u.hull,
      criticalRtb
    );
  }

  private resolveSolidCollisionsForUnit(
    u: PartnerUnit,
    onPartnerImpact?: PartnerImpactCallback
  ): void {
    const unitRadius = u.collisionRadius;
    const unitHeight = u.collisionHeight;

    // 1. Building / Skyscraper / Dam / Hangar / Oil Rig Structure AABBs (Spatial Grid O(1))
    this.queryNearbyStructures(u.pos.x, u.pos.z, 92);
    for (let n = 0; n < this.nearBuildingIndices.length; n++) {
      const c = this.colliders[this.nearBuildingIndices[n]];
      if (u.pos.y >= c.topY - 0.12) continue;
      if (u.pos.y + unitHeight <= c.baseY + 0.12) continue;

      const closestX = THREE.MathUtils.clamp(u.pos.x, c.minX, c.maxX);
      const closestZ = THREE.MathUtils.clamp(u.pos.z, c.minZ, c.maxZ);
      const dx = u.pos.x - closestX;
      const dz = u.pos.z - closestZ;
      const distSqXZ = dx * dx + dz * dz;
      if (distSqXZ >= unitRadius * unitRadius) continue;

      const impactSpeed = Math.hypot(u.vel.x, u.vel.y, u.vel.z);

      // Rooftop / helideck top collision (when descending onto structure crown)
      if (u.pos.y >= c.topY - 2.15 && u.vel.y <= 3.5) {
        u.pos.y = c.topY + 0.14;
        const downImpact = Math.max(0, -u.vel.y);
        u.vel.y = Math.max(3.8, downImpact * 0.45 + 3.2);
        u.vel.x *= 0.78;
        u.vel.z *= 0.78;
        if (downImpact > 2.8) {
          u.wobblePitch += 0.22;
          u.wobbleRoll += (Math.random() - 0.5) * 0.24;
          u.collisionRecoveryTimer = 1.25;
          this.applyImpactDamage(
            u,
            u.pos.x,
            c.topY,
            u.pos.z,
            downImpact,
            c.id.includes('oilrig') ? 'Plataforma Offshore' : 'Topo Estrutural',
            onPartnerImpact
          );
        }
        continue;
      }

      if (distSqXZ > 1e-6) {
        const distXZ = Math.sqrt(distSqXZ);
        const nx = dx / distXZ;
        const nz = dz / distXZ;
        u.pos.x = closestX + nx * (unitRadius + 0.15);
        u.pos.z = closestZ + nz * (unitRadius + 0.15);

        const vn = u.vel.x * nx + u.vel.z * nz;
        if (vn < 0) {
          u.vel.x -= 1.52 * vn * nx;
          u.vel.z -= 1.52 * vn * nz;
        } else {
          u.vel.x += nx * 3.5;
          u.vel.z += nz * 3.5;
        }
        u.vel.x *= 0.74;
        u.vel.z *= 0.74;
        u.vel.y = Math.max(u.vel.y, 4.4);
        u.wobbleRoll += (nx * Math.cos(u.yaw) - nz * Math.sin(u.yaw)) * -0.32;
        u.wobblePitch += 0.24;
        u.wobbleYawRate += (Math.random() - 0.5) * 1.1;
        u.collisionRecoveryTimer = 1.45;
        this.applyImpactDamage(
          u,
          closestX,
          u.pos.y + 1.2,
          closestZ,
          impactSpeed,
          c.id.includes('oilrig') ? 'Plataforma Offshore' : 'Edifício / Estrutura',
          onPartnerImpact
        );
      } else {
        // Inside AABB core fallback: push out nearest horizontal/top face
        const penLeft = Math.abs(u.pos.x - (c.minX - unitRadius));
        const penRight = Math.abs(c.maxX + unitRadius - u.pos.x);
        const penFront = Math.abs(u.pos.z - (c.minZ - unitRadius));
        const penBack = Math.abs(c.maxZ + unitRadius - u.pos.z);
        const penTop = Math.abs(c.topY - u.pos.y);
        const minPen = Math.min(penLeft, penRight, penFront, penBack, penTop);

        if (minPen === penTop) {
          u.pos.y = c.topY + 0.15;
          u.vel.y = Math.max(4.5, Math.abs(u.vel.y) * 0.45 + 4.0);
        } else if (minPen === penLeft) {
          u.pos.x = c.minX - unitRadius - 0.15;
          u.vel.x = -Math.abs(u.vel.x) * 0.5 - 4.5;
          u.wobbleRoll += 0.3;
        } else if (minPen === penRight) {
          u.pos.x = c.maxX + unitRadius + 0.15;
          u.vel.x = Math.abs(u.vel.x) * 0.5 + 4.5;
          u.wobbleRoll -= 0.3;
        } else if (minPen === penFront) {
          u.pos.z = c.minZ - unitRadius - 0.15;
          u.vel.z = -Math.abs(u.vel.z) * 0.5 - 4.5;
          u.wobblePitch += 0.28;
        } else {
          u.pos.z = c.maxZ + unitRadius + 0.15;
          u.vel.z = Math.abs(u.vel.z) * 0.5 + 4.5;
          u.wobblePitch -= 0.28;
        }
        u.vel.y = Math.max(u.vel.y, 4.6);
        u.collisionRecoveryTimer = 1.45;
        this.applyImpactDamage(
          u,
          u.pos.x,
          u.pos.y + 1.2,
          u.pos.z,
          impactSpeed,
          c.id.includes('oilrig') ? 'Plataforma Offshore' : 'Edifício / Estrutura',
          onPartnerImpact
        );
      }
    }

    // 2. Colossal Forest Trees (Cylinder Trunk + Crown Envelope via Spatial Grid)
    this.queryNearbyTrees(u.pos.x, u.pos.z, 36);
    for (let n = 0; n < this.nearTreeIndices.length; n++) {
      const t = this.treeColliders[this.nearTreeIndices[n]];
      if (u.pos.y >= t.topY - 0.2) continue;
      if (u.pos.y + unitHeight <= t.baseY + 0.2) continue;

      const inCrown = u.pos.y + 1.5 >= t.canopyBaseY;
      const treeRad = inCrown ? t.canopyRadius * 0.86 : t.trunkRadius;
      const minSep = treeRad + unitRadius;
      const dx = u.pos.x - t.x;
      const dz = u.pos.z - t.z;
      const distSq = dx * dx + dz * dz;
      if (distSq >= minSep * minSep) continue;

      const impactSpeed = Math.hypot(u.vel.x, u.vel.y, u.vel.z);
      if (u.pos.y >= t.topY - 2.4 && u.vel.y <= 3.0) {
        u.pos.y = t.topY + 0.25;
        u.vel.y = Math.max(4.6, Math.abs(u.vel.y) * 0.4 + 4.0);
        u.wobblePitch += 0.2;
        u.collisionRecoveryTimer = 1.1;
        this.applyImpactDamage(
          u,
          u.pos.x,
          t.topY,
          u.pos.z,
          Math.max(0, -u.vel.y) + 2.5,
          'Copa da Floresta',
          onPartnerImpact
        );
        continue;
      }

      const dist = Math.max(0.05, Math.sqrt(distSq));
      const nx = dx / dist;
      const nz = dz / dist;
      u.pos.x = t.x + nx * (minSep + 0.15);
      u.pos.z = t.z + nz * (minSep + 0.15);

      const vn = u.vel.x * nx + u.vel.z * nz;
      if (vn < 0) {
        u.vel.x -= 1.48 * vn * nx;
        u.vel.z -= 1.48 * vn * nz;
      } else {
        u.vel.x += nx * 3.2;
        u.vel.z += nz * 3.2;
      }
      u.vel.x *= 0.68;
      u.vel.z *= 0.68;
      u.vel.y = Math.max(u.vel.y, 4.8);
      u.wobbleRoll += (Math.random() - 0.5) * 0.34;
      u.wobblePitch += 0.22;
      u.wobbleYawRate += (Math.random() - 0.5) * 1.2;
      u.collisionRecoveryTimer = 1.25;
      this.applyImpactDamage(
        u,
        t.x + nx * treeRad,
        u.pos.y + 1.0,
        t.z + nz * treeRad,
        impactSpeed,
        'Árvore Gigante',
        onPartnerImpact
      );
    }

    // 3. Terrain Slope & Water Surface Collision (exempt smooth pad touchdown & takeoff)
    const nearOwnPad =
      Math.hypot(u.pos.x - u.homePadX, u.pos.z - u.homePadZ) < 12 &&
      (u.mode === 'TAKING_OFF' || u.mode === 'RETURNING_TO_BASE');
    if (nearOwnPad) {
      if (u.pos.y < u.homePadY) {
        u.pos.y = u.homePadY;
        if (u.vel.y < 0) u.vel.y = 0;
      }
    } else {
      const groundH = getTerrainHeight(u.pos.x, u.pos.z);
      const waterH = getWaterLevelAt(u.pos.x, u.pos.z);
      const waterLevel = waterH ?? -9999;
      const floorH = Math.max(groundH, waterLevel) + 0.68;
      if (u.pos.y < floorH) {
        const hitWater = isOverWater(u.pos.x, u.pos.z) && waterLevel >= groundH;
        const downImpact = Math.max(0, -u.vel.y);
        const totalSpeed = Math.hypot(u.vel.x, u.vel.y, u.vel.z);
        u.pos.y = floorH;

        if (hitWater) {
          u.vel.y = Math.max(3.8, downImpact * 0.48 + 3.4);
          u.vel.x *= 0.72;
          u.vel.z *= 0.72;
        } else {
          // Terrain normal rebound along hillside slope
          const hL = getTerrainHeight(u.pos.x - 2.0, u.pos.z);
          const hR = getTerrainHeight(u.pos.x + 2.0, u.pos.z);
          const hD = getTerrainHeight(u.pos.x, u.pos.z - 2.0);
          const hU = getTerrainHeight(u.pos.x, u.pos.z + 2.0);
          const gx = (hL - hR) * 0.25;
          const gz = (hD - hU) * 0.25;
          const nLen = Math.hypot(gx, 1, gz) || 1;
          const tnx = gx / nLen;
          const tny = 1 / nLen;
          const tnz = gz / nLen;
          const vn = u.vel.x * tnx + u.vel.y * tny + u.vel.z * tnz;
          if (vn < 0) {
            u.vel.x -= 1.42 * vn * tnx;
            u.vel.y -= 1.42 * vn * tny;
            u.vel.z -= 1.42 * vn * tnz;
          }
          u.vel.y = Math.max(u.vel.y, 4.2 + downImpact * 0.35);
          u.vel.x *= 0.68;
          u.vel.z *= 0.68;
        }

        if (downImpact > 2.6 || totalSpeed > 7.5) {
          u.wobblePitch += (Math.random() - 0.5) * 0.24;
          u.wobbleRoll += (Math.random() - 0.5) * 0.28;
          u.collisionRecoveryTimer = 1.15;
          this.applyImpactDamage(
            u,
            u.pos.x,
            floorH,
            u.pos.z,
            Math.max(downImpact, totalSpeed * 0.45),
            hitWater ? 'Superfície da Água' : 'Terreno / Encosta',
            onPartnerImpact
          );
        }
      }
    }
  }

  public update(params: {
    elapsedSec: number;
    dt: number;
    nightFactor: number;
    duskFactor: number;
    weather: WeatherMode;
    wingmenSpotlightOn: boolean;
    playerPos: THREE.Vector3;
    playerVel: THREE.Vector3;
    playerYaw: number;
    playerIsLanded: boolean;
    playerCollisionRadius?: number;
    playerCollisionHeight?: number;
    phase: GamePhase;
    cameraPos: THREE.Vector3;
    cameraFrustum: THREE.Frustum;
    onPlayerImpact: (severity: number, callsign: string) => void;
    onPartnerImpact?: PartnerImpactCallback;
  }): void {
    const {
      elapsedSec,
      dt: rawDt,
      nightFactor,
      duskFactor,
      weather,
      wingmenSpotlightOn,
      playerPos,
      playerVel,
      playerYaw,
      playerIsLanded,
      playerCollisionRadius = 3.7,
      playerCollisionHeight = 3.6,
      phase,
      cameraPos,
      cameraFrustum,
      onPlayerImpact,
      onPartnerImpact,
    } = params;

    const dt = Math.min(Math.max(rawDt, 0.001), 0.05);

    const playerHorizSpeed = Math.hypot(playerVel.x, playerVel.z);
    if (playerIsLanded || playerHorizSpeed < 3.5) {
      this.playerHoverLoiterTimer = Math.min(20, this.playerHoverLoiterTimer + dt);
    } else {
      this.playerHoverLoiterTimer = Math.max(0, this.playerHoverLoiterTimer - dt * 2.5);
    }
    const patrolOverheadLoiter = this.playerHoverLoiterTimer > 2.4;

    // Partner spotlights obey 100% the exclusive manual player toggle (never auto-activated by weather/time)
    const shouldSpotlightBeOn = wingmenSpotlightOn;

    // Player forward & right vectors in XZ
    const pFwdX = -Math.sin(playerYaw);
    const pFwdZ = -Math.cos(playerYaw);
    const pRightX = Math.cos(playerYaw);
    const pRightZ = -Math.sin(playerYaw);

    const weatherGustScale =
      weather === 'STORM' ? 1.0 : weather === 'BLIZZARD' ? 0.85 : weather === 'FOG' ? 0.25 : 0.12;

    // 1. Update independent autonomous navigation, obstacle sensor & real aerodynamic flight physics
    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i];
      if (u.collisionRecoveryTimer > 0) u.collisionRecoveryTimer = Math.max(0, u.collisionRecoveryTimer - dt);
      if (u.playerCollisionCooldown > 0) u.playerCollisionCooldown = Math.max(0, u.playerCollisionCooldown - dt);
      if (u.impactCooldown > 0) u.impactCooldown = Math.max(0, u.impactCooldown - dt);

      // Parked standby on respective auxiliary helipad at Airbase HQ (progressive spool-down to 0 RPM + repairs)
      if (u.mode === 'LANDED_AT_BASE') {
        u.vel.set(0, 0, 0);
        u.prevVelX = 0;
        u.prevVelZ = 0;
        u.smoothedFwdAccel = 0;
        u.pos.set(u.homePadX, u.homePadY, u.homePadZ);
        if (u.engineState === 'STOPPING') {
          const stopRate = 0.095 + u.rotorRpm * 0.24;
          u.rotorRpm = Math.max(0, u.rotorRpm - stopRate * dt);
          if (u.rotorRpm <= 0.002) {
            u.rotorRpm = 0;
            u.engineState = 'OFF';
          }
        } else {
          u.rotorRpm = 0;
          u.engineState = 'OFF';
        }
        u.hull = Math.min(100, u.hull + dt * 12.0);
        if (u.hull >= 99) u.criticalRtbNotified = false;

        let yawDiff = u.homePadYaw - u.yaw;
        while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
        while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
        u.yawRate = THREE.MathUtils.damp(u.yawRate, yawDiff * 2.5, 5.0, dt);
        u.yaw += yawDiff * Math.min(1, dt * 3.5);

        u.wobblePitch = THREE.MathUtils.damp(u.wobblePitch, 0, 6.0, dt);
        u.wobbleRoll = THREE.MathUtils.damp(u.wobbleRoll, 0, 6.0, dt);
        u.wobbleYawRate = THREE.MathUtils.damp(u.wobbleYawRate, 0, 6.0, dt);
        u.pitch = THREE.MathUtils.damp(u.pitch, 0, 6.0, dt);
        u.roll = THREE.MathUtils.damp(u.roll, 0, 6.0, dt);
        continue;
      }

      u.prevVelX = u.vel.x;
      u.prevVelZ = u.vel.z;

      let goalX = u.pos.x;
      let goalZ = u.pos.z;
      let desiredCruiseAlt = u.pos.y;
      let maxHorizSpeed = 52;
      let goalBearingYaw = u.yaw;
      let isLandingFinal = false;

      if (u.mode === 'TAKING_OFF') {
        // Phase 1: Staggered ignition & slow-to-fast spool-up (0 -> 100%)
        // Phase 2: Light on skids -> Phase 3: Vertical lift-off -> Phase 4: Depart
        if (u.engineSpoolDelay > 0) {
          u.engineSpoolDelay = Math.max(0, u.engineSpoolDelay - dt);
        } else {
          const spoolRate = u.rotorRpm < 0.24 ? 0.17 : u.rotorRpm < 0.65 ? 0.25 : 0.31;
          u.rotorRpm = Math.min(1.0, u.rotorRpm + spoolRate * dt);
        }

        const spooled = u.rotorRpm >= 0.86;
        const lightOnSkids = !spooled && u.rotorRpm >= 0.76;
        if (spooled) {
          u.engineState = 'RUNNING';
          u.takeoffClimbTimer += dt;
        } else {
          u.engineState = 'STARTING';
        }

        goalX = u.homePadX;
        goalZ = u.homePadZ;
        maxHorizSpeed = spooled ? 4.5 : 0;
        desiredCruiseAlt = spooled
          ? u.takeoffClearAlt
          : lightOnSkids
            ? u.homePadY + 0.18
            : u.homePadY;
        goalBearingYaw = u.homePadYaw + u.approachSign * (spooled ? 0.62 : 0.04);

        if (spooled && u.pos.y >= u.takeoffClearAlt - 2.6 && u.takeoffClimbTimer > 1.85) {
          u.mode = u.postTakeoffMode;
        }
      } else {
        u.engineState = 'RUNNING';
        u.rotorRpm = THREE.MathUtils.damp(u.rotorRpm, 1.0, 2.6, dt);
      }

      if (u.mode === 'RETURN_TO_PLAYER') {
        u.targetX = playerPos.x;
        u.targetZ = playerPos.z;
        const slotX = playerPos.x + pRightX * u.formationLateral - pFwdX * u.formationBack;
        const slotZ = playerPos.z + pRightZ * u.formationLateral - pFwdZ * u.formationBack;
        const dx = slotX - u.pos.x;
        const dz = slotZ - u.pos.z;
        const dist = Math.hypot(dx, dz);

        if (dist < 78) {
          u.mode = 'FOLLOW';
        } else {
          const arcWeight = THREE.MathUtils.clamp((dist - 130) / 560, 0, 1);
          const lateralArc = u.approachSign * Math.min(340, dist * 0.36) * arcWeight;
          const perpX = dist > 0.1 ? -dz / dist : 0;
          const perpZ = dist > 0.1 ? dx / dist : 0;
          goalX = slotX + perpX * lateralArc;
          goalZ = slotZ + perpZ * lateralArc;
          maxHorizSpeed = dist > 650 ? 78 : 58;
        }
      }

      if (u.mode === 'GOTO_ORBIT') {
        const dx = u.targetX - u.pos.x;
        const dz = u.targetZ - u.pos.z;
        const distToTarget = Math.hypot(dx, dz);

        if (distToTarget > ORBIT_ARRIVAL_DIST) {
          const arcWeight = THREE.MathUtils.clamp((distToTarget - 140) / 560, 0, 1);
          const lateralArc = u.approachSign * Math.min(320, distToTarget * 0.34) * arcWeight;
          const perpX = distToTarget > 0.1 ? -dz / distToTarget : 0;
          const perpZ = distToTarget > 0.1 ? dx / distToTarget : 0;
          goalX = u.targetX + perpX * lateralArc;
          goalZ = u.targetZ + perpZ * lateralArc;
          maxHorizSpeed = distToTarget > 650 ? 74 : 54;
        } else {
          const angularRate = 0.24;
          u.orbitAngle = (u.orbitAngle + angularRate * dt) % (Math.PI * 2);
          const orbitAng = u.orbitAngle + u.orbitPhaseOffset * 0.25;
          goalX = u.targetX + Math.cos(orbitAng) * ORBIT_RADIUS;
          goalZ = u.targetZ + Math.sin(orbitAng) * ORBIT_RADIUS;
          maxHorizSpeed = 24;
        }

        const localSurf = Math.max(
          OCEAN_LEVEL,
          this.sampleCombinedSurfaceHeight(u.pos.x, u.pos.z, u.pos.y),
          this.sampleCombinedSurfaceHeight(goalX, goalZ, u.pos.y)
        );
        desiredCruiseAlt = Math.max(localSurf + 48 + u.altitudeBias * 0.35, 92 + u.altitudeBias * 0.4);
      } else if (u.mode === 'FOLLOW') {
        const rawSlotX = playerPos.x + pRightX * u.formationLateral - pFwdX * u.formationBack;
        const rawSlotZ = playerPos.z + pRightZ * u.formationLateral - pFwdZ * u.formationBack;
        const distFromSlot = Math.hypot(rawSlotX - u.pos.x, rawSlotZ - u.pos.z);

        if (distFromSlot > 155) {
          const dx = rawSlotX - u.pos.x;
          const dz = rawSlotZ - u.pos.z;
          const arcWeight = THREE.MathUtils.clamp((distFromSlot - 155) / 540, 0, 1);
          const lateralArc = u.approachSign * Math.min(310, distFromSlot * 0.34) * arcWeight;
          goalX = rawSlotX + (-dz / distFromSlot) * lateralArc;
          goalZ = rawSlotZ + (dx / distFromSlot) * lateralArc;
          maxHorizSpeed = distFromSlot > 650 ? 78 : 58;
        } else if (patrolOverheadLoiter) {
          const loiterAng = elapsedSec * 0.22 + u.orbitPhaseOffset;
          const loiterRadius = 72 + (u.id === 'wingman_1' ? 0 : 18);
          goalX = playerPos.x + Math.cos(loiterAng) * loiterRadius;
          goalZ = playerPos.z + Math.sin(loiterAng) * loiterRadius;
          maxHorizSpeed = 24;
        } else {
          const weaveLat = Math.sin(elapsedSec * 0.36 + u.cruiseAltSeed) * 5.5;
          const weaveBack = Math.cos(elapsedSec * 0.28 + u.cruiseAltSeed) * 4.5;
          goalX =
            playerPos.x +
            pRightX * (u.formationLateral + weaveLat) -
            pFwdX * (u.formationBack + weaveBack);
          goalZ =
            playerPos.z +
            pRightZ * (u.formationLateral + weaveLat) -
            pFwdZ * (u.formationBack + weaveBack);
          maxHorizSpeed = Math.max(46, playerHorizSpeed + 18);
        }
      } else if (u.mode === 'RETURNING_TO_BASE') {
        const dx = u.homePadX - u.pos.x;
        const dz = u.homePadZ - u.pos.z;
        const distToPad = Math.hypot(dx, dz);

        if (distToPad > 115) {
          const arcWeight = THREE.MathUtils.clamp((distToPad - 115) / 520, 0, 1);
          const lateralArc = u.approachSign * Math.min(240, distToPad * 0.3) * arcWeight;
          const perpX = distToPad > 0.1 ? -dz / distToPad : 0;
          const perpZ = distToPad > 0.1 ? dx / distToPad : 0;
          goalX = u.homePadX + perpX * lateralArc;
          goalZ = u.homePadZ + perpZ * lateralArc;
          maxHorizSpeed = distToPad > 650 ? 76 : 54;
        } else {
          // Final pad approach glideslope -> brief stabilized hover -> soft touchdown
          isLandingFinal = true;
          goalX = u.homePadX;
          goalZ = u.homePadZ;
          maxHorizSpeed = THREE.MathUtils.clamp(distToPad * 0.4, 3.8, 25);

          if (distToPad < 2.2) {
            desiredCruiseAlt = u.homePadY;
          } else {
            desiredCruiseAlt = u.homePadY + THREE.MathUtils.clamp(distToPad * 0.36, 2.0, 36);
          }

          if (
            distToPad < 1.25 &&
            Math.abs(u.pos.y - u.homePadY) < 0.48 &&
            Math.hypot(u.vel.x, u.vel.z) < 2.2
          ) {
            u.pos.set(u.homePadX, u.homePadY, u.homePadZ);
            u.vel.set(0, 0, 0);
            u.mode = 'LANDED_AT_BASE';
            u.engineState = 'STOPPING';
            continue;
          }
        }
      }

      // Compute horizontal velocity demand toward tactical goal
      const toGoalX = goalX - u.pos.x;
      const toGoalZ = goalZ - u.pos.z;
      const distToGoal = Math.hypot(toGoalX, toGoalZ);

      let desiredVx = 0;
      let desiredVz = 0;
      if (u.mode !== 'TAKING_OFF' && distToGoal > 0.35) {
        const rampDist = isLandingFinal ? 20 : 62;
        const speedRamp = THREE.MathUtils.clamp(
          distToGoal / rampDist,
          isLandingFinal ? 0.06 : 0.14,
          1.0
        );
        const speedMag = maxHorizSpeed * speedRamp;
        desiredVx = (toGoalX / distToGoal) * speedMag;
        desiredVz = (toGoalZ / distToGoal) * speedMag;
      }

      // Gentle formation velocity matching in close FOLLOW mode
      if (u.mode === 'FOLLOW' && !patrolOverheadLoiter && distToGoal < 90) {
        const matchWeight = THREE.MathUtils.clamp(1 - distToGoal / 95, 0.15, 0.72);
        desiredVx = THREE.MathUtils.lerp(desiredVx, desiredVx * 0.45 + playerVel.x, matchWeight * 0.55);
        desiredVz = THREE.MathUtils.lerp(desiredVz, desiredVz * 0.45 + playerVel.z, matchWeight * 0.55);
      }

      // Soft sibling separation outside hard collision radius
      if (u.mode !== 'TAKING_OFF') {
        const other = this.units[1 - i];
        const sepPx = u.pos.x - other.pos.x;
        const sepPz = u.pos.z - other.pos.z;
        const sepP = Math.hypot(sepPx, sepPz);
        if (sepP > 0.1 && sepP < 20) {
          const push = ((20 - sepP) / 20) * 15;
          desiredVx += (sepPx / sepP) * push;
          desiredVz += (sepPz / sepP) * push;
        }
      }

      if (u.mode === 'FOLLOW') {
        const dPlX = u.pos.x - playerPos.x;
        const dPlZ = u.pos.z - playerPos.z;
        const dPl = Math.hypot(dPlX, dPlZ);
        if (dPl > 0.1 && dPl < 18 && Math.abs(u.pos.y - playerPos.y) < 12) {
          const pushPl = ((18 - dPl) / 18) * 15;
          desiredVx += (dPlX / dPl) * pushPl;
          desiredVz += (dPlZ / dPl) * pushPl;
        }
      }

      // Proactive Forward & Below Obstacle Avoidance Cone (Spatial Grid O(1) — zero allocations)
      const spdNow = Math.hypot(u.vel.x, u.vel.z);
      const lookDirX = spdNow > 1.5 ? u.vel.x / spdNow : -Math.sin(u.yaw);
      const lookDirZ = spdNow > 1.5 ? u.vel.z / spdNow : -Math.cos(u.yaw);
      const rightLookX = -lookDirZ;
      const rightLookZ = lookDirX;

      const surfHere = this.sampleCombinedSurfaceHeight(u.pos.x, u.pos.z, u.pos.y);
      const surf18 = this.sampleCombinedSurfaceHeight(
        u.pos.x + lookDirX * 18,
        u.pos.z + lookDirZ * 18,
        u.pos.y
      );
      const surf48 = this.sampleCombinedSurfaceHeight(
        u.pos.x + lookDirX * 48,
        u.pos.z + lookDirZ * 48,
        u.pos.y
      );
      const surf92 = this.sampleCombinedSurfaceHeight(
        u.pos.x + lookDirX * 92,
        u.pos.z + lookDirZ * 92,
        u.pos.y
      );
      const surf142 = this.sampleCombinedSurfaceHeight(
        u.pos.x + lookDirX * 142,
        u.pos.z + lookDirZ * 142,
        u.pos.y
      );
      // +/- 22° forward cone whiskers
      const wCos = 0.927;
      const wSin = 0.375;
      const wlX = lookDirX * wCos - lookDirZ * wSin;
      const wlZ = lookDirX * wSin + lookDirZ * wCos;
      const wrX = lookDirX * wCos + lookDirZ * wSin;
      const wrZ = -lookDirX * wSin + lookDirZ * wCos;
      const surfWhiskerL = this.sampleCombinedSurfaceHeight(
        u.pos.x + wlX * 68,
        u.pos.z + wlZ * 68,
        u.pos.y
      );
      const surfWhiskerR = this.sampleCombinedSurfaceHeight(
        u.pos.x + wrX * 68,
        u.pos.z + wrZ * 68,
        u.pos.y
      );

      let highestTerrainAhead = Math.max(
        OCEAN_LEVEL,
        surfHere,
        surf18,
        surf48,
        surf92,
        surf142,
        surfWhiskerL,
        surfWhiskerR
      );

      if (u.mode !== 'TAKING_OFF') {
        const distHomePad = Math.hypot(u.homePadX - u.pos.x, u.homePadZ - u.pos.z);
        const allowPadSkim = isLandingFinal && distHomePad < 38;

        this.queryNearbyStructures(u.pos.x + lookDirX * 65, u.pos.z + lookDirZ * 65, 138);
        for (let n = 0; n < this.nearBuildingIndices.length; n++) {
          const c = this.colliders[this.nearBuildingIndices[n]];
          if (allowPadSkim && c.id !== 'airbase_hangar' && c.id !== 'airbase_tower' && c.id !== 'airbase_fuel_tanks') {
            continue;
          }
          if (c.topY <= u.pos.y - 6) continue;
          const cx = (c.minX + c.maxX) * 0.5;
          const cz = (c.minZ + c.maxZ) * 0.5;
          const rx = cx - u.pos.x;
          const rz = cz - u.pos.z;
          const fwdDist = rx * lookDirX + rz * lookDirZ;
          if (fwdDist < -6 || fwdDist > 142) continue;

          const sideDist = rx * rightLookX + rz * rightLookZ;
          const halfW = Math.abs((c.maxX - c.minX) * 0.5 * rightLookX) + Math.abs((c.maxZ - c.minZ) * 0.5 * rightLookZ);
          const clearance = halfW + 17;
          if (Math.abs(sideDist) < clearance) {
            highestTerrainAhead = Math.max(highestTerrainAhead, c.topY + 2);
            if (!isLandingFinal || distHomePad > 22) {
              const dodgeDir = sideDist >= 0 ? -1 : 1;
              const urgency = (1 - Math.max(0, fwdDist) / 142) * 30;
              desiredVx += rightLookX * dodgeDir * urgency;
              desiredVz += rightLookZ * dodgeDir * urgency;
            }
          }
        }

        // Giant trees forward corridor sensor
        if (!isLandingFinal) {
          this.queryNearbyTrees(u.pos.x + lookDirX * 48, u.pos.z + lookDirZ * 48, 92);
          for (let n = 0; n < this.nearTreeIndices.length; n++) {
            const t = this.treeColliders[this.nearTreeIndices[n]];
            if (t.topY <= u.pos.y - 5) continue;
            const rx = t.x - u.pos.x;
            const rz = t.z - u.pos.z;
            const fwdDist = rx * lookDirX + rz * lookDirZ;
            if (fwdDist < -4 || fwdDist > 92) continue;
            const sideDist = rx * rightLookX + rz * rightLookZ;
            const clearance = t.canopyRadius + 13;
            if (Math.abs(sideDist) < clearance) {
              highestTerrainAhead = Math.max(highestTerrainAhead, t.topY);
              const dodgeDir = sideDist >= 0 ? -1 : 1;
              const urgency = (1 - Math.max(0, fwdDist) / 92) * 15;
              desiredVx += rightLookX * dodgeDir * urgency;
              desiredVz += rightLookZ * dodgeDir * urgency;
            }
          }
        }
      }

      const minSafeAlt = isLandingFinal ? u.homePadY : highestTerrainAhead + 24;

      if (u.mode === 'TAKING_OFF') {
        desiredCruiseAlt = Math.max(desiredCruiseAlt, surfHere);
      } else if (u.mode === 'FOLLOW' || u.mode === 'RETURN_TO_PLAYER') {
        const organicWave = Math.sin(elapsedSec * 0.42 + u.cruiseAltSeed) * 3.2;
        const rawFollowAlt = Math.max(minSafeAlt, playerPos.y + u.altitudeBias + organicWave);
        const dynamicMaxFollowAlt = Math.max(1200, playerPos.y + 120);
        desiredCruiseAlt = THREE.MathUtils.clamp(rawFollowAlt, minSafeAlt, dynamicMaxFollowAlt);
      } else if (u.mode === 'RETURNING_TO_BASE') {
        if (!isLandingFinal) {
          desiredCruiseAlt = Math.max(minSafeAlt, u.homePadY + 56 + u.altitudeBias * 0.45);
        }
      } else {
        desiredCruiseAlt = Math.max(minSafeAlt, desiredCruiseAlt);
      }

      if (u.collisionRecoveryTimer > 0) {
        desiredCruiseAlt = Math.max(desiredCruiseAlt, u.pos.y + 15);
      }

      // Natural Hover lift & wind micro-oscillation (alive helicopter suspension in air)
      const hoverFactor =
        u.mode === 'TAKING_OFF' || isLandingFinal
          ? 0
          : 1 - THREE.MathUtils.smoothstep(spdNow, 2.5, 18.0);
      if (hoverFactor > 0.01) {
        const hoverBob =
          (Math.sin(elapsedSec * 1.45 + u.cruiseAltSeed) * 0.56 +
            Math.cos(elapsedSec * 2.35 + u.cruiseAltSeed * 1.7) * 0.24) *
          hoverFactor;
        desiredCruiseAlt = Math.max(minSafeAlt, desiredCruiseAlt + hoverBob);
      }

      // Subtle atmospheric wind gusts when airborne
      if (u.mode !== 'TAKING_OFF' && !isLandingFinal) {
        desiredVx += Math.sin(elapsedSec * 0.68 + u.cruiseAltSeed) * 2.4 * weatherGustScale;
        desiredVz += Math.cos(elapsedSec * 0.54 + u.cruiseAltSeed) * 2.1 * weatherGustScale;
      }

      const unitTuning = u.id === 'wingman_1' ? this.eli1Tuning : this.eli2Tuning;
      const agilityResp = THREE.MathUtils.clamp(0.55 + 0.45 * unitTuning.agility, 0.65, 1.55);

      // Smooth inertial acceleration / deceleration (scaled by partner agility tuning)
      const horizAccelRate =
        (u.mode === 'RETURN_TO_PLAYER' ? 2.2 : isLandingFinal ? 2.8 : 1.75) *
        unitTuning.agility;
      u.vel.x = THREE.MathUtils.damp(u.vel.x, desiredVx, horizAccelRate, dt);
      u.vel.z = THREE.MathUtils.damp(u.vel.z, desiredVz, horizAccelRate, dt);

      const altErr = desiredCruiseAlt - u.pos.y;
      const clearanceAboveSafe = Math.max(0, u.pos.y - minSafeAlt);
      const vyMaxUp =
        u.mode === 'TAKING_OFF'
          ? 11.0
          : u.mode === 'FOLLOW' || u.mode === 'RETURN_TO_PLAYER'
            ? 26.0
            : 18.0;
      const vyMaxDown = isLandingFinal
        ? -7.2
        : THREE.MathUtils.lerp(-9.5, -14.5, THREE.MathUtils.clamp((clearanceAboveSafe - 15) / 55, 0, 1));
      const desiredVy = THREE.MathUtils.clamp(
        altErr * (isLandingFinal ? 1.05 : 0.9),
        vyMaxDown,
        vyMaxUp
      );
      u.vel.y = THREE.MathUtils.damp(u.vel.y, desiredVy, 2.45 * agilityResp, dt);

      // Sub-stepped integration + solid collision resolution (guarantees zero wall/tower tunneling)
      const prevX = u.pos.x;
      const prevZ = u.pos.z;
      const stepDist = Math.hypot(u.vel.x * dt, u.vel.z * dt);
      const subSteps = stepDist > 2.0 ? 2 : 1;
      const subDt = dt / subSteps;

      for (let s = 0; s < subSteps; s++) {
        u.pos.x = THREE.MathUtils.clamp(u.pos.x + u.vel.x * subDt, WORLD_MAP_BOUNDS.minX, WORLD_MAP_BOUNDS.maxX);
        u.pos.z = THREE.MathUtils.clamp(u.pos.z + u.vel.z * subDt, WORLD_MAP_BOUNDS.minZ, WORLD_MAP_BOUNDS.maxZ);
        u.pos.y += u.vel.y * subDt;
        this.resolveSolidCollisionsForUnit(u, onPartnerImpact);
      }

      if (!Number.isFinite(u.pos.x) || !Number.isFinite(u.pos.z)) {
        u.pos.x = prevX;
        u.pos.z = prevZ;
        u.vel.set(0, 2, 0);
      }

      // Smooth heading yaw rate with rotational inertia & subtle hover tail-rotor micro-trim
      const horizSpeedAfter = Math.hypot(u.vel.x, u.vel.z);
      if (u.mode === 'TAKING_OFF') {
        // Keep staggered departure yaw azimuth
      } else if (isLandingFinal && Math.hypot(u.homePadX - u.pos.x, u.homePadZ - u.pos.z) < 22) {
        goalBearingYaw = u.homePadYaw;
      } else if (horizSpeedAfter > 3.2) {
        goalBearingYaw = Math.atan2(-u.vel.x, -u.vel.z);
      } else if (u.mode === 'FOLLOW') {
        goalBearingYaw = playerYaw;
      } else if (u.mode === 'GOTO_ORBIT') {
        goalBearingYaw = Math.atan2(-(u.targetX - u.pos.x), -(u.targetZ - u.pos.z));
      }

      const hoverYawMicro =
        hoverFactor * Math.sin(elapsedSec * 0.88 + u.cruiseAltSeed * 1.4) * 0.032;
      let yawDiff = goalBearingYaw + hoverYawMicro - u.yaw;
      while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
      while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;

      const maxTurnRate = (isLandingFinal ? 1.35 : 1.75) * unitTuning.yawSensitivity;
      const desiredYawRate = THREE.MathUtils.clamp(
        yawDiff * 2.4 * unitTuning.yawSensitivity,
        -maxTurnRate,
        maxTurnRate
      );
      u.yawRate = THREE.MathUtils.damp(u.yawRate, desiredYawRate, 4.0 * agilityResp, dt);
      u.yaw += (u.yawRate + u.wobbleYawRate) * dt;

      // Real Helicopter Aerodynamics:
      // 1) Forward speed + acceleration lean (nose down), braking flare (nose up!)
      // 2) Coordinated turn bank INTO turns (positive yawRate -> positive roll = left wing down) + lateral slip bank
      // 3) Subtle cyclic hover & wind micro-attitude oscillations
      const fwdDirX = -Math.sin(u.yaw);
      const fwdDirZ = -Math.cos(u.yaw);
      const rightDirX = Math.cos(u.yaw);
      const rightDirZ = -Math.sin(u.yaw);

      const fwdVel = fwdDirX * u.vel.x + fwdDirZ * u.vel.z;
      const rightVel = rightDirX * u.vel.x + rightDirZ * u.vel.z;

      const rawFwdAccel =
        ((u.vel.x - u.prevVelX) * fwdDirX + (u.vel.z - u.prevVelZ) * fwdDirZ) / dt;
      u.smoothedFwdAccel = THREE.MathUtils.damp(u.smoothedFwdAccel, rawFwdAccel, 5.2, dt);

      const hoverPitchJitter =
        hoverFactor * Math.sin(elapsedSec * 1.15 + u.cruiseAltSeed) * 0.022;
      const hoverRollJitter =
        hoverFactor * Math.cos(elapsedSec * 0.96 + u.cruiseAltSeed * 1.3) * 0.026;
      const windRollJitter =
        Math.sin(elapsedSec * 2.7 + u.cruiseAltSeed) * 0.024 * weatherGustScale;

      let targetPitch = 0;
      let targetRoll = 0;
      const maxPartnerRoll = THREE.MathUtils.clamp(
        0.48 * unitTuning.rollSensitivity,
        0.24,
        0.76
      );

      if (u.mode === 'TAKING_OFF') {
        // Level fuselage on skids & pure vertical takeoff before nosing over into cruise
        targetPitch = u.rotorRpm >= 0.78 ? 0.018 : 0.005;
        targetRoll = u.yawRate * 0.08 * unitTuning.rollSensitivity + windRollJitter * 0.4;
      } else {
        const cruiseNoseDown = THREE.MathUtils.clamp(-fwdVel * 0.0046, -0.28, 0.14);
        const accelAndFlarePitch = THREE.MathUtils.clamp(
          -u.smoothedFwdAccel * 0.013,
          -0.11,
          0.22
        );
        targetPitch = THREE.MathUtils.clamp(
          cruiseNoseDown + accelAndFlarePitch + hoverPitchJitter,
          -0.36,
          0.26
        );

        const turnBank =
          u.yawRate *
          THREE.MathUtils.clamp(
            (0.19 + Math.max(0, fwdVel) * 0.0058) * unitTuning.rollSensitivity,
            0.14,
            0.58
          );
        const lateralSlipBank = THREE.MathUtils.clamp(
          -rightVel * 0.013 * unitTuning.rollSensitivity,
          -0.28,
          0.28
        );
        targetRoll = THREE.MathUtils.clamp(
          turnBank + lateralSlipBank + hoverRollJitter + windRollJitter,
          -maxPartnerRoll,
          maxPartnerRoll
        );
      }

      u.wobblePitch = THREE.MathUtils.damp(u.wobblePitch, 0, 4.4, dt);
      u.wobbleRoll = THREE.MathUtils.damp(u.wobbleRoll, 0, 4.4, dt);
      u.wobbleYawRate = THREE.MathUtils.damp(u.wobbleYawRate, 0, 4.0, dt);

      u.pitch = THREE.MathUtils.damp(u.pitch, targetPitch + u.wobblePitch, 4.5 * agilityResp, dt);
      u.roll = THREE.MathUtils.damp(u.roll, targetRoll + u.wobbleRoll, 4.6 * agilityResp, dt);
    }

    // 4. Realistic Partner <-> Partner Mid-Air Collision Physics
    const u1 = this.units[0];
    const u2 = this.units[1];
    if (u1 && u2 && u1.mode !== 'LANDED_AT_BASE' && u2.mode !== 'LANDED_AT_BASE') {
      const pairMinSep = u1.collisionRadius + u2.collisionRadius + 1.0;
      const dx = u2.pos.x - u1.pos.x;
      const dy = u2.pos.y - u1.pos.y;
      const dz = u2.pos.z - u1.pos.z;
      const distSq = dx * dx + dy * dy + dz * dz;
      if (distSq < pairMinSep * pairMinSep) {
        const dist = Math.max(0.01, Math.sqrt(distSq));
        const nx = dx / dist;
        const ny = dy / dist;
        const nz = dz / dist;
        const overlap = (pairMinSep - dist) * 0.54;

        u1.pos.x -= nx * overlap;
        u1.pos.y -= ny * overlap;
        u1.pos.z -= nz * overlap;
        u2.pos.x += nx * overlap;
        u2.pos.y += ny * overlap;
        u2.pos.z += nz * overlap;

        const rvx = u2.vel.x - u1.vel.x;
        const rvy = u2.vel.y - u1.vel.y;
        const rvz = u2.vel.z - u1.vel.z;
        const vn = rvx * nx + rvy * ny + rvz * nz;
        if (vn < 0) {
          const restitution = 0.62;
          const j = -(1 + restitution) * vn * 0.5;
          u1.vel.x -= nx * j;
          u1.vel.y -= ny * j;
          u1.vel.z -= nz * j;
          u2.vel.x += nx * j;
          u2.vel.y += ny * j;
          u2.vel.z += nz * j;

          const kick = Math.min(0.42, Math.abs(vn) * 0.03 + 0.14);
          u1.wobbleRoll += kick;
          u2.wobbleRoll -= kick;
          u1.wobbleYawRate += kick * 2.0;
          u2.wobbleYawRate -= kick * 2.0;
          u1.collisionRecoveryTimer = 0.9;
          u2.collisionRecoveryTimer = 0.9;

          const hitX = (u1.pos.x + u2.pos.x) * 0.5;
          const hitY = (u1.pos.y + u2.pos.y) * 0.5 + 1.0;
          const hitZ = (u1.pos.z + u2.pos.z) * 0.5;
          this.applyImpactDamage(
            u1,
            hitX,
            hitY,
            hitZ,
            Math.abs(vn),
            'Colisão entre Parceiros',
            onPartnerImpact
          );
          this.applyImpactDamage(
            u2,
            hitX,
            hitY,
            hitZ,
            Math.abs(vn),
            'Colisão entre Parceiros',
            onPartnerImpact
          );
        }
      }
    }

    // 5. Realistic Partner <-> Player Helicopter Collision Physics
    if (phase === 'playing') {
      for (let i = 0; i < this.units.length; i++) {
        const u = this.units[i];
        const minPlayerSep = u.collisionRadius + playerCollisionRadius;
        const minPlayerHeight = Math.max(u.collisionHeight, playerCollisionHeight) + 0.6;
        const dx = u.pos.x - playerPos.x;
        const dy = u.pos.y - playerPos.y;
        const dz = u.pos.z - playerPos.z;
        const horizDist = Math.hypot(dx, dz);
        if (horizDist < minPlayerSep && Math.abs(dy) < minPlayerHeight) {
          const dist = Math.max(0.05, Math.hypot(dx, dy, dz));
          const nx = dx / dist;
          const ny = dy / dist;
          const nz = dz / dist;
          const overlap = Math.max(0.15, minPlayerSep - dist);

          if (u.mode === 'LANDED_AT_BASE') {
            if (!playerIsLanded) {
              playerPos.x -= nx * overlap;
              playerPos.y -= Math.min(0, ny) * overlap;
              playerPos.z -= nz * overlap;
              playerVel.x = -nx * Math.max(4, Math.abs(playerVel.x) * 0.5);
              playerVel.z = -nz * Math.max(4, Math.abs(playerVel.z) * 0.5);
              if (u.playerCollisionCooldown <= 0) {
                u.playerCollisionCooldown = 1.1;
                onPlayerImpact(7, u.callsign);
              }
            }
            continue;
          }

          u.pos.x += nx * overlap * 0.65;
          u.pos.y += ny * overlap * 0.65;
          u.pos.z += nz * overlap * 0.65;
          if (!playerIsLanded) {
            playerPos.x -= nx * overlap * 0.35;
            playerPos.y -= ny * overlap * 0.35;
            playerPos.z -= nz * overlap * 0.35;
          }

          const rvx = u.vel.x - playerVel.x;
          const rvy = u.vel.y - playerVel.y;
          const rvz = u.vel.z - playerVel.z;
          const relApproach = -(rvx * nx + rvy * ny + rvz * nz);

          if (relApproach > -1.0) {
            const impulseMag = Math.max(4.0, relApproach * 1.35);
            u.vel.x += nx * impulseMag * 0.62;
            u.vel.y += Math.max(2.2, ny * impulseMag * 0.62);
            u.vel.z += nz * impulseMag * 0.62;

            if (!playerIsLanded) {
              playerVel.x -= nx * impulseMag * 0.42;
              playerVel.y -= ny * impulseMag * 0.42;
              playerVel.z -= nz * impulseMag * 0.42;
            }

            u.wobbleRoll += (nx >= 0 ? -1 : 1) * 0.34;
            u.wobblePitch += 0.22;
            u.wobbleYawRate += (Math.random() - 0.5) * 1.4;
            u.collisionRecoveryTimer = 1.05;

            if (relApproach > 4.2 && u.playerCollisionCooldown <= 0) {
              u.playerCollisionCooldown = 1.1;
              onPlayerImpact(Math.min(18, Math.max(5, relApproach * 0.72)), u.callsign);
              this.applyImpactDamage(
                u,
                (u.pos.x + playerPos.x) * 0.5,
                (u.pos.y + playerPos.y) * 0.5 + 1.0,
                (u.pos.z + playerPos.z) * 0.5,
                relApproach,
                'Aeronave do Jogador',
                onPartnerImpact
              );
            }
          }
        }
      }
    }

    // 6. Sync 3D Visuals, Smart Searchlight Gimbal + Pool, & Telemetry Cache (Frustum-Culled)
    const weatherNavBoost =
      weather === 'STORM' ? 0.95 : weather === 'BLIZZARD' ? 0.75 : weather === 'FOG' ? 0.65 : 0;
    const twilightBoost = Math.max(nightFactor, duskFactor * 0.88, weatherNavBoost);

    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i];
      const rig = u.rig;
      u.spotlightOn = shouldSpotlightBeOn;

      rig.root.position.copy(u.pos);
      rig.root.rotation.order = 'YXZ';
      rig.root.rotation.set(u.pitch, u.yaw, u.roll);

      const tel = this.telemetryCache[i];
      tel.x = u.pos.x;
      tel.y = u.pos.y;
      tel.z = u.pos.z;
      tel.yawRad = u.yaw;
      tel.mode = u.mode;
      tel.engineStatus = u.engineState;
      tel.targetX =
        u.mode === 'GOTO_ORBIT' || u.mode === 'RETURNING_TO_BASE' ? u.targetX : null;
      tel.targetZ =
        u.mode === 'GOTO_ORBIT' || u.mode === 'RETURNING_TO_BASE' ? u.targetZ : null;
      tel.spotlightOn = u.spotlightOn;
      tel.distanceToPlayer = Math.round(
        Math.hypot(u.pos.x - playerPos.x, u.pos.z - playerPos.z)
      );
      tel.hullPercent = Math.round(u.hull);

      const audioSnap = this.audioSnapshots[i];
      audioSnap.posX = u.pos.x;
      audioSnap.posY = u.pos.y;
      audioSnap.posZ = u.pos.z;
      audioSnap.rotorRpm = u.rotorRpm;
      audioSnap.speedNorm = THREE.MathUtils.clamp(Math.hypot(u.vel.x, u.vel.z) / 58, 0, 1);

      const lwSnap = this.livingWorldSnapshots[i];
      lwSnap.x = u.pos.x;
      lwSnap.y = u.pos.y;
      lwSnap.z = u.pos.z;
      lwSnap.vy = u.vel.y;
      lwSnap.speed = Math.hypot(u.vel.x, u.vel.z);
      lwSnap.rotorRpm = u.rotorRpm;
      lwSnap.engineStatus = u.engineState;

      _cullSphere.center.copy(u.pos);
      const distSqCam = cameraPos.distanceToSquared(u.pos);
      const inView =
        this.fullWorldMode ||
        (distSqCam < 4400 * 4400 && cameraFrustum.intersectsSphere(_cullSphere));
      rig.root.visible = inView;

      if (!u.spotlightOn) {
        rig.searchlightCone.visible = false;
        (rig.searchlightCone.material as THREE.MeshBasicMaterial).opacity = 0;
        rig.searchlightGroundPool.visible = false;
        (rig.searchlightGroundPool.material as THREE.MeshBasicMaterial).opacity = 0;
        rig.searchlightBulbMat.emissiveIntensity = 0;
      } else if (!inView) {
        rig.searchlightCone.visible = false;
        rig.searchlightGroundPool.visible = false;
      }

      if (rig.updateLandingGear) {
        const agl = Math.max(0, u.pos.y - getSurfaceHeightAt(u.pos.x, u.pos.z));
        const horizSpd = Math.hypot(u.vel.x, u.vel.z);
        const gearTarget =
          u.mode === 'LANDED_AT_BASE' ||
          (u.mode === 'TAKING_OFF' && agl < 15) ||
          (u.mode === 'RETURNING_TO_BASE' && agl < 26) ||
          (agl < 15 && horizSpd < 10)
            ? 1
            : 0;
        rig.updateLandingGear(dt, gearTarget);
      }

      if (!inView) continue;

      if (rig.updateRotors) {
        rig.updateRotors(dt, u.rotorRpm);
      } else {
        rig.mainRotorGroup.rotation.y += u.rotorRpm * 28 * dt;
        rig.tailRotorGroup.rotation.x += u.rotorRpm * 54 * dt;
        const blurOp = THREE.MathUtils.clamp((u.rotorRpm - 0.42) * 1.15, 0, 0.56);
        (rig.mainRotorBlur.material as THREE.MeshBasicMaterial).opacity = blurOp;
        (rig.tailRotorBlur.material as THREE.MeshBasicMaterial).opacity = blurOp * 0.88;
      }

      animateAviationLights(rig, elapsedSec, u.lightPhaseOffset, twilightBoost, true, 1.65);

      rig.searchlightBulbMat.emissiveIntensity = u.spotlightOn ? 2.8 : 0;
      if (u.spotlightOn) {
        rig.root.updateMatrixWorld(true);
        rig.searchlightLensAnchor.getWorldPosition(_lensWorld);

        let scanX: number;
        let scanZ: number;
        if (u.mode === 'GOTO_ORBIT' && Math.hypot(u.targetX - u.pos.x, u.targetZ - u.pos.z) < 160) {
          const sweep = Math.sin(elapsedSec * 0.95 + u.orbitPhaseOffset) * 16;
          scanX = u.targetX + sweep;
          scanZ = u.targetZ + Math.cos(elapsedSec * 0.72 + u.orbitPhaseOffset) * 16;
        } else {
          const fwdX = -Math.sin(u.yaw);
          const fwdZ = -Math.cos(u.yaw);
          const rightX = Math.cos(u.yaw);
          const rightZ = -Math.sin(u.yaw);
          const sweepOffset =
            u.mode === 'LANDED_AT_BASE'
              ? 0
              : Math.sin(elapsedSec * 1.15 + u.orbitPhaseOffset) * 24;
          scanX = u.pos.x + fwdX * 56 + rightX * sweepOffset;
          scanZ = u.pos.z + fwdZ * 56 + rightZ * sweepOffset;
        }

        const scanY = Math.max(OCEAN_LEVEL, this.sampleCombinedSurfaceHeight(scanX, scanZ, u.pos.y));
        _beamTarget.set(scanX, scanY, scanZ);
        _beamDir.subVectors(_beamTarget, _lensWorld);
        const rawDist = Math.max(8, _beamDir.length());
        _beamDir.divideScalar(rawDist);

        const maxDist = Math.min(rawDist, 320);
        let hitT = maxDist;
        let tCurr = 4;
        while (tCurr < maxDist) {
          const step = Math.max(4, tCurr * 0.07);
          const nextT = Math.min(maxDist, tCurr + step);
          const rx = _lensWorld.x + _beamDir.x * nextT;
          const ry = _lensWorld.y + _beamDir.y * nextT;
          const rz = _lensWorld.z + _beamDir.z * nextT;
          const surfY = this.sampleCombinedSurfaceHeight(rx, rz, ry + 8);
          if (ry <= surfY) {
            hitT = nextT;
            break;
          }
          tCurr = nextT;
        }

        const hitX = _lensWorld.x + _beamDir.x * hitT;
        const hitZ = _lensWorld.z + _beamDir.z * hitT;
        const hitY = this.sampleCombinedSurfaceHeight(hitX, hitZ, _lensWorld.y);
        u.spotlightHitPos.set(hitX, hitY, hitZ);

        rig.searchlightGimbal.up.copy(_upVec);
        rig.searchlightGimbal.lookAt(u.spotlightHitPos);

        const beamDist = Math.max(2, _lensWorld.distanceTo(u.spotlightHitPos));
        const spotRadius = THREE.MathUtils.clamp(beamDist * 0.055, 5.5, 16.5);
        rig.searchlightCone.visible = true;
        rig.searchlightCone.position.copy(_lensWorld);
        rig.searchlightCone.up.copy(_upVec);
        rig.searchlightCone.lookAt(u.spotlightHitPos);
        rig.searchlightCone.scale.set(spotRadius, spotRadius, beamDist);
        const coneMat = rig.searchlightCone.material as THREE.MeshBasicMaterial;
        coneMat.opacity =
          weather === 'FOG' || weather === 'BLIZZARD'
            ? 0.14 + nightFactor * 0.08
            : 0.09 + nightFactor * 0.08;

        rig.searchlightGroundPool.visible = true;
        rig.searchlightGroundPool.position.set(
          u.spotlightHitPos.x,
          u.spotlightHitPos.y + 0.16,
          u.spotlightHitPos.z
        );
        rig.searchlightGroundPool.scale.set(spotRadius * 1.15, spotRadius * 1.15, 1);
        const poolMat = rig.searchlightGroundPool.material as THREE.MeshBasicMaterial;
        poolMat.opacity = THREE.MathUtils.clamp(0.24 + nightFactor * 0.42 + duskFactor * 0.2, 0.2, 0.7);
      }
    }
  }

  private sampleCombinedSurfaceHeight(x: number, z: number, refY: number): number {
    let bestH = Math.max(OCEAN_LEVEL, getSurfaceHeightAt(x, z));
    const cx = Math.floor(x / GRID_CELL_SIZE);
    const cz = Math.floor(z / GRID_CELL_SIZE);
    const bucket = this.buildingGrid.get(gridCellKey(cx, cz));
    if (bucket) {
      for (let i = 0; i < bucket.length; i++) {
        const c = this.colliders[bucket[i]];
        if (x >= c.minX && x <= c.maxX && z >= c.minZ && z <= c.maxZ) {
          if (c.topY <= refY + 28 && c.topY > bestH) {
            bestH = c.topY;
          }
        }
      }
    }
    return bestH;
  }

  public getAudioSnapshots(): readonly PartnerSoundSample[] {
    return this.audioSnapshots;
  }

  public getLivingWorldSnapshots() {
    return this.livingWorldSnapshots;
  }

  public getTelemetrySnapshots(): PartnerHelicopterTelemetry[] {
    return [
      { ...this.telemetryCache[0] },
      { ...this.telemetryCache[1] },
    ];
  }

  public dispose(): void {
    for (let i = 0; i < this.units.length; i++) {
      this.units[i].rig.dispose();
    }
  }
}
