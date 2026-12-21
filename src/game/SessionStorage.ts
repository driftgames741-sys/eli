import type {
  CameraMode,
  DispatchAssignment,
  DutyStatus,
  EngineStatus,
  HelicopterId,
  SearchlightMode,
  WeatherMode,
} from './types';

export const SESSION_STORAGE_KEY = 'rotor_ops_session_v1';

export interface SavedFlightSession {
  version: 1;
  autoResume: boolean;
  activeHelicopterId: HelicopterId;
  pos: { x: number; y: number; z: number };
  vel: { x: number; y: number; z: number };
  yaw: number;
  pitch: number;
  roll: number;
  isLanded: boolean;
  fuel: number;
  hull: number;
  engineStatus: EngineStatus;
  rotorRpm: number;
  jetThrottle: number;
  landingGearTarget: number;
  bucketDeployed: boolean;
  bucketWater: number;
  cameraMode: CameraMode;
  dutyStatus: DutyStatus;
  gameMinutes: number;
  weather: WeatherMode;
  searchlightOn: boolean;
  searchlightMode: SearchlightMode;
  wingmenSpotlightOn: boolean;
  activeDispatch: DispatchAssignment | null;
  updatedAt: number;
}

const VALID_HELIS = new Set<HelicopterId>([
  'mayfly',
  'wren',
  'mako',
  'chipmunk',
  'firekite',
  'resolute',
  'chinook',
  'lakota',
  'falcon',
]);
const VALID_ENGINES = new Set<EngineStatus>(['OFF', 'STARTING', 'RUNNING', 'STOPPING']);
const VALID_CAMERAS = new Set<CameraMode>(['chase', 'topdown', 'cockpit', 'orbit', 'flyby']);
const VALID_DUTY = new Set<DutyStatus>(['OFF_DUTY', 'ON_DUTY']);
const VALID_WEATHER = new Set<WeatherMode>(['CLEAR', 'STORM', 'FOG', 'BLIZZARD']);
const VALID_LIGHT_MODES = new Set<SearchlightMode>(['FRONTAL', 'VERTICAL', 'MANUAL']);

function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function saveFlightSession(session: SavedFlightSession): void {
  try {
    window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // Ignore storage quota or restricted iframe errors
  }
}

export function clearFlightSession(): void {
  try {
    window.localStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function loadFlightSession(): SavedFlightSession | null {
  try {
    const raw = window.localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as Partial<SavedFlightSession> | null;
    if (!data || data.version !== 1) return null;
    if (!data.activeHelicopterId || !VALID_HELIS.has(data.activeHelicopterId)) return null;
    if (!data.pos || !isFiniteNum(data.pos.x) || !isFiniteNum(data.pos.y) || !isFiniteNum(data.pos.z)) {
      return null;
    }
    if (!data.vel || !isFiniteNum(data.vel.x) || !isFiniteNum(data.vel.y) || !isFiniteNum(data.vel.z)) {
      return null;
    }
    if (!isFiniteNum(data.yaw) || !isFiniteNum(data.pitch) || !isFiniteNum(data.roll)) return null;
    if (!isFiniteNum(data.fuel) || !isFiniteNum(data.hull)) return null;
    if (data.hull <= 1) return null; // Never restore into an already destroyed aircraft

    const engineStatus: EngineStatus =
      data.engineStatus && VALID_ENGINES.has(data.engineStatus) ? data.engineStatus : 'OFF';
    const cameraMode: CameraMode =
      data.cameraMode && VALID_CAMERAS.has(data.cameraMode) ? data.cameraMode : 'chase';
    const dutyStatus: DutyStatus =
      data.dutyStatus && VALID_DUTY.has(data.dutyStatus) ? data.dutyStatus : 'OFF_DUTY';
    const weather: WeatherMode =
      data.weather && VALID_WEATHER.has(data.weather) ? data.weather : 'CLEAR';
    const searchlightMode: SearchlightMode =
      data.searchlightMode && VALID_LIGHT_MODES.has(data.searchlightMode)
        ? data.searchlightMode
        : 'FRONTAL';

    return {
      version: 1,
      autoResume: Boolean(data.autoResume),
      activeHelicopterId: data.activeHelicopterId,
      pos: {
        x: clamp(data.pos.x, -16000, 16000),
        y: clamp(data.pos.y, 0.5, 1600),
        z: clamp(data.pos.z, -16000, 16000),
      },
      vel: {
        x: clamp(data.vel.x, -450, 450),
        y: clamp(data.vel.y, -200, 200),
        z: clamp(data.vel.z, -450, 450),
      },
      yaw: data.yaw,
      pitch: clamp(data.pitch, -1.2, 1.2),
      roll: clamp(data.roll, -1.2, 1.2),
      isLanded: Boolean(data.isLanded),
      fuel: clamp(data.fuel, 5, 100),
      hull: clamp(data.hull, 5, 100),
      engineStatus,
      rotorRpm: isFiniteNum(data.rotorRpm) ? clamp(data.rotorRpm, 0, 1) : 0,
      jetThrottle: isFiniteNum(data.jetThrottle) ? clamp(data.jetThrottle, 0, 1) : 0,
      landingGearTarget: isFiniteNum(data.landingGearTarget) ? clamp(data.landingGearTarget, 0, 1) : 1,
      bucketDeployed: Boolean(data.bucketDeployed),
      bucketWater: isFiniteNum(data.bucketWater) ? clamp(data.bucketWater, 0, 1) : 0,
      cameraMode,
      dutyStatus,
      gameMinutes: isFiniteNum(data.gameMinutes) ? ((data.gameMinutes % 1440) + 1440) % 1440 : 8 * 60,
      weather,
      searchlightOn: Boolean(data.searchlightOn),
      searchlightMode,
      wingmenSpotlightOn: Boolean(data.wingmenSpotlightOn),
      activeDispatch:
        data.activeDispatch &&
        typeof data.activeDispatch.targetPadId === 'string' &&
        typeof data.activeDispatch.targetPadName === 'string'
          ? data.activeDispatch
          : null,
      updatedAt: isFiniteNum(data.updatedAt) ? data.updatedAt : Date.now(),
    };
  } catch {
    return null;
  }
}
