import type {
  FlightTuningSettings,
  PartnerUnitFlightTuning,
  PlayerFlightTuning,
} from './types';

const FLIGHT_TUNING_STORAGE_KEY = 'rotor_ops_flight_tuning_v1';

export const FLIGHT_TUNING_BOUNDS = {
  rollMin: 0.5,
  rollMax: 1.8,
  yawMin: 0.5,
  yawMax: 2.0,
  dampingMin: 0.4,
  dampingMax: 1.8,
  agilityMin: 0.5,
  agilityMax: 1.8,
} as const;

export const DEFAULT_PLAYER_FLIGHT_TUNING: PlayerFlightTuning = {
  rollSensitivity: 1.0,
  yawSensitivity: 1.0,
  damping: 1.0,
  flightAssist: true,
};

export const DEFAULT_PARTNER_FLIGHT_TUNING: PartnerUnitFlightTuning = {
  rollSensitivity: 1.0,
  yawSensitivity: 1.0,
  agility: 1.0,
};

export const DEFAULT_FLIGHT_TUNING: FlightTuningSettings = {
  player: { ...DEFAULT_PLAYER_FLIGHT_TUNING },
  partnersSync: true,
  eli1: { ...DEFAULT_PARTNER_FLIGHT_TUNING },
  eli2: { ...DEFAULT_PARTNER_FLIGHT_TUNING },
};

function clampFinite(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.min(max, Math.max(min, Math.round(val * 100) / 100));
}

export function clampPlayerFlightTuning(
  raw?: Partial<PlayerFlightTuning> | null
): PlayerFlightTuning {
  return {
    rollSensitivity: clampFinite(
      raw?.rollSensitivity,
      FLIGHT_TUNING_BOUNDS.rollMin,
      FLIGHT_TUNING_BOUNDS.rollMax,
      DEFAULT_PLAYER_FLIGHT_TUNING.rollSensitivity
    ),
    yawSensitivity: clampFinite(
      raw?.yawSensitivity,
      FLIGHT_TUNING_BOUNDS.yawMin,
      FLIGHT_TUNING_BOUNDS.yawMax,
      DEFAULT_PLAYER_FLIGHT_TUNING.yawSensitivity
    ),
    damping: clampFinite(
      raw?.damping,
      FLIGHT_TUNING_BOUNDS.dampingMin,
      FLIGHT_TUNING_BOUNDS.dampingMax,
      DEFAULT_PLAYER_FLIGHT_TUNING.damping
    ),
    flightAssist:
      typeof raw?.flightAssist === 'boolean'
        ? raw.flightAssist
        : DEFAULT_PLAYER_FLIGHT_TUNING.flightAssist,
  };
}

export function clampPartnerFlightTuning(
  raw?: Partial<PartnerUnitFlightTuning> | null
): PartnerUnitFlightTuning {
  return {
    rollSensitivity: clampFinite(
      raw?.rollSensitivity,
      FLIGHT_TUNING_BOUNDS.rollMin,
      FLIGHT_TUNING_BOUNDS.rollMax,
      DEFAULT_PARTNER_FLIGHT_TUNING.rollSensitivity
    ),
    yawSensitivity: clampFinite(
      raw?.yawSensitivity,
      FLIGHT_TUNING_BOUNDS.yawMin,
      FLIGHT_TUNING_BOUNDS.yawMax,
      DEFAULT_PARTNER_FLIGHT_TUNING.yawSensitivity
    ),
    agility: clampFinite(
      raw?.agility,
      FLIGHT_TUNING_BOUNDS.agilityMin,
      FLIGHT_TUNING_BOUNDS.agilityMax,
      DEFAULT_PARTNER_FLIGHT_TUNING.agility
    ),
  };
}

export function clampFlightTuning(
  raw?: Partial<FlightTuningSettings> | null
): FlightTuningSettings {
  const partnersSync =
    typeof raw?.partnersSync === 'boolean'
      ? raw.partnersSync
      : DEFAULT_FLIGHT_TUNING.partnersSync;
  const eli1 = clampPartnerFlightTuning(raw?.eli1);
  const eli2 = partnersSync ? { ...eli1 } : clampPartnerFlightTuning(raw?.eli2);
  return {
    player: clampPlayerFlightTuning(raw?.player),
    partnersSync,
    eli1,
    eli2,
  };
}

export function copyPlayerToPartnerTuning(
  player: PlayerFlightTuning
): PartnerUnitFlightTuning {
  return clampPartnerFlightTuning({
    rollSensitivity: player.rollSensitivity,
    yawSensitivity: player.yawSensitivity,
    agility: player.damping,
  });
}

export function loadFlightTuning(): FlightTuningSettings {
  try {
    const raw = window.localStorage.getItem(FLIGHT_TUNING_STORAGE_KEY);
    if (!raw) return clampFlightTuning(DEFAULT_FLIGHT_TUNING);
    const parsed = JSON.parse(raw) as Partial<FlightTuningSettings>;
    return clampFlightTuning(parsed);
  } catch {
    return clampFlightTuning(DEFAULT_FLIGHT_TUNING);
  }
}

export function saveFlightTuning(settings: FlightTuningSettings): void {
  try {
    window.localStorage.setItem(
      FLIGHT_TUNING_STORAGE_KEY,
      JSON.stringify(clampFlightTuning(settings))
    );
  } catch {
    // Ignore storage errors in restricted iframes
  }
}
