import type { BuildingCollider, BuildingSpec, HelipadData, MinimapStaticData } from './types';

export type CoastBiome = 'port' | 'snow' | 'forest' | 'beach' | 'desert';

export const OCEAN_LEVEL = 0;
export const ISLAND_MAX_RADIUS = 16600;
export const WORLD_MAP_BOUNDS = {
  minX: -16400,
  maxX: 16500,
  minZ: -16200,
  maxZ: 15200,
} as const;
// Unlimited flight (no invisible radial barriers — kept at 140 km for compatibility)
export const WORLD_FLIGHT_RADIUS = 140000;
export const WORLD_BOUNDARY_WARN_RADIUS = 138000;

// ---------------------------------------------------------------------------
// Deterministic Zero-Allocation 2D Value Noise, FBM & Ridged FBM
// ---------------------------------------------------------------------------
function hash2(ix: number, iz: number): number {
  const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

export function valueNoise2D(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

export function fbm2D(x: number, z: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise2D(x * freq, z * freq);
    norm += amp;
    // Slight domain rotation to prevent grid artifacts
    const nx = x * 0.8 - z * 0.6 + 17.3;
    const nz = x * 0.6 + z * 0.8 + 31.7;
    x = nx;
    z = nz;
    freq *= 2.02;
    amp *= 0.5;
  }
  return sum / norm;
}

export function ridgedFbm2D(x: number, z: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    const n = 1 - Math.abs(valueNoise2D(x * freq, z * freq) * 2 - 1);
    sum += amp * n * n;
    norm += amp;
    const nx = x * 0.82 - z * 0.57 + 11.4;
    const nz = x * 0.57 + z * 0.82 + 23.9;
    x = nx;
    z = nz;
    freq *= 2.05;
    amp *= 0.48;
  }
  return sum / norm;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

// ============================================================================
// +90% CONTINENTAL METROPOLIS (Giant City, Park, Stadium, Airbase HQ & Port)
// ============================================================================
export const URBAN_BOUNDS = {
  minX: -4140,
  maxX: 2560,
  minZ: -2640,
  maxZ: 2820,
};

// Grand Central Park nestled inside the giant metropolis (flush inside surrounding Main Avenues)
export const PARK_RECT = {
  minX: -628,
  maxX: 388,
  minZ: -448,
  maxZ: 388,
};

// Arena Central Stadium in the southern metropolitan district (2x2 mega-block)
export const STADIUM_POS = {
  x: -1420,
  z: 1180,
  rx: 195,
  rz: 145,
};

// Decorative Park Lake inside Central Park
export const PARK_POND_POS = {
  x: -120,
  z: -30,
  rx: 175,
  rz: 120,
};

// Expanded Metropolitan Avenue Grid (26 N-S x 21 E-W wide arterial corridors)
export const URBAN_NS_AXES = [
  -4020, -3760, -3500, -3240, -2980, -2720, -2460, -2200, -1940, -1680, -1420, -1160, -900, -640,
  -380, -120, 140, 400, 660, 920, 1180, 1440, 1700, 1960, 2220, 2480,
] as const;
export const URBAN_EW_AXES = [
  -2540, -2280, -2020, -1760, -1500, -1240, -980, -720, -460, -180, 120, 400, 660, 920, 1180, 1440,
  1700, 1960, 2220, 2480, 2740,
] as const;

// Primary Multi-Lane Arterial Avenues (22m wide, 3 lanes/direction) vs Secondary Grid Streets (13m wide)
export const MAIN_NS_AXES = new Set<number>([
  -4020, -3500, -2980, -2460, -1940, -1420, -900, -640, -120, 400, 920, 1440, 1960, 2480,
]);
export const MAIN_EW_AXES = new Set<number>([
  -2540, -2020, -1760, -1240, -720, -460, 400, 920, 1440, 1960, 2220, 2740,
]);

export function isMainAvenueAxis(axis: 'ns' | 'ew', coord: number): boolean {
  return axis === 'ns' ? MAIN_NS_AXES.has(coord) : MAIN_EW_AXES.has(coord);
}

export function getUrbanAxisHalfWidth(axis: 'ns' | 'ew', coord: number): number {
  return isMainAvenueAxis(axis, coord) ? 11.0 : 6.5;
}

export interface UrbanRoundaboutSpec {
  id: string;
  x: number;
  z: number;
  outerRadius: number;
  innerRadius: number;
}

// 4 Landscaped Highway Interchange Roundabouts connecting City Main Avenues to Inter-Biome Highways
export const URBAN_ROUNDABOUTS: UrbanRoundaboutSpec[] = [
  { id: 'rb_beach', x: 400, z: 2740, outerRadius: 34, innerRadius: 12.5 },
  { id: 'rb_forest', x: 2480, z: 400, outerRadius: 34, innerRadius: 12.5 },
  { id: 'rb_snow', x: -120, z: -2540, outerRadius: 34, innerRadius: 12.5 },
  { id: 'rb_desert', x: -3500, z: 2740, outerRadius: 34, innerRadius: 12.5 },
];

// Coastal Airbase HQ — West Coast adjacent to Metropolis & Desert Highway
export const AIRBASE_CENTER = {
  x: -4860,
  z: 2260,
};

// Dedicated 1,160m Fighter Jet Runway (RWY 36/18) + Taxiway beside Airbase HQ
export const RUNWAY_SPEC = {
  x: -4680,
  zCenter: 1750,
  zMin: 1170,
  zMax: 2330,
  width: 40,
  length: 1160,
  groundY: 3.2,
  surfaceY: 3.34,
  southSpawnZ: 2255,
  taxiway: {
    x1: -4818,
    x2: -4680,
    z: 2274,
    width: 16,
  },
} as const;

export interface PartnerBasePadSpec {
  partnerId: 'wingman_1' | 'wingman_2';
  callsign: 'ELI-1' | 'ELI-2';
  label: string;
  x: number;
  z: number;
  yaw: number;
  accentColor: string;
  accentHex: number;
}

// 2 Auxiliary Standby Helipads beside the official Airbase HQ pad for Eli 1 & Eli 2
export const PARTNER_BASE_PADS: ReadonlyArray<PartnerBasePadSpec> = [
  {
    partnerId: 'wingman_1',
    callsign: 'ELI-1',
    label: 'Heliponto Auxiliar Eli 1',
    x: AIRBASE_CENTER.x - 2,
    z: AIRBASE_CENTER.z - 48,
    yaw: -Math.PI * 0.34,
    accentColor: '#10b981',
    accentHex: 0x10b981,
  },
  {
    partnerId: 'wingman_2',
    callsign: 'ELI-2',
    label: 'Heliponto Auxiliar Eli 2',
    x: AIRBASE_CENTER.x + 56,
    z: AIRBASE_CENTER.z - 6,
    yaw: -Math.PI * 0.22,
    accentColor: '#f59e0b',
    accentHex: 0xf59e0b,
  },
];

// Deep Maritime Container Port on the West Harbor Bay
export const PORT_QUAY_POS = {
  x: -5500,
  z: -60,
  dockY: 3.15,
};

// ============================================================================
// +90% AMAZONIAN FOREST BIOME (East — Deep Continental Highlands, Lake, Dam & Rivers)
// ============================================================================
export const FOREST_REGION = {
  x: 7200,
  z: 320,
  rx: 5850,
  rz: 5650,
};

// Expanded Hydroelectric Reservoir Lake
export const LAKE_CENTER_X = 5050;
export const LAKE_CENTER_Z = -1000;
export const LAKE_RADIUS_X = 980;
export const LAKE_RADIUS_Z = 740;
export const LAKE_WATER_LEVEL = 24.0;

// Concrete Hydroelectric Dam at SW lip of Reservoir Lake
export const DAM_X = 4280;
export const DAM_Z = -260;
export const DAM_Y = 35.0;
export const DAM_ROTATION_Y = -0.76;

// Dam Overlook Helipad (H-05)
export const DAM_PAD_X = 3860;
export const DAM_PAD_Z = 150;
export const DAM_PAD_Y = 26.0;

// Deep Amazonian Forest Ranger Base Helipad (FLO-1)
export const FOREST_PAD_POS = {
  x: 6950,
  z: 2050,
  baseY: 22.0,
};

// Secondary Forest Lumber / Research Camp
export const FOREST_CAMP_POS = {
  x: 7920,
  z: -340,
  baseY: 58.0,
};

// Wooden Outpost Cabins scattered across the Amazonian hills & clearings
export const FOREST_OUTPOST_CABINS = [
  { x: 5720, z: 750, rotY: 0.42, baseY: 84.0 },
  { x: 7980, z: -460, rotY: -0.78, baseY: 48.0 },
  { x: 6520, z: -2460, rotY: 1.15, baseY: 156.0 },
  { x: 8820, z: 1420, rotY: -0.35, baseY: 120.0 },
  { x: 5350, z: 2540, rotY: 0.85, baseY: 42.0 },
  { x: 9980, z: -890, rotY: -0.62, baseY: 148.0 },
] as const;

// 38 Smooth Undulating Amazonian Hills, Foothills & Deep Continental Ridges (66m–222m)
export const FOREST_HILLS = [
  // Foothills & gentle foreground slopes
  { x: 3800, z: -1710, r: 810, peakY: 76 },
  { x: 3420, z: 1920, r: 720, peakY: 66 },
  { x: 5130, z: 4630, r: 860, peakY: 82 },
  { x: 5720, z: 580, r: 850, peakY: 94 },
  { x: 5970, z: 2130, r: 810, peakY: 88 },
  { x: 7130, z: -750, r: 890, peakY: 110 },
  // Mid-depth rolling jungle hills & broad ridges
  { x: 4670, z: -2880, r: 1000, peakY: 128 },
  { x: 6630, z: -2590, r: 1130, peakY: 158 },
  { x: 7680, z: 540, r: 1020, peakY: 138 },
  { x: 8300, z: 2630, r: 1060, peakY: 148 },
  { x: 6760, z: 3920, r: 970, peakY: 122 },
  { x: 8640, z: 4260, r: 1040, peakY: 132 },
  { x: 5050, z: -4300, r: 1080, peakY: 152 },
  { x: 6970, z: 960, r: 880, peakY: 102 },
  // Deep majestic continental ridges & broad rounded mounts
  { x: 8220, z: -1840, r: 1220, peakY: 182 },
  { x: 9430, z: -580, r: 1170, peakY: 174 },
  { x: 9560, z: 1090, r: 1200, peakY: 190 },
  { x: 9890, z: 2800, r: 1080, peakY: 158 },
  { x: 7600, z: -3720, r: 1260, peakY: 198 },
  { x: 9140, z: -3050, r: 1200, peakY: 188 },
  { x: 10390, z: -1540, r: 1170, peakY: 178 },
  { x: 10680, z: 250, r: 1130, peakY: 168 },
  { x: 10560, z: 2000, r: 1060, peakY: 154 },
  { x: 6220, z: -4630, r: 1040, peakY: 164 },
  { x: 8890, z: -4460, r: 1130, peakY: 176 },
  { x: 7600, z: 4960, r: 1000, peakY: 126 },
  // Far Eastern Continental Amazonian Serra Massifs
  { x: 11290, z: -2250, r: 1080, peakY: 206 },
  { x: 11600, z: -450, r: 1060, peakY: 192 },
  { x: 11210, z: 1340, r: 1030, peakY: 168 },
  { x: 10040, z: -3780, r: 1140, peakY: 212 },
  { x: 8930, z: 5730, r: 950, peakY: 138 },
  { x: 10380, z: 3730, r: 1000, peakY: 150 },
  // Outer Continental Amazonian Expansion Hills (+90% perimeter)
  { x: 12450, z: -1380, r: 1120, peakY: 196 },
  { x: 12650, z: 720, r: 1080, peakY: 178 },
  { x: 11850, z: 2580, r: 1040, peakY: 162 },
  { x: 11420, z: -3480, r: 1100, peakY: 218 },
  { x: 7450, z: -5350, r: 1050, peakY: 174 },
  { x: 9650, z: 5250, r: 980, peakY: 142 },
] as const;

// Fertile Valley Farm / Plantation Region ("Fazenda Vale Verde")
export const FARM_REGION = {
  x: 4280,
  z: 3520,
  rx: 920,
  rz: 700,
  groundY: 11.5,
};

export const FARM_PAD_POS = {
  x: 4080,
  z: 3380,
};

// ---------------------------------------------------------------------------
// Winding Amazonian Rivers (2 long multi-kilometer waterways flowing to sea)
// ---------------------------------------------------------------------------
export interface RiverPoint {
  x: number;
  z: number;
  waterY: number;
}

export interface ForestRiverSpec {
  id: string;
  name: string;
  width: number;
  points: RiverPoint[];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

function interpolateRiverPath(
  ctrl: Array<{ x: number; z: number; waterY: number }>,
  stepsPerSeg: number
): RiverPoint[] {
  const out: RiverPoint[] = [];
  for (let i = 0; i < ctrl.length - 1; i++) {
    const p0 = ctrl[Math.max(0, i - 1)];
    const p1 = ctrl[i];
    const p2 = ctrl[i + 1];
    const p3 = ctrl[Math.min(ctrl.length - 1, i + 2)];
    const count = i === ctrl.length - 2 ? stepsPerSeg : stepsPerSeg - 1;
    for (let s = 0; s <= count; s++) {
      const t = s / stepsPerSeg;
      const t2 = t * t;
      const t3 = t2 * t;
      const x =
        0.5 *
        (2 * p1.x +
          (-p0.x + p2.x) * t +
          (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
          (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3);
      const z =
        0.5 *
        (2 * p1.z +
          (-p0.z + p2.z) * t +
          (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * t2 +
          (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * t3);
      const waterY = p1.waterY + (p2.waterY - p1.waterY) * t;
      out.push({ x, z, waterY });
    }
  }
  return out;
}

function makeRiverSpec(
  id: string,
  name: string,
  width: number,
  ctrl: Array<{ x: number; z: number; waterY: number }>
): ForestRiverSpec {
  const points = interpolateRiverPath(ctrl, 14);
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  }
  return {
    id,
    name,
    width,
    points,
    minX: minX - width * 4.2,
    maxX: maxX + width * 4.2,
    minZ: minZ - width * 4.2,
    maxZ: maxZ + width * 4.2,
  };
}

export const FOREST_RIVERS: ForestRiverSpec[] = [
  // River 1: Rio Esmeralda (Reservoir Dam -> lush jungle canyons -> East continental coast & ocean mouth)
  makeRiverSpec('river_east', 'Rio Esmeralda', 62, [
    { x: 4300, z: -290, waterY: 16.5 },
    { x: 4950, z: 460, waterY: 13.0 },
    { x: 6010, z: 1130, waterY: 9.8 },
    { x: 7150, z: 880, waterY: 7.2 },
    { x: 8590, z: 1500, waterY: 4.5 },
    { x: 10360, z: 2110, waterY: 2.2 },
    { x: 12860, z: 2590, waterY: 0.7 },
    { x: 16250, z: 3040, waterY: 0.0 },
  ]),
  // River 2: Rio Vale Verde (Central Amazonian highlands -> past Farm Valley -> SE Coast & ocean mouth)
  makeRiverSpec('river_valley', 'Rio Vale Verde', 52, [
    { x: 6340, z: 2880, waterY: 12.2 },
    { x: 5590, z: 3500, waterY: 9.1 },
    { x: 5090, z: 4460, waterY: 6.2 },
    { x: 6190, z: 5950, waterY: 3.4 },
    { x: 7680, z: 7260, waterY: 1.2 },
    { x: 9550, z: 8620, waterY: 0.0 },
  ]),
];

export interface RiverSample {
  inRiver: boolean;
  inside: boolean;
  carveFactor: number;
  width: number;
  dist: number;
  halfWidth: number;
  waterY: number;
}

const _riverResult: RiverSample = {
  inRiver: false,
  inside: false,
  carveFactor: 0,
  width: 44,
  dist: 9999,
  halfWidth: 22,
  waterY: 0,
};

export function getRiverSample(x: number, z: number): RiverSample {
  let bestDistSq = 1e12;
  let bestHalfW = 22;
  let bestWaterY = 0;

  for (let r = 0; r < FOREST_RIVERS.length; r++) {
    const rev = FOREST_RIVERS[r];
    if (x < rev.minX || x > rev.maxX || z < rev.minZ || z > rev.maxZ) continue;
    const pts = rev.points;
    const hw = rev.width * 0.5;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const abx = b.x - a.x;
      const abz = b.z - a.z;
      const lenSq = abx * abx + abz * abz;
      const t = lenSq > 1e-4 ? Math.max(0, Math.min(1, ((x - a.x) * abx + (z - a.z) * abz) / lenSq)) : 0;
      const px = a.x + abx * t;
      const pz = a.z + abz * t;
      const dx = x - px;
      const dz = z - pz;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestHalfW = hw;
        bestWaterY = a.waterY + (b.waterY - a.waterY) * t;
      }
    }
  }

  const dist = Math.sqrt(bestDistSq);
  const inside = dist <= bestHalfW;
  _riverResult.inRiver = inside;
  _riverResult.inside = inside;
  _riverResult.dist = dist;
  _riverResult.halfWidth = bestHalfW;
  _riverResult.width = bestHalfW * 2;
  _riverResult.carveFactor =
    dist < bestHalfW * 3.2 ? 1 - smoothstep(bestHalfW * 0.85, bestHalfW * 3.2, dist) : 0;
  _riverResult.waterY = bestWaterY;
  return _riverResult;
}

// ============================================================================
// +90% SNOW BIOME (North — Vast Snow Plains + Towering Alpine Cordillera)
// ============================================================================
export const SNOW_REGION = {
  x: 220,
  z: -8650,
  rx: 7100,
  rz: 5250,
};

// Highest Alpine Summit Helipad ("Pine Peak", H-06) — demands a real climb!
export const SNOW_PEAK_POS = {
  x: 1080,
  z: -8700,
  summitY: 338.0,
};

// Ski Village Lodge sitting on the broad southern Snow Plains shelf
export const SKI_BASE_POS = {
  x: -380,
  z: -5480,
  baseY: 36.0,
};

// Polar Plains Outpost Helipad (NEV-2) in the expansive Western Snow Plains
export const SNOW_PLAINS_PAD_POS = {
  x: -2850,
  z: -5700,
  baseY: 34.0,
};

// 24 Towering Alpine Cordillera Peaks (132m–364m) flanking broad Snow Plains
export const SNOW_PEAKS = [
  { x: 1080, z: -8700, r: 1580, peakY: 338 }, // Pine Peak Summit (H-06)
  { x: -1000, z: -8850, r: 1710, peakY: 364 }, // Monte Glacial (Highest Peak)
  { x: -3090, z: -8260, r: 1540, peakY: 312 }, // Pico Aurora Oeste
  { x: -4630, z: -7260, r: 1340, peakY: 252 }, // Serra Polar Oeste
  { x: 3050, z: -9020, r: 1620, peakY: 346 }, // Cordilheira Leste Alta
  { x: 3860, z: -7280, r: 1340, peakY: 274 }, // Summit Radar Peak
  { x: 4960, z: -7890, r: 1420, peakY: 262 }, // Espigão Nordeste
  { x: 5510, z: -6100, r: 1210, peakY: 198 }, // Contraforte Boreal
  { x: -1840, z: -10140, r: 1500, peakY: 308 }, // Pico Ártico Norte
  { x: 340, z: -10400, r: 1580, peakY: 330 }, // Cume Norte Extremo
  { x: 2340, z: -10310, r: 1480, peakY: 298 }, // Crista Gelada
  { x: -3920, z: -9480, r: 1300, peakY: 238 }, // Pico do Vento
  { x: 2000, z: -6930, r: 1130, peakY: 210 }, // Colina Alpina Central
  { x: -2000, z: -7220, r: 1080, peakY: 188 }, // Morro da Neve
  { x: -5050, z: -5600, r: 1000, peakY: 152 }, // Colina Nevada Oeste
  { x: 4420, z: -5130, r: 960, peakY: 142 }, // Passagem Nevada Leste
  { x: -580, z: -7130, r: 920, peakY: 164 }, // Pista Ski Norte
  { x: 1000, z: -6220, r: 880, peakY: 132 }, // Morro do Teleférico
  { x: -1340, z: -11650, r: 1340, peakY: 288 }, // Maciço Ártico Profundo
  { x: 1310, z: -11780, r: 1360, peakY: 298 }, // Grande Geleira Norte
  { x: -5260, z: -9020, r: 1170, peakY: 224 }, // Pico Extremo Noroeste
  { x: 5400, z: -9120, r: 1220, peakY: 240 }, // Pico Extremo Nordeste
  { x: -3480, z: -11200, r: 1240, peakY: 258 }, // Geleira Polar Oeste
  { x: 3560, z: -11150, r: 1200, peakY: 266 }, // Maciço Boreal Leste
] as const;

export const RADAR_PEAK_POS = {
  x: 3860,
  z: -7280,
};

// ============================================================================
// +90% GIANT DESERT BIOME (South-West — Plains, Dunes, Red Mesas & Energy Parks)
// ============================================================================
export const DESERT_REGION = {
  x: -5800,
  z: 7800,
  rx: 6080,
  rz: 4820,
};

export const DESERT_PAD_POS = {
  x: -4450,
  z: 6100,
  baseY: 20.0,
};

export const SOLAR_STATION_POS = {
  x: -2260,
  z: 6650,
  y: 19.0,
};

export const SOLAR_PAD_POS = {
  x: -2040,
  z: 6650,
};

// 18 Flat-Topped Red Sandstone Mesas & Canyon Buttes (68m–146m)
export const DESERT_MESAS = [
  { x: -6180, z: 6300, rx: 500, rz: 390, topY: 118 },
  { x: -5260, z: 8050, rx: 550, rz: 430, topY: 138 },
  { x: -3380, z: 8180, rx: 470, rz: 360, topY: 110 },
  { x: -7260, z: 7430, rx: 540, rz: 405, topY: 132 },
  { x: -7760, z: 5340, rx: 485, rz: 355, topY: 102 },
  { x: -3720, z: 4880, rx: 405, rz: 320, topY: 90 },
  { x: -5970, z: 4550, rx: 440, rz: 335, topY: 98 },
  { x: -1500, z: 8300, rx: 465, rz: 340, topY: 100 },
  { x: -2590, z: 9300, rx: 500, rz: 380, topY: 114 },
  { x: -4550, z: 9430, rx: 530, rz: 395, topY: 128 },
  { x: -6630, z: 8800, rx: 460, rz: 355, topY: 112 },
  { x: -8470, z: 6630, rx: 480, rz: 375, topY: 146 },
  { x: -1120, z: 5300, rx: 360, rz: 290, topY: 78 },
  { x: -3780, z: 3820, rx: 340, rz: 270, topY: 70 },
  { x: -6930, z: 3840, rx: 395, rz: 300, topY: 84 },
  { x: -500, z: 7680, rx: 375, rz: 290, topY: 74 },
  { x: -8950, z: 8550, rx: 490, rz: 380, topY: 136 },
  { x: -6620, z: 10850, rx: 470, rz: 350, topY: 124 },
] as const;

// 18 Giant Wind Turbines distributed across open desert plateaus
export const WIND_TURBINES = [
  { x: -5050, z: 5340, yaw: 0.42 },
  { x: -5380, z: 5720, yaw: 0.45 },
  { x: -5720, z: 5380, yaw: 0.40 },
  { x: -6510, z: 5550, yaw: 0.48 },
  { x: -6840, z: 5970, yaw: 0.44 },
  { x: -7180, z: 6220, yaw: 0.41 },
  { x: -6630, z: 7260, yaw: 0.36 },
  { x: -6300, z: 7590, yaw: 0.38 },
  { x: -5970, z: 7340, yaw: 0.35 },
  { x: -3500, z: 7130, yaw: 0.52 },
  { x: -3170, z: 7470, yaw: 0.50 },
  { x: -2840, z: 7220, yaw: 0.48 },
  { x: -1750, z: 5800, yaw: 0.46 },
  { x: -1420, z: 6130, yaw: 0.44 },
  { x: -4090, z: 7380, yaw: 0.39 },
  { x: -4460, z: 7680, yaw: 0.43 },
  { x: -7470, z: 4680, yaw: 0.47 },
  { x: -7800, z: 4340, yaw: 0.45 },
] as const;

// ============================================================================
// +90% COSTA DO SOL BEACH BIOME (Long Wide SE Golden Bay)
// ============================================================================
export const BEACH_ANGLE_START = 0.56;
export const BEACH_ANGLE_END = 1.48;

export const BEACH_REGION = {
  x: 4680,
  z: 8550,
  rx: 4100,
  rz: 2060,
  angleStart: BEACH_ANGLE_START,
  angleEnd: BEACH_ANGLE_END,
};

// ============================================================================
// 3 PROPORTIONALLY REPOSITIONED OFFSHORE OIL RIGS (~3,000m+ OFFSHORE)
// ============================================================================
export interface OilRigSpec {
  id: string;
  padId: string;
  name: string;
  shortCode: string;
  district: string;
  x: number;
  z: number;
  deckY: number;
  padX: number;
  padZ: number;
  padY: number;
}

export const OIL_RIGS: OilRigSpec[] = [
  {
    id: 'oilrig_alpha',
    padId: 'pad_oil_rig',
    name: 'Plataforma Alpha',
    shortCode: 'OIL-1',
    district: 'Alto Mar Sudeste',
    x: 10850,
    z: 10100,
    deckY: 43.0,
    padX: 10777,
    padZ: 10082,
    padY: 63.5,
  },
  {
    id: 'oilrig_bravo',
    padId: 'pad_oil_rig_bravo',
    name: 'Plataforma Bravo',
    shortCode: 'OIL-2',
    district: 'Alto Mar Nordeste',
    x: 11380,
    z: -11250,
    deckY: 44.0,
    padX: 11307,
    padZ: -11268,
    padY: 64.5,
  },
  {
    id: 'oilrig_charlie',
    padId: 'pad_oil_rig_charlie',
    name: 'Plataforma Charlie',
    shortCode: 'OIL-3',
    district: 'Alto Mar Oeste',
    x: -12350,
    z: 3420,
    deckY: 43.5,
    padX: -12423,
    padZ: 3402,
    padY: 64.0,
  },
];

export const OIL_RIG_POS = OIL_RIGS[0];

// ============================================================================
// INTER-BIOME PAVED CONTINENTAL HIGHWAY NETWORK (City <-> All 4 Biomes)
// ============================================================================
export interface HighwayPoint {
  x: number;
  z: number;
}

export interface HighwayRouteSpec {
  id: string;
  name: string;
  width: number;
  points: HighwayPoint[];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

function interpolateHighwayPath(ctrl: HighwayPoint[], stepsPerSeg: number): HighwayPoint[] {
  const out: HighwayPoint[] = [];
  for (let i = 0; i < ctrl.length - 1; i++) {
    const p0 = ctrl[Math.max(0, i - 1)];
    const p1 = ctrl[i];
    const p2 = ctrl[i + 1];
    const p3 = ctrl[Math.min(ctrl.length - 1, i + 2)];
    const count = i === ctrl.length - 2 ? stepsPerSeg : stepsPerSeg - 1;
    for (let s = 0; s <= count; s++) {
      const t = s / stepsPerSeg;
      const t2 = t * t;
      const t3 = t2 * t;
      const x =
        0.5 *
        (2 * p1.x +
          (-p0.x + p2.x) * t +
          (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
          (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3);
      const z =
        0.5 *
        (2 * p1.z +
          (-p0.z + p2.z) * t +
          (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * t2 +
          (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * t3);
      out.push({ x, z });
    }
  }
  return out;
}

function makeHighwayRoute(
  id: string,
  name: string,
  width: number,
  ctrl: HighwayPoint[],
  stepsPerSeg = 12
): HighwayRouteSpec {
  const points = interpolateHighwayPath(ctrl, stepsPerSeg);
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  }
  const pad = width * 2.5 + 24;
  return {
    id,
    name,
    width,
    points,
    minX: minX - pad,
    maxX: maxX + pad,
    minZ: minZ - pad,
    maxZ: maxZ + pad,
  };
}

export const HIGHWAY_ROUTES: HighwayRouteSpec[] = [
  // 1. Rodovia Costa do Sol (City South -> sweeping SE inland coastal ridge overlooking beach without touching sand)
  makeHighwayRoute('hw_beach', 'Rodovia Costa do Sol', 18, [
    { x: 400, z: 2740 },
    { x: 1000, z: 3880 },
    { x: 1720, z: 5170 },
    { x: 2670, z: 6210 },
    { x: 3920, z: 6380 },
    { x: 5250, z: 6000 },
    { x: 6550, z: 5460 },
    { x: 7680, z: 4840 },
  ]),
  // 2. Rodovia Trans-Amazônica (City East -> Dam -> Farm Valley -> Amazonian Hills -> Base Florestal -> Deep Jungle)
  makeHighwayRoute('hw_forest', 'Rodovia Trans-Amazônica', 17, [
    { x: 2480, z: 400 },
    { x: 3300, z: 480 },
    { x: 3850, z: 960 },
    { x: 4240, z: 2340 },
    { x: 4650, z: 3080 },
    { x: 5720, z: 2750 },
    { x: 6840, z: 2170 },
    { x: 7850, z: 1420 },
    { x: 8680, z: 290 },
    { x: 8180, z: -790 },
  ]),
  // 3. Rodovia da Cordilheira (City North -> Alpine Foothills -> Snow Plains & Ski Village -> Polar Plains Outpost)
  makeHighwayRoute('hw_snow', 'Rodovia da Cordilheira', 17, [
    { x: -120, z: -2540 },
    { x: -340, z: -3500 },
    { x: -340, z: -4460 },
    { x: -380, z: -5350 },
    { x: -1340, z: -5600 },
    { x: -2420, z: -5680 },
    { x: -3300, z: -5520 },
  ]),
  // 4. Rodovia do Deserto (City West -> Solar Station -> Posto Cânion -> Wind Farm, clear of sandstone mesas)
  makeHighwayRoute('hw_desert', 'Rodovia do Deserto', 18, [
    { x: -3500, z: 2740 },
    { x: -2950, z: 3300 },
    { x: -2540, z: 4100 },
    { x: -2420, z: 5180 },
    { x: -2460, z: 6220 },
    { x: -3380, z: 6220 },
    { x: -4300, z: 5800 },
    { x: -5260, z: 5510 },
    { x: -6380, z: 5470 },
  ]),
];

export interface HighwaySample {
  onRoad: boolean;
  dist: number;
  halfWidth: number;
  closestX: number;
  closestZ: number;
}

const _hwResult: HighwaySample = {
  onRoad: false,
  dist: 9999,
  halfWidth: 9,
  closestX: 0,
  closestZ: 0,
};

export function getHighwaySample(x: number, z: number): HighwaySample {
  let bestDistSq = 1e12;
  let bestHalfW = 9;
  let bestPx = x;
  let bestPz = z;

  for (let r = 0; r < HIGHWAY_ROUTES.length; r++) {
    const hw = HIGHWAY_ROUTES[r];
    if (x < hw.minX || x > hw.maxX || z < hw.minZ || z > hw.maxZ) continue;
    const pts = hw.points;
    const halfW = hw.width * 0.5;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const abx = b.x - a.x;
      const abz = b.z - a.z;
      const lenSq = abx * abx + abz * abz;
      const t = lenSq > 1e-4 ? Math.max(0, Math.min(1, ((x - a.x) * abx + (z - a.z) * abz) / lenSq)) : 0;
      const px = a.x + abx * t;
      const pz = a.z + abz * t;
      const dx = x - px;
      const dz = z - pz;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestHalfW = halfW;
        bestPx = px;
        bestPz = pz;
      }
    }
  }

  const dist = Math.sqrt(bestDistSq);
  _hwResult.onRoad = dist <= bestHalfW;
  _hwResult.dist = dist;
  _hwResult.halfWidth = bestHalfW;
  _hwResult.closestX = bestPx;
  _hwResult.closestZ = bestPz;
  return _hwResult;
}

// ============================================================================
// BIOME MASKS & CONTINENTAL COASTLINE
// ============================================================================
function angularDiff(a: number, b: number): number {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export function getCoastBiome(angle: number): CoastBiome {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a <= -Math.PI) a += Math.PI * 2;
  if (a >= BEACH_ANGLE_START && a <= BEACH_ANGLE_END) return 'beach';
  if (a > BEACH_ANGLE_END && a < 2.55) return 'desert';
  if (a >= 2.55 || a <= -2.35) return 'port';
  if (a > -2.35 && a < -0.78) return 'snow';
  return 'forest';
}

export function getBeachSectorWeight(angle: number): number {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a <= -Math.PI) a += Math.PI * 2;
  const inLow = smoothstep(BEACH_ANGLE_START - 0.14, BEACH_ANGLE_START + 0.08, a);
  const inHigh = 1 - smoothstep(BEACH_ANGLE_END - 0.08, BEACH_ANGLE_END + 0.14, a);
  return inLow * inHigh;
}

export function getDesertWeight(x: number, z: number): number {
  const dx = (x - DESERT_REGION.x) / DESERT_REGION.rx;
  const dz = (z - DESERT_REGION.z) / DESERT_REGION.rz;
  const d = Math.hypot(dx, dz);
  if (d >= 1.24) return 0;
  return 1 - smoothstep(0.68, 1.22, d);
}

export function getSnowWeight(x: number, z: number): number {
  const dx = (x - SNOW_REGION.x) / SNOW_REGION.rx;
  const dz = (z - SNOW_REGION.z) / SNOW_REGION.rz;
  const d = Math.hypot(dx, dz);
  if (d >= 1.22) return 0;
  return 1 - smoothstep(0.66, 1.18, d);
}

export function getForestWeight(x: number, z: number): number {
  const dx = (x - FOREST_REGION.x) / FOREST_REGION.rx;
  const dz = (z - FOREST_REGION.z) / FOREST_REGION.rz;
  const d = Math.hypot(dx, dz);
  if (d >= 1.24) return 0;
  return 1 - smoothstep(0.66, 1.22, d);
}

export function getFarmWeight(x: number, z: number): number {
  const dx = (x - FARM_REGION.x) / FARM_REGION.rx;
  const dz = (z - FARM_REGION.z) / FARM_REGION.rz;
  const d = Math.hypot(dx, dz);
  if (d >= 1.15) return 0;
  return 1 - smoothstep(0.72, 1.12, d);
}

export function getIslandCoastRadius(angle: number): number {
  const base = 14560;
  const harmonic =
    560 * Math.cos(angle * 2) +
    400 * Math.sin(angle * 3 - 0.5) -
    290 * Math.cos(angle * 4 + 0.8) +
    195 * Math.sin(angle * 5 + 0.3) +
    125 * Math.cos(angle * 7 - 0.6);

  // West Harbor Bay indentation so the Container Port meets deep navigable ocean right at x = -5500
  const dHarbor = angularDiff(angle, Math.PI);
  const harborIndent = -9620 * Math.exp(-(dHarbor * dHarbor) / (2 * 0.31 * 0.31));

  // Broad North & NW Alpine Continental Massif reaching deep inland (~16.2 km)
  const dNorth = angularDiff(angle, -Math.PI * 0.56);
  const northBulge = 1700 * Math.exp(-(dNorth * dNorth) / (2 * 0.50 * 0.50));

  // East Amazonian Continental Highlands bulge (~15.9 km)
  const dEast = angularDiff(angle, 0.08);
  const eastBulge = 1340 * Math.exp(-(dEast * dEast) / (2 * 0.45 * 0.45));

  // Sweeping SE Costa do Sol Beach Gulf
  const dBeach = angularDiff(angle, 1.02);
  const beachBay = -3820 * Math.exp(-(dBeach * dBeach) / (2 * 0.42 * 0.42));

  // Broad SW Desert Plateau Continental Expanse (~16.0 km)
  const dDesert = angularDiff(angle, 2.24);
  const desertCape = 1450 * Math.exp(-(dDesert * dDesert) / (2 * 0.45 * 0.45));

  // NE Offshore Rig Gulf (deep navigable sea channel around Oil Rig Bravo)
  const dNeGulf = angularDiff(angle, -0.78);
  const neGulfIndent = -2680 * Math.exp(-(dNeGulf * dNeGulf) / (2 * 0.24 * 0.24));

  return Math.max(
    5400,
    base + harmonic + harborIndent + northBulge + eastBulge + beachBay + desertCape + neGulfIndent
  );
}

// Compute Costa do Sol Helipad, Resort Hotels, Wooden Piers & Lighthouse directly from the continental coastline
const _beachPadAngle = 1.08;
const _beachPadCoastR = getIslandCoastRadius(_beachPadAngle);
export const BEACH_PAD_POS = {
  x: Math.round(Math.cos(_beachPadAngle) * (_beachPadCoastR - 235)),
  z: Math.round(Math.sin(_beachPadAngle) * (_beachPadCoastR - 235)),
};

const _hotel0Angle = 1.21;
const _hotel0CoastR = getIslandCoastRadius(_hotel0Angle);
const _hotel1Angle = 0.88;
const _hotel1CoastR = getIslandCoastRadius(_hotel1Angle);
export const RESORT_HOTELS = [
  {
    x: Math.round(Math.cos(_hotel0Angle) * (_hotel0CoastR - 255)),
    z: Math.round(Math.sin(_hotel0Angle) * (_hotel0CoastR - 255)),
    rotY: 0.34,
    name: 'Resort Costa do Sol',
  },
  {
    x: Math.round(Math.cos(_hotel1Angle) * (_hotel1CoastR - 255)),
    z: Math.round(Math.sin(_hotel1Angle) * (_hotel1CoastR - 255)),
    rotY: 0.64,
    name: 'Grand Palace Praia',
  },
] as const;

export const RESORT_HOTEL_POS = RESORT_HOTELS[0];

const _pier1Angle = 0.82;
const _pier1CoastR = getIslandCoastRadius(_pier1Angle);
const _pier2Angle = 1.24;
const _pier2CoastR = getIslandCoastRadius(_pier2Angle);

export const BEACH_PIERS = [
  {
    angle: _pier1Angle,
    x1: Math.cos(_pier1Angle) * (_pier1CoastR - 30),
    z1: Math.sin(_pier1Angle) * (_pier1CoastR - 30),
    x2: Math.cos(_pier1Angle) * (_pier1CoastR + 145),
    z2: Math.sin(_pier1Angle) * (_pier1CoastR + 145),
    deckY: 2.35,
  },
  {
    angle: _pier2Angle,
    x1: Math.cos(_pier2Angle) * (_pier2CoastR - 30),
    z1: Math.sin(_pier2Angle) * (_pier2CoastR - 30),
    x2: Math.cos(_pier2Angle) * (_pier2CoastR + 135),
    z2: Math.sin(_pier2Angle) * (_pier2CoastR + 135),
    deckY: 2.35,
  },
] as const;

export const BEACH_PIER = BEACH_PIERS[0];

const _lhAngle = 0.49;
const _lhCoastR = getIslandCoastRadius(_lhAngle);
export const LIGHTHOUSE_POS = {
  x: Math.cos(_lhAngle) * (_lhCoastR - 110),
  z: Math.sin(_lhAngle) * (_lhCoastR - 110),
};

export function getLakeWobble(angle: number): number {
  return (
    1 +
    0.11 * Math.sin(angle * 3 + 0.6) +
    0.07 * Math.cos(angle * 5 - 0.8) +
    0.04 * Math.sin(angle * 2 + 1.4)
  );
}

export function getLakeDistanceFactor(x: number, z: number): number {
  const dx = (x - LAKE_CENTER_X) / LAKE_RADIUS_X;
  const dz = (z - LAKE_CENTER_Z) / LAKE_RADIUS_Z;
  const angle = Math.atan2(dz, dx);
  return Math.hypot(dx, dz) / getLakeWobble(angle);
}

// ============================================================================
// DETERMINISTIC MULTI-OCTAVE FBM CONTINENTAL TERRAIN ELEVATION
// ============================================================================
function getRawContinentalHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const angle = Math.atan2(z, x);
  const coastR = getIslandCoastRadius(angle);
  const distToSea = coastR - r;
  const beachWeight = getBeachSectorWeight(angle);

  // Far out at sea: smooth ocean floor
  if (distToSea < -300) {
    return -16.0;
  }

  // Smooth coastal shoreline shelf (wide gentle golden sand slope aligned cleanly with Costa do Sol coastR)
  const shelfStart = -180 - beachWeight * 36;
  const shelfEnd = 300 - beachWeight * 260;
  const coastalMask = smoothstep(shelfStart, shelfEnd, distToSea);

  // Base continental elevation: realistic plains with subtle macro FBM undulation
  const macroNoise = fbm2D(x * 0.00042 + 4.1, z * 0.00042 - 2.3, 4);
  const microNoise = fbm2D(x * 0.0019 - 7.8, z * 0.0019 + 5.2, 3);
  let h = 4.2 + macroNoise * 14.5 + (microNoise - 0.5) * 4.5;

  // --- 1. AMAZONIAN FOREST RELIEF (Smooth undulating rolling hills, gentle slopes & shallow valleys) ---
  const forestW = getForestWeight(x, z);
  if (forestW > 0.002) {
    // Domain-warped organic multi-octave FBM rolling hills (zero sharp spikes or square ledges)
    const warpX = fbm2D(x * 0.00042 + 2.7, z * 0.00042 - 1.4, 2) * 320;
    const warpZ = fbm2D(x * 0.00042 - 5.1, z * 0.00042 + 3.8, 2) * 320;
    const fBroad = fbm2D((x + warpX) * 0.00058 + 1.3, (z + warpZ) * 0.00058 + 2.9, 4);
    const fRolling = fbm2D(x * 0.00105 - 2.4, z * 0.00105 + 6.2, 3);
    const valleyMask = smoothstep(0.32, 0.86, fBroad);
    h += forestW * (9.5 + fRolling * 22.0 + valleyMask * 48.0);

    const softMax = (a: number, b: number, k: number): number => {
      const d = Math.max(k - Math.abs(a - b), 0) / k;
      return Math.max(a, b) + d * d * k * 0.25;
    };

    const hillRegionWeight = smoothstep(0.015, 0.32, forestW);
    if (hillRegionWeight > 0.001) {
      let hillH = h;
      for (let i = 0; i < FOREST_HILLS.length; i++) {
        const hill = FOREST_HILLS[i];
        const rad = hill.r * 1.58;
        const d = Math.hypot(x - hill.x, z - hill.z);
        if (d < rad) {
          const u = Math.max(0, 1 - d / rad);
          // Smooth bell profile with gentle organic shoulder undulation
          const bell = u * u * (3 - 2 * u);
          const slopeMod = 0.88 + 0.24 * fbm2D(x * 0.0014 + i * 2.3, z * 0.0014 - i * 1.7, 3);
          const mound = Math.pow(bell, 1.08) * hill.peakY * slopeMod;
          hillH = softMax(hillH, 10.5 + mound, 18.0);
        }
      }
      h = h * (1 - hillRegionWeight) + hillH * hillRegionWeight;
    }

    // Keep Rodovia Trans-Amazônica (hw_forest) smoothly nestled along gentle forest valleys & slopes
    const hwForest = HIGHWAY_ROUTES[1];
    if (
      hwForest &&
      x >= hwForest.minX - 110 &&
      x <= hwForest.maxX + 110 &&
      z >= hwForest.minZ - 110 &&
      z <= hwForest.maxZ + 110
    ) {
      let bestSq = 1e9;
      const pts = hwForest.points;
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        const abx = b.x - a.x;
        const abz = b.z - a.z;
        const lsq = abx * abx + abz * abz;
        const t = lsq > 1e-4 ? Math.max(0, Math.min(1, ((x - a.x) * abx + (z - a.z) * abz) / lsq)) : 0;
        const dx = x - (a.x + abx * t);
        const dz = z - (a.z + abz * t);
        const dsq = dx * dx + dz * dz;
        if (dsq < bestSq) bestSq = dsq;
      }
      const hwDist = Math.sqrt(bestSq);
      if (hwDist < 155) {
        const valleyFloor = Math.min(h, 13.5 + fRolling * 5.0);
        const easeT = 1 - smoothstep(26, 155, hwDist);
        h = h * (1 - easeT * 0.95) + valleyFloor * (easeT * 0.95);
      }
    }

    // Small natural clearing terraces so forest camp & outpost cabins sit flush on hill slopes
    const dCamp = Math.hypot(x - FOREST_CAMP_POS.x, z - FOREST_CAMP_POS.z);
    if (dCamp < 46) {
      const t = 1 - smoothstep(18, 46, dCamp);
      h = h * (1 - t) + FOREST_CAMP_POS.baseY * t;
    }
    for (let i = 0; i < FOREST_OUTPOST_CABINS.length; i++) {
      const oc = FOREST_OUTPOST_CABINS[i];
      const dOc = Math.hypot(x - oc.x, z - oc.z);
      if (dOc < 36) {
        const t = 1 - smoothstep(14, 36, dOc);
        h = h * (1 - t) + oc.baseY * t;
      }
    }
  }

  // --- 2. SNOW BIOME (Vast open Snow Plains on southern shelf + Towering Alpine Cordillera) ---
  const snowW = getSnowWeight(x, z);
  if (snowW > 0.002) {
    // Broad Snow Plains plateau (z around -3450..-6500): smooth snowy tundra plains for landings/low passes
    const plainBand =
      snowW *
      smoothstep(-3450, -4500, z) *
      (1 - smoothstep(-6100, -7150, z));
    const snowPlainH = 26.0 + fbm2D(x * 0.00072, z * 0.00072, 3) * 14.0;
    h = h * (1 - plainBand * 0.85) + snowPlainH * (plainBand * 0.85);

    // High Alpine Cordillera massif rising dramatically behind the snow plains
    const alpineMask = snowW * smoothstep(-5600, -7450, z);
    if (alpineMask > 0.001) {
      const ridgeH = ridgedFbm2D(x * 0.00056 - 3.2, z * 0.00056 + 1.9, 4);
      h += alpineMask * (36.0 + Math.pow(ridgeH, 1.45) * 128.0);
    }

    // 18 Dramatic Alpine Peaks (122m–342m)
    for (let i = 0; i < SNOW_PEAKS.length; i++) {
      const pk = SNOW_PEAKS[i];
      const d = Math.hypot(x - pk.x, z - pk.z);
      if (d < pk.r * 1.38) {
        const u = Math.max(0, 1 - d / (pk.r * 1.38));
        const crag = 0.86 + 0.24 * ridgedFbm2D(x * 0.0026 + i * 1.9, z * 0.0026 + i * 2.7, 3);
        const mountainH = 22.0 + Math.pow(u, 1.62) * (pk.peakY - 22.0) * (i === 0 && d < 65 ? 1.0 : crag);
        h = Math.max(h, mountainH);
      }
    }

    // Flat summit landing table for Pine Peak Helipad (H-06)
    const dSummit = Math.hypot(x - SNOW_PEAK_POS.x, z - SNOW_PEAK_POS.z);
    if (dSummit < 48) {
      const t = 1 - smoothstep(20, 48, dSummit);
      h = h * (1 - t) + SNOW_PEAK_POS.summitY * t;
    }

    // Flat terrace for Ski Base Lodge & Helipad (H-07)
    const dSki = Math.hypot(x - SKI_BASE_POS.x, z - SKI_BASE_POS.z);
    if (dSki < 130) {
      const t = 1 - smoothstep(64, 130, dSki);
      h = h * (1 - t) + SKI_BASE_POS.baseY * t;
    }

    // Flat terrace for Polar Plains Outpost (NEV-2)
    const dPolarPad = Math.hypot(x - SNOW_PLAINS_PAD_POS.x, z - SNOW_PLAINS_PAD_POS.z);
    if (dPolarPad < 115) {
      const t = 1 - smoothstep(55, 115, dPolarPad);
      h = h * (1 - t) + SNOW_PLAINS_PAD_POS.baseY * t;
    }

    // Flat summit shelf for East Alpine Radar Station
    const dRadar = Math.hypot(x - RADAR_PEAK_POS.x, z - RADAR_PEAK_POS.z);
    if (dRadar < 40) {
      const t = 1 - smoothstep(18, 40, dRadar);
      h = h * (1 - t) + 270.0 * t;
    }
  }

  // --- 3. GIANT DESERT BIOME (Arid Plains + Sculpted Dunes + 16 Red Sandstone Mesas) ---
  const desertW = getDesertWeight(x, z);
  if (desertW > 0.002) {
    const duneWaves =
      Math.sin(x * 0.0095 + z * 0.0052 + fbm2D(x * 0.0014, z * 0.0014, 2) * 3.0) * 4.8 +
      fbm2D(x * 0.0012 + 8.3, z * 0.0012 - 4.1, 3) * 14.5;
    const desertPlain = 16.5 + duneWaves;
    h = h * (1 - desertW * 0.88) + desertPlain * (desertW * 0.88);

    // 16 Flat-Topped Sandstone Mesas with steep terraced walls
    for (let i = 0; i < DESERT_MESAS.length; i++) {
      const m = DESERT_MESAS[i];
      const md = Math.hypot((x - m.x) / m.rx, (z - m.z) / m.rz);
      if (md < 1.55) {
        const edgeNoise = 0.08 * (valueNoise2D(x * 0.008 + i, z * 0.008 - i) - 0.5);
        const mesaMask = 1 - smoothstep(0.68 + edgeNoise, 1.38 + edgeNoise, md);
        const stepped = mesaMask > 0.12 ? Math.pow(mesaMask, 0.52) : mesaMask;
        h = Math.max(h, desertPlain + stepped * (m.topY - desertPlain));
      }
    }

    // Flat grading for Desert Canyon Outpost (DES-1) & Solar Power Station (DES-2)
    const dDesPad = Math.hypot(x - DESERT_PAD_POS.x, z - DESERT_PAD_POS.z);
    if (dDesPad < 110) {
      const t = 1 - smoothstep(52, 110, dDesPad);
      h = h * (1 - t) + DESERT_PAD_POS.baseY * t;
    }
    const dSolar = Math.hypot(x - SOLAR_STATION_POS.x, z - SOLAR_STATION_POS.z);
    if (dSolar < 210) {
      const t = 1 - smoothstep(120, 210, dSolar);
      h = h * (1 - t) + SOLAR_STATION_POS.y * t;
    }
  }

  // --- 4. GIANT METROPOLIS, AIRBASE HQ & PORT APRON (Broad Flat Urban Plateau) ---
  const inUrbanPadX = Math.max(0, URBAN_BOUNDS.minX - 180 - x, x - (URBAN_BOUNDS.maxX + 180));
  const inUrbanPadZ = Math.max(0, URBAN_BOUNDS.minZ - 180 - z, z - (URBAN_BOUNDS.maxZ + 180));
  const distUrban = Math.hypot(inUrbanPadX, inUrbanPadZ);
  if (distUrban < 340) {
    const urbanFlat = 1 - smoothstep(40, 340, distUrban);
    h = h * (1 - urbanFlat) + 3.0 * urbanFlat;
  }

  // Airbase HQ coastal plateau (apron + hangars + helipad)
  const dAirbase = Math.hypot((x - AIRBASE_CENTER.x) / 260, (z - AIRBASE_CENTER.z) / 220);
  if (dAirbase < 1.45) {
    const t = 1 - smoothstep(0.75, 1.45, dAirbase);
    h = h * (1 - t) + 3.2 * t;
  }

  // Dedicated 1,160m Runway 36/18 + Taxiway corridor graded completely flat at 3.2m
  const runDx = Math.abs(x - RUNWAY_SPEC.x);
  const runDz = Math.max(0, RUNWAY_SPEC.zMin - z, z - RUNWAY_SPEC.zMax);
  if (runDx < 110 && runDz < 160) {
    const tx = 1 - smoothstep(32, 110, runDx);
    const tz = 1 - smoothstep(25, 160, runDz);
    const runFlat = tx * tz;
    h = h * (1 - runFlat) + RUNWAY_SPEC.groundY * runFlat;
  }
  const twDx = Math.max(0, RUNWAY_SPEC.taxiway.x1 - x, x - RUNWAY_SPEC.taxiway.x2);
  const twDz = Math.abs(z - RUNWAY_SPEC.taxiway.z);
  if (twDx < 45 && twDz < 48) {
    const twFlat = (1 - smoothstep(10, 45, twDx)) * (1 - smoothstep(12, 48, twDz));
    h = h * (1 - twFlat) + RUNWAY_SPEC.groundY * twFlat;
  }

  // West Port Quay concrete flat apron
  if (x > PORT_QUAY_POS.x - 45 && x < URBAN_BOUNDS.minX + 120 && Math.abs(z - PORT_QUAY_POS.z) < 420) {
    const tz = 1 - smoothstep(260, 420, Math.abs(z - PORT_QUAY_POS.z));
    const tx = smoothstep(PORT_QUAY_POS.x - 45, PORT_QUAY_POS.x + 15, x);
    const portFlat = tz * tx;
    h = h * (1 - portFlat) + PORT_QUAY_POS.dockY * portFlat;
  }

  // --- 5. FARM VALLEY, FOREST BASE, DAM & RESERVOIR LAKE ---
  const farmW = getFarmWeight(x, z);
  if (farmW > 0.002) {
    h = h * (1 - farmW * 0.92) + FARM_REGION.groundY * (farmW * 0.92);
  }

  const dForestPad = Math.hypot(x - FOREST_PAD_POS.x, z - FOREST_PAD_POS.z);
  if (dForestPad < 120) {
    const t = 1 - smoothstep(55, 120, dForestPad);
    h = h * (1 - t) + FOREST_PAD_POS.baseY * t;
  }

  const dDamPad = Math.hypot(x - DAM_PAD_X, z - DAM_PAD_Z);
  if (dDamPad < 85) {
    const t = 1 - smoothstep(38, 85, dDamPad);
    h = h * (1 - t) + DAM_PAD_Y * t;
  }

  // Carve Reservoir Lake Basin
  const lakeFactor = getLakeDistanceFactor(x, z);
  if (lakeFactor < 1.32) {
    const rimMask = smoothstep(0.95, 1.18, lakeFactor) * (1 - smoothstep(1.18, 1.32, lakeFactor));
    h = Math.max(h, LAKE_WATER_LEVEL + 6.5 * rimMask);
    if (lakeFactor < 1.06) {
      const basinDepth = 1 - smoothstep(0.72, 1.06, lakeFactor);
      const bedY = LAKE_WATER_LEVEL - 12.5 * basinDepth + 2.5 * (1 - basinDepth);
      h = h * (1 - basinDepth) + bedY * basinDepth;
    }
  }

  // --- 6. COSTA DO SOL WIDE GOLDEN SAND BEACH ---
  if (beachWeight > 0.01 && distToSea > -220 && distToSea < 1260) {
    const sandSlope = smoothstep(-70, 780, distToSea) * 8.6 + 0.35;
    const beachInfluence = beachWeight * (1 - smoothstep(700, 1260, distToSea));
    h = h * (1 - beachInfluence * 0.92) + sandSlope * (beachInfluence * 0.92);
  }

  const dBeachPad = Math.hypot(x - BEACH_PAD_POS.x, z - BEACH_PAD_POS.z);
  if (dBeachPad < 90) {
    const t = 1 - smoothstep(42, 90, dBeachPad);
    h = h * (1 - t) + 5.2 * t;
  }

  for (let i = 0; i < RESORT_HOTELS.length; i++) {
    const res = RESORT_HOTELS[i];
    const dr = Math.hypot(x - res.x, z - res.z);
    if (dr < 95) {
      const t = 1 - smoothstep(46, 95, dr);
      h = h * (1 - t) + 5.6 * t;
    }
  }

  // Carve Winding Amazonian Rivers naturally into the surrounding relief (after beach slope so estuaries stay open)
  const river = getRiverSample(x, z);
  if (river.dist < river.halfWidth * 3.4 && distToSea > -25) {
    const mouthFade = smoothstep(-25, 45, distToSea);
    const bankNoise = (fbm2D(x * 0.012 + 3.1, z * 0.012 - 1.7, 2) - 0.5) * 1.25;
    const valleySlope = (1 - smoothstep(river.halfWidth * 1.05, river.halfWidth * 3.4, river.dist)) * mouthFade;
    const channelCarve = (1 - smoothstep(river.halfWidth * 0.22, river.halfWidth * 1.18, river.dist)) * mouthFade;

    const naturalBankTarget = Math.max(
      river.waterY + 1.05 + bankNoise * 0.35,
      h * 0.32 + (river.waterY + 2.4 + bankNoise * 0.5) * 0.68
    );
    const valleyH = h * (1 - valleySlope) + naturalBankTarget * valleySlope;
    const bedY = river.waterY - 4.2 + bankNoise * 0.3;
    h = valleyH * (1 - channelCarve) + bedY * channelCarve;
  }

  // Coastal blend down to ocean seabed
  const seaFloor = -16.0;
  h = seaFloor * (1 - coastalMask) + h * coastalMask;

  // Keep Harbor Bay ocean strictly below water immediately west of Port Quay
  if (x < PORT_QUAY_POS.x - 24 && Math.abs(z - PORT_QUAY_POS.z) < 520) {
    const bayDrop = smoothstep(PORT_QUAY_POS.x - 24, PORT_QUAY_POS.x - 120, x);
    h = h * (1 - bayDrop) + -9.5 * bayDrop;
  }

  return h;
}

export function getTerrainHeight(x: number, z: number): number {
  let h = getRawContinentalHeight(x, z);

  // Gently grade cross-slope right underneath paved inter-biome highways so asphalt sits flush
  // (Keep river channels carved open underneath highway bridge crossings)
  const hw = getHighwaySample(x, z);
  if (hw.dist < hw.halfWidth + 28) {
    const riverAtPt = getRiverSample(x, z);
    if (riverAtPt.dist > riverAtPt.halfWidth * 1.12) {
      const centerH = Math.max(2.6, getRawContinentalHeight(hw.closestX, hw.closestZ));
      const gradeBlend =
        (1 - smoothstep(hw.halfWidth + 4.0, hw.halfWidth + 28, hw.dist)) *
        smoothstep(riverAtPt.halfWidth * 1.12, riverAtPt.halfWidth * 1.85, riverAtPt.dist);
      h = h * (1 - gradeBlend) + centerH * gradeBlend;
    }
  }

  return h;
}

export function getWaterLevelAt(x: number, z: number): number | null {
  if (getLakeDistanceFactor(x, z) < 0.99) return LAKE_WATER_LEVEL;
  const river = getRiverSample(x, z);
  if (river.inRiver) return Math.max(OCEAN_LEVEL, river.waterY);
  const h = getTerrainHeight(x, z);
  if (h <= OCEAN_LEVEL + 0.08) return OCEAN_LEVEL;
  // Park pond decorative water
  const pd = Math.hypot((x - PARK_POND_POS.x) / PARK_POND_POS.rx, (z - PARK_POND_POS.z) / PARK_POND_POS.rz);
  if (pd < 0.96) return 2.85;
  return null;
}

export function getSurfaceHeightAt(x: number, z: number): number {
  const terrainY = getTerrainHeight(x, z);
  const waterY = getWaterLevelAt(x, z);
  return waterY !== null ? Math.max(terrainY, waterY) : terrainY;
}

export function isOverWater(x: number, z: number): boolean {
  const waterY = getWaterLevelAt(x, z);
  if (waterY === null) return false;
  return getTerrainHeight(x, z) < waterY - 0.15;
}

// ============================================================================
// GIANT METROPOLIS BUILDING LAYOUT (~420 Curated + Procedural Buildings)
// ============================================================================
function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export const BUILDING_SPECS: BuildingSpec[] = (() => {
  const list: BuildingSpec[] = [];

  // 1. Curated Iconic Financial Skyscrapers, Hospital Central & 9 Rooftop Helipads
  const landmarks: BuildingSpec[] = [
    {
      id: 'b_central_tower',
      x: -1030,
      z: -320,
      width: 58,
      depth: 58,
      height: 198,
      color: 0x3b607a,
      accentColor: 0x93c5fd,
      style: 'tower',
      hasHelipad: true,
      helipadName: 'Torre Central Financeira',
      helipadCode: 'H-01',
      district: 'Centro Financeiro',
    },
    {
      id: 'b_skyline_alpha',
      x: -770,
      z: -590,
      width: 52,
      depth: 52,
      height: 176,
      color: 0x475569,
      accentColor: 0x7dd3fc,
      style: 'tower',
      hasHelipad: true,
      helipadName: 'Edifício Horizonte',
      helipadCode: 'H-02',
      district: 'Centro Norte',
    },
    {
      id: 'b_park_plaza',
      x: 530,
      z: -320,
      width: 54,
      depth: 50,
      height: 162,
      color: 0x52657a,
      accentColor: 0xbae6fd,
      style: 'tower',
      hasHelipad: true,
      helipadName: 'Park Plaza Corporate',
      helipadCode: 'H-03',
      district: 'Parque Central Leste',
    },
    {
      id: 'b_harbor_trade',
      x: -2070,
      z: -320,
      width: 54,
      depth: 50,
      height: 148,
      color: 0x334e68,
      accentColor: 0x60a5fa,
      style: 'tower',
      hasHelipad: true,
      helipadName: 'World Harbor Trade',
      helipadCode: 'H-04',
      district: 'Distrito Portuário',
    },
    {
      id: 'b_hospital_central',
      x: -250,
      z: 790,
      width: 72,
      depth: 54,
      height: 64,
      color: 0xe2e8f0,
      accentColor: 0xef4444,
      style: 'hospital',
      hasHelipad: true,
      helipadName: 'Hospital Central Metropolitano',
      helipadCode: 'H-MED',
      district: 'Distrito Médico',
    },
    {
      id: 'b_apex_north',
      x: 10,
      z: -1370,
      width: 50,
      depth: 50,
      height: 146,
      color: 0x3b4d61,
      accentColor: 0x93c5fd,
      style: 'tower',
      hasHelipad: true,
      helipadName: 'Torre Norte Express',
      helipadCode: 'H-08',
      district: 'Avenida Norte',
    },
    {
      id: 'b_emerald_east',
      x: 1310,
      z: 260,
      width: 50,
      depth: 50,
      height: 136,
      color: 0x2f5a60,
      accentColor: 0x6ee7b7,
      style: 'tower',
      hasHelipad: true,
      helipadName: 'Mirante Leste Business',
      helipadCode: 'H-09',
      district: 'Portal Leste',
    },
    {
      id: 'b_south_boulevard',
      x: 530,
      z: 1310,
      width: 52,
      depth: 48,
      height: 130,
      color: 0x4b5563,
      accentColor: 0xfde68a,
      style: 'tower',
      hasHelipad: true,
      helipadName: 'Boulevard Sul Tower',
      helipadCode: 'H-10',
      district: 'Boulevard Sul',
    },
    {
      id: 'b_west_gate',
      x: -2590,
      z: 790,
      width: 50,
      depth: 48,
      height: 122,
      color: 0x475569,
      accentColor: 0x93c5fd,
      style: 'tower',
      hasHelipad: true,
      helipadName: 'Torre Portão Oeste',
      helipadCode: 'H-11',
      district: 'Distrito Oeste',
    },
    // Iconic Non-Helipad Spire Skyscrapers framing the Financial Core
    {
      id: 'b_spire_one',
      x: -1290,
      z: -590,
      width: 50,
      depth: 50,
      height: 188,
      color: 0x34495e,
      accentColor: 0x7dd3fc,
      style: 'tower',
      hasHelipad: false,
      spireHeight: 36,
      district: 'Centro Financeiro',
    },
    {
      id: 'b_spire_two',
      x: -1030,
      z: -850,
      width: 48,
      depth: 48,
      height: 170,
      color: 0x2c3e50,
      accentColor: 0x60a5fa,
      style: 'tower',
      hasHelipad: false,
      spireHeight: 28,
      district: 'Centro Financeiro',
    },
    {
      id: 'b_spire_three',
      x: -1290,
      z: -30,
      width: 48,
      depth: 48,
      height: 164,
      color: 0x3b5978,
      accentColor: 0x93c5fd,
      style: 'tower',
      hasHelipad: false,
      spireHeight: 24,
      district: 'Centro Financeiro',
    },
    {
      id: 'b_spire_four',
      x: 790,
      z: -590,
      width: 46,
      depth: 46,
      height: 156,
      color: 0x475569,
      accentColor: 0xbae6fd,
      style: 'tower',
      hasHelipad: false,
      spireHeight: 22,
      district: 'Parque Central Leste',
    },
  ];
  list.push(...landmarks);

  // 2. Procedural Metropolitan Blocks filling the 19x15 Avenue Grid (~520 diverse skyscrapers, offices & apartments)
  const rand = seededRand(20260510);
  const towerColors = [0x334155, 0x3f5368, 0x475569, 0x2c4257, 0x52657a, 0x3a4f63];
  const officeColors = [0x64748b, 0x708090, 0x7a8896, 0x5b6a7a, 0x85929e, 0x6c7a89];
  const resColors = [0xbdb2a5, 0xc9b9a6, 0xb0a496, 0x9fa8b0, 0xc2aa92, 0xa89f91, 0xd1c7bc];

  const occupied = (cx: number, cz: number, minDist: number): boolean => {
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      if (Math.abs(b.x - cx) < minDist && Math.abs(b.z - cz) < minDist) return true;
    }
    return false;
  };

  let procIdx = 0;
  for (let ix = 0; ix < URBAN_NS_AXES.length - 1; ix++) {
    const x0 = URBAN_NS_AXES[ix];
    const x1 = URBAN_NS_AXES[ix + 1];
    const cellW = x1 - x0;
    for (let iz = 0; iz < URBAN_EW_AXES.length - 1; iz++) {
      const z0 = URBAN_EW_AXES[iz];
      const z1 = URBAN_EW_AXES[iz + 1];
      const cellD = z1 - z0;
      const cellCX = (x0 + x1) * 0.5;
      const cellCZ = (z0 + z1) * 0.5;

      // Skip Central Park & Arena Central Stadium footprints
      if (
        cellCX > PARK_RECT.minX - 18 &&
        cellCX < PARK_RECT.maxX + 18 &&
        cellCZ > PARK_RECT.minZ - 18 &&
        cellCZ < PARK_RECT.maxZ + 18
      ) {
        continue;
      }
      if (
        Math.hypot(
          (cellCX - STADIUM_POS.x) / (STADIUM_POS.rx + 46),
          (cellCZ - STADIUM_POS.z) / (STADIUM_POS.rz + 46)
        ) < 1.0
      ) {
        continue;
      }

      // Distance from Financial Downtown Core (-980, -280) drives skyscraper skyline silhouette
      const coreDist = Math.hypot((cellCX + 980) / 1850, (cellCZ + 280) / 1500);
      // Outer fringe probability so city edges taper organically into suburbs
      const edgeDist = Math.hypot((cellCX + 820) / 3380, (cellCZ - 90) / 2760);
      if (edgeDist > 0.96 && rand() < 0.56) continue;

      // Subdivide each large 260m block into 2x2 building plots (1x1 or 2x1 in outer suburbs for 60 FPS)
      const subCols = cellW > 180 ? (edgeDist > 0.88 ? 1 : 2) : 1;
      const subRows = cellD > 180 ? (edgeDist > 0.88 ? 1 : 2) : 1;

      for (let sc = 0; sc < subCols; sc++) {
        for (let sr = 0; sr < subRows; sr++) {
          const px = x0 + 28 + ((sc + 0.5) / subCols) * (cellW - 56) + (rand() - 0.5) * 14;
          const pz = z0 + 28 + ((sr + 0.5) / subRows) * (cellD - 56) + (rand() - 0.5) * 14;

          if (occupied(px, pz, 58)) continue;
          // Keep clear of highways & coast
          const coastR = getIslandCoastRadius(Math.atan2(pz, px));
          if (Math.hypot(px, pz) > coastR - 220) continue;

          // Pick architectural style & height based on distance from Financial Core
          let style: BuildingSpec['style'];
          let height: number;
          let width: number;
          let depth: number;
          let color: number;
          let spireHeight: number | undefined;

          const r = rand();
          if (coreDist < 0.65) {
            // Financial Core: Dense High-Rise Skyscrapers & Glass Towers
            style = r < 0.68 ? 'tower' : 'office';
            height = style === 'tower' ? 78 + rand() * 88 : 44 + rand() * 44;
            width = 34 + rand() * 20;
            depth = 34 + rand() * 20;
            color =
              style === 'tower'
                ? towerColors[Math.floor(rand() * towerColors.length)]
                : officeColors[Math.floor(rand() * officeColors.length)];
            if (style === 'tower' && height > 125 && rand() < 0.35) {
              spireHeight = 14 + rand() * 18;
            }
          } else if (coreDist < 1.15) {
            // Mid-town Commercial & Mixed Residential Towers
            style = r < 0.28 ? 'tower' : r < 0.72 ? 'office' : 'residential';
            height =
              style === 'tower'
                ? 58 + rand() * 52
                : style === 'office'
                  ? 30 + rand() * 34
                  : 20 + rand() * 24;
            width = 30 + rand() * 22;
            depth = 28 + rand() * 20;
            color =
              style === 'tower'
                ? towerColors[Math.floor(rand() * towerColors.length)]
                : style === 'office'
                  ? officeColors[Math.floor(rand() * officeColors.length)]
                  : resColors[Math.floor(rand() * resColors.length)];
          } else {
            // Outer Residential & Suburban Neighborhoods
            if (rand() < 0.44) continue; // airy suburban spacing & collider budget
            style = r < 0.22 ? 'office' : 'residential';
            height = style === 'office' ? 18 + rand() * 20 : 12 + rand() * 18;
            width = 24 + rand() * 20;
            depth = 24 + rand() * 18;
            color =
              style === 'office'
                ? officeColors[Math.floor(rand() * officeColors.length)]
                : resColors[Math.floor(rand() * resColors.length)];
          }

          list.push({
            id: `b_city_${procIdx++}`,
            x: Math.round(px),
            z: Math.round(pz),
            width: Math.round(width),
            depth: Math.round(depth),
            height: Math.round(height),
            color,
            accentColor: 0x93c5fd,
            style,
            hasHelipad: false,
            spireHeight,
            district:
              coreDist < 0.65
                ? 'Centro Financeiro'
                : pz < -960
                  ? 'Zona Norte'
                  : pz > 1180
                    ? 'Zona Sul'
                    : px > 680
                      ? 'Zona Leste'
                      : 'Zona Oeste',
          });
        }
      }
    }
  }

  return list;
})();

export interface LocalStreetSpec {
  axis: 'ns' | 'ew';
  coord: number;
  start: number;
  end: number;
  halfWidth: number;
}

export interface SidewalkRectSpec {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface UrbanInfillBuildingSpec {
  id: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  height: number;
  color: number;
  kind: 'commercial' | 'residential' | 'warehouse';
}

export interface UrbanParkingLotSpec {
  x: number;
  z: number;
  width: number;
  depth: number;
  rot90: boolean;
}

export interface UrbanPlazaSpec {
  x: number;
  z: number;
  width: number;
  depth: number;
  hasFountain: boolean;
}

export const URBAN_BLOCK_LAYOUT: {
  localStreets: LocalStreetSpec[];
  sidewalkRects: SidewalkRectSpec[];
  infillBuildings: UrbanInfillBuildingSpec[];
  parkingLots: UrbanParkingLotSpec[];
  urbanPlazas: UrbanPlazaSpec[];
} = (() => {
  const localStreets: LocalStreetSpec[] = [];
  const sidewalkRects: SidewalkRectSpec[] = [];
  const infillBuildings: UrbanInfillBuildingSpec[] = [];
  const parkingLots: UrbanParkingLotSpec[] = [];
  const urbanPlazas: UrbanPlazaSpec[] = [];

  const rand = seededRand(20261202);
  const localHalfW = 5.25; // 10.5m wide local neighborhood cross-streets

  const isTerrainFlatUrban = (x: number, z: number): boolean => {
    const h = getTerrainHeight(x, z);
    return h >= 2.74 && h <= 3.28;
  };

  const nearRoundabout = (x: number, z: number, margin: number): boolean => {
    for (let i = 0; i < URBAN_ROUNDABOUTS.length; i++) {
      const rb = URBAN_ROUNDABOUTS[i];
      if (Math.hypot(x - rb.x, z - rb.z) < rb.outerRadius + margin) return true;
    }
    return false;
  };

  const overlapsMajorBuilding = (
    x: number,
    z: number,
    halfW: number,
    halfD: number,
    pad = 3.2
  ): boolean => {
    for (let i = 0; i < BUILDING_SPECS.length; i++) {
      const b = BUILDING_SPECS[i];
      if (
        Math.abs(x - b.x) < halfW + b.width * 0.5 + pad &&
        Math.abs(z - b.z) < halfD + b.depth * 0.5 + pad
      ) {
        return true;
      }
    }
    return false;
  };

  const commColors = [0x64748b, 0x738294, 0x5c6d7e, 0x7e8d9e, 0x607080];
  const resInfillColors = [0xbdb2a5, 0xc7b9a6, 0xaba194, 0xa3adb8, 0xc4ad95, 0xd0c6bb];
  const warehouseColors = [0x6b7b8c, 0x7b8896, 0x5d6a78, 0x877b70];

  const isCellValidFlat = (x0: number, x1: number, z0: number, z1: number): boolean => {
    const cx = (x0 + x1) * 0.5;
    const cz = (z0 + z1) * 0.5;
    return (
      isTerrainFlatUrban(cx, cz) &&
      isTerrainFlatUrban(x0 + 18, z0 + 18) &&
      isTerrainFlatUrban(x1 - 18, z0 + 18) &&
      isTerrainFlatUrban(x0 + 18, z1 - 18) &&
      isTerrainFlatUrban(x1 - 18, z1 - 18)
    );
  };

  let infillIdx = 0;

  for (let ix = 0; ix < URBAN_NS_AXES.length - 1; ix++) {
    const x0 = URBAN_NS_AXES[ix];
    const x1 = URBAN_NS_AXES[ix + 1];
    const hwLeft = getUrbanAxisHalfWidth('ns', x0);
    const hwRight = getUrbanAxisHalfWidth('ns', x1);

    for (let iz = 0; iz < URBAN_EW_AXES.length - 1; iz++) {
      const z0 = URBAN_EW_AXES[iz];
      const z1 = URBAN_EW_AXES[iz + 1];
      const hwTop = getUrbanAxisHalfWidth('ew', z0);
      const hwBot = getUrbanAxisHalfWidth('ew', z1);

      const cellCX = (x0 + x1) * 0.5;
      const cellCZ = (z0 + z1) * 0.5;

      // Skip Central Park & Arena Central Stadium
      if (
        cellCX > PARK_RECT.minX - 18 &&
        cellCX < PARK_RECT.maxX + 18 &&
        cellCZ > PARK_RECT.minZ - 18 &&
        cellCZ < PARK_RECT.maxZ + 18
      ) {
        continue;
      }
      if (
        Math.hypot(
          (cellCX - STADIUM_POS.x) / (STADIUM_POS.rx + 42),
          (cellCZ - STADIUM_POS.z) / (STADIUM_POS.rz + 42)
        ) < 1.0
      ) {
        continue;
      }

      if (!isCellValidFlat(x0, x1, z0, z1)) continue;

      const mx = cellCX;
      const mz = cellCZ;
      let okNS = x1 - x0 >= 180;
      let okEW = z1 - z0 >= 180;

      for (let i = 0; i < BUILDING_SPECS.length; i++) {
        const b = BUILDING_SPECS[i];
        if (
          b.x + b.width * 0.5 > x0 &&
          b.x - b.width * 0.5 < x1 &&
          b.z + b.depth * 0.5 > z0 &&
          b.z - b.depth * 0.5 < z1
        ) {
          if (Math.abs(b.x - mx) < b.width * 0.5 + 8.5) okNS = false;
          if (Math.abs(b.z - mz) < b.depth * 0.5 + 8.5) okEW = false;
        }
      }

      if (okNS && (nearRoundabout(mx, z0, 4) || nearRoundabout(mx, z1, 4))) okNS = false;
      if (okEW && (nearRoundabout(x0, mz, 4) || nearRoundabout(x1, mz, 4))) okEW = false;

      if (okNS) {
        localStreets.push({
          axis: 'ns',
          coord: mx,
          start: z0 + hwTop,
          end: z1 - hwBot,
          halfWidth: localHalfW,
        });
      }
      if (okEW) {
        localStreets.push({
          axis: 'ew',
          coord: mz,
          start: x0 + hwLeft,
          end: x1 - hwRight,
          halfWidth: localHalfW,
        });
      }

      const xSplits: Array<[number, number]> = okNS
        ? [
            [x0 + hwLeft, mx - localHalfW],
            [mx + localHalfW, x1 - hwRight],
          ]
        : [[x0 + hwLeft, x1 - hwRight]];

      const zSplits: Array<[number, number]> = okEW
        ? [
            [z0 + hwTop, mz - localHalfW],
            [mz + localHalfW, z1 - hwBot],
          ]
        : [[z0 + hwTop, z1 - hwBot]];

      for (const [sx0, sx1] of xSplits) {
        for (const [sz0, sz1] of zSplits) {
          const sw = sx1 - sx0;
          const sd = sz1 - sz0;
          if (sw < 28 || sd < 28) continue;

          sidewalkRects.push({ minX: sx0, maxX: sx1, minZ: sz0, maxZ: sz1 });

          // Populate open interior sub-lots inside this sidewalk quadra
          const subCx = (sx0 + sx1) * 0.5;
          const subCz = (sz0 + sz1) * 0.5;
          const coreDist = Math.hypot((subCx + 980) / 1850, (subCz + 280) / 1500);
          const isWestIndustrial = subCx < -2450 && Math.abs(subCz) < 1750;
          const outerEdgeDist = Math.hypot((subCx + 820) / 3380, (subCz - 90) / 2760);

          // Subdivide each sub-quadra into compact ~42-56m infill slots (1x1 on far suburban edges to stay fast at 60 FPS)
          const inset = 5.5;
          const innerW = sw - inset * 2;
          const innerD = sd - inset * 2;
          const cols = innerW >= 78 && outerEdgeDist < 0.94 ? 2 : 1;
          const rows = innerD >= 78 && outerEdgeDist < 0.94 ? 2 : 1;
          const slotW = innerW / cols;
          const slotD = innerD / rows;

          for (let c = 0; c < cols; c++) {
            for (let r = 0; r < rows; r++) {
              const lx = sx0 + inset + (c + 0.5) * slotW;
              const lz = sz0 + inset + (r + 0.5) * slotD;

              if (nearRoundabout(lx, lz, Math.max(slotW, slotD) * 0.45)) continue;
              // Skip if a landmark/procedural BUILDING_SPEC already occupies this slot
              if (overlapsMajorBuilding(lx, lz, slotW * 0.36, slotD * 0.36, 3.0)) continue;

              const roll = rand();
              const maxBoxW = Math.min(36, slotW - 6);
              const maxBoxD = Math.min(36, slotD - 6);
              if (maxBoxW < 15 || maxBoxD < 15) continue;

              if (roll < 0.25) {
                // Marked Asphalt Parking Lot
                parkingLots.push({
                  x: Math.round(lx),
                  z: Math.round(lz),
                  width: Math.round(maxBoxW * (0.78 + rand() * 0.18)),
                  depth: Math.round(maxBoxD * (0.78 + rand() * 0.18)),
                  rot90: rand() < 0.5,
                });
              } else if (roll < 0.46) {
                // Wooded Urban Plaza / Pocket Park
                urbanPlazas.push({
                  x: Math.round(lx),
                  z: Math.round(lz),
                  width: Math.round(maxBoxW * (0.8 + rand() * 0.16)),
                  depth: Math.round(maxBoxD * (0.8 + rand() * 0.16)),
                  hasFountain: rand() < 0.38,
                });
              } else {
                // Dense Side-by-Side Infill Building (Storefront / Mid-Rise / Warehouse)
                let kind: UrbanInfillBuildingSpec['kind'];
                let height: number;
                let color: number;
                if (isWestIndustrial && rand() < 0.58) {
                  kind = 'warehouse';
                  height = 7 + rand() * 4.5;
                  color = warehouseColors[Math.floor(rand() * warehouseColors.length)];
                } else if (coreDist < 0.85 || rand() < 0.48) {
                  kind = 'commercial';
                  height = coreDist < 0.72 ? 14 + rand() * 18 : 8 + rand() * 11;
                  color = commColors[Math.floor(rand() * commColors.length)];
                } else {
                  kind = 'residential';
                  height = 10 + rand() * 14;
                  color = resInfillColors[Math.floor(rand() * resInfillColors.length)];
                }
                const bw = Math.round(maxBoxW * (0.68 + rand() * 0.24));
                const bd = Math.round(maxBoxD * (0.68 + rand() * 0.24));
                if (!overlapsMajorBuilding(lx, lz, bw * 0.5, bd * 0.5, 2.2)) {
                  infillBuildings.push({
                    id: `b_infill_${infillIdx++}`,
                    x: Math.round(lx),
                    z: Math.round(lz),
                    width: bw,
                    depth: bd,
                    height: Math.round(height),
                    color,
                    kind,
                  });
                }
              }
            }
          }
        }
      }
    }
  }

  return { localStreets, sidewalkRects, infillBuildings, parkingLots, urbanPlazas };
})();

// ============================================================================
// SINGLE SOURCE OF TRUTH: VALIDATED PAVED URBAN GRAPH & CONTINENTAL HIGHWAYS
// Consumed identically by WorldBuilder (asphalt meshes), LivingWorldSystem
// (ambient traffic), SpecialMissionsSystem (pursuit), and Tactical Minimap.
// ============================================================================
export const URBAN_ROAD_SURFACE_Y = 3.04;
export const URBAN_INTERSECTION_SURFACE_Y = 3.052;
export const URBAN_ROUNDABOUT_SURFACE_Y = 3.058;

const TERRAIN_ORIGIN = -16800;
const TERRAIN_GRID_STEP = 60;

/**
 * Samples the exact 60m x 60m chunked terrain triangle height rendered by WorldBuilder.ts
 * so highways and vehicles never sink below interpolated terrain triangles.
 */
export function sampleTerrainMeshTriY(x: number, z: number): number {
  const gx = Math.floor((x - TERRAIN_ORIGIN) / TERRAIN_GRID_STEP);
  const gz = Math.floor((z - TERRAIN_ORIGIN) / TERRAIN_GRID_STEP);
  const x0 = TERRAIN_ORIGIN + gx * TERRAIN_GRID_STEP;
  const z0 = TERRAIN_ORIGIN + gz * TERRAIN_GRID_STEP;
  const fx = Math.max(0, Math.min(1, (x - x0) / TERRAIN_GRID_STEP));
  const fz = Math.max(0, Math.min(1, (z - z0) / TERRAIN_GRID_STEP));

  const h00 = getTerrainHeight(x0, z0);
  const h10 = getTerrainHeight(x0 + TERRAIN_GRID_STEP, z0);
  const h01 = getTerrainHeight(x0, z0 + TERRAIN_GRID_STEP);
  const h11 = getTerrainHeight(x0 + TERRAIN_GRID_STEP, z0 + TERRAIN_GRID_STEP);

  if (fx + fz <= 1) {
    return h00 + fx * (h10 - h00) + fz * (h01 - h00);
  }
  return h11 + (1 - fx) * (h01 - h11) + (1 - fz) * (h10 - h11);
}

export function isPointOnBeachSand(x: number, z: number): boolean {
  const angle = Math.atan2(z, x);
  const beachW = getBeachSectorWeight(angle);
  if (beachW <= 0.04) return false;
  const coastR = getIslandCoastRadius(angle);
  const distToSea = coastR - Math.hypot(x, z);
  if (distToSea >= 1320) return false;
  const h = getTerrainHeight(x, z);
  return h < 13.0;
}

export function isValidUrbanRoadPoint(x: number, z: number, halfW: number): boolean {
  if (
    x < URBAN_BOUNDS.minX + 4 ||
    x > URBAN_BOUNDS.maxX - 4 ||
    z < URBAN_BOUNDS.minZ + 4 ||
    z > URBAN_BOUNDS.maxZ - 4
  ) {
    return false;
  }
  if (getLakeDistanceFactor(x, z) < 1.52) return false;
  if (Math.hypot(x - DAM_X, z - DAM_Z) < 42) return false;
  if (
    x >= PARK_RECT.minX - 1 &&
    x <= PARK_RECT.maxX + 1 &&
    z >= PARK_RECT.minZ - 1 &&
    z <= PARK_RECT.maxZ + 1
  ) {
    return false;
  }
  if (
    Math.hypot(
      (x - STADIUM_POS.x) / (STADIUM_POS.rx + 18),
      (z - STADIUM_POS.z) / (STADIUM_POS.rz + 18)
    ) < 1.0
  ) {
    return false;
  }
  if (Math.hypot(x - AIRBASE_CENTER.x, z - AIRBASE_CENTER.z) < 120) return false;
  if (Math.hypot(x - BEACH_PAD_POS.x, z - BEACH_PAD_POS.z) < 75) return false;
  if (isPointOnBeachSand(x, z)) return false;

  const hCenter = getTerrainHeight(x, z);
  const h1 = getTerrainHeight(x - halfW, z - halfW);
  const h2 = getTerrainHeight(x + halfW, z - halfW);
  const h3 = getTerrainHeight(x - halfW, z + halfW);
  const h4 = getTerrainHeight(x + halfW, z + halfW);
  const minH = Math.min(hCenter, h1, h2, h3, h4);
  const maxH = Math.max(hCenter, h1, h2, h3, h4);
  if (minH < 2.72 || maxH > 3.32) return false;
  if (maxH - minH > 0.25) return false;
  return true;
}

function getUrbanDistrictLabel(x: number, z: number): string {
  if (x <= -2850) return 'Zona Portuária';
  if (x >= 920) return 'Zona Leste';
  if (z <= -1050) return 'Distrito Norte';
  if (z >= 1220) return 'Distrito Sul';
  if (x <= -680) return 'Centro Financeiro';
  return 'Avenida Central';
}

function findUrbanRoundaboutAt(x: number, z: number): UrbanRoundaboutSpec | null {
  for (let i = 0; i < URBAN_ROUNDABOUTS.length; i++) {
    const rb = URBAN_ROUNDABOUTS[i];
    if (Math.abs(rb.x - x) < 1 && Math.abs(rb.z - z) < 1) return rb;
  }
  return null;
}

export interface PavedUrbanNode {
  id: number;
  x: number;
  z: number;
  neighbors: number[];
  district: string;
}

export interface PavedUrbanIntersection {
  x: number;
  z: number;
  padW: number;
  padD: number;
  hwX: number;
  hwZ: number;
  isMajorSignal: boolean;
  surfaceY: number;
}

export interface PavedUrbanEdge {
  fromId: number;
  toId: number;
  axis: 'ns' | 'ew';
  coord: number;
  startS: number;
  endS: number;
  width: number;
  halfWidth: number;
  isMainAvenue: boolean;
  tileMeters: number;
  surfaceY: number;
}

export interface PavedUrbanGraph {
  nodes: PavedUrbanNode[];
  intersections: PavedUrbanIntersection[];
  edges: PavedUrbanEdge[];
}

export const PAVED_URBAN_GRAPH: PavedUrbanGraph = (() => {
  const nodes: PavedUrbanNode[] = [];
  const intersections: PavedUrbanIntersection[] = [];
  const edges: PavedUrbanEdge[] = [];
  const gridNodeId = new Map<string, number>();

  for (let ix = 0; ix < URBAN_NS_AXES.length; ix++) {
    const ax = URBAN_NS_AXES[ix];
    const hwX = getUrbanAxisHalfWidth('ns', ax);
    const isMainX = isMainAvenueAxis('ns', ax);
    for (let iz = 0; iz < URBAN_EW_AXES.length; iz++) {
      const az = URBAN_EW_AXES[iz];
      const hwZ = getUrbanAxisHalfWidth('ew', az);
      const isMainZ = isMainAvenueAxis('ew', az);
      if (!isValidUrbanRoadPoint(ax, az, Math.max(hwX, hwZ) * 0.7)) continue;

      const id = nodes.length;
      nodes.push({
        id,
        x: ax,
        z: az,
        neighbors: [],
        district: getUrbanDistrictLabel(ax, az),
      });
      gridNodeId.set(`${ix}_${iz}`, id);

      if (!findUrbanRoundaboutAt(ax, az)) {
        intersections.push({
          x: ax,
          z: az,
          padW: hwX * 2 + 2.0,
          padD: hwZ * 2 + 2.0,
          hwX,
          hwZ,
          isMajorSignal: isMainX && isMainZ,
          surfaceY: URBAN_INTERSECTION_SURFACE_Y,
        });
      }
    }
  }

  const getTrimAtGridNode = (
    _axis: 'ns' | 'ew',
    x: number,
    z: number,
    crossAxis: 'ns' | 'ew',
    crossCoord: number
  ): number => {
    const rb = findUrbanRoundaboutAt(x, z);
    // Trim 2.2m inside outerRadius (31.8m -> corners at 33.65m < 34.0m) so asphalt joins roundabout cleanly with zero gap or sidewalk overlap
    if (rb) return rb.outerRadius - 2.2;
    return getUrbanAxisHalfWidth(crossAxis, crossCoord) + 1.0;
  };

  const tryAddGridEdge = (
    idA: number | undefined,
    idB: number | undefined,
    axis: 'ns' | 'ew'
  ) => {
    if (idA === undefined || idB === undefined) return;
    const nodeA = nodes[idA];
    const nodeB = nodes[idB];
    const fixedCoord = axis === 'ns' ? nodeA.x : nodeA.z;
    const sA = axis === 'ns' ? nodeA.z : nodeA.x;
    const sB = axis === 'ns' ? nodeB.z : nodeB.x;
    const halfW = getUrbanAxisHalfWidth(axis, fixedCoord);
    const crossAxis: 'ns' | 'ew' = axis === 'ns' ? 'ew' : 'ns';
    const trimA = getTrimAtGridNode(axis, nodeA.x, nodeA.z, crossAxis, sA);
    const trimB = getTrimAtGridNode(axis, nodeB.x, nodeB.z, crossAxis, sB);
    const startS = sA + trimA;
    const endS = sB - trimB;
    if (endS - startS < 5) return;

    const fullLen = sB - sA;
    const steps = Math.max(8, Math.ceil(fullLen / 8));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const sx = nodeA.x + (nodeB.x - nodeA.x) * t;
      const sz = nodeA.z + (nodeB.z - nodeA.z) * t;
      if (!isValidUrbanRoadPoint(sx, sz, halfW * 0.55)) return;
    }

    const isMain = isMainAvenueAxis(axis, fixedCoord);
    edges.push({
      fromId: idA,
      toId: idB,
      axis,
      coord: fixedCoord,
      startS,
      endS,
      width: halfW * 2,
      halfWidth: halfW,
      isMainAvenue: isMain,
      tileMeters: isMain ? 24 : 18,
      surfaceY: URBAN_ROAD_SURFACE_Y,
    });
    nodeA.neighbors.push(idB);
    nodeB.neighbors.push(idA);
  };

  for (let ix = 0; ix < URBAN_NS_AXES.length; ix++) {
    for (let iz = 0; iz < URBAN_EW_AXES.length; iz++) {
      const id = gridNodeId.get(`${ix}_${iz}`);
      if (id === undefined) continue;
      if (iz + 1 < URBAN_EW_AXES.length) {
        tryAddGridEdge(id, gridNodeId.get(`${ix}_${iz + 1}`), 'ns');
      }
      if (ix + 1 < URBAN_NS_AXES.length) {
        tryAddGridEdge(id, gridNodeId.get(`${ix + 1}_${iz}`), 'ew');
      }
    }
  }

  return { nodes, intersections, edges };
})();

export interface PavedHighwayVertex {
  x: number;
  y: number;
  z: number;
  nx: number;
  nz: number;
  segLen: number;
  cumDist: number;
}

export interface PavedHighwaySpec {
  id: string;
  name: string;
  width: number;
  halfWidth: number;
  tileMeters: number;
  rbX: number;
  rbZ: number;
  rbInnerR: number;
  rbOuterR: number;
  pts: PavedHighwayVertex[];
}

function isValidHighwaySample(x: number, z: number): boolean {
  if (isPointOnBeachSand(x, z)) return false;
  if (Math.hypot(x - AIRBASE_CENTER.x, z - AIRBASE_CENTER.z) < 200) return false;
  if (Math.hypot(x - BEACH_PAD_POS.x, z - BEACH_PAD_POS.z) < 120) return false;
  if (getLakeDistanceFactor(x, z) < 1.35) return false;
  const coastR = getIslandCoastRadius(Math.atan2(z, x));
  if (coastR - Math.hypot(x, z) < 40) return false;
  return true;
}

export const PAVED_HIGHWAYS: PavedHighwaySpec[] = HIGHWAY_ROUTES.map((hw) => {
  const dense: Array<{ x: number; z: number }> = [];
  for (let i = 0; i < hw.points.length - 1; i++) {
    const p0 = hw.points[i];
    const p1 = hw.points[i + 1];
    const segLen = Math.hypot(p1.x - p0.x, p1.z - p0.z);
    const subSteps = Math.max(1, Math.ceil(segLen / 30));
    for (let s = 0; s < subSteps; s++) {
      const t = s / subSteps;
      dense.push({ x: p0.x + (p1.x - p0.x) * t, z: p0.z + (p1.z - p0.z) * t });
    }
  }
  dense.push(hw.points[hw.points.length - 1]);

  const clipped: Array<{ x: number; z: number }> = [];
  // Start 2.2m inside the 34m roundabout circle (31.8m) so corners (33.05m < 34m) join roundabout seamlessly
  const startTrim = 31.8;
  let cumDist = 0;
  for (let i = 0; i < dense.length - 1; i++) {
    const a = dense[i];
    const b = dense[i + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz) || 1;
    const prevDist = cumDist;
    cumDist += len;
    if (cumDist <= startTrim) continue;

    let ax = a.x;
    let az = a.z;
    if (prevDist < startTrim) {
      const clipT = (startTrim - prevDist) / len;
      ax = a.x + dx * clipT;
      az = a.z + dz * clipT;
    }
    if (!isValidHighwaySample(ax, az) || !isValidHighwaySample(b.x, b.z)) {
      break;
    }
    if (clipped.length === 0) {
      clipped.push({ x: ax, z: az });
    }
    clipped.push({ x: b.x, z: b.z });
  }

  const segRightX: number[] = [];
  const segRightZ: number[] = [];
  const segLens: number[] = [];
  for (let i = 0; i < clipped.length - 1; i++) {
    const dx = clipped[i + 1].x - clipped[i].x;
    const dz = clipped[i + 1].z - clipped[i].z;
    const len = Math.max(1, Math.hypot(dx, dz));
    segRightX.push(-dz / len);
    segRightZ.push(dx / len);
    segLens.push(len);
  }

  const halfW = hw.width * 0.5;
  const sampleVertexY = (px: number, pz: number, nx: number, nz: number, distFromRb: number): number => {
    const r = getRiverSample(px, pz);
    const bridgeLift =
      r.dist < r.halfWidth * 3.1
        ? r.waterY + 4.8 * (1 - smoothstep(r.halfWidth * 1.0, r.halfWidth * 3.1, r.dist))
        : -999;
    const hCenter = getTerrainHeight(px, pz);
    const triC = sampleTerrainMeshTriY(px, pz);
    const triL = sampleTerrainMeshTriY(px - nx * halfW, pz - nz * halfW);
    const triR = sampleTerrainMeshTriY(px + nx * halfW, pz + nz * halfW);
    const rawH = Math.max(2.6, hCenter, triC, triL, triR, bridgeLift) + 0.3;
    // Smoothly blend from roundabout surface height (3.058m) so highway connects flush with zero lip
    const rampT = smoothstep(8, 72, distFromRb);
    const minTriClear = Math.max(triC, triL, triR) + 0.055;
    return Math.max(minTriClear, URBAN_ROUNDABOUT_SURFACE_Y * (1 - rampT) + rawH * rampT);
  };

  let runningDist = 0;
  const pts: PavedHighwayVertex[] = clipped.map((p, idx) => {
    let rx: number;
    let rz: number;
    if (clipped.length < 2) {
      rx = 1;
      rz = 0;
    } else if (idx === 0) {
      rx = segRightX[0];
      rz = segRightZ[0];
    } else if (idx === clipped.length - 1) {
      rx = segRightX[segRightX.length - 1];
      rz = segRightZ[segRightZ.length - 1];
    } else {
      rx = segRightX[idx - 1] + segRightX[idx];
      rz = segRightZ[idx - 1] + segRightZ[idx];
      const rLen = Math.hypot(rx, rz) || 1;
      rx /= rLen;
      rz /= rLen;
    }
    const vertCum = runningDist;
    const segLen = idx < segLens.length ? segLens[idx] : 1;
    if (idx < segLens.length) runningDist += segLen;
    return {
      x: p.x,
      y: sampleVertexY(p.x, p.z, rx, rz, vertCum),
      z: p.z,
      nx: rx,
      nz: rz,
      segLen,
      cumDist: vertCum,
    };
  });

  // Ensure intermediate 30m terrain triangles never poke through between two vertices
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    for (let k = 1; k < 10; k++) {
      const t = k / 10;
      const mx = a.x + (b.x - a.x) * t;
      const mz = a.z + (b.z - a.z) * t;
      const nx = a.nx + (b.nx - a.nx) * t;
      const nz = a.nz + (b.nz - a.nz) * t;
      const nLen = Math.hypot(nx, nz) || 1;
      const rnx = nx / nLen;
      const rnz = nz / nLen;
      let reqY = sampleTerrainMeshTriY(mx, mz);
      for (const frac of [-1, -0.5, 0.5, 1]) {
        const tri = sampleTerrainMeshTriY(mx + rnx * halfW * frac, mz + rnz * halfW * frac);
        if (tri > reqY) reqY = tri;
      }
      const clearance = a.cumDist + t * a.segLen < 35 ? 0.055 : 0.32;
      reqY += clearance;
      const linY = a.y + (b.y - a.y) * t;
      if (reqY > linY) {
        const delta = reqY - linY;
        a.y += delta;
        b.y += delta;
      }
    }
  }

  const startOrigin = hw.points[0];
  const rb = findUrbanRoundaboutAt(startOrigin.x, startOrigin.z);
  return {
    id: hw.id,
    name: hw.name,
    width: hw.width,
    halfWidth: halfW,
    tileMeters: 28,
    rbX: rb ? rb.x : startOrigin.x,
    rbZ: rb ? rb.z : startOrigin.z,
    rbInnerR: rb ? rb.innerRadius : 12.5,
    rbOuterR: rb ? rb.outerRadius : 34.0,
    pts,
  };
});

/**
 * Strict runtime safety guard: verifies (x, z) lies strictly inside rendered black-asphalt
 * geometry (PAVED_URBAN_GRAPH edges/intersections, URBAN_ROUNDABOUTS, or PAVED_HIGHWAYS)
 * and outside all beach sand, airbase/control tower aprons, port quays, park, and stadium.
 */
export function isPointOnValidPavedRoad(x: number, z: number, margin = 0.35): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
  if (isPointOnBeachSand(x, z)) return false;
  if (Math.hypot(x - AIRBASE_CENTER.x, z - AIRBASE_CENTER.z) < 165) return false;
  if (
    Math.abs(x - RUNWAY_SPEC.x) < RUNWAY_SPEC.width * 0.5 + 32 &&
    z >= RUNWAY_SPEC.zMin - 45 &&
    z <= RUNWAY_SPEC.zMax + 45
  ) {
    return false;
  }
  if (Math.hypot(x - BEACH_PAD_POS.x, z - BEACH_PAD_POS.z) < 120) return false;
  if (Math.hypot(x - PORT_QUAY_POS.x, z - PORT_QUAY_POS.z) < 220) return false;
  if (
    x >= PARK_RECT.minX - 0.5 &&
    x <= PARK_RECT.maxX + 0.5 &&
    z >= PARK_RECT.minZ - 0.5 &&
    z <= PARK_RECT.maxZ + 0.5
  ) {
    return false;
  }
  if (
    Math.hypot(
      (x - STADIUM_POS.x) / (STADIUM_POS.rx + 16),
      (z - STADIUM_POS.z) / (STADIUM_POS.rz + 16)
    ) < 1.0
  ) {
    return false;
  }

  for (let i = 0; i < URBAN_ROUNDABOUTS.length; i++) {
    const rb = URBAN_ROUNDABOUTS[i];
    const d = Math.hypot(x - rb.x, z - rb.z);
    if (d >= rb.innerRadius + margin && d <= rb.outerRadius - margin) {
      return true;
    }
  }

  for (let i = 0; i < PAVED_URBAN_GRAPH.intersections.length; i++) {
    const ix = PAVED_URBAN_GRAPH.intersections[i];
    if (
      Math.abs(x - ix.x) <= ix.padW * 0.5 - margin &&
      Math.abs(z - ix.z) <= ix.padD * 0.5 - margin
    ) {
      return true;
    }
  }

  for (let i = 0; i < PAVED_URBAN_GRAPH.edges.length; i++) {
    const e = PAVED_URBAN_GRAPH.edges[i];
    if (e.axis === 'ns') {
      if (Math.abs(x - e.coord) <= e.halfWidth - margin && z >= e.startS - 2.0 && z <= e.endS + 2.0) {
        return true;
      }
    } else {
      if (Math.abs(z - e.coord) <= e.halfWidth - margin && x >= e.startS - 2.0 && x <= e.endS + 2.0) {
        return true;
      }
    }
  }

  for (let h = 0; h < PAVED_HIGHWAYS.length; h++) {
    const hw = PAVED_HIGHWAYS[h];
    const maxDistSq = Math.max(1, hw.halfWidth - margin) ** 2;
    const pts = hw.pts;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const abx = b.x - a.x;
      const abz = b.z - a.z;
      const lenSq = abx * abx + abz * abz;
      const t = lenSq > 1e-4 ? Math.max(0, Math.min(1, ((x - a.x) * abx + (z - a.z) * abz) / lenSq)) : 0;
      const px = a.x + abx * t;
      const pz = a.z + abz * t;
      const dx = x - px;
      const dz = z - pz;
      if (dx * dx + dz * dz <= maxDistSq) {
        return true;
      }
    }
  }

  return false;
}

const VALID_MAIN_AVENUE_EDGES: PavedUrbanEdge[] = PAVED_URBAN_GRAPH.edges.filter((e) => e.isMainAvenue);

export function getSafeFallbackAvenuePose(seedIdx: number): {
  fromNode: number;
  toNode: number;
  laneSlot: 0 | 1;
  laneOffset: number;
  distAlong: number;
  segStartS: number;
  segEndS: number;
  segTotalLen: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
} {
  const pool = VALID_MAIN_AVENUE_EDGES.length > 0 ? VALID_MAIN_AVENUE_EDGES : PAVED_URBAN_GRAPH.edges;
  const edge = pool[Math.abs(seedIdx) % pool.length];
  const nodeA = PAVED_URBAN_GRAPH.nodes[edge.fromId];
  const nodeB = PAVED_URBAN_GRAPH.nodes[edge.toId];
  const dx = nodeB.x - nodeA.x;
  const dz = nodeB.z - nodeA.z;
  const segTotalLen = Math.max(1, Math.hypot(dx, dz));
  const dirX = dx / segTotalLen;
  const dirZ = dz / segTotalLen;
  const rightX = -dirZ;
  const rightZ = dirX;
  const segStartS = edge.startS - (edge.axis === 'ns' ? nodeA.z : nodeA.x);
  const segEndS = edge.endS - (edge.axis === 'ns' ? nodeA.z : nodeA.x);
  const safeStart = Math.max(12, segStartS + 4);
  const safeEnd = Math.max(safeStart + 8, segEndS - 4);
  const distAlong = safeStart + ((Math.abs(seedIdx * 37) % 100) / 100) * (safeEnd - safeStart);
  const laneSlot: 0 | 1 = seedIdx % 2 === 0 ? 0 : 1;
  const laneOffset = edge.isMainAvenue ? (laneSlot === 0 ? 2.25 : 5.05) : 2.6;
  return {
    fromNode: edge.fromId,
    toNode: edge.toId,
    laneSlot,
    laneOffset,
    distAlong,
    segStartS: safeStart,
    segEndS: safeEnd,
    segTotalLen,
    x: nodeA.x + dirX * distAlong + rightX * laneOffset,
    y: URBAN_ROAD_SURFACE_Y,
    z: nodeA.z + dirZ * distAlong + rightZ * laneOffset,
    yaw: Math.atan2(dirX, dirZ),
  };
}

export function buildWorldMetadata(): {
  helipads: HelipadData[];
  colliders: BuildingCollider[];
  minimapData: MinimapStaticData;
} {
  const helipads: HelipadData[] = [];
  const colliders: BuildingCollider[] = [];

  // 1. Coastal Airbase Principal Helipad (BASE)
  const baseY = getTerrainHeight(AIRBASE_CENTER.x, AIRBASE_CENTER.z);
  helipads.push({
    id: 'pad_airbase',
    name: 'Base Aérea HQ',
    shortCode: 'BASE',
    x: AIRBASE_CENTER.x,
    y: baseY + 0.35,
    z: AIRBASE_CENTER.z,
    radius: 14,
    isBase: true,
    district: 'Costa Oeste',
    biome: 'base',
  });

  // Airbase Hangar 1 (Open-Portal Gable Bay: back, north, south walls + roof + integrated side annex) & Hangar 2
  colliders.push(
    {
      id: 'airbase_hangar1_back',
      minX: AIRBASE_CENTER.x - 45.2,
      maxX: AIRBASE_CENTER.x - 43.8,
      minZ: AIRBASE_CENTER.z - 23.7,
      maxZ: AIRBASE_CENTER.z + 3.7,
      baseY,
      topY: baseY + 7.2,
    },
    {
      id: 'airbase_hangar1_north',
      minX: AIRBASE_CENTER.x - 45.2,
      maxX: AIRBASE_CENTER.x - 22.8,
      minZ: AIRBASE_CENTER.z - 23.7,
      maxZ: AIRBASE_CENTER.z - 22.0,
      baseY,
      topY: baseY + 7.2,
    },
    {
      id: 'airbase_hangar1_south',
      minX: AIRBASE_CENTER.x - 45.2,
      maxX: AIRBASE_CENTER.x - 22.8,
      minZ: AIRBASE_CENTER.z + 2.0,
      maxZ: AIRBASE_CENTER.z + 3.7,
      baseY,
      topY: baseY + 7.2,
    },
    {
      id: 'airbase_hangar1_roof',
      minX: AIRBASE_CENTER.x - 46.1,
      maxX: AIRBASE_CENTER.x - 21.9,
      minZ: AIRBASE_CENTER.z - 24.4,
      maxZ: AIRBASE_CENTER.z + 4.4,
      baseY: baseY + 6.6,
      topY: baseY + 11.1,
    },
    {
      id: 'airbase_hangar1_annex',
      minX: AIRBASE_CENTER.x - 42.9,
      maxX: AIRBASE_CENTER.x - 23.9,
      minZ: AIRBASE_CENTER.z - 39.0,
      maxZ: AIRBASE_CENTER.z - 23.2,
      baseY,
      topY: baseY + 5.2,
    },
    {
      id: 'airbase_hangar2_back',
      minX: AIRBASE_CENTER.x + 21.8,
      maxX: AIRBASE_CENTER.x + 46.2,
      minZ: AIRBASE_CENTER.z - 63.2,
      maxZ: AIRBASE_CENTER.z - 61.6,
      baseY,
      topY: baseY + 6.4,
    },
    {
      id: 'airbase_hangar2_west',
      minX: AIRBASE_CENTER.x + 21.8,
      maxX: AIRBASE_CENTER.x + 23.4,
      minZ: AIRBASE_CENTER.z - 63.2,
      maxZ: AIRBASE_CENTER.z - 44.8,
      baseY,
      topY: baseY + 6.4,
    },
    {
      id: 'airbase_hangar2_east',
      minX: AIRBASE_CENTER.x + 44.6,
      maxX: AIRBASE_CENTER.x + 46.2,
      minZ: AIRBASE_CENTER.z - 63.2,
      maxZ: AIRBASE_CENTER.z - 44.8,
      baseY,
      topY: baseY + 6.4,
    },
    {
      id: 'airbase_hangar2_roof',
      minX: AIRBASE_CENTER.x + 21.0,
      maxX: AIRBASE_CENTER.x + 47.0,
      minZ: AIRBASE_CENTER.z - 64.1,
      maxZ: AIRBASE_CENTER.z - 43.9,
      baseY: baseY + 5.9,
      topY: baseY + 9.7,
    },
    {
      id: 'airbase_fuel_shed',
      minX: AIRBASE_CENTER.x - 50.1,
      maxX: AIRBASE_CENTER.x - 38.9,
      minZ: AIRBASE_CENTER.z + 8.9,
      maxZ: AIRBASE_CENTER.z + 23.1,
      baseY,
      topY: baseY + 5.0,
    },
    {
      id: 'airbase_crew_annex',
      minX: AIRBASE_CENTER.x + 49.9,
      maxX: AIRBASE_CENTER.x + 66.1,
      minZ: AIRBASE_CENTER.z - 41.3,
      maxZ: AIRBASE_CENTER.z - 28.7,
      baseY,
      topY: baseY + 5.4,
    },
    {
      id: 'airbase_tower',
      minX: AIRBASE_CENTER.x + 18.6,
      maxX: AIRBASE_CENTER.x + 29.4,
      minZ: AIRBASE_CENTER.z - 29.4,
      maxZ: AIRBASE_CENTER.z - 18.6,
      baseY,
      topY: baseY + 24.5,
    },
    {
      id: 'airbase_radome',
      minX: AIRBASE_CENTER.x - 58.6,
      maxX: AIRBASE_CENTER.x - 49.4,
      minZ: AIRBASE_CENTER.z - 62.6,
      maxZ: AIRBASE_CENTER.z - 53.4,
      baseY,
      topY: baseY + 20.5,
    },
    {
      id: 'airbase_fuel_tanks',
      minX: AIRBASE_CENTER.x - 32.2,
      maxX: AIRBASE_CENTER.x - 23.8,
      minZ: AIRBASE_CENTER.z + 9.5,
      maxZ: AIRBASE_CENTER.z + 20.5,
      baseY,
      topY: baseY + 4.8,
    },
    {
      id: 'airbase_gatehouse',
      minX: AIRBASE_CENTER.x + 2.0,
      maxX: AIRBASE_CENTER.x + 8.5,
      minZ: AIRBASE_CENTER.z + 40.4,
      maxZ: AIRBASE_CENTER.z + 46.0,
      baseY,
      topY: baseY + 4.0,
    },
    {
      id: 'airbase_fuel_truck_1',
      minX: AIRBASE_CENTER.x - 26.3,
      maxX: AIRBASE_CENTER.x - 17.7,
      minZ: AIRBASE_CENTER.z + 27.4,
      maxZ: AIRBASE_CENTER.z + 30.6,
      baseY,
      topY: baseY + 3.4,
    },
    {
      id: 'airbase_fuel_truck_2',
      minX: AIRBASE_CENTER.x + 16.7,
      maxX: AIRBASE_CENTER.x + 25.3,
      minZ: AIRBASE_CENTER.z - 41.6,
      maxZ: AIRBASE_CENTER.z - 38.4,
      baseY,
      topY: baseY + 3.4,
    },
    {
      id: 'airbase_van_1',
      minX: AIRBASE_CENTER.x - 14.4,
      maxX: AIRBASE_CENTER.x - 11.6,
      minZ: AIRBASE_CENTER.z - 31.2,
      maxZ: AIRBASE_CENTER.z - 24.8,
      baseY,
      topY: baseY + 2.8,
    },
    {
      id: 'airbase_van_2',
      minX: AIRBASE_CENTER.x + 41.6,
      maxX: AIRBASE_CENTER.x + 44.4,
      minZ: AIRBASE_CENTER.z - 31.2,
      maxZ: AIRBASE_CENTER.z - 24.8,
      baseY,
      topY: baseY + 2.8,
    },
    {
      id: 'airbase_van_3',
      minX: AIRBASE_CENTER.x + 49.6,
      maxX: AIRBASE_CENTER.x + 56.4,
      minZ: AIRBASE_CENTER.z - 49.4,
      maxZ: AIRBASE_CENTER.z - 46.6,
      baseY,
      topY: baseY + 2.8,
    },
    {
      id: 'airbase_gse_1',
      minX: AIRBASE_CENTER.x - 21.5,
      maxX: AIRBASE_CENTER.x - 18.5,
      minZ: AIRBASE_CENTER.z + 4.8,
      maxZ: AIRBASE_CENTER.z + 8.2,
      baseY,
      topY: baseY + 2.0,
    },
    {
      id: 'airbase_gse_2',
      minX: AIRBASE_CENTER.x + 17.5,
      maxX: AIRBASE_CENTER.x + 20.5,
      minZ: AIRBASE_CENTER.z - 33.7,
      maxZ: AIRBASE_CENTER.z - 30.3,
      baseY,
      topY: baseY + 2.0,
    },
    {
      id: 'airbase_fence_north',
      minX: AIRBASE_CENTER.x - 66.5,
      maxX: AIRBASE_CENTER.x + 80.5,
      minZ: AIRBASE_CENTER.z - 76.5,
      maxZ: AIRBASE_CENTER.z - 75.5,
      baseY,
      topY: baseY + 3.8,
    },
    {
      id: 'airbase_fence_west',
      minX: AIRBASE_CENTER.x - 66.5,
      maxX: AIRBASE_CENTER.x - 65.5,
      minZ: AIRBASE_CENTER.z - 76.5,
      maxZ: AIRBASE_CENTER.z + 44.5,
      baseY,
      topY: baseY + 3.8,
    },
    {
      id: 'airbase_fence_sw',
      minX: AIRBASE_CENTER.x - 66.5,
      maxX: AIRBASE_CENTER.x + 8.0,
      minZ: AIRBASE_CENTER.z + 43.5,
      maxZ: AIRBASE_CENTER.z + 44.5,
      baseY,
      topY: baseY + 3.8,
    },
    {
      id: 'airbase_fence_se',
      minX: AIRBASE_CENTER.x + 18.0,
      maxX: AIRBASE_CENTER.x + 80.5,
      minZ: AIRBASE_CENTER.z + 43.5,
      maxZ: AIRBASE_CENTER.z + 44.5,
      baseY,
      topY: baseY + 3.8,
    },
    {
      id: 'airbase_fence_en',
      minX: AIRBASE_CENTER.x + 79.5,
      maxX: AIRBASE_CENTER.x + 80.5,
      minZ: AIRBASE_CENTER.z - 76.5,
      maxZ: AIRBASE_CENTER.z + 2.0,
      baseY,
      topY: baseY + 3.8,
    },
    {
      id: 'airbase_fence_es',
      minX: AIRBASE_CENTER.x + 79.5,
      maxX: AIRBASE_CENTER.x + 80.5,
      minZ: AIRBASE_CENTER.z + 26.0,
      maxZ: AIRBASE_CENTER.z + 44.5,
      baseY,
      topY: baseY + 3.8,
    }
  );

  // Concrete Dam wall + roadway embankment
  const damCos = Math.abs(Math.cos(DAM_ROTATION_Y));
  const damSin = Math.abs(Math.sin(DAM_ROTATION_Y));
  const damHalfX = 24 * damCos + 5.8 * damSin;
  const damHalfZ = 24 * damSin + 5.8 * damCos;
  colliders.push({
    id: 'amazon_dam_wall',
    minX: DAM_X - damHalfX,
    maxX: DAM_X + damHalfX,
    minZ: DAM_Z - damHalfZ,
    maxZ: DAM_Z + damHalfZ,
    baseY: 0,
    topY: 23.5,
  });

  // Urban Stadium outer rim collider
  colliders.push({
    id: 'urban_stadium',
    minX: STADIUM_POS.x - STADIUM_POS.rx,
    maxX: STADIUM_POS.x + STADIUM_POS.rx,
    minZ: STADIUM_POS.z - STADIUM_POS.rz,
    maxZ: STADIUM_POS.z + STADIUM_POS.rz,
    baseY: 3.0,
    topY: 22.0,
  });

  // West Port Terminal Warehouses, 6 Gantry Cranes & 2 Moored Cargo Ships (relative to PORT_QUAY_POS)
  colliders.push({
    id: 'port_warehouse_north',
    minX: PORT_QUAY_POS.x + 102,
    maxX: PORT_QUAY_POS.x + 146,
    minZ: PORT_QUAY_POS.z - 185,
    maxZ: PORT_QUAY_POS.z - 105,
    baseY: PORT_QUAY_POS.dockY,
    topY: PORT_QUAY_POS.dockY + 13.5,
  });
  colliders.push({
    id: 'port_warehouse_south',
    minX: PORT_QUAY_POS.x + 102,
    maxX: PORT_QUAY_POS.x + 146,
    minZ: PORT_QUAY_POS.z + 105,
    maxZ: PORT_QUAY_POS.z + 185,
    baseY: PORT_QUAY_POS.dockY,
    topY: PORT_QUAY_POS.dockY + 13.5,
  });
  for (const [idx, dz] of [-195, -125, -55, 25, 95, 165].entries()) {
    colliders.push({
      id: `port_crane_${idx}`,
      minX: PORT_QUAY_POS.x - 14,
      maxX: PORT_QUAY_POS.x + 12,
      minZ: PORT_QUAY_POS.z + dz - 9,
      maxZ: PORT_QUAY_POS.z + dz + 9,
      baseY: PORT_QUAY_POS.dockY,
      topY: PORT_QUAY_POS.dockY + 34,
    });
  }
  for (const [idx, dz] of [-110, 95].entries()) {
    colliders.push({
      id: `port_moored_ship_${idx}`,
      minX: PORT_QUAY_POS.x - 74,
      maxX: PORT_QUAY_POS.x - 44,
      minZ: PORT_QUAY_POS.z + dz - 52,
      maxZ: PORT_QUAY_POS.z + dz + 52,
      baseY: OCEAN_LEVEL,
      topY: 18.0,
    });
  }

  // 2. Dam Overlook Pad (H-05)
  const damPadY = getTerrainHeight(DAM_PAD_X, DAM_PAD_Z);
  helipads.push({
    id: 'pad_dam',
    name: 'Mirante da Represa',
    shortCode: 'H-05',
    x: DAM_PAD_X,
    y: damPadY + 0.45,
    z: DAM_PAD_Z,
    radius: 11.0,
    isBase: false,
    district: 'Represa Amazônica',
    biome: 'dam',
  });

  // 3. Dense Amazonian Forest Ranger Base Helipad (FLO-1)
  const forestPadY = getTerrainHeight(FOREST_PAD_POS.x, FOREST_PAD_POS.z);
  helipads.push({
    id: 'pad_forest_base',
    name: 'Base Florestal Amazônia',
    shortCode: 'FLO-1',
    x: FOREST_PAD_POS.x,
    y: forestPadY + 0.45,
    z: FOREST_PAD_POS.z,
    radius: 11.2,
    isBase: false,
    district: 'Floresta Amazônica',
    biome: 'forest',
  });

  colliders.push({
    id: 'forest_ranger_cabin',
    minX: FOREST_PAD_POS.x + 14,
    maxX: FOREST_PAD_POS.x + 28,
    minZ: FOREST_PAD_POS.z - 12,
    maxZ: FOREST_PAD_POS.z + 4,
    baseY: forestPadY,
    topY: forestPadY + 8.5,
  });
  colliders.push({
    id: 'forest_lookout_tower',
    minX: FOREST_PAD_POS.x - 25,
    maxX: FOREST_PAD_POS.x - 13,
    minZ: FOREST_PAD_POS.z - 23,
    maxZ: FOREST_PAD_POS.z - 11,
    baseY: forestPadY,
    topY: forestPadY + 29.0,
  });

  // 3B. Farm / Plantation Helipad ("Fazenda Vale Verde", FAZ-1)
  const farmPadY = getTerrainHeight(FARM_PAD_POS.x, FARM_PAD_POS.z);
  helipads.push({
    id: 'pad_farm_verde',
    name: 'Fazenda Vale Verde',
    shortCode: 'FAZ-1',
    x: FARM_PAD_POS.x,
    y: farmPadY + 0.42,
    z: FARM_PAD_POS.z,
    radius: 11.2,
    isBase: false,
    district: 'Vale Agrícola',
    biome: 'forest',
  });
  colliders.push({
    id: 'farm_red_barn',
    minX: FARM_REGION.x - 52,
    maxX: FARM_REGION.x - 24,
    minZ: FARM_REGION.z - 62,
    maxZ: FARM_REGION.z - 40,
    baseY: FARM_REGION.groundY,
    topY: FARM_REGION.groundY + 13.5,
  });
  colliders.push({
    id: 'farm_grain_silos',
    minX: FARM_REGION.x - 20,
    maxX: FARM_REGION.x + 12,
    minZ: FARM_REGION.z - 62,
    maxZ: FARM_REGION.z - 46,
    baseY: FARM_REGION.groundY,
    topY: FARM_REGION.groundY + 18.0,
  });

  // 4. Snow Mountain Summit ("Pine Peak", H-06), Ski Lodge (H-07) & Polar Plains Outpost (NEV-2)
  const summitY = getTerrainHeight(SNOW_PEAK_POS.x, SNOW_PEAK_POS.z);
  helipads.push({
    id: 'pad_pine_peak',
    name: 'Pine Peak (Cume Nevado)',
    shortCode: 'H-06',
    x: SNOW_PEAK_POS.x,
    y: summitY + 0.45,
    z: SNOW_PEAK_POS.z,
    radius: 11.2,
    isBase: false,
    district: 'Cordilheira · Cume 318m',
    biome: 'snow',
  });

  const skiBaseY = getTerrainHeight(SKI_BASE_POS.x, SKI_BASE_POS.z);
  helipads.push({
    id: 'pad_ski_base',
    name: 'Base Ski Lodge',
    shortCode: 'H-07',
    x: SKI_BASE_POS.x,
    y: skiBaseY + 0.45,
    z: SKI_BASE_POS.z,
    radius: 11.5,
    isBase: false,
    district: 'Planícies de Neve · Vila',
    biome: 'snow',
  });

  const polarPadY = getTerrainHeight(SNOW_PLAINS_PAD_POS.x, SNOW_PLAINS_PAD_POS.z);
  helipads.push({
    id: 'pad_snow_plains',
    name: 'Base Planície Polar',
    shortCode: 'NEV-2',
    x: SNOW_PLAINS_PAD_POS.x,
    y: polarPadY + 0.45,
    z: SNOW_PLAINS_PAD_POS.z,
    radius: 11.5,
    isBase: false,
    district: 'Planícies de Neve Oeste',
    biome: 'snow',
  });

  colliders.push({
    id: 'ski_lodge_chalet',
    minX: SKI_BASE_POS.x - 32,
    maxX: SKI_BASE_POS.x - 14,
    minZ: SKI_BASE_POS.z - 11,
    maxZ: SKI_BASE_POS.z + 11,
    baseY: skiBaseY,
    topY: skiBaseY + 12.5,
  });

  const radarY = getTerrainHeight(RADAR_PEAK_POS.x, RADAR_PEAK_POS.z);
  colliders.push({
    id: 'alpine_radar_station',
    minX: RADAR_PEAK_POS.x - 11,
    maxX: RADAR_PEAK_POS.x + 11,
    minZ: RADAR_PEAK_POS.z - 11,
    maxZ: RADAR_PEAK_POS.z + 11,
    baseY: radarY,
    topY: radarY + 26,
  });

  // 5. Desert Canyon Outpost (DES-1), Solar Power Station (DES-2) & 18 Wind Turbines
  const desertPadY = getTerrainHeight(DESERT_PAD_POS.x, DESERT_PAD_POS.z);
  helipads.push({
    id: 'pad_desert_canyon',
    name: 'Posto Cânion',
    shortCode: 'DES-1',
    x: DESERT_PAD_POS.x,
    y: desertPadY + 0.45,
    z: DESERT_PAD_POS.z,
    radius: 11.2,
    isBase: false,
    district: 'Deserto & Cânion',
    biome: 'desert',
  });

  colliders.push({
    id: 'desert_outpost_station',
    minX: DESERT_PAD_POS.x + 15,
    maxX: DESERT_PAD_POS.x + 29,
    minZ: DESERT_PAD_POS.z - 10,
    maxZ: DESERT_PAD_POS.z + 6,
    baseY: desertPadY,
    topY: desertPadY + 9.5,
  });

  const solarPadY = getTerrainHeight(SOLAR_PAD_POS.x, SOLAR_PAD_POS.z);
  helipads.push({
    id: 'pad_desert_solar',
    name: 'Estação Solar Deserto',
    shortCode: 'DES-2',
    x: SOLAR_PAD_POS.x,
    y: solarPadY + 0.45,
    z: SOLAR_PAD_POS.z,
    radius: 11.2,
    isBase: false,
    district: 'Usina Solar',
    biome: 'desert',
  });

  colliders.push({
    id: 'desert_solar_control',
    minX: SOLAR_STATION_POS.x + 28,
    maxX: SOLAR_STATION_POS.x + 48,
    minZ: SOLAR_STATION_POS.z - 14,
    maxZ: SOLAR_STATION_POS.z + 10,
    baseY: SOLAR_STATION_POS.y,
    topY: SOLAR_STATION_POS.y + 10.5,
  });

  WIND_TURBINES.forEach((wt, idx) => {
    const ty = getTerrainHeight(wt.x, wt.z);
    colliders.push({
      id: `wind_turbine_${idx}`,
      minX: wt.x - 4.5,
      maxX: wt.x + 4.5,
      minZ: wt.z - 4.5,
      maxZ: wt.z + 4.5,
      baseY: ty,
      topY: ty + 52,
    });
  });

  // 6. Costa do Sol Beach Helipad (SOL-1), 2 Resort Hotels & Headland Lighthouse
  const beachPadY = getTerrainHeight(BEACH_PAD_POS.x, BEACH_PAD_POS.z);
  helipads.push({
    id: 'pad_beach_sol',
    name: 'Costa do Sol',
    shortCode: 'SOL-1',
    x: BEACH_PAD_POS.x,
    y: beachPadY + 0.42,
    z: BEACH_PAD_POS.z,
    radius: 11.2,
    isBase: false,
    district: 'Litoral Costa do Sol',
    biome: 'beach',
  });

  RESORT_HOTELS.forEach((res, idx) => {
    const resortY = getTerrainHeight(res.x, res.z);
    colliders.push({
      id: `beach_resort_hotel_${idx}`,
      minX: res.x - 22,
      maxX: res.x + 22,
      minZ: res.z - 16,
      maxZ: res.z + 16,
      baseY: resortY,
      topY: resortY + 21.5,
    });
  });

  const lhY = getTerrainHeight(LIGHTHOUSE_POS.x, LIGHTHOUSE_POS.z);
  colliders.push({
    id: 'coast_lighthouse',
    minX: LIGHTHOUSE_POS.x - 5.5,
    maxX: LIGHTHOUSE_POS.x + 5.5,
    minZ: LIGHTHOUSE_POS.z - 5.5,
    maxZ: LIGHTHOUSE_POS.z + 5.5,
    baseY: lhY,
    topY: lhY + 31,
  });

  // 7. Three Massive Multi-Deck Offshore Oil Rigs (Alpha, Bravo, Charlie)
  for (const rig of OIL_RIGS) {
    helipads.push({
      id: rig.padId,
      name: rig.name,
      shortCode: rig.shortCode,
      x: rig.padX,
      y: rig.padY,
      z: rig.padZ,
      radius: 15.6,
      isBase: false,
      district: rig.district,
      biome: 'oilrig',
    });

    // Main Deck + Jacket footprint (136m x 104m)
    colliders.push({
      id: `${rig.id}_main_deck`,
      minX: rig.x - 68,
      maxX: rig.x + 68,
      minZ: rig.z - 52,
      maxZ: rig.z + 52,
      baseY: OCEAN_LEVEL - 8,
      topY: rig.deckY + 0.15,
    });

    // Cantilevered Octagonal Helideck (allows flying cleanly underneath over open ocean)
    colliders.push({
      id: `${rig.id}_helipad_deck`,
      minX: rig.padX - 15.6,
      maxX: rig.padX + 15.6,
      minZ: rig.padZ - 15.6,
      maxZ: rig.padZ + 15.6,
      baseY: rig.padY - 2.6,
      topY: rig.padY,
      hasHelipad: true,
      helipadId: rig.padId,
    });

    // 4-Story Living Quarters Block
    colliders.push({
      id: `${rig.id}_quarters`,
      minX: rig.x - 54,
      maxX: rig.x - 22,
      minZ: rig.z - 38,
      maxZ: rig.z - 2,
      baseY: rig.deckY,
      topY: rig.deckY + 19.8,
    });

    // Upper Process Mezzanine & Modules
    colliders.push({
      id: `${rig.id}_process_upper`,
      minX: rig.x + 22,
      maxX: rig.x + 62,
      minZ: rig.z + 2,
      maxZ: rig.z + 46,
      baseY: rig.deckY,
      topY: rig.deckY + 14.2,
    });

    // Drilling Substructure & Doghouse
    colliders.push({
      id: `${rig.id}_derrick_base`,
      minX: rig.x + 5,
      maxX: rig.x + 27,
      minZ: rig.z - 25,
      maxZ: rig.z - 3,
      baseY: rig.deckY,
      topY: rig.deckY + 17.5,
    });

    // Towering Open-Lattice Drilling Derrick & Crown Block Mast
    colliders.push({
      id: `${rig.id}_derrick_tower`,
      minX: rig.x + 10,
      maxX: rig.x + 22,
      minZ: rig.z - 20,
      maxZ: rig.z - 8,
      baseY: rig.deckY + 17.5,
      topY: rig.deckY + 89.5,
    });

    // Mud & Cement Silo Battery
    colliders.push({
      id: `${rig.id}_silos`,
      minX: rig.x + 30,
      maxX: rig.x + 52,
      minZ: rig.z - 40,
      maxZ: rig.z - 16,
      baseY: rig.deckY,
      topY: rig.deckY + 14.0,
    });

    // Quarters Roof 22m Lattice Comms Mast
    colliders.push({
      id: `${rig.id}_comms_mast`,
      minX: rig.x - 30,
      maxX: rig.x - 22,
      minZ: rig.z - 38,
      maxZ: rig.z - 30,
      baseY: rig.deckY + 19.6,
      topY: rig.deckY + 41.8,
    });

    // Flare Boom Kingpost + Inclined Lattice Boom Segments
    colliders.push({
      id: `${rig.id}_flare_kingpost`,
      minX: rig.x + 52,
      maxX: rig.x + 64,
      minZ: rig.z - 49,
      maxZ: rig.z - 39,
      baseY: rig.deckY,
      topY: rig.deckY + 30.8,
    });
    for (let fb = 0; fb < 4; fb++) {
      const t = (fb + 0.5) / 4;
      const fx = rig.x + (58 + (112 - 58) * t);
      const fz = rig.z + (-44 + (-78 + 44) * t);
      const fyLow = rig.deckY + (2 + (40 - 2) * (fb / 4));
      const fyHigh = rig.deckY + (13 + (49.5 - 13) * ((fb + 1) / 4));
      colliders.push({
        id: `${rig.id}_flare_boom_${fb}`,
        minX: fx - 8.5,
        maxX: fx + 8.5,
        minZ: fz - 6.5,
        maxZ: fz + 6.5,
        baseY: fyLow,
        topY: fyHigh,
      });
    }

    // Two Offshore Pedestal Lattice Cranes (SW Cargo & East Supply)
    const addRigCraneColliders = (tag: string, cx: number, cz: number, yaw: number, boomLen: number) => {
      colliders.push({
        id: `${rig.id}_crane_${tag}_pedestal`,
        minX: rig.x + cx - 4.8,
        maxX: rig.x + cx + 4.8,
        minZ: rig.z + cz - 4.8,
        maxZ: rig.z + cz + 4.8,
        baseY: rig.deckY,
        topY: rig.deckY + 23.0,
      });
      const sinY = Math.sin(yaw);
      const cosY = Math.cos(yaw);
      for (let cb = 0; cb < 3; cb++) {
        const dist = (0.28 + cb * 0.34) * boomLen;
        const bx = rig.x + cx + dist * 0.75 * sinY;
        const bz = rig.z + cz + dist * 0.75 * cosY;
        const byLow = rig.deckY + 14.0 + dist * 0.45;
        const byHigh = rig.deckY + 23.5 + dist * 0.66;
        colliders.push({
          id: `${rig.id}_crane_${tag}_boom_${cb}`,
          minX: bx - 5.2,
          maxX: bx + 5.2,
          minZ: bz - 5.2,
          maxZ: bz + 5.2,
          baseY: byLow,
          topY: byHigh,
        });
      }
    };
    addRigCraneColliders('sw', -32, 42, 0.55, 44);
    addRigCraneColliders('east', 58, 16, 1.35, 40);
  }

  // 8. Giant Metropolis Buildings & Rooftop Helipads
  for (const b of BUILDING_SPECS) {
    const groundY = getTerrainHeight(b.x, b.z);
    const topY = groundY + b.height;
    let helipadId: string | undefined;

    if (b.hasHelipad) {
      helipadId = `pad_${b.id}`;
      helipads.push({
        id: helipadId,
        name: b.helipadName || 'Heliponto Urbano',
        shortCode: b.helipadCode || 'H',
        x: b.x,
        y: topY + 0.32,
        z: b.z,
        radius: Math.min(b.width, b.depth) * 0.42,
        isBase: false,
        district: b.district || 'Centro',
        biome: 'urban',
      });
    }

    const crownBonus = !b.hasHelipad && b.spireHeight ? Math.min(8, b.spireHeight * 0.25) : 0;
    colliders.push({
      id: b.id,
      minX: b.x - b.width / 2,
      maxX: b.x + b.width / 2,
      minZ: b.z - b.depth / 2,
      maxZ: b.z + b.depth / 2,
      baseY: groundY,
      topY: b.hasHelipad ? topY + 0.32 : topY + crownBonus,
      hasHelipad: b.hasHelipad,
      helipadId,
    });

    if (!b.hasHelipad && b.spireHeight && b.spireHeight > 2) {
      colliders.push({
        id: `${b.id}_spire`,
        minX: b.x - 3.2,
        maxX: b.x + 3.2,
        minZ: b.z - 3.2,
        maxZ: b.z + 3.2,
        baseY: topY,
        topY: topY + b.spireHeight,
      });
    }
  }

  // Dense urban infill building colliders (mid-rises, storefronts & warehouses)
  for (const ib of URBAN_BLOCK_LAYOUT.infillBuildings) {
    const gy = 3.28;
    colliders.push({
      id: ib.id,
      minX: ib.x - ib.width * 0.5,
      maxX: ib.x + ib.width * 0.5,
      minZ: ib.z - ib.depth * 0.5,
      maxZ: ib.z + ib.depth * 0.5,
      baseY: gy,
      topY: gy + ib.height,
    });
  }

  // High-resolution biome-tagged continental coastline polygon for Minimap & Tactical Map
  const coastPolygon: Array<{ x: number; z: number; biome: CoastBiome }> = [];
  const samples = 220;
  for (let i = 0; i < samples; i++) {
    const theta = -Math.PI + (i / samples) * Math.PI * 2;
    const r = getIslandCoastRadius(theta) - 18;
    coastPolygon.push({
      x: Math.cos(theta) * r,
      z: Math.sin(theta) * r,
      biome: getCoastBiome(theta),
    });
  }

  const minimapData: MinimapStaticData = {
    worldRadius: ISLAND_MAX_RADIUS,
    worldBounds: {
      minX: WORLD_MAP_BOUNDS.minX,
      maxX: WORLD_MAP_BOUNDS.maxX,
      minZ: WORLD_MAP_BOUNDS.minZ,
      maxZ: WORLD_MAP_BOUNDS.maxZ,
    },
    coastPolygon,
    lakeCenter: {
      x: LAKE_CENTER_X,
      z: LAKE_CENTER_Z,
      rx: LAKE_RADIUS_X,
      rz: LAKE_RADIUS_Z,
    },
    rivers: FOREST_RIVERS.map((r) => ({
      id: r.id,
      width: r.width,
      points: r.points.map((pt) => ({ x: pt.x, z: pt.z })),
    })),
    farmRegion: {
      x: FARM_REGION.x,
      z: FARM_REGION.z,
      rx: FARM_REGION.rx,
      rz: FARM_REGION.rz,
    },
    snowRegion: SNOW_REGION,
    snowPeaks: SNOW_PEAKS.map((p) => ({ x: p.x, z: p.z, r: p.r })),
    radarPeakPos: RADAR_PEAK_POS,
    forestRegion: FOREST_REGION,
    desertRegion: DESERT_REGION,
    desertMesas: DESERT_MESAS.map((m) => ({ x: m.x, z: m.z, rx: m.rx, rz: m.rz })),
    windTurbines: WIND_TURBINES.map((w) => ({ x: w.x, z: w.z })),
    solarStationPos: { x: SOLAR_STATION_POS.x, z: SOLAR_STATION_POS.z },
    beachRegion: BEACH_REGION,
    beachPier: {
      x1: BEACH_PIER.x1,
      z1: BEACH_PIER.z1,
      x2: BEACH_PIER.x2,
      z2: BEACH_PIER.z2,
    },
    beachPiers: BEACH_PIERS.map((p) => ({
      x1: p.x1,
      z1: p.z1,
      x2: p.x2,
      z2: p.z2,
    })),
    lighthousePos: LIGHTHOUSE_POS,
    resortPos: { x: RESORT_HOTEL_POS.x, z: RESORT_HOTEL_POS.z },
    resortPositions: RESORT_HOTELS.map((r) => ({ x: r.x, z: r.z })),
    portPos: { x: PORT_QUAY_POS.x, z: PORT_QUAY_POS.z },
    urbanBounds: URBAN_BOUNDS,
    roadSegments: [
      ...PAVED_URBAN_GRAPH.edges.map((e) =>
        e.axis === 'ns'
          ? { x1: e.coord, z1: e.startS, x2: e.coord, z2: e.endS }
          : { x1: e.startS, z1: e.coord, x2: e.endS, z2: e.coord }
      ),
      ...URBAN_BLOCK_LAYOUT.localStreets.map((ls) =>
        ls.axis === 'ns'
          ? { x1: ls.coord, z1: ls.start, x2: ls.coord, z2: ls.end }
          : { x1: ls.start, z1: ls.coord, x2: ls.end, z2: ls.coord }
      ),
    ],
    highways: PAVED_HIGHWAYS.map((hw) => ({
      id: hw.id,
      name: hw.name,
      width: hw.width,
      points: hw.pts.map((p) => ({ x: p.x, z: p.z })),
    })),
    oilRigPos: {
      x: OIL_RIG_POS.x,
      z: OIL_RIG_POS.z,
    },
    oilRigs: OIL_RIGS.map((r) => ({
      id: r.padId,
      name: r.name,
      shortCode: r.shortCode,
      x: r.x,
      z: r.z,
    })),
    parkRect: PARK_RECT,
    stadiumRect: STADIUM_POS,
    cityBlocks: [
      ...BUILDING_SPECS.map((b) => ({
        x: b.x,
        z: b.z,
        w: b.width,
        d: b.depth,
      })),
      ...URBAN_BLOCK_LAYOUT.infillBuildings.map((b) => ({
        x: b.x,
        z: b.z,
        w: b.width,
        d: b.depth,
      })),
    ],
    runway: {
      x: RUNWAY_SPEC.x,
      zCenter: RUNWAY_SPEC.zCenter,
      width: RUNWAY_SPEC.width,
      length: RUNWAY_SPEC.length,
      zMin: RUNWAY_SPEC.zMin,
      zMax: RUNWAY_SPEC.zMax,
      taxiway: { ...RUNWAY_SPEC.taxiway },
    },
    helipads,
  };

  return { helipads, colliders, minimapData };
}
