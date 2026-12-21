import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  AIRBASE_CENTER,
  BEACH_PAD_POS,
  BEACH_PIERS,
  BUILDING_SPECS,
  DAM_PAD_X,
  DAM_PAD_Z,
  DAM_ROTATION_Y,
  DAM_X,
  DAM_Z,
  DESERT_MESAS,
  DESERT_PAD_POS,
  DESERT_REGION,
  FARM_PAD_POS,
  FARM_REGION,
  FOREST_CAMP_POS,
  FOREST_HILLS,
  FOREST_OUTPOST_CABINS,
  FOREST_PAD_POS,
  FOREST_REGION,
  FOREST_RIVERS,
  getBeachSectorWeight,
  getCoastBiome,
  getDesertWeight,
  getFarmWeight,
  getForestWeight,
  getHighwaySample,
  getIslandCoastRadius,
  getLakeDistanceFactor,
  getLakeWobble,
  getRiverSample,
  getSnowWeight,
  getTerrainHeight,
  getUrbanAxisHalfWidth,
  isMainAvenueAxis,
  isValidUrbanRoadPoint,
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
  SNOW_PEAKS,
  SNOW_PLAINS_PAD_POS,
  SNOW_REGION,
  SOLAR_PAD_POS,
  SOLAR_STATION_POS,
  STADIUM_POS,
  URBAN_BLOCK_LAYOUT,
  URBAN_BOUNDS,
  URBAN_EW_AXES,
  URBAN_NS_AXES,
  URBAN_ROUNDABOUTS,
  WIND_TURBINES,
} from './WorldData';
import {
  createAirbaseApronTexture,
  createAirbaseFloorSignTexture,
  createAmazonFloorTexture,
  createBoardwalkTexture,
  createChainLinkFenceTexture,
  createFacadeTextures,
  createHangarCorrugatedTexture,
  createHangarFloorTexture,
  createHangarSignTexture,
  createHelideckNetTexture,
  createHelipadTexture,
  createIntersectionTexture,
  createParkingLotTexture,
  createRoadSurfaceTexture,
  createRoundaboutTexture,
  createSidewalkTexture,
  drawAirbaseFloorSignCanvas,
  drawHangarSignCanvas,
  drawHelipadCanvas,
} from './ProceduralTextures';
import { SpatialLODManager } from './SpatialLOD';
import type { GraphicsQuality, HelipadData, TreeCollider, WeatherMode } from './types';

export interface WorldHandles {
  root: THREE.Group;
  raycastTargets: THREE.Object3D[];
  treeColliders: TreeCollider[];
  oceanUniforms: { uTime: { value: number }; uWaveAmp: { value: number } };
  radarDish: THREE.Object3D;
  windsock: THREE.Object3D;
  cloudsGroup: THREE.Group;
  dispatchBeacon: THREE.Group;
  updateDynamicProps: (
    elapsed: number,
    dt: number,
    nightFactor: number,
    duskFactor: number,
    weather: WeatherMode,
    heliX: number,
    heliY: number,
    heliZ: number,
    lightningFlash?: number,
    sunDir?: THREE.Vector3,
    cameraPos?: THREE.Vector3,
    cameraFrustum?: THREE.Frustum,
    camForward?: THREE.Vector3
  ) => void;
  setDispatchTarget: (pad: HelipadData | null) => void;
  setCompanyName: (companyName: string) => void;
  setGraphicsQuality: (quality: GraphicsQuality) => void;
  setFullWorldMode: (enabled: boolean) => void;
  getActiveInstanceCount: () => number;
  dispose: () => void;
}

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function buildCoastalIslandWorld(
  helipads: HelipadData[],
  maxAnisotropy: number,
  initialCompanyName = 'ROTOR OPS'
): WorldHandles {
  const root = new THREE.Group();
  const raycastTargets: THREE.Object3D[] = [];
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
  const trackTex = <T extends THREE.Texture>(t: T): T => {
    textures.push(t);
    return t;
  };

  // GTA-style Spatial LOD & Frustum Culling Manager (foliage chunks + city/port/biome detail layers)
  const spatialLOD = new SpatialLODManager();
  let currentQuality: GraphicsQuality = 'high';
  const _tmpCullSphere = new THREE.Sphere();

  // Static geometry batching helpers (drastically slashes GPU draw calls in City & Port)
  const _batchMat4 = new THREE.Matrix4();
  const _batchQuat = new THREE.Quaternion();
  const _batchPos = new THREE.Vector3();
  const _batchScale = new THREE.Vector3(1, 1, 1);
  const _batchEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  const _batchColor = new THREE.Color();

  const pushTransformedGeo = (
    bucket: THREE.BufferGeometry[],
    geo: THREE.BufferGeometry,
    x: number,
    y: number,
    z: number,
    rx = 0,
    ry = 0,
    rz = 0,
    sx = 1,
    sy = 1,
    sz = 1,
    vertexColorHex?: number
  ) => {
    _batchPos.set(x, y, z);
    _batchEuler.set(rx, ry, rz, 'YXZ');
    _batchQuat.setFromEuler(_batchEuler);
    _batchScale.set(sx, sy, sz);
    _batchMat4.compose(_batchPos, _batchQuat, _batchScale);
    geo.applyMatrix4(_batchMat4);
    if (vertexColorHex !== undefined) {
      _batchColor.setHex(vertexColorHex);
      const count = geo.attributes.position.count;
      const colors = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        colors[i * 3] = _batchColor.r;
        colors[i * 3 + 1] = _batchColor.g;
        colors[i * 3 + 2] = _batchColor.b;
      }
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    }
    bucket.push(geo);
  };

  const mergeNormalizedGeos = (
    geos: THREE.BufferGeometry[],
    withVertexColor = false
  ): THREE.BufferGeometry | null => {
    if (geos.length === 0) return null;
    const prepared: THREE.BufferGeometry[] = [];
    for (let i = 0; i < geos.length; i++) {
      const src = geos[i];
      const g = src.index ? src.toNonIndexed() : src;
      for (const key of Object.keys(g.attributes)) {
        if (
          key !== 'position' &&
          key !== 'normal' &&
          key !== 'uv' &&
          !(withVertexColor && key === 'color')
        ) {
          g.deleteAttribute(key);
        }
      }
      if (!g.attributes.normal) g.computeVertexNormals();
      if (!g.attributes.uv) {
        const count = g.attributes.position.count;
        g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
      }
      prepared.push(g);
      if (g !== src) src.dispose();
    }
    const merged = mergeGeometries(prepared, false);
    for (let i = 0; i < prepared.length; i++) {
      prepared[i].dispose();
    }
    if (!merged) return null;
    merged.computeBoundingBox();
    merged.computeBoundingSphere();
    return trackGeo(merged);
  };

  // Shared instanced pools for all helipad perimeter lights & aviation red warning beacons
  const padBeaconCoordsA: Array<{ x: number; y: number; z: number }> = [];
  const padBeaconCoordsB: Array<{ x: number; y: number; z: number }> = [];
  const skyRedBeaconCoords: Array<{ x: number; y: number; z: number; r: number }> = [];

  // Night-illuminated material collections updated smoothly by nightFactor (0..1)
  const nightWindowMats: Array<THREE.MeshLambertMaterial | THREE.MeshStandardMaterial> = [];
  const padBeaconMatA = trackMat(
    new THREE.MeshLambertMaterial({
      color: 0xfef08a,
      emissive: 0xf59e0b,
      emissiveIntensity: 0.9,
    })
  );
  const padBeaconMatB = trackMat(
    new THREE.MeshLambertMaterial({
      color: 0xfef08a,
      emissive: 0x38bdf8,
      emissiveIntensity: 0.9,
    })
  );

  // === 1. 10x CONTINENTAL CHUNKED TERRAIN (6x6 Frustum-Culled Sectors, Skipping Pure Seabed) ===
  // Calibrated matte biome colors (no daytime blow-out)
  const cBeachSand = new THREE.Color(0xd7b77c);
  const cMeadow = new THREE.Color(0x427f38);
  const cFarmPasture = new THREE.Color(0x558a3a);
  const cFarmSoil = new THREE.Color(0x7c5c3b);
  const cPark = new THREE.Color(0x397f36);
  const cForestDeep = new THREE.Color(0x1b3619);
  const cForestHill = new THREE.Color(0x284b22);
  const cRiverBank = new THREE.Color(0x362a1d);
  const cCliffRock = new THREE.Color(0x525d66);
  const cSeawallSlate = new THREE.Color(0x596573);
  const cAlpineRock = new THREE.Color(0x47576b);
  const cSnow = new THREE.Color(0xdde7f2);
  const cSnowBlue = new THREE.Color(0xb8d0ea);
  const cDesertSand = new THREE.Color(0xc8894c);
  const cDesertOchre = new THREE.Color(0xb8723a);
  const cMesaRed = new THREE.Color(0x9e4b2c);
  const cMesaTop = new THREE.Color(0xb3643b);
  const cBed = new THREE.Color(0x1b3c54);
  const cUrban = new THREE.Color(0x5c6874);
  const tmpColor = new THREE.Color();

  // Procedural 512x512 seamless Amazonian rainforest floor texture (humid dark earth, moss, fallen dry leaves & roots)
  const amazonFloorTex = trackTex(createAmazonFloorTexture(maxAnisotropy));

  const terrainMat = trackMat(
    new THREE.MeshLambertMaterial({
      vertexColors: true,
      flatShading: true,
    })
  );
  terrainMat.onBeforeCompile = (shader) => {
    shader.uniforms.uAmazonFloorMap = { value: amazonFloorTex };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float aForestMask;
        varying float vForestMask;
        varying vec2 vWorldXZ;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vForestMask = aForestMask;
        vec4 amazonWp = modelMatrix * vec4(transformed, 1.0);
        vWorldXZ = amazonWp.xz;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uAmazonFloorMap;
        varying float vForestMask;
        varying vec2 vWorldXZ;`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        if (vForestMask > 0.01) {
          vec3 floorNear = texture2D(uAmazonFloorMap, vWorldXZ * 0.024).rgb;
          vec3 floorFar = texture2D(uAmazonFloorMap, vWorldXZ * 0.0056 + vec2(0.37, 0.71)).rgb;
          vec3 amazonSoil = mix(floorNear, floorFar, 0.40);
          vec3 shadedSoil = amazonSoil * (0.96 + diffuseColor.rgb * 1.55);
          diffuseColor.rgb = mix(diffuseColor.rgb, shadedSoil, clamp(vForestMask * 0.90, 0.0, 0.90));
        }`
      );
  };
  terrainMat.customProgramCacheKey = () => 'continental-terrain-amazon-floor';

  const terrainGrid = 10;
  const terrainTotalSpan = 33600;
  const chunkSpan = terrainTotalSpan / terrainGrid; // 3360m per chunk
  const chunkSegs = 56; // Exact 60m vertex grid step matching sampleTerrainMeshTriY
  const terrainChunks = new Set<THREE.Object3D>();
  const padReceiveShadowMeshes = new Set<THREE.Object3D>();
  const urbanMaskMinX = URBAN_NS_AXES[0] - 18;
  const urbanMaskMaxX = URBAN_NS_AXES[URBAN_NS_AXES.length - 1] + 18;
  const urbanMaskMinZ = URBAN_EW_AXES[0] - 18;
  const urbanMaskMaxZ = URBAN_EW_AXES[URBAN_EW_AXES.length - 1] + 18;

  for (let gx = 0; gx < terrainGrid; gx++) {
    for (let gz = 0; gz < terrainGrid; gz++) {
      const cx = -terrainTotalSpan * 0.5 + (gx + 0.5) * chunkSpan;
      const cz = -terrainTotalSpan * 0.5 + (gz + 0.5) * chunkSpan;

      // Fast check: skip chunks completely out in deep ocean
      const cornerDist = Math.max(0, Math.hypot(cx, cz) - chunkSpan * 0.78);
      if (cornerDist > 16400) continue;

      const chunkGeo = new THREE.PlaneGeometry(chunkSpan, chunkSpan, chunkSegs, chunkSegs);
      chunkGeo.rotateX(-Math.PI / 2);
      const posAttr = chunkGeo.attributes.position as THREE.BufferAttribute;
      const colors = new Float32Array(posAttr.count * 3);
      const forestMasks = new Float32Array(posAttr.count);
      let maxChunkY = -999;

      for (let i = 0; i < posAttr.count; i++) {
        const x = posAttr.getX(i) + cx;
        const z = posAttr.getZ(i) + cz;
        const y = getTerrainHeight(x, z);
        if (y > maxChunkY) maxChunkY = y;
        posAttr.setY(i, y);

        const dist = Math.hypot(x, z);
        const angle = Math.atan2(z, x);
        const coastR = getIslandCoastRadius(angle);
        const coastBiome = getCoastBiome(angle);
        const beachW = getBeachSectorWeight(angle);
        const snowW = getSnowWeight(x, z);
        const desertW = getDesertWeight(x, z);
        const forestW = getForestWeight(x, z);
        const farmW = getFarmWeight(x, z);
        const lakeFactor = getLakeDistanceFactor(x, z);
        const riverSample = getRiverSample(x, z);

        const inPark =
          x >= PARK_RECT.minX - 2 &&
          x <= PARK_RECT.maxX + 2 &&
          z >= PARK_RECT.minZ - 2 &&
          z <= PARK_RECT.maxZ + 2;
        const inUrban =
          x > urbanMaskMinX &&
          x < urbanMaskMaxX &&
          z > urbanMaskMinZ &&
          z < urbanMaskMaxZ &&
          y > 2.2 &&
          y < 4.4;
        const inPortApron =
          x > PORT_QUAY_POS.x - 45 &&
          x < URBAN_BOUNDS.minX + 80 &&
          Math.abs(z - PORT_QUAY_POS.z) < 420 &&
          y > 1.8 &&
          y < 5.0;

        const nearCoast = dist > coastR - 140;
        const riverMouthFade = THREE.MathUtils.smoothstep(riverSample.waterY, 0.35, 2.2);

        if (lakeFactor < 1.0 && y < LAKE_WATER_LEVEL + 0.5) {
          tmpColor.copy(cBed);
        } else if (riverSample.inside && y < riverSample.waterY + 0.8) {
          tmpColor.copy(cRiverBank).lerp(cBed, 0.55);
          if (riverMouthFade < 0.99) tmpColor.lerp(cBeachSand, (1 - riverMouthFade) * 0.7);
        } else if (riverSample.dist < riverSample.halfWidth * 1.65 && y < riverSample.waterY + 2.8) {
          const bankT = THREE.MathUtils.clamp((y - riverSample.waterY) / 2.8, 0, 1);
          tmpColor.copy(cRiverBank).lerp(cForestDeep, bankT * 0.72 * riverMouthFade);
          if (riverMouthFade < 0.99) tmpColor.lerp(cBeachSand, 1 - riverMouthFade);
        } else if (beachW > 0.04 && dist > coastR - 1300 && y < 12.5) {
          if (y < 0.4) {
            const subDepth = THREE.MathUtils.clamp(-y / 14.0, 0, 1);
            tmpColor.copy(cBeachSand).multiplyScalar(0.92).lerp(cBed, subDepth * 0.78);
          } else {
            const inlandGreen = THREE.MathUtils.smoothstep(y, 6.2, 12.2) * (1 - beachW * 0.45);
            tmpColor.copy(cBeachSand).lerp(cMeadow, inlandGreen);
          }
        } else if (y < -0.3) {
          tmpColor.copy(cBed);
        } else if (nearCoast && coastBiome === 'port') {
          tmpColor.copy(cSeawallSlate);
        } else if (nearCoast && coastBiome === 'snow') {
          tmpColor.copy(y > 24 ? cSnowBlue : cAlpineRock);
        } else if (nearCoast && coastBiome === 'desert') {
          tmpColor.copy(cMesaRed).lerp(cDesertOchre, 0.35);
        } else if (nearCoast && coastBiome === 'forest') {
          tmpColor.copy(y > 16 ? cBeachSand.clone().lerp(cCliffRock, 0.6) : cBeachSand);
        } else if (snowW > 0.2 && y > 18.0) {
          // Vast snowy plains + steep rocky alpine ridges + bright snow-capped high peaks (200m–342m)
          if (y > 215) {
            const capBlend = THREE.MathUtils.clamp((y - 215) / 55, 0, 1);
            tmpColor.copy(cSnowBlue).lerp(cSnow, 0.45 + capBlend * 0.55);
          } else if (y > 115) {
            const rockBand = Math.sin(x * 0.015 + z * 0.013) * 0.5 + 0.5;
            tmpColor.copy(cSnow).lerp(cAlpineRock, rockBand * 0.42);
          } else {
            const snowPlainMix = THREE.MathUtils.clamp((y - 18.0) / 14.0, 0, 1);
            tmpColor.copy(cSnowBlue).lerp(cSnow, 0.35 + snowPlainMix * 0.65);
          }
        } else if (inPark) {
          tmpColor.copy(cPark);
        } else if (inUrban || inPortApron) {
          tmpColor.copy(cUrban);
        } else if (farmW > 0.32) {
          const inCropPlot =
            x > FARM_REGION.x - 160 &&
            x < FARM_REGION.x + 220 &&
            z > FARM_REGION.z - 160 &&
            z < FARM_REGION.z + 160;
          tmpColor.copy(inCropPlot ? cFarmSoil : cFarmPasture);
          if (farmW < 0.75) {
            tmpColor.lerp(cForestHill, 1 - (farmW - 0.32) / 0.43);
          }
        } else if (desertW > 0.2) {
          const mesaFactor = THREE.MathUtils.clamp((y - 36.0) / 26.0, 0, 1);
          const duneTint = 0.5 + 0.5 * Math.sin(x * 0.009 + z * 0.006);
          tmpColor.copy(cDesertSand).lerp(cDesertOchre, duneTint * 0.65);
          if (mesaFactor > 0.05) {
            const isMesaCap = y > 68.0;
            tmpColor.lerp(isMesaCap ? cMesaTop : cMesaRed, mesaFactor * 0.9);
          }
          if (desertW < 0.6) {
            tmpColor.lerp(cMeadow, 1 - (desertW - 0.2) / 0.4);
          }
        } else if (forestW > 0.18) {
          // Lush Amazonian plains & rolling hills up to 198m (moss, grass strips, warm humus & serapilheira)
          const hillShade = THREE.MathUtils.clamp((y - 12) / 145, 0, 1);
          const warmPatch = 0.5 + 0.5 * Math.sin(x * 0.0042 + Math.cos(z * 0.0036) * 1.4);
          tmpColor.copy(cForestHill).lerp(cForestDeep, hillShade * 0.58 + 0.16);
          if (warmPatch > 0.62) {
            tmpColor.lerp(cRiverBank, (warmPatch - 0.62) * 0.45);
          }
          if (y > 175) tmpColor.lerp(cCliffRock, (y - 175) / 65);
          const fMask =
            THREE.MathUtils.smoothstep(forestW, 0.18, 0.46) *
            (1 - THREE.MathUtils.smoothstep(y, 178, 220) * 0.35);
          forestMasks[i] = fMask;
        } else if (y > 68) {
          tmpColor.copy(cCliffRock).lerp(cForestHill, 0.38);
        } else if (y > 14) {
          tmpColor.copy(cForestHill);
          if (forestW > 0.08 && !inUrban && !inPark && snowW < 0.15 && desertW < 0.15) {
            forestMasks[i] = THREE.MathUtils.smoothstep(forestW, 0.08, 0.25) * 0.58;
          }
        } else if (y < 2.2 && dist > coastR - 260) {
          tmpColor.copy(cBeachSand);
        } else {
          tmpColor.copy(cMeadow);
        }

        // Also blend organic muddy-moss floor gently onto humid INLAND Amazonian riverbanks
        if (
          riverSample.carveFactor > 0.18 &&
          y >= riverSample.waterY + 0.45 &&
          y < riverSample.waterY + 4.8 &&
          forestW > 0.12 &&
          dist < coastR - 220
        ) {
          forestMasks[i] = Math.max(forestMasks[i], 0.68 * riverMouthFade);
        }

        // Global coastal beach-sand shield: prevent ANY green biome/triangle from reaching the shoreline or sea!
        if (!inPortApron && !inUrban && lakeFactor > 1.08 && (!riverSample.inRiver || riverSample.waterY < 1.2)) {
          if (y < 1.2) {
            const subDepth = THREE.MathUtils.clamp((-y - 0.1) / 13.0, 0, 1);
            tmpColor.copy(cBeachSand).lerp(cBed, subDepth * 0.85);
          } else if (dist > coastR - 260 && y < 7.2 && !(coastBiome === 'snow' && y > 6.5)) {
            const shoreElevT = THREE.MathUtils.smoothstep(y, 3.6, 7.2);
            const shoreDistT = THREE.MathUtils.smoothstep(coastR - dist, 120, 260);
            const inlandT = Math.max(shoreElevT, shoreDistT * THREE.MathUtils.smoothstep(y, 2.0, 5.2));
            const sandWeight = 1 - inlandT;
            if (sandWeight > 0.001) {
              tmpColor.lerp(cBeachSand, sandWeight);
            }
          }
        }

        // Keep coastal strip, beach sand & ocean seabed 100% free of forest floor moss
        if (y < 4.8 || dist > coastR - 210 || (beachW > 0.04 && y < 9.5)) {
          forestMasks[i] = 0;
        }

        const jitter = Math.sin(x * 0.05) * Math.cos(z * 0.055) * 0.024;
        colors[i * 3] = THREE.MathUtils.clamp(tmpColor.r + jitter, 0, 1);
        colors[i * 3 + 1] = THREE.MathUtils.clamp(tmpColor.g + jitter, 0, 1);
        colors[i * 3 + 2] = THREE.MathUtils.clamp(tmpColor.b + jitter, 0, 1);
      }

      if (maxChunkY < -2.5) {
        chunkGeo.dispose();
        continue;
      }

      chunkGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      chunkGeo.setAttribute('aForestMask', new THREE.BufferAttribute(forestMasks, 1));
      chunkGeo.computeVertexNormals();
      chunkGeo.computeBoundingBox();
      chunkGeo.computeBoundingSphere();
      trackGeo(chunkGeo);

      const chunkMesh = new THREE.Mesh(chunkGeo, terrainMat);
      chunkMesh.position.set(cx, 0, cz);
      chunkMesh.receiveShadow = false;
      chunkMesh.castShadow = false;
      chunkMesh.frustumCulled = true;
      root.add(chunkMesh);
      terrainChunks.add(chunkMesh);
    }
  }

  // === 2. LIGHTWEIGHT INFINITE WORLD-LOCKED DEPTH-GRADED OCEAN (1 Draw Call, Follows Player X/Z) ===
  // Bake lightweight 512x512 bathymetry/shore lookup texture once (~46.8m/texel, bilinear filtered)
  const coastTexSize = 512;
  const coastTexBytes = new Uint8Array(coastTexSize * coastTexSize * 4);
  for (let tz = 0; tz < coastTexSize; tz++) {
    const wz = ((tz + 0.5) / coastTexSize - 0.5) * terrainTotalSpan;
    for (let tx = 0; tx < coastTexSize; tx++) {
      const wx = ((tx + 0.5) / coastTexSize - 0.5) * terrainTotalSpan;
      const th = getTerrainHeight(wx, wz);
      const bw = getBeachSectorWeight(Math.atan2(wz, wx));
      const idx = (tz * coastTexSize + tx) * 4;
      coastTexBytes[idx] = Math.round(THREE.MathUtils.clamp((th + 16.0) / 32.0, 0, 1) * 255);
      coastTexBytes[idx + 1] = Math.round(THREE.MathUtils.clamp(bw, 0, 1) * 255);
      coastTexBytes[idx + 2] = 255;
      coastTexBytes[idx + 3] = 255;
    }
  }
  const coastDataTex = trackTex(
    new THREE.DataTexture(coastTexBytes, coastTexSize, coastTexSize, THREE.RGBAFormat)
  );
  coastDataTex.colorSpace = THREE.NoColorSpace;
  coastDataTex.magFilter = THREE.LinearFilter;
  coastDataTex.minFilter = THREE.LinearFilter;
  coastDataTex.wrapS = THREE.ClampToEdgeWrapping;
  coastDataTex.wrapT = THREE.ClampToEdgeWrapping;
  coastDataTex.generateMipmaps = false;
  coastDataTex.needsUpdate = true;

  const oceanUniforms = {
    uTime: { value: 0 },
    uWaveAmp: { value: 1.0 },
    uSunDir: { value: new THREE.Vector3(0.5, 0.72, 0.48).normalize() },
    uSunGlintStrength: { value: 1.0 },
    uSunGlintColor: { value: new THREE.Color(0xfff5e0) },
    uCoastDataTex: { value: coastDataTex },
    uOceanMapSpan: { value: terrainTotalSpan },
  };
  const oceanSpan = 96000;
  const oceanSegs = 104;
  const oceanSnap = oceanSpan / oceanSegs;
  const oceanGeo = trackGeo(new THREE.PlaneGeometry(oceanSpan, oceanSpan, oceanSegs, oceanSegs));
  oceanGeo.rotateX(-Math.PI / 2);

  const oceanMat = trackMat(
    new THREE.MeshLambertMaterial({
      color: 0x0b8ec9,
      flatShading: false,
      transparent: true,
      depthWrite: true,
    })
  );
  oceanMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = oceanUniforms.uTime;
    shader.uniforms.uWaveAmp = oceanUniforms.uWaveAmp;
    shader.uniforms.uSunDir = oceanUniforms.uSunDir;
    shader.uniforms.uSunGlintStrength = oceanUniforms.uSunGlintStrength;
    shader.uniforms.uSunGlintColor = oceanUniforms.uSunGlintColor;
    shader.uniforms.uCoastDataTex = oceanUniforms.uCoastDataTex;
    shader.uniforms.uOceanMapSpan = oceanUniforms.uOceanMapSpan;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      `#include <common>
      uniform float uTime;
      uniform float uWaveAmp;
      uniform sampler2D uCoastDataTex;
      uniform float uOceanMapSpan;
      varying vec3 vOceanWorldPos;`
    );
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      vec3 wPos0 = (modelMatrix * vec4(position, 1.0)).xyz;
      vec2 coastUV0 = wPos0.xz / uOceanMapSpan + 0.5;
      float inBounds0 = step(0.002, coastUV0.x) * step(coastUV0.x, 0.998) * step(0.002, coastUV0.y) * step(coastUV0.y, 0.998);
      float terrainY0 = mix(-16.0, texture2D(uCoastDataTex, clamp(coastUV0, 0.001, 0.999)).r * 32.0 - 16.0, inBounds0);
      float shoreDamp = smoothstep(2.2, 11.0, max(0.0, -terrainY0));
      float waveSpeed = 1.0 + (uWaveAmp - 1.0) * 0.85;
      float t = uTime * waveSpeed;
      float w1 = sin(wPos0.x * 0.022 + t * 1.25) * cos(wPos0.z * 0.019 + t * 0.95);
      float w2 = sin((wPos0.x - wPos0.z) * 0.015 - t * 0.92);
      float w3 = cos((wPos0.x + wPos0.z) * 0.038 + t * 1.85) * 0.44;
      transformed.y += (w1 * 0.48 + w2 * 0.32 + w3 * 0.22) * uWaveAmp * shoreDamp + 0.04 * (1.0 - shoreDamp) * step(terrainY0, 0.15);
      vOceanWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `#include <common>
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform float uSunGlintStrength;
      uniform vec3 uSunGlintColor;
      uniform sampler2D uCoastDataTex;
      uniform float uOceanMapSpan;
      varying vec3 vOceanWorldPos;`
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      vec2 coastUV = vOceanWorldPos.xz / uOceanMapSpan + 0.5;
      float inBounds = step(0.002, coastUV.x) * step(coastUV.x, 0.998) * step(0.002, coastUV.y) * step(coastUV.y, 0.998);
      vec4 coastInfo = texture2D(uCoastDataTex, clamp(coastUV, 0.001, 0.999));
      float terrainY = mix(-16.0, coastInfo.r * 32.0 - 16.0, inBounds);
      float beachW = coastInfo.g * inBounds;
      float waterDepth = max(0.0, -terrainY);
      float shoreAlpha = smoothstep(0.02, 0.52, -terrainY);
      if (shoreAlpha <= 0.004) discard;

      // Smooth continuous turquoise-to-deep-blue bathymetric gradient (zero green stripes!)
      float shallowTurquoise = 1.0 - smoothstep(0.15, 5.8, waterDepth);
      float coastalAzure = 1.0 - smoothstep(3.2, 13.5, waterDepth);
      vec3 deepOceanCol = diffuseColor.rgb * vec3(0.62, 0.82, 1.08);
      vec3 midAzureCol = diffuseColor.rgb * vec3(0.92, 1.12, 1.16);
      vec3 shallowCrystalCol = diffuseColor.rgb * vec3(1.06, 1.32, 1.42) + vec3(0.03, 0.12, 0.16) * clamp(diffuseColor.b * 1.4, 0.0, 1.0);
      vec3 oceanGrad = mix(deepOceanCol, midAzureCol, coastalAzure);
      oceanGrad = mix(oceanGrad, shallowCrystalCol, shallowTurquoise * (0.45 + beachW * 0.55));

      // Organic animated shoreline surf lapping gently at the water edge
      float surfWave = 0.5 + 0.5 * sin(vOceanWorldPos.x * 0.045 + vOceanWorldPos.z * 0.038 - uTime * 2.1);
      float surfBand = smoothstep(0.02, 0.18, waterDepth) * (1.0 - smoothstep(0.22, 0.72 + surfWave * 0.35, waterDepth));
      float surfStrength = surfBand * (0.24 + beachW * 0.42) * (0.65 + 0.35 * surfWave);
      vec3 foamTint = mix(diffuseColor.rgb * 1.35 + vec3(0.25), vec3(0.88, 0.97, 1.0), 0.72);
      diffuseColor.rgb = mix(oceanGrad, foamTint, clamp(surfStrength, 0.0, 0.72));
      float waterClarity = mix(0.68, 0.94, smoothstep(0.6, 8.5, waterDepth));
      diffuseColor.a = shoreAlpha * waterClarity;`
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `if (uSunGlintStrength > 0.01) {
        vec2 cUVg = vOceanWorldPos.xz / uOceanMapSpan + 0.5;
        float inBg = step(0.002, cUVg.x) * step(cUVg.x, 0.998) * step(0.002, cUVg.y) * step(cUVg.y, 0.998);
        float tYg = mix(-16.0, texture2D(uCoastDataTex, clamp(cUVg, 0.001, 0.999)).r * 32.0 - 16.0, inBg);
        float glintMask = smoothstep(0.05, 1.4, max(0.0, -tYg));
        vec3 viewDirW = normalize(cameraPosition - vOceanWorldPos);
        float nx = cos(vOceanWorldPos.x * 0.13 + uTime * 1.85) * 0.095 + sin((vOceanWorldPos.x - vOceanWorldPos.z) * 0.26 - uTime * 2.35) * 0.06;
        float nz = sin(vOceanWorldPos.z * 0.15 - uTime * 1.6) * 0.095 + cos((vOceanWorldPos.x + vOceanWorldPos.z) * 0.22 + uTime * 2.05) * 0.06;
        vec3 waveN = normalize(vec3(nx, 1.0, nz));
        vec3 sunL = normalize(uSunDir);
        vec3 halfV = normalize(sunL + viewDirW);
        float ndh = max(dot(waveN, halfV), 0.0);
        float fresnel = pow(1.0 - max(dot(waveN, viewDirW), 0.0), 3.0);
        float tightGlint = pow(ndh, 175.0) * 2.4;
        float broadGlint = pow(ndh, 26.0) * 0.36;
        float shimmer = 0.72 + 0.28 * sin(vOceanWorldPos.x * 0.34 + vOceanWorldPos.z * 0.28 + uTime * 4.1);
        outgoingLight += uSunGlintColor * (tightGlint * shimmer + broadGlint) * (0.48 + fresnel * 0.85) * uSunGlintStrength * glintMask;
      }
      #include <opaque_fragment>`
    );
  };
  oceanMat.customProgramCacheKey = () => 'continental-ocean-depth-v2';

  const oceanMesh = new THREE.Mesh(oceanGeo, oceanMat);
  oceanMesh.position.y = OCEAN_LEVEL;
  oceanMesh.renderOrder = -1;
  oceanMesh.receiveShadow = false;
  oceanMesh.castShadow = false;
  oceanMesh.frustumCulled = false;
  root.add(oceanMesh);

  // Material reused for interior reservoir lake foam ring
  const shorelineFoamMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xe6f7ff,
      transparent: true,
      opacity: 0.4,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );

  // === 3. ANIMATED INTERIOR RESERVOIR LAKE (Eastern Forest Highlands, 360° Closed Basin) ===
  const lakeRings = 9;
  const lakeSectors = 60;
  const lakeVertCount = 1 + lakeRings * lakeSectors;
  const lakePosArr = new Float32Array(lakeVertCount * 3);
  const lakeIndices: number[] = [];

  lakePosArr[0] = 0;
  lakePosArr[1] = 0;
  lakePosArr[2] = 0;

  for (let r = 1; r <= lakeRings; r++) {
    const frac = (r / lakeRings) * 1.04;
    for (let s = 0; s < lakeSectors; s++) {
      const ang = (s / lakeSectors) * Math.PI * 2;
      const wobbleScale = getLakeWobble(ang) * frac;
      const idx = 1 + (r - 1) * lakeSectors + s;
      lakePosArr[idx * 3] = Math.cos(ang) * LAKE_RADIUS_X * wobbleScale;
      lakePosArr[idx * 3 + 1] = 0;
      lakePosArr[idx * 3 + 2] = Math.sin(ang) * LAKE_RADIUS_Z * wobbleScale;
    }
  }
  for (let s = 0; s < lakeSectors; s++) {
    const next = (s + 1) % lakeSectors;
    lakeIndices.push(0, 1 + next, 1 + s);
  }
  for (let r = 1; r < lakeRings; r++) {
    const ringA = 1 + (r - 1) * lakeSectors;
    const ringB = 1 + r * lakeSectors;
    for (let s = 0; s < lakeSectors; s++) {
      const next = (s + 1) % lakeSectors;
      const a0 = ringA + s;
      const a1 = ringA + next;
      const b0 = ringB + s;
      const b1 = ringB + next;
      lakeIndices.push(a0, a1, b1, a0, b1, b0);
    }
  }
  const lakeGeo = trackGeo(new THREE.BufferGeometry());
  lakeGeo.setAttribute('position', new THREE.BufferAttribute(lakePosArr, 3));
  lakeGeo.setIndex(lakeIndices);
  lakeGeo.computeVertexNormals();

  const lakeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x16a8bf,
      roughness: 0.08,
      metalness: 0.22,
      flatShading: true,
      transparent: true,
      opacity: 0.76,
    })
  );
  lakeMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = oceanUniforms.uTime;
    shader.uniforms.uWaveAmp = oceanUniforms.uWaveAmp;
    shader.uniforms.uSunDir = oceanUniforms.uSunDir;
    shader.uniforms.uSunGlintStrength = oceanUniforms.uSunGlintStrength;
    shader.uniforms.uSunGlintColor = oceanUniforms.uSunGlintColor;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      `#include <common>
      uniform float uTime;
      uniform float uWaveAmp;
      varying vec3 vLakeWorldPos;`
    );
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      float nr = length(vec2(position.x / ${LAKE_RADIUS_X.toFixed(1)}, position.z / ${LAKE_RADIUS_Z.toFixed(1)}));
      float damp = clamp(1.0 - smoothstep(0.75, 0.96, nr), 0.0, 1.0);
      float lakeSpeed = 1.0 + (uWaveAmp - 1.0) * 0.72;
      float lt = uTime * lakeSpeed;
      float ripple = sin(position.x * 0.09 + lt * 2.0) * cos(position.z * 0.10 - lt * 1.55)
        + sin((position.x + position.z) * 0.13 + lt * 2.5) * 0.35;
      transformed.y += ripple * 0.23 * damp * uWaveAmp;
      vLakeWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `#include <common>
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform float uSunGlintStrength;
      uniform vec3 uSunGlintColor;
      varying vec3 vLakeWorldPos;`
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `if (uSunGlintStrength > 0.01) {
        vec3 viewDirW = normalize(cameraPosition - vLakeWorldPos);
        float nx = cos(vLakeWorldPos.x * 0.22 + uTime * 1.9) * 0.075;
        float nz = sin(vLakeWorldPos.z * 0.24 - uTime * 1.7) * 0.075;
        vec3 waveN = normalize(vec3(nx, 1.0, nz));
        vec3 sunL = normalize(uSunDir);
        vec3 halfV = normalize(sunL + viewDirW);
        float ndh = max(dot(waveN, halfV), 0.0);
        outgoingLight += uSunGlintColor * (pow(ndh, 160.0) * 1.85 + pow(ndh, 28.0) * 0.25) * uSunGlintStrength;
      }
      #include <opaque_fragment>`
    );
  };
  const lakeMesh = new THREE.Mesh(lakeGeo, lakeMat);
  lakeMesh.position.set(LAKE_CENTER_X, LAKE_WATER_LEVEL, LAKE_CENTER_Z);
  lakeMesh.receiveShadow = true;
  root.add(lakeMesh);

  // Subtle reservoir shoreline foam edge
  const lakeFoamPositions = new Float32Array((lakeSectors + 1) * 2 * 3);
  const lakeFoamIndices: number[] = [];
  for (let s = 0; s <= lakeSectors; s++) {
    const ang = ((s % lakeSectors) / lakeSectors) * Math.PI * 2;
    const w = getLakeWobble(ang);
    const cosA = Math.cos(ang);
    const sinA = Math.sin(ang);
    const v0 = s * 2;
    const v1 = v0 + 1;
    lakeFoamPositions[v0 * 3] = cosA * LAKE_RADIUS_X * w * 0.94;
    lakeFoamPositions[v0 * 3 + 1] = 0;
    lakeFoamPositions[v0 * 3 + 2] = sinA * LAKE_RADIUS_Z * w * 0.94;
    lakeFoamPositions[v1 * 3] = cosA * LAKE_RADIUS_X * w * 0.995;
    lakeFoamPositions[v1 * 3 + 1] = 0;
    lakeFoamPositions[v1 * 3 + 2] = sinA * LAKE_RADIUS_Z * w * 0.995;
    if (s < lakeSectors) {
      lakeFoamIndices.push(v0, v1, v0 + 2, v1, v1 + 2, v0 + 2);
    }
  }
  const lakeFoamGeo = trackGeo(new THREE.BufferGeometry());
  lakeFoamGeo.setAttribute('position', new THREE.BufferAttribute(lakeFoamPositions, 3));
  lakeFoamGeo.setIndex(lakeFoamIndices);
  const lakeFoamMesh = new THREE.Mesh(lakeFoamGeo, shorelineFoamMat);
  lakeFoamMesh.position.set(LAKE_CENTER_X, LAKE_WATER_LEVEL + 0.08, LAKE_CENTER_Z);
  root.add(lakeFoamMesh);

  // === 3A. TWO LIVING SINUOUS AMAZONIAN RIVERS + WET HUMUS/MOSS BANK SKIRTS ===
  const riverReflectUniform = { value: 1.0 };
  const riverMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x1b4736,
      roughness: 0.11,
      metalness: 0.15,
      flatShading: false,
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: true,
    })
  );
  riverMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = oceanUniforms.uTime;
    shader.uniforms.uSunDir = oceanUniforms.uSunDir;
    shader.uniforms.uSunGlintStrength = oceanUniforms.uSunGlintStrength;
    shader.uniforms.uSunGlintColor = oceanUniforms.uSunGlintColor;
    shader.uniforms.uRiverReflect = riverReflectUniform;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      `#include <common>
      varying vec3 vRiverWorldPos;
      varying vec2 vRiverUV;`
    );
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      vRiverUV = uv;
      vRiverWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `#include <common>
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform float uSunGlintStrength;
      uniform vec3 uSunGlintColor;
      uniform float uRiverReflect;
      varying vec3 vRiverWorldPos;
      varying vec2 vRiverUV;`
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      float bankDist = abs(vRiverUV.x);
      float shallowEdge = smoothstep(0.42, 0.96, bankDist);
      float flowPattern = sin(vRiverUV.y * 0.065 - uTime * 2.1 + vRiverUV.x * 2.5) * 0.5 + 0.5;
      float eddyPattern = cos(vRiverUV.y * 0.14 - uTime * 3.1 - vRiverUV.x * 4.2) * 0.5 + 0.5;
      vec3 deepChannelCol = diffuseColor.rgb * (0.82 + 0.14 * flowPattern);
      vec3 bankShallowCol = diffuseColor.rgb * vec3(1.22, 1.08, 0.72);
      diffuseColor.rgb = mix(deepChannelCol, bankShallowCol, shallowEdge * 0.62);
      diffuseColor.rgb *= (0.94 + 0.10 * eddyPattern);
      float estuaryFade = smoothstep(-0.02, 0.28, vRiverWorldPos.y);
      diffuseColor.a = (1.0 - smoothstep(0.84, 1.0, bankDist)) * estuaryFade * 0.78;`
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `{
        vec3 viewDirW = normalize(cameraPosition - vRiverWorldPos);
        float flow = uTime * 3.8;
        float ripplePhase = vRiverUV.y * 0.24 - flow;
        float nx = cos(ripplePhase + vRiverUV.x * 3.6) * 0.075 + sin(vRiverWorldPos.x * 0.26 - flow * 0.7) * 0.045;
        float nz = sin(ripplePhase * 1.15 - vRiverUV.x * 2.9) * 0.075 + cos(vRiverWorldPos.z * 0.24 - flow * 0.65) * 0.045;
        vec3 waveN = normalize(vec3(nx, 1.0, nz));
        float fresnel = pow(1.0 - max(dot(waveN, viewDirW), 0.0), 3.2);
        float edgeMask = smoothstep(0.35, 0.95, abs(vRiverUV.x));
        vec3 skyCanopyTint = mix(vec3(0.11, 0.24, 0.30), vec3(0.06, 0.19, 0.07), edgeMask);
        outgoingLight = mix(outgoingLight, skyCanopyTint, clamp(fresnel * 0.58 * uRiverReflect, 0.0, 0.48));
        if (uSunGlintStrength > 0.01) {
          vec3 halfV = normalize(normalize(uSunDir) + viewDirW);
          float ndh = max(dot(waveN, halfV), 0.0);
          float bankFade = 1.0 - smoothstep(0.72, 0.98, abs(vRiverUV.x));
          outgoingLight += uSunGlintColor * (pow(ndh, 130.0) * 1.65 + pow(ndh, 22.0) * 0.22) * uSunGlintStrength * bankFade;
        }
      }
      #include <opaque_fragment>`
    );
  };
  riverMat.customProgramCacheKey = () => 'amazon-living-river-v1';

  const mergedRiverGeos: THREE.BufferGeometry[] = [];
  const mergedRiverBankGeos: THREE.BufferGeometry[] = [];
  const bankMudColor = new THREE.Color(0x2d2217);
  const bankMossColor = new THREE.Color(0x2a4820);

  for (const river of FOREST_RIVERS) {
    // Subdivide points smoothly (~22m spacing) so meanders and banks flow naturally
    const densePts: Array<{ x: number; z: number; waterY: number }> = [];
    for (let i = 0; i < river.points.length - 1; i++) {
      const a = river.points[i];
      const b = river.points[i + 1];
      const segLen = Math.hypot(b.x - a.x, b.z - a.z);
      const sub = Math.max(1, Math.ceil(segLen / 22));
      for (let s = 0; s < sub; s++) {
        const t = s / sub;
        densePts.push({
          x: a.x + (b.x - a.x) * t,
          z: a.z + (b.z - a.z) * t,
          waterY: a.waterY + (b.waterY - a.waterY) * t,
        });
      }
    }
    densePts.push(river.points[river.points.length - 1]);

    const baseHalfW = river.width * 0.56;
    const rPos = new Float32Array(densePts.length * 2 * 3);
    const rUV = new Float32Array(densePts.length * 2 * 2);
    const rIndices: number[] = [];

    // Riverbank transition skirt (3 verts per side per step: under-water bed -> bank lip -> outer terrain blend)
    const bPos = new Float32Array(densePts.length * 6 * 3);
    const bCol = new Float32Array(densePts.length * 6 * 3);
    const bIndices: number[] = [];

    let cumLen = 0;
    for (let i = 0; i < densePts.length; i++) {
      if (i > 0) {
        cumLen += Math.hypot(densePts[i].x - densePts[i - 1].x, densePts[i].z - densePts[i - 1].z);
      }
      const prev = densePts[Math.max(0, i - 1)];
      const next = densePts[Math.min(densePts.length - 1, i + 1)];
      let tx = next.x - prev.x;
      let tz = next.z - prev.z;
      const tLen = Math.hypot(tx, tz) || 1;
      tx /= tLen;
      tz /= tLen;
      const nx = -tz;
      const nz = tx;

      const prog = i / Math.max(1, densePts.length - 1);
      const halfW = baseHalfW * (0.90 + 0.10 * Math.sin(cumLen * 0.012) + 0.24 * THREE.MathUtils.smoothstep(prog, 0.72, 1.0));

      const v0 = i * 2;
      const v1 = v0 + 1;
      const lx = densePts[i].x - nx * halfW;
      const lz = densePts[i].z - nz * halfW;
      const rx = densePts[i].x + nx * halfW;
      const rz = densePts[i].z + nz * halfW;

      rPos[v0 * 3] = lx;
      rPos[v0 * 3 + 1] = densePts[i].waterY;
      rPos[v0 * 3 + 2] = lz;
      rPos[v1 * 3] = rx;
      rPos[v1 * 3 + 1] = densePts[i].waterY;
      rPos[v1 * 3 + 2] = rz;

      rUV[v0 * 2] = -1;
      rUV[v0 * 2 + 1] = cumLen;
      rUV[v1 * 2] = 1;
      rUV[v1 * 2 + 1] = cumLen;

      if (i < densePts.length - 1) {
        rIndices.push(v0, v1, v0 + 2, v1, v1 + 2, v0 + 2);
      }

      // Build left (-1) and right (+1) organic wet mud-to-moss bank skirts
      for (let side = 0; side < 2; side++) {
        const sgn = side === 0 ? -1 : 1;
        const innerR = halfW * 0.78;
        const lipR = halfW * 1.12;
        const outerR = halfW * 1.88;

        const ix = densePts[i].x + nx * sgn * innerR;
        const iz = densePts[i].z + nz * sgn * innerR;
        const px = densePts[i].x + nx * sgn * lipR;
        const pz = densePts[i].z + nz * sgn * lipR;
        const ox = densePts[i].x + nx * sgn * outerR;
        const oz = densePts[i].z + nz * sgn * outerR;

        const mouthSandT = 1 - THREE.MathUtils.smoothstep(densePts[i].waterY, 0.25, 1.8);
        const estuarySink = (1 - THREE.MathUtils.smoothstep(densePts[i].waterY, 0.15, 0.85)) * 1.25;
        const iy = densePts[i].waterY - 2.3;
        const py = Math.max(densePts[i].waterY + 0.35, getTerrainHeight(px, pz) + 0.10) - estuarySink;
        const oy = getTerrainHeight(ox, oz) - 0.18 - estuarySink;

        const baseIdx = i * 6 + side * 3;
        bPos[baseIdx * 3] = ix;
        bPos[baseIdx * 3 + 1] = iy;
        bPos[baseIdx * 3 + 2] = iz;
        bPos[(baseIdx + 1) * 3] = px;
        bPos[(baseIdx + 1) * 3 + 1] = py;
        bPos[(baseIdx + 1) * 3 + 2] = pz;
        bPos[(baseIdx + 2) * 3] = ox;
        bPos[(baseIdx + 2) * 3 + 1] = oy;
        bPos[(baseIdx + 2) * 3 + 2] = oz;

        const lipRCol = THREE.MathUtils.lerp(bankMudColor.r, cBeachSand.r, mouthSandT);
        const lipGCol = THREE.MathUtils.lerp(bankMudColor.g, cBeachSand.g, mouthSandT);
        const lipBCol = THREE.MathUtils.lerp(bankMudColor.b, cBeachSand.b, mouthSandT);
        const outRCol = THREE.MathUtils.lerp(bankMossColor.r, cBeachSand.r, mouthSandT);
        const outGCol = THREE.MathUtils.lerp(bankMossColor.g, cBeachSand.g, mouthSandT);
        const outBCol = THREE.MathUtils.lerp(bankMossColor.b, cBeachSand.b, mouthSandT);

        bCol[baseIdx * 3] = lipRCol * 0.75;
        bCol[baseIdx * 3 + 1] = lipGCol * 0.75;
        bCol[baseIdx * 3 + 2] = lipBCol * 0.75;
        bCol[(baseIdx + 1) * 3] = lipRCol;
        bCol[(baseIdx + 1) * 3 + 1] = lipGCol;
        bCol[(baseIdx + 1) * 3 + 2] = lipBCol;
        bCol[(baseIdx + 2) * 3] = outRCol;
        bCol[(baseIdx + 2) * 3 + 1] = outGCol;
        bCol[(baseIdx + 2) * 3 + 2] = outBCol;

        if (i < densePts.length - 1) {
          const nextBase = (i + 1) * 6 + side * 3;
          if (side === 0) {
            bIndices.push(
              baseIdx, nextBase, baseIdx + 1,
              baseIdx + 1, nextBase, nextBase + 1,
              baseIdx + 1, nextBase + 1, baseIdx + 2,
              baseIdx + 2, nextBase + 1, nextBase + 2
            );
          } else {
            bIndices.push(
              baseIdx, baseIdx + 1, nextBase,
              baseIdx + 1, nextBase + 1, nextBase,
              baseIdx + 1, baseIdx + 2, nextBase + 1,
              baseIdx + 2, nextBase + 2, nextBase + 1
            );
          }
        }
      }
    }
    const riverGeo = new THREE.BufferGeometry();
    riverGeo.setAttribute('position', new THREE.BufferAttribute(rPos, 3));
    riverGeo.setAttribute('uv', new THREE.BufferAttribute(rUV, 2));
    riverGeo.setIndex(rIndices);
    riverGeo.computeVertexNormals();
    mergedRiverGeos.push(riverGeo);

    const bankGeo = new THREE.BufferGeometry();
    bankGeo.setAttribute('position', new THREE.BufferAttribute(bPos, 3));
    bankGeo.setAttribute('color', new THREE.BufferAttribute(bCol, 3));
    bankGeo.setIndex(bIndices);
    bankGeo.computeVertexNormals();
    mergedRiverBankGeos.push(bankGeo);
  }
  const allRiversGeo = mergeNormalizedGeos(mergedRiverGeos);
  let riverMesh: THREE.Mesh | null = null;
  if (allRiversGeo) {
    riverMesh = new THREE.Mesh(allRiversGeo, riverMat);
    riverMesh.renderOrder = -1;
    riverMesh.receiveShadow = false;
    riverMesh.castShadow = false;
    root.add(riverMesh);
  }
  const allRiverBanksGeo = mergeNormalizedGeos(mergedRiverBankGeos, true);
  let riverBankMesh: THREE.Mesh | null = null;
  if (allRiverBanksGeo) {
    const riverBankMat = trackMat(
      new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true, flatShading: false })
    );
    riverBankMesh = new THREE.Mesh(allRiverBanksGeo, riverBankMat);
    riverBankMesh.receiveShadow = false;
    riverBankMesh.castShadow = false;
    root.add(riverBankMesh);
  }

  // Shared Architectural Materials (lightweight MeshLambertMaterial for maximum GPU FPS)
  const vertexColorLambertMat = trackMat(
    new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true })
  );
  const concreteMat = trackMat(new THREE.MeshLambertMaterial({ color: 0x9aa8b8 }));
  const darkConcreteMat = trackMat(new THREE.MeshLambertMaterial({ color: 0x4f5d6e }));
  const foamMat = trackMat(new THREE.MeshLambertMaterial({ color: 0xcbe9f8 }));
  const timberMat = trackMat(new THREE.MeshLambertMaterial({ color: 0x723e1d }));
  const warmTimberMat = trackMat(new THREE.MeshLambertMaterial({ color: 0x99653a }));
  const sandstoneMat = trackMat(new THREE.MeshLambertMaterial({ color: 0xb5673b }));
  const chaletWindowMat = trackMat(
    new THREE.MeshLambertMaterial({
      color: 0x1e293b,
      emissive: 0xffc864,
      emissiveIntensity: 0,
    })
  );
  nightWindowMats.push(chaletWindowMat);

  // Concrete Dam anchored deeply into the south-western embankment of the eastern reservoir
  const damGroup = new THREE.Group();
  damGroup.position.set(DAM_X, 0, DAM_Z);
  damGroup.rotation.y = DAM_ROTATION_Y;

  const damWall = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(46, 23.0, 10.2)), concreteMat);
  damWall.position.set(0, 10.5, 0);
  damWall.castShadow = true;
  damWall.receiveShadow = true;
  damGroup.add(damWall);
  raycastTargets.push(damWall);

  for (let i = -2; i <= 2; i++) {
    const buttress = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(2.9, 21.5, 7.8)),
      darkConcreteMat
    );
    buttress.position.set(i * 8.6, 9.8, 5.6);
    buttress.rotation.x = -0.24;
    buttress.castShadow = true;
    damGroup.add(buttress);
  }

  for (const sx of [-4.4, 4.4]) {
    const chute = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(5.8, 18.4, 1.4)), foamMat);
    chute.position.set(sx, 10.8, 6.4);
    chute.rotation.x = -0.32;
    damGroup.add(chute);
  }

  const damRoad = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(48, 0.9, 11.2)), darkConcreteMat);
  damRoad.position.set(0, 22.05, 0);
  damRoad.receiveShadow = true;
  damGroup.add(damRoad);

  for (const pz of [-5.3, 5.3]) {
    const parapet = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(48, 1.05, 0.55)), concreteMat);
    parapet.position.set(0, 22.95, pz);
    damGroup.add(parapet);
  }
  root.add(damGroup);

  // Helper to register blinking night-landing perimeter beacons into 2 InstancedMeshes (instead of 112+ draw calls)
  const beaconBulbGeo = trackGeo(new THREE.BoxGeometry(0.68, 0.58, 0.68));
  const addHelipadPerimeterLights = (
    parent: THREE.Object3D,
    localX: number,
    localY: number,
    localZ: number,
    halfSpan: number
  ) => {
    const baseX = parent.position.x + localX;
    const baseY = parent.position.y + localY;
    const baseZ = parent.position.z + localZ;
    const positions = [
      [-halfSpan, -halfSpan],
      [halfSpan, -halfSpan],
      [halfSpan, halfSpan],
      [-halfSpan, halfSpan],
      [0, -halfSpan],
      [0, halfSpan],
      [-halfSpan, 0],
      [halfSpan, 0],
    ];
    positions.forEach(([ox, oz], idx) => {
      const target = idx % 2 === 0 ? padBeaconCoordsA : padBeaconCoordsB;
      target.push({ x: baseX + ox, y: baseY, z: baseZ + oz });
    });
  };

  // === 3B. 2x EXPANDED WEST HARBOR SEAWALL & CONTAINER PORT (CONSOLIDATED INTO 2 STATIC + 4 SHIP DRAW CALLS!) ===
  const portGroup = new THREE.Group();
  const bobbingVessels: Array<{ group: THREE.Object3D; baseY: number; phase: number; amp: number }> = [];

  const skyRedBeaconMat = trackMat(
    new THREE.MeshLambertMaterial({
      color: 0xff2a2a,
      emissive: 0xff1e1e,
      emissiveIntensity: 1.4,
    })
  );
  const craneRedMat = trackMat(new THREE.MeshLambertMaterial({ color: 0xc2382c }));
  const shipBridgeMat = trackMat(new THREE.MeshLambertMaterial({ color: 0xf1f5f9 }));

  // Merge ALL static Port structures (40 seawall blocks + quay slab + yellow edge + 2 warehouses + 6 gantry cranes)
  // into ONE single vertex-colored MeshLambertMaterial draw call!
  const portStaticGeos: THREE.BufferGeometry[] = [];
  const seawallSteps = 40;
  const seawallStartAng = 2.58;
  const seawallEndAng = Math.PI * 2 - 2.48; // wraps through PI cleanly
  for (let i = 0; i < seawallSteps; i++) {
    const a0 = THREE.MathUtils.lerp(seawallStartAng, seawallEndAng, i / seawallSteps);
    const a1 = THREE.MathUtils.lerp(seawallStartAng, seawallEndAng, (i + 1) / seawallSteps);
    const r0 = getIslandCoastRadius(a0) - 7;
    const r1 = getIslandCoastRadius(a1) - 7;
    const x0 = Math.cos(a0) * r0;
    const z0 = Math.sin(a0) * r0;
    const x1 = Math.cos(a1) * r1;
    const z1 = Math.sin(a1) * r1;
    const len = Math.hypot(x1 - x0, z1 - z0) + 2.4;
    pushTransformedGeo(
      portStaticGeos,
      new THREE.BoxGeometry(len, 5.6, 8.2),
      (x0 + x1) * 0.5,
      1.2,
      (z0 + z1) * 0.5,
      0,
      -Math.atan2(z1 - z0, x1 - x0),
      0,
      1,
      1,
      1,
      0x9aa8b8
    );
  }

  // Main Concrete Port Quay Slab + Yellow Safety Edge
  pushTransformedGeo(
    portStaticGeos,
    new THREE.BoxGeometry(126, 5.4, 430),
    PORT_QUAY_POS.x + 28,
    PORT_QUAY_POS.dockY - 2.7,
    PORT_QUAY_POS.z,
    0,
    0,
    0,
    1,
    1,
    1,
    0x4f5d6e
  );
  pushTransformedGeo(
    portStaticGeos,
    new THREE.BoxGeometry(2.6, 0.72, 430),
    PORT_QUAY_POS.x - 34,
    PORT_QUAY_POS.dockY + 0.15,
    PORT_QUAY_POS.z,
    0,
    0,
    0,
    1,
    1,
    1,
    0xeab308
  );

  // Two Large Port Logistics Warehouses (North & South Terminal, relative to PORT_QUAY_POS)
  for (const wz of [-145, 145]) {
    pushTransformedGeo(
      portStaticGeos,
      new THREE.BoxGeometry(44, 12.5, 80),
      PORT_QUAY_POS.x + 124,
      PORT_QUAY_POS.dockY + 6.25,
      PORT_QUAY_POS.z + wz,
      0,
      0,
      0,
      1,
      1,
      1,
      0x7a8a9c
    );
  }

  // Six Tall Red/White Gantry Container Cranes
  for (const dz of [-195, -125, -55, 25, 95, 165]) {
    const cx = PORT_QUAY_POS.x - 14;
    const cy = PORT_QUAY_POS.dockY;
    const cz = PORT_QUAY_POS.z + dz;
    for (const lx of [-6.8, 6.8]) {
      for (const lz of [-5.4, 5.4]) {
        pushTransformedGeo(
          portStaticGeos,
          new THREE.BoxGeometry(1.6, 28, 1.6),
          cx + lx,
          cy + 14,
          cz + lz,
          0,
          0,
          0,
          1,
          1,
          1,
          0xc2382c
        );
      }
    }
    pushTransformedGeo(
      portStaticGeos,
      new THREE.BoxGeometry(48, 3.0, 12.2),
      cx - 9,
      cy + 26.5,
      cz,
      0,
      0,
      0,
      1,
      1,
      1,
      0xc2382c
    );
    pushTransformedGeo(
      portStaticGeos,
      new THREE.BoxGeometry(11.0, 4.6, 8.6),
      cx + 1,
      cy + 29.8,
      cz,
      0,
      0,
      0,
      1,
      1,
      1,
      0x9aa8b8
    );
    skyRedBeaconCoords.push({ x: cx + 1, y: cy + 32.8, z: cz, r: 0.65 });
  }

  const mergedPortStaticGeo = mergeNormalizedGeos(portStaticGeos, true);
  if (mergedPortStaticGeo) {
    const portUnifiedMesh = new THREE.Mesh(mergedPortStaticGeo, vertexColorLambertMat);
    portUnifiedMesh.castShadow = false;
    portUnifiedMesh.receiveShadow = true;
    portGroup.add(portUnifiedMesh);
    raycastTargets.push(portUnifiedMesh);
  }

  // Instanced Colorful Stacked Shipping Containers on the Port Apron (1 lightweight Lambert draw call)
  const containerGeo = trackGeo(new THREE.BoxGeometry(4.2, 3.2, 11.5));
  const containerInstMat = trackMat(new THREE.MeshLambertMaterial({ color: 0xffffff }));
  const containerPalette = [0x2b6cb0, 0xc53030, 0xd69e2e, 0x2f855a, 0xdd6b20, 0x4a5568, 0x0e7490];
  const containerPlacements: Array<{ x: number; y: number; z: number; color: number }> = [];
  let cIdx = 0;
  for (const dx of [26, 35, 44, 53, 62]) {
    for (let dz = -195; dz <= 195; dz += 17) {
      if (Math.abs(dz) < 16) continue; // central access lane
      const stackH = 1 + ((cIdx * 3) % 3);
      for (let tier = 0; tier < stackH; tier++) {
        containerPlacements.push({
          x: PORT_QUAY_POS.x + dx,
          y: PORT_QUAY_POS.dockY + 1.6 + tier * 3.24,
          z: PORT_QUAY_POS.z + dz,
          color: containerPalette[(cIdx + tier) % containerPalette.length],
        });
      }
      cIdx++;
    }
  }
  const portContainerInst = new THREE.InstancedMesh(
    containerGeo,
    containerInstMat,
    containerPlacements.length
  );
  portContainerInst.castShadow = false;
  portContainerInst.receiveShadow = true;
  const tmpPortDummy = new THREE.Object3D();
  const tmpPortColor = new THREE.Color();
  containerPlacements.forEach((cp, idx) => {
    tmpPortDummy.position.set(cp.x, cp.y, cp.z);
    tmpPortDummy.rotation.set(0, 0, 0);
    tmpPortDummy.scale.setScalar(1);
    tmpPortDummy.updateMatrix();
    portContainerInst.setMatrixAt(idx, tmpPortDummy.matrix);
    tmpPortColor.setHex(cp.color);
    portContainerInst.setColorAt(idx, tmpPortColor);
  });
  portContainerInst.instanceMatrix.needsUpdate = true;
  if (portContainerInst.instanceColor) portContainerInst.instanceColor.needsUpdate = true;
  portContainerInst.computeBoundingSphere();
  portGroup.add(portContainerInst);

  // Two Moored 82m Container Cargo Ships: 1 merged hull/bridge/funnel mesh + 1 instanced container deck per ship (16 calls -> 4!)
  const shipMergedGeoParts: THREE.BufferGeometry[] = [];
  pushTransformedGeo(shipMergedGeoParts, new THREE.BoxGeometry(17.5, 4.8, 76), 0, 1.4, 0, 0, 0, 0, 1, 1, 1, 0x7f1d1d);
  pushTransformedGeo(shipMergedGeoParts, new THREE.BoxGeometry(18.0, 3.0, 77), 0, 5.2, 0, 0, 0, 0, 1, 1, 1, 0x1e293b);
  pushTransformedGeo(shipMergedGeoParts, new THREE.CylinderGeometry(0.4, 12.2, 7.8, 4), 0, 3.1, -41.5, 0, Math.PI / 4, 0, 0.95, 1, 1.45, 0x1e293b);
  pushTransformedGeo(shipMergedGeoParts, new THREE.BoxGeometry(15.2, 12.2, 12.0), 0, 12.4, 27.5, 0, 0, 0, 1, 1, 1, 0xdbe4ee);
  pushTransformedGeo(shipMergedGeoParts, new THREE.BoxGeometry(15.5, 2.6, 8.8), 0, 16.2, 27.5, 0, 0, 0, 1, 1, 1, 0x1e293b);
  pushTransformedGeo(shipMergedGeoParts, new THREE.BoxGeometry(4.4, 5.6, 4.8), 0, 20.8, 30.0, 0, 0, 0, 1, 1, 1, 0xc2382c);
  const sharedShipHullGeo = mergeNormalizedGeos(shipMergedGeoParts, true);

  for (const [shipIdx, shipDz] of [-110, 95].entries()) {
    const cargoShipGroup = new THREE.Group();
    cargoShipGroup.position.set(PORT_QUAY_POS.x - 59, OCEAN_LEVEL, PORT_QUAY_POS.z + shipDz);
    if (shipIdx === 1) cargoShipGroup.rotation.y = Math.PI;

    if (sharedShipHullGeo) {
      const shipHullMesh = new THREE.Mesh(sharedShipHullGeo, vertexColorLambertMat);
      shipHullMesh.castShadow = false;
      shipHullMesh.receiveShadow = true;
      cargoShipGroup.add(shipHullMesh);
      raycastTargets.push(shipHullMesh);
    }

    const shipContInst = new THREE.InstancedMesh(containerGeo, containerInstMat, 24);
    shipContInst.castShadow = false;
    shipContInst.receiveShadow = true;
    let scIdx = 0;
    for (const sx of [-4.8, 0, 4.8]) {
      for (const sz of [-26, -12, 2, 16]) {
        for (let tier = 0; tier < 2; tier++) {
          tmpPortDummy.position.set(sx, 8.2 + tier * 3.25, sz);
          tmpPortDummy.rotation.set(0, 0, 0);
          tmpPortDummy.scale.setScalar(1);
          tmpPortDummy.updateMatrix();
          shipContInst.setMatrixAt(scIdx, tmpPortDummy.matrix);
          tmpPortColor.setHex(
            containerPalette[(scIdx * 2 + tier + shipIdx * 3) % containerPalette.length]
          );
          shipContInst.setColorAt(scIdx, tmpPortColor);
          scIdx++;
        }
      }
    }
    shipContInst.instanceMatrix.needsUpdate = true;
    if (shipContInst.instanceColor) shipContInst.instanceColor.needsUpdate = true;
    shipContInst.computeBoundingSphere();
    cargoShipGroup.add(shipContInst);

    portGroup.add(cargoShipGroup);
    bobbingVessels.push({
      group: cargoShipGroup,
      baseY: OCEAN_LEVEL,
      phase: 0.4 + shipIdx * 1.9,
      amp: 0.18,
    });
  }
  root.add(portGroup);

  // === 4. COASTAL AIRBASE HQ ("ROTOR OPS HQ" — Full Tactical Compound) ===
  const baseGroundY = getTerrainHeight(AIRBASE_CENTER.x, AIRBASE_CENTER.z);
  const airbaseGroup = new THREE.Group();
  airbaseGroup.position.set(AIRBASE_CENTER.x, baseGroundY, AIRBASE_CENTER.z);
  root.add(airbaseGroup);

  const apronMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x47525e, roughness: 0.92, metalness: 0.0 })
  );
  const airbaseApronTex = trackTex(createAirbaseApronTexture(maxAnisotropy, 14, 11));
  const airbaseTarmacMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: airbaseApronTex,
      roughness: 0.9,
      metalness: 0.04,
    })
  );

  // Expanded tactical apron covering main pad, Eli 1, Eli 2, hangars, tower, and service bays
  const apron = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(144, 0.3, 118)), airbaseTarmacMat);
  apron.position.set(7, 0.06, -16);
  apron.receiveShadow = true;
  airbaseGroup.add(apron);

  // Paved South Entrance Driveway connecting Gatehouse to Desert Dirt Highway
  const gateDriveway = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(14, 0.24, 10)), airbaseTarmacMat);
  gateDriveway.position.set(13, 0.05, 45);
  gateDriveway.receiveShadow = true;
  airbaseGroup.add(gateDriveway);

  const basePadTex = trackTex(createHelipadTexture(maxAnisotropy, 'base', initialCompanyName));
  const basePadMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: basePadTex,
      roughness: 0.88,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
  );
  const basePadSlab = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(26, 0.35, 26)), basePadMat);
  basePadSlab.position.set(0, 0.175, 0);
  basePadSlab.receiveShadow = true;
  airbaseGroup.add(basePadSlab);
  raycastTargets.push(basePadSlab);

  addHelipadPerimeterLights(airbaseGroup, 0, 0.48, 0, 12.2);

  // Crisp "ROTOR OPS HQ" stencil lettering painted directly onto front tarmac apron
  const baseFloorSignTex = trackTex(createAirbaseFloorSignTexture(maxAnisotropy, initialCompanyName));
  const baseFloorSignMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: baseFloorSignTex,
      transparent: true,
      alphaTest: 0.08,
      roughness: 0.86,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    })
  );
  const baseFloorSignGeo = trackGeo(new THREE.PlaneGeometry(24, 6.0));
  baseFloorSignGeo.rotateX(-Math.PI / 2);
  const baseFloorSignMesh = new THREE.Mesh(baseFloorSignGeo, baseFloorSignMat);
  baseFloorSignMesh.position.set(0, 0.23, 19.2);
  baseFloorSignMesh.receiveShadow = true;
  airbaseGroup.add(baseFloorSignMesh);

  // Merged Yellow & White Apron Safety Markings (taxi lead-in lines, perimeter lines, service bays)
  const apronYellowMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xfacc15,
      roughness: 0.72,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    })
  );
  const apronWhiteMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      roughness: 0.75,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    })
  );

  const apronYellowGeos: THREE.BufferGeometry[] = [];
  const apronWhiteGeos: THREE.BufferGeometry[] = [];
  const pushApronMark = (
    bucket: THREE.BufferGeometry[],
    cx: number,
    cz: number,
    w: number,
    l: number
  ) => {
    const g = new THREE.PlaneGeometry(w, l);
    g.rotateX(-Math.PI / 2);
    g.translate(cx, 0.228, cz);
    bucket.push(g);
  };

  // Perimeter yellow safety border inside fence
  pushApronMark(apronYellowGeos, 7, -71, 136, 0.45);
  pushApronMark(apronYellowGeos, -61, -16, 0.45, 110);
  pushApronMark(apronYellowGeos, -26, 39, 70, 0.45);
  pushApronMark(apronYellowGeos, 49, 39, 58, 0.45);
  pushApronMark(apronYellowGeos, 76, -34.5, 0.45, 73);
  pushApronMark(apronYellowGeos, 76, 32.5, 0.45, 13);

  // Taxiway centerline connector from Main Pad -> East Taxiway & Eli 1 / Eli 2 pads
  pushApronMark(apronYellowGeos, 47, 14, 62, 0.48); // Main apron -> Taxiway
  pushApronMark(apronYellowGeos, -2, -25, 0.42, 22); // Main Pad -> Eli 1
  pushApronMark(apronYellowGeos, 28, -4, 30, 0.42); // Main Pad -> Eli 2
  pushApronMark(apronYellowGeos, 34, -36, 0.42, 18); // Apron -> Hangar 2 bay
  pushApronMark(apronYellowGeos, -18, -10, 10, 0.42); // Main Pad -> Hangar 1 bay
  pushApronMark(apronYellowGeos, -18.5, -19.5, 9, 0.36); // Hangar 1 North approach boundary
  pushApronMark(apronYellowGeos, -18.5, -0.5, 9, 0.36); // Hangar 1 South approach boundary

  // Vehicle parking bay white lines (West Fuel Bay, North Hangar Bay, East Support Bay)
  for (const bx of [-27, -17]) pushApronMark(apronWhiteGeos, bx, 29, 0.26, 8.5);
  pushApronMark(apronWhiteGeos, -22, 33.2, 10.2, 0.26);
  for (const bz of [-31, -25]) pushApronMark(apronWhiteGeos, -13, bz, 6.5, 0.24);
  for (const bx of [39, 47]) pushApronMark(apronWhiteGeos, bx, -28, 0.24, 6.8);
  for (const bx of [49, 57]) pushApronMark(apronWhiteGeos, bx, -48, 0.24, 6.8);

  // South Gate crosswalk stripes
  for (let gx = 9; gx <= 17; gx += 2.0) {
    pushApronMark(apronWhiteGeos, gx, 41.2, 0.9, 3.6);
  }

  const mergedApronYellow = mergeNormalizedGeos(apronYellowGeos);
  if (mergedApronYellow) {
    const m = new THREE.Mesh(mergedApronYellow, apronYellowMat);
    m.receiveShadow = true;
    airbaseGroup.add(m);
  }
  const mergedApronWhite = mergeNormalizedGeos(apronWhiteGeos);
  if (mergedApronWhite) {
    const m = new THREE.Mesh(mergedApronWhite, apronWhiteMat);
    m.receiveShadow = true;
    airbaseGroup.add(m);
  }

  // Yellow/Black Perimeter Concrete Wheel-Stop Safety Blocks around Pads (InstancedMesh)
  const blockGeos: THREE.BufferGeometry[] = [];
  pushTransformedGeo(blockGeos, new THREE.BoxGeometry(1.5, 0.55, 0.72), 0, 0.275, 0, 0, 0, 0, 1, 1, 1, 0xfacc15);
  pushTransformedGeo(blockGeos, new THREE.BoxGeometry(0.42, 0.57, 0.74), 0, 0.285, 0, 0, 0, 0, 1, 1, 1, 0x1e293b);
  const blockGeo = mergeNormalizedGeos(blockGeos, true)!;
  const blockMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.78 }));
  const blockCoords: Array<{ x: number; z: number; yaw: number }> = [
    { x: -16.5, z: 14.5, yaw: Math.PI * 0.25 },
    { x: 16.5, z: 14.5, yaw: -Math.PI * 0.25 },
    { x: -16.5, z: -14.5, yaw: -Math.PI * 0.25 },
    { x: 16.5, z: -14.5, yaw: Math.PI * 0.25 },
    { x: 11.5, z: 24.5, yaw: 0 },
    { x: -11.5, z: 24.5, yaw: 0 },
    { x: -13.5, z: -48, yaw: Math.PI * 0.5 },
    { x: 9.5, z: -59.5, yaw: 0 },
    { x: 44.5, z: -17.5, yaw: Math.PI * 0.25 },
    { x: 67.5, z: -17.5, yaw: -Math.PI * 0.25 },
    { x: 75.5, z: 2.5, yaw: 0 },
    { x: 75.5, z: 25.5, yaw: 0 },
  ];
  const blockInst = new THREE.InstancedMesh(blockGeo, blockMat, blockCoords.length);
  blockInst.castShadow = true;
  blockInst.receiveShadow = true;
  const abDummy = new THREE.Object3D();
  blockCoords.forEach((bc, idx) => {
    abDummy.position.set(bc.x, 0.21, bc.z);
    abDummy.rotation.set(0, bc.yaw, 0);
    abDummy.scale.setScalar(1);
    abDummy.updateMatrix();
    blockInst.setMatrixAt(idx, abDummy.matrix);
  });
  blockInst.instanceMatrix.needsUpdate = true;
  blockInst.computeBoundingSphere();
  airbaseGroup.add(blockInst);

  // Shared Airbase Architectural Materials
  const hangarCorrugatedWallTex = trackTex(createHangarCorrugatedTexture(maxAnisotropy, '#c8d1dc', 6, 2));
  const hangarCorrugatedRoofTex = trackTex(createHangarCorrugatedTexture(maxAnisotropy, '#8f9ba9', 7, 3));
  const hangarFloorTex = trackTex(createHangarFloorTexture(maxAnisotropy));

  const hangarWallMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: hangarCorrugatedWallTex,
      roughness: 0.78,
      metalness: 0.18,
    })
  );
  const hangarSmoothWallMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xd0d8e2, roughness: 0.82, metalness: 0.1 })
  );
  const hangarArchMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: hangarCorrugatedRoofTex,
      roughness: 0.56,
      metalness: 0.42,
    })
  );
  const hangarRibMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x3f4b5b, roughness: 0.48, metalness: 0.56 })
  );
  const hangarRoofMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xc81e2b, roughness: 0.62, metalness: 0.18 })
  );
  const hangarTrimYellowMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xeab308, roughness: 0.58, metalness: 0.12 })
  );
  const hangarSkylightMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x9ec5e8,
      emissive: 0x60a5fa,
      emissiveIntensity: 0.22,
      roughness: 0.22,
      metalness: 0.35,
    })
  );
  const hangarBayFloorMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: hangarFloorTex,
      roughness: 0.86,
      metalness: 0.05,
    })
  );
  const hangarBayLightMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xfff7df,
      emissive: 0xffd584,
      emissiveIntensity: 1.15,
      roughness: 0.28,
    })
  );
  nightWindowMats.push(hangarBayLightMat);

  const hangarEquipColorMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.58,
      metalness: 0.22,
    })
  );

  const opsDarkWinMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x16324a,
      emissive: 0xffd27d,
      emissiveIntensity: 0,
      roughness: 0.18,
      metalness: 0.55,
    })
  );
  nightWindowMats.push(opsDarkWinMat);

  const signTex = trackTex(createHangarSignTexture(maxAnisotropy, initialCompanyName));
  const signMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: signTex,
      emissiveMap: signTex,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0,
      roughness: 0.62,
      metalness: 0.08,
    })
  );
  nightWindowMats.push(signMat);

  // Reusable Realistic Open-Portal Gable-Roof Operational Hangar (exposed steel trusses, rich visible interior & optional lateral annex)
  const buildOperationalHangar = (opts: {
    x: number;
    z: number;
    rotY: number;
    spanW: number;
    depthL: number;
    wallH: number;
    gableH: number;
    withSign: boolean;
    withSideAnnex: boolean;
  }) => {
    const hg = new THREE.Group();
    hg.position.set(opts.x, 0.2, opts.z);
    hg.rotation.y = opts.rotY;

    const halfW = opts.spanW * 0.5;
    const halfD = opts.depthL * 0.5;
    const wallThick = 0.65;
    const colW = 0.62;
    const doorW = opts.spanW - 3.4;
    const portalClearH = opts.wallH - 0.35;

    // 1. Concrete Foundation Base Slab + Textured Concrete Interior Bay Floor
    const padSlab = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(opts.spanW + 0.8, 0.18, opts.depthL + 0.8)),
      concreteMat
    );
    padSlab.position.set(0, 0.05, 0);
    padSlab.receiveShadow = true;
    hg.add(padSlab);

    const floorGeo = trackGeo(new THREE.PlaneGeometry(opts.spanW - 1.1, opts.depthL - 0.8));
    floorGeo.rotateX(-Math.PI / 2);
    const bayFloor = new THREE.Mesh(floorGeo, hangarBayFloorMat);
    bayFloor.position.set(0, 0.145, 0.1);
    bayFloor.receiveShadow = true;
    hg.add(bayFloor);

    // 2. Exterior Corrugated Back Wall & Side Walls
    const backWall = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(opts.spanW, opts.wallH, wallThick)),
      hangarWallMat
    );
    backWall.position.set(0, opts.wallH * 0.5, -halfD + wallThick * 0.5);
    backWall.castShadow = true;
    backWall.receiveShadow = true;
    hg.add(backWall);
    raycastTargets.push(backWall);

    for (const side of [-1, 1]) {
      const sideWall = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(wallThick, opts.wallH, opts.depthL)),
        hangarWallMat
      );
      sideWall.position.set(side * (halfW - wallThick * 0.5), opts.wallH * 0.5, 0);
      sideWall.castShadow = true;
      sideWall.receiveShadow = true;
      hg.add(sideWall);
      raycastTargets.push(sideWall);

      // Front jamb framing beside the wide open portal
      const pierW = (opts.spanW - doorW) * 0.5;
      const frontPier = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(pierW, opts.wallH, 0.85)),
        hangarWallMat
      );
      frontPier.position.set(side * (halfW - pierW * 0.5), opts.wallH * 0.5, halfD - 0.42);
      frontPier.castShadow = true;
      frontPier.receiveShadow = true;
      hg.add(frontPier);

      // Yellow safety bumper bollards & striped jamb trim at front open portal
      const safetyPost = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.42, portalClearH - 0.1, 0.5)),
        hangarTrimYellowMat
      );
      safetyPost.position.set(side * (doorW * 0.5 + 0.16), (portalClearH - 0.1) * 0.5, halfD + 0.04);
      safetyPost.castShadow = true;
      hg.add(safetyPost);

      const bollard = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.24, 0.28, 1.25, 8)),
        hangarTrimYellowMat
      );
      bollard.position.set(side * (doorW * 0.5 + 0.55), 0.65, halfD + 0.72);
      bollard.castShadow = true;
      hg.add(bollard);

      // Side-wall horizontal upper window ribbon (clean daylight read into workshop)
      if (!(opts.withSideAnnex && side > 0)) {
        const sideWin = new THREE.Mesh(
          trackGeo(new THREE.BoxGeometry(0.14, 1.05, opts.depthL * 0.68)),
          opsDarkWinMat
        );
        sideWin.position.set(side * (halfW + 0.02), opts.wallH * 0.68, -0.4);
        hg.add(sideWin);
      }
    }

    // 3. Front & Rear Triangular Gable Tympanums (ExtrudeGeometry — Front Portal Below Remains 100% Open!)
    const gableShape = new THREE.Shape();
    gableShape.moveTo(-halfW - 0.15, 0);
    gableShape.lineTo(halfW + 0.15, 0);
    gableShape.lineTo(0, opts.gableH);
    gableShape.closePath();

    const frontGableGeo = trackGeo(
      new THREE.ExtrudeGeometry(gableShape, { depth: 0.72, bevelEnabled: false })
    );
    const frontGable = new THREE.Mesh(frontGableGeo, hangarWallMat);
    frontGable.position.set(0, opts.wallH, halfD - 0.72);
    frontGable.castShadow = true;
    frontGable.receiveShadow = true;
    hg.add(frontGable);
    raycastTargets.push(frontGable);

    const rearGableGeo = trackGeo(
      new THREE.ExtrudeGeometry(gableShape, { depth: 0.65, bevelEnabled: false })
    );
    const rearGable = new THREE.Mesh(rearGableGeo, hangarWallMat);
    rearGable.position.set(0, opts.wallH, -halfD);
    rearGable.castShadow = true;
    rearGable.receiveShadow = true;
    hg.add(rearGable);

    // 4. Two-Slope Corrugated Silver-Gray Gable Roof + Overhang Eaves + Ridge Cap + Skylights
    const eaveX = 0.85;
    const eaveZ = 1.05;
    const slopeAng = Math.atan2(opts.gableH, halfW);
    const slopeSpan = Math.hypot(halfW + eaveX, opts.gableH * ((halfW + eaveX) / halfW));
    const slopeMidX = (halfW + eaveX) * 0.5;
    const slopeMidY = opts.wallH + opts.gableH - Math.sin(slopeAng) * slopeSpan * 0.5 + 0.12;
    const roofLen = opts.depthL + eaveZ * 2;

    for (const side of [-1, 1]) {
      const slopePanel = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(slopeSpan, 0.24, roofLen)),
        hangarArchMat
      );
      slopePanel.position.set(side * slopeMidX, slopeMidY, 0);
      slopePanel.rotation.z = -side * slopeAng;
      slopePanel.castShadow = true;
      slopePanel.receiveShadow = true;
      hg.add(slopePanel);
      raycastTargets.push(slopePanel);

      // Dark steel eave fascia gutter beam
      const eaveDist = halfW + eaveX;
      const eaveY = opts.wallH - Math.tan(slopeAng) * eaveX;
      const eaveBeam = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.28, 0.42, roofLen + 0.1)),
        hangarRibMat
      );
      eaveBeam.position.set(side * eaveDist, eaveY, 0);
      hg.add(eaveBeam);

      // Translucent roof skylights embedded cleanly along both roof slopes
      for (const skz of [-halfD * 0.48, 0, halfD * 0.48]) {
        const sky = new THREE.Mesh(
          trackGeo(new THREE.BoxGeometry(slopeSpan * 0.36, 0.08, 1.65)),
          hangarSkylightMat
        );
        sky.position.set(side * slopeMidX * 0.96, slopeMidY + 0.11, skz);
        sky.rotation.z = -side * slopeAng;
        hg.add(sky);
      }
    }

    const ridgeCap = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(1.05, 0.32, roofLen + 0.16)),
      hangarRibMat
    );
    ridgeCap.position.set(0, opts.wallH + opts.gableH + 0.16, 0);
    ridgeCap.castShadow = true;
    hg.add(ridgeCap);

    // 5. Exposed Structural Steel Frame: Exterior Columns, Portal Header, Interior Trusses & Purlins (1 merged mesh!)
    const steelParts: THREE.BufferGeometry[] = [];
    // Vertical columns along side walls and portal jambs
    const bayCount = 4;
    for (let b = 0; b <= bayCount; b++) {
      const bz = -halfD + 0.45 + (b / bayCount) * (opts.depthL - 0.9);
      for (const side of [-1, 1]) {
        pushTransformedGeo(
          steelParts,
          new THREE.BoxGeometry(colW, opts.wallH + 0.1, colW),
          side * (halfW - 0.1),
          opts.wallH * 0.5,
          bz
        );
      }
    }
    // Portal inner steel columns framing the clear opening
    for (const side of [-1, 1]) {
      pushTransformedGeo(
        steelParts,
        new THREE.BoxGeometry(0.55, portalClearH, 0.72),
        side * (doorW * 0.5 + 0.25),
        portalClearH * 0.5,
        halfD - 0.28
      );
    }
    // Back wall intermediate vertical stiffeners
    for (const bx of [-halfW * 0.5, 0, halfW * 0.5]) {
      pushTransformedGeo(
        steelParts,
        new THREE.BoxGeometry(0.45, opts.wallH, 0.45),
        bx,
        opts.wallH * 0.5,
        -halfD + 0.25
      );
    }
    // Front portal header beam + rolled-up door housing drum
    pushTransformedGeo(
      steelParts,
      new THREE.BoxGeometry(opts.spanW + 0.3, 0.62, 0.92),
      0,
      opts.wallH - 0.12,
      halfD - 0.24
    );
    pushTransformedGeo(
      steelParts,
      new THREE.BoxGeometry(doorW + 0.4, 0.55, 0.58),
      0,
      portalClearH - 0.1,
      halfD - 0.55
    );

    // 4 Open Fink/Pratt Steel Roof Trusses spanning across interior ceiling (fully visible from outside!)
    const rafterLen = Math.hypot(halfW - 0.2, opts.gableH - 0.2);
    const trussZList = [-halfD + 0.9, -halfD * 0.32, halfD * 0.32, halfD - 0.55];
    for (const tz of trussZList) {
      // Bottom horizontal tie chord
      pushTransformedGeo(
        steelParts,
        new THREE.BoxGeometry(opts.spanW - 0.8, 0.24, 0.24),
        0,
        opts.wallH - 0.16,
        tz
      );
      // Central king post
      pushTransformedGeo(
        steelParts,
        new THREE.BoxGeometry(0.22, opts.gableH - 0.25, 0.22),
        0,
        opts.wallH + (opts.gableH - 0.25) * 0.5 - 0.08,
        tz
      );
      // Left & right top sloped rafters + queen posts + diagonal web struts
      for (const side of [-1, 1]) {
        pushTransformedGeo(
          steelParts,
          new THREE.BoxGeometry(rafterLen, 0.24, 0.24),
          side * (halfW - 0.2) * 0.5,
          opts.wallH + (opts.gableH - 0.2) * 0.5 - 0.12,
          tz,
          0,
          0,
          -side * slopeAng
        );
        const qx = side * halfW * 0.46;
        const qh = opts.gableH * 0.52;
        pushTransformedGeo(
          steelParts,
          new THREE.BoxGeometry(0.18, qh, 0.18),
          qx,
          opts.wallH + qh * 0.5 - 0.1,
          tz
        );
        // Diagonal brace from bottom center toward mid-rafter
        const dDx = qx;
        const dDy = qh;
        const dLen = Math.hypot(dDx, dDy);
        pushTransformedGeo(
          steelParts,
          new THREE.BoxGeometry(dLen, 0.15, 0.15),
          qx * 0.5,
          opts.wallH + qh * 0.5 - 0.1,
          tz,
          0,
          0,
          Math.atan2(dDy, dDx)
        );
      }
    }
    // Longitudinal ceiling purlins linking trusses front-to-back
    for (const px of [-halfW * 0.65, -halfW * 0.3, 0, halfW * 0.3, halfW * 0.65]) {
      const py = opts.wallH + (1 - Math.abs(px) / halfW) * (opts.gableH - 0.3);
      pushTransformedGeo(
        steelParts,
        new THREE.BoxGeometry(0.18, 0.18, opts.depthL - 0.8),
        px,
        py - 0.14,
        0
      );
    }
    const mergedSteelGeo = mergeNormalizedGeos(steelParts);
    if (mergedSteelGeo) {
      const steelMesh = new THREE.Mesh(mergedSteelGeo, hangarRibMat);
      steelMesh.castShadow = true;
      steelMesh.receiveShadow = true;
      hg.add(steelMesh);
    }

    // 6. Front "ROTOR OPS" Signboard (dark slate with bold red border on front upper gable fascia)
    if (opts.withSign) {
      const signHousing = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(12.2, 2.75, 0.38)),
        hangarRoofMat
      );
      signHousing.position.set(0, opts.wallH + 1.52, halfD + 0.14);
      signHousing.castShadow = true;
      hg.add(signHousing);

      const signBoard = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(11.8, 2.45, 0.18)), signMat);
      signBoard.position.set(0, opts.wallH + 1.52, halfD + 0.3);
      hg.add(signBoard);
    }

    // 7. Interior Workshop Details (Wainscot Walls, Ceiling Light Bars, Tool Benches, Shelves, Crates, Ladder, Tug Cart)
    const interiorParts: THREE.BufferGeometry[] = [];
    // Dark steel wainscot & red safety accent band along interior walls
    pushTransformedGeo(
      interiorParts,
      new THREE.BoxGeometry(opts.spanW - 1.3, 1.45, 0.14),
      0,
      0.85,
      -halfD + wallThick + 0.08,
      0,
      0,
      0,
      1,
      1,
      1,
      0x334155
    );
    pushTransformedGeo(
      interiorParts,
      new THREE.BoxGeometry(opts.spanW - 1.3, 0.16, 0.16),
      0,
      1.66,
      -halfD + wallThick + 0.08,
      0,
      0,
      0,
      1,
      1,
      1,
      0xdc2626
    );
    for (const side of [-1, 1]) {
      pushTransformedGeo(
        interiorParts,
        new THREE.BoxGeometry(0.14, 1.45, opts.depthL - 1.4),
        side * (halfW - wallThick - 0.08),
        0.85,
        0,
        0,
        0,
        0,
        1,
        1,
        1,
        0x334155
      );
      pushTransformedGeo(
        interiorParts,
        new THREE.BoxGeometry(0.16, 0.16, opts.depthL - 1.4),
        side * (halfW - wallThick - 0.08),
        1.66,
        0,
        0,
        0,
        0,
        1,
        1,
        1,
        0xdc2626
      );
    }

    // Back-wall workbenches, red/blue rolling tool chests & diagnostic workstation
    const backEquipZ = -halfD + 1.85;
    for (const bx of [-6.8, 0.2]) {
      // Steel workbench frame & top
      pushTransformedGeo(
        interiorParts,
        new THREE.BoxGeometry(4.4, 0.95, 1.25),
        bx,
        0.6,
        backEquipZ,
        0,
        0,
        0,
        1,
        1,
        1,
        0x475569
      );
      pushTransformedGeo(
        interiorParts,
        new THREE.BoxGeometry(4.6, 0.12, 1.35),
        bx,
        1.12,
        backEquipZ,
        0,
        0,
        0,
        1,
        1,
        1,
        0x94a3b8
      );
      // Red & blue toolboxes sitting atop/beside bench
      pushTransformedGeo(
        interiorParts,
        new THREE.BoxGeometry(1.45, 1.15, 0.9),
        bx - 1.45,
        0.72,
        backEquipZ + 0.1,
        0,
        0,
        0,
        1,
        1,
        1,
        0xb91c1c
      );
      pushTransformedGeo(
        interiorParts,
        new THREE.BoxGeometry(1.1, 0.65, 0.72),
        bx + 1.1,
        1.5,
        backEquipZ,
        0,
        0,
        0,
        1,
        1,
        1,
        0x1d4ed8
      );
    }
    // Red rolling tool cabinet & tall gray industrial locker along back-left
    pushTransformedGeo(
      interiorParts,
      new THREE.BoxGeometry(2.2, 1.55, 1.05),
      -halfW + 3.2,
      0.92,
      backEquipZ,
      0,
      0,
      0,
      1,
      1,
      1,
      0xdc2626
    );
    pushTransformedGeo(
      interiorParts,
      new THREE.BoxGeometry(1.6, 2.55, 1.05),
      -halfW + 5.6,
      1.42,
      backEquipZ,
      0,
      0,
      0,
      1,
      1,
      1,
      0x64748b
    );

    // Industrial steel shelving racks + tan/blue/yellow supply boxes (back-right & left interior wall)
    const addShelfRack = (rx: number, rz: number, rotY: number) => {
      const c = Math.cos(rotY);
      const s = Math.sin(rotY);
      const putPart = (lx: number, ly: number, lz: number, w: number, h: number, d: number, col: number) => {
        pushTransformedGeo(
          interiorParts,
          new THREE.BoxGeometry(w, h, d),
          rx + lx * c + lz * s,
          ly,
          rz - lx * s + lz * c,
          0,
          rotY,
          0,
          1,
          1,
          1,
          col
        );
      };
      for (const px of [-1.6, 1.6]) {
        for (const pz of [-0.45, 0.45]) {
          putPart(px, 1.45, pz, 0.12, 2.6, 0.12, 0x334155);
        }
      }
      for (const sy of [0.55, 1.45, 2.35]) {
        putPart(0, sy, 0, 3.3, 0.1, 1.05, 0x475569);
      }
      // Supply crates & cardboard boxes on shelves
      putPart(-0.9, 0.92, 0, 1.05, 0.65, 0.8, 0xc29b61);
      putPart(0.55, 0.92, 0, 1.15, 0.65, 0.8, 0x2563eb);
      putPart(-0.7, 1.82, 0, 0.95, 0.62, 0.78, 0xeab308);
      putPart(0.7, 1.82, 0, 1.1, 0.62, 0.78, 0xb88b52);
      putPart(0, 2.65, 0, 1.35, 0.48, 0.75, 0xc29b61);
    };
    addShelfRack(halfW * 0.48, backEquipZ, 0);
    addShelfRack(-halfW + 1.85, -1.5, Math.PI * 0.5);
    addShelfRack(-halfW + 1.85, 3.2, Math.PI * 0.5);
    addShelfRack(halfW - 1.85, -3.2, Math.PI * 0.5);

    // Yellow rolling maintenance scaffold / A-frame platform ladder inside right-rear
    const ladX = halfW * 0.38;
    const ladZ = -halfD * 0.15;
    for (const lx of [-0.75, 0.75]) {
      pushTransformedGeo(
        interiorParts,
        new THREE.BoxGeometry(0.14, 2.9, 0.14),
        ladX + lx,
        1.55,
        ladZ - 0.5,
        0.18,
        0,
        0,
        1,
        1,
        1,
        0xeab308
      );
      pushTransformedGeo(
        interiorParts,
        new THREE.BoxGeometry(0.14, 2.9, 0.14),
        ladX + lx,
        1.55,
        ladZ + 0.6,
        -0.25,
        0,
        0,
        1,
        1,
        1,
        0xeab308
      );
    }
    pushTransformedGeo(
      interiorParts,
      new THREE.BoxGeometry(1.65, 0.12, 1.1),
      ladX,
      2.82,
      ladZ,
      0,
      0,
      0,
      1,
      1,
      1,
      0xfacc15
    );
    pushTransformedGeo(
      interiorParts,
      new THREE.BoxGeometry(1.65, 0.1, 0.5),
      ladX,
      1.65,
      ladZ + 0.55,
      0,
      0,
      0,
      1,
      1,
      1,
      0xfacc15
    );

    // Compact white/dark-frame interior electric utility cart / helicopter tug near front-right bay
    const cartX = halfW * 0.44;
    const cartZ = halfD * 0.36;
    pushTransformedGeo(
      interiorParts,
      new THREE.BoxGeometry(1.55, 0.72, 2.35),
      cartX,
      0.66,
      cartZ,
      0,
      0.16,
      0,
      1,
      1,
      1,
      0xe2e8f0
    );
    pushTransformedGeo(
      interiorParts,
      new THREE.BoxGeometry(1.45, 0.85, 1.2),
      cartX,
      1.42,
      cartZ - 0.25,
      0,
      0.16,
      0,
      1,
      1,
      1,
      0x1e293b
    );
    pushTransformedGeo(
      interiorParts,
      new THREE.BoxGeometry(1.48, 0.12, 1.35),
      cartX,
      1.92,
      cartZ - 0.25,
      0,
      0.16,
      0,
      1,
      1,
      1,
      0xf1f5f9
    );
    for (const wz of [-0.75, 0.75]) {
      for (const wx of [-0.76, 0.76]) {
        pushTransformedGeo(
          interiorParts,
          new THREE.CylinderGeometry(0.28, 0.28, 0.22, 8),
          cartX + wx,
          0.42,
          cartZ + wz,
          0,
          0,
          Math.PI * 0.5,
          1,
          1,
          1,
          0x18181b
        );
      }
    }

    // Compressed gas cylinders & red fire extinguishers near front-left and portal jambs
    for (const side of [-1, 1]) {
      pushTransformedGeo(
        interiorParts,
        new THREE.CylinderGeometry(0.18, 0.18, 1.15, 7),
        side * (doorW * 0.5 - 0.65),
        0.72,
        halfD - 1.3,
        0,
        0,
        0,
        1,
        1,
        1,
        0xdc2626
      );
    }
    pushTransformedGeo(
      interiorParts,
      new THREE.CylinderGeometry(0.22, 0.22, 1.75, 8),
      -halfW + 1.65,
      1.02,
      -halfD + 2.2,
      0,
      0,
      0,
      1,
      1,
      1,
      0x2563eb
    );
    pushTransformedGeo(
      interiorParts,
      new THREE.CylinderGeometry(0.22, 0.22, 1.65, 8),
      -halfW + 2.25,
      0.97,
      -halfD + 2.2,
      0,
      0,
      0,
      1,
      1,
      1,
      0x16a34a
    );

    const mergedInteriorGeo = mergeNormalizedGeos(interiorParts, true);
    if (mergedInteriorGeo) {
      const interiorMesh = new THREE.Mesh(mergedInteriorGeo, hangarEquipColorMat);
      interiorMesh.castShadow = true;
      interiorMesh.receiveShadow = true;
      hg.add(interiorMesh);
    }

    // 6 Suspended Industrial Ceiling Light Fixtures inside Hangar Bay
    for (const lx of [-halfW * 0.36, halfW * 0.36]) {
      for (const lz of [-halfD * 0.45, 0, halfD * 0.42]) {
        const bayLamp = new THREE.Mesh(
          trackGeo(new THREE.BoxGeometry(2.6, 0.18, 0.62)),
          hangarBayLightMat
        );
        bayLamp.position.set(lx, opts.wallH - 0.35, lz);
        hg.add(bayLamp);
      }
    }

    // 8. Integrated Lateral Support Annex (Lower flat-roofed maintenance & ops wing joined cleanly to +X side)
    if (opts.withSideAnnex) {
      const annexW = 15.2;
      const annexH = 4.6;
      const annexD = 15.6;
      const annexCx = halfW + annexW * 0.5 - 0.1;
      const annexCz = -0.8;

      const annexBody = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(annexW, annexH, annexD)),
        hangarSmoothWallMat
      );
      annexBody.position.set(annexCx, annexH * 0.5, annexCz);
      annexBody.castShadow = true;
      annexBody.receiveShadow = true;
      hg.add(annexBody);
      raycastTargets.push(annexBody);

      const annexParapet = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(annexW + 0.55, 0.42, annexD + 0.55)),
        darkConcreteMat
      );
      annexParapet.position.set(annexCx, annexH + 0.21, annexCz);
      annexParapet.castShadow = true;
      hg.add(annexParapet);

      // Horizontal dark ribbon windows on front (+Z) and outer side (+X)
      const frontWin = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(annexW * 0.54, 1.25, 0.14)),
        opsDarkWinMat
      );
      frontWin.position.set(annexCx + 1.8, annexH * 0.58, annexCz + annexD * 0.5 + 0.03);
      hg.add(frontWin);

      const outerWin = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.14, 1.25, annexD * 0.68)),
        opsDarkWinMat
      );
      outerWin.position.set(annexCx + annexW * 0.5 + 0.03, annexH * 0.58, annexCz);
      hg.add(outerWin);

      // Recessed dark steel service doors + awning + step facing front apron (+Z)
      const serviceDoor = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(2.35, 2.55, 0.16)),
        hangarRibMat
      );
      serviceDoor.position.set(annexCx - 3.6, 1.35, annexCz + annexD * 0.5 + 0.02);
      hg.add(serviceDoor);

      const doorAwning = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(3.1, 0.18, 1.1)),
        hangarRibMat
      );
      doorAwning.position.set(annexCx - 3.6, 2.85, annexCz + annexD * 0.5 + 0.5);
      doorAwning.castShadow = true;
      hg.add(doorAwning);

      // Rooftop HVAC unit & exhaust stack
      const hvac = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(2.8, 1.0, 2.4)),
        hangarArchMat
      );
      hvac.position.set(annexCx + 1.5, annexH + 0.92, annexCz - 1.5);
      hvac.castShadow = true;
      hg.add(hvac);
    }

    airbaseGroup.add(hg);
  };

  // Hangar 1: Primary West Operational Hangar (facing East toward Main Pad, with "ROTOR OPS" sign & Integrated Side Annex)
  buildOperationalHangar({
    x: -34,
    z: -10,
    rotY: Math.PI * 0.5,
    spanW: 27,
    depthL: 22,
    wallH: 6.8,
    gableH: 3.8,
    withSign: true,
    withSideAnnex: true,
  });

  // Hangar 2: North-East Fleet Operational Hangar (facing South toward Apron & Eli 2)
  buildOperationalHangar({
    x: 34,
    z: -54,
    rotY: 0,
    spanW: 24,
    depthL: 18,
    wallH: 6.0,
    gableH: 3.2,
    withSign: false,
    withSideAnnex: false,
  });

  // Low Operational Support Buildings (Fuel Shed & Crew Fire Annex)
  const buildSupportBuilding = (x: number, z: number, w: number, h: number, d: number, rotY = 0) => {
    const bg = new THREE.Group();
    bg.position.set(x, 0.2, z);
    bg.rotation.y = rotY;

    const body = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w, h, d)), hangarSmoothWallMat);
    body.position.y = h * 0.5;
    body.castShadow = true;
    body.receiveShadow = true;
    bg.add(body);
    raycastTargets.push(body);

    const roofParapet = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w + 0.6, 0.45, d + 0.6)), darkConcreteMat);
    roofParapet.position.y = h + 0.22;
    roofParapet.castShadow = true;
    bg.add(roofParapet);

    const winBand = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w + 0.14, 1.35, d * 0.72)), opsDarkWinMat);
    winBand.position.y = h * 0.58;
    bg.add(winBand);

    const frontWin = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w * 0.7, 1.35, d + 0.14)), opsDarkWinMat);
    frontWin.position.y = h * 0.58;
    bg.add(frontWin);

    // Rooftop HVAC unit
    const hvac = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.6, 0.95, 2.2)), hangarArchMat);
    hvac.position.set(w * 0.18, h + 0.9, -d * 0.15);
    hvac.castShadow = true;
    bg.add(hvac);

    airbaseGroup.add(bg);
  };

  buildSupportBuilding(-44.5, 16, 10.5, 4.2, 13.5); // Fuel & Ground Maintenance Shed
  buildSupportBuilding(58, -35, 15.5, 4.5, 12); // Crew Readiness & Fire Annex

  // Tall Aviation Control Tower (Tapered concrete shaft + Red Collar Deck + Glass Cab + Rotating Radar)
  const towerGroup = new THREE.Group();
  towerGroup.position.set(24, 0.2, -24);

  const towerBasePlinth = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(9.2, 3.6, 9.2)), concreteMat);
  towerBasePlinth.position.y = 1.8;
  towerBasePlinth.castShadow = true;
  towerBasePlinth.receiveShadow = true;
  towerGroup.add(towerBasePlinth);
  raycastTargets.push(towerBasePlinth);

  const towerBaseGlass = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(9.35, 1.8, 5.4)), opsDarkWinMat);
  towerBaseGlass.position.set(0, 1.9, 0);
  towerGroup.add(towerBaseGlass);

  const towerShaft = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(3.75, 4.55, 11.8, 8)), concreteMat);
  towerShaft.rotation.y = Math.PI / 8;
  towerShaft.position.y = 9.5;
  towerShaft.castShadow = true;
  towerShaft.receiveShadow = true;
  towerGroup.add(towerShaft);
  raycastTargets.push(towerShaft);

  // Signature bold Red Structural Observation Deck Collar
  const towerCollar = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(5.85, 4.95, 1.85, 8)), hangarRoofMat);
  towerCollar.rotation.y = Math.PI / 8;
  towerCollar.position.y = 16.0;
  towerCollar.castShadow = true;
  towerGroup.add(towerCollar);

  const towerGlassMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x122b42,
      emissive: 0xffd27d,
      emissiveIntensity: 0,
      roughness: 0.12,
      metalness: 0.72,
    })
  );
  nightWindowMats.push(towerGlassMat);

  // Panoramic Angled Observation Glass Cab + Window Mullions
  const towerCab = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(5.35, 4.45, 3.45, 8)), towerGlassMat);
  towerCab.rotation.y = Math.PI / 8;
  towerCab.position.y = 18.6;
  towerCab.castShadow = true;
  towerGroup.add(towerCab);

  for (let m = 0; m < 8; m++) {
    const ma = (m / 8) * Math.PI * 2 + Math.PI / 8;
    const mullion = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.24, 3.5, 0.24)), darkConcreteMat);
    mullion.position.set(Math.cos(ma) * 4.85, 18.6, Math.sin(ma) * 4.85);
    mullion.rotation.z = -Math.cos(ma) * 0.24;
    mullion.rotation.x = Math.sin(ma) * 0.24;
    towerGroup.add(mullion);
  }

  const towerCap = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(5.9, 5.75, 0.9, 8)), concreteMat);
  towerCap.rotation.y = Math.PI / 8;
  towerCap.position.y = 20.75;
  towerCap.castShadow = true;
  towerGroup.add(towerCap);

  // Communications antenna mast + red aviation beacon
  const towerAnt = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.08, 0.14, 3.2, 5)), hangarRibMat);
  towerAnt.position.set(-2.4, 22.6, -2.0);
  towerGroup.add(towerAnt);
  skyRedBeaconCoords.push({
    x: AIRBASE_CENTER.x + 24 - 2.4,
    y: baseGroundY + 24.4,
    z: AIRBASE_CENTER.z - 24 - 2.0,
    r: 0.28,
  });

  const radarDish = new THREE.Group();
  radarDish.position.set(0.6, 21.8, 0.4);
  const radarMast = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.24, 0.3, 1.4, 6)), darkConcreteMat);
  radarDish.add(radarMast);
  const radarBar = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(4.4, 0.65, 0.45)), hangarRoofMat);
  radarBar.position.y = 0.85;
  radarDish.add(radarBar);
  towerGroup.add(radarDish);
  airbaseGroup.add(towerGroup);

  // White Geodesic Radar Dome on Steel Lattice Mast (NW Corner of Base)
  const radomeGroup = new THREE.Group();
  radomeGroup.position.set(-54, 0.2, -58);
  const latticeMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.5, metalness: 0.6 }));
  for (const lx of [-2.0, 2.0]) {
    for (const lz of [-2.0, 2.0]) {
      const leg = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.18, 0.26, 11.2, 6)), latticeMat);
      leg.position.set(lx * 0.85, 5.6, lz * 0.85);
      leg.rotation.z = lx > 0 ? 0.06 : -0.06;
      leg.rotation.x = lz > 0 ? -0.06 : 0.06;
      leg.castShadow = true;
      radomeGroup.add(leg);
    }
  }
  for (const braceY of [3.2, 6.8, 10.2]) {
    const ring = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(3.8, 0.22, 3.8)), latticeMat);
    ring.position.y = braceY;
    radomeGroup.add(ring);
  }
  const radomeDeck = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(4.4, 4.0, 0.65, 10)), darkConcreteMat);
  radomeDeck.position.y = 11.3;
  radomeDeck.castShadow = true;
  radomeGroup.add(radomeDeck);

  const abRadomeMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xeaf0f6, roughness: 0.48, metalness: 0.08, flatShading: true })
  );
  const radomeSphere = new THREE.Mesh(trackGeo(new THREE.IcosahedronGeometry(4.45, 1)), abRadomeMat);
  radomeSphere.position.y = 15.2;
  radomeSphere.castShadow = true;
  radomeSphere.receiveShadow = true;
  radomeGroup.add(radomeSphere);
  raycastTargets.push(radomeSphere);
  skyRedBeaconCoords.push({
    x: AIRBASE_CENTER.x - 54,
    y: baseGroundY + 20.1,
    z: AIRBASE_CENTER.z - 58,
    r: 0.26,
  });
  airbaseGroup.add(radomeGroup);

  // Horizontal Yellow Aviation Fuel Tanks + Manifold Pipes connected to Fuel Shed
  const fuelTankMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xeab308, roughness: 0.42, metalness: 0.22 })
  );
  for (const tz of [12, 18]) {
    const tank = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(2.1, 2.1, 7.6, 14)), fuelTankMat);
    tank.rotation.z = Math.PI / 2;
    tank.position.set(-28, 2.35, tz);
    tank.castShadow = true;
    tank.receiveShadow = true;
    airbaseGroup.add(tank);

    // Concrete tank cradles
    for (const cx of [-30.4, -25.6]) {
      const cradle = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.9, 1.3, 3.8)), darkConcreteMat);
      cradle.position.set(cx, 0.85, tz);
      airbaseGroup.add(cradle);
    }

    // Supply pipe linking tank to Fuel Shed
    const pipe = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.22, 0.22, 8.2, 6)), hangarRibMat);
    pipe.rotation.z = Math.PI / 2;
    pipe.position.set(-35.5, 1.4, tz);
    airbaseGroup.add(pipe);
  }

  // Windsock relocated cleanly south of Taxiway on south apron border
  const windsockPole = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.14, 0.18, 8.5, 6)),
    concreteMat
  );
  windsockPole.position.set(29, 4.25, 32);
  windsockPole.castShadow = true;
  airbaseGroup.add(windsockPole);

  const windsock = new THREE.Group();
  windsock.position.set(29, 8.2, 32);
  const sockCone = new THREE.Mesh(
    trackGeo(new THREE.ConeGeometry(0.75, 3.4, 8)),
    trackMat(new THREE.MeshStandardMaterial({ color: 0xe86812, roughness: 0.68 }))
  );
  sockCone.rotation.z = -Math.PI / 2;
  sockCone.position.x = 1.7;
  windsock.add(sockCone);
  airbaseGroup.add(windsock);

  // === PARKED SUPPORT VEHICLES (Fuel Tanker Trucks, White Support Vans, Yellow GSE Carts) ===
  const truckYellowMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xeab308, roughness: 0.44, metalness: 0.22 }));
  const vanWhiteMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.52, metalness: 0.12 }));
  const vehicleGlassMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.15, metalness: 0.65 }));
  const tireMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.9, metalness: 0.05 }));
  const silverTankMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xdbe3ec, roughness: 0.35, metalness: 0.55 }));

  const spawnFuelTankerTruck = (vx: number, vz: number, rotY: number) => {
    const tg = new THREE.Group();
    tg.position.set(vx, 0.21, vz);
    tg.rotation.y = rotY;

    const chassis = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.55, 0.65, 8.2)), hangarRibMat);
    chassis.position.set(0, 0.78, 0);
    chassis.castShadow = true;
    chassis.receiveShadow = true;
    tg.add(chassis);

    const cab = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.45, 2.05, 2.35)), truckYellowMat);
    cab.position.set(0, 1.95, 2.75);
    cab.castShadow = true;
    cab.receiveShadow = true;
    tg.add(cab);

    const windshield = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.2, 0.9, 0.16)), vehicleGlassMat);
    windshield.position.set(0, 2.28, 3.92);
    tg.add(windshield);

    const tankCyl = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(1.18, 1.18, 5.2, 12)), silverTankMat);
    tankCyl.rotation.x = Math.PI * 0.5;
    tankCyl.position.set(0, 2.15, -1.15);
    tankCyl.castShadow = true;
    tankCyl.receiveShadow = true;
    tg.add(tankCyl);

    const hazardBand = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.48, 0.34, 5.1)), hangarRoofMat);
    hazardBand.position.set(0, 2.15, -1.15);
    tg.add(hazardBand);

    const beacon = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.7, 0.22, 0.32)), hangarTrimYellowMat);
    beacon.position.set(0, 3.08, 2.75);
    tg.add(beacon);

    for (const wz of [-2.85, -1.35, 2.75]) {
      for (const wx of [-1.22, 1.22]) {
        const wheel = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.52, 0.52, 0.38, 10)), tireMat);
        wheel.rotation.z = Math.PI * 0.5;
        wheel.position.set(wx, 0.52, wz);
        wheel.castShadow = true;
        tg.add(wheel);
      }
    }
    airbaseGroup.add(tg);
  };

  const spawnSupportVan = (vx: number, vz: number, rotY: number) => {
    const vg = new THREE.Group();
    vg.position.set(vx, 0.21, vz);
    vg.rotation.y = rotY;

    const body = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.2, 1.95, 5.4)), vanWhiteMat);
    body.position.set(0, 1.4, -0.3);
    body.castShadow = true;
    body.receiveShadow = true;
    vg.add(body);

    const nose = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.12, 1.25, 1.35)), vanWhiteMat);
    nose.position.set(0, 1.05, 2.75);
    nose.castShadow = true;
    vg.add(nose);

    const stripe = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.24, 0.26, 5.42)), hangarRoofMat);
    stripe.position.set(0, 1.25, -0.3);
    vg.add(stripe);

    const windshield = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.94, 0.78, 0.22)), vehicleGlassMat);
    windshield.position.set(0, 1.92, 2.38);
    windshield.rotation.x = -0.22;
    vg.add(windshield);

    const lightbar = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.15, 0.18, 0.28)), hangarTrimYellowMat);
    lightbar.position.set(0, 2.46, 1.65);
    vg.add(lightbar);

    for (const wz of [-1.85, 2.1]) {
      for (const wx of [-1.05, 1.05]) {
        const wheel = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.44, 0.44, 0.34, 10)), tireMat);
        wheel.rotation.z = Math.PI * 0.5;
        wheel.position.set(wx, 0.44, wz);
        wheel.castShadow = true;
        vg.add(wheel);
      }
    }
    airbaseGroup.add(vg);
  };

  const spawnGseCart = (vx: number, vz: number, rotY: number) => {
    const cg = new THREE.Group();
    cg.position.set(vx, 0.21, vz);
    cg.rotation.y = rotY;
    const hull = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.75, 1.15, 2.8)), truckYellowMat);
    hull.position.y = 0.88;
    hull.castShadow = true;
    cg.add(hull);
    const panel = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.8, 0.45, 0.9)), hangarRibMat);
    panel.position.set(0, 1.05, 0.65);
    cg.add(panel);
    for (const wz of [-0.95, 0.95]) {
      for (const wx of [-0.85, 0.85]) {
        const wheel = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.32, 0.32, 0.26, 8)), tireMat);
        wheel.rotation.z = Math.PI * 0.5;
        wheel.position.set(wx, 0.32, wz);
        cg.add(wheel);
      }
    }
    airbaseGroup.add(cg);
  };

  spawnFuelTankerTruck(-22, 29, Math.PI * 0.5);
  spawnFuelTankerTruck(21, -40, Math.PI * 0.5);
  spawnSupportVan(-13, -28, 0.08);
  spawnSupportVan(43, -28, -0.05);
  spawnSupportVan(53, -48, Math.PI * 0.5);
  spawnGseCart(-20, 6.5, 0.28);
  spawnGseCart(19, -32, -0.35);

  // === CONTINUOUS METALLIC CHAIN-LINK PERIMETER FENCE + STAFFED GATEHOUSE ===
  const fencePostMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.46, metalness: 0.58 }));
  const fenceMeshTex = trackTex(createChainLinkFenceTexture(maxAnisotropy, 12, 3));
  const fencePanelMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: fenceMeshTex,
      transparent: false,
      alphaTest: 0.36,
      side: THREE.DoubleSide,
      roughness: 0.55,
      metalness: 0.42,
    })
  );

  // Fence corners: X in [-66 .. +80], Z in [-76 .. +44]
  // Openings: South Main Gate X in [+8 .. +18] at Z=+44; East Taxiway Gate Z in [+2 .. +26] at X=+80
  const fenceSpans: Array<{ x1: number; z1: number; x2: number; z2: number }> = [
    { x1: -66, z1: -76, x2: 80, z2: -76 }, // North line
    { x1: -66, z1: -76, x2: -66, z2: 44 }, // West line
    { x1: -66, z1: 44, x2: 8, z2: 44 }, // South-West line
    { x1: 18, z1: 44, x2: 80, z2: 44 }, // South-East line
    { x1: 80, z1: -76, x2: 80, z2: 2 }, // East-North line
    { x1: 80, z1: 26, x2: 80, z2: 44 }, // East-South line
  ];

  const fencePostCoords: Array<{ x: number; z: number; yaw: number }> = [];
  const fencePanels: Array<{ x: number; z: number; len: number; yaw: number }> = [];

  for (const sp of fenceSpans) {
    const totalLen = Math.hypot(sp.x2 - sp.x1, sp.z2 - sp.z1);
    const segCount = Math.max(1, Math.round(totalLen / 6.0));
    const yaw = Math.atan2(sp.x2 - sp.x1, sp.z2 - sp.z1);
    for (let s = 0; s <= segCount; s++) {
      const t = s / segCount;
      fencePostCoords.push({
        x: THREE.MathUtils.lerp(sp.x1, sp.x2, t),
        z: THREE.MathUtils.lerp(sp.z1, sp.z2, t),
        yaw,
      });
      if (s < segCount) {
        const tMid = (s + 0.5) / segCount;
        fencePanels.push({
          x: THREE.MathUtils.lerp(sp.x1, sp.x2, tMid),
          z: THREE.MathUtils.lerp(sp.z1, sp.z2, tMid),
          len: totalLen / segCount,
          yaw,
        });
      }
    }
  }

  // Instanced Fence Posts + Outrigger Security Arms
  const fPostGeos: THREE.BufferGeometry[] = [];
  pushTransformedGeo(fPostGeos, new THREE.CylinderGeometry(0.08, 0.1, 3.55, 6), 0, 1.775, 0);
  pushTransformedGeo(fPostGeos, new THREE.CylinderGeometry(0.05, 0.05, 0.72, 5), 0.18, 3.68, 0, 0, 0, -0.55);
  const fPostGeo = mergeNormalizedGeos(fPostGeos)!;
  const fPostInst = new THREE.InstancedMesh(fPostGeo, fencePostMat, fencePostCoords.length);
  fPostInst.castShadow = true;
  fencePostCoords.forEach((fp, i) => {
    abDummy.position.set(fp.x, 0.05, fp.z);
    abDummy.rotation.set(0, fp.yaw, 0);
    abDummy.scale.setScalar(1);
    abDummy.updateMatrix();
    fPostInst.setMatrixAt(i, abDummy.matrix);
  });
  fPostInst.instanceMatrix.needsUpdate = true;
  fPostInst.computeBoundingSphere();
  airbaseGroup.add(fPostInst);

  // Instanced Woven Chain-Link Panels + Top/Bottom Structural Rails
  const fPanelGeo = trackGeo(new THREE.PlaneGeometry(1, 3.25));
  fPanelGeo.rotateY(Math.PI * 0.5); // Lies along local Z
  const fPanelInst = new THREE.InstancedMesh(fPanelGeo, fencePanelMat, fencePanels.length);
  const fRailGeo = trackGeo(new THREE.BoxGeometry(0.08, 0.09, 1));
  const fRailInst = new THREE.InstancedMesh(fRailGeo, fencePostMat, fencePanels.length * 2);
  fencePanels.forEach((fp, i) => {
    abDummy.position.set(fp.x, 1.78, fp.z);
    abDummy.rotation.set(0, fp.yaw, 0);
    abDummy.scale.set(1, 1, fp.len);
    abDummy.updateMatrix();
    fPanelInst.setMatrixAt(i, abDummy.matrix);

    abDummy.position.set(fp.x, 3.4, fp.z);
    abDummy.scale.set(1, 1, fp.len);
    abDummy.updateMatrix();
    fRailInst.setMatrixAt(i * 2, abDummy.matrix);

    abDummy.position.set(fp.x, 0.26, fp.z);
    abDummy.updateMatrix();
    fRailInst.setMatrixAt(i * 2 + 1, abDummy.matrix);
  });
  fPanelInst.instanceMatrix.needsUpdate = true;
  fPanelInst.computeBoundingSphere();
  fRailInst.instanceMatrix.needsUpdate = true;
  fRailInst.computeBoundingSphere();
  airbaseGroup.add(fPanelInst, fRailInst);

  // Taxiway Gate Warning Bollards (East Access Opening at X=+80, Z=+2 & +26)
  for (const bz of [2, 26]) {
    const bollard = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.32, 0.36, 2.2, 8)), hangarTrimYellowMat);
    bollard.position.set(80, 1.15, bz);
    bollard.castShadow = true;
    airbaseGroup.add(bollard);
    skyRedBeaconCoords.push({
      x: AIRBASE_CENTER.x + 80,
      y: baseGroundY + 2.35,
      z: AIRBASE_CENTER.z + bz,
      r: 0.22,
    });
  }

  // South Main Entrance Gatehouse ("Guarita") & Barrier Gate Arms
  const gateGroup = new THREE.Group();
  gateGroup.position.set(5.2, 0.1, 43.2);
  const gateBody = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(5.2, 3.2, 4.6)), concreteMat);
  gateBody.position.y = 1.6;
  gateBody.castShadow = true;
  gateBody.receiveShadow = true;
  gateGroup.add(gateBody);

  const gateRoof = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(6.2, 0.42, 5.6)), hangarRoofMat);
  gateRoof.position.y = 3.35;
  gateRoof.castShadow = true;
  gateGroup.add(gateRoof);

  const gateWin = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(5.3, 1.2, 3.4)), opsDarkWinMat);
  gateWin.position.y = 2.0;
  gateGroup.add(gateWin);

  // Red & white barrier arm spanning across entrance lane
  const barrierPost = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.55, 1.35, 0.55)), hangarTrimYellowMat);
  barrierPost.position.set(3.2, 0.68, 0.8);
  gateGroup.add(barrierPost);
  const barrierArm = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(5.2, 0.16, 0.16)), hangarRoofMat);
  barrierArm.position.set(5.8, 1.28, 0.8);
  barrierArm.rotation.z = 0.24; // Slightly raised welcoming helicopters/support trucks
  gateGroup.add(barrierArm);
  airbaseGroup.add(gateGroup);

  // 10 Tall Twin-Arm Apron Floodlight Poles around the Airbase Perimeter
  const airbaseLampMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xfff3d1,
      emissive: 0xffc86b,
      emissiveIntensity: 0.2,
      roughness: 0.3,
    })
  );
  nightWindowMats.push(airbaseLampMat);

  const abPoleGeos: THREE.BufferGeometry[] = [];
  pushTransformedGeo(abPoleGeos, new THREE.CylinderGeometry(0.14, 0.22, 9.6, 6), 0, 4.8, 0);
  pushTransformedGeo(abPoleGeos, new THREE.BoxGeometry(2.6, 0.22, 0.24), 0, 9.55, 0);
  const abPoleGeo = mergeNormalizedGeos(abPoleGeos)!;
  const abLampHeadGeo = trackGeo(new THREE.BoxGeometry(2.4, 0.18, 0.55));
  abLampHeadGeo.translate(0, 9.42, 0);

  const abLampCoords: Array<{ x: number; z: number; yaw: number }> = [
    { x: -60, z: -68, yaw: Math.PI * 0.25 },
    { x: -16, z: -70, yaw: 0 },
    { x: 18, z: -70, yaw: 0 },
    { x: 64, z: -70, yaw: -Math.PI * 0.25 },
    { x: 74, z: -26, yaw: Math.PI * 0.5 },
    { x: 74, z: 36, yaw: Math.PI * 0.5 },
    { x: 38, z: 38, yaw: 0 },
    { x: -10, z: 38, yaw: 0 },
    { x: -58, z: 38, yaw: -Math.PI * 0.25 },
    { x: -60, z: -14, yaw: Math.PI * 0.5 },
  ];
  const abPoleInst = new THREE.InstancedMesh(abPoleGeo, fencePostMat, abLampCoords.length);
  const abBulbInst = new THREE.InstancedMesh(abLampHeadGeo, airbaseLampMat, abLampCoords.length);
  abPoleInst.castShadow = true;
  abLampCoords.forEach((lc, i) => {
    abDummy.position.set(lc.x, 0.2, lc.z);
    abDummy.rotation.set(0, lc.yaw, 0);
    abDummy.scale.setScalar(1);
    abDummy.updateMatrix();
    abPoleInst.setMatrixAt(i, abDummy.matrix);
    abBulbInst.setMatrixAt(i, abDummy.matrix);
  });
  abPoleInst.instanceMatrix.needsUpdate = true;
  abPoleInst.computeBoundingSphere();
  abBulbInst.instanceMatrix.needsUpdate = true;
  abBulbInst.computeBoundingSphere();
  airbaseGroup.add(abPoleInst, abBulbInst);

  // 2 Auxiliary Standby Helipads near Airbase HQ for Wingman 1 (Eli 1) & Wingman 2 (Eli 2)
  const auxPadTex = trackTex(createHelipadTexture(maxAnisotropy, 'standard'));
  const auxPadMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: auxPadTex,
      roughness: 0.88,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
  );
  const auxApronGeo = trackGeo(new THREE.BoxGeometry(20.5, 0.16, 20.5));
  const auxPadGeo = trackGeo(new THREE.BoxGeometry(17.5, 0.28, 17.5));
  const auxCornerGeo = trackGeo(new THREE.BoxGeometry(18.3, 0.22, 18.3));

  for (const auxPad of PARTNER_BASE_PADS) {
    const padGroundY = getTerrainHeight(auxPad.x, auxPad.z);

    const auxApron = new THREE.Mesh(auxApronGeo, apronMat);
    auxApron.position.set(auxPad.x, padGroundY + 0.08, auxPad.z);
    auxApron.receiveShadow = true;
    root.add(auxApron);

    const auxAccentRim = new THREE.Mesh(
      auxCornerGeo,
      trackMat(
        new THREE.MeshStandardMaterial({
          color: auxPad.accentHex,
          roughness: 0.65,
          metalness: 0.1,
        })
      )
    );
    auxAccentRim.position.set(auxPad.x, padGroundY + 0.11, auxPad.z);
    auxAccentRim.receiveShadow = true;
    root.add(auxAccentRim);

    const auxSlab = new THREE.Mesh(auxPadGeo, auxPadMat);
    auxSlab.position.set(auxPad.x, padGroundY + 0.14, auxPad.z);
    auxSlab.receiveShadow = true;
    root.add(auxSlab);
    raycastTargets.push(auxSlab);

    addHelipadPerimeterLights(root, auxPad.x, padGroundY + 0.36, auxPad.z, 8.2);
  }

  // === 4B. DEDICATED FIGHTER JET RUNWAY (RWY 36/18, 1160m x 40m) + TAXIWAY ===
  const rwyGroundY = RUNWAY_SPEC.groundY;
  const rwyX = RUNWAY_SPEC.x;
  const rwyZ = RUNWAY_SPEC.zCenter;
  const rwyW = RUNWAY_SPEC.width;
  const rwyL = RUNWAY_SPEC.length;

  const rwyShoulderMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x3b444f, roughness: 0.94, metalness: 0.0 })
  );
  const rwyAsphaltMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x202731,
      roughness: 0.88,
      metalness: 0.04,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
  );
  const rwyWhiteMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xf1f5f9,
      roughness: 0.72,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    })
  );
  const rwyYellowMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xfacc15,
      roughness: 0.7,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    })
  );

  const rwyShoulder = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(rwyW + 14, 0.16, rwyL + 44)),
    rwyShoulderMat
  );
  rwyShoulder.position.set(rwyX, rwyGroundY + 0.07, rwyZ);
  rwyShoulder.receiveShadow = true;
  root.add(rwyShoulder);

  const rwySlab = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(rwyW, 0.28, rwyL)), rwyAsphaltMat);
  rwySlab.position.set(rwyX, rwyGroundY + 0.14, rwyZ);
  rwySlab.receiveShadow = true;
  root.add(rwySlab);
  raycastTargets.push(rwySlab);

  // Taxiway apron connector from Airbase HQ east edge to South Runway threshold
  const twLen = RUNWAY_SPEC.taxiway.x2 - RUNWAY_SPEC.taxiway.x1;
  const twCenterX = (RUNWAY_SPEC.taxiway.x1 + RUNWAY_SPEC.taxiway.x2) * 0.5;
  const twSlab = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(twLen, 0.26, RUNWAY_SPEC.taxiway.width)),
    rwyAsphaltMat
  );
  twSlab.position.set(twCenterX, rwyGroundY + 0.13, RUNWAY_SPEC.taxiway.z);
  twSlab.receiveShadow = true;
  root.add(twSlab);
  raycastTargets.push(twSlab);

  const twStripe = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(twLen - 6, 0.03, 0.48)),
    rwyYellowMat
  );
  twStripe.position.set(twCenterX, rwyGroundY + 0.275, RUNWAY_SPEC.taxiway.z);
  root.add(twStripe);

  // Merged white runway markings (1 draw call: edge stripes, piano keys, aiming blocks, centerline, 36/18 numbers)
  const rwyMarkGeos: THREE.BufferGeometry[] = [];
  const pushMarkRect = (cx: number, cz: number, mw: number, ml: number) => {
    const g = new THREE.PlaneGeometry(mw, ml);
    g.rotateX(-Math.PI / 2);
    g.translate(cx, rwyGroundY + 0.295, cz);
    rwyMarkGeos.push(g);
  };

  // Side edge stripes
  for (const side of [-1, 1]) {
    pushMarkRect(rwyX + side * (rwyW * 0.5 - 1.35), rwyZ, 0.85, rwyL - 12);
  }
  // Threshold end bars & piano keys (North = 18, South = 36)
  for (const endDir of [-1, 1]) {
    const endZ = rwyZ + endDir * (rwyL * 0.5 - 8);
    pushMarkRect(rwyX, endZ, rwyW - 3.6, 1.8);
    const keyBaseZ = rwyZ + endDir * (rwyL * 0.5 - 32);
    for (let k = -4; k <= 4; k++) {
      if (k === 0) continue;
      pushMarkRect(rwyX + k * 3.8, keyBaseZ, 1.75, 28);
    }
    // Aiming point blocks (~175m inward)
    const aimZ = rwyZ + endDir * (rwyL * 0.5 - 185);
    for (const side of [-1, 1]) {
      pushMarkRect(rwyX + side * 8.2, aimZ, 3.8, 34);
    }
  }
  // Dashed runway centerline
  for (let z = RUNWAY_SPEC.zMin + 132; z <= RUNWAY_SPEC.zMax - 132; z += 44) {
    pushMarkRect(rwyX, z, 0.9, 24);
  }

  // Crisp 7-segment runway designators ('36' at South end facing North, '18' at North end facing South)
  const pushSevenSegDigit = (
    cx: number,
    cz: number,
    digit: string,
    flipDir: 1 | -1,
    dw = 6.5,
    dh = 14.0,
    stroke = 1.45
  ) => {
    const segMap: Record<string, string> = {
      '1': 'BC',
      '3': 'ABCDG',
      '6': 'ACDEFG',
      '8': 'ABCDEFG',
    };
    const segs = segMap[digit] || '';
    const hw = dw * 0.5;
    const hh = dh * 0.5;
    const addH = (yOff: number) => pushMarkRect(cx, cz + flipDir * yOff, dw, stroke);
    const addV = (xSide: number, yOff: number) =>
      pushMarkRect(cx + flipDir * xSide * (hw - stroke * 0.5), cz + flipDir * yOff, stroke, hh);
    if (segs.includes('A')) addH(-hh + stroke * 0.5);
    if (segs.includes('G')) addH(0);
    if (segs.includes('D')) addH(hh - stroke * 0.5);
    if (segs.includes('B')) addV(1, -hh * 0.5);
    if (segs.includes('C')) addV(1, hh * 0.5);
    if (segs.includes('F')) addV(-1, -hh * 0.5);
    if (segs.includes('E')) addV(-1, hh * 0.5);
  };
  // South end ("36", oriented upright as pilot looks North -Z)
  pushSevenSegDigit(rwyX - 5.0, RUNWAY_SPEC.zMax - 76, '3', 1);
  pushSevenSegDigit(rwyX + 5.0, RUNWAY_SPEC.zMax - 76, '6', 1);
  // North end ("18", oriented upright as pilot approaches South +Z)
  pushSevenSegDigit(rwyX + 5.0, RUNWAY_SPEC.zMin + 76, '1', -1);
  pushSevenSegDigit(rwyX - 5.0, RUNWAY_SPEC.zMin + 76, '8', -1);

  const mergedRwyMarkGeo = trackGeo(mergeGeometries(rwyMarkGeos, false));
  rwyMarkGeos.forEach((g) => g.dispose());
  const rwyMarkMesh = new THREE.Mesh(mergedRwyMarkGeo, rwyWhiteMat);
  rwyMarkMesh.receiveShadow = true;
  root.add(rwyMarkMesh);

  // Lightweight Instanced Runway Edge & Threshold Lights
  const rwyLightGeo = trackGeo(new THREE.SphereGeometry(0.28, 7, 6));
  const rwyEdgeWhiteMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xfffbeb,
      emissive: 0xffe8a3,
      emissiveIntensity: 1.1,
      roughness: 0.2,
    })
  );
  const rwyThreshGreenMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x4ade80,
      emissive: 0x22c55e,
      emissiveIntensity: 1.4,
      roughness: 0.2,
    })
  );
  const rwyEndRedMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xf87171,
      emissive: 0xef4444,
      emissiveIntensity: 1.4,
      roughness: 0.2,
    })
  );

  const rwyEdgeCoords: Array<{ x: number; z: number }> = [];
  for (let lz = RUNWAY_SPEC.zMin + 24; lz <= RUNWAY_SPEC.zMax - 24; lz += 46) {
    rwyEdgeCoords.push({ x: rwyX - rwyW * 0.5 - 0.85, z: lz });
    rwyEdgeCoords.push({ x: rwyX + rwyW * 0.5 + 0.85, z: lz });
  }
  const rwyEdgeInst = new THREE.InstancedMesh(rwyLightGeo, rwyEdgeWhiteMat, rwyEdgeCoords.length);
  const rwyThreshCoords: Array<{ x: number; z: number }> = [];
  const rwyRedCoords: Array<{ x: number; z: number }> = [];
  for (let kx = -18; kx <= 18; kx += 4.5) {
    rwyThreshCoords.push({ x: rwyX + kx, z: RUNWAY_SPEC.zMin + 2.0 });
    rwyThreshCoords.push({ x: rwyX + kx, z: RUNWAY_SPEC.zMax - 2.0 });
    rwyRedCoords.push({ x: rwyX + kx, z: RUNWAY_SPEC.zMin - 2.5 });
    rwyRedCoords.push({ x: rwyX + kx, z: RUNWAY_SPEC.zMax + 2.5 });
  }
  const rwyThreshInst = new THREE.InstancedMesh(
    rwyLightGeo,
    rwyThreshGreenMat,
    rwyThreshCoords.length
  );
  const rwyRedInst = new THREE.InstancedMesh(rwyLightGeo, rwyEndRedMat, rwyRedCoords.length);
  const rwyBulbDummy = new THREE.Object3D();
  for (let i = 0; i < rwyEdgeCoords.length; i++) {
    rwyBulbDummy.position.set(rwyEdgeCoords[i].x, rwyGroundY + 0.34, rwyEdgeCoords[i].z);
    rwyBulbDummy.updateMatrix();
    rwyEdgeInst.setMatrixAt(i, rwyBulbDummy.matrix);
  }
  for (let i = 0; i < rwyThreshCoords.length; i++) {
    rwyBulbDummy.position.set(rwyThreshCoords[i].x, rwyGroundY + 0.34, rwyThreshCoords[i].z);
    rwyBulbDummy.updateMatrix();
    rwyThreshInst.setMatrixAt(i, rwyBulbDummy.matrix);
  }
  for (let i = 0; i < rwyRedCoords.length; i++) {
    rwyBulbDummy.position.set(rwyRedCoords[i].x, rwyGroundY + 0.34, rwyRedCoords[i].z);
    rwyBulbDummy.updateMatrix();
    rwyRedInst.setMatrixAt(i, rwyBulbDummy.matrix);
  }
  rwyEdgeInst.instanceMatrix.needsUpdate = true;
  rwyThreshInst.instanceMatrix.needsUpdate = true;
  rwyRedInst.instanceMatrix.needsUpdate = true;
  root.add(rwyEdgeInst, rwyThreshInst, rwyRedInst);

  // === 5. METROPOLITAN ROAD NETWORK, CROSSWALK INTERSECTIONS, 5 ROUNDABOUTS, RAISED SIDEWALKS & HIGHWAYS ===
  const urbanY = 3.04;
  const cityFixedMeshes = new Set<THREE.Object3D>();
  const cityUnifiedSolidsGeos: THREE.BufferGeometry[] = [];
  const cityEmissiveGeos: THREE.BufferGeometry[] = [];

  const mainAvenueTex = trackTex(createRoadSurfaceTexture(maxAnisotropy, 'avenue'));
  const secStreetTex = trackTex(createRoadSurfaceTexture(maxAnisotropy, 'street'));
  const highwayTex = trackTex(createRoadSurfaceTexture(maxAnisotropy, 'highway'));
  const intersectionTex = trackTex(createIntersectionTexture(maxAnisotropy));
  const roundaboutTex = trackTex(createRoundaboutTexture(maxAnisotropy));
  const sidewalkTex = trackTex(createSidewalkTexture(maxAnisotropy));
  const parkingLotTex = trackTex(createParkingLotTexture(maxAnisotropy));
  const boardwalkTex = trackTex(createBoardwalkTexture(maxAnisotropy));

  const makeRoadMat = (tex: THREE.CanvasTexture, offsetFactor = -1) =>
    trackMat(
      new THREE.MeshLambertMaterial({
        map: tex,
        polygonOffset: true,
        polygonOffsetFactor: offsetFactor,
        polygonOffsetUnits: offsetFactor,
      })
    );

  const mainAvenueMat = makeRoadMat(mainAvenueTex, -1);
  const secStreetMat = makeRoadMat(secStreetTex, -1);
  const highwayMat = makeRoadMat(highwayTex, -1);
  const intersectionMat = makeRoadMat(intersectionTex, -2);
  const roundaboutMat = makeRoadMat(roundaboutTex, -2);
  const sidewalkTopMat = makeRoadMat(sidewalkTex, -1);
  const parkingLotMat = makeRoadMat(parkingLotTex, -2);
  const boardwalkMat = makeRoadMat(boardwalkTex, -1);

  const stripeMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xfef08a,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    })
  );

  const makeUVRoadQuad = (
    cx: number,
    y: number,
    cz: number,
    widthAcross: number,
    lengthAlong: number,
    axis: 'ns' | 'ew',
    tileMeters: number
  ): THREE.BufferGeometry => {
    const geo = new THREE.PlaneGeometry(widthAcross, lengthAlong);
    const uv = geo.attributes.uv as THREE.BufferAttribute;
    const vScale = lengthAlong / tileMeters;
    for (let i = 0; i < uv.count; i++) {
      uv.setY(i, uv.getY(i) * vScale);
    }
    geo.rotateX(-Math.PI / 2);
    if (axis === 'ew') {
      geo.rotateY(Math.PI / 2);
    }
    geo.translate(cx, y, cz);
    return geo;
  };

  const mainAvenueGeos: THREE.BufferGeometry[] = [];
  const secStreetGeos: THREE.BufferGeometry[] = [];
  const intersectionGeos: THREE.BufferGeometry[] = [];
  const roundaboutGeos: THREE.BufferGeometry[] = [];
  const highwayGeos: THREE.BufferGeometry[] = [];
  const sidewalkTopGeos: THREE.BufferGeometry[] = [];
  const parkingLotGeos: THREE.BufferGeometry[] = [];
  const mergedStripeGeos: THREE.BufferGeometry[] = [];

  const roadMinX = URBAN_NS_AXES[0] - 8;
  const roadMaxX = URBAN_NS_AXES[URBAN_NS_AXES.length - 1] + 8;
  const roadMinZ = URBAN_EW_AXES[0] - 8;
  const roadMaxZ = URBAN_EW_AXES[URBAN_EW_AXES.length - 1] + 8;

  // Build valid intersection crosswalk pads & traffic signal positions from Single Source of Truth (PAVED_URBAN_GRAPH)
  const majorSignalNodes: Array<{ x: number; z: number; hwX: number; hwZ: number }> = [];
  for (const ix of PAVED_URBAN_GRAPH.intersections) {
    const padGeo = new THREE.PlaneGeometry(ix.padW, ix.padD);
    padGeo.rotateX(-Math.PI / 2);
    padGeo.translate(ix.x, ix.surfaceY, ix.z);
    intersectionGeos.push(padGeo);

    if (ix.isMajorSignal) {
      majorSignalNodes.push({ x: ix.x, z: ix.z, hwX: ix.hwX, hwZ: ix.hwZ });
    }
  }

  // Emit exact paved urban avenue & street spans matching LivingWorldSystem & SpecialMissionsSystem 1:1
  for (const edge of PAVED_URBAN_GRAPH.edges) {
    const len = edge.endS - edge.startS;
    if (len < 5) continue;
    const mid = (edge.startS + edge.endS) * 0.5;
    const targetBucket = edge.isMainAvenue ? mainAvenueGeos : secStreetGeos;
    targetBucket.push(
      makeUVRoadQuad(
        edge.axis === 'ns' ? edge.coord : mid,
        edge.surfaceY,
        edge.axis === 'ns' ? mid : edge.coord,
        edge.width,
        len,
        edge.axis,
        edge.tileMeters
      )
    );
  }

  // Emit Mid-Block Local Neighborhood Cross-Streets & their Intersection Crosswalk Pads
  const localByCell = new Map<string, { ns?: typeof URBAN_BLOCK_LAYOUT.localStreets[number]; ew?: typeof URBAN_BLOCK_LAYOUT.localStreets[number] }>();
  for (const ls of URBAN_BLOCK_LAYOUT.localStreets) {
    const key =
      ls.axis === 'ns'
        ? `${Math.round(ls.coord)}_${Math.round((ls.start + ls.end) * 0.5)}`
        : `${Math.round((ls.start + ls.end) * 0.5)}_${Math.round(ls.coord)}`;
    let entry = localByCell.get(key);
    if (!entry) {
      entry = {};
      localByCell.set(key, entry);
    }
    if (ls.axis === 'ns') entry.ns = ls;
    else entry.ew = ls;
  }
  localByCell.forEach(({ ns, ew }) => {
    if (ns && ew) {
      const padW = ns.halfWidth * 2 + 1.6;
      const padD = ew.halfWidth * 2 + 1.6;
      const pad = new THREE.PlaneGeometry(padW, padD);
      pad.rotateX(-Math.PI / 2);
      pad.translate(ns.coord, urbanY + 0.012, ew.coord);
      intersectionGeos.push(pad);

      const hwE = ew.halfWidth + 0.8;
      if (ew.coord - hwE - ns.start >= 4) {
        const len = ew.coord - hwE - ns.start;
        secStreetGeos.push(
          makeUVRoadQuad(ns.coord, urbanY, ns.start + len * 0.5, ns.halfWidth * 2, len, 'ns', 18)
        );
      }
      if (ns.end - (ew.coord + hwE) >= 4) {
        const len = ns.end - (ew.coord + hwE);
        secStreetGeos.push(
          makeUVRoadQuad(ns.coord, urbanY, ew.coord + hwE + len * 0.5, ns.halfWidth * 2, len, 'ns', 18)
        );
      }

      const hwN = ns.halfWidth + 0.8;
      if (ns.coord - hwN - ew.start >= 4) {
        const len = ns.coord - hwN - ew.start;
        secStreetGeos.push(
          makeUVRoadQuad(ew.start + len * 0.5, urbanY, ew.coord, ew.halfWidth * 2, len, 'ew', 18)
        );
      }
      if (ew.end - (ns.coord + hwN) >= 4) {
        const len = ew.end - (ns.coord + hwN);
        secStreetGeos.push(
          makeUVRoadQuad(ns.coord + hwN + len * 0.5, urbanY, ew.coord, ew.halfWidth * 2, len, 'ew', 18)
        );
      }
    } else if (ns) {
      const len = ns.end - ns.start;
      if (len >= 6) {
        secStreetGeos.push(
          makeUVRoadQuad(ns.coord, urbanY, (ns.start + ns.end) * 0.5, ns.halfWidth * 2, len, 'ns', 18)
        );
      }
    } else if (ew) {
      const len = ew.end - ew.start;
      if (len >= 6) {
        secStreetGeos.push(
          makeUVRoadQuad((ew.start + ew.end) * 0.5, urbanY, ew.coord, ew.halfWidth * 2, len, 'ew', 18)
        );
      }
    }
  });

  // 5 Highway Interchange Roundabouts (Rotatórias) with Landscaped Center Islands
  const urbanTreePositions: Array<{ x: number; y: number; z: number; scale: number; yaw: number }> = [];
  for (const rb of URBAN_ROUNDABOUTS) {
    const ringGeo = new THREE.RingGeometry(rb.innerRadius, rb.outerRadius, 40);
    ringGeo.rotateX(-Math.PI / 2);
    const posAttr = ringGeo.attributes.position as THREE.BufferAttribute;
    const uvAttr = ringGeo.attributes.uv as THREE.BufferAttribute;
    const invDia = 1 / (rb.outerRadius * 2);
    for (let i = 0; i < posAttr.count; i++) {
      uvAttr.setXY(i, 0.5 + posAttr.getX(i) * invDia, 0.5 + posAttr.getZ(i) * invDia);
    }
    ringGeo.translate(rb.x, urbanY + 0.018, rb.z);
    roundaboutGeos.push(ringGeo);

    // Raised concrete curb ring + green landscaped island + sculptural centerpiece
    pushTransformedGeo(
      cityUnifiedSolidsGeos,
      new THREE.CylinderGeometry(rb.innerRadius + 0.2, rb.innerRadius + 0.45, 0.34, 24),
      rb.x,
      urbanY + 0.16,
      rb.z,
      0,
      0,
      0,
      1,
      1,
      1,
      0xb6c0cc
    );
    pushTransformedGeo(
      cityUnifiedSolidsGeos,
      new THREE.CylinderGeometry(rb.innerRadius - 0.55, rb.innerRadius - 0.4, 0.4, 24),
      rb.x,
      urbanY + 0.19,
      rb.z,
      0,
      0,
      0,
      1,
      1,
      1,
      0x3b8238
    );
    pushTransformedGeo(
      cityUnifiedSolidsGeos,
      new THREE.CylinderGeometry(1.8, 2.5, 1.35, 10),
      rb.x,
      urbanY + 0.9,
      rb.z,
      0,
      0,
      0,
      1,
      1,
      1,
      0xcbd5e1
    );
    pushTransformedGeo(
      cityUnifiedSolidsGeos,
      new THREE.CylinderGeometry(0.42, 0.75, 4.8, 8),
      rb.x,
      urbanY + 3.6,
      rb.z,
      0,
      0,
      0,
      1,
      1,
      1,
      0xe2e8f0
    );
    for (let k = 0; k < 4; k++) {
      const ka = (k / 4) * Math.PI * 2 + 0.4;
      urbanTreePositions.push({
        x: rb.x + Math.cos(ka) * (rb.innerRadius * 0.58),
        y: urbanY + 0.36,
        z: rb.z + Math.sin(ka) * (rb.innerRadius * 0.58),
        scale: 0.92,
        yaw: ka,
      });
    }
  }

  // === 5-HW. TEXTURED INTER-BIOME CONTINENTAL HIGHWAYS (City <-> Beach, Amazon, Snow & Desert) ===
  const makeUVRibbonGeo = (
    pts: Array<{ x: number; z: number }>,
    halfW: number,
    yLift: number,
    tileMeters: number,
    startTrim = 0
  ): THREE.BufferGeometry => {
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    let vertCursor = 0;
    let cumDist = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.hypot(dx, dz) || 1;
      const prevDist = cumDist;
      cumDist += len;
      if (cumDist <= startTrim) continue;

      const nx = -dz / len;
      const nz = dx / len;
      let ax = a.x;
      let az = a.z;
      let segLen = len;
      if (prevDist < startTrim) {
        const clipT = (startTrim - prevDist) / len;
        ax = a.x + dx * clipT;
        az = a.z + dz * clipT;
        segLen = len * (1 - clipT);
      }

      const rA = getRiverSample(ax, az);
      const rB = getRiverSample(b.x, b.z);
      const bridgeLiftA =
        rA.dist < rA.halfWidth * 1.9
          ? rA.waterY + 1.85 * (1 - THREE.MathUtils.smoothstep(rA.dist, rA.halfWidth * 0.9, rA.halfWidth * 1.9))
          : -999;
      const bridgeLiftB =
        rB.dist < rB.halfWidth * 1.9
          ? rB.waterY + 1.85 * (1 - THREE.MathUtils.smoothstep(rB.dist, rB.halfWidth * 0.9, rB.halfWidth * 1.9))
          : -999;
      const ay = Math.max(2.6, getTerrainHeight(ax, az), bridgeLiftA) + yLift;
      const by = Math.max(2.6, getTerrainHeight(b.x, b.z), bridgeLiftB) + yLift;

      const v0 = (cumDist - segLen) / tileMeters;
      const v1 = cumDist / tileMeters;

      positions.push(
        ax - nx * halfW, ay, az - nz * halfW,
        ax + nx * halfW, ay, az + nz * halfW,
        b.x - nx * halfW, by, b.z - nz * halfW,
        b.x + nx * halfW, by, b.z + nz * halfW
      );
      uvs.push(0, v0, 1, v0, 0, v1, 1, v1);
      indices.push(
        vertCursor, vertCursor + 2, vertCursor + 1,
        vertCursor + 1, vertCursor + 2, vertCursor + 3
      );
      vertCursor += 4;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  };

  for (const hw of PAVED_HIGHWAYS) {
    const pts = hw.pts;
    if (pts.length < 2) continue;
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    let vertCursor = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const v0 = a.cumDist / hw.tileMeters;
      const v1 = (a.cumDist + a.segLen) / hw.tileMeters;
      positions.push(
        a.x - a.nx * hw.halfWidth, a.y, a.z - a.nz * hw.halfWidth,
        a.x + a.nx * hw.halfWidth, a.y, a.z + a.nz * hw.halfWidth,
        b.x - b.nx * hw.halfWidth, b.y, b.z - b.nz * hw.halfWidth,
        b.x + b.nx * hw.halfWidth, b.y, b.z + b.nz * hw.halfWidth
      );
      uvs.push(0, v0, 1, v0, 0, v1, 1, v1);
      indices.push(
        vertCursor, vertCursor + 2, vertCursor + 1,
        vertCursor + 1, vertCursor + 2, vertCursor + 3
      );
      vertCursor += 4;
    }
    const hwGeo = new THREE.BufferGeometry();
    hwGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    hwGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    hwGeo.setIndex(indices);
    hwGeo.computeVertexNormals();
    highwayGeos.push(hwGeo);
  }

  // === 5-SW. RAISED CONCRETE SIDEWALKS (+0.25m ABOVE ASPHALT WITH CURBS & CURVED ROUNDABOUT CORNERS) ===
  const buildSidewalkShape = (
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number
  ): THREE.Shape | null => {
    const corners: Array<{ x: number; z: number }> = [
      { x: minX, z: maxZ }, // SW
      { x: maxX, z: maxZ }, // SE
      { x: maxX, z: minZ }, // NE
      { x: minX, z: minZ }, // NW
    ];
    let clippedCornerIdx = -1;
    let clipRb: (typeof URBAN_ROUNDABOUTS)[number] | null = null;
    for (let ci = 0; ci < 4; ci++) {
      const c = corners[ci];
      for (const rb of URBAN_ROUNDABOUTS) {
        if (Math.hypot(c.x - rb.x, c.z - rb.z) < rb.outerRadius + 1.0) {
          clippedCornerIdx = ci;
          clipRb = rb;
          break;
        }
      }
      if (clipRb) break;
    }

    const shape = new THREE.Shape();
    if (!clipRb || clippedCornerIdx === -1) {
      shape.moveTo(minX, -maxZ);
      shape.lineTo(maxX, -maxZ);
      shape.lineTo(maxX, -minZ);
      shape.lineTo(minX, -minZ);
      shape.closePath();
      return shape;
    }

    const R = clipRb.outerRadius;
    const pts2d: Array<[number, number]> = [];
    for (let ci = 0; ci < 4; ci++) {
      const c = corners[ci];
      if (ci !== clippedCornerIdx) {
        pts2d.push([c.x, -c.z]);
        continue;
      }
      const prev = corners[(ci + 3) % 4];
      const next = corners[(ci + 1) % 4];
      // Find circle intersection along prev->c edge and c->next edge
      const intersectSeg = (a: { x: number; z: number }, b: { x: number; z: number }) => {
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const fx = a.x - clipRb!.x;
        const fz = a.z - clipRb!.z;
        const A = dx * dx + dz * dz;
        const B = 2 * (fx * dx + fz * dz);
        const C = fx * fx + fz * fz - R * R;
        const disc = Math.max(0, B * B - 4 * A * C);
        const sqrtD = Math.sqrt(disc);
        const t1 = (-B - sqrtD) / (2 * A);
        const t2 = (-B + sqrtD) / (2 * A);
        const t = t1 >= 0 && t1 <= 1 ? t1 : Math.max(0, Math.min(1, t2));
        return { x: a.x + dx * t, z: a.z + dz * t };
      };
      const pIn = intersectSeg(prev, c);
      const pOut = intersectSeg(c, next);
      let aStart = Math.atan2(pIn.z - clipRb.z, pIn.x - clipRb.x);
      let aEnd = Math.atan2(pOut.z - clipRb.z, pOut.x - clipRb.x);
      let diff = aEnd - aStart;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      const steps = 8;
      for (let s = 0; s <= steps; s++) {
        const ang = aStart + diff * (s / steps);
        pts2d.push([clipRb.x + Math.cos(ang) * R, -(clipRb.z + Math.sin(ang) * R)]);
      }
    }
    shape.moveTo(pts2d[0][0], pts2d[0][1]);
    for (let i = 1; i < pts2d.length; i++) {
      shape.lineTo(pts2d[i][0], pts2d[i][1]);
    }
    shape.closePath();
    return shape;
  };

  for (const sr of URBAN_BLOCK_LAYOUT.sidewalkRects) {
    const w = sr.maxX - sr.minX;
    const d = sr.maxZ - sr.minZ;
    let hasClip = false;
    for (const rb of URBAN_ROUNDABOUTS) {
      if (
        sr.minX < rb.x + rb.outerRadius + 2 &&
        sr.maxX > rb.x - rb.outerRadius - 2 &&
        sr.minZ < rb.z + rb.outerRadius + 2 &&
        sr.maxZ > rb.z - rb.outerRadius - 2
      ) {
        hasClip = true;
        break;
      }
    }

    if (!hasClip) {
      const cx = (sr.minX + sr.maxX) * 0.5;
      const cz = (sr.minZ + sr.maxZ) * 0.5;
      // Concrete curb slab (+0.25m above road surface)
      pushTransformedGeo(
        cityUnifiedSolidsGeos,
        new THREE.BoxGeometry(w, 0.25, d),
        cx,
        urbanY + 0.115,
        cz,
        0,
        0,
        0,
        1,
        1,
        1,
        0x99a5b4
      );
      // Tiled light-concrete top paving
      const topQuad = new THREE.PlaneGeometry(w, d);
      const uv = topQuad.attributes.uv as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) {
        uv.setXY(i, uv.getX(i) * (w / 18), uv.getY(i) * (d / 18));
      }
      topQuad.rotateX(-Math.PI / 2);
      topQuad.translate(cx, urbanY + 0.25, cz);
      sidewalkTopGeos.push(topQuad);
    } else {
      const shape = buildSidewalkShape(sr.minX, sr.maxX, sr.minZ, sr.maxZ);
      if (!shape) continue;
      const extrude = new THREE.ExtrudeGeometry(shape, { depth: 0.25, bevelEnabled: false, steps: 1 });
      extrude.rotateX(-Math.PI / 2);
      pushTransformedGeo(cityUnifiedSolidsGeos, extrude, 0, urbanY - 0.01, 0, 0, 0, 0, 1, 1, 1, 0x99a5b4);

      const topShape = new THREE.ShapeGeometry(shape);
      topShape.rotateX(-Math.PI / 2);
      const pos = topShape.attributes.position as THREE.BufferAttribute;
      const uv = topShape.attributes.uv as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        uv.setXY(i, pos.getX(i) / 18, pos.getZ(i) / 18);
      }
      topShape.translate(0, urbanY + 0.25, 0);
      sidewalkTopGeos.push(topShape);
    }
  }

  const registerRoadMesh = (geos: THREE.BufferGeometry[], mat: THREE.Material) => {
    const merged = mergeNormalizedGeos(geos);
    if (!merged) return;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    root.add(mesh);
    cityFixedMeshes.add(mesh);
  };

  registerRoadMesh(mainAvenueGeos, mainAvenueMat);
  registerRoadMesh(secStreetGeos, secStreetMat);
  registerRoadMesh(intersectionGeos, intersectionMat);
  registerRoadMesh(roundaboutGeos, roundaboutMat);
  registerRoadMesh(highwayGeos, highwayMat);
  registerRoadMesh(sidewalkTopGeos, sidewalkTopMat);

  // === 5A. GRAND URBAN PARK + ARENA CENTRAL STADIUM + URBAN PLAZAS + PARKING LOTS ===
  const parkW = PARK_RECT.maxX - PARK_RECT.minX;
  const parkD = PARK_RECT.maxZ - PARK_RECT.minZ;
  const parkCx = (PARK_RECT.minX + PARK_RECT.maxX) / 2;
  const parkCz = (PARK_RECT.minZ + PARK_RECT.maxZ) / 2;

  pushTransformedGeo(cityUnifiedSolidsGeos, new THREE.BoxGeometry(parkW, 0.25, parkD), parkCx, 3.05, parkCz, 0, 0, 0, 1, 1, 1, 0x3b8238);
  pushTransformedGeo(cityUnifiedSolidsGeos, new THREE.BoxGeometry(parkW - 8, 0.3, 4.4), parkCx, 3.08, parkCz, 0, 0, 0, 1, 1, 1, 0xbfaf90);
  pushTransformedGeo(cityUnifiedSolidsGeos, new THREE.BoxGeometry(4.4, 0.3, parkD - 8), -4, 3.08, parkCz, 0, 0, 0, 1, 1, 1, 0xbfaf90);

  // Ornamental Park Lake Rim, Water, Wooden Footbridge & Fountain
  pushTransformedGeo(
    cityUnifiedSolidsGeos,
    new THREE.CylinderGeometry(1, 1.04, 0.45, 24),
    PARK_POND_POS.x,
    3.22,
    PARK_POND_POS.z,
    0,
    0,
    0,
    PARK_POND_POS.rx,
    1,
    PARK_POND_POS.rz,
    0x9aa8b8
  );

  const pondWater = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.95, 0.95, 0.48, 24)), lakeMat);
  pondWater.position.set(PARK_POND_POS.x, 3.28, PARK_POND_POS.z);
  pondWater.scale.set(PARK_POND_POS.rx, 1, PARK_POND_POS.rz);
  root.add(pondWater);

  pushTransformedGeo(cityUnifiedSolidsGeos, new THREE.BoxGeometry(PARK_POND_POS.rx * 2.08, 0.45, 3.6), PARK_POND_POS.x, 4.1, PARK_POND_POS.z, 0, 0, 0, 1, 1, 1, 0x99653a);
  for (const rz of [-1.65, 1.65]) {
    pushTransformedGeo(cityUnifiedSolidsGeos, new THREE.BoxGeometry(PARK_POND_POS.rx * 2.04, 0.95, 0.22), PARK_POND_POS.x, 4.7, PARK_POND_POS.z + rz, 0, 0, 0, 1, 1, 1, 0x723e1d);
  }
  pushTransformedGeo(cityUnifiedSolidsGeos, new THREE.ConeGeometry(1.1, 4.2, 8), PARK_POND_POS.x, 5.4, PARK_POND_POS.z - 12, 0, 0, 0, 1, 1, 1, 0xcbe9f8);

  // Urban Stadium ("Arena Central") merged directly into cityUnifiedSolidsGeos!
  const stadScaleX = STADIUM_POS.rx / 36;
  const stadScaleZ = STADIUM_POS.rz / 36;
  const stX = STADIUM_POS.x;
  const stY = 3.06;
  const stZ = STADIUM_POS.z;

  const stadiumFloodMat = trackMat(
    new THREE.MeshLambertMaterial({
      color: 0xe2e8f0,
      emissive: 0xfff8dc,
      emissiveIntensity: 0,
    })
  );

  // Outer Stadium Bowl Wall
  pushTransformedGeo(
    cityUnifiedSolidsGeos,
    new THREE.CylinderGeometry(35.5, 34.0, 14.5, 28, 1, true),
    stX,
    stY + 7.25,
    stZ,
    0,
    0,
    0,
    stadScaleX,
    1,
    stadScaleZ,
    0xb8c3cf
  );

  // Inner Stepped Seating Bowl (inward-facing winding so no DoubleSide material split is needed)
  const seatsRaw = new THREE.CylinderGeometry(34.2, 23.0, 12.2, 28, 1, true).toNonIndexed();
  const sPos = seatsRaw.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < sPos.count; i += 3) {
    const x1 = sPos.getX(i + 1);
    const y1 = sPos.getY(i + 1);
    const z1 = sPos.getZ(i + 1);
    sPos.setXYZ(i + 1, sPos.getX(i + 2), sPos.getY(i + 2), sPos.getZ(i + 2));
    sPos.setXYZ(i + 2, x1, y1, z1);
  }
  seatsRaw.computeVertexNormals();
  pushTransformedGeo(
    cityUnifiedSolidsGeos,
    seatsRaw,
    stX,
    stY + 6.2,
    stZ,
    0,
    0,
    0,
    stadScaleX,
    1,
    stadScaleZ,
    0x334e68
  );

  // Overhanging Canopy Roof (top & underside merged into unified single-sided solid mesh)
  pushTransformedGeo(
    cityUnifiedSolidsGeos,
    new THREE.RingGeometry(24.5, 36.2, 28),
    stX,
    stY + 14.85,
    stZ,
    -Math.PI / 2,
    0,
    0,
    stadScaleX,
    stadScaleZ,
    1,
    0xd9e2ec
  );
  pushTransformedGeo(
    cityUnifiedSolidsGeos,
    new THREE.RingGeometry(24.5, 36.2, 28),
    stX,
    stY + 14.75,
    stZ,
    Math.PI / 2,
    0,
    0,
    stadScaleX,
    stadScaleZ,
    1,
    0xbecad8
  );

  // Football / Soccer Pitch + Markings (merged into stripes batch!)
  pushTransformedGeo(cityUnifiedSolidsGeos, new THREE.BoxGeometry(58, 0.35, 82), stX, stY + 0.2, stZ, 0, 0, 0, 1, 1, 1, 0x2f8f3b);
  pushTransformedGeo(mergedStripeGeos, new THREE.BoxGeometry(52, 0.08, 0.65), stX, stY + 0.42, stZ);
  pushTransformedGeo(mergedStripeGeos, new THREE.RingGeometry(6.4, 7.1, 24), stX, stY + 0.44, stZ, -Math.PI / 2, 0, 0);

  const allStripesGeo = mergeNormalizedGeos(mergedStripeGeos);
  if (allStripesGeo) {
    const allStripesMesh = new THREE.Mesh(allStripesGeo, stripeMat);
    allStripesMesh.castShadow = false;
    root.add(allStripesMesh);
  }

  // 4 Tall Corner Floodlight Towers (masts merged into city solids; glowing flood heads merged into cityEmissiveGeos)
  for (const [fx, fz] of [
    [-40, -50],
    [40, -50],
    [-40, 50],
    [40, 50],
  ]) {
    pushTransformedGeo(
      cityUnifiedSolidsGeos,
      new THREE.CylinderGeometry(0.46, 0.8, 30, 6),
      stX + fx,
      stY + 15,
      stZ + fz,
      0,
      0,
      0,
      1,
      1,
      1,
      0x4f5d6e
    );
    const yawToPitch = Math.atan2(-fx, -fz);
    pushTransformedGeo(
      cityEmissiveGeos,
      new THREE.BoxGeometry(6.6, 3.2, 1.3),
      stX + fx,
      stY + 30.4,
      stZ + fz,
      0.32,
      yawToPitch,
      0
    );
  }

  // === 5A-2. MARKED PARKING LOTS & WOODED URBAN PLAZAS INSIDE CITY BLOCKS ===
  const parkedCarSlots: Array<{ x: number; z: number; yaw: number; color: number }> = [];
  const parkedCarPalette = [0xeab308, 0x3b82f6, 0xef4444, 0xf8fafc, 0x64748b, 0x10b981, 0xf97316, 0x94a3b8];

  URBAN_BLOCK_LAYOUT.parkingLots.forEach((lot, idx) => {
    const pGeo = new THREE.PlaneGeometry(lot.width, lot.depth);
    pGeo.rotateX(-Math.PI / 2);
    if (lot.rot90) pGeo.rotateY(Math.PI / 2);
    pGeo.translate(lot.x, urbanY + 0.265, lot.z);
    parkingLotGeos.push(pGeo);

    // Populate 2-3 parked cars cleanly inside the painted parking bays
    const bayDirX = lot.rot90 ? 0 : 1;
    const bayDirZ = lot.rot90 ? 1 : 0;
    const sideX = -bayDirZ;
    const sideZ = bayDirX;
    const span = (lot.rot90 ? lot.width : lot.depth) * 0.28;
    const bayDist = (lot.rot90 ? lot.depth : lot.width) * 0.28;
    for (let s = -1; s <= 1; s += 2) {
      if ((idx + s) % 3 === 0) continue;
      const along = (s * 0.45) * span;
      const side = s * bayDist;
      parkedCarSlots.push({
        x: lot.x + sideX * side + bayDirX * along,
        z: lot.z + sideZ * side + bayDirZ * along,
        yaw: lot.rot90 ? (s > 0 ? 0 : Math.PI) : s > 0 ? Math.PI * 0.5 : -Math.PI * 0.5,
        color: parkedCarPalette[(idx * 5 + (s > 0 ? 2 : 0)) % parkedCarPalette.length],
      });
    }
  });
  registerRoadMesh(parkingLotGeos, parkingLotMat);

  URBAN_BLOCK_LAYOUT.urbanPlazas.forEach((pz, idx) => {
    // Lush green lawn + paved cross pathways + central stone planter/fountain
    pushTransformedGeo(
      cityUnifiedSolidsGeos,
      new THREE.BoxGeometry(pz.width, 0.14, pz.depth),
      pz.x,
      urbanY + 0.28,
      pz.z,
      0,
      0,
      0,
      1,
      1,
      1,
      0x3d883a
    );
    pushTransformedGeo(
      cityUnifiedSolidsGeos,
      new THREE.BoxGeometry(pz.width - 1.2, 0.16, 2.8),
      pz.x,
      urbanY + 0.29,
      pz.z,
      0,
      0,
      0,
      1,
      1,
      1,
      0xcbd5e1
    );
    pushTransformedGeo(
      cityUnifiedSolidsGeos,
      new THREE.BoxGeometry(2.8, 0.16, pz.depth - 1.2),
      pz.x,
      urbanY + 0.29,
      pz.z,
      0,
      0,
      0,
      1,
      1,
      1,
      0xcbd5e1
    );
    if (pz.hasFountain) {
      pushTransformedGeo(
        cityUnifiedSolidsGeos,
        new THREE.CylinderGeometry(3.2, 3.6, 0.52, 16),
        pz.x,
        urbanY + 0.52,
        pz.z,
        0,
        0,
        0,
        1,
        1,
        1,
        0x94a3b8
      );
      pushTransformedGeo(
        cityUnifiedSolidsGeos,
        new THREE.CylinderGeometry(2.5, 2.5, 0.56, 16),
        pz.x,
        urbanY + 0.54,
        pz.z,
        0,
        0,
        0,
        1,
        1,
        1,
        0x22a7c7
      );
    }
    const txOff = pz.width * 0.34;
    const tzOff = pz.depth * 0.34;
    for (const [ox, oz] of [
      [-txOff, -tzOff],
      [txOff, -tzOff],
      [-txOff, tzOff],
      [txOff, tzOff],
    ]) {
      if ((idx + (ox > 0 ? 1 : 0)) % 5 === 0) continue;
      urbanTreePositions.push({
        x: pz.x + ox,
        y: urbanY + 0.34,
        z: pz.z + oz,
        scale: 0.88 + ((idx % 4) * 0.08),
        yaw: (idx * 1.3 + ox) % (Math.PI * 2),
      });
    }
  });

  // === 5B. UPGRADED INSTANCED L-ARM STREETLAMPS, TRAFFIC LIGHTS, ORNAMENTAL TREES & PARKED CARS (4x4 SPATIAL GRID) ===
  const urbanMidX = (URBAN_BOUNDS.minX + URBAN_BOUNDS.maxX) * 0.5;
  const urbanMidZ = (URBAN_BOUNDS.minZ + URBAN_BOUNDS.maxZ) * 0.5;
  const urbanSpanX = Math.max(1, URBAN_BOUNDS.maxX - URBAN_BOUNDS.minX);
  const urbanSpanZ = Math.max(1, URBAN_BOUNDS.maxZ - URBAN_BOUNDS.minZ);
  const getCityQuadIdx = (x: number, z: number): number =>
    (x >= urbanMidX ? 1 : 0) + (z >= urbanMidZ ? 2 : 0);
  const getCityCellIdx = (x: number, z: number): number => {
    const ix = Math.max(0, Math.min(3, Math.floor(((x - URBAN_BOUNDS.minX) / urbanSpanX) * 4)));
    const iz = Math.max(0, Math.min(3, Math.floor(((z - URBAN_BOUNDS.minZ) / urbanSpanZ) * 4)));
    return iz * 4 + ix;
  };

  const streetLampPositions: Array<{ x: number; z: number; rotY: number }> = [];
  const isNearIntersectionOrRoundabout = (x: number, z: number): boolean => {
    for (const rb of URBAN_ROUNDABOUTS) {
      if (Math.hypot(x - rb.x, z - rb.z) < rb.outerRadius + 8) return true;
    }
    for (const ax of URBAN_NS_AXES) {
      for (const sz of URBAN_EW_AXES) {
        if (Math.abs(x - ax) < 16 && Math.abs(z - sz) < 16) return true;
      }
    }
    return false;
  };
  const overlapsAnyUrbanBuilding = (x: number, z: number): boolean => {
    for (const b of BUILDING_SPECS) {
      if (Math.abs(x - b.x) < b.width * 0.5 + 1.8 && Math.abs(z - b.z) < b.depth * 0.5 + 1.8) {
        return true;
      }
    }
    return false;
  };

  for (const ax of URBAN_NS_AXES) {
    const hw = getUrbanAxisHalfWidth('ns', ax);
    const isMain = isMainAvenueAxis('ns', ax);
    const step = isMain ? 74 : 110;
    let sideToggle = 1;
    for (let z = roadMinZ + 18; z <= roadMaxZ - 18; z += step) {
      if (!isValidUrbanRoadPoint(ax, z, hw * 0.55)) continue;
      if (isNearIntersectionOrRoundabout(ax, z)) continue;
      const side = sideToggle;
      sideToggle = -sideToggle;
      const lx = ax + side * (hw + 1.15);
      if (overlapsAnyUrbanBuilding(lx, z)) continue;
      const ty = getTerrainHeight(lx, z);
      if (Math.abs(ty - 3.0) > 0.35) continue;
      // Rotate so local +Z arm overhangs inward toward road center!
      const rotY = side > 0 ? -Math.PI * 0.5 : Math.PI * 0.5;
      streetLampPositions.push({ x: lx, z, rotY });

      // Alternate ornamental sidewalk street trees on Main Avenues
      if (isMain && !overlapsAnyUrbanBuilding(ax - side * (hw + 2.4), z)) {
        const treeX = ax - side * (hw + 2.35);
        const tty = getTerrainHeight(treeX, z);
        if (Math.abs(tty - 3.0) <= 0.35) {
          urbanTreePositions.push({
            x: treeX,
            y: urbanY + 0.25,
            z,
            scale: 0.92 + ((Math.abs(Math.round(z)) % 5) * 0.06),
            yaw: (ax + z) * 0.17,
          });
        }
      }
    }
  }
  for (const sz of URBAN_EW_AXES) {
    const hw = getUrbanAxisHalfWidth('ew', sz);
    const isMain = isMainAvenueAxis('ew', sz);
    const step = isMain ? 78 : 114;
    let sideToggle = 1;
    for (let x = roadMinX + 18; x <= roadMaxX - 18; x += step) {
      if (!isValidUrbanRoadPoint(x, sz, hw * 0.55)) continue;
      if (isNearIntersectionOrRoundabout(x, sz)) continue;
      const side = sideToggle;
      sideToggle = -sideToggle;
      const lz = sz + side * (hw + 1.15);
      if (overlapsAnyUrbanBuilding(x, lz)) continue;
      const ty = getTerrainHeight(x, lz);
      if (Math.abs(ty - 3.0) > 0.35) continue;
      const rotY = side > 0 ? Math.PI : 0;
      streetLampPositions.push({ x, z: lz, rotY });

      if (isMain && !overlapsAnyUrbanBuilding(x, sz - side * (hw + 2.4))) {
        const treeZ = sz - side * (hw + 2.35);
        const tty = getTerrainHeight(x, treeZ);
        if (Math.abs(tty - 3.0) <= 0.35) {
          urbanTreePositions.push({
            x,
            y: urbanY + 0.25,
            z: treeZ,
            scale: 0.92 + ((Math.abs(Math.round(x)) % 5) * 0.06),
            yaw: (x + sz) * 0.23,
          });
        }
      }
    }
  }

  const lampPoleMat = trackMat(new THREE.MeshLambertMaterial({ color: 0x3b4758 }));
  const lampBulbMat = trackMat(
    new THREE.MeshLambertMaterial({
      color: 0xfff3d1,
      emissive: 0xffb84d,
      emissiveIntensity: 0.0,
    })
  );
  const lampGlowPoolMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xffc66e,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );

  // Overhanging L-arm metallic streetlamp geometry (+Z = overhang arm toward street)
  const lampPostParts: THREE.BufferGeometry[] = [];
  pushTransformedGeo(lampPostParts, new THREE.CylinderGeometry(0.11, 0.17, 6.8, 6), 0, 3.4, 0);
  pushTransformedGeo(lampPostParts, new THREE.CylinderGeometry(0.08, 0.10, 1.9, 5), 0, 6.72, 0.85, Math.PI * 0.44, 0, 0);
  pushTransformedGeo(lampPostParts, new THREE.BoxGeometry(0.46, 0.18, 0.88), 0, 6.84, 1.72);
  const poleGeo = mergeNormalizedGeos(lampPostParts, false)!;

  const bulbGeo = trackGeo(new THREE.BoxGeometry(0.36, 0.14, 0.64));
  bulbGeo.translate(0, 6.74, 1.74);
  const poolGeo = trackGeo(new THREE.CircleGeometry(4.8, 12));
  poolGeo.rotateX(-Math.PI / 2);

  // Distribute streetlamps across 4x4 city cells (16 cells) for strict SpatialLOD culling
  const lampCells: Array<typeof streetLampPositions> = Array.from({ length: 16 }, () => []);
  for (const lp of streetLampPositions) {
    lampCells[getCityCellIdx(lp.x, lp.z)].push(lp);
  }
  const lampDummy = new THREE.Object3D();
  for (let c = 0; c < 16; c++) {
    const list = lampCells[c];
    if (list.length === 0) continue;
    const poleInst = new THREE.InstancedMesh(poleGeo, lampPoleMat, list.length);
    const bulbInst = new THREE.InstancedMesh(bulbGeo, lampBulbMat, list.length);
    const poolInst = new THREE.InstancedMesh(poolGeo, lampGlowPoolMat, list.length);

    for (let idx = 0; idx < list.length; idx++) {
      const lp = list[idx];
      lampDummy.position.set(lp.x, urbanY + 0.24, lp.z);
      lampDummy.rotation.set(0, lp.rotY, 0);
      lampDummy.scale.setScalar(1);
      lampDummy.updateMatrix();
      poleInst.setMatrixAt(idx, lampDummy.matrix);
      bulbInst.setMatrixAt(idx, lampDummy.matrix);

      // Pool lands on street surface under overhang tip
      const armX = Math.sin(lp.rotY) * 1.74;
      const armZ = Math.cos(lp.rotY) * 1.74;
      lampDummy.position.set(lp.x + armX, urbanY + 0.05, lp.z + armZ);
      lampDummy.rotation.set(0, 0, 0);
      lampDummy.updateMatrix();
      poolInst.setMatrixAt(idx, lampDummy.matrix);
    }

    for (const im of [poleInst, bulbInst, poolInst]) {
      im.instanceMatrix.needsUpdate = true;
      im.castShadow = false;
      im.receiveShadow = false;
      im.computeBoundingSphere();
      root.add(im);
      cityFixedMeshes.add(im);
    }
    if (poleInst.boundingSphere) {
      spatialLOD.addDetailLayer(poleInst, poleInst.boundingSphere.clone(), 380, 280);
      spatialLOD.addDetailLayer(bulbInst, poleInst.boundingSphere.clone(), 440, 320, true);
      spatialLOD.addDetailLayer(poolInst, poleInst.boundingSphere.clone(), 380, 280, true);
    }
  }

  // Instanced Traffic Lights (Semáforos) at Major Avenue Intersections (4x4 city grid!)
  if (majorSignalNodes.length > 0) {
    const signalMastParts: THREE.BufferGeometry[] = [];
    pushTransformedGeo(signalMastParts, new THREE.CylinderGeometry(0.13, 0.18, 5.8, 6), 0, 2.9, 0, 0, 0, 0, 1, 1, 1, 0x26303d);
    pushTransformedGeo(signalMastParts, new THREE.CylinderGeometry(0.09, 0.12, 5.2, 5), 0, 5.65, 2.5, Math.PI * 0.5, 0, 0, 1, 1, 1, 0x26303d);
    pushTransformedGeo(signalMastParts, new THREE.BoxGeometry(0.45, 1.35, 0.42), 0, 5.3, 4.4, 0, 0, 0, 1, 1, 1, 0x111827);
    pushTransformedGeo(signalMastParts, new THREE.BoxGeometry(0.45, 1.35, 0.42), 0, 5.3, 2.3, 0, 0, 0, 1, 1, 1, 0x111827);
    const signalMastGeo = mergeNormalizedGeos(signalMastParts, true)!;

    const signalLensParts: THREE.BufferGeometry[] = [];
    for (const lz of [2.3, 4.4]) {
      pushTransformedGeo(signalLensParts, new THREE.BoxGeometry(0.48, 0.28, 0.28), 0, 5.68, lz, 0, 0, 0, 1, 1, 1, 0xff2b2b);
      pushTransformedGeo(signalLensParts, new THREE.BoxGeometry(0.48, 0.28, 0.28), 0, 5.3, lz, 0, 0, 0, 1, 1, 1, 0xfacc15);
      pushTransformedGeo(signalLensParts, new THREE.BoxGeometry(0.48, 0.28, 0.28), 0, 4.92, lz, 0, 0, 0, 1, 1, 1, 0x22c55e);
    }
    const signalLensGeo = mergeNormalizedGeos(signalLensParts, true)!;
    const signalLensMat = trackMat(new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true }));

    const sigCells: Array<Array<{ x: number; z: number; rotY: number }>> = Array.from({ length: 16 }, () => []);
    for (const node of majorSignalNodes) {
      const c = getCityCellIdx(node.x, node.z);
      sigCells[c].push({
        x: node.x - node.hwX - 1.2,
        z: node.z + node.hwZ + 1.2,
        rotY: Math.PI * 0.5,
      });
      sigCells[c].push({
        x: node.x + node.hwX + 1.2,
        z: node.z - node.hwZ - 1.2,
        rotY: -Math.PI * 0.5,
      });
    }
    const sigDummy = new THREE.Object3D();
    for (let c = 0; c < 16; c++) {
      const list = sigCells[c];
      if (list.length === 0) continue;
      const mInst = new THREE.InstancedMesh(signalMastGeo, vertexColorLambertMat, list.length);
      const lInst = new THREE.InstancedMesh(signalLensGeo, signalLensMat, list.length);
      for (let i = 0; i < list.length; i++) {
        const s = list[i];
        sigDummy.position.set(s.x, urbanY + 0.24, s.z);
        sigDummy.rotation.set(0, s.rotY, 0);
        sigDummy.scale.setScalar(1);
        sigDummy.updateMatrix();
        mInst.setMatrixAt(i, sigDummy.matrix);
        lInst.setMatrixAt(i, sigDummy.matrix);
      }
      for (const im of [mInst, lInst]) {
        im.instanceMatrix.needsUpdate = true;
        im.castShadow = false;
        im.receiveShadow = false;
        im.computeBoundingSphere();
        root.add(im);
        cityFixedMeshes.add(im);
      }
      if (mInst.boundingSphere) {
        spatialLOD.addDetailLayer(mInst, mInst.boundingSphere.clone(), 310, 230);
        spatialLOD.addDetailLayer(lInst, mInst.boundingSphere.clone(), 310, 230);
      }
    }
  }

  // Instanced Ornamental Urban Trees (Sidewalks, Plazas & Roundabout Islands — 4x4 city grid!)
  if (urbanTreePositions.length > 0) {
    const uTreeParts: THREE.BufferGeometry[] = [];
    pushTransformedGeo(uTreeParts, new THREE.CylinderGeometry(0.24, 0.36, 3.2, 5), 0, 1.6, 0, 0, 0, 0, 1, 1, 1, 0x6b4a2b);
    pushTransformedGeo(uTreeParts, new THREE.IcosahedronGeometry(2.35, 1), 0, 4.4, 0, 0, 0, 0, 1.08, 0.92, 1.08, 0x3b8c42);
    pushTransformedGeo(uTreeParts, new THREE.IcosahedronGeometry(1.75, 0), 0.7, 5.4, -0.4, 0, 0.6, 0, 1.0, 0.85, 1.0, 0x4ca14c);
    const uTreeGeo = mergeNormalizedGeos(uTreeParts, true)!;
    const uTreeMat = trackMat(new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true, flatShading: true }));

    const treeCells: Array<typeof urbanTreePositions> = Array.from({ length: 16 }, () => []);
    for (const ut of urbanTreePositions) {
      treeCells[getCityCellIdx(ut.x, ut.z)].push(ut);
    }
    const tDummy = new THREE.Object3D();
    for (let c = 0; c < 16; c++) {
      const list = treeCells[c];
      if (list.length === 0) continue;
      const utInst = new THREE.InstancedMesh(uTreeGeo, uTreeMat, list.length);
      for (let i = 0; i < list.length; i++) {
        const ut = list[i];
        tDummy.position.set(ut.x, ut.y, ut.z);
        tDummy.rotation.set(0, ut.yaw, 0);
        tDummy.scale.setScalar(ut.scale);
        tDummy.updateMatrix();
        utInst.setMatrixAt(i, tDummy.matrix);
      }
      utInst.instanceMatrix.needsUpdate = true;
      utInst.castShadow = false;
      utInst.receiveShadow = false;
      utInst.computeBoundingSphere();
      root.add(utInst);
      cityFixedMeshes.add(utInst);
      if (utInst.boundingSphere) {
        spatialLOD.addDetailLayer(utInst, utInst.boundingSphere.clone(), 440, 330);
      }
    }
  }

  // Instanced Static Parked Cars inside Marked Parking Lots (4x4 city grid!)
  if (parkedCarSlots.length > 0) {
    const pBodyGeo = trackGeo(new THREE.BoxGeometry(1.7, 0.56, 3.55));
    const pCabinGeo = trackGeo(new THREE.BoxGeometry(1.4, 0.45, 1.75));
    const pBodyMat = trackMat(new THREE.MeshLambertMaterial({ color: 0xffffff }));
    const pCabinMat = trackMat(new THREE.MeshLambertMaterial({ color: 0x1e293b }));
    const pCol = new THREE.Color();
    const pCells: Array<typeof parkedCarSlots> = Array.from({ length: 16 }, () => []);
    for (const pc of parkedCarSlots) {
      pCells[getCityCellIdx(pc.x, pc.z)].push(pc);
    }
    const pDummy = new THREE.Object3D();
    for (let c = 0; c < 16; c++) {
      const list = pCells[c];
      if (list.length === 0) continue;
      const bInst = new THREE.InstancedMesh(pBodyGeo, pBodyMat, list.length);
      const cInst = new THREE.InstancedMesh(pCabinGeo, pCabinMat, list.length);
      for (let i = 0; i < list.length; i++) {
        const pc = list[i];
        pDummy.position.set(pc.x, urbanY + 0.56, pc.z);
        pDummy.rotation.set(0, pc.yaw, 0);
        pDummy.scale.setScalar(1);
        pDummy.updateMatrix();
        bInst.setMatrixAt(i, pDummy.matrix);
        pCol.setHex(pc.color);
        bInst.setColorAt(i, pCol);

        pDummy.position.set(pc.x - Math.sin(pc.yaw) * 0.14, urbanY + 1.04, pc.z - Math.cos(pc.yaw) * 0.14);
        pDummy.updateMatrix();
        cInst.setMatrixAt(i, pDummy.matrix);
      }
      bInst.instanceMatrix.needsUpdate = true;
      if (bInst.instanceColor) bInst.instanceColor.needsUpdate = true;
      cInst.instanceMatrix.needsUpdate = true;
      bInst.castShadow = false;
      bInst.receiveShadow = false;
      cInst.castShadow = false;
      cInst.receiveShadow = false;
      bInst.computeBoundingSphere();
      cInst.computeBoundingSphere();
      root.add(bInst, cInst);
      cityFixedMeshes.add(bInst);
      cityFixedMeshes.add(cInst);
      if (bInst.boundingSphere) {
        spatialLOD.addDetailLayer(bInst, bInst.boundingSphere.clone(), 280, 210);
        spatialLOD.addDetailLayer(cInst, bInst.boundingSphere.clone(), 280, 210);
      }
    }
  }

  // === 6. EXPANDED CITY BUILDINGS — ULTRA-MERGED INTO 4 SHARED FACADE TEXTURES + 1 SOLID BATCH (<15 CALLS TOTAL!) ===
  const standardPadTex = trackTex(createHelipadTexture(maxAnisotropy, 'standard'));
  const hospitalPadTex = trackTex(createHelipadTexture(maxAnisotropy, 'hospital'));

  const sharedStandardPadMat = trackMat(
    new THREE.MeshLambertMaterial({
      map: standardPadTex,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
  );
  const sharedHospitalPadMat = trackMat(
    new THREE.MeshLambertMaterial({
      map: hospitalPadTex,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
  );

  // Create EXACTLY 4 shared opaque MeshStandardMaterial facade sets OUTSIDE the building loop (512x512 textures + roughnessMap!)
  // Per-building vertex colors preserve every building's distinct architecture while keeping all city facades in 4 draw calls!
  type FacadeBucketKey = 'office' | 'residential' | 'hospital' | 'tower';
  const makeSharedFacadeMat = (
    baseHex: string,
    winHex: string,
    accentHex: string,
    style: FacadeBucketKey,
    seed: number,
    metalness: number,
    envMapIntensity: number
  ): THREE.MeshStandardMaterial => {
    const pair = createFacadeTextures(maxAnisotropy, baseHex, winHex, accentHex, style, seed);
    trackTex(pair.map);
    trackTex(pair.emissiveMap);
    trackTex(pair.roughnessMap);
    const mat = trackMat(
      new THREE.MeshStandardMaterial({
        map: pair.map,
        emissiveMap: pair.emissiveMap,
        roughnessMap: pair.roughnessMap,
        roughness: 1.0,
        metalness,
        envMapIntensity,
        emissive: new THREE.Color(0xffffff),
        emissiveIntensity: 0,
        vertexColors: true,
        transparent: false,
      })
    );
    nightWindowMats.push(mat);
    return mat;
  };

  const sharedFacadeMats: Record<FacadeBucketKey, THREE.MeshStandardMaterial> = {
    office: makeSharedFacadeMat('#e6ebf2', '#47627a', '#cbd5e1', 'office', 1, 0.42, 1.15),
    residential: makeSharedFacadeMat('#eceae4', '#475569', '#d2cdc2', 'residential', 2, 0.18, 0.9),
    hospital: makeSharedFacadeMat('#f1f5f9', '#7ab6e8', '#cbd5e1', 'hospital', 3, 0.28, 1.0),
    tower: makeSharedFacadeMat('#dde8f4', '#38bdf8', '#9eb6cf', 'tower', 4, 0.58, 1.35),
  };
  // 4x4 grid (16 cells) for regular mid/low buildings & infill; 2x2 quads (4 cells) for skyline towers & hospitals
  const officeCells: THREE.BufferGeometry[][] = Array.from({ length: 16 }, () => []);
  const residentialCells: THREE.BufferGeometry[][] = Array.from({ length: 16 }, () => []);
  const cityBuildingSolidCells: THREE.BufferGeometry[][] = Array.from({ length: 16 }, () => []);
  const hospitalQuads: THREE.BufferGeometry[][] = Array.from({ length: 4 }, () => []);
  const towerQuads: THREE.BufferGeometry[][] = Array.from({ length: 4 }, () => []);
  const towerSolidQuads: THREE.BufferGeometry[][] = Array.from({ length: 4 }, () => []);

  // Push 4 vertical facade quads with per-building vertex tint (opaque, zero bottom overdraw)
  const pushTowerWallQuads = (
    bucket: THREE.BufferGeometry[],
    cx: number,
    cy: number,
    cz: number,
    w: number,
    h: number,
    d: number,
    tintHex: number
  ) => {
    pushTransformedGeo(bucket, new THREE.PlaneGeometry(w, h), cx, cy, cz + d * 0.5, 0, 0, 0, 1, 1, 1, tintHex);
    pushTransformedGeo(bucket, new THREE.PlaneGeometry(w, h), cx, cy, cz - d * 0.5, 0, Math.PI, 0, 1, 1, 1, tintHex);
    pushTransformedGeo(bucket, new THREE.PlaneGeometry(d, h), cx + w * 0.5, cy, cz, 0, Math.PI * 0.5, 0, 1, 1, 1, tintHex);
    pushTransformedGeo(bucket, new THREE.PlaneGeometry(d, h), cx - w * 0.5, cy, cz, 0, -Math.PI * 0.5, 0, 1, 1, 1, tintHex);
  };

  const cityPadStdGeos: THREE.BufferGeometry[] = [];
  const cityPadHospGeos: THREE.BufferGeometry[] = [];

  // Small rooftop micro-details (parapets, HVAC, water tanks, small antennas, fans) chunked 4x4 (16 cells)!
  const cellMicroDetailGeos: THREE.BufferGeometry[][] = Array.from({ length: 16 }, () => []);

  BUILDING_SPECS.forEach((b, bIdx) => {
    const groundY = getTerrainHeight(b.x, b.z);
    const qIdx = getCityQuadIdx(b.x, b.z);
    const cIdx = getCityCellIdx(b.x, b.z);

    // Route ONLY giant downtown skyscrapers (height >= 72) to the 'tower' batch so skyline stays visible farther out
    const bucketKey: FacadeBucketKey =
      b.style === 'hospital'
        ? 'hospital'
        : b.style === 'tower' && b.height >= 72
          ? 'tower'
          : b.style === 'residential'
            ? 'residential'
            : 'office';
    const isSkyline = bucketKey === 'tower' || bucketKey === 'hospital';
    const solidBucket = isSkyline ? towerSolidQuads[qIdx] : cityBuildingSolidCells[cIdx];

    // Building ground podium merged into spatial cell solids
    pushTransformedGeo(
      solidBucket,
      new THREE.BoxGeometry(b.width + 1.2, 3.2, b.depth + 1.2),
      b.x,
      groundY + 1.6,
      b.z,
      0,
      0,
      0,
      1,
      1,
      1,
      b.accentColor
    );

    const wallTint = b.style === 'hospital' ? 0xffffff : b.color;
    const facadeBucket =
      bucketKey === 'tower'
        ? towerQuads[qIdx]
        : bucketKey === 'hospital'
          ? hospitalQuads[qIdx]
          : bucketKey === 'residential'
            ? residentialCells[cIdx]
            : officeCells[cIdx];

    pushTowerWallQuads(facadeBucket, b.x, groundY + b.height * 0.5, b.z, b.width, b.height, b.depth, wallTint);
    pushTransformedGeo(
      solidBucket,
      new THREE.PlaneGeometry(b.width, b.depth),
      b.x,
      groundY + b.height,
      b.z,
      -Math.PI * 0.5,
      0,
      0,
      1,
      1,
      1,
      0x546272
    );

    if (b.hasHelipad) {
      const padSize = Math.min(b.width, b.depth) - 2.4;
      pushTransformedGeo(
        b.style === 'hospital' ? cityPadHospGeos : cityPadStdGeos,
        new THREE.BoxGeometry(padSize, 0.34, padSize),
        b.x,
        groundY + b.height + 0.17,
        b.z
      );
      addHelipadPerimeterLights(root, b.x, groundY + b.height + 0.48, b.z, padSize / 2 - 0.55);
    } else {
      const qBucket = cellMicroDetailGeos[cIdx];
      const parapetH = 0.85;
      const pThick = 0.65;
      const py = groundY + b.height + parapetH * 0.5;
      pushTransformedGeo(qBucket, new THREE.BoxGeometry(b.width + 0.2, parapetH, pThick), b.x, py, b.z - b.depth * 0.5 + pThick * 0.5, 0, 0, 0, 1, 1, 1, 0x9aa8b8);
      pushTransformedGeo(qBucket, new THREE.BoxGeometry(b.width + 0.2, parapetH, pThick), b.x, py, b.z + b.depth * 0.5 - pThick * 0.5, 0, 0, 0, 1, 1, 1, 0x9aa8b8);
      pushTransformedGeo(qBucket, new THREE.BoxGeometry(pThick, parapetH, b.depth - pThick), b.x - b.width * 0.5 + pThick * 0.5, py, b.z, 0, 0, 0, 1, 1, 1, 0x9aa8b8);
      pushTransformedGeo(qBucket, new THREE.BoxGeometry(pThick, parapetH, b.depth - pThick), b.x + b.width * 0.5 - pThick * 0.5, py, b.z, 0, 0, 0, 1, 1, 1, 0x9aa8b8);

      const hvacW = b.width * 0.34;
      const hvacD = b.depth * 0.3;
      const hvacX = b.x + b.width * 0.18;
      const hvacZ = b.z - b.depth * 0.16;
      pushTransformedGeo(qBucket, new THREE.BoxGeometry(hvacW, 2.0, hvacD), hvacX, groundY + b.height + 1.0, hvacZ, 0, 0, 0, 1, 1, 1, 0x8f9eb0);
      pushTransformedGeo(qBucket, new THREE.CylinderGeometry(hvacW * 0.24, hvacW * 0.24, 0.25, 8), hvacX, groundY + b.height + 2.05, hvacZ, 0, 0, 0, 1, 1, 1, 0x1e293b);
      pushTransformedGeo(qBucket, new THREE.BoxGeometry(3.2, 1.5, 2.6), b.x - b.width * 0.22, groundY + b.height + 0.75, b.z - b.depth * 0.22, 0, 0, 0, 1, 1, 1, 0x4f5d6e);

      if (b.style === 'residential' || bIdx % 2 === 0) {
        const tankX = b.x + b.width * 0.22;
        const tankZ = b.z + b.depth * 0.22;
        pushTransformedGeo(qBucket, new THREE.CylinderGeometry(1.15, 1.45, 1.6, 6), tankX, groundY + b.height + 0.8, tankZ, 0, 0, 0, 1, 1, 1, 0x4f5d6e);
        pushTransformedGeo(
          qBucket,
          new THREE.CylinderGeometry(1.55, 1.55, 2.5, 8),
          tankX,
          groundY + b.height + 2.8,
          tankZ,
          0,
          0,
          0,
          1,
          1,
          1,
          b.style === 'residential' ? 0x9a6b43 : 0x8f9eb0
        );
        pushTransformedGeo(qBucket, new THREE.ConeGeometry(1.72, 0.95, 8), tankX, groundY + b.height + 4.5, tankZ, 0, 0, 0, 1, 1, 1, 0x4f5d6e);
      }

      if (b.crownStyle && b.crownStyle !== 'flat') {
        const sH = b.spireHeight ?? 26;
        if (b.crownStyle === 'pyramid') {
          const pyrH = sH * 0.58;
          const pyrRadius = Math.min(b.width, b.depth) * 0.62;
          pushTransformedGeo(
            solidBucket,
            new THREE.ConeGeometry(pyrRadius, pyrH, 4),
            b.x,
            groundY + b.height + pyrH * 0.5,
            b.z,
            0,
            Math.PI / 4,
            0,
            1,
            1,
            1,
            b.accentColor
          );
          const tipSpireH = sH * 0.55;
          pushTransformedGeo(
            solidBucket,
            new THREE.CylinderGeometry(0.14, 0.42, tipSpireH, 6),
            b.x,
            groundY + b.height + pyrH + tipSpireH * 0.45,
            b.z,
            0,
            0,
            0,
            1,
            1,
            1,
            0x8f9eb0
          );
          skyRedBeaconCoords.push({
            x: b.x,
            y: groundY + b.height + pyrH + tipSpireH * 0.94,
            z: b.z,
            r: 0.68,
          });
        } else if (b.crownStyle === 'stepped_spire') {
          const t1H = sH * 0.28;
          const t2H = sH * 0.24;
          pushTowerWallQuads(
            facadeBucket,
            b.x,
            groundY + b.height + t1H * 0.5,
            b.z,
            b.width * 0.72,
            t1H,
            b.depth * 0.72,
            wallTint
          );
          pushTransformedGeo(
            solidBucket,
            new THREE.PlaneGeometry(b.width * 0.72, b.depth * 0.72),
            b.x,
            groundY + b.height + t1H,
            b.z,
            -Math.PI * 0.5,
            0,
            0,
            1,
            1,
            1,
            0x546272
          );
          pushTransformedGeo(
            solidBucket,
            new THREE.BoxGeometry(b.width * 0.44, t2H, b.depth * 0.44),
            b.x,
            groundY + b.height + t1H + t2H * 0.5,
            b.z,
            0,
            0,
            0,
            1,
            1,
            1,
            b.accentColor
          );
          const mastH = sH * 0.65;
          pushTransformedGeo(
            solidBucket,
            new THREE.CylinderGeometry(0.16, 0.65, mastH, 6),
            b.x,
            groundY + b.height + t1H + t2H + mastH * 0.5,
            b.z,
            0,
            0,
            0,
            1,
            1,
            1,
            0x8f9eb0
          );
          skyRedBeaconCoords.push({
            x: b.x,
            y: groundY + b.height + t1H + t2H + mastH + 0.4,
            z: b.z,
            r: 0.72,
          });
        } else if (b.crownStyle === 'needle') {
          const crownTierH = sH * 0.34;
          pushTransformedGeo(
            solidBucket,
            new THREE.CylinderGeometry(b.width * 0.22, b.width * 0.58, crownTierH, 4),
            b.x,
            groundY + b.height + crownTierH * 0.5,
            b.z,
            0,
            Math.PI / 4,
            0,
            1,
            1,
            1,
            b.accentColor
          );
          pushTransformedGeo(
            cityEmissiveGeos,
            new THREE.BoxGeometry(b.width * 0.52, 1.4, b.depth * 0.52),
            b.x,
            groundY + b.height + crownTierH * 0.35,
            b.z
          );
          const needleH = sH * 0.85;
          pushTransformedGeo(
            solidBucket,
            new THREE.CylinderGeometry(0.15, 0.85, needleH, 8),
            b.x,
            groundY + b.height + crownTierH + needleH * 0.46,
            b.z,
            0,
            0,
            0,
            1,
            1,
            1,
            0x8f9eb0
          );
          skyRedBeaconCoords.push({
            x: b.x,
            y: groundY + b.height + crownTierH + needleH * 0.92,
            z: b.z,
            r: 0.84,
          });
        }
      } else if (b.height >= 26) {
        const antH = b.height >= 48 ? 14.0 : 8.5;
        const antX = b.x - b.width * 0.24;
        const antZ = b.z + b.depth * 0.22;
        pushTransformedGeo(qBucket, new THREE.CylinderGeometry(0.11, 0.24, antH, 6), antX, groundY + b.height + antH * 0.5, antZ, 0, 0, 0, 1, 1, 1, 0x8f9eb0);
        pushTransformedGeo(qBucket, new THREE.BoxGeometry(2.2, 0.14, 0.14), antX, groundY + b.height + antH * 0.72, antZ, 0, 0, 0, 1, 1, 1, 0x8f9eb0);
        skyRedBeaconCoords.push({ x: antX, y: groundY + b.height + antH + 0.35, z: antZ, r: 0.48 });
      }
    }
  });

  // Dense Side-by-Side Infill Buildings (Commercial storefronts, mid-rises & industrial warehouses)
  const pushScaledWallQuad = (
    bucket: THREE.BufferGeometry[],
    w: number,
    h: number,
    cx: number,
    cy: number,
    cz: number,
    ry: number,
    tintHex: number,
    vScale: number
  ) => {
    const q = new THREE.PlaneGeometry(w, h);
    if (vScale !== 1) {
      const uv = q.attributes.uv as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) {
        // Keep bottom ground lobby band aligned at v=0..1 while trimming upper stories cleanly
        uv.setY(i, uv.getY(i) * vScale);
      }
    }
    pushTransformedGeo(bucket, q, cx, cy, cz, 0, ry, 0, 1, 1, 1, tintHex);
  };

  for (const ib of URBAN_BLOCK_LAYOUT.infillBuildings) {
    const gy = urbanY + 0.24;
    const cIdx = getCityCellIdx(ib.x, ib.z);
    if (ib.kind === 'warehouse') {
      // Industrial / Logistics Warehouse (Galpão) with slightly pitched corrugated roof
      pushTransformedGeo(
        cityBuildingSolidCells[cIdx],
        new THREE.BoxGeometry(ib.width, ib.height, ib.depth),
        ib.x,
        gy + ib.height * 0.5,
        ib.z,
        0,
        0,
        0,
        1,
        1,
        1,
        ib.color
      );
      pushTransformedGeo(
        cityBuildingSolidCells[cIdx],
        new THREE.BoxGeometry(ib.width + 0.8, 0.85, ib.depth + 0.8),
        ib.x,
        gy + ib.height + 0.35,
        ib.z,
        0,
        0,
        0,
        1,
        1,
        1,
        0x475569
      );
    } else {
      const bucket = ib.kind === 'residential' ? residentialCells[cIdx] : officeCells[cIdx];
      const vScale = THREE.MathUtils.clamp(ib.height / 24, 0.35, 1.0);
      const cy = gy + ib.height * 0.5;
      pushScaledWallQuad(bucket, ib.width, ib.height, ib.x, cy, ib.z + ib.depth * 0.5, 0, ib.color, vScale);
      pushScaledWallQuad(bucket, ib.width, ib.height, ib.x, cy, ib.z - ib.depth * 0.5, Math.PI, ib.color, vScale);
      pushScaledWallQuad(bucket, ib.depth, ib.height, ib.x + ib.width * 0.5, cy, ib.z, Math.PI * 0.5, ib.color, vScale);
      pushScaledWallQuad(bucket, ib.depth, ib.height, ib.x - ib.width * 0.5, cy, ib.z, -Math.PI * 0.5, ib.color, vScale);
      pushTransformedGeo(
        cityBuildingSolidCells[cIdx],
        new THREE.PlaneGeometry(ib.width, ib.depth),
        ib.x,
        gy + ib.height,
        ib.z,
        -Math.PI * 0.5,
        0,
        0,
        1,
        1,
        1,
        0x5a6878
      );
    }
  }

  // Finalize spatially chunked building facade meshes (4x4 for mid/low office & residential, 2x2 for skyline towers/hospitals)
  const cityShadowCasters = new Set<THREE.Object3D>();
  const registerCityFacadeChunks = (
    buckets: THREE.BufferGeometry[][],
    key: FacadeBucketKey,
    maxDistHigh: number,
    maxDistLow: number
  ) => {
    for (let i = 0; i < buckets.length; i++) {
      const merged = mergeNormalizedGeos(buckets[i], true);
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, sharedFacadeMats[key]);
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      root.add(mesh);
      raycastTargets.push(mesh);
      cityFixedMeshes.add(mesh);
      if (merged.boundingSphere) {
        spatialLOD.addDetailLayer(mesh, merged.boundingSphere.clone(), maxDistHigh, maxDistLow);
      }
    }
  };
  registerCityFacadeChunks(officeCells, 'office', 1100, 820);
  registerCityFacadeChunks(residentialCells, 'residential', 1100, 820);
  registerCityFacadeChunks(hospitalQuads, 'hospital', 2400, 1800);
  registerCityFacadeChunks(towerQuads, 'tower', 2400, 1800);

  // Permanent city infrastructure solids (sidewalks, roundabouts, Central Park, plazas & Arena Central Stadium)
  const mergedCitySolids = mergeNormalizedGeos(cityUnifiedSolidsGeos, true);
  if (mergedCitySolids) {
    const citySolidsMesh = new THREE.Mesh(mergedCitySolids, vertexColorLambertMat);
    citySolidsMesh.castShadow = false;
    citySolidsMesh.receiveShadow = false;
    root.add(citySolidsMesh);
    raycastTargets.push(citySolidsMesh);
    cityFixedMeshes.add(citySolidsMesh);
  }

  // Spatially culled building podiums, roofs, crowns & warehouses
  for (let i = 0; i < cityBuildingSolidCells.length; i++) {
    const merged = mergeNormalizedGeos(cityBuildingSolidCells[i], true);
    if (!merged) continue;
    const m = new THREE.Mesh(merged, vertexColorLambertMat);
    m.castShadow = false;
    m.receiveShadow = false;
    root.add(m);
    raycastTargets.push(m);
    cityFixedMeshes.add(m);
    if (merged.boundingSphere) {
      spatialLOD.addDetailLayer(m, merged.boundingSphere.clone(), 1100, 820);
    }
  }
  for (let i = 0; i < towerSolidQuads.length; i++) {
    const merged = mergeNormalizedGeos(towerSolidQuads[i], true);
    if (!merged) continue;
    const m = new THREE.Mesh(merged, vertexColorLambertMat);
    m.castShadow = false;
    m.receiveShadow = false;
    root.add(m);
    raycastTargets.push(m);
    cityFixedMeshes.add(m);
    if (merged.boundingSphere) {
      spatialLOD.addDetailLayer(m, merged.boundingSphere.clone(), 2400, 1800);
    }
  }

  const mergedStdPads = mergeNormalizedGeos(cityPadStdGeos);
  if (mergedStdPads) {
    const m = new THREE.Mesh(mergedStdPads, sharedStandardPadMat);
    m.receiveShadow = false;
    m.castShadow = false;
    root.add(m);
    raycastTargets.push(m);
    cityFixedMeshes.add(m);
  }
  const mergedHospPads = mergeNormalizedGeos(cityPadHospGeos);
  if (mergedHospPads) {
    const m = new THREE.Mesh(mergedHospPads, sharedHospitalPadMat);
    m.receiveShadow = false;
    m.castShadow = false;
    root.add(m);
    raycastTargets.push(m);
    cityFixedMeshes.add(m);
  }
  const mergedCityEmissives = mergeNormalizedGeos(cityEmissiveGeos);
  if (mergedCityEmissives) {
    const m = new THREE.Mesh(mergedCityEmissives, stadiumFloodMat);
    m.castShadow = false;
    m.receiveShadow = false;
    root.add(m);
    cityFixedMeshes.add(m);
  }

  // Rooftop micro-details chunked across 4x4 grid (strictly culled > 360m / 260m low!)
  for (let c = 0; c < 16; c++) {
    const mergedCellMicro = mergeNormalizedGeos(cellMicroDetailGeos[c], true);
    if (!mergedCellMicro) continue;
    const m = new THREE.Mesh(mergedCellMicro, vertexColorLambertMat);
    m.castShadow = false;
    m.receiveShadow = false;
    root.add(m);
    cityFixedMeshes.add(m);
    if (mergedCellMicro.boundingSphere) {
      spatialLOD.addDetailLayer(m, mergedCellMicro.boundingSphere.clone(), 360, 260);
    }
  }

  // === 6B. DAM OVERLOOK HELIPAD (H-05) & DENSE FOREST BASE ("Base Florestal", FLO-1) ===
  const damPad = helipads.find((h) => h.id === 'pad_dam');
  if (damPad) {
    const damPadPlinth = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(21.2, 3.6, 21.2)),
      darkConcreteMat
    );
    damPadPlinth.position.set(damPad.x, damPad.y - 2.35, damPad.z);
    damPadPlinth.castShadow = true;
    damPadPlinth.receiveShadow = true;
    root.add(damPadPlinth);

    const damPadMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: standardPadTex,
        roughness: 0.88,
        metalness: 0.0,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      })
    );
    const damPadSlab = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(20, 0.9, 20)), damPadMat);
    damPadSlab.position.set(damPad.x, damPad.y - 0.45, damPad.z);
    damPadSlab.castShadow = true;
    damPadSlab.receiveShadow = true;
    root.add(damPadSlab);
    raycastTargets.push(damPadSlab);
    addHelipadPerimeterLights(root, damPad.x, damPad.y + 0.28, damPad.z, 9.2);
  }

  // Dense Forest Ranger Base Helipad (FLO-1) + Ranger Cabin + Tall Wooden Fire Lookout Tower
  const forestPad = helipads.find((h) => h.id === 'pad_forest_base');
  if (forestPad) {
    const forestPadTex = trackTex(createHelipadTexture(maxAnisotropy, 'forest'));
    const forestPadMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: forestPadTex,
        roughness: 0.88,
        metalness: 0.0,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      })
    );
    const fPlinth = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(22.4, 3.4, 22.4)), darkConcreteMat);
    fPlinth.position.set(forestPad.x, forestPad.y - 2.2, forestPad.z);
    fPlinth.receiveShadow = true;
    root.add(fPlinth);

    const fSlab = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(21, 0.9, 21)), forestPadMat);
    fSlab.position.set(forestPad.x, forestPad.y - 0.45, forestPad.z);
    fSlab.castShadow = true;
    fSlab.receiveShadow = true;
    root.add(fSlab);
    raycastTargets.push(fSlab);
    addHelipadPerimeterLights(root, forestPad.x, forestPad.y + 0.28, forestPad.z, 9.8);

    const forestGroundY = getTerrainHeight(FOREST_PAD_POS.x, FOREST_PAD_POS.z);
    const forestRoofMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x265432, roughness: 0.88, metalness: 0.0 })
    );

    // Ranger Station Timber Cabin
    const rangerCabin = new THREE.Group();
    rangerCabin.position.set(FOREST_PAD_POS.x + 21, forestGroundY, FOREST_PAD_POS.z - 4);
    const cabinBody = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(13, 4.8, 15)), timberMat);
    cabinBody.position.y = 2.4;
    cabinBody.castShadow = true;
    cabinBody.receiveShadow = true;
    rangerCabin.add(cabinBody);
    raycastTargets.push(cabinBody);

    const cabinRoof = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(10.8, 4.2, 4)), forestRoofMat);
    cabinRoof.rotation.y = Math.PI / 4;
    cabinRoof.scale.set(1.05, 1, 1.15);
    cabinRoof.position.y = 6.8;
    cabinRoof.castShadow = true;
    rangerCabin.add(cabinRoof);

    const cabinWin = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(13.25, 1.8, 8.8)), chaletWindowMat);
    cabinWin.position.y = 2.7;
    rangerCabin.add(cabinWin);
    root.add(rangerCabin);

    // Tall 26m Wood & Steel-Braced Fire Lookout Watchtower
    const lookoutG = new THREE.Group();
    lookoutG.position.set(FOREST_PAD_POS.x - 19, forestGroundY, FOREST_PAD_POS.z - 17);
    const watchSteelMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.65, metalness: 0.45 })
    );
    for (const lx of [-2.8, 2.8]) {
      for (const lz of [-2.8, 2.8]) {
        const post = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.28, 0.5, 20.5, 6)), timberMat);
        post.position.set(lx, 10.25, lz);
        post.castShadow = true;
        lookoutG.add(post);
      }
    }
    for (const braceY of [6.5, 13.5]) {
      const collar = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(6.0, 0.45, 6.0)), watchSteelMat);
      collar.position.y = braceY;
      lookoutG.add(collar);
    }
    const lookoutDeck = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(8.4, 0.75, 8.4)), warmTimberMat);
    lookoutDeck.position.y = 20.5;
    lookoutDeck.castShadow = true;
    lookoutG.add(lookoutDeck);

    const lookoutCab = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(5.8, 3.6, 5.8)), chaletWindowMat);
    lookoutCab.position.y = 22.6;
    lookoutG.add(lookoutCab);
    raycastTargets.push(lookoutCab);

    const lookoutRoof = new THREE.Mesh(
      trackGeo(new THREE.ConeGeometry(5.8, 2.6, 4)),
      trackMat(new THREE.MeshStandardMaterial({ color: 0xb92c30, roughness: 0.85, metalness: 0.0 }))
    );
    lookoutRoof.rotation.y = Math.PI / 4;
    lookoutRoof.position.y = 25.6;
    lookoutG.add(lookoutRoof);

    const lookoutBeacon = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.48, 8, 8)), skyRedBeaconMat);
    lookoutBeacon.position.y = 27.1;
    lookoutG.add(lookoutBeacon);
    root.add(lookoutG);

    // 2 Additional Forest Guard Cabins in scenic forest clearings
    for (const oc of FOREST_OUTPOST_CABINS) {
      const ocy = getTerrainHeight(oc.x, oc.z);
      const outCab = new THREE.Group();
      outCab.position.set(oc.x, ocy, oc.z);
      outCab.rotation.y = oc.rotY;

      const body = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(9.2, 4.0, 10.6)), timberMat);
      body.position.y = 2.0;
      body.castShadow = true;
      body.receiveShadow = true;
      outCab.add(body);
      raycastTargets.push(body);

      const roof = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(7.8, 3.4, 4)), forestRoofMat);
      roof.rotation.y = Math.PI / 4;
      roof.scale.set(1.05, 1, 1.15);
      roof.position.y = 5.6;
      roof.castShadow = true;
      outCab.add(roof);

      const win = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(9.45, 1.4, 5.8)), chaletWindowMat);
      win.position.y = 2.3;
      outCab.add(win);

      const porch = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(9.4, 0.4, 3.2)), warmTimberMat);
      porch.position.set(0, 0.35, 6.4);
      outCab.add(porch);
      root.add(outCab);
    }
  }

  // Forest Campsite Clearing (4 Colorful A-frame Tents, Log Benches & Flickering Campfire)
  const campY = getTerrainHeight(FOREST_CAMP_POS.x, FOREST_CAMP_POS.z);
  const campGroup = new THREE.Group();
  campGroup.position.set(FOREST_CAMP_POS.x, campY, FOREST_CAMP_POS.z);

  const tentColors = [0xea580c, 0x0ea5e9, 0xeab308, 0x10b981];
  const tentGeo = trackGeo(new THREE.CylinderGeometry(0.1, 2.6, 2.8, 3));
  tentGeo.rotateY(Math.PI / 6);
  const tentOffsets: Array<[number, number, number]> = [
    [-7.5, -5.5, 0.7],
    [7.8, -5.0, -0.8],
    [-6.8, 6.8, 2.2],
    [7.2, 6.2, -2.3],
  ];
  tentOffsets.forEach(([tx, tz, rot], idx) => {
    const tMat = trackMat(
      new THREE.MeshStandardMaterial({ color: tentColors[idx % tentColors.length], roughness: 0.9, metalness: 0.0 })
    );
    const tent = new THREE.Mesh(tentGeo, tMat);
    tent.position.set(tx, 1.25, tz);
    tent.rotation.y = rot;
    tent.scale.set(1.05, 1, 1.55);
    tent.castShadow = true;
    campGroup.add(tent);
  });

  // Seating logs around campfire
  for (let l = 0; l < 3; l++) {
    const la = (l / 3) * Math.PI * 2 + 0.35;
    const log = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.32, 0.36, 3.2, 6)), timberMat);
    log.rotation.z = Math.PI / 2;
    log.rotation.y = la + Math.PI / 2;
    log.position.set(Math.cos(la) * 3.1, 0.32, Math.sin(la) * 3.1);
    campGroup.add(log);
  }

  // Campfire stone ring + animated flickering flames + warm night PointLight
  const firePitRing = new THREE.Mesh(
    trackGeo(new THREE.TorusGeometry(1.15, 0.24, 6, 12)),
    darkConcreteMat
  );
  firePitRing.rotation.x = Math.PI / 2;
  firePitRing.position.y = 0.22;
  campGroup.add(firePitRing);

  const campfireFlames: THREE.Mesh[] = [];
  const campFlameOuterMat = trackMat(new THREE.MeshBasicMaterial({ color: 0xff6b1a }));
  const campFlameInnerMat = trackMat(new THREE.MeshBasicMaterial({ color: 0xfde047 }));
  const cfOuter = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.82, 2.1, 6)), campFlameOuterMat);
  cfOuter.position.y = 1.05;
  campGroup.add(cfOuter);
  campfireFlames.push(cfOuter);

  const cfInner = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.45, 1.45, 5)), campFlameInnerMat);
  cfInner.position.y = 0.8;
  campGroup.add(cfInner);
  campfireFlames.push(cfInner);

  // Zero-cost additive warm campfire glow halo (replaces PointLight for max GPU FPS)
  const campfireGlowMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xff8a2b,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );
  const campfireGlow = new THREE.Mesh(
    trackGeo(new THREE.SphereGeometry(3.4, 10, 8)),
    campfireGlowMat
  );
  campfireGlow.position.set(0, 1.8, 0);
  campGroup.add(campfireGlow);
  root.add(campGroup);

  // === 6B-2. FARM & PLANTATION ZONE ("Fazenda Vale Verde", FAZ-1) ===
  const farmPad = helipads.find((h) => h.id === 'pad_farm_verde');
  if (farmPad) {
    const farmPadTex = trackTex(createHelipadTexture(maxAnisotropy, 'forest'));
    const farmPadMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: farmPadTex,
        roughness: 0.88,
        metalness: 0.0,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      })
    );
    const fmPlinth = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(22.4, 2.8, 22.4)), darkConcreteMat);
    fmPlinth.position.set(farmPad.x, farmPad.y - 1.9, farmPad.z);
    fmPlinth.receiveShadow = true;
    root.add(fmPlinth);

    const fmSlab = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(21, 0.85, 21)), farmPadMat);
    fmSlab.position.set(farmPad.x, farmPad.y - 0.42, farmPad.z);
    fmSlab.castShadow = true;
    fmSlab.receiveShadow = true;
    root.add(fmSlab);
    raycastTargets.push(fmSlab);
    addHelipadPerimeterLights(root, farmPad.x, farmPad.y + 0.28, farmPad.z, 9.8);
  }

  const farmGroup = new THREE.Group();
  farmGroup.position.set(FARM_REGION.x, FARM_REGION.groundY, FARM_REGION.z);

  const barnRedMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xa62626, roughness: 0.86, metalness: 0.0 })
  );
  const barnTrimMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xe6ecf2, roughness: 0.88, metalness: 0.0 })
  );
  const siloMetalMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xb0becb, roughness: 0.42, metalness: 0.55 })
  );

  // Classic Red Barn with Pitched Roof & White Trim
  const barnGroup = new THREE.Group();
  barnGroup.position.set(-38, 0, -51);
  const barnBody = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(26, 8.4, 20)), barnRedMat);
  barnBody.position.y = 4.2;
  barnBody.castShadow = true;
  barnBody.receiveShadow = true;
  barnGroup.add(barnBody);
  raycastTargets.push(barnBody);

  const barnRoof = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(14.5, 14.5, 27.6, 3)),
    darkConcreteMat
  );
  barnRoof.rotation.z = Math.PI / 2;
  barnRoof.scale.set(0.56, 1, 1.0);
  barnRoof.position.y = 10.6;
  barnRoof.castShadow = true;
  barnGroup.add(barnRoof);

  const barnDoor = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(8.5, 5.8, 0.4)), barnTrimMat);
  barnDoor.position.set(0, 2.9, 10.1);
  barnGroup.add(barnDoor);

  const barnWin = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(26.3, 1.5, 11.0)), chaletWindowMat);
  barnWin.position.y = 5.4;
  barnGroup.add(barnWin);
  farmGroup.add(barnGroup);

  // 3 Metallic Grain Silos beside the Red Barn
  for (let s = 0; s < 3; s++) {
    const sx = -15 + s * 10.5;
    const sz = -54;
    const siloCyl = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(4.2, 4.2, 14.5, 14)),
      siloMetalMat
    );
    siloCyl.position.set(sx, 7.25, sz);
    siloCyl.castShadow = true;
    siloCyl.receiveShadow = true;
    farmGroup.add(siloCyl);
    raycastTargets.push(siloCyl);

    const siloDome = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(4.2, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.5)),
      siloMetalMat
    );
    siloDome.position.set(sx, 14.5, sz);
    farmGroup.add(siloDome);
  }

  // Geometric Green & Golden Plantation Crop Rows (1 InstancedMesh draw call!)
  const cropRowGeo = trackGeo(new THREE.BoxGeometry(5.2, 1.15, 36));
  const cropRowMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.94, metalness: 0.0 })
  );
  const cropRows: Array<{ x: number; z: number; color: number; scaleY: number }> = [];
  const cropPalette = [0x4c8c30, 0x5c9e38, 0xc9a236, 0xd9b343, 0x3b7a2c, 0xb88f28];
  let plotIdx = 0;
  for (const plotZ of [-62, -16, 30, 74]) {
    const plotColor = cropPalette[plotIdx % cropPalette.length];
    const plotH = plotIdx % 2 === 0 ? 1.15 : 0.85;
    for (let cx = -4; cx <= 118; cx += 7.6) {
      cropRows.push({ x: cx, z: plotZ, color: plotColor, scaleY: plotH });
    }
    plotIdx++;
  }
  const cropInst = new THREE.InstancedMesh(cropRowGeo, cropRowMat, cropRows.length);
  cropInst.receiveShadow = true;
  const farmDummy = new THREE.Object3D();
  const farmCol = new THREE.Color();
  cropRows.forEach((cr, idx) => {
    farmDummy.position.set(cr.x, 0.55 * cr.scaleY, cr.z);
    farmDummy.rotation.set(0, 0, 0);
    farmDummy.scale.set(1, cr.scaleY, 1);
    farmDummy.updateMatrix();
    cropInst.setMatrixAt(idx, farmDummy.matrix);
    farmCol.setHex(cr.color);
    cropInst.setColorAt(idx, farmCol);
  });
  cropInst.instanceMatrix.needsUpdate = true;
  if (cropInst.instanceColor) cropInst.instanceColor.needsUpdate = true;
  cropInst.computeBoundingSphere();
  farmGroup.add(cropInst);

  // Wooden Perimeter Fence Rails around Farm Plots (1 InstancedMesh draw call!)
  const fenceSegs: Array<{ x: number; z: number; rotY: number }> = [];
  for (let fx = -64; fx <= 126; fx += 12) {
    fenceSegs.push({ x: fx, z: -96, rotY: 0 });
    fenceSegs.push({ x: fx, z: 98, rotY: 0 });
  }
  for (let fz = -90; fz <= 92; fz += 12) {
    fenceSegs.push({ x: 132, z: fz, rotY: Math.PI / 2 });
    if (Math.abs(fz + 10) > 28) {
      fenceSegs.push({ x: -70, z: fz, rotY: Math.PI / 2 });
    }
  }
  const fenceGeo = trackGeo(new THREE.BoxGeometry(11.6, 1.45, 0.35));
  const fenceInst = new THREE.InstancedMesh(fenceGeo, warmTimberMat, fenceSegs.length);
  fenceSegs.forEach((fs, idx) => {
    farmDummy.position.set(fs.x, 0.8, fs.z);
    farmDummy.rotation.set(0, fs.rotY, 0);
    farmDummy.scale.setScalar(1);
    farmDummy.updateMatrix();
    fenceInst.setMatrixAt(idx, farmDummy.matrix);
  });
  fenceInst.instanceMatrix.needsUpdate = true;
  fenceInst.computeBoundingSphere();
  farmGroup.add(fenceInst);
  root.add(farmGroup);

  // === 6C. SNOW MOUNTAIN RANGE & SKI RESORT (North Alpine Massif) ===
  const snowPadTex = trackTex(createHelipadTexture(maxAnisotropy, 'snow'));
  const snowPadMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: snowPadTex,
      roughness: 0.88,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
  );

  for (const padId of ['pad_pine_peak', 'pad_ski_base', 'pad_snow_plains']) {
    const pad = helipads.find((h) => h.id === padId);
    if (!pad) continue;
    const plinth = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(22, 3.4, 22)), darkConcreteMat);
    plinth.position.set(pad.x, pad.y - 2.2, pad.z);
    plinth.receiveShadow = true;
    root.add(plinth);

    const slab = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(21, 0.9, 21)), snowPadMat);
    slab.position.set(pad.x, pad.y - 0.45, pad.z);
    slab.castShadow = true;
    slab.receiveShadow = true;
    root.add(slab);
    raycastTargets.push(slab);
    addHelipadPerimeterLights(root, pad.x, pad.y + 0.28, pad.z, 9.6);
  }

  // Stylized A-Frame Alpine Ski Lodge + 6-Chalet Alpine Village around Ski Base
  const skiLodgeY = getTerrainHeight(SKI_BASE_POS.x, SKI_BASE_POS.z);
  const chaletGroup = new THREE.Group();
  chaletGroup.position.set(SKI_BASE_POS.x - 21, skiLodgeY, SKI_BASE_POS.z);

  const snowRoofMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xdce6f0, roughness: 0.9, metalness: 0.0 })
  );

  const chaletBase = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(15.5, 5.6, 17.5)), timberMat);
  chaletBase.position.y = 2.8;
  chaletBase.castShadow = true;
  chaletBase.receiveShadow = true;
  chaletGroup.add(chaletBase);
  raycastTargets.push(chaletBase);

  const chaletRoof = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(13.0, 6.8, 4)), snowRoofMat);
  chaletRoof.rotation.y = Math.PI / 4;
  chaletRoof.scale.set(1.05, 1, 1.18);
  chaletRoof.position.y = 8.6;
  chaletRoof.castShadow = true;
  chaletGroup.add(chaletRoof);

  const chaletWindows = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(15.8, 2.2, 10.4)),
    chaletWindowMat
  );
  chaletWindows.position.y = 3.1;
  chaletGroup.add(chaletWindows);

  const chimney = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.6, 5.2, 1.6)), darkConcreteMat);
  chimney.position.set(-4.2, 8.6, -3.5);
  chaletGroup.add(chimney);
  root.add(chaletGroup);

  // 12 Alpine Village Ski Chalets clustered around the Expanded Ski Base
  const alpineVillageOffsets: Array<{ dx: number; dz: number; rotY: number; scale: number }> = [
    { dx: -48, dz: -14, rotY: 0.25, scale: 0.98 },
    { dx: -44, dz: 18, rotY: -0.35, scale: 0.92 },
    { dx: -18, dz: 32, rotY: 0.12, scale: 0.95 },
    { dx: 26, dz: 20, rotY: -0.42, scale: 0.92 },
    { dx: 42, dz: -8, rotY: 0.48, scale: 0.88 },
    { dx: -62, dz: 8, rotY: 0.18, scale: 0.86 },
    { dx: -64, dz: -32, rotY: -0.22, scale: 0.9 },
    { dx: -32, dz: -40, rotY: 0.42, scale: 0.85 },
    { dx: 8, dz: 44, rotY: -0.15, scale: 0.94 },
    { dx: 48, dz: 26, rotY: 0.35, scale: 0.88 },
    { dx: 62, dz: -2, rotY: -0.28, scale: 0.9 },
    { dx: -42, dz: 44, rotY: 0.24, scale: 0.84 },
  ];
  const miniChaletBodyGeo = trackGeo(new THREE.BoxGeometry(9.6, 4.2, 11.2));
  const miniChaletRoofGeo = trackGeo(new THREE.ConeGeometry(8.2, 4.6, 4));
  const miniChaletWinGeo = trackGeo(new THREE.BoxGeometry(9.9, 1.5, 6.4));
  for (const ch of alpineVillageOffsets) {
    const cx = SKI_BASE_POS.x + ch.dx;
    const cz = SKI_BASE_POS.z + ch.dz;
    const cy = getTerrainHeight(cx, cz);
    const cg = new THREE.Group();
    cg.position.set(cx, cy - 0.3, cz);
    cg.rotation.y = ch.rotY;
    cg.scale.setScalar(ch.scale);

    const cb = new THREE.Mesh(miniChaletBodyGeo, warmTimberMat);
    cb.position.y = 2.1;
    cb.castShadow = true;
    cb.receiveShadow = true;
    cg.add(cb);

    const cr = new THREE.Mesh(miniChaletRoofGeo, snowRoofMat);
    cr.rotation.y = Math.PI / 4;
    cr.scale.set(1.05, 1, 1.15);
    cr.position.y = 6.2;
    cr.castShadow = true;
    cg.add(cr);

    const cw = new THREE.Mesh(miniChaletWinGeo, chaletWindowMat);
    cw.position.y = 2.4;
    cg.add(cw);
    root.add(cg);
  }

  // Demarcated Ski Slalom Runs (Instanced Red & Blue Slalom Marker Poles + Flags!)
  const skiFlagPoints: Array<{ x: number; y: number; z: number; isRed: boolean }> = [];
  for (const runSide of [-1, 1]) {
    const steps = 24;
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      const baseX = THREE.MathUtils.lerp(SNOW_PEAK_POS.x, SKI_BASE_POS.x, t);
      const baseZ = THREE.MathUtils.lerp(SNOW_PEAK_POS.z, SKI_BASE_POS.z, t);
      const curveOffset = Math.sin(t * Math.PI) * 76 * runSide + Math.sin(t * Math.PI * 3) * 16;
      const fx = baseX + curveOffset;
      const fz = baseZ - runSide * 10;
      const fy = getTerrainHeight(fx, fz);
      if (fy < 26) continue;
      skiFlagPoints.push({ x: fx - 7, y: fy, z: fz, isRed: s % 2 === 0 });
      skiFlagPoints.push({ x: fx + 7, y: getTerrainHeight(fx + 7, fz), z: fz, isRed: s % 2 === 0 });
    }
  }
  if (skiFlagPoints.length > 0) {
    const flagPoleGeo = trackGeo(new THREE.CylinderGeometry(0.11, 0.14, 3.6, 5));
    flagPoleGeo.translate(0, 1.8, 0);
    const flagBannerGeo = trackGeo(new THREE.BoxGeometry(1.5, 0.95, 0.12));
    flagBannerGeo.translate(0.75, 3.1, 0);
    const flagPoleMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.65, metalness: 0.2 })
    );
    const flagBannerMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.72, metalness: 0.0 })
    );
    const flagPoleInst = new THREE.InstancedMesh(flagPoleGeo, flagPoleMat, skiFlagPoints.length);
    const flagBannerInst = new THREE.InstancedMesh(flagBannerGeo, flagBannerMat, skiFlagPoints.length);
    const fDummy = new THREE.Object3D();
    const fCol = new THREE.Color();
    skiFlagPoints.forEach((fp, idx) => {
      fDummy.position.set(fp.x, fp.y - 0.15, fp.z);
      fDummy.rotation.set(0, 0.25, 0);
      fDummy.scale.setScalar(1);
      fDummy.updateMatrix();
      flagPoleInst.setMatrixAt(idx, fDummy.matrix);
      flagBannerInst.setMatrixAt(idx, fDummy.matrix);
      fCol.setHex(fp.isRed ? 0xdc2626 : 0x2563eb);
      flagBannerInst.setColorAt(idx, fCol);
    });
    flagPoleInst.instanceMatrix.needsUpdate = true;
    flagBannerInst.instanceMatrix.needsUpdate = true;
    if (flagBannerInst.instanceColor) flagBannerInst.instanceColor.needsUpdate = true;
    flagPoleInst.computeBoundingSphere();
    flagBannerInst.computeBoundingSphere();
    root.add(flagPoleInst, flagBannerInst);
  }

  // Longer Alpine Ski Lift (Teleférico): 9 Steel Pylons + Dual Cables + 14 Animated Gondolas
  const liftStart = new THREE.Vector3(SKI_BASE_POS.x + 12, skiLodgeY + 6.5, SKI_BASE_POS.z - 12);
  const summitTerrainY = getTerrainHeight(SNOW_PEAK_POS.x, SNOW_PEAK_POS.z);
  const liftEnd = new THREE.Vector3(SNOW_PEAK_POS.x - 12, summitTerrainY + 6.2, SNOW_PEAK_POS.z + 12);

  const liftSteelMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.58, metalness: 0.55 })
  );
  const liftCableMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.65, metalness: 0.45 })
  );
  const gondolaRedMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xd93542, roughness: 0.55, metalness: 0.1 })
  );
  const gondolaYellowMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xeab308, roughness: 0.55, metalness: 0.1 })
  );

  const liftDir = new THREE.Vector3().subVectors(liftEnd, liftStart);
  const liftYaw = Math.atan2(liftDir.x, liftDir.z);
  const liftRight = new THREE.Vector3(Math.cos(liftYaw), 0, -Math.sin(liftYaw));
  const liftTowerTops: THREE.Vector3[] = [];

  const pylonCount = 9;
  for (let i = 0; i < pylonCount; i++) {
    const frac = i / (pylonCount - 1);
    const px = THREE.MathUtils.lerp(liftStart.x, liftEnd.x, frac);
    const pz = THREE.MathUtils.lerp(liftStart.z, liftEnd.z, frac);
    const groundY = getTerrainHeight(px, pz);
    const towerH = 11.2;
    const topPos = new THREE.Vector3(px, groundY + towerH, pz);
    liftTowerTops.push(topPos);

    const pylonGroup = new THREE.Group();
    pylonGroup.position.set(px, groundY, pz);
    pylonGroup.rotation.y = liftYaw;

    const mast = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.45, 0.78, towerH, 6)),
      liftSteelMat
    );
    mast.position.y = towerH / 2;
    mast.castShadow = true;
    pylonGroup.add(mast);

    const crossArm = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(5.8, 0.55, 0.75)),
      liftSteelMat
    );
    crossArm.position.y = towerH - 0.25;
    pylonGroup.add(crossArm);

    for (const side of [-1, 1]) {
      const pulley = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.58, 0.58, 0.28, 8)),
        gondolaYellowMat
      );
      pulley.rotation.z = Math.PI / 2;
      pulley.position.set(side * 2.55, towerH - 0.1, 0);
      pylonGroup.add(pulley);
    }
    root.add(pylonGroup);
  }

  const cableUpAxis = new THREE.Vector3(0, 1, 0);
  const tmpSegA = new THREE.Vector3();
  const tmpSegB = new THREE.Vector3();
  const tmpSegMid = new THREE.Vector3();
  const tmpSegDir = new THREE.Vector3();

  for (let i = 0; i < liftTowerTops.length - 1; i++) {
    for (const side of [-1, 1]) {
      tmpSegA.copy(liftTowerTops[i]).addScaledVector(liftRight, side * 2.5);
      tmpSegB.copy(liftTowerTops[i + 1]).addScaledVector(liftRight, side * 2.5);
      const segLen = tmpSegA.distanceTo(tmpSegB);
      tmpSegMid.addVectors(tmpSegA, tmpSegB).multiplyScalar(0.5);
      tmpSegDir.subVectors(tmpSegB, tmpSegA).normalize();

      const cableMesh = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.09, 0.09, segLen, 5)),
        liftCableMat
      );
      cableMesh.position.copy(tmpSegMid);
      cableMesh.quaternion.setFromUnitVectors(cableUpAxis, tmpSegDir);
      root.add(cableMesh);
    }
  }

  // 14 Animated Ski Lift Gondolas rendered via 2 InstancedMeshes (28 meshes + 14 shadows -> 2 calls!)
  const liftGondolas: Array<{ phase: number; side: number }> = [];
  const gondolaHangerGeo = trackGeo(new THREE.CylinderGeometry(0.06, 0.06, 1.5, 5));
  gondolaHangerGeo.translate(0, -0.75, 0);
  const gondolaCabinGeo = trackGeo(new THREE.BoxGeometry(1.5, 1.5, 1.9));
  gondolaCabinGeo.translate(0, -2.1, 0);
  const gondolaCabinMat = trackMat(new THREE.MeshLambertMaterial({ color: 0xffffff }));
  const gondolaHangerInst = new THREE.InstancedMesh(gondolaHangerGeo, liftSteelMat, 14);
  const gondolaCabinInst = new THREE.InstancedMesh(gondolaCabinGeo, gondolaCabinMat, 14);
  gondolaHangerInst.castShadow = false;
  gondolaCabinInst.castShadow = false;
  gondolaHangerInst.frustumCulled = false;
  gondolaCabinInst.frustumCulled = false;
  const gondolaCol = new THREE.Color();
  for (let i = 0; i < 14; i++) {
    gondolaCol.setHex(i % 2 === 0 ? 0xd93542 : 0xeab308);
    gondolaCabinInst.setColorAt(i, gondolaCol);
    liftGondolas.push({
      phase: (i % 7) / 7,
      side: i < 7 ? 1 : -1,
    });
  }
  if (gondolaCabinInst.instanceColor) gondolaCabinInst.instanceColor.needsUpdate = true;
  root.add(gondolaHangerInst, gondolaCabinInst);

  // Summit Radar & Antenna Station atop East Alpine Horn (RADAR_PEAK_POS)
  const radarPeakY = getTerrainHeight(RADAR_PEAK_POS.x, RADAR_PEAK_POS.z);
  const summitStation = new THREE.Group();
  summitStation.position.set(RADAR_PEAK_POS.x, radarPeakY - 0.5, RADAR_PEAK_POS.z);

  const radarBunker = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(13, 5.2, 11)), concreteMat);
  radarBunker.position.y = 2.6;
  radarBunker.castShadow = true;
  radarBunker.receiveShadow = true;
  summitStation.add(radarBunker);
  raycastTargets.push(radarBunker);

  const radomeMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xe6edf5, roughness: 0.85, metalness: 0.0, flatShading: true })
  );
  const radome = new THREE.Mesh(trackGeo(new THREE.IcosahedronGeometry(5.6, 1)), radomeMat);
  radome.position.set(-2.2, 8.8, 0);
  radome.castShadow = true;
  summitStation.add(radome);
  raycastTargets.push(radome);

  const summitMast = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.28, 0.72, 22, 6)), craneRedMat);
  summitMast.position.set(5.4, 13.5, -2.5);
  summitMast.castShadow = true;
  summitStation.add(summitMast);

  const summitBeacon = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.72, 8, 8)), skyRedBeaconMat);
  summitBeacon.position.set(5.4, 24.9, -2.5);
  summitStation.add(summitBeacon);

  const summitRadarDish = new THREE.Group();
  summitRadarDish.position.set(4.8, 6.2, 3.2);
  const sDishMast = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.28, 0.34, 2.2, 6)), darkConcreteMat);
  summitRadarDish.add(sDishMast);
  const sDishBar = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(6.4, 1.1, 0.65)), craneRedMat);
  sDishBar.position.y = 1.4;
  summitRadarDish.add(sDishBar);
  summitStation.add(summitRadarDish);
  root.add(summitStation);

  // === 6D. DESERT & CANYON BIOME ("Posto Cânion", DES-1 + Outpost Station + Solar Array) ===
  const desertPad = helipads.find((h) => h.id === 'pad_desert_canyon');
  if (desertPad) {
    const desertPadTex = trackTex(createHelipadTexture(maxAnisotropy, 'desert'));
    const desertPadMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: desertPadTex,
        roughness: 0.88,
        metalness: 0.0,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      })
    );
    const dPlinth = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(22.4, 3.2, 22.4)), sandstoneMat);
    dPlinth.position.set(desertPad.x, desertPad.y - 2.1, desertPad.z);
    dPlinth.receiveShadow = true;
    root.add(dPlinth);

    const dSlab = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(21, 0.9, 21)), desertPadMat);
    dSlab.position.set(desertPad.x, desertPad.y - 0.45, desertPad.z);
    dSlab.castShadow = true;
    dSlab.receiveShadow = true;
    root.add(dSlab);
    raycastTargets.push(dSlab);
    addHelipadPerimeterLights(root, desertPad.x, desertPad.y + 0.28, desertPad.z, 9.8);

    const desertGroundY = getTerrainHeight(DESERT_PAD_POS.x, DESERT_PAD_POS.z);
    const outpostGroup = new THREE.Group();
    outpostGroup.position.set(DESERT_PAD_POS.x + 22, desertGroundY, DESERT_PAD_POS.z - 2);

    const outpostWallMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xd4b68c, roughness: 0.92, metalness: 0.0 })
    );
    const outpostMain = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(13.5, 4.8, 16)), outpostWallMat);
    outpostMain.position.y = 2.4;
    outpostMain.castShadow = true;
    outpostMain.receiveShadow = true;
    outpostGroup.add(outpostMain);
    raycastTargets.push(outpostMain);

    const outpostRoof = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(14.8, 0.8, 17.2)), sandstoneMat);
    outpostRoof.position.y = 5.1;
    outpostRoof.castShadow = true;
    outpostGroup.add(outpostRoof);

    const outpostWin = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(13.75, 1.6, 8.8)), chaletWindowMat);
    outpostWin.position.y = 2.8;
    outpostGroup.add(outpostWin);
    root.add(outpostGroup);

    // 2 Large Industrial Fuel Tanks next to Posto Cânion
    for (const tz of [12.5, 19.5]) {
      const tx = DESERT_PAD_POS.x + 23;
      const tPosZ = DESERT_PAD_POS.z + tz;
      const ty = getTerrainHeight(tx, tPosZ);
      const tank = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(2.35, 2.35, 9.2, 12)),
        fuelTankMat
      );
      tank.rotation.z = Math.PI / 2;
      tank.position.set(tx, ty + 2.5, tPosZ);
      tank.castShadow = true;
      tank.receiveShadow = true;
      root.add(tank);
    }

    // 3 Parabolic Satellite Dishes on the Desert Ridge
    const dishCoords = [
      { x: DESERT_PAD_POS.x + 19, z: DESERT_PAD_POS.z - 19, yaw: 0.4 },
      { x: DESERT_PAD_POS.x + 29, z: DESERT_PAD_POS.z - 22, yaw: -0.25 },
      { x: DESERT_PAD_POS.x + 10, z: DESERT_PAD_POS.z - 24, yaw: 0.8 },
    ];
    for (const dc of dishCoords) {
      const dy = getTerrainHeight(dc.x, dc.z);
      const dishG = new THREE.Group();
      dishG.position.set(dc.x, dy, dc.z);
      dishG.rotation.y = dc.yaw;
      const ped = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.45, 0.72, 3.6, 6)), darkConcreteMat);
      ped.position.y = 1.8;
      dishG.add(ped);
      const bowl = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(2.9, 0.65, 1.25, 12)), concreteMat);
      bowl.position.set(0, 4.1, 0);
      bowl.rotation.x = 0.68;
      bowl.castShadow = true;
      dishG.add(bowl);
      root.add(dishG);
    }

    // Expanded Solar Panel Array next to Desert Outpost (2 rows x 3 panels)
    const solarPanelMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x1e3a5f, roughness: 0.35, metalness: 0.45 })
    );
    for (let row = 0; row < 2; row++) {
      for (let s = 0; s < 3; s++) {
        const spX = DESERT_PAD_POS.x - 19 - s * 5.2;
        const spZ = DESERT_PAD_POS.z - 12 - row * 5.4;
        const spY = getTerrainHeight(spX, spZ);
        const stand = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.18, 0.24, 2.2, 6)), darkConcreteMat);
        stand.position.set(spX, spY + 1.1, spZ);
        root.add(stand);

        const panel = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(4.0, 0.16, 2.6)), solarPanelMat);
        panel.position.set(spX, spY + 2.3, spZ);
        panel.rotation.x = 0.42;
        panel.castShadow = true;
        root.add(panel);
      }
    }
  }

  // Merged Terrain-hugging Desert Dirt Roads linking Airbase -> Posto Cânion -> Wind Farm (70 draw calls -> 1!)
  const dirtRoadMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xa16236,
      roughness: 0.96,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
  );
  const dirtRoadGeos: THREE.BufferGeometry[] = [];
  const buildDirtRoad = (x1: number, z1: number, x2: number, z2: number, segs: number) => {
    const segLen = Math.hypot(x2 - x1, z2 - z1) / segs;
    const yaw = Math.atan2(x2 - x1, z2 - z1);
    for (let i = 0; i < segs; i++) {
      const t0 = i / segs;
      const t1 = (i + 1) / segs;
      const mx = THREE.MathUtils.lerp(x1, x2, (t0 + t1) * 0.5);
      const mz = THREE.MathUtils.lerp(z1, z2, (t0 + t1) * 0.5);
      const y0 = getTerrainHeight(THREE.MathUtils.lerp(x1, x2, t0), THREE.MathUtils.lerp(z1, z2, t0));
      const y1 = getTerrainHeight(THREE.MathUtils.lerp(x1, x2, t1), THREE.MathUtils.lerp(z1, z2, t1));
      const my = (y0 + y1) * 0.5 + 0.16;
      const pitch = Math.atan2(y1 - y0, segLen);
      pushTransformedGeo(
        dirtRoadGeos,
        new THREE.BoxGeometry(7.2, 0.25, segLen + 1.2),
        mx,
        my,
        mz,
        -pitch,
        yaw,
        0
      );
    }
  };
  buildDirtRoad(AIRBASE_CENTER.x + 13, AIRBASE_CENTER.z + 45, DESERT_PAD_POS.x - 16, DESERT_PAD_POS.z - 16, 22);
  buildDirtRoad(DESERT_PAD_POS.x + 18, DESERT_PAD_POS.z + 12, SOLAR_STATION_POS.x - 18, SOLAR_STATION_POS.z - 10, 16);
  buildDirtRoad(DESERT_PAD_POS.x - 16, DESERT_PAD_POS.z + 10, WIND_TURBINES[0].x + 14, WIND_TURBINES[0].z + 8, 16);
  buildDirtRoad(WIND_TURBINES[0].x + 14, WIND_TURBINES[0].z + 8, WIND_TURBINES[3].x + 12, WIND_TURBINES[3].z - 10, 16);
  const mergedDirtRoadGeo = mergeNormalizedGeos(dirtRoadGeos);
  if (mergedDirtRoadGeo) {
    const dirtRoadMesh = new THREE.Mesh(mergedDirtRoadGeo, dirtRoadMat);
    dirtRoadMesh.receiveShadow = true;
    dirtRoadMesh.castShadow = false;
    root.add(dirtRoadMesh);
  }

  // === 6D-2. LARGE DESERT SOLAR POWER STATION ("Estação Solar Deserto", DES-2) ===
  const solarPad = helipads.find((h) => h.id === 'pad_desert_solar');
  if (solarPad) {
    const solarPadTex = trackTex(createHelipadTexture(maxAnisotropy, 'desert'));
    const solarPadMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: solarPadTex,
        roughness: 0.88,
        metalness: 0.0,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      })
    );
    const sPlinth = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(22.4, 3.0, 22.4)), sandstoneMat);
    sPlinth.position.set(solarPad.x, solarPad.y - 2.0, solarPad.z);
    sPlinth.receiveShadow = true;
    root.add(sPlinth);

    const sSlab = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(21, 0.9, 21)), solarPadMat);
    sSlab.position.set(solarPad.x, solarPad.y - 0.45, solarPad.z);
    sSlab.castShadow = true;
    sSlab.receiveShadow = true;
    root.add(sSlab);
    raycastTargets.push(sSlab);
    addHelipadPerimeterLights(root, solarPad.x, solarPad.y + 0.28, solarPad.z, 9.8);
  }

  const solarGroup = new THREE.Group();
  solarGroup.position.set(SOLAR_STATION_POS.x, SOLAR_STATION_POS.y, SOLAR_STATION_POS.z);

  // Solar Station Control & Inverter Building
  const solarControl = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(18, 6.8, 22)), concreteMat);
  solarControl.position.set(38, 3.4, -2);
  solarControl.castShadow = true;
  solarControl.receiveShadow = true;
  solarGroup.add(solarControl);
  raycastTargets.push(solarControl);

  const solarControlWin = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(18.3, 2.0, 12.0)), chaletWindowMat);
  solarControlWin.position.set(38, 4.4, -2);
  solarGroup.add(solarControlWin);

  // 48 Instanced Reflective Tilted Solar Panels (1 draw call for stands + 1 for panels!)
  const solarGlassMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x163259, roughness: 0.16, metalness: 0.68 })
  );
  const sStandGeo = trackGeo(new THREE.CylinderGeometry(0.24, 0.34, 2.8, 6));
  sStandGeo.translate(0, 1.4, 0);
  const sPanelGeo = trackGeo(new THREE.BoxGeometry(8.2, 0.22, 4.8));
  const sPanelPositions: Array<{ x: number; z: number }> = [];
  for (let row = 0; row < 6; row++) {
    for (let col = 0; col < 8; col++) {
      sPanelPositions.push({
        x: -54 + col * 10.6,
        z: -36 + row * 12.8,
      });
    }
  }
  const sStandInst = new THREE.InstancedMesh(sStandGeo, darkConcreteMat, sPanelPositions.length);
  const sPanelInst = new THREE.InstancedMesh(sPanelGeo, solarGlassMat, sPanelPositions.length);
  sPanelInst.castShadow = false;
  sPanelInst.receiveShadow = true;
  const sDummy = new THREE.Object3D();
  sPanelPositions.forEach((sp, idx) => {
    sDummy.position.set(sp.x, 0, sp.z);
    sDummy.rotation.set(0, 0, 0);
    sDummy.scale.setScalar(1);
    sDummy.updateMatrix();
    sStandInst.setMatrixAt(idx, sDummy.matrix);

    sDummy.position.set(sp.x, 2.9, sp.z);
    sDummy.rotation.set(0.38, 0, 0);
    sDummy.updateMatrix();
    sPanelInst.setMatrixAt(idx, sDummy.matrix);
  });
  sStandInst.instanceMatrix.needsUpdate = true;
  sPanelInst.instanceMatrix.needsUpdate = true;
  sStandInst.computeBoundingSphere();
  sPanelInst.computeBoundingSphere();
  solarGroup.add(sStandInst, sPanelInst);
  root.add(solarGroup);

  // Wind Farm ("Parque Eólico") — Static towers merged + ALL spinning rotors in 1 single InstancedMesh!
  const turbineWhiteMat = trackMat(new THREE.MeshLambertMaterial({ color: 0xe6edf5 }));
  const turbineTowerGeo = trackGeo(new THREE.CylinderGeometry(0.95, 1.95, 44, 10));
  const turbineNacelleGeo = trackGeo(new THREE.BoxGeometry(2.6, 2.4, 6.2));
  // Merge nose cone + 3 blades into ONE vertex-colored rotor geometry -> 1 single InstancedMesh for ALL turbines!
  const rotorParts: THREE.BufferGeometry[] = [];
  pushTransformedGeo(rotorParts, new THREE.ConeGeometry(1.1, 2.4, 8), 0, 0, 0.8, Math.PI / 2, 0, 0, 1, 1, 1, 0xc2382c);
  for (let b = 0; b < 3; b++) {
    const bGeo = new THREE.BoxGeometry(1.15, 18.5, 0.34);
    bGeo.translate(0, 9.25, 0);
    pushTransformedGeo(rotorParts, bGeo, 0, 0, 0, 0, 0, (b / 3) * Math.PI * 2, 1, 1, 1, 0xe6edf5);
  }
  const mergedTurbineRotorGeo = mergeNormalizedGeos(rotorParts, true)!;
  const windRotorInst = new THREE.InstancedMesh(
    mergedTurbineRotorGeo,
    vertexColorLambertMat,
    WIND_TURBINES.length
  );
  windRotorInst.castShadow = false;
  windRotorInst.frustumCulled = false;

  const windTurbineRotors: Array<{
    hubPos: THREE.Vector3;
    yaw: number;
    roll: number;
    speedMult: number;
    sphere: THREE.Sphere;
  }> = [];
  const wtDummy = new THREE.Object3D();
  WIND_TURBINES.forEach((wt, idx) => {
    const wy = getTerrainHeight(wt.x, wt.z);
    const yaw = 0.72 + (idx % 3) * 0.06;
    const tg = new THREE.Group();
    tg.position.set(wt.x, wy - 0.5, wt.z);
    tg.rotation.y = yaw;

    const tower = new THREE.Mesh(turbineTowerGeo, turbineWhiteMat);
    tower.position.y = 22;
    tg.add(tower);
    raycastTargets.push(tower);

    const nacelle = new THREE.Mesh(turbineNacelleGeo, turbineWhiteMat);
    nacelle.position.set(0, 44.6, 0.5);
    tg.add(nacelle);
    root.add(tg);

    skyRedBeaconCoords.push({
      x: wt.x - Math.sin(yaw) * 1.6,
      y: wy - 0.5 + 46.3,
      z: wt.z - Math.cos(yaw) * 1.6,
      r: 0.52,
    });

    const hubPos = new THREE.Vector3(
      wt.x + Math.sin(yaw) * 3.8,
      wy - 0.5 + 44.6,
      wt.z + Math.cos(yaw) * 3.8
    );
    const initRoll = idx * 1.15;
    wtDummy.position.copy(hubPos);
    wtDummy.rotation.set(0, yaw, initRoll, 'YXZ');
    wtDummy.scale.setScalar(1);
    wtDummy.updateMatrix();
    windRotorInst.setMatrixAt(idx, wtDummy.matrix);

    windTurbineRotors.push({
      hubPos,
      yaw,
      roll: initRoll,
      speedMult: 0.92 + (idx % 3) * 0.12,
      sphere: new THREE.Sphere(new THREE.Vector3(wt.x, wy + 34, wt.z), 52),
    });
  });
  windRotorInst.instanceMatrix.needsUpdate = true;
  root.add(windRotorInst);

  // === 6E. COSTA DO SOL BEACH (South-East ONLY: Helipad SOL-1 + Wooden Pier + Beach Umbrellas) ===
  const beachPad = helipads.find((h) => h.id === 'pad_beach_sol');
  if (beachPad) {
    const beachPadTex = trackTex(createHelipadTexture(maxAnisotropy, 'beach'));
    const beachPadMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: beachPadTex,
        roughness: 0.88,
        metalness: 0.0,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      })
    );
    const bDeck = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(23, 1.4, 23)), warmTimberMat);
    bDeck.position.set(beachPad.x, beachPad.y - 0.9, beachPad.z);
    bDeck.receiveShadow = true;
    root.add(bDeck);

    const bSlab = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(21, 0.6, 21)), beachPadMat);
    bSlab.position.set(beachPad.x, beachPad.y - 0.3, beachPad.z);
    bSlab.castShadow = true;
    bSlab.receiveShadow = true;
    root.add(bSlab);
    raycastTargets.push(bSlab);
    addHelipadPerimeterLights(root, beachPad.x, beachPad.y + 0.28, beachPad.z, 9.8);
  }

  // Two Wooden Marina Piers + 10 Moored Bobbing Boats advancing into Costa do Sol Bay
  const pavilionRoofMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xc99f62, roughness: 0.92, metalness: 0.0 })
  );
  const boatHullColors = [0xf8fafc, 0x0284c7, 0xd93542, 0xf59e0b, 0x10b981];
  const marinaBoatHullGeo = trackGeo(new THREE.BoxGeometry(3.2, 1.25, 7.6));
  const marinaBoatCabGeo = trackGeo(new THREE.BoxGeometry(2.3, 1.2, 3.0));
  const marinaBoatEntries: Array<{
    x: number;
    baseY: number;
    z: number;
    yaw: number;
    phase: number;
    colorHex: number;
  }> = [];

  BEACH_PIERS.forEach((pierSpec, pierIdx) => {
    const pierGroup = new THREE.Group();
    const pierDx = pierSpec.x2 - pierSpec.x1;
    const pierDz = pierSpec.z2 - pierSpec.z1;
    const pierLen = Math.hypot(pierDx, pierDz);
    const pierMidX = (pierSpec.x1 + pierSpec.x2) * 0.5;
    const pierMidZ = (pierSpec.z1 + pierSpec.z2) * 0.5;
    const pierYaw = Math.atan2(pierDx, pierDz);

    pierGroup.position.set(pierMidX, pierSpec.deckY, pierMidZ);
    pierGroup.rotation.y = pierYaw;

    const pierDeck = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(8.8, 0.65, pierLen)), warmTimberMat);
    pierDeck.castShadow = true;
    pierDeck.receiveShadow = true;
    pierGroup.add(pierDeck);
    raycastTargets.push(pierDeck);

    // Side Marina Finger Docks
    for (const dockZ of [-pierLen * 0.14, pierLen * 0.14]) {
      for (const side of [-1, 1]) {
        const finger = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(14.0, 0.45, 2.6)), warmTimberMat);
        finger.position.set(side * 10.8, -0.55, dockZ);
        finger.castShadow = true;
        pierGroup.add(finger);
      }
    }

    // Wider wooden plaza & shaded beach pavilion at the ocean tip of the pier
    const pierTipDeck = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(16.5, 0.72, 15.0)), warmTimberMat);
    pierTipDeck.position.set(0, 0.04, pierLen * 0.5);
    pierTipDeck.castShadow = true;
    pierTipDeck.receiveShadow = true;
    pierGroup.add(pierTipDeck);
    raycastTargets.push(pierTipDeck);

    for (const px of [-5.2, 5.2]) {
      for (const pz of [-4.2, 4.2]) {
        const post = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.22, 0.26, 4.4, 6)), timberMat);
        post.position.set(px, 2.4, pierLen * 0.5 + pz);
        post.castShadow = true;
        pierGroup.add(post);
      }
    }
    const pavRoof = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(9.4, 3.2, 4)), pavilionRoofMat);
    pavRoof.rotation.y = Math.PI / 4;
    pavRoof.position.set(0, 6.1, pierLen * 0.5);
    pavRoof.castShadow = true;
    pierGroup.add(pavRoof);

    // Merged submerged wooden pilings & pier side lantern posts (50 draw calls -> 2 per pier!)
    const pierTimberGeos: THREE.BufferGeometry[] = [];
    const pierBulbGeos: THREE.BufferGeometry[] = [];
    const pilingSteps = 12;
    for (let i = 0; i <= pilingSteps; i++) {
      const lz = -pierLen * 0.46 + (i / pilingSteps) * (pierLen * 0.94);
      for (const side of [-3.7, 3.7]) {
        pushTransformedGeo(pierTimberGeos, new THREE.CylinderGeometry(0.32, 0.36, 11, 6), side, -5.2, lz);
      }
      if (i % 2 === 1) {
        for (const side of [-4.0, 4.0]) {
          pushTransformedGeo(pierTimberGeos, new THREE.CylinderGeometry(0.1, 0.12, 2.4, 5), side, 1.4, lz);
          pushTransformedGeo(pierBulbGeos, new THREE.SphereGeometry(0.28, 6, 6), side, 2.65, lz);
        }
      }
    }
    const mergedPierTimber = mergeNormalizedGeos(pierTimberGeos);
    if (mergedPierTimber) pierGroup.add(new THREE.Mesh(mergedPierTimber, timberMat));
    const mergedPierBulbs = mergeNormalizedGeos(pierBulbGeos);
    if (mergedPierBulbs) pierGroup.add(new THREE.Mesh(mergedPierBulbs, lampBulbMat));

    // Register 5 Moored Marina Boats into a single instanced bobbing fleet (20 meshes -> 2 InstancedMeshes total!)
    const boatOffsets: Array<[number, number, number]> = [
      [-11.8, -pierLen * 0.14 + 4.4, 0.08],
      [11.8, -pierLen * 0.14 + 4.4, -0.06],
      [-11.8, pierLen * 0.14 + 4.4, 0.05],
      [11.8, pierLen * 0.14 + 4.4, -0.09],
      [12.8, pierLen * 0.14 - 4.4, 0.04],
    ];
    const cosPY = Math.cos(pierYaw);
    const sinPY = Math.sin(pierYaw);
    boatOffsets.forEach(([bx, bz, rot], idx) => {
      const wx = pierMidX + bx * cosPY + bz * sinPY;
      const wz = pierMidZ - bx * sinPY + bz * cosPY;
      marinaBoatEntries.push({
        x: wx,
        baseY: OCEAN_LEVEL + 0.15,
        z: wz,
        yaw: pierYaw + rot + Math.PI * 0.5,
        phase: idx * 1.35 + pierIdx * 2.1,
        colorHex: boatHullColors[(idx + pierIdx * 2) % boatHullColors.length],
      });
    });
    root.add(pierGroup);
  });

  const marinaHullMat = trackMat(new THREE.MeshLambertMaterial({ color: 0xffffff }));
  const marinaHullInst = new THREE.InstancedMesh(
    marinaBoatHullGeo,
    marinaHullMat,
    Math.max(1, marinaBoatEntries.length)
  );
  const marinaCabinInst = new THREE.InstancedMesh(
    marinaBoatCabGeo,
    concreteMat,
    Math.max(1, marinaBoatEntries.length)
  );
  marinaHullInst.castShadow = false;
  marinaCabinInst.castShadow = false;
  marinaHullInst.frustumCulled = false;
  marinaCabinInst.frustumCulled = false;
  {
    const mbDummy = new THREE.Object3D();
    const mbCol = new THREE.Color();
    for (let i = 0; i < marinaBoatEntries.length; i++) {
      const mb = marinaBoatEntries[i];
      mbDummy.position.set(mb.x, mb.baseY + 0.45, mb.z);
      mbDummy.rotation.set(0, mb.yaw, 0, 'YXZ');
      mbDummy.scale.setScalar(1);
      mbDummy.updateMatrix();
      marinaHullInst.setMatrixAt(i, mbDummy.matrix);
      mbCol.setHex(mb.colorHex);
      marinaHullInst.setColorAt(i, mbCol);

      mbDummy.position.set(
        mb.x - Math.sin(mb.yaw) * 0.6,
        mb.baseY + 1.45,
        mb.z - Math.cos(mb.yaw) * 0.6
      );
      mbDummy.updateMatrix();
      marinaCabinInst.setMatrixAt(i, mbDummy.matrix);
    }
    marinaHullInst.instanceMatrix.needsUpdate = true;
    marinaCabinInst.instanceMatrix.needsUpdate = true;
    if (marinaHullInst.instanceColor) marinaHullInst.instanceColor.needsUpdate = true;
    root.add(marinaHullInst, marinaCabinInst);
  }

  // Two Coastal Resort Hotels + Turquoise Swimming Pools along Costa do Sol
  const resortWallMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xe7dfd1, roughness: 0.88, metalness: 0.0 })
  );
  const resortRoofMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xc2633a, roughness: 0.86, metalness: 0.0 })
  );
  const poolWaterMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x16b8cf, roughness: 0.14, metalness: 0.18 })
  );

  for (const resSpec of RESORT_HOTELS) {
    const resortY = getTerrainHeight(resSpec.x, resSpec.z);
    const resortGroup = new THREE.Group();
    resortGroup.position.set(resSpec.x, resortY - 0.3, resSpec.z);
    resortGroup.rotation.y = resSpec.rotY;

    const resortMain = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(38, 14.2, 16.5)), resortWallMat);
    resortMain.position.set(0, 7.1, -6);
    resortMain.castShadow = true;
    resortMain.receiveShadow = true;
    resortGroup.add(resortMain);
    raycastTargets.push(resortMain);

    const resortUpper = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(26, 5.6, 12.5)), resortWallMat);
    resortUpper.position.set(0, 16.8, -6);
    resortUpper.castShadow = true;
    resortGroup.add(resortUpper);

    const resortRoof = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(27.4, 0.95, 13.8)), resortRoofMat);
    resortRoof.position.set(0, 20.0, -6);
    resortGroup.add(resortRoof);

    const resortWin = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(34, 10.2, 16.8)), chaletWindowMat);
    resortWin.position.set(0, 7.4, -6);
    resortGroup.add(resortWin);

    const sunDeck = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(40, 0.6, 19)), concreteMat);
    sunDeck.position.set(0, 0.4, 11.5);
    sunDeck.receiveShadow = true;
    resortGroup.add(sunDeck);

    const poolWater = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(24, 0.5, 11.2)), poolWaterMat);
    poolWater.position.set(0, 0.62, 12.0);
    resortGroup.add(poolWater);
    root.add(resortGroup);
  }

  // === 10x EXPANDED COSTA DO SOL BOARDWALK ("AVENIDA BEIRA-MAR / ORLA") + BEACH PROPS ===
  const boardwalkPoints: Array<{ x: number; z: number; y: number }> = [];
  const boardwalkPalms: Array<{ x: number; y: number; z: number; scale: number; yaw: number }> = [];
  const boardwalkLamps: Array<{ x: number; z: number; y: number; rotY: number }> = [];

  const buildBoardwalkArc = (angStart: number, angEnd: number, steps: number) => {
    const arcPts: Array<{ x: number; z: number }> = [];
    for (let s = 0; s <= steps; s++) {
      const ang = angStart + (s / steps) * (angEnd - angStart);
      const r = getIslandCoastRadius(ang) - 134;
      const bx = Math.cos(ang) * r;
      const bz = Math.sin(ang) * r;
      if (getRiverSample(bx, bz).dist < 38) continue;
      arcPts.push({ x: bx, z: bz });
      boardwalkPoints.push({ x: bx, z: bz, y: getTerrainHeight(bx, bz) });
    }
    if (arcPts.length < 2) return;

    const bwGeo = makeUVRibbonGeo(arcPts, 5.25, 0.22, 14, 0);
    const bwMesh = new THREE.Mesh(trackGeo(bwGeo), boardwalkMat);
    bwMesh.receiveShadow = true;
    bwMesh.castShadow = false;
    root.add(bwMesh);
    cityFixedMeshes.add(bwMesh);

    // Aligned Coconut Palms + Coastal Streetlamps along the Beira-Mar promenade
    for (let i = 1; i < arcPts.length - 1; i++) {
      const prev = arcPts[i - 1];
      const cur = arcPts[i];
      const next = arcPts[i + 1];
      const dx = next.x - prev.x;
      const dz = next.z - prev.z;
      const len = Math.hypot(dx, dz) || 1;
      const nx = -dz / len;
      const nz = dx / len;
      const curY = getTerrainHeight(cur.x, cur.z);
      if (curY < 1.2 || curY > 9.5) continue;

      for (const side of [-1, 1]) {
        const px = cur.x + nx * side * 6.8;
        const pz = cur.z + nz * side * 6.8;
        if (Math.hypot(px - BEACH_PAD_POS.x, pz - BEACH_PAD_POS.z) < 34) continue;
        if (getHighwaySample(px, pz).dist < 18) continue;
        let nearResort = false;
        for (const res of RESORT_HOTELS) {
          if (Math.hypot(px - res.x, pz - res.z) < 42) nearResort = true;
        }
        if (nearResort) continue;
        const py = getTerrainHeight(px, pz);
        if (py >= 1.1 && py <= 9.5) {
          boardwalkPalms.push({
            x: px,
            y: py,
            z: pz,
            scale: 1.05 + ((i + (side > 0 ? 1 : 0)) % 3) * 0.14,
            yaw: Math.atan2(nx * side, nz * side) + 0.4,
          });
        }
      }

      if (i % 2 === 0) {
        const lx = cur.x + nx * 4.4;
        const lz = cur.z + nz * 4.4;
        const ly = getTerrainHeight(lx, lz);
        if (ly >= 1.2 && ly <= 9.5 && getHighwaySample(lx, lz).dist >= 14) {
          boardwalkLamps.push({
            x: lx,
            z: lz,
            y: ly + 0.18,
            rotY: Math.atan2(-nx, -nz),
          });
        }
      }
    }
  };

  buildBoardwalkArc(0.75, 1.44, 132);
  buildBoardwalkArc(0.57, 0.655, 22);

  if (boardwalkLamps.length > 0) {
    const bwPoleInst = new THREE.InstancedMesh(poleGeo, lampPoleMat, boardwalkLamps.length);
    const bwBulbInst = new THREE.InstancedMesh(bulbGeo, lampBulbMat, boardwalkLamps.length);
    const bwPoolInst = new THREE.InstancedMesh(poolGeo, lampGlowPoolMat, boardwalkLamps.length);
    const bwDummy = new THREE.Object3D();
    for (let i = 0; i < boardwalkLamps.length; i++) {
      const lp = boardwalkLamps[i];
      bwDummy.position.set(lp.x, lp.y, lp.z);
      bwDummy.rotation.set(0, lp.rotY, 0);
      bwDummy.scale.setScalar(1);
      bwDummy.updateMatrix();
      bwPoleInst.setMatrixAt(i, bwDummy.matrix);
      bwBulbInst.setMatrixAt(i, bwDummy.matrix);

      bwDummy.position.set(
        lp.x + Math.sin(lp.rotY) * 1.74,
        lp.y + 0.06,
        lp.z + Math.cos(lp.rotY) * 1.74
      );
      bwDummy.rotation.set(0, 0, 0);
      bwDummy.updateMatrix();
      bwPoolInst.setMatrixAt(i, bwDummy.matrix);
    }
    for (const im of [bwPoleInst, bwBulbInst, bwPoolInst]) {
      im.instanceMatrix.needsUpdate = true;
      im.castShadow = false;
      im.computeBoundingSphere();
      root.add(im);
    }
    if (bwPoleInst.boundingSphere) {
      spatialLOD.addDetailLayer(bwPoleInst, bwPoleInst.boundingSphere.clone(), 860, 680);
      spatialLOD.addDetailLayer(bwBulbInst, bwPoleInst.boundingSphere.clone(), 980, 760, true);
      spatialLOD.addDetailLayer(bwPoolInst, bwPoleInst.boundingSphere.clone(), 860, 680, true);
    }
  }

  const isNearBoardwalk = (x: number, z: number, minDist = 14): boolean => {
    const minSq = minDist * minDist;
    for (let i = 0; i < boardwalkPoints.length; i++) {
      const bp = boardwalkPoints[i];
      const dx = x - bp.x;
      const dz = z - bp.z;
      if (dx * dx + dz * dz < minSq) return true;
    }
    return false;
  };

  // 1. ~58 Instanced Beachfront Thatched Kiosks (quiosques) — 2 draw calls total!
  const kioskPoints: Array<{ x: number; y: number; z: number; yaw: number }> = [];
  for (let i = 0; i < 62; i++) {
    const kang = 0.60 + (i / 61) * (1.45 - 0.60);
    const kr = getIslandCoastRadius(kang) - 115 - (i % 3) * 32;
    const kx = Math.cos(kang) * kr;
    const kz = Math.sin(kang) * kr;
    if (Math.hypot(kx - BEACH_PAD_POS.x, kz - BEACH_PAD_POS.z) < 42) continue;
    if (getHighwaySample(kx, kz).dist < 22) continue;
    if (isNearBoardwalk(kx, kz, 13)) continue;
    let blocked = false;
    for (const res of RESORT_HOTELS) {
      if (Math.hypot(kx - res.x, kz - res.z) < 52) blocked = true;
    }
    for (const bp of BEACH_PIERS) {
      if (Math.hypot(kx - bp.x1, kz - bp.z1) < 28) blocked = true;
    }
    if (blocked) continue;
    const ky = getTerrainHeight(kx, kz);
    if (ky < 1.0 || ky > 8.5) continue;
    kioskPoints.push({ x: kx, y: ky, z: kz, yaw: kang + Math.PI * 0.5 });
  }
  if (kioskPoints.length > 0) {
    const kioskBaseParts: THREE.BufferGeometry[] = [];
    pushTransformedGeo(kioskBaseParts, new THREE.CylinderGeometry(2.3, 2.45, 1.45, 8), 0, 0.72, 0, 0, 0, 0, 1, 1, 1, 0x99653a);
    for (let p = 0; p < 4; p++) {
      const pa = (p / 4) * Math.PI * 2 + Math.PI * 0.25;
      pushTransformedGeo(
        kioskBaseParts,
        new THREE.CylinderGeometry(0.12, 0.14, 3.0, 5),
        Math.cos(pa) * 2.1,
        1.5,
        Math.sin(pa) * 2.1,
        0,
        0,
        0,
        1,
        1,
        1,
        0x723e1d
      );
    }
    const kioskBaseGeo = mergeNormalizedGeos(kioskBaseParts, true)!;
    const kioskRoofGeo = trackGeo(new THREE.ConeGeometry(4.2, 2.3, 8));
    kioskRoofGeo.translate(0, 3.85, 0);

    const kBaseInst = new THREE.InstancedMesh(kioskBaseGeo, vertexColorLambertMat, kioskPoints.length);
    const kRoofInst = new THREE.InstancedMesh(kioskRoofGeo, pavilionRoofMat, kioskPoints.length);
    const kDummy = new THREE.Object3D();
    kioskPoints.forEach((kp, idx) => {
      kDummy.position.set(kp.x, kp.y, kp.z);
      kDummy.rotation.set(0, kp.yaw, 0);
      kDummy.scale.setScalar(1);
      kDummy.updateMatrix();
      kBaseInst.setMatrixAt(idx, kDummy.matrix);
      kRoofInst.setMatrixAt(idx, kDummy.matrix);
    });
    kBaseInst.instanceMatrix.needsUpdate = true;
    kRoofInst.instanceMatrix.needsUpdate = true;
    kBaseInst.castShadow = false;
    kRoofInst.castShadow = false;
    kBaseInst.computeBoundingSphere();
    kRoofInst.computeBoundingSphere();
    root.add(kBaseInst, kRoofInst);
    if (kRoofInst.boundingSphere) {
      spatialLOD.addDetailLayer(kBaseInst, kRoofInst.boundingSphere.clone(), 1250, 950);
      spatialLOD.addDetailLayer(kRoofInst, kRoofInst.boundingSphere.clone(), 1250, 950);
    }
  }

  // 2. ~185 Instanced Beach Shade Tents / Gazebos (barracas/tendas de praia) — 2 draw calls total!
  const tentPalette = [0xf8fafc, 0x0ea5e9, 0xf97316, 0x10b981, 0xeab308, 0xec4899, 0x3b82f6];
  const tentPoints: Array<{ x: number; y: number; z: number; yaw: number; color: number }> = [];
  for (let i = 0; i < 200; i++) {
    const ang = 0.60 + (i / 199) * (1.45 - 0.60);
    const r = getIslandCoastRadius(ang) - 68 - (i % 5) * 28;
    const tx = Math.cos(ang) * r;
    const tz = Math.sin(ang) * r;
    if (Math.hypot(tx - BEACH_PAD_POS.x, tz - BEACH_PAD_POS.z) < 36) continue;
    if (getHighwaySample(tx, tz).dist < 20) continue;
    if (isNearBoardwalk(tx, tz, 12)) continue;
    let blocked = false;
    for (const bp of BEACH_PIERS) {
      if (Math.hypot(tx - bp.x1, tz - bp.z1) < 26) blocked = true;
    }
    for (const res of RESORT_HOTELS) {
      if (Math.hypot(tx - res.x, tz - res.z) < 46) blocked = true;
    }
    if (blocked) continue;
    const ty = getTerrainHeight(tx, tz);
    if (ty < 0.75 || ty > 7.8) continue;
    tentPoints.push({
      x: tx,
      y: ty,
      z: tz,
      yaw: ang + (i % 3) * 0.15,
      color: tentPalette[i % tentPalette.length],
    });
  }
  if (tentPoints.length > 0) {
    const tentFrameParts: THREE.BufferGeometry[] = [];
    for (const px of [-2.1, 2.1]) {
      for (const pz of [-2.1, 2.1]) {
        pushTransformedGeo(tentFrameParts, new THREE.CylinderGeometry(0.08, 0.08, 2.6, 5), px, 1.3, pz);
      }
    }
    const tentFrameGeo = mergeNormalizedGeos(tentFrameParts, false)!;
    const tentRoofGeo = trackGeo(new THREE.ConeGeometry(3.35, 1.45, 4));
    tentRoofGeo.rotateY(Math.PI / 4);
    tentRoofGeo.translate(0, 3.2, 0);
    const tentCanopyMat = trackMat(new THREE.MeshLambertMaterial({ color: 0xffffff }));
    const tFrameInst = new THREE.InstancedMesh(tentFrameGeo, concreteMat, tentPoints.length);
    const tRoofInst = new THREE.InstancedMesh(tentRoofGeo, tentCanopyMat, tentPoints.length);
    const tDummy = new THREE.Object3D();
    const tCol = new THREE.Color();
    tentPoints.forEach((tp, idx) => {
      tDummy.position.set(tp.x, tp.y, tp.z);
      tDummy.rotation.set(0, tp.yaw, 0);
      tDummy.scale.setScalar(1);
      tDummy.updateMatrix();
      tFrameInst.setMatrixAt(idx, tDummy.matrix);
      tRoofInst.setMatrixAt(idx, tDummy.matrix);
      tCol.setHex(tp.color);
      tRoofInst.setColorAt(idx, tCol);
    });
    tFrameInst.instanceMatrix.needsUpdate = true;
    tRoofInst.instanceMatrix.needsUpdate = true;
    if (tRoofInst.instanceColor) tRoofInst.instanceColor.needsUpdate = true;
    tFrameInst.castShadow = false;
    tRoofInst.castShadow = false;
    tFrameInst.computeBoundingSphere();
    tRoofInst.computeBoundingSphere();
    root.add(tFrameInst, tRoofInst);
    if (tRoofInst.boundingSphere) {
      spatialLOD.addDetailLayer(tFrameInst, tRoofInst.boundingSphere.clone(), 980, 720);
      spatialLOD.addDetailLayer(tRoofInst, tRoofInst.boundingSphere.clone(), 980, 720);
    }
  }

  // 3. Crowded Costa do Sol Beach: ~1,050 Clustered Umbrellas, ~1,200 Beach Towels/Loungers & ~680 Sunbathers (6x6 LOD Sectors)
  const umbrellaPalette = [0xd93b3b, 0x0ea5e9, 0xeab308, 0xf97316, 0x10b981, 0xec4899, 0x8b5cf6];
  const towelPalette = [0xfef08a, 0x38bdf8, 0xfb7185, 0x34d399, 0xfdba74, 0xf8fafc, 0xc084fc];
  const skinPalette = [0xf1c29b, 0xe0ac82, 0xc6865c, 0x8d5534, 0xf6d3b3];
  const swimPalette = [0xef4444, 0x0284c7, 0xfacc15, 0x10b981, 0xec4899, 0xf97316, 0x6366f1];

  const beachRand = mulberry32(88421);
  const umbrellaPoints: Array<{ x: number; y: number; z: number; color: number; yaw: number }> = [];
  const towelPoints: Array<{ x: number; y: number; z: number; yaw: number; color: number }> = [];
  const sunbatherPoints: Array<{ x: number; y: number; z: number; yaw: number; color: number }> = [];

  const isClearBeachSpot = (bx: number, bz: number): number | null => {
    if (Math.hypot(bx - BEACH_PAD_POS.x, bz - BEACH_PAD_POS.z) < 34) return null;
    if (getHighwaySample(bx, bz).dist < 18) return null;
    if (isNearBoardwalk(bx, bz, 9)) return null;
    if (Math.hypot(bx - LIGHTHOUSE_POS.x, bz - LIGHTHOUSE_POS.z) < 28) return null;
    if (getRiverSample(bx, bz).dist < 44) return null;
    for (const bp of BEACH_PIERS) {
      if (Math.hypot(bx - bp.x1, bz - bp.z1) < 22) return null;
    }
    for (const res of RESORT_HOTELS) {
      if (Math.hypot(bx - res.x, bz - res.z) < 44) return null;
    }
    const by = getTerrainHeight(bx, bz);
    if (by < 0.65 || by > 7.2) return null;
    return by;
  };

  for (let i = 0; i < 1250 && umbrellaPoints.length < 1050; i++) {
    const ang = 0.58 + (i / 1249) * (1.46 - 0.58) + (beachRand() - 0.5) * 0.008;
    const bandOffset = 18 + (i % 9) * 14 + (beachRand() - 0.5) * 9;
    const r = getIslandCoastRadius(ang) - bandOffset;
    const ux = Math.cos(ang) * r;
    const uz = Math.sin(ang) * r;
    const uy = isClearBeachSpot(ux, uz);
    if (uy === null) continue;
    const uYaw = ang + (beachRand() - 0.5) * 0.65;
    umbrellaPoints.push({
      x: ux,
      y: uy,
      z: uz,
      color: umbrellaPalette[i % umbrellaPalette.length],
      yaw: uYaw,
    });

    // Place 1-2 towels/loungers and seated beachgoers next to each umbrella cluster
    const groupCount = beachRand() < 0.35 ? 2 : 1;
    for (let g = 0; g < groupCount && towelPoints.length < 1250; g++) {
      const side = g === 0 ? 1 : -1;
      const offAng = uYaw + side * (0.9 + beachRand() * 0.7);
      const dist = 1.65 + beachRand() * 1.45;
      const tx = ux + Math.cos(offAng) * dist;
      const tz = uz + Math.sin(offAng) * dist;
      const ty = isClearBeachSpot(tx, tz);
      if (ty === null) continue;
      towelPoints.push({
        x: tx,
        y: ty,
        z: tz,
        yaw: ang + Math.PI * 0.5 + (beachRand() - 0.5) * 0.35,
        color: towelPalette[(i + g) % towelPalette.length],
      });
      if (sunbatherPoints.length < 700 && beachRand() < 0.62) {
        sunbatherPoints.push({
          x: tx,
          y: ty + 0.08,
          z: tz,
          yaw: ang + (beachRand() - 0.5) * 0.5,
          color: beachRand() < 0.5 ? swimPalette[(i + g) % swimPalette.length] : skinPalette[i % skinPalette.length],
        });
      }
    }
  }

  if (umbrellaPoints.length > 0) {
    const uPoleGeo = trackGeo(new THREE.CylinderGeometry(0.09, 0.09, 2.8, 5));
    uPoleGeo.translate(0, 1.4, 0);
    const uCanopyGeo = trackGeo(new THREE.ConeGeometry(2.35, 0.95, 8));
    uCanopyGeo.translate(0, 2.85, 0);
    const uCanopyMat = trackMat(new THREE.MeshLambertMaterial({ color: 0xffffff }));
    const towelGeo = trackGeo(new THREE.BoxGeometry(1.05, 0.14, 2.15));
    towelGeo.translate(0, 0.07, 0);
    const towelMat = trackMat(new THREE.MeshLambertMaterial({ color: 0xffffff }));

    // Composite seated sunbather silhouette (legs + reclined torso + head)
    const sbParts: THREE.BufferGeometry[] = [];
    const sbLegs = new THREE.BoxGeometry(0.42, 0.22, 0.82);
    sbLegs.translate(0, 0.11, 0.36);
    sbParts.push(sbLegs);
    const sbTorso = new THREE.BoxGeometry(0.46, 0.56, 0.28);
    sbTorso.rotateX(-0.34);
    sbTorso.translate(0, 0.42, -0.08);
    sbParts.push(sbTorso);
    const sbHead = new THREE.SphereGeometry(0.18, 6, 5);
    sbHead.translate(0, 0.78, -0.18);
    sbParts.push(sbHead);
    const sunbatherGeo = trackGeo(mergeNormalizedGeos(sbParts, false)!);
    const sunbatherMat = trackMat(new THREE.MeshLambertMaterial({ color: 0xffffff }));

    // Partition Beach Crowds into 6 angular coastal sectors for sharp distance+frustum culling
    const beachSectors = new Map<
      number,
      {
        umbrellas: typeof umbrellaPoints;
        towels: typeof towelPoints;
        sunbathers: typeof sunbatherPoints;
      }
    >();
    const getBeachSecIdx = (x: number, z: number): number => {
      const a = Math.atan2(z, x);
      return Math.max(0, Math.min(5, Math.floor(((a - 0.55) / 0.95) * 6)));
    };
    const ensureBeachSec = (idx: number) => {
      let s = beachSectors.get(idx);
      if (!s) {
        s = { umbrellas: [], towels: [], sunbathers: [] };
        beachSectors.set(idx, s);
      }
      return s;
    };
    for (const u of umbrellaPoints) ensureBeachSec(getBeachSecIdx(u.x, u.z)).umbrellas.push(u);
    for (const t of towelPoints) ensureBeachSec(getBeachSecIdx(t.x, t.z)).towels.push(t);
    for (const b of sunbatherPoints) ensureBeachSec(getBeachSecIdx(b.x, b.z)).sunbathers.push(b);

    const uDummy = new THREE.Object3D();
    const uCol = new THREE.Color();

    beachSectors.forEach((sec) => {
      if (sec.umbrellas.length > 0) {
        const uPoleInst = new THREE.InstancedMesh(uPoleGeo, concreteMat, sec.umbrellas.length);
        const uCanopyInst = new THREE.InstancedMesh(uCanopyGeo, uCanopyMat, sec.umbrellas.length);
        const box = new THREE.Box3();
        uPoleInst.castShadow = false;
        uCanopyInst.castShadow = false;
        sec.umbrellas.forEach((up, idx) => {
          uDummy.position.set(up.x, up.y - 0.1, up.z);
          uDummy.rotation.set(0, up.yaw, 0);
          uDummy.scale.setScalar(1);
          uDummy.updateMatrix();
          uPoleInst.setMatrixAt(idx, uDummy.matrix);
          uCanopyInst.setMatrixAt(idx, uDummy.matrix);
          uCol.setHex(up.color);
          uCanopyInst.setColorAt(idx, uCol);
          box.expandByPoint(uDummy.position);
        });
        uPoleInst.instanceMatrix.needsUpdate = true;
        uCanopyInst.instanceMatrix.needsUpdate = true;
        if (uCanopyInst.instanceColor) uCanopyInst.instanceColor.needsUpdate = true;
        uPoleInst.computeBoundingSphere();
        uCanopyInst.computeBoundingSphere();
        root.add(uPoleInst, uCanopyInst);
        const sph = new THREE.Sphere();
        box.getBoundingSphere(sph);
        sph.radius += 18;
        spatialLOD.addDetailLayer(uPoleInst, sph.clone(), 540, 380);
        spatialLOD.addDetailLayer(uCanopyInst, sph, 540, 380);
      }

      if (sec.towels.length > 0) {
        const tInst = new THREE.InstancedMesh(towelGeo, towelMat, sec.towels.length);
        const box = new THREE.Box3();
        tInst.castShadow = false;
        sec.towels.forEach((tp, idx) => {
          uDummy.position.set(tp.x, tp.y - 0.04, tp.z);
          uDummy.rotation.set(0, tp.yaw, 0);
          uDummy.scale.setScalar(1);
          uDummy.updateMatrix();
          tInst.setMatrixAt(idx, uDummy.matrix);
          uCol.setHex(tp.color);
          tInst.setColorAt(idx, uCol);
          box.expandByPoint(uDummy.position);
        });
        tInst.instanceMatrix.needsUpdate = true;
        if (tInst.instanceColor) tInst.instanceColor.needsUpdate = true;
        tInst.computeBoundingSphere();
        root.add(tInst);
        const sph = new THREE.Sphere();
        box.getBoundingSphere(sph);
        sph.radius += 14;
        spatialLOD.addDetailLayer(tInst, sph, 340, 240);
      }

      if (sec.sunbathers.length > 0) {
        const sInst = new THREE.InstancedMesh(sunbatherGeo, sunbatherMat, sec.sunbathers.length);
        const box = new THREE.Box3();
        sInst.castShadow = false;
        sec.sunbathers.forEach((sp, idx) => {
          uDummy.position.set(sp.x, sp.y - 0.06, sp.z);
          uDummy.rotation.set(0, sp.yaw, 0);
          uDummy.scale.setScalar(1);
          uDummy.updateMatrix();
          sInst.setMatrixAt(idx, uDummy.matrix);
          uCol.setHex(sp.color);
          sInst.setColorAt(idx, uCol);
          box.expandByPoint(uDummy.position);
        });
        sInst.instanceMatrix.needsUpdate = true;
        if (sInst.instanceColor) sInst.instanceColor.needsUpdate = true;
        sInst.computeBoundingSphere();
        root.add(sInst);
        const sph = new THREE.Sphere();
        box.getBoundingSphere(sph);
        sph.radius += 14;
        spatialLOD.addDetailLayer(sInst, sph, 280, 195);
      }
    });
  }

  // Classic Red-and-White Striped Coastal Lighthouse on Rocky Headland East of Costa do Sol
  const lhY = getTerrainHeight(LIGHTHOUSE_POS.x, LIGHTHOUSE_POS.z);
  const lighthouseGroup = new THREE.Group();
  lighthouseGroup.position.set(LIGHTHOUSE_POS.x, lhY - 0.5, LIGHTHOUSE_POS.z);

  const lhWhiteMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xebeef2, roughness: 0.86, metalness: 0.0 })
  );
  const lhRedMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xc82b2b, roughness: 0.84, metalness: 0.0 })
  );
  const lhLampMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xfff8d6,
      emissive: 0xffe48a,
      emissiveIntensity: 0.8,
      roughness: 0.15,
    })
  );

  // 5 alternating red & white tapered cylindrical tiers (total height ~25m)
  const lhTierH = 4.6;
  for (let tier = 0; tier < 5; tier++) {
    const rBot = 4.2 - tier * 0.42;
    const rTop = 4.2 - (tier + 1) * 0.42;
    const seg = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(rTop, rBot, lhTierH, 12)),
      tier % 2 === 0 ? lhWhiteMat : lhRedMat
    );
    seg.position.y = tier * lhTierH + lhTierH * 0.5;
    seg.castShadow = true;
    seg.receiveShadow = true;
    lighthouseGroup.add(seg);
    if (tier === 0) raycastTargets.push(seg);
  }

  // Keeper's cottage attached beside lighthouse base
  const keeperBody = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(8.5, 4.0, 6.8)), lhWhiteMat);
  keeperBody.position.set(7.2, 2.0, 0);
  keeperBody.castShadow = true;
  lighthouseGroup.add(keeperBody);
  const keeperRoof = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(6.6, 2.4, 4)), lhRedMat);
  keeperRoof.rotation.y = Math.PI / 4;
  keeperRoof.position.set(7.2, 5.2, 0);
  lighthouseGroup.add(keeperRoof);
  const keeperWin = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(4.4, 1.4, 7.0)), chaletWindowMat);
  keeperWin.position.set(7.2, 2.2, 0);
  lighthouseGroup.add(keeperWin);

  // Gallery deck, lantern glass dome, cap & rotating dual volumetric light beam
  const lhGallery = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(3.2, 3.0, 0.8, 12)), darkConcreteMat);
  lhGallery.position.y = 23.2;
  lighthouseGroup.add(lhGallery);

  const lhLantern = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(1.9, 1.9, 3.2, 12)), lhLampMat);
  lhLantern.position.y = 25.1;
  lighthouseGroup.add(lhLantern);

  const lhCap = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(2.6, 2.2, 12)), lhRedMat);
  lhCap.position.y = 27.8;
  lighthouseGroup.add(lhCap);

  const lighthouseBeamMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xfff2b2,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    })
  );
  const lighthouseBeamGroup = new THREE.Group();
  lighthouseBeamGroup.position.set(0, 25.2, 0);
  const lhBeamGeo = trackGeo(new THREE.ConeGeometry(16, 190, 14, 1, true));
  lhBeamGeo.translate(0, -95, 0);
  lhBeamGeo.rotateX(Math.PI / 2);

  const beamFwd = new THREE.Mesh(lhBeamGeo, lighthouseBeamMat);
  beamFwd.position.z = 1.8;
  lighthouseBeamGroup.add(beamFwd);

  const beamBack = new THREE.Mesh(lhBeamGeo, lighthouseBeamMat);
  beamBack.rotation.y = Math.PI;
  beamBack.position.z = -1.8;
  lighthouseBeamGroup.add(beamBack);

  lighthouseGroup.add(lighthouseBeamGroup);
  root.add(lighthouseGroup);

  // === 6F. THREE MASSIVE MULTI-DECK OFFSHORE OIL RIGS (Master Instanced Megastructure: Alpha, Bravo & Charlie) ===
  const BASE_RIG_DECK_Y = 43.0;
  const rigRedBeaconMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xff2a2a,
      emissive: 0xff1e1e,
      emissiveIntensity: 1.5,
      roughness: 0.2,
    })
  );
  const rigFlareMat = trackMat(new THREE.MeshBasicMaterial({ color: 0xff8c1a }));
  const rigFlareCoreMat = trackMat(new THREE.MeshBasicMaterial({ color: 0xfff08a }));
  const rigFlareHaloMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xff7b1a,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );
  const rigFlareSmokeMat = trackMat(
    new THREE.MeshLambertMaterial({
      color: 0x262930,
      transparent: true,
      opacity: 0.56,
      depthWrite: false,
    })
  );
  const rigBeaconGlowMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xff5226,
      transparent: true,
      opacity: 0.38,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );
  const rigPadGreenMat = trackMat(
    new THREE.MeshLambertMaterial({
      color: 0x4ade80,
      emissive: 0x22c55e,
      emissiveIntensity: 1.0,
    })
  );
  const rigWindsockMat = trackMat(
    new THREE.MeshLambertMaterial({
      color: 0xf97316,
      emissive: 0xea580c,
      emissiveIntensity: 0.35,
    })
  );

  const oilPadTex = trackTex(createHelipadTexture(maxAnisotropy, 'oilrig'));
  const oilPadMat = trackMat(
    new THREE.MeshLambertMaterial({
      map: oilPadTex,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
  );
  const oilNetTex = trackTex(createHelideckNetTexture(maxAnisotropy));
  const oilNetMat = trackMat(
    new THREE.MeshLambertMaterial({
      map: oilNetTex,
      alphaTest: 0.42,
      side: THREE.DoubleSide,
    })
  );

  const rigSpheres: THREE.Sphere[] = OIL_RIGS.map(
    (rig) => new THREE.Sphere(new THREE.Vector3(rig.x + 12, rig.deckY + 34, rig.z - 12), 185)
  );
  const rigLegFoamCoords: Array<{ x: number; y: number; z: number; rigIdx: number }> = [];
  const rigFlareCoords: Array<{ x: number; y: number; z: number; phase: number; rigIdx: number }> = [];
  const rigWindsockCoords: Array<{ x: number; y: number; z: number; rigIdx: number }> = [];
  const rigGreenLightCoords: Array<{ x: number; y: number; z: number }> = [];
  const osvEntries: Array<{ x: number; baseY: number; z: number; yaw: number; phase: number }> = [];

  // Helpers for exact point-to-point structural trusses, stairs, cranes & containers in master rig space
  const _rigVecA = new THREE.Vector3();
  const _rigVecB = new THREE.Vector3();
  const _rigDir = new THREE.Vector3();
  const _rigMid = new THREE.Vector3();
  const _rigQuat = new THREE.Quaternion();
  const _rigScale = new THREE.Vector3(1, 1, 1);
  const _rigMat4 = new THREE.Matrix4();
  const _rigUp = new THREE.Vector3(0, 1, 0);
  const _rigColor = new THREE.Color();

  const pushRigColorGeo = (
    bucket: THREE.BufferGeometry[],
    geo: THREE.BufferGeometry,
    mat4: THREE.Matrix4,
    colorHex: number
  ) => {
    geo.applyMatrix4(mat4);
    _rigColor.setHex(colorHex);
    const count = geo.attributes.position.count;
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      colors[i * 3] = _rigColor.r;
      colors[i * 3 + 1] = _rigColor.g;
      colors[i * 3 + 2] = _rigColor.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    bucket.push(geo);
  };

  const pushRigStrut = (
    bucket: THREE.BufferGeometry[],
    x1: number,
    y1: number,
    z1: number,
    x2: number,
    y2: number,
    z2: number,
    radius: number,
    colorHex: number,
    radialSegs = 6
  ) => {
    _rigVecA.set(x1, y1, z1);
    _rigVecB.set(x2, y2, z2);
    _rigDir.subVectors(_rigVecB, _rigVecA);
    const len = _rigDir.length();
    if (len < 0.05) return;
    _rigDir.divideScalar(len);
    _rigMid.addVectors(_rigVecA, _rigVecB).multiplyScalar(0.5);
    _rigQuat.setFromUnitVectors(_rigUp, _rigDir);
    _rigScale.set(1, 1, 1);
    _rigMat4.compose(_rigMid, _rigQuat, _rigScale);
    pushRigColorGeo(bucket, new THREE.CylinderGeometry(radius, radius, len, radialSegs), _rigMat4, colorHex);
  };

  const pushRigRailSpan = (
    bucket: THREE.BufferGeometry[],
    x1: number,
    z1: number,
    x2: number,
    z2: number,
    baseY: number,
    railColor = 0xe5b818
  ) => {
    const len = Math.hypot(x2 - x1, z2 - z1);
    if (len < 0.5) return;
    pushRigStrut(bucket, x1, baseY + 1.32, z1, x2, baseY + 1.32, z2, 0.09, railColor, 4);
    pushRigStrut(bucket, x1, baseY + 0.68, z1, x2, baseY + 0.68, z2, 0.07, railColor, 4);
    const posts = Math.max(2, Math.round(len / 8.5) + 1);
    for (let p = 0; p < posts; p++) {
      const t = p / (posts - 1);
      const px = THREE.MathUtils.lerp(x1, x2, t);
      const pz = THREE.MathUtils.lerp(z1, z2, t);
      pushRigStrut(bucket, px, baseY, pz, px, baseY + 1.38, pz, 0.08, railColor, 4);
    }
  };

  const pushRigStaircase = (
    bucket: THREE.BufferGeometry[],
    x1: number,
    y1: number,
    z1: number,
    x2: number,
    y2: number,
    z2: number,
    halfW = 1.15
  ) => {
    const dx = x2 - x1;
    const dz = z2 - z1;
    const horiz = Math.max(0.01, Math.hypot(dx, dz));
    const nx = (-dz / horiz) * halfW;
    const nz = (dx / horiz) * halfW;
    // Two stringers & yellow handrails
    for (const s of [-1, 1]) {
      pushRigStrut(
        bucket,
        x1 + nx * s,
        y1,
        z1 + nz * s,
        x2 + nx * s,
        y2,
        z2 + nz * s,
        0.16,
        0x334155,
        4
      );
      pushRigStrut(
        bucket,
        x1 + nx * s,
        y1 + 1.25,
        z1 + nz * s,
        x2 + nx * s,
        y2 + 1.25,
        z2 + nz * s,
        0.09,
        0xe5b818,
        4
      );
    }
    const steps = Math.max(5, Math.round(Math.hypot(horiz, y2 - y1) / 2.3));
    const yaw = Math.atan2(dx, dz);
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const sx = THREE.MathUtils.lerp(x1, x2, t);
      const sy = THREE.MathUtils.lerp(y1, y2, t);
      const sz = THREE.MathUtils.lerp(z1, z2, t);
      pushTransformedGeo(bucket, new THREE.BoxGeometry(halfW * 2, 0.16, 0.9), sx, sy, sz, 0, yaw, 0, 1, 1, 1, 0x475569);
    }
  };

  // Build ONE hyper-detailed Master Oil Rig geometry set, then instance across all 3 platforms!
  const masterRigSolidParts: THREE.BufferGeometry[] = [];
  const masterRigWindowParts: THREE.BufferGeometry[] = [];

  // 1) JACKET STRUCTURE: 6 massive steel columns + splash-zone rust collars + 2-tier X-bracing + Boat Landing
  const legXs = [-52, 0, 52];
  const legZs = [-38, 38];
  for (const lx of legXs) {
    for (const lz of legZs) {
      // Deep submerged dark marine leg (-48 .. -3.5)
      pushTransformedGeo(
        masterRigSolidParts,
        new THREE.CylinderGeometry(3.15, 4.1, 44.5, 10),
        lx,
        -25.75,
        lz,
        0,
        0,
        0,
        1,
        1,
        1,
        0x253342
      );
      // Tidal splash-zone oxidized rust & marine wear collar (-3.5 .. +5.5)
      pushTransformedGeo(
        masterRigSolidParts,
        new THREE.CylinderGeometry(3.25, 3.35, 9.0, 10),
        lx,
        1.0,
        lz,
        0,
        0,
        0,
        1,
        1,
        1,
        0x54301f
      );
      for (const flangeY of [0.35, 4.75, 29.6]) {
        pushTransformedGeo(
          masterRigSolidParts,
          new THREE.CylinderGeometry(3.55, 3.55, 0.55, 10),
          lx,
          flangeY,
          lz,
          0,
          0,
          0,
          1,
          1,
          1,
          0x1e293b
        );
      }
      // Upper weathered offshore orange jacket column (+5.5 .. +31.5)
      pushTransformedGeo(
        masterRigSolidParts,
        new THREE.CylinderGeometry(2.75, 3.15, 26.0, 10),
        lx,
        18.5,
        lz,
        0,
        0,
        0,
        1,
        1,
        1,
        0xc8501c
      );
    }
  }

  // Jacket horizontal & diagonal X-bracing across 2 tiers (y: 3.5 -> 17.5 -> 30.8)
  const jacketLevels = [3.5, 17.5, 30.8];
  for (let lv = 0; lv < jacketLevels.length; lv++) {
    const jy = jacketLevels[lv];
    const col = lv === 0 ? 0x334155 : lv === 1 ? 0xc8501c : 0x3b4754;
    for (const lz of legZs) {
      pushRigStrut(masterRigSolidParts, -52, jy, lz, 0, jy, lz, 0.95, col, 6);
      pushRigStrut(masterRigSolidParts, 0, jy, lz, 52, jy, lz, 0.95, col, 6);
    }
    for (const lx of legXs) {
      pushRigStrut(masterRigSolidParts, lx, jy, -38, lx, jy, 38, 0.95, col, 6);
    }
  }
  for (let tier = 0; tier < 2; tier++) {
    const y0 = jacketLevels[tier];
    const y1 = jacketLevels[tier + 1];
    // Front & back faces (Z = -38, +38) X-braces across both X bays
    for (const lz of legZs) {
      for (const [xa, xb] of [
        [-52, 0],
        [0, 52],
      ]) {
        pushRigStrut(masterRigSolidParts, xa, y0, lz, xb, y1, lz, 0.68, 0x334155, 6);
        pushRigStrut(masterRigSolidParts, xb, y0, lz, xa, y1, lz, 0.68, 0x334155, 6);
      }
    }
    // Left, center & right transverse frames (X = -52, 0, +52) X-braces
    for (const lx of legXs) {
      pushRigStrut(masterRigSolidParts, lx, y0, -38, lx, y1, 38, 0.65, 0xc8501c, 6);
      pushRigStrut(masterRigSolidParts, lx, y0, 38, lx, y1, -38, 0.65, 0xc8501c, 6);
    }
  }

  // Boat Landing & Fender Dock at sea level (West face X = -56.5, Z = +12..+38, Y = 3.2m)
  pushTransformedGeo(masterRigSolidParts, new THREE.BoxGeometry(8.2, 0.7, 26.0), -56.5, 3.2, 25, 0, 0, 0, 1, 1, 1, 0x3b4654);
  pushTransformedGeo(masterRigSolidParts, new THREE.BoxGeometry(8.5, 0.35, 26.4), -56.5, 3.65, 25, 0, 0, 0, 1, 1, 1, 0xe5b818);
  pushRigRailSpan(masterRigSolidParts, -60.4, 12.2, -60.4, 37.8, 3.7, 0xe5b818);
  pushRigRailSpan(masterRigSolidParts, -60.4, 12.2, -52.5, 12.2, 3.7, 0xe5b818);
  pushRigRailSpan(masterRigSolidParts, -60.4, 37.8, -52.5, 37.8, 3.7, 0xe5b818);
  for (let fz = 14; fz <= 36; fz += 4.4) {
    // Black rubber marine fenders + orange vertical bumper tubes
    pushTransformedGeo(masterRigSolidParts, new THREE.CylinderGeometry(0.58, 0.58, 5.2, 8), -60.9, 1.4, fz, 0, 0, 0, 1, 1, 1, 0x161a22);
    pushTransformedGeo(masterRigSolidParts, new THREE.CylinderGeometry(0.28, 0.28, 6.2, 6), -60.3, 1.8, fz + 2.2, 0, 0, 0, 1, 1, 1, 0xea580c);
  }
  // Access stairs from Boat Landing (y = 3.5) -> Mid-Jacket Landing (y = 17.5) -> Cellar Deck (y = 31.8)
  pushTransformedGeo(masterRigSolidParts, new THREE.BoxGeometry(4.2, 0.5, 5.4), -54.5, 17.5, 13, 0, 0, 0, 1, 1, 1, 0x475569);
  pushRigStaircase(masterRigSolidParts, -55.5, 3.6, 26, -54.5, 17.6, 15.5, 1.05);
  pushRigStaircase(masterRigSolidParts, -54.5, 17.6, 11.0, -54.5, 31.6, 0.5, 1.05);

  // 2) CELLAR DECK (Y = 28.2 .. 32.0, 128m x 96m): Heavy Steel I-Beams, Pressure Vessels, Generators & Thick Piping
  for (const gz of [-38, -14, 14, 38]) {
    pushTransformedGeo(masterRigSolidParts, new THREE.BoxGeometry(128, 2.7, 1.5), 0, 29.6, gz, 0, 0, 0, 1, 1, 1, 0x26313d);
  }
  for (const gx of [-52, -26, 0, 26, 52]) {
    pushTransformedGeo(masterRigSolidParts, new THREE.BoxGeometry(1.5, 2.7, 96), gx, 29.6, 0, 0, 0, 0, 1, 1, 1, 0x26313d);
  }
  pushTransformedGeo(masterRigSolidParts, new THREE.BoxGeometry(128, 1.1, 96), 0, 31.45, 0, 0, 0, 0, 1, 1, 1, 0x3b4654);
  pushTransformedGeo(masterRigSolidParts, new THREE.BoxGeometry(128.6, 0.45, 96.6), 0, 31.9, 0, 0, 0, 0, 1, 1, 1, 0xd4a115);
  pushRigRailSpan(masterRigSolidParts, -63.6, -47.6, 63.6, -47.6, 32.0);
  pushRigRailSpan(masterRigSolidParts, -63.6, 47.6, 63.6, 47.6, 32.0);
  pushRigRailSpan(masterRigSolidParts, -63.6, -47.6, -63.6, 47.6, 32.0);
  pushRigRailSpan(masterRigSolidParts, 63.6, -47.6, 63.6, 47.6, 32.0);

  // Columns & knee braces supporting Main Deck above Cellar Deck (Y: 32.0 .. 41.4)
  for (const cx of [-52, -26, 0, 26, 52]) {
    for (const cz of [-38, 0, 38]) {
      pushTransformedGeo(masterRigSolidParts, new THREE.BoxGeometry(1.8, 9.6, 1.8), cx, 36.8, cz, 0, 0, 0, 1, 1, 1, 0x334155);
    }
  }
  // Cellar Deck horizontal separator tanks, yellow diesel generators & thick industrial manifolds
  for (let t = 0; t < 3; t++) {
    const tz = 18 + t * 9.5;
    pushTransformedGeo(
      masterRigSolidParts,
      new THREE.CylinderGeometry(2.6, 2.6, 18.5, 12),
      12,
      35.4,
      tz,
      0,
      0,
      Math.PI / 2,
      1,
      1,
      1,
      0xdbe2ea
    );
    pushTransformedGeo(masterRigSolidParts, new THREE.BoxGeometry(1.4, 2.0, 5.4), 5, 33.0, tz, 0, 0, 0, 1, 1, 1, 0x334155);
    pushTransformedGeo(masterRigSolidParts, new THREE.BoxGeometry(1.4, 2.0, 5.4), 19, 33.0, tz, 0, 0, 0, 1, 1, 1, 0x334155);
  }
  for (const gz of [16, 28]) {
    pushTransformedGeo(masterRigSolidParts, new THREE.BoxGeometry(15, 5.0, 6.4), -38, 34.5, gz, 0, 0, 0, 1, 1, 1, 0xd99b16);
    pushTransformedGeo(masterRigSolidParts, new THREE.CylinderGeometry(0.55, 0.55, 3.8, 8), -43, 38.4, gz, 0, 0, 0, 1, 1, 1, 0x1e293b);
  }
  // Thick under-deck pipe headers (firewater red, gas yellow, crude silver)
  pushTransformedGeo(masterRigSolidParts, new THREE.CylinderGeometry(0.65, 0.65, 114, 8), 0, 39.2, -24, 0, 0, Math.PI / 2, 1, 1, 1, 0xc83228);
  pushTransformedGeo(masterRigSolidParts, new THREE.CylinderGeometry(0.75, 0.75, 114, 8), 0, 39.2, -21.5, 0, 0, Math.PI / 2, 1, 1, 1, 0xeab308);
  pushTransformedGeo(masterRigSolidParts, new THREE.CylinderGeometry(0.85, 0.85, 114, 8), 0, 39.2, -18.5, 0, 0, Math.PI / 2, 1, 1, 1, 0x94a3b8);
  pushTransformedGeo(masterRigSolidParts, new THREE.CylinderGeometry(0.7, 0.7, 82, 8), 36, 39.2, 0, Math.PI / 2, 0, 0, 1, 1, 1, 0x94a3b8);

  // 3) MAIN DECK (Y = 41.4 .. 43.0 = BASE_RIG_DECK_Y, 136m x 104m)
  pushTransformedGeo(masterRigSolidParts, new THREE.BoxGeometry(136, 1.6, 104), 0, 42.2, 0, 0, 0, 0, 1, 1, 1, 0x44505d);
  pushTransformedGeo(masterRigSolidParts, new THREE.BoxGeometry(137.0, 0.52, 105.0), 0, 42.78, 0, 0, 0, 0, 1, 1, 1, 0xe5b818);
  // Subtle deck safety walkway & cargo laydown striping
  pushTransformedGeo(masterRigSolidParts, new THREE.BoxGeometry(126, 0.08, 2.2), 0, 43.02, 4.5, 0, 0, 0, 1, 1, 1, 0xe5b818);
  pushTransformedGeo(masterRigSolidParts, new THREE.BoxGeometry(2.2, 0.08, 92), -14, 43.02, 0, 0, 0, 0, 1, 1, 1, 0xe5b818);
  // Main Deck full perimeter yellow guardrails
  pushRigRailSpan(masterRigSolidParts, -67.6, -51.6, 67.6, -51.6, BASE_RIG_DECK_Y);
  pushRigRailSpan(masterRigSolidParts, -67.6, 51.6, 67.6, 51.6, BASE_RIG_DECK_Y);
  pushRigRailSpan(masterRigSolidParts, -67.6, -51.6, -67.6, 51.6, BASE_RIG_DECK_Y);
  pushRigRailSpan(masterRigSolidParts, 67.6, -51.6, 67.6, 51.6, BASE_RIG_DECK_Y);

  // External stairs Cellar Deck (32.0) -> Main Deck (43.0)
  pushRigStaircase(masterRigSolidParts, -48, 32.0, 46, -34, BASE_RIG_DECK_Y, 46, 1.2);
  pushRigStaircase(masterRigSolidParts, 62, 32.0, -16, 62, BASE_RIG_DECK_Y, -30, 1.2);

  // Colorful Offshore Cargo Containers on Main Deck Laydown Yard
  const containerDefs: Array<[number, number, number, number, number, number, number, number]> = [
    [-8, 45.0, 34, 11.5, 4.0, 4.6, 0, 0x2563eb],
    [5, 45.0, 34, 11.5, 4.0, 4.6, 0, 0xc92e2e],
    [-8, 49.0, 34, 11.5, 4.0, 4.6, 0, 0xe85d1a],
    [-8, 45.0, 26, 8.8, 3.8, 4.4, 0.06, 0xd9a014],
    [3, 45.0, 26, 8.8, 3.8, 4.4, 0, 0x2563eb],
    [14, 45.0, 38, 11.0, 4.0, 4.6, Math.PI / 2, 0xe85d1a],
    [-22, 45.0, 36, 9.2, 4.0, 4.6, 0.12, 0x16a34a],
    [-22, 49.0, 36, 9.2, 4.0, 4.6, 0.12, 0xc92e2e],
  ];
  for (const [cx, cy, cz, cw, ch, cd, ry, col] of containerDefs) {
    pushTransformedGeo(masterRigSolidParts, new THREE.BoxGeometry(cw, ch, cd), cx, cy, cz, 0, ry, 0, 1, 1, 1, col);
  }

  // Drill Pipe Racks (rows of stacked steel drill pipes)
  for (const pz of [11, 17]) {
    pushTransformedGeo(masterRigSolidParts, new THREE.BoxGeometry(19, 0.55, 4.2), 1, BASE_RIG_DECK_Y + 0.3, pz, 0, 0, 0, 1, 1, 1, 0x334155);
    for (let row = 0; row < 3; row++) {
      pushTransformedGeo(
        masterRigSolidParts,
        new THREE.CylinderGeometry(0.42, 0.42, 18.2, 6),
        1,
        BASE_RIG_DECK_Y + 1.0 + row * 0.72,
        pz - 1.0,
        0,
        0,
        Math.PI / 2,
        1,
        1,
        1,
        0x717d8a
      );
      pushTransformedGeo(
        masterRigSolidParts,
        new THREE.CylinderGeometry(0.42, 0.42, 18.2, 6),
        1,
        BASE_RIG_DECK_Y + 1.0 + row * 0.72,
        pz + 1.0,
        0,
        0,
        Math.PI / 2,
        1,
        1,
        1,
        0x717d8a
      );
    }
  }

  // Large Offshore Cable & Umbilical Reels
  for (const [rx, rz, spoolCol] of [
    [-40, 20, 0xea580c],
    [-49, 30, 0x1e293b],
  ]) {
    pushTransformedGeo(masterRigSolidParts, new THREE.CylinderGeometry(2.6, 2.6, 0.45, 12), rx, BASE_RIG_DECK_Y + 2.7, rz - 2.1, Math.PI / 2, 0, 0, 1, 1, 1, 0xe5b818);
    pushTransformedGeo(masterRigSolidParts, new THREE.CylinderGeometry(2.6, 2.6, 0.45, 12), rx, BASE_RIG_DECK_Y + 2.7, rz + 2.1, Math.PI / 2, 0, 0, 1, 1, 1, 0xe5b818);
    pushTransformedGeo(masterRigSolidParts, new THREE.CylinderGeometry(1.95, 1.95, 3.8, 12), rx, BASE_RIG_DECK_Y + 2.7, rz, Math.PI / 2, 0, 0, 1, 1, 1, spoolCol);
    pushTransformedGeo(masterRigSolidParts, new THREE.BoxGeometry(2.4, 2.7, 5.2), rx, BASE_RIG_DECK_Y + 1.35, rz, 0, 0, 0, 1, 1, 1, 0x334155);
  }

  // 4 Tall Mud & Cement Silos near Drilling Area (X = +36..+47, Z = -34..-22)
  for (const sx of [36, 46]) {
    for (const sz of [-34, -23]) {
      pushTransformedGeo(masterRigSolidParts, new THREE.CylinderGeometry(3.3, 3.3, 10.5, 12), sx, BASE_RIG_DECK_Y + 5.6, sz, 0, 0, 0, 1, 1, 1, 0xdbe2ea);
      pushTransformedGeo(masterRigSolidParts, new THREE.CylinderGeometry(3.45, 3.45, 1.4, 12), sx, BASE_RIG_DECK_Y + 8.5, sz, 0, 0, 0, 1, 1, 1, 0xea580c);
      pushTransformedGeo(masterRigSolidParts, new THREE.ConeGeometry(3.3, 2.4, 12), sx, BASE_RIG_DECK_Y + 12.05, sz, 0, 0, 0, 1, 1, 1, 0xcbd5e1);
    }
  }

  // 4) UPPER PROCESS DECK / MEZZANINE MODULES (X: +22..+62, Z: +2..+46, Y = 52.0m)
  const upperY = BASE_RIG_DECK_Y + 9.0;
  for (const ux of [24, 42, 60]) {
    for (const uz of [4, 24, 44]) {
      pushTransformedGeo(masterRigSolidParts, new THREE.BoxGeometry(1.4, 9.0, 1.4), ux, BASE_RIG_DECK_Y + 4.5, uz, 0, 0, 0, 1, 1, 1, 0x334155);
    }
  }
  pushTransformedGeo(masterRigSolidParts, new THREE.BoxGeometry(40, 1.1, 44), 42, upperY - 0.55, 24, 0, 0, 0, 1, 1, 1, 0x3f4c5a);
  pushTransformedGeo(masterRigSolidParts, new THREE.BoxGeometry(40.5, 0.35, 44.5), 42, upperY - 0.1, 24, 0, 0, 0, 1, 1, 1, 0xe5b818);
  pushRigRailSpan(masterRigSolidParts, 22.3, 2.3, 61.7, 2.3, upperY);
  pushRigRailSpan(masterRigSolidParts, 22.3, 45.7, 61.7, 45.7, upperY);
  pushRigRailSpan(masterRigSolidParts, 22.3, 2.3, 22.3, 45.7, upperY);
  pushRigRailSpan(masterRigSolidParts, 61.7, 2.3, 61.7, 45.7, upperY);
  pushRigStaircase(masterRigSolidParts, 20, BASE_RIG_DECK_Y, 16, 20, upperY, 4, 1.05);

  // Process control rooms, scrubber towers & overhead pipe bridge
  pushTransformedGeo(masterRigSolidParts, new THREE.BoxGeometry(18, 6.4, 14), 38, upperY + 3.2, 32, 0, 0, 0, 1, 1, 1, 0x94a3b8);
  pushTransformedGeo(masterRigWindowParts, new THREE.BoxGeometry(18.25, 1.8, 9.5), 38, upperY + 4.2, 32, 0, 0, 0, 1, 1, 1, 0x1e293b);
  pushTransformedGeo(masterRigSolidParts, new THREE.BoxGeometry(14, 5.2, 12), 40, upperY + 2.6, 13, 0, 0, 0, 1, 1, 1, 0x64748b);
  for (const sx of [54, 54]) {
    pushTransformedGeo(masterRigSolidParts, new THREE.CylinderGeometry(2.1, 2.1, 13.5, 10), sx, upperY + 6.75, 34, 0, 0, 0, 1, 1, 1, 0xcbd5e1);
    pushTransformedGeo(masterRigSolidParts, new THREE.CylinderGeometry(1.75, 1.75, 11.0, 10), sx, upperY + 5.5, 41, 0, 0, 0, 1, 1, 1, 0xe2e8f0);
  }
  // Pipe rack bridge from Upper Process Deck -> Derrick & Flare Boom
  pushTransformedGeo(masterRigSolidParts, new THREE.BoxGeometry(36, 1.4, 4.6), 44, upperY + 3.6, -14, 0, 0, 0, 1, 1, 1, 0x475569);
  pushTransformedGeo(masterRigSolidParts, new THREE.CylinderGeometry(0.55, 0.55, 38, 8), 44, upperY + 4.9, -15.0, 0, 0, Math.PI / 2, 1, 1, 1, 0xc83228);
  pushTransformedGeo(masterRigSolidParts, new THREE.CylinderGeometry(0.65, 0.65, 38, 8), 44, upperY + 4.9, -13.0, 0, 0, Math.PI / 2, 1, 1, 1, 0xeab308);

  // 5) GIANT 7-TIER OPEN-LATTICE DRILLING DERRICK (Centered at X = +16, Z = -14, Y: 43 .. 131m)
  const derX = 16;
  const derZ = -14;
  const drillFloorY = BASE_RIG_DECK_Y + 11.5; // 54.5m
  // Substructure truss & drill floor
  for (const dx of [-9.5, 9.5]) {
    for (const dz of [-9.5, 9.5]) {
      pushTransformedGeo(masterRigSolidParts, new THREE.BoxGeometry(1.7, 11.5, 1.7), derX + dx, BASE_RIG_DECK_Y + 5.75, derZ + dz, 0, 0, 0, 1, 1, 1, 0x334155);
    }
  }
  pushRigStrut(masterRigSolidParts, derX - 9.5, BASE_RIG_DECK_Y, derZ - 9.5, derX + 9.5, drillFloorY, derZ - 9.5, 0.45, 0xc8501c);
  pushRigStrut(masterRigSolidParts, derX + 9.5, BASE_RIG_DECK_Y, derZ - 9.5, derX - 9.5, drillFloorY, derZ - 9.5, 0.45, 0xc8501c);
  pushRigStrut(masterRigSolidParts, derX - 9.5, BASE_RIG_DECK_Y, derZ + 9.5, derX + 9.5, drillFloorY, derZ + 9.5, 0.45, 0xc8501c);
  pushRigStrut(masterRigSolidParts, derX + 9.5, BASE_RIG_DECK_Y, derZ + 9.5, derX - 9.5, drillFloorY, derZ + 9.5, 0.45, 0xc8501c);
  pushTransformedGeo(masterRigSolidParts, new THREE.BoxGeometry(22, 1.2, 22), derX, drillFloorY - 0.5, derZ, 0, 0, 0, 1, 1, 1, 0x3f4c5a);
  pushRigRailSpan(masterRigSolidParts, derX - 10.6, derZ - 10.6, derX + 10.6, derZ - 10.6, drillFloorY);
  pushRigRailSpan(masterRigSolidParts, derX - 10.6, derZ + 10.6, derX + 10.6, derZ + 10.6, drillFloorY);
  pushRigRailSpan(masterRigSolidParts, derX - 10.6, derZ - 10.6, derX - 10.6, derZ + 10.6, drillFloorY);
  pushRigRailSpan(masterRigSolidParts, derX + 10.6, derZ - 10.6, derX + 10.6, derZ + 10.6, drillFloorY);
  pushRigStaircase(masterRigSolidParts, derX - 10, BASE_RIG_DECK_Y, derZ + 18, derX - 10, drillFloorY, derZ + 10.5, 1.0);
  // Driller's Control Doghouse Cabin on drill floor
  pushTransformedGeo(masterRigSolidParts, new THREE.BoxGeometry(6.8, 4.4, 7.6), derX - 10.5, drillFloorY + 2.2, derZ, 0, 0, 0, 1, 1, 1, 0xe2e8f0);
  pushTransformedGeo(masterRigWindowParts, new THREE.BoxGeometry(7.05, 1.7, 5.2), derX - 10.5, drillFloorY + 2.8, derZ, 0, 0, 0, 1, 1, 1, 0x1e293b);

  // 7-tier tapered open-lattice pyramid (y: 54.5 -> 126.5, span 16m -> 5.6m)
  const derTiers = 7;
  const derHeight = 72.0;
  const derBaseHalf = 8.0;
  const derTopHalf = 2.8;
  for (let t = 0; t < derTiers; t++) {
    const f0 = t / derTiers;
    const f1 = (t + 1) / derTiers;
    const y0 = drillFloorY + f0 * derHeight;
    const y1 = drillFloorY + f1 * derHeight;
    const h0 = THREE.MathUtils.lerp(derBaseHalf, derTopHalf, f0);
    const h1 = THREE.MathUtils.lerp(derBaseHalf, derTopHalf, f1);
    const bayCol = t === 2 || t === 3 || t >= 5 ? 0xd93822 : 0xd8dee6;

    const c0: Array<[number, number]> = [
      [-h0, -h0],
      [h0, -h0],
      [h0, h0],
      [-h0, h0],
    ];
    const c1: Array<[number, number]> = [
      [-h1, -h1],
      [h1, -h1],
      [h1, h1],
      [-h1, h1],
    ];
    for (let k = 0; k < 4; k++) {
      const n = (k + 1) % 4;
      // Corner chord
      pushRigStrut(masterRigSolidParts, derX + c0[k][0], y0, derZ + c0[k][1], derX + c1[k][0], y1, derZ + c1[k][1], 0.36, bayCol, 6);
      // Top horizontal girt
      pushRigStrut(masterRigSolidParts, derX + c1[k][0], y1, derZ + c1[k][1], derX + c1[n][0], y1, derZ + c1[n][1], 0.24, bayCol, 5);
      // X-brace diagonals on all 4 faces
      pushRigStrut(masterRigSolidParts, derX + c0[k][0], y0, derZ + c0[k][1], derX + c1[n][0], y1, derZ + c1[n][1], 0.16, bayCol, 4);
      pushRigStrut(masterRigSolidParts, derX + c0[n][0], y0, derZ + c0[n][1], derX + c1[k][0], y1, derZ + c1[k][1], 0.16, bayCol, 4);
    }
  }
  // Monkeyboard & Upper Racking Work Platforms + Traveling Block + Crown Block
  for (const [py, pw] of [
    [drillFloorY + 29.0, 11.4],
    [drillFloorY + 49.0, 9.2],
  ]) {
    pushTransformedGeo(masterRigSolidParts, new THREE.BoxGeometry(pw, 0.55, pw), derX, py, derZ, 0, 0, 0, 1, 1, 1, 0x334155);
    pushRigRailSpan(masterRigSolidParts, derX - pw * 0.48, derZ - pw * 0.48, derX + pw * 0.48, derZ - pw * 0.48, py + 0.25);
    pushRigRailSpan(masterRigSolidParts, derX - pw * 0.48, derZ + pw * 0.48, derX + pw * 0.48, derZ + pw * 0.48, py + 0.25);
  }
  pushTransformedGeo(masterRigSolidParts, new THREE.CylinderGeometry(0.45, 0.45, 68, 8), derX, drillFloorY + 34, derZ, 0, 0, 0, 1, 1, 1, 0x94a3b8);
  pushTransformedGeo(masterRigSolidParts, new THREE.BoxGeometry(2.8, 5.2, 2.2), derX, drillFloorY + 38, derZ, 0, 0, 0, 1, 1, 1, 0xe5b818);
  const crownY = drillFloorY + derHeight; // 126.5m
  pushTransformedGeo(masterRigSolidParts, new THREE.BoxGeometry(6.8, 3.0, 6.8), derX, crownY + 1.5, derZ, 0, 0, 0, 1, 1, 1, 0xd93822);
  pushTransformedGeo(masterRigSolidParts, new THREE.CylinderGeometry(0.22, 0.3, 4.0, 6), derX, crownY + 4.8, derZ, 0, 0, 0, 1, 1, 1, 0xe2e8f0);

  // 6) LONG INCLINED LATTICE FLARE BOOM (X: +58 -> +112, Y: 45 -> 87, Z: -44 -> -78)
  const flBase = new THREE.Vector3(58, BASE_RIG_DECK_Y + 2.0, -44);
  const flTip = new THREE.Vector3(112, BASE_RIG_DECK_Y + 44.0, -78);
  const flAxis = new THREE.Vector3().subVectors(flTip, flBase).normalize();
  const flRight = new THREE.Vector3().crossVectors(flAxis, _rigUp).normalize();
  const flOrthoUp = new THREE.Vector3().crossVectors(flRight, flAxis).normalize();
  const flBays = 10;
  const flPt = (t: number, rOff: number, uOff: number): [number, number, number] => {
    const p = _rigVecA.copy(flBase).lerp(flTip, t).addScaledVector(flRight, rOff).addScaledVector(flOrthoUp, uOff);
    return [p.x, p.y, p.z];
  };
  for (let b = 0; b < flBays; b++) {
    const t0 = b / flBays;
    const t1 = (b + 1) / flBays;
    const w0 = THREE.MathUtils.lerp(2.2, 0.9, t0);
    const w1 = THREE.MathUtils.lerp(2.2, 0.9, t1);
    const h0 = THREE.MathUtils.lerp(2.6, 1.0, t0);
    const h1 = THREE.MathUtils.lerp(2.6, 1.0, t1);
    const a0 = flPt(t0, -w0, 0);
    const b0 = flPt(t0, w0, 0);
    const c0 = flPt(t0, 0, h0);
    const a1 = flPt(t1, -w1, 0);
    const b1 = flPt(t1, w1, 0);
    const c1 = flPt(t1, 0, h1);
    pushRigStrut(masterRigSolidParts, a0[0], a0[1], a0[2], a1[0], a1[1], a1[2], 0.24, 0x334155, 5);
    pushRigStrut(masterRigSolidParts, b0[0], b0[1], b0[2], b1[0], b1[1], b1[2], 0.24, 0x334155, 5);
    pushRigStrut(masterRigSolidParts, c0[0], c0[1], c0[2], c1[0], c1[1], c1[2], 0.26, 0xc8501c, 5);
    pushRigStrut(masterRigSolidParts, a1[0], a1[1], a1[2], b1[0], b1[1], b1[2], 0.16, 0x475569, 4);
    pushRigStrut(masterRigSolidParts, b1[0], b1[1], b1[2], c1[0], c1[1], c1[2], 0.16, 0x475569, 4);
    pushRigStrut(masterRigSolidParts, c1[0], c1[1], c1[2], a1[0], a1[1], a1[2], 0.16, 0x475569, 4);
    pushRigStrut(masterRigSolidParts, a0[0], a0[1], a0[2], c1[0], c1[1], c1[2], 0.12, 0x64748b, 4);
    pushRigStrut(masterRigSolidParts, b0[0], b0[1], b0[2], c1[0], c1[1], c1[2], 0.12, 0x64748b, 4);
  }
  // A-frame kingpost & guy-wires supporting flare boom
  const kingTopY = BASE_RIG_DECK_Y + 30.0;
  pushRigStrut(masterRigSolidParts, 53, BASE_RIG_DECK_Y, -46, 58, kingTopY, -44, 0.48, 0xc8501c, 6);
  pushRigStrut(masterRigSolidParts, 63, BASE_RIG_DECK_Y, -38, 58, kingTopY, -44, 0.48, 0xc8501c, 6);
  const midBoom = flPt(0.58, 0, 1.6);
  const tipBoom = flPt(0.92, 0, 1.1);
  pushRigStrut(masterRigSolidParts, 58, kingTopY, -44, midBoom[0], midBoom[1], midBoom[2], 0.14, 0x94a3b8, 4);
  pushRigStrut(masterRigSolidParts, 58, kingTopY, -44, tipBoom[0], tipBoom[1], tipBoom[2], 0.14, 0x94a3b8, 4);
  // Flare burner stack tip
  pushTransformedGeo(masterRigSolidParts, new THREE.CylinderGeometry(0.95, 1.25, 5.2, 8), flTip.x, flTip.y + 2.1, flTip.z, 0, 0, 0, 1, 1, 1, 0x1e293b);

  // 7) TWO OFFSHORE PEDESTAL LATTICE CRANES (Opposite edges: SW Cargo & E Supply)
  const pushOffshoreCrane = (cx: number, cy: number, cz: number, yaw: number, boomLen: number) => {
    // Cylindrical pedestal
    pushTransformedGeo(masterRigSolidParts, new THREE.CylinderGeometry(2.1, 2.5, 12.0, 10), cx, cy + 6.0, cz, 0, 0, 0, 1, 1, 1, 0xe5b818);
    pushTransformedGeo(masterRigSolidParts, new THREE.CylinderGeometry(2.7, 2.7, 1.0, 10), cx, cy + 12.0, cz, 0, 0, 0, 1, 1, 1, 0x334155);
    const sinY = Math.sin(yaw);
    const cosY = Math.cos(yaw);
    const toWorld = (lx: number, ly: number, lz: number): [number, number, number] => [
      cx + lx * cosY + lz * sinY,
      cy + 12.5 + ly,
      cz - lx * sinY + lz * cosY,
    ];
    // Rotating machinery house + counterweight + operator cab
    pushTransformedGeo(masterRigSolidParts, new THREE.BoxGeometry(6.8, 4.4, 8.8), ...toWorld(0, 2.2, -1.2), 0, yaw, 0, 1, 1, 1, 0xe5b818);
    pushTransformedGeo(masterRigSolidParts, new THREE.BoxGeometry(6.2, 3.0, 2.2), ...toWorld(0, 2.0, -6.2), 0, yaw, 0, 1, 1, 1, 0xc8501c);
    pushTransformedGeo(masterRigSolidParts, new THREE.BoxGeometry(2.8, 3.6, 3.8), ...toWorld(3.9, 2.4, 2.2), 0, yaw, 0, 1, 1, 1, 0xf8fafc);
    pushTransformedGeo(masterRigWindowParts, new THREE.BoxGeometry(3.0, 1.8, 2.8), ...toWorld(3.9, 2.9, 2.7), 0, yaw, 0, 1, 1, 1, 0x1e293b);
    // A-frame gantry
    const gTop = toWorld(0, 10.2, -2.5);
    const gL = toWorld(-2.4, 4.3, -3.5);
    const gR = toWorld(2.4, 4.3, -3.5);
    pushRigStrut(masterRigSolidParts, ...gL, ...gTop, 0.24, 0xc8501c, 5);
    pushRigStrut(masterRigSolidParts, ...gR, ...gTop, 0.24, 0xc8501c, 5);

    // 4-chord tapered lattice boom pitched up 42 deg along local +Z
    const pitch = 0.72;
    const cosP = Math.cos(pitch);
    const sinP = Math.sin(pitch);
    const boomPt = (t: number, bx: number, by: number): [number, number, number] => {
      const dist = t * boomLen;
      const ly = 2.6 + dist * sinP + by * cosP;
      const lz = 3.2 + dist * cosP - by * sinP;
      return toWorld(bx, ly, lz);
    };
    const bSegs = 7;
    for (let s = 0; s < bSegs; s++) {
      const t0 = s / bSegs;
      const t1 = (s + 1) / bSegs;
      const hw0 = THREE.MathUtils.lerp(1.1, 0.55, t0);
      const hw1 = THREE.MathUtils.lerp(1.1, 0.55, t1);
      const corners0 = [
        boomPt(t0, -hw0, -hw0),
        boomPt(t0, hw0, -hw0),
        boomPt(t0, hw0, hw0),
        boomPt(t0, -hw0, hw0),
      ];
      const corners1 = [
        boomPt(t1, -hw1, -hw1),
        boomPt(t1, hw1, -hw1),
        boomPt(t1, hw1, hw1),
        boomPt(t1, -hw1, hw1),
      ];
      for (let k = 0; k < 4; k++) {
        const n = (k + 1) % 4;
        pushRigStrut(masterRigSolidParts, ...corners0[k], ...corners1[k], 0.15, 0xe5b818, 4);
        pushRigStrut(masterRigSolidParts, ...corners1[k], ...corners1[n], 0.1, 0xe5b818, 4);
        pushRigStrut(masterRigSolidParts, ...corners0[k], ...corners1[n], 0.08, 0xca8a04, 4);
      }
    }
    const tipMid = boomPt(1.0, 0, 0);
    // Luffing cables from gantry to boom tip + hanging hoist cable & hook block
    pushRigStrut(masterRigSolidParts, ...gTop, ...tipMid, 0.08, 0x334155, 4);
    pushRigStrut(masterRigSolidParts, tipMid[0], tipMid[1], tipMid[2], tipMid[0], tipMid[1] - 18.0, tipMid[2], 0.07, 0x1e293b, 4);
    pushTransformedGeo(masterRigSolidParts, new THREE.BoxGeometry(1.5, 2.0, 1.2), tipMid[0], tipMid[1] - 18.8, tipMid[2], 0, yaw, 0, 1, 1, 1, 0xe5b818);
  };
  // Crane 1: SW cargo crane angled toward South-East (wide clear of West helideck!)
  pushOffshoreCrane(-32, BASE_RIG_DECK_Y, 42, 0.55, 44);
  // Crane 2: East supply crane angled out over East open sea
  pushOffshoreCrane(58, BASE_RIG_DECK_Y, 16, 1.35, 40);

  // 8) 4-STORY LIVING QUARTERS BLOCK (X: -54..-22, Z: -38..-2, Y: 43.0 .. 62.6) + 4 ENCLOSED LIFEBOATS
  const qX = -38;
  const qZ = -20;
  const qH = 19.6;
  pushTransformedGeo(masterRigSolidParts, new THREE.BoxGeometry(32, qH, 36), qX, BASE_RIG_DECK_Y + qH * 0.5, qZ, 0, 0, 0, 1, 1, 1, 0xe2e8f0);
  // Maritime orange & navy horizontal safety stripes + 4 rows of glowing cabin windows
  pushTransformedGeo(masterRigSolidParts, new THREE.BoxGeometry(32.35, 1.0, 36.35), qX, BASE_RIG_DECK_Y + 0.7, qZ, 0, 0, 0, 1, 1, 1, 0xea580c);
  pushTransformedGeo(masterRigSolidParts, new THREE.BoxGeometry(32.35, 0.85, 36.35), qX, BASE_RIG_DECK_Y + qH - 0.55, qZ, 0, 0, 0, 1, 1, 1, 0x1e40af);
  for (let story = 0; story < 4; story++) {
    const wy = BASE_RIG_DECK_Y + 3.0 + story * 4.55;
    pushTransformedGeo(masterRigWindowParts, new THREE.BoxGeometry(32.3, 1.65, 28.0), qX, wy, qZ, 0, 0, 0, 1, 1, 1, 0x1e293b);
    pushTransformedGeo(masterRigWindowParts, new THREE.BoxGeometry(24.0, 1.65, 36.3), qX, wy, qZ, 0, 0, 0, 1, 1, 1, 0x1e293b);
    if (story > 0) {
      pushTransformedGeo(masterRigSolidParts, new THREE.BoxGeometry(32.25, 0.35, 36.25), qX, wy - 1.9, qZ, 0, 0, 0, 1, 1, 1, 0x94a3b8);
    }
  }
  // Quarters Roof: perimeter rail, HVAC modules, white radome, 22m comms lattice mast
  const qRoofY = BASE_RIG_DECK_Y + qH;
  pushRigRailSpan(masterRigSolidParts, -53.6, -37.6, -22.4, -37.6, qRoofY);
  pushRigRailSpan(masterRigSolidParts, -53.6, -2.4, -22.4, -2.4, qRoofY);
  pushRigRailSpan(masterRigSolidParts, -22.4, -37.6, -22.4, -2.4, qRoofY);
  pushTransformedGeo(masterRigSolidParts, new THREE.BoxGeometry(8.5, 2.4, 7.5), -32, qRoofY + 1.2, -14, 0, 0, 0, 1, 1, 1, 0x94a3b8);
  pushTransformedGeo(masterRigSolidParts, new THREE.BoxGeometry(6.5, 2.0, 6.0), -44, qRoofY + 1.0, -28, 0, 0, 0, 1, 1, 1, 0x64748b);
  pushTransformedGeo(masterRigSolidParts, new THREE.SphereGeometry(2.2, 10, 8), -44, qRoofY + 3.6, -10, 0, 0, 0, 1, 1, 1, 0xf8fafc);
  // 22m Lattice Comms Mast on NE corner of Quarters roof (-26, -34) — far clear of helideck!
  for (const [mx, mz] of [
    [-27.2, -35.2],
    [-24.8, -35.2],
    [-24.8, -32.8],
    [-27.2, -32.8],
  ]) {
    pushRigStrut(masterRigSolidParts, mx, qRoofY, mz, -26 + (mx + 26) * 0.35, qRoofY + 21.5, -34 + (mz + 34) * 0.35, 0.14, 0xe2e8f0, 4);
  }
  for (let mt = 1; mt <= 4; mt++) {
    const my = qRoofY + mt * 4.8;
    const ms = THREE.MathUtils.lerp(1.2, 0.45, mt / 4.5);
    pushTransformedGeo(masterRigSolidParts, new THREE.BoxGeometry(ms * 2, 0.25, ms * 2), -26, my, -34, 0, 0, 0, 1, 1, 1, mt % 2 === 0 ? 0xd93822 : 0xe2e8f0);
  }
  pushTransformedGeo(masterRigSolidParts, new THREE.BoxGeometry(8.0, 0.45, 0.65), -26, qRoofY + 17.5, -34, 0, 0.4, 0, 1, 1, 1, 0xf8fafc);

  // 4 Enclosed Orange Free-Fall / Davit Lifeboats around Living Quarters edge
  const pushLifeboat = (lx: number, ly: number, lz: number, yaw: number) => {
    // Twin steel davit cradle arms
    pushTransformedGeo(masterRigSolidParts, new THREE.BoxGeometry(0.6, 4.4, 5.2), lx, ly + 1.2, lz, 0, yaw, 0, 1, 1, 1, 0x334155);
    // Enclosed orange hull capsule
    pushTransformedGeo(masterRigSolidParts, new THREE.CapsuleGeometry(1.55, 5.2, 6, 8), lx, ly, lz, Math.PI / 2, yaw, 0, 1, 1, 1, 0xf97316);
    pushTransformedGeo(masterRigSolidParts, new THREE.BoxGeometry(1.7, 0.9, 2.2), lx, ly + 1.25, lz, 0, yaw, 0, 1, 1, 1, 0x1e293b);
  };
  pushLifeboat(-58.5, BASE_RIG_DECK_Y + 4.5, -42, Math.PI / 2);
  pushLifeboat(-58.5, BASE_RIG_DECK_Y + 4.5, 2, Math.PI / 2);
  pushLifeboat(-46, BASE_RIG_DECK_Y + 4.5, -46, 0);
  pushLifeboat(-30, BASE_RIG_DECK_Y + 4.5, -46, 0);

  // 9) CANTILEVERED OCTAGONAL HELIDECK (Center at local X = -73, Y = 63.5, Z = -18, Radius = 16.8m)
  const padLX = -73;
  const padLY = BASE_RIG_DECK_Y + 20.5; // 63.5m
  const padLZ = -18;
  const padOctR = 16.8;

  // Heavy diagonal cantilever steel trusses anchoring helideck back into Living Quarters & Main Deck
  for (const tz of [-28, -21, -15, -8]) {
    pushRigStrut(masterRigSolidParts, -53.5, BASE_RIG_DECK_Y + 1.5, tz, -82.5, padLY - 0.8, tz, 0.52, 0xe5b818, 6);
    pushRigStrut(masterRigSolidParts, -53.5, BASE_RIG_DECK_Y + 11.5, tz, -82.5, padLY - 0.8, tz, 0.42, 0x334155, 6);
    pushRigStrut(masterRigSolidParts, -64.0, BASE_RIG_DECK_Y + 9.0, tz, -64.0, padLY - 0.8, tz, 0.42, 0xc8501c, 6);
  }
  pushRigStrut(masterRigSolidParts, -76, padLY - 1.2, -30, -76, padLY - 1.2, -6, 0.48, 0x334155, 6);
  pushRigStrut(masterRigSolidParts, -65, padLY - 1.2, -32, -65, padLY - 1.2, -4, 0.48, 0x334155, 6);
  // Access walkway & stair connecting Quarters 4th floor/roof to Helideck edge
  pushTransformedGeo(masterRigSolidParts, new THREE.BoxGeometry(6.5, 0.6, 6.2), -56.2, padLY - 0.5, padLZ, 0, 0, 0, 1, 1, 1, 0x475569);
  pushRigStaircase(masterRigSolidParts, -54.5, qRoofY, padLZ - 4.0, -58.5, padLY, padLZ - 1.2, 1.0);

  // Octagonal Helideck Steel Slab Skirt + 16 Slanted Safety-Net Outrigger Brackets
  pushTransformedGeo(
    masterRigSolidParts,
    new THREE.CylinderGeometry(padOctR, padOctR * 0.96, 1.15, 8),
    padLX,
    padLY - 0.62,
    padLZ,
    0,
    Math.PI / 8,
    0,
    1,
    1,
    1,
    0x334155
  );
  for (let k = 0; k < 8; k++) {
    const a0 = (k * Math.PI) / 4 + Math.PI / 8;
    const a1 = ((k + 1) * Math.PI) / 4 + Math.PI / 8;
    for (const f of [0.28, 0.72]) {
      const ix = padLX + THREE.MathUtils.lerp(Math.cos(a0), Math.cos(a1), f) * padOctR;
      const iz = padLZ + THREE.MathUtils.lerp(Math.sin(a0), Math.sin(a1), f) * padOctR;
      const ox = padLX + THREE.MathUtils.lerp(Math.cos(a0), Math.cos(a1), f) * (padOctR + 2.05);
      const oz = padLZ + THREE.MathUtils.lerp(Math.sin(a0), Math.sin(a1), f) * (padOctR + 2.05);
      pushRigStrut(masterRigSolidParts, ix, padLY - 0.12, iz, ox, padLY + 0.48, oz, 0.1, 0xe5b818, 4);
    }
  }
  // Helideck Windsock Pole at NE edge of helideck
  const wsLX = padLX + 13.5;
  const wsLZ = padLZ - 14.5;
  pushTransformedGeo(masterRigSolidParts, new THREE.CylinderGeometry(0.14, 0.2, 6.2, 6), wsLX, padLY + 3.0, wsLZ, 0, 0, 0, 1, 1, 1, 0xf8fafc);
  pushTransformedGeo(masterRigSolidParts, new THREE.CylinderGeometry(0.17, 0.17, 1.6, 6), wsLX, padLY + 4.6, wsLZ, 0, 0, 0, 1, 1, 1, 0xdc2626);

  // Build dedicated Master Top Pad (planar UV-mapped Octagon) & Master Slanted Safety Net Ring
  const buildOctagonPadGeo = (r: number): THREE.BufferGeometry => {
    const pos: number[] = [];
    const norm: number[] = [];
    const uv: number[] = [];
    const verts: Array<[number, number]> = [];
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4 + Math.PI / 8;
      verts.push([Math.cos(a) * r, Math.sin(a) * r]);
    }
    for (let k = 0; k < 8; k++) {
      const v0 = verts[k];
      const v1 = verts[(k + 1) % 8];
      pos.push(padLX, padLY - 0.02, padLZ, padLX + v1[0], padLY - 0.02, padLZ + v1[1], padLX + v0[0], padLY - 0.02, padLZ + v0[1]);
      norm.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
      uv.push(
        0.5,
        0.5,
        v1[0] / (2 * r) + 0.5,
        0.5 - v1[1] / (2 * r),
        v0[0] / (2 * r) + 0.5,
        0.5 - v0[1] / (2 * r)
      );
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return trackGeo(g);
  };

  const buildOctagonNetGeo = (innerR: number, outerR: number): THREE.BufferGeometry => {
    const pos: number[] = [];
    const uv: number[] = [];
    const indices: number[] = [];
    for (let k = 0; k <= 8; k++) {
      const a = ((k % 8) * Math.PI) / 4 + Math.PI / 8;
      const cosA = Math.cos(a);
      const sinA = Math.sin(a);
      pos.push(padLX + cosA * innerR, padLY - 0.14, padLZ + sinA * innerR);
      pos.push(padLX + cosA * outerR, padLY + 0.46, padLZ + sinA * outerR);
      uv.push(k / 8, 0, k / 8, 1);
    }
    for (let k = 0; k < 8; k++) {
      const b = k * 2;
      indices.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(indices);
    g.computeVertexNormals();
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return trackGeo(g);
  };

  const masterRigSolidGeo = mergeNormalizedGeos(masterRigSolidParts, true)!;
  const masterRigWindowGeo = mergeNormalizedGeos(masterRigWindowParts, false)!;
  const masterRigPadGeo = buildOctagonPadGeo(padOctR - 0.15);
  const masterRigNetGeo = buildOctagonNetGeo(padOctR - 0.1, padOctR + 2.1);

  // Dynamic/animated shared geometries for ALL 3 Oil Rigs (Foam, Multi-layer Flare, Smoke, Windsock, Green Lights, OSV)
  const rigLegFoamGeo = trackGeo(new THREE.RingGeometry(3.45, 7.6, 16));
  rigLegFoamGeo.rotateX(-Math.PI / 2);
  const rigFlareFlameGeo = trackGeo(new THREE.ConeGeometry(4.4, 15.0, 9));
  const rigFlareCoreGeo = trackGeo(new THREE.ConeGeometry(2.1, 9.5, 8));
  const rigFlareHaloGeo = trackGeo(new THREE.SphereGeometry(18.0, 10, 8));
  const rigFlareSmokeGeo = trackGeo(new THREE.SphereGeometry(4.2, 8, 7));
  const rigDerrickHaloGeo = trackGeo(new THREE.SphereGeometry(4.6, 8, 8));
  const rigPadGreenBulbGeo = trackGeo(new THREE.BoxGeometry(0.72, 0.56, 0.72));
  const rigWindsockGeo = trackGeo(new THREE.ConeGeometry(0.72, 3.6, 8));
  rigWindsockGeo.rotateZ(-Math.PI / 2);
  rigWindsockGeo.translate(1.8, 0, 0);

  // Merge all OSV parts into ONE shared vertex-colored geometry -> 1 single InstancedMesh for all 3 OSVs!
  const osvParts: THREE.BufferGeometry[] = [];
  pushTransformedGeo(osvParts, new THREE.BoxGeometry(11.5, 3.6, 32), 0, 1.3, 0, 0, 0, 0, 1, 1, 1, 0xcc5520);
  pushTransformedGeo(osvParts, new THREE.BoxGeometry(10.4, 0.5, 19.5), 0, 3.2, -5.0, 0, 0, 0, 1, 1, 1, 0x4f5d6e);
  pushTransformedGeo(osvParts, new THREE.BoxGeometry(9.2, 7.0, 9.0), 0, 6.4, 8.6, 0, 0, 0, 1, 1, 1, 0xf1f5f9);
  pushTransformedGeo(osvParts, new THREE.BoxGeometry(9.5, 2.0, 6.4), 0, 8.0, 8.6, 0, 0, 0, 1, 1, 1, 0x1e293b);
  pushTransformedGeo(osvParts, new THREE.BoxGeometry(0.9, 0.9, 10.5), 3.4, 6.2, -4.5, 0.32, 0, 0, 1, 1, 1, 0xe5b818);
  pushTransformedGeo(osvParts, new THREE.SphereGeometry(0.6, 6, 6), 0, 10.6, 8.6, 0, 0, 0, 1, 1, 1, 0xff2a2a);
  const mergedOsvGeo = mergeNormalizedGeos(osvParts, true)!;

  const rigDerrickHaloGeos: THREE.BufferGeometry[] = [];
  const rigSolidInst = new THREE.InstancedMesh(masterRigSolidGeo, vertexColorLambertMat, OIL_RIGS.length);
  const rigWindowInst = new THREE.InstancedMesh(masterRigWindowGeo, chaletWindowMat, OIL_RIGS.length);
  const rigPadInst = new THREE.InstancedMesh(masterRigPadGeo, oilPadMat, OIL_RIGS.length);
  const rigNetInst = new THREE.InstancedMesh(masterRigNetGeo, oilNetMat, OIL_RIGS.length);
  rigSolidInst.receiveShadow = true;
  rigPadInst.receiveShadow = true;
  for (const im of [rigSolidInst, rigWindowInst, rigPadInst, rigNetInst]) {
    im.castShadow = false;
  }

  {
    const mDummy = new THREE.Object3D();
    OIL_RIGS.forEach((rig, rigIdx) => {
      const dy = rig.deckY - BASE_RIG_DECK_Y;
      mDummy.position.set(rig.x, dy, rig.z);
      mDummy.rotation.set(0, 0, 0);
      mDummy.scale.setScalar(1);
      mDummy.updateMatrix();
      rigSolidInst.setMatrixAt(rigIdx, mDummy.matrix);
      rigWindowInst.setMatrixAt(rigIdx, mDummy.matrix);
      rigPadInst.setMatrixAt(rigIdx, mDummy.matrix);
      rigNetInst.setMatrixAt(rigIdx, mDummy.matrix);

      // 6 water-level foam rings per rig
      for (const lx of legXs) {
        for (const lz of legZs) {
          rigLegFoamCoords.push({ x: rig.x + lx, y: OCEAN_LEVEL + 0.28, z: rig.z + lz, rigIdx });
        }
      }

      // Aviation red warning beacons: 132m Derrick peak, Comms Mast peak, Quarters corners, Crane tips & Flare base
      skyRedBeaconCoords.push({ x: rig.x + derX, y: crownY + 7.2 + dy, z: rig.z + derZ, r: 1.25 });
      skyRedBeaconCoords.push({ x: rig.x - 26, y: qRoofY + 22.0 + dy, z: rig.z - 34, r: 0.9 });
      skyRedBeaconCoords.push({ x: rig.x - 53.5, y: qRoofY + 0.9 + dy, z: rig.z - 37.5, r: 0.72 });
      skyRedBeaconCoords.push({ x: rig.x - 22.5, y: qRoofY + 0.9 + dy, z: rig.z - 2.5, r: 0.72 });
      skyRedBeaconCoords.push({ x: rig.x + 67.2, y: rig.deckY + 1.8, z: rig.z + 51.2, r: 0.72 });
      pushTransformedGeo(
        rigDerrickHaloGeos,
        rigDerrickHaloGeo.clone(),
        rig.x + derX,
        crownY + 7.2 + dy,
        rig.z + derZ
      );

      // Flare active flame + halo + rising smoke origin at tip of 76m boom
      rigFlareCoords.push({
        x: rig.x + flTip.x,
        y: flTip.y + 4.4 + dy,
        z: rig.z + flTip.z,
        phase: rigIdx * 2.1,
        rigIdx,
      });

      // 16 Octagonal Helideck perimeter lights (8 alternating yellow + 8 green) + windsock
      for (let k = 0; k < 8; k++) {
        const a = (k * Math.PI) / 4 + Math.PI / 8;
        const am = a + Math.PI / 8;
        const edgeR = padOctR - 0.55;
        padBeaconCoordsA.push({
          x: rig.padX + Math.cos(a) * edgeR,
          y: rig.padY + 0.34,
          z: rig.padZ + Math.sin(a) * edgeR,
        });
        rigGreenLightCoords.push({
          x: rig.padX + Math.cos(am) * (edgeR * 0.92),
          y: rig.padY + 0.34,
          z: rig.padZ + Math.sin(am) * (edgeR * 0.92),
        });
      }
      // Illuminated windsock mast lamp + animated windsock coordinate
      padBeaconCoordsA.push({
        x: rig.x + wsLX,
        y: padLY + 6.2 + dy,
        z: rig.z + wsLZ,
      });
      rigWindsockCoords.push({
        x: rig.x + wsLX,
        y: padLY + 5.8 + dy,
        z: rig.z + wsLZ,
        rigIdx,
      });

      // Moored OSV Supply Vessel safely outside the 136x104 jacket & West boat landing
      osvEntries.push({
        x: rig.x - 106,
        baseY: OCEAN_LEVEL,
        z: rig.z + 66,
        yaw: 0.58 + rigIdx * 0.38,
        phase: 2.3 + rigIdx * 1.4,
      });
    });

    for (const im of [rigSolidInst, rigWindowInst, rigPadInst, rigNetInst]) {
      im.instanceMatrix.needsUpdate = true;
      im.computeBoundingSphere();
      root.add(im);
      cityFixedMeshes.add(im);
    }
    raycastTargets.push(rigSolidInst, rigPadInst);
  }

  const mergedDerrickHalos = mergeNormalizedGeos(rigDerrickHaloGeos);
  if (mergedDerrickHalos) {
    const m = new THREE.Mesh(mergedDerrickHalos, rigBeaconGlowMat);
    m.castShadow = false;
    root.add(m);
    cityFixedMeshes.add(m);
  }

  // 1 InstancedMesh for all 18 leg foam rings, 4 for flare flame/core/halo/smoke, 1 for windsocks, 1 for green pad lights, 1 for OSVs!
  const rigFoamInst = new THREE.InstancedMesh(rigLegFoamGeo, shorelineFoamMat, rigLegFoamCoords.length);
  const rigFlameInst = new THREE.InstancedMesh(rigFlareFlameGeo, rigFlareMat, rigFlareCoords.length);
  const rigCoreInst = new THREE.InstancedMesh(rigFlareCoreGeo, rigFlareCoreMat, rigFlareCoords.length);
  const rigHaloInst = new THREE.InstancedMesh(rigFlareHaloGeo, rigFlareHaloMat, rigFlareCoords.length);
  const rigSmokeInst = new THREE.InstancedMesh(rigFlareSmokeGeo, rigFlareSmokeMat, rigFlareCoords.length * 4);
  const rigWindsockInst = new THREE.InstancedMesh(rigWindsockGeo, rigWindsockMat, rigWindsockCoords.length);
  const rigPadGreenInst = new THREE.InstancedMesh(rigPadGreenBulbGeo, rigPadGreenMat, rigGreenLightCoords.length);
  const osvInst = new THREE.InstancedMesh(mergedOsvGeo, vertexColorLambertMat, osvEntries.length);
  for (const im of [
    rigFoamInst,
    rigFlameInst,
    rigCoreInst,
    rigHaloInst,
    rigSmokeInst,
    rigWindsockInst,
    rigPadGreenInst,
    osvInst,
  ]) {
    im.castShadow = false;
    im.frustumCulled = false;
  }
  {
    const rDummy = new THREE.Object3D();
    for (let i = 0; i < rigLegFoamCoords.length; i++) {
      const f = rigLegFoamCoords[i];
      rDummy.position.set(f.x, f.y, f.z);
      rDummy.rotation.set(0, 0, 0);
      rDummy.scale.setScalar(1);
      rDummy.updateMatrix();
      rigFoamInst.setMatrixAt(i, rDummy.matrix);
    }
    for (let i = 0; i < rigFlareCoords.length; i++) {
      const fl = rigFlareCoords[i];
      rDummy.rotation.set(0, 0, 0);
      rDummy.scale.setScalar(1);
      rDummy.position.set(fl.x, fl.y + 7.0, fl.z);
      rDummy.updateMatrix();
      rigFlameInst.setMatrixAt(i, rDummy.matrix);
      rDummy.position.set(fl.x, fl.y + 4.4, fl.z);
      rDummy.updateMatrix();
      rigCoreInst.setMatrixAt(i, rDummy.matrix);
      rDummy.position.set(fl.x, fl.y + 8.5, fl.z);
      rDummy.updateMatrix();
      rigHaloInst.setMatrixAt(i, rDummy.matrix);
      for (let p = 0; p < 4; p++) {
        rDummy.position.set(fl.x + p * 3.0, fl.y + 16 + p * 7.5, fl.z - p * 2.0);
        rDummy.scale.setScalar(0.85 + p * 0.35);
        rDummy.updateMatrix();
        rigSmokeInst.setMatrixAt(i * 4 + p, rDummy.matrix);
      }
    }
    for (let i = 0; i < rigWindsockCoords.length; i++) {
      const ws = rigWindsockCoords[i];
      rDummy.position.set(ws.x, ws.y, ws.z);
      rDummy.rotation.set(0, 0.3, 0);
      rDummy.scale.setScalar(1);
      rDummy.updateMatrix();
      rigWindsockInst.setMatrixAt(i, rDummy.matrix);
    }
    for (let i = 0; i < rigGreenLightCoords.length; i++) {
      const gl = rigGreenLightCoords[i];
      rDummy.position.set(gl.x, gl.y, gl.z);
      rDummy.rotation.set(0, 0, 0);
      rDummy.scale.setScalar(1);
      rDummy.updateMatrix();
      rigPadGreenInst.setMatrixAt(i, rDummy.matrix);
    }
    for (let i = 0; i < osvEntries.length; i++) {
      const o = osvEntries[i];
      rDummy.position.set(o.x, o.baseY, o.z);
      rDummy.rotation.set(0, o.yaw, 0, 'YXZ');
      rDummy.scale.setScalar(1);
      rDummy.updateMatrix();
      osvInst.setMatrixAt(i, rDummy.matrix);
    }
    rigFoamInst.instanceMatrix.needsUpdate = true;
    rigFlameInst.instanceMatrix.needsUpdate = true;
    rigCoreInst.instanceMatrix.needsUpdate = true;
    rigHaloInst.instanceMatrix.needsUpdate = true;
    rigSmokeInst.instanceMatrix.needsUpdate = true;
    rigWindsockInst.instanceMatrix.needsUpdate = true;
    rigPadGreenInst.instanceMatrix.needsUpdate = true;
    rigPadGreenInst.computeBoundingSphere();
    rigPadGreenInst.frustumCulled = true;
    osvInst.instanceMatrix.needsUpdate = true;
    root.add(
      rigFoamInst,
      rigFlameInst,
      rigCoreInst,
      rigHaloInst,
      rigSmokeInst,
      rigWindsockInst,
      rigPadGreenInst,
      osvInst
    );
    cityFixedMeshes.add(rigPadGreenInst);
  }

  // === 7. INSTANCED BIOME VEGETATION & ROCKS (60 FPS: Pines + Broadleaf + GIANT TREES + Palms + Cacti + Rocks) ===
  const rand = mulberry32(2026);
  const dummy = new THREE.Object3D();
  const instColor = new THREE.Color();

  const isClearOfStructures = (tx: number, tz: number): boolean => {
    if (getLakeDistanceFactor(tx, tz) < 1.12) return false;
    const riverS = getRiverSample(tx, tz);
    if (riverS.dist < riverS.halfWidth * 1.05) return false;
    if (getHighwaySample(tx, tz).dist < 22) return false;
    if (getFarmWeight(tx, tz) > 0.08) return false;
    if (Math.hypot(tx - DAM_X, tz - DAM_Z) < 62) return false;
    if (Math.hypot(tx - DAM_PAD_X, tz - DAM_PAD_Z) < 38) return false;
    if (
      tx > AIRBASE_CENTER.x - 73 &&
      tx < AIRBASE_CENTER.x + 87 &&
      tz > AIRBASE_CENTER.z - 83 &&
      tz < AIRBASE_CENTER.z + 51
    ) {
      return false;
    }
    if (
      tx >= AIRBASE_CENTER.x + 76 &&
      tx <= RUNWAY_SPEC.x + 60 &&
      Math.abs(tz - RUNWAY_SPEC.taxiway.z) < 22
    ) {
      return false;
    }
    if (
      Math.abs(tx - RUNWAY_SPEC.x) < RUNWAY_SPEC.width * 0.5 + 65 &&
      tz > RUNWAY_SPEC.zMin - 210 &&
      tz < RUNWAY_SPEC.zMax + 210
    ) {
      return false;
    }
    if (Math.hypot(tx - SNOW_PEAK_POS.x, tz - SNOW_PEAK_POS.z) < 40) return false;
    if (Math.hypot(tx - SKI_BASE_POS.x, tz - SKI_BASE_POS.z) < 96) return false;
    if (Math.hypot(tx - SNOW_PLAINS_PAD_POS.x, tz - SNOW_PLAINS_PAD_POS.z) < 52) return false;
    if (Math.hypot(tx - RADAR_PEAK_POS.x, tz - RADAR_PEAK_POS.z) < 36) return false;
    if (Math.hypot(tx - FOREST_PAD_POS.x, tz - FOREST_PAD_POS.z) < 46) return false;
    if (Math.hypot(tx - (FOREST_PAD_POS.x + 21), tz - (FOREST_PAD_POS.z - 4)) < 24) return false;
    if (Math.hypot(tx - (FOREST_PAD_POS.x - 19), tz - (FOREST_PAD_POS.z - 17)) < 20) return false;
    if (Math.hypot(tx - FOREST_CAMP_POS.x, tz - FOREST_CAMP_POS.z) < 32) return false;
    for (const oc of FOREST_OUTPOST_CABINS) {
      if (Math.hypot(tx - oc.x, tz - oc.z) < 26) return false;
    }
    if (Math.hypot(tx - DESERT_PAD_POS.x, tz - DESERT_PAD_POS.z) < 52) return false;
    if (Math.hypot(tx - SOLAR_STATION_POS.x, tz - SOLAR_STATION_POS.z) < 110) return false;
    if (Math.hypot(tx - SOLAR_PAD_POS.x, tz - SOLAR_PAD_POS.z) < 36) return false;
    for (const wt of WIND_TURBINES) {
      if (Math.hypot(tx - wt.x, tz - wt.z) < 26) return false;
    }
    if (Math.hypot(tx - BEACH_PAD_POS.x, tz - BEACH_PAD_POS.z) < 38) return false;
    for (const res of RESORT_HOTELS) {
      if (Math.hypot(tx - res.x, tz - res.z) < 48) return false;
    }
    if (Math.hypot(tx - LIGHTHOUSE_POS.x, tz - LIGHTHOUSE_POS.z) < 30) return false;
    if (
      tx > URBAN_BOUNDS.minX - 38 &&
      tx < URBAN_BOUNDS.maxX + 34 &&
      tz > URBAN_BOUNDS.minZ - 34 &&
      tz < URBAN_BOUNDS.maxZ + 34
    ) {
      return false;
    }
    if (
      tx > PORT_QUAY_POS.x - 65 &&
      tx < URBAN_BOUNDS.minX + 60 &&
      Math.abs(tz - PORT_QUAY_POS.z) < 410
    ) {
      return false;
    }
    return true;
  };

  // --- 7A. GRAND PARK, ALPINE SNOW CORDILLERA & TRANSITION PINES (Non-Amazon Biomes) ---
  const treePositions: Array<{
    x: number;
    y: number;
    z: number;
    scale: number;
    biome: 'park' | 'forest' | 'snow';
  }> = [];

  // Grand Park Trees
  for (let i = 0; i < 240; i++) {
    const tx = PARK_RECT.minX + 10 + rand() * (parkW - 20);
    const tz = PARK_RECT.minZ + 10 + rand() * (parkD - 20);
    const pondNorm = Math.hypot(
      (tx - PARK_POND_POS.x) / (PARK_POND_POS.rx + 8.0),
      (tz - PARK_POND_POS.z) / (PARK_POND_POS.rz + 8.0)
    );
    if (pondNorm < 1.0) continue;
    if (Math.abs(tz - parkCz) < 7.5 || Math.abs(tx + 4) < 7.5) continue;
    const ty = getTerrainHeight(tx, tz);
    treePositions.push({ x: tx, y: ty, z: tz, scale: 0.92 + rand() * 0.48, biome: 'park' });
  }

  // General continental meadow / non-Amazon transition hillside pines & broadleaf groves
  const continentBroadleafTrees: Array<{
    x: number;
    y: number;
    z: number;
    scaleXZ: number;
    scaleY: number;
    yaw: number;
    color: number;
  }> = [];
  const continentGreenPalette = [0x1c5927, 0x26692c, 0x2f6e29, 0x3a7a2e, 0x235e28, 0x458534];
  for (let i = 0; i < 4200; i++) {
    const theta = rand() * Math.PI * 2;
    const coastR = getIslandCoastRadius(theta);
    const r = 2150 + Math.sqrt(rand()) * Math.max(500, coastR - 2350);
    const tx = Math.cos(theta) * r;
    const tz = Math.sin(theta) * r;
    const fw = getForestWeight(tx, tz);
    if (fw > 0.20) continue; // Amazon uses dedicated hyper-dense multi-layer rainforest canopy
    if (getDesertWeight(tx, tz) > 0.22) continue;
    if (getBeachSectorWeight(theta) > 0.26 && r > coastR - 1200) continue;
    if (!isClearOfStructures(tx, tz)) continue;

    const ty = getTerrainHeight(tx, tz);
    if (ty < 4.5 || ty > 188) continue;
    const sw = getSnowWeight(tx, tz);
    const isSnow = sw > 0.3 && ty > 20;
    if (!isSnow && ty < 120 && (i % 3 !== 0 || fw > 0.04)) {
      // Continental green hills & transition groves use wide interlocking broadleaf canopies
      continentBroadleafTrees.push({
        x: tx,
        y: ty,
        z: tz,
        scaleXZ: 1.15 + rand() * 0.78,
        scaleY: 0.78 + rand() * 0.56,
        yaw: rand() * Math.PI * 2,
        color: continentGreenPalette[continentBroadleafTrees.length % continentGreenPalette.length],
      });
    } else {
      treePositions.push({
        x: tx,
        y: ty,
        z: tz,
        scale: 0.98 + rand() * 0.74,
        biome: isSnow ? 'snow' : 'forest',
      });
    }
  }

  // Dense Multi-Tone Perimeter Forest Grove right outside the Main Airbase fence (North, West, South & Clear East Flanks)
  const airbaseBroadleafTrees: Array<{
    x: number;
    y: number;
    z: number;
    scaleXZ: number;
    scaleY: number;
    yaw: number;
    color: number;
  }> = [];
  const airbasePerimeterPines: Array<{
    x: number;
    y: number;
    z: number;
    scale: number;
  }> = [];
  const airbasePerimeterBushes: Array<{
    x: number;
    y: number;
    z: number;
    sx: number;
    sy: number;
    sz: number;
    yaw: number;
    color: number;
  }> = [];
  const airbaseGreenPalette = [0x245e29, 0x2f6d2c, 0x3b7d31, 0x1d5224, 0x478a36, 0x28632d];
  const abRoadX1 = AIRBASE_CENTER.x + 13;
  const abRoadZ1 = AIRBASE_CENTER.z + 45;
  const abRoadX2 = DESERT_PAD_POS.x - 16;
  const abRoadZ2 = DESERT_PAD_POS.z - 16;
  const abRoadDx = abRoadX2 - abRoadX1;
  const abRoadDz = abRoadZ2 - abRoadZ1;
  const abRoadLenSq = abRoadDx * abRoadDx + abRoadDz * abRoadDz || 1;
  const isClearAirbasePerimeter = (px: number, pz: number): boolean => {
    if (!isClearOfStructures(px, pz)) return false;
    // Keep clear of South dirt road corridor leaving the Main Gate
    const t = Math.max(0, Math.min(1, ((px - abRoadX1) * abRoadDx + (pz - abRoadZ1) * abRoadDz) / abRoadLenSq));
    const projX = abRoadX1 + abRoadDx * t;
    const projZ = abRoadZ1 + abRoadDz * t;
    if (Math.hypot(px - projX, pz - projZ) < 14.5) return false;
    // Extra clearance for Runway & Jet Approach
    if (
      Math.abs(px - RUNWAY_SPEC.x) < RUNWAY_SPEC.width * 0.5 + 54 &&
      pz > RUNWAY_SPEC.zMin - 240 &&
      pz < RUNWAY_SPEC.zMax + 240
    ) {
      return false;
    }
    const polar = Math.atan2(pz, px);
    if (Math.hypot(px, pz) > getIslandCoastRadius(polar) - 34) return false;
    if (getDesertWeight(px, pz) > 0.28) return false;
    return true;
  };

  // Ring 1 (Inner Curtain hugging outside the chain-link fence: 7m..145m outside fence walls)
  for (let i = 0; i < 1450 && airbaseBroadleafTrees.length < 340; i++) {
    let tx: number;
    let tz: number;
    const band = i % 4;
    if (band === 0) {
      // North flank directly behind Hangar 2, Control Tower & Radome
      tx = AIRBASE_CENTER.x + THREE.MathUtils.lerp(-185, 115, rand());
      tz = AIRBASE_CENTER.z - 84 - Math.pow(rand(), 1.35) * 145;
    } else if (band === 1) {
      // West flank directly behind Radome, Hangar 1 & Fuel Shed
      tx = AIRBASE_CENTER.x - 74 - Math.pow(rand(), 1.35) * 135;
      tz = AIRBASE_CENTER.z + THREE.MathUtils.lerp(-165, 125, rand());
    } else if (band === 2) {
      // South flank flanking the Main Gate driveway (east & west of dirt road)
      tx = AIRBASE_CENTER.x + THREE.MathUtils.lerp(-175, 115, rand());
      tz = AIRBASE_CENTER.z + 52 + Math.pow(rand(), 1.35) * 145;
    } else {
      // Outer continuous wooded backdrop around base (130m..560m)
      const ang = rand() * Math.PI * 2;
      const rr = 125 + Math.pow(rand(), 0.72) * 440;
      tx = AIRBASE_CENTER.x + Math.cos(ang) * rr;
      tz = AIRBASE_CENTER.z + Math.sin(ang) * rr;
    }
    if (!isClearAirbasePerimeter(tx, tz)) continue;
    const ty = getTerrainHeight(tx, tz);
    if (ty < 2.6 || ty > 140) continue;
    if (i % 3 === 0 && airbasePerimeterPines.length < 280) {
      airbasePerimeterPines.push({
        x: tx,
        y: ty,
        z: tz,
        scale: 0.96 + rand() * 0.78,
      });
    } else {
      const sXZ = 0.68 + rand() * 0.52;
      airbaseBroadleafTrees.push({
        x: tx,
        y: ty,
        z: tz,
        scaleXZ: sXZ,
        scaleY: 0.64 + rand() * 0.48,
        yaw: rand() * Math.PI * 2,
        color: airbaseGreenPalette[airbaseBroadleafTrees.length % airbaseGreenPalette.length],
      });
    }
  }
  // Ring 2 (Dense outer canopy trees filling 150m..580m backdrop)
  for (let i = 0; i < 950 && airbaseBroadleafTrees.length < 560; i++) {
    const ang = rand() * Math.PI * 2;
    const rr = 140 + Math.sqrt(rand()) * 440;
    const tx = AIRBASE_CENTER.x + Math.cos(ang) * rr;
    const tz = AIRBASE_CENTER.z + Math.sin(ang) * rr;
    if (!isClearAirbasePerimeter(tx, tz)) continue;
    const ty = getTerrainHeight(tx, tz);
    if (ty < 2.6 || ty > 140) continue;
    if (i % 4 === 0 && airbasePerimeterPines.length < 340) {
      airbasePerimeterPines.push({
        x: tx,
        y: ty,
        z: tz,
        scale: 1.02 + rand() * 0.82,
      });
    } else {
      airbaseBroadleafTrees.push({
        x: tx,
        y: ty,
        z: tz,
        scaleXZ: 0.86 + rand() * 0.62,
        scaleY: 0.74 + rand() * 0.52,
        yaw: rand() * Math.PI * 2,
        color: airbaseGreenPalette[airbaseBroadleafTrees.length % airbaseGreenPalette.length],
      });
    }
  }
  // Understory Shrubs hugging right outside the chain-link fence & under perimeter trees
  for (let i = 0; i < 920 && airbasePerimeterBushes.length < 440; i++) {
    const bx = AIRBASE_CENTER.x + THREE.MathUtils.lerp(-230, 145, rand());
    const bz = AIRBASE_CENTER.z + THREE.MathUtils.lerp(-230, 195, rand());
    if (!isClearAirbasePerimeter(bx, bz)) continue;
    const by = getTerrainHeight(bx, bz);
    if (by < 2.5 || by > 130) continue;
    airbasePerimeterBushes.push({
      x: bx,
      y: by,
      z: bz,
      sx: 1.15 + rand() * 1.45,
      sy: 0.92 + rand() * 1.15,
      sz: 1.15 + rand() * 1.45,
      yaw: rand() * Math.PI * 2,
      color: airbaseGreenPalette[airbasePerimeterBushes.length % airbaseGreenPalette.length],
    });
  }

  // +90% Snow Biome: Vast Snow Plains + Lower Cordillera Slopes (~6,000 Snowy Alpine Pines!)
  for (let i = 0; i < 6000; i++) {
    let tx: number;
    let tz: number;
    if (i < 2800) {
      tx = SNOW_REGION.x + (rand() - 0.5) * SNOW_REGION.rx * 1.76;
      tz = SNOW_REGION.z + 2850 + (rand() - 0.5) * 3800;
    } else {
      const peak = SNOW_PEAKS[i % SNOW_PEAKS.length];
      const ang = rand() * Math.PI * 2;
      const rr = 55 + rand() * (peak.r * 1.24);
      tx = peak.x + Math.cos(ang) * rr;
      tz = peak.z + Math.sin(ang) * rr;
    }
    const dist = Math.hypot(tx, tz);
    const polar = Math.atan2(tz, tx);
    if (dist > getIslandCoastRadius(polar) - 75) continue;
    if (getSnowWeight(tx, tz) < 0.26) continue;
    if (!isClearOfStructures(tx, tz)) continue;

    const ty = getTerrainHeight(tx, tz);
    if (ty < 20 || ty > 194) continue;
    treePositions.push({
      x: tx,
      y: ty,
      z: tz,
      scale: 1.02 + rand() * 0.78,
      biome: 'snow',
    });
  }

  // ========================================================================================================
  // --- 7A-AMAZON: 4-LAYER DENSE CLOSED AMAZONIAN RAINFOREST (ZERO EMPTY GAPS, 100% INSTANCED & LOD-SAFE) ---
  // ========================================================================================================
  const sampleRiverEdgePoint = (riverIdx: number, minMult: number, maxMult: number): { x: number; z: number } => {
    const river = FOREST_RIVERS[riverIdx % FOREST_RIVERS.length];
    const segIdx = Math.floor(rand() * (river.points.length - 1));
    const p0 = river.points[segIdx];
    const p1 = river.points[segIdx + 1];
    const t = rand();
    const rx = p0.x + (p1.x - p0.x) * t;
    const rz = p0.z + (p1.z - p0.z) * t;
    const dx = p1.x - p0.x;
    const dz = p1.z - p0.z;
    const len = Math.hypot(dx, dz) || 1;
    const nx = -dz / len;
    const nz = dx / len;
    const side = rand() < 0.5 ? -1 : 1;
    const offset = river.width * 0.5 * (minMult + rand() * (maxMult - minMult));
    return { x: rx + nx * side * offset, z: rz + nz * side * offset };
  };

  const isValidAmazonSpot = (x: number, z: number, coastMargin = 115, riverFactor = 1.24): number | null => {
    const dist = Math.hypot(x, z);
    const polar = Math.atan2(z, x);
    const coastR = getIslandCoastRadius(polar);
    if (dist > coastR - Math.max(coastMargin, 115)) return null;
    if (getBeachSectorWeight(polar) > 0.28 && dist > coastR - 680) return null;
    if (getDesertWeight(x, z) > 0.20 || getSnowWeight(x, z) > 0.26) return null;
    if (getForestWeight(x, z) < 0.12) return null;
    const riverS = getRiverSample(x, z);
    if (riverS.dist < riverS.halfWidth * riverFactor) return null;
    if (!isClearOfStructures(x, z)) return null;
    const y = getTerrainHeight(x, z);
    if (y < 4.5 && dist > coastR - 220) return null;
    const minY = riverS.dist < riverS.halfWidth * 3.8 ? Math.max(1.8, riverS.waterY + 0.45) : 4.5;
    if (y < minY || y > 215) return null;
    return y;
  };

  // Multi-Shade Forest Canopy Palette: deep greens, olive, moss, sunlit light green + warm ochre, amber & russet groves
  const amazonGreenCanopyPalette = [
    0x13421d, // deep humid emerald
    0x194e23, // dark forest green
    0x1f5b28, // dense rainforest green
    0x27682c, // classic canopy green
    0x2f6c26, // rich olive canopy
    0x397529, // warm mossy green
    0x457f2d, // sunlit olive-moss
    0x4f8c34, // bright sunlit crown green
    0x174820, // deep valley emerald
    0x246129, // mid jungle green
  ];
  const amazonWarmCanopyPalette = [
    0xc49526, // burnt golden yellow
    0xd4a32e, // sunlit ochre
    0xb48220, // deep golden ochre
    0xc66e22, // warm amber orange
    0xd17c2b, // bright autumn amber
    0xb35b1f, // burnt terracotta orange
    0x8f4523, // earthy reddish-brown (castanho-avermelhado)
    0x9e5028, // warm russet canopy
    0x7c3b1e, // deep mahogany russet
  ];
  const amazonMidGreenPalette = [
    0x123e1b,
    0x184b22,
    0x215926,
    0x2b6528,
    0x16461f,
    0x336d2b,
  ];
  const amazonMidWarmPalette = [
    0xa6791e,
    0xb2621d,
    0x833f1f,
    0x996d22,
    0x72361b,
  ];
  const amazonIpePalette = [0xe2b62a, 0xedb932, 0x8b4892];

  const pickAmazonCanopyColor = (x: number, y: number, z: number, isMid: boolean): number => {
    // Spatially coherent hillside groves mixing warm earthy crowns naturally with multi-tone greens
    const groveWave =
      Math.sin(x * 0.0038 + Math.cos(z * 0.0034) * 1.7) * 0.5 +
      Math.cos(z * 0.0042 - Math.sin(x * 0.0031) * 1.5) * 0.5;
    const slopeWarmth = THREE.MathUtils.smoothstep(y, 26, 138) * 0.24;
    const warmBias = groveWave + slopeWarmth;
    const roll = rand();
    if (roll < 0.016 && !isMid) {
      return amazonIpePalette[Math.floor(rand() * amazonIpePalette.length)];
    }
    const warmChance = warmBias > 0.34 ? 0.46 : warmBias > 0.06 ? 0.24 : 0.12;
    if (roll < warmChance) {
      const pal = isMid ? amazonMidWarmPalette : amazonWarmCanopyPalette;
      return pal[Math.floor(rand() * pal.length)];
    }
    const gPal = isMid ? amazonMidGreenPalette : amazonGreenCanopyPalette;
    return gPal[Math.floor(rand() * gPal.length)];
  };

  // LAYER 3A: EXTREME CLOSED UPPER AMAZONIAN CANOPY (Full wall-to-wall interlocking canopy hiding ground!)
  interface AmazonTreeSpec {
    x: number;
    y: number;
    z: number;
    scaleXZ: number;
    scaleY: number;
    yaw: number;
    color: number;
  }
  const amazonUpperTrees: AmazonTreeSpec[] = [];

  // Pass 1: Dense 43m jittered grid spanning 100% of the Amazon ellipse (west to far east, no early X-cutoff!)
  const gridStep = 43;
  for (
    let gx = FOREST_REGION.x - FOREST_REGION.rx * 1.15;
    gx <= FOREST_REGION.x + FOREST_REGION.rx * 1.15;
    gx += gridStep
  ) {
    for (
      let gz = FOREST_REGION.z - FOREST_REGION.rz * 1.15;
      gz <= FOREST_REGION.z + FOREST_REGION.rz * 1.15;
      gz += gridStep
    ) {
      const nx = (gx - FOREST_REGION.x) / (FOREST_REGION.rx * 1.16);
      const nz = (gz - FOREST_REGION.z) / (FOREST_REGION.rz * 1.16);
      if (nx * nx + nz * nz > 1.09) continue;
      const jx = gx + (rand() - 0.5) * gridStep * 0.92;
      const jz = gz + (rand() - 0.5) * gridStep * 0.92;
      const ty = isValidAmazonSpot(jx, jz, 62, 1.22);
      if (ty === null) continue;
      amazonUpperTrees.push({
        x: jx,
        y: ty,
        z: jz,
        scaleXZ: 1.38 + rand() * 0.88,
        scaleY: 0.86 + rand() * 0.74,
        yaw: rand() * Math.PI * 2,
        color: pickAmazonCanopyColor(jx, ty, jz, false),
      });
    }
  }

  // Pass 2: Heavy canopy sealing on all 38 Amazonian Hills & winding river corridors (~9,200 extra trees)
  for (let i = 0; i < 9200; i++) {
    let tx: number;
    let tz: number;
    if (i < 6400) {
      const hill = FOREST_HILLS[i % FOREST_HILLS.length];
      const ang = rand() * Math.PI * 2;
      const rr = Math.sqrt(rand()) * hill.r * 1.28;
      tx = hill.x + Math.cos(ang) * rr;
      tz = hill.z + Math.sin(ang) * rr;
    } else {
      const edgePt = sampleRiverEdgePoint(i, 1.18, 4.8);
      tx = edgePt.x;
      tz = edgePt.z;
    }
    const ty = isValidAmazonSpot(tx, tz, 60, 1.18);
    if (ty === null) continue;
    amazonUpperTrees.push({
      x: tx,
      y: ty,
      z: tz,
      scaleXZ: 1.34 + rand() * 0.86,
      scaleY: 0.86 + rand() * 0.72,
      yaw: rand() * Math.PI * 2,
      color: pickAmazonCanopyColor(tx, ty, tz, false),
    });
  }

  // HORIZON MACRO CANOPY CARPET: Ultra-lightweight 20-tri wide canopy mats eliminating bare ground up to ~5km!
  const amazonHorizonClusters: AmazonTreeSpec[] = [];
  const horizonStep = 92;
  for (
    let hx = FOREST_REGION.x - FOREST_REGION.rx * 1.15;
    hx <= FOREST_REGION.x + FOREST_REGION.rx * 1.15;
    hx += horizonStep
  ) {
    for (
      let hz = FOREST_REGION.z - FOREST_REGION.rz * 1.15;
      hz <= FOREST_REGION.z + FOREST_REGION.rz * 1.15;
      hz += horizonStep
    ) {
      const nx = (hx - FOREST_REGION.x) / (FOREST_REGION.rx * 1.16);
      const nz = (hz - FOREST_REGION.z) / (FOREST_REGION.rz * 1.16);
      if (nx * nx + nz * nz > 1.08) continue;
      const jx = hx + (rand() - 0.5) * horizonStep * 0.8;
      const jz = hz + (rand() - 0.5) * horizonStep * 0.8;
      const hy = isValidAmazonSpot(jx, jz, 68, 1.28);
      if (hy === null) continue;
      amazonHorizonClusters.push({
        x: jx,
        y: hy,
        z: jz,
        scaleXZ: 1.08 + rand() * 0.42,
        scaleY: 0.76 + rand() * 0.34,
        yaw: rand() * Math.PI * 2,
        color: pickAmazonCanopyColor(jx, hy, jz, true),
      });
    }
  }

  // LAYER 3B: DENSE MID-CANOPY SUB-TREES (~18,500 trees sealing slopes, valleys & under-canopy gaps!)
  const amazonMidTrees: AmazonTreeSpec[] = [];
  for (let i = 0; i < 29000 && amazonMidTrees.length < 18500; i++) {
    let mx: number;
    let mz: number;
    if (i < 6500) {
      const hill = FOREST_HILLS[i % FOREST_HILLS.length];
      const ang = rand() * Math.PI * 2;
      const rr = Math.sqrt(rand()) * hill.r * 1.3;
      mx = hill.x + Math.cos(ang) * rr;
      mz = hill.z + Math.sin(ang) * rr;
    } else if (i < 9500) {
      const edgePt = sampleRiverEdgePoint(i, 1.12, 3.4);
      mx = edgePt.x;
      mz = edgePt.z;
    } else {
      const ang = rand() * Math.PI * 2;
      const rr = Math.sqrt(rand());
      mx = FOREST_REGION.x + Math.cos(ang) * FOREST_REGION.rx * rr * 1.14;
      mz = FOREST_REGION.z + Math.sin(ang) * FOREST_REGION.rz * rr * 1.14;
    }
    const my = isValidAmazonSpot(mx, mz, 62, 1.13);
    if (my === null) continue;
    amazonMidTrees.push({
      x: mx,
      y: my,
      z: mz,
      scaleXZ: 1.18 + rand() * 0.86,
      scaleY: 0.76 + rand() * 0.62,
      yaw: rand() * Math.PI * 2,
      color: pickAmazonCanopyColor(mx, my, mz, true),
    });
  }

  // LAYER 4: EMERGENT COLOSSAL AMAZONIAN GIANTS — SAMAÚMAS (~1,420) & CASTANHEIRAS (~840)
  const samaumaPositions: Array<{ x: number; y: number; z: number; scaleXZ: number; scaleY: number; yaw: number; color: number }> = [];
  const castanheiraPositions: Array<{ x: number; y: number; z: number; scaleXZ: number; scaleY: number; yaw: number; color: number }> = [];
  const samaumaGreenPalette = [0x1c6628, 0x25742f, 0x2e8034, 0x175723, 0x3b8a36, 0x29702c];
  const samaumaWarmPalette = [0xc99626, 0xc97324, 0x9b5324, 0x628c32];
  const castanheiraGreenPalette = [0x164c24, 0x1e5c2b, 0x286a2e, 0x134220, 0x347530];
  const castanheiraWarmPalette = [0xba8822, 0xbe6822, 0x8d4523];

  for (let i = 0; i < 6500 && (samaumaPositions.length < 1420 || castanheiraPositions.length < 840); i++) {
    let gx: number;
    let gz: number;
    if (i < 1200) {
      const hill = FOREST_HILLS[i % FOREST_HILLS.length];
      const a = rand() * Math.PI * 2;
      const rr = (0.12 + rand() * 0.94) * hill.r;
      gx = hill.x + Math.cos(a) * rr;
      gz = hill.z + Math.sin(a) * rr;
    } else if (i < 1900) {
      const edgePt = sampleRiverEdgePoint(i, 1.32, 4.3);
      gx = edgePt.x;
      gz = edgePt.z;
    } else {
      const ang = rand() * Math.PI * 2;
      const rr = Math.sqrt(rand());
      gx = FOREST_REGION.x + Math.cos(ang) * FOREST_REGION.rx * rr * 1.12;
      gz = FOREST_REGION.z + Math.sin(ang) * FOREST_REGION.rz * rr * 1.12;
    }
    const gy = isValidAmazonSpot(gx, gz, 78, 1.30);
    if (gy === null || gy < 4.5 || gy > 205) continue;

    const useWarmGiant = rand() < 0.18;
    if (samaumaPositions.length < 1420 && (i % 5 !== 0 || castanheiraPositions.length >= 840)) {
      const sCol = useWarmGiant
        ? samaumaWarmPalette[samaumaPositions.length % samaumaWarmPalette.length]
        : samaumaGreenPalette[samaumaPositions.length % samaumaGreenPalette.length];
      samaumaPositions.push({
        x: gx,
        y: gy,
        z: gz,
        scaleXZ: 1.24 + rand() * 0.74,
        scaleY: 1.18 + rand() * 0.72,
        yaw: rand() * Math.PI * 2,
        color: sCol,
      });
    } else if (castanheiraPositions.length < 840) {
      const cCol = useWarmGiant
        ? castanheiraWarmPalette[castanheiraPositions.length % castanheiraWarmPalette.length]
        : castanheiraGreenPalette[castanheiraPositions.length % castanheiraGreenPalette.length];
      castanheiraPositions.push({
        x: gx,
        y: gy,
        z: gz,
        scaleXZ: 1.14 + rand() * 0.62,
        scaleY: 1.14 + rand() * 0.62,
        yaw: rand() * Math.PI * 2,
        color: cCol,
      });
    }
  }

  // HANGING VINES / CIPÓS (~2,400 GPU-swaying lianas draped from upper canopy & emergent giants)
  const hangingVinePositions: Array<{ x: number; y: number; z: number; scale: number; yaw: number; color: number }> = [];
  const vinePalette = [0x3b6326, 0x4b742c, 0x2d4e1f, 0x576d2b, 0x455825];
  for (let i = 0; i < amazonUpperTrees.length && hangingVinePositions.length < 1500; i += 24) {
    const t = amazonUpperTrees[i];
    const ang = rand() * Math.PI * 2;
    const rad = (2.8 + rand() * 4.6) * t.scaleXZ;
    hangingVinePositions.push({
      x: t.x + Math.cos(ang) * rad,
      y: t.y + (12.2 + rand() * 2.2) * t.scaleY,
      z: t.z + Math.sin(ang) * rad,
      scale: 0.72 + rand() * 0.56,
      yaw: rand() * Math.PI * 2,
      color: vinePalette[hangingVinePositions.length % vinePalette.length],
    });
  }
  for (let i = 0; i < samaumaPositions.length && hangingVinePositions.length < 2400; i++) {
    const s = samaumaPositions[i];
    const ang = rand() * Math.PI * 2;
    const rad = (5.2 + rand() * 5.8) * s.scaleXZ;
    hangingVinePositions.push({
      x: s.x + Math.cos(ang) * rad,
      y: s.y + (24.5 + rand() * 3.5) * s.scaleY,
      z: s.z + Math.sin(ang) * rad,
      scale: 1.05 + rand() * 0.65,
      yaw: rand() * Math.PI * 2,
      color: vinePalette[hangingVinePositions.length % vinePalette.length],
    });
  }

  // LAYER 2C: AMAZONIAN RAINFOREST PALMS — Açaí & Buriti (~3,400)
  const junglePalmPositions: Array<{ x: number; y: number; z: number; scale: number; yaw: number; tilt: number }> = [];
  for (let i = 0; i < 6200 && junglePalmPositions.length < 3400; i++) {
    let px: number;
    let pz: number;
    if (i < 1600) {
      const edgePt = sampleRiverEdgePoint(i, 1.08, 3.0);
      px = edgePt.x;
      pz = edgePt.z;
    } else {
      const ang = rand() * Math.PI * 2;
      const rr = Math.sqrt(rand());
      px = FOREST_REGION.x + Math.cos(ang) * FOREST_REGION.rx * rr * 1.1;
      pz = FOREST_REGION.z + Math.sin(ang) * FOREST_REGION.rz * rr * 1.1;
    }
    const py = isValidAmazonSpot(px, pz, 60, 1.06);
    if (py === null || py > 175) continue;
    junglePalmPositions.push({
      x: px,
      y: py,
      z: pz,
      scale: 0.88 + rand() * 0.66,
      yaw: rand() * Math.PI * 2,
      tilt: (rand() - 0.5) * 0.16,
    });
  }

  // LAYER 2B: WILD AMAZONIAN BANANA TREES / BANANEIRAS (~2,600)
  const bananaTreePositions: Array<{ x: number; y: number; z: number; scale: number; yaw: number }> = [];
  for (let i = 0; i < 5000 && bananaTreePositions.length < 2600; i++) {
    let bx: number;
    let bz: number;
    if (i < 1200) {
      const edgePt = sampleRiverEdgePoint(i, 1.06, 2.5);
      bx = edgePt.x;
      bz = edgePt.z;
    } else {
      const ang = rand() * Math.PI * 2;
      const rr = Math.sqrt(rand());
      bx = FOREST_REGION.x + Math.cos(ang) * FOREST_REGION.rx * rr * 1.1;
      bz = FOREST_REGION.z + Math.sin(ang) * FOREST_REGION.rz * rr * 1.1;
    }
    const by = isValidAmazonSpot(bx, bz, 60, 1.05);
    if (by === null || by > 168) continue;
    bananaTreePositions.push({
      x: bx,
      y: by,
      z: bz,
      scale: 0.85 + rand() * 0.62,
      yaw: rand() * Math.PI * 2,
    });
  }

  // LAYER 2A: DENSE BROADLEAF JUNGLE UNDERSTORY SHRUBS & PHILODENDRON THICKETS (~11,500)
  const bushPositions: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number; yaw: number; color: number }> = [];
  const bushPalette = [0x1b5724, 0x26692c, 0x317630, 0x164920, 0x3f7d31, 0x627c2b, 0x9b6e24];
  for (let i = 0; i < 19500 && bushPositions.length < 11500; i++) {
    let bx: number;
    let bz: number;
    if (i < 2600) {
      const edgePt = sampleRiverEdgePoint(i, 1.06, 2.5);
      bx = edgePt.x;
      bz = edgePt.z;
    } else if (i < 6600) {
      const hill = FOREST_HILLS[i % FOREST_HILLS.length];
      const ang = rand() * Math.PI * 2;
      const rr = Math.sqrt(rand()) * hill.r * 1.24;
      bx = hill.x + Math.cos(ang) * rr;
      bz = hill.z + Math.sin(ang) * rr;
    } else {
      const ang = rand() * Math.PI * 2;
      const rr = Math.sqrt(rand());
      bx = FOREST_REGION.x + Math.cos(ang) * FOREST_REGION.rx * rr * 1.12;
      bz = FOREST_REGION.z + Math.sin(ang) * FOREST_REGION.rz * rr * 1.12;
    }
    const by = isValidAmazonSpot(bx, bz, 60, 1.05);
    if (by === null || by > 196) continue;
    bushPositions.push({
      x: bx,
      y: by,
      z: bz,
      sx: 1.65 + rand() * 2.15,
      sy: 1.15 + rand() * 1.45,
      sz: 1.65 + rand() * 2.15,
      yaw: rand() * Math.PI * 2,
      color: rand() < 0.14 ? bushPalette[5 + Math.floor(rand() * 2)] : bushPalette[bushPositions.length % 5],
    });
  }

  // LAYER 1B: AMAZONIAN FERN CLUMPS (~7,800 — Distance-Culled + GPU Wind!)
  const fernPositions: Array<{ x: number; y: number; z: number; sx: number; sy: number; yaw: number; color: number }> = [];
  const fernPalette = [0x2a6e27, 0x357c2d, 0x205d22, 0x458b33, 0x2e752a, 0x548b32];
  for (let i = 0; i < 13500 && fernPositions.length < 7800; i++) {
    let fx: number;
    let fz: number;
    if (i < 2000) {
      const edgePt = sampleRiverEdgePoint(i, 1.05, 2.2);
      fx = edgePt.x;
      fz = edgePt.z;
    } else if (i < 5000) {
      const hill = FOREST_HILLS[i % FOREST_HILLS.length];
      const ang = rand() * Math.PI * 2;
      const rr = Math.sqrt(rand()) * hill.r * 1.2;
      fx = hill.x + Math.cos(ang) * rr;
      fz = hill.z + Math.sin(ang) * rr;
    } else {
      const ang = rand() * Math.PI * 2;
      const rr = Math.sqrt(rand());
      fx = FOREST_REGION.x + Math.cos(ang) * FOREST_REGION.rx * rr * 1.12;
      fz = FOREST_REGION.z + Math.sin(ang) * FOREST_REGION.rz * rr * 1.12;
    }
    const fy = isValidAmazonSpot(fx, fz, 58, 1.04);
    if (fy === null || fy > 194) continue;
    fernPositions.push({
      x: fx,
      y: fy,
      z: fz,
      sx: 0.96 + rand() * 1.32,
      sy: 0.86 + rand() * 1.12,
      yaw: rand() * Math.PI * 2,
      color: fernPalette[fernPositions.length % fernPalette.length],
    });
  }

  // LAYER 1A: LUSH FOREST GRASS TUFTS / RELVA (~7,800 — Distance-Culled + GPU Wind!)
  const grassTuftPositions: Array<{ x: number; y: number; z: number; sx: number; sy: number; yaw: number; color: number }> = [];
  const grassPalette = [0x3d7d2c, 0x4c8d32, 0x2f6925, 0x5c9a38, 0x6c8c30, 0x8c7b2c];
  for (let i = 0; i < 13500 && grassTuftPositions.length < 7800; i++) {
    let gx: number;
    let gz: number;
    if (i < 2000) {
      const edgePt = sampleRiverEdgePoint(i, 1.04, 2.5);
      gx = edgePt.x;
      gz = edgePt.z;
    } else if (i < 5000) {
      const hill = FOREST_HILLS[i % FOREST_HILLS.length];
      const ang = rand() * Math.PI * 2;
      const rr = Math.sqrt(rand()) * hill.r * 1.18;
      gx = hill.x + Math.cos(ang) * rr;
      gz = hill.z + Math.sin(ang) * rr;
    } else {
      const ang = rand() * Math.PI * 2;
      const rr = Math.sqrt(rand());
      gx = FOREST_REGION.x + Math.cos(ang) * FOREST_REGION.rx * rr * 1.12;
      gz = FOREST_REGION.z + Math.sin(ang) * FOREST_REGION.rz * rr * 1.12;
    }
    const gy = isValidAmazonSpot(gx, gz, 58, 1.04);
    if (gy === null || gy > 195) continue;
    grassTuftPositions.push({
      x: gx,
      y: gy,
      z: gz,
      sx: 0.96 + rand() * 1.24,
      sy: 0.84 + rand() * 1.08,
      yaw: rand() * Math.PI * 2,
      color: rand() < 0.14 ? grassPalette[4 + Math.floor(rand() * 2)] : grassPalette[grassTuftPositions.length % 4],
    });
  }

  // ORGANIC FOREST FLOOR DETAILS: FALLEN MOSSY LOGS (~600 — Distance-Culled!)
  const fallenLogPositions: Array<{ x: number; y: number; z: number; scale: number; yaw: number; pitch: number }> = [];
  for (let i = 0; i < 1400 && fallenLogPositions.length < 600; i++) {
    const ang = rand() * Math.PI * 2;
    const rr = Math.sqrt(rand());
    const lx = FOREST_REGION.x + Math.cos(ang) * FOREST_REGION.rx * rr * 1.08;
    const lz = FOREST_REGION.z + Math.sin(ang) * FOREST_REGION.rz * rr * 1.08;
    const ly = isValidAmazonSpot(lx, lz, 72);
    if (ly === null || ly > 180) continue;
    fallenLogPositions.push({
      x: lx,
      y: ly,
      z: lz,
      scale: 0.85 + rand() * 0.92,
      yaw: rand() * Math.PI * 2,
      pitch: (rand() - 0.5) * 0.16,
    });
  }

  // --- 7B. COLLECT LEANING COCONUT PALMS (+90% Expanded Costa do Sol South-East Beach + Boardwalk) ---
  const palmPositions: Array<{ x: number; y: number; z: number; scale: number; yaw: number }> = [
    ...boardwalkPalms,
  ];
  for (let i = 0; i < 1100 && palmPositions.length < 720; i++) {
    const ang = 0.58 + rand() * (1.46 - 0.58);
    const coastR = getIslandCoastRadius(ang);
    const rr = coastR - 26 - rand() * 1140;
    const px = Math.cos(ang) * rr;
    const pz = Math.sin(ang) * rr;
    if (Math.hypot(px - BEACH_PAD_POS.x, pz - BEACH_PAD_POS.z) < 34) continue;
    if (getHighwaySample(px, pz).dist < 20) continue;
    if (isNearBoardwalk(px, pz, 11)) continue;
    let blocked = false;
    for (const bp of BEACH_PIERS) {
      if (Math.hypot(px - bp.x1, pz - bp.z1) < 24) blocked = true;
    }
    for (const res of RESORT_HOTELS) {
      if (Math.hypot(px - res.x, pz - res.z) < 46) blocked = true;
    }
    if (blocked) continue;
    if (Math.hypot(px - LIGHTHOUSE_POS.x, pz - LIGHTHOUSE_POS.z) < 28) continue;
    const py = getTerrainHeight(px, pz);
    if (py < 0.75 || py > 10.5) continue;
    palmPositions.push({ x: px, y: py, z: pz, scale: 0.92 + rand() * 0.62, yaw: rand() * Math.PI * 2 });
  }

  // --- 7C. COLLECT LOW-POLY SAGUARO CACTI (+90% Giant Desert) ---
  const cactusPositions: Array<{ x: number; y: number; z: number; scale: number; yaw: number }> = [];
  for (let i = 0; i < 2500 && cactusPositions.length < 1150; i++) {
    const ang = rand() * Math.PI * 2;
    const rr = Math.sqrt(rand());
    const cx = DESERT_REGION.x + Math.cos(ang) * DESERT_REGION.rx * rr;
    const cz = DESERT_REGION.z + Math.sin(ang) * DESERT_REGION.rz * rr;
    const dist = Math.hypot(cx, cz);
    const polar = Math.atan2(cz, cx);
    if (dist > getIslandCoastRadius(polar) - 70) continue;
    if (getDesertWeight(cx, cz) < 0.35) continue;
    if (!isClearOfStructures(cx, cz)) continue;

    let onSteepWall = false;
    for (const m of DESERT_MESAS) {
      const md = Math.hypot((cx - m.x) / m.rx, (cz - m.z) / m.rz);
      if (md > 0.64 && md < 1.38) {
        onSteepWall = true;
        break;
      }
    }
    if (onSteepWall) continue;

    const cy = getTerrainHeight(cx, cz);
    if (cy < 4.5) continue;
    cactusPositions.push({ x: cx, y: cy, z: cz, scale: 0.85 + rand() * 0.68, yaw: rand() * Math.PI * 2 });
  }

  // --- 7D. COMPOSITE 3D VEGETATION GEOMETRIES (ULTRA-LEAN LOW-POLY FOR 60 FPS CLOSED CANOPY!) ---
  // Pine geometry (Park & Alpine Snow Cordillera only — optimized 5/6 radial segs)
  const trunkGeo = trackGeo(new THREE.CylinderGeometry(0.36, 0.62, 3.8, 5));
  trunkGeo.translate(0, 1.9, 0);
  const lowerCrownGeo = trackGeo(new THREE.ConeGeometry(3.25, 6.2, 6));
  lowerCrownGeo.translate(0, 5.5, 0);
  const upperCrownGeo = trackGeo(new THREE.ConeGeometry(2.25, 4.9, 6));
  upperCrownGeo.translate(0, 8.7, 0);

  // LAYER 3A GEOMETRY: Wide Interlocking Upper Amazonian Canopy Tree (~56-tri Trunk + ~100-tri 26m Wide Crown!)
  const amzTrunkParts: THREE.BufferGeometry[] = [];
  pushTransformedGeo(amzTrunkParts, new THREE.CylinderGeometry(0.48, 1.05, 16.0, 5), 0, 5.6, 0, 0, 0, 0, 1, 1, 1, 0x5c3e26);
  // 3 flared basal buttresses anchoring deep into steep hill slopes (-2.4m base)
  for (let b = 0; b < 3; b++) {
    const ba = (b / 3) * Math.PI * 2;
    pushTransformedGeo(
      amzTrunkParts,
      new THREE.BoxGeometry(0.45, 4.8, 2.05),
      Math.cos(ba) * 0.78,
      0.45,
      Math.sin(ba) * 0.78,
      0.32,
      ba + Math.PI * 0.5,
      0,
      1,
      1,
      1,
      0x472f1c
    );
  }
  const amazonTrunkGeo = mergeNormalizedGeos(amzTrunkParts, true)!;

  // 5-Lobe Broad Overlapping Umbrella Canopy (~26m diameter at 1.0x scale, 100 tris total!)
  const amzCanopyParts: THREE.BufferGeometry[] = [];
  pushTransformedGeo(amzCanopyParts, new THREE.IcosahedronGeometry(7.2, 0), 0, 15.6, 0, 0, 0.2, 0, 1.36, 0.58, 1.36, 0xffffff);
  pushTransformedGeo(amzCanopyParts, new THREE.IcosahedronGeometry(5.5, 0), 0.3, 18.2, -0.2, 0, 1.1, 0, 1.24, 0.52, 1.24, 0xf6fff0);
  const amzLobes: Array<[number, number, number, number, number]> = [
    [5.8, 14.0, 0.9, 5.6, 0xc8dec0],
    [-3.7, 14.2, 4.6, 5.5, 0xd0e6c8],
    [-2.4, 13.9, -5.2, 5.6, 0xc0d6b8],
  ];
  for (const [ox, oy, oz, r, col] of amzLobes) {
    pushTransformedGeo(amzCanopyParts, new THREE.IcosahedronGeometry(r, 0), ox, oy, oz, 0, ox * 0.4, 0, 1.32, 0.54, 1.32, col);
  }
  const amazonCanopyGeo = mergeNormalizedGeos(amzCanopyParts, true)!;

  // HORIZON MACRO CANOPY CARPET GEOMETRY (20 tris! Seamless green/ochre forest roof out to ~5km)
  const amzHorizonParts: THREE.BufferGeometry[] = [];
  pushTransformedGeo(amzHorizonParts, new THREE.IcosahedronGeometry(26.0, 0), 0, 11.4, 0, 0, 0.3, 0, 1.32, 0.34, 1.32, 0xe8f6df);
  const amazonHorizonGeo = mergeNormalizedGeos(amzHorizonParts, true)!;

  // LAYER 3B GEOMETRY: Mid-Canopy Sub-Tree (~80 tris total, sealing all gaps between shrubs and upper roof!)
  const amzMidTrunkParts: THREE.BufferGeometry[] = [];
  pushTransformedGeo(amzMidTrunkParts, new THREE.CylinderGeometry(0.32, 0.66, 9.8, 5), 0, 3.1, 0, 0, 0, 0, 1, 1, 1, 0x4f3520);
  const amazonMidTrunkGeo = mergeNormalizedGeos(amzMidTrunkParts, true)!;

  const amzMidCanopyParts: THREE.BufferGeometry[] = [];
  pushTransformedGeo(amzMidCanopyParts, new THREE.IcosahedronGeometry(5.2, 0), 0, 9.2, 0, 0, 0, 0, 1.34, 0.58, 1.34, 0xe8f5e2);
  pushTransformedGeo(amzMidCanopyParts, new THREE.IcosahedronGeometry(4.1, 0), 3.8, 8.2, 1.5, 0, 0.9, 0, 1.24, 0.54, 1.24, 0xc4dab9);
  pushTransformedGeo(amzMidCanopyParts, new THREE.IcosahedronGeometry(4.0, 0), -3.5, 8.4, -1.9, 0, 1.9, 0, 1.24, 0.54, 1.24, 0xbfd4b4);
  const amazonMidCanopyGeo = mergeNormalizedGeos(amzMidCanopyParts, true)!;

  // LAYER 4A GEOMETRY: Colossal Emergent Amazonian Samaúma (Lean low-poly ~352-tri 9-Lobe Umbrella!)
  const samaumaTrunkParts: THREE.BufferGeometry[] = [];
  pushTransformedGeo(samaumaTrunkParts, new THREE.CylinderGeometry(1.75, 3.25, 28.0, 7), 0, 13.0, 0, 0, 0, 0, 1, 1, 1, 0x6b472b);
  for (let b = 0; b < 6; b++) {
    const ba = (b / 6) * Math.PI * 2;
    pushTransformedGeo(
      samaumaTrunkParts,
      new THREE.BoxGeometry(1.05, 11.5, 5.2),
      Math.cos(ba) * 2.8,
      3.0,
      Math.sin(ba) * 2.8,
      0.34,
      ba + Math.PI * 0.5,
      0,
      1,
      1,
      1,
      0x54361e
    );
  }
  for (let b = 0; b < 6; b++) {
    const ba = (b / 6) * Math.PI * 2 + 0.25;
    pushTransformedGeo(
      samaumaTrunkParts,
      new THREE.CylinderGeometry(0.62, 1.15, 11.4, 5),
      Math.cos(ba) * 4.9,
      26.4,
      Math.sin(ba) * 4.9,
      Math.sin(ba) * 0.78,
      0,
      -Math.cos(ba) * 0.78,
      1,
      1,
      1,
      0x624026
    );
    const vineLen = 11.5 + (b % 3) * 3.8;
    const vineR = 6.2 + (b % 2) * 2.4;
    pushTransformedGeo(
      samaumaTrunkParts,
      new THREE.CylinderGeometry(0.16, 0.22, vineLen, 4),
      Math.cos(ba) * vineR,
      27.8 - vineLen * 0.5,
      Math.sin(ba) * vineR,
      0.04 * (b % 2 === 0 ? 1 : -1),
      0,
      0.04 * (b % 3 === 0 ? -1 : 1),
      1,
      1,
      1,
      b % 2 === 0 ? 0x385224 : 0x48642c
    );
  }
  const samaumaTrunkGeo = mergeNormalizedGeos(samaumaTrunkParts, true)!;

  // Massive 9-Lobe Multi-Layered Tropical Umbrella Canopy (~34m diameter span, 6x leaner!)
  const samaumaCanopyParts: THREE.BufferGeometry[] = [];
  pushTransformedGeo(samaumaCanopyParts, new THREE.IcosahedronGeometry(9.8, 1), 0, 32.8, 0, 0, 0, 0, 1.40, 0.56, 1.40, 0xffffff);
  pushTransformedGeo(samaumaCanopyParts, new THREE.IcosahedronGeometry(7.4, 0), 0.4, 36.0, -0.3, 0, 0.5, 0, 1.22, 0.50, 1.22, 0xf2ffe8);
  const canopyOffsets: Array<[number, number, number, number, number]> = [
    [9.4, 30.2, 2.8, 7.4, 0xd6ead0],
    [-9.2, 30.4, 3.4, 7.2, 0xdcefd6],
    [2.8, 30.0, -9.4, 7.5, 0xd0e4ca],
    [-3.8, 29.8, -8.8, 7.0, 0xcce0c6],
    [1.0, 30.2, 9.8, 7.3, 0xdef1d8],
    [7.6, 32.4, -6.2, 6.0, 0xe8f8e2],
    [-7.4, 32.2, -5.8, 5.8, 0xe4f5de],
  ];
  for (const [ox, oy, oz, rad, col] of canopyOffsets) {
    pushTransformedGeo(samaumaCanopyParts, new THREE.DodecahedronGeometry(rad, 0), ox, oy, oz, 0, ox * 0.3, 0, 1.24, 0.52, 1.24, col);
  }
  const samaumaCanopyGeo = mergeNormalizedGeos(samaumaCanopyParts, true)!;

  // LAYER 4B GEOMETRY: Columnar Castanheira-do-Pará / Angelim Emergent Giant (Low-poly 0-detail lobes!)
  const castTrunkParts: THREE.BufferGeometry[] = [];
  pushTransformedGeo(castTrunkParts, new THREE.CylinderGeometry(1.15, 2.05, 25.0, 6), 0, 11.8, 0, 0, 0, 0, 1, 1, 1, 0x5c3e27);
  for (let b = 0; b < 4; b++) {
    const ba = (b / 4) * Math.PI * 2 + 0.4;
    pushTransformedGeo(
      castTrunkParts,
      new THREE.CylinderGeometry(0.45, 0.82, 8.6, 4),
      Math.cos(ba) * 3.6,
      23.2,
      Math.sin(ba) * 3.6,
      Math.sin(ba) * 0.72,
      0,
      -Math.cos(ba) * 0.72,
      1,
      1,
      1,
      0x523620
    );
    pushTransformedGeo(
      castTrunkParts,
      new THREE.CylinderGeometry(0.12, 0.16, 10.5, 4),
      Math.cos(ba) * 5.2,
      19.2,
      Math.sin(ba) * 5.2,
      0.03,
      0,
      -0.03,
      1,
      1,
      1,
      0x3a5425
    );
  }
  const castanheiraTrunkGeo = mergeNormalizedGeos(castTrunkParts, true)!;

  const castCanopyParts: THREE.BufferGeometry[] = [];
  pushTransformedGeo(castCanopyParts, new THREE.DodecahedronGeometry(7.6, 0), 0, 27.6, 0, 0, 0, 0, 1.36, 0.58, 1.36, 0xf7fff2);
  pushTransformedGeo(castCanopyParts, new THREE.DodecahedronGeometry(5.9, 0), 6.2, 25.4, 2.0, 0, 0.6, 0, 1.22, 0.55, 1.22, 0xcde3c6);
  pushTransformedGeo(castCanopyParts, new THREE.DodecahedronGeometry(5.7, 0), -5.8, 25.6, 2.6, 0, 1.4, 0, 1.22, 0.55, 1.22, 0xd4ead0);
  pushTransformedGeo(castCanopyParts, new THREE.DodecahedronGeometry(6.0, 0), 1.4, 25.2, -6.2, 0, 2.1, 0, 1.22, 0.55, 1.22, 0xc6dcc0);
  pushTransformedGeo(castCanopyParts, new THREE.DodecahedronGeometry(5.5, 0), -2.4, 25.4, -5.4, 0, 2.8, 0, 1.18, 0.54, 1.18, 0xc2d8bc);
  const castanheiraCanopyGeo = mergeNormalizedGeos(castCanopyParts, true)!;

  // LAYER 2C GEOMETRY: Amazonian Rainforest Palm — Açaí / Buriti (1 merged vertex-colored draw call!)
  const jPalmParts: THREE.BufferGeometry[] = [];
  // Slender 3-segment gently curved palm stem (15m tall)
  pushTransformedGeo(jPalmParts, new THREE.CylinderGeometry(0.24, 0.36, 5.5, 5), 0, 2.5, 0, 0, 0, 0.05, 1, 1, 1, 0x6b4e34);
  pushTransformedGeo(jPalmParts, new THREE.CylinderGeometry(0.20, 0.25, 5.5, 5), -0.32, 7.8, 0, 0, 0, 0.09, 1, 1, 1, 0x74563a);
  pushTransformedGeo(jPalmParts, new THREE.CylinderGeometry(0.17, 0.21, 5.0, 5), -0.82, 12.8, 0, 0, 0, 0.06, 1, 1, 1, 0x4b6b2f);
  // Crown shaft + 8 arching feathered Açaí palm fronds radiating outward
  for (let f = 0; f < 8; f++) {
    const fa = (f / 8) * Math.PI * 2;
    const droop = f % 2 === 0 ? 0.36 : 0.62;
    const frondLen = f % 2 === 0 ? 4.4 : 3.9;
    // Inner frond rib
    const f1 = new THREE.BoxGeometry(0.88, 0.14, frondLen * 0.58);
    f1.translate(0, 0, frondLen * 0.29);
    pushTransformedGeo(jPalmParts, f1, -0.96, 15.1, 0, -0.18 + droop * 0.4, fa, 0, 1, 1, 1, 0x2c6e29);
    // Outer drooping frond tip
    const f2 = new THREE.BoxGeometry(0.62, 0.11, frondLen * 0.52);
    f2.translate(0, 0, frondLen * 0.26);
    const midR = frondLen * 0.54;
    pushTransformedGeo(
      jPalmParts,
      f2,
      -0.96 + Math.sin(fa) * midR,
      15.2 - droop * 0.45,
      Math.cos(fa) * midR,
      0.34 + droop * 0.5,
      fa,
      0,
      1,
      1,
      1,
      0x498f34
    );
  }
  const junglePalmGeo = mergeNormalizedGeos(jPalmParts, true)!;

  // LAYER 2B GEOMETRY: Wild Amazonian Banana Tree / Bananeira (Thick green pseudostem + 7 broad arching paddle leaves!)
  const bananaParts: THREE.BufferGeometry[] = [];
  pushTransformedGeo(bananaParts, new THREE.CylinderGeometry(0.32, 0.46, 3.6, 5), 0, 1.6, 0, 0, 0, 0, 1, 1, 1, 0x48622b);
  for (let l = 0; l < 7; l++) {
    const la = (l / 7) * Math.PI * 2 + (l % 2) * 0.18;
    const elev = 3.1 + (l % 3) * 0.35;
    const pitch1 = -0.35 + (l % 3) * 0.14;
    // Broad basal paddle section
    const b1 = new THREE.BoxGeometry(1.38, 0.12, 2.35);
    b1.translate(0, 0, 1.18);
    pushTransformedGeo(bananaParts, b1, 0, elev, 0, pitch1, la, 0, 1, 1, 1, 0x357828);
    // Arching drooping leaf tip
    const b2 = new THREE.BoxGeometry(1.12, 0.10, 2.1);
    b2.translate(0, 0, 1.05);
    const tipDist = Math.cos(pitch1) * 2.25;
    const tipY = elev - Math.sin(pitch1) * 2.25;
    pushTransformedGeo(
      bananaParts,
      b2,
      Math.sin(la) * tipDist,
      tipY,
      Math.cos(la) * tipDist,
      pitch1 + 0.62,
      la,
      0,
      1,
      1,
      1,
      0x589a34
    );
  }
  const bananaTreeGeo = mergeNormalizedGeos(bananaParts, true)!;

  // LAYER 2A GEOMETRY: Multi-Lobed Broadleaf Jungle Understory Shrub & Philodendron Thicket
  const shrubParts: THREE.BufferGeometry[] = [];
  pushTransformedGeo(shrubParts, new THREE.IcosahedronGeometry(1.65, 0), 0, 1.05, 0, 0, 0, 0, 1.25, 0.85, 1.25, 0xe8f5e2);
  pushTransformedGeo(shrubParts, new THREE.IcosahedronGeometry(1.25, 0), 1.1, 0.78, 0.55, 0, 0.8, 0, 1.18, 0.78, 1.18, 0xc8deb9);
  pushTransformedGeo(shrubParts, new THREE.IcosahedronGeometry(1.2, 0), -1.05, 0.82, -0.62, 0, 1.6, 0, 1.15, 0.76, 1.15, 0xc2d8b4);
  pushTransformedGeo(shrubParts, new THREE.IcosahedronGeometry(1.1, 0), -0.35, 0.72, 1.12, 0, 2.4, 0, 1.15, 0.72, 1.15, 0xd4ebd0);
  // 4 broad philodendron/heliconia leaves jutting out from the shrub
  for (let p = 0; p < 4; p++) {
    const pa = (p / 4) * Math.PI * 2 + 0.35;
    const leaf = new THREE.BoxGeometry(0.95, 0.1, 2.2);
    leaf.translate(0, 0, 1.1);
    pushTransformedGeo(shrubParts, leaf, 0, 0.95, 0, 0.25, pa, 0, 1, 1, 1, 0xf2ffe8);
  }
  const jungleShrubGeo = mergeNormalizedGeos(shrubParts, true)!;

  // LAYER 1B GEOMETRY: Tropical Fern & Tall Forest Grass Clump (7 arching fronds + 4 upright blades!)
  const fernParts: THREE.BufferGeometry[] = [];
  for (let f = 0; f < 7; f++) {
    const fa = (f / 7) * Math.PI * 2 + (f % 2) * 0.22;
    const len = 1.65 + (f % 3) * 0.32;
    const fBase = new THREE.BoxGeometry(0.62, 0.06, len * 0.55);
    fBase.translate(0, 0, len * 0.28);
    pushTransformedGeo(fernParts, fBase, 0, 0.25, 0, -0.45, fa, 0, 1, 1, 1, 0xb8d4b0);
    const fTip = new THREE.BoxGeometry(0.38, 0.05, len * 0.52);
    fTip.translate(0, 0, len * 0.26);
    const midR = Math.cos(0.45) * len * 0.52;
    const midY = 0.25 + Math.sin(0.45) * len * 0.52;
    pushTransformedGeo(
      fernParts,
      fTip,
      Math.sin(fa) * midR,
      midY,
      Math.cos(fa) * midR,
      0.26,
      fa,
      0,
      1,
      1,
      1,
      0xf2ffe8
    );
  }
  for (let g = 0; g < 4; g++) {
    const ga = (g / 4) * Math.PI * 2 + 0.5;
    const blade = new THREE.ConeGeometry(0.22, 1.85 + (g % 2) * 0.45, 3);
    blade.translate(0, 0.92, 0);
    pushTransformedGeo(fernParts, blade, Math.cos(ga) * 0.32, 0, Math.sin(ga) * 0.32, 0.16 * Math.sin(ga), ga, -0.16 * Math.cos(ga), 1, 1, 1, 0xe8fad8);
  }
  const fernClumpGeo = mergeNormalizedGeos(fernParts, true)!;

  // LAYER 1A GEOMETRY: Lush Forest Grass Tuft Clump (9 clustered blades pivoting at y=0 for GPU wind)
  const grassParts: THREE.BufferGeometry[] = [];
  for (let g = 0; g < 9; g++) {
    const ga = (g / 9) * Math.PI * 2 + (g % 2) * 0.25;
    const rad = g < 3 ? 0.16 : 0.42 + (g % 3) * 0.14;
    const bladeH = 1.25 + (g % 3) * 0.38;
    const tilt = g < 3 ? 0.14 : 0.34 + (g % 2) * 0.16;
    const blade = new THREE.ConeGeometry(0.16, bladeH, 3);
    blade.translate(0, bladeH * 0.5, 0);
    pushTransformedGeo(
      grassParts,
      blade,
      Math.cos(ga) * rad,
      0,
      Math.sin(ga) * rad,
      tilt * Math.sin(ga),
      ga,
      -tilt * Math.cos(ga),
      1,
      1,
      1,
      g < 3 ? 0xf6ffe8 : 0xc4e0b4
    );
  }
  const grassTuftGeo = mergeNormalizedGeos(grassParts, true)!;

  // HANGING VINES / CIPÓS GEOMETRY: Top pivot at y = 0 hanging downward to -10.8m for GPU pendulum sway
  const vineParts: THREE.BufferGeometry[] = [];
  pushTransformedGeo(vineParts, new THREE.CylinderGeometry(0.11, 0.065, 10.6, 4), 0, -5.3, 0, 0.03, 0, -0.02, 1, 1, 1, 0xb8cf9e);
  pushTransformedGeo(vineParts, new THREE.CylinderGeometry(0.08, 0.045, 8.2, 4), 0.28, -4.1, 0.18, -0.04, 0.8, 0.05, 1, 1, 1, 0xd4e8be);
  pushTransformedGeo(vineParts, new THREE.CylinderGeometry(0.07, 0.04, 6.4, 4), -0.24, -3.2, -0.15, 0.05, 1.9, -0.04, 1, 1, 1, 0x9eb886);
  for (let lv = 0; lv < 4; lv++) {
    const ly = -2.2 - lv * 2.1;
    const la = lv * 1.65;
    pushTransformedGeo(
      vineParts,
      new THREE.IcosahedronGeometry(0.32, 0),
      Math.cos(la) * 0.24,
      ly,
      Math.sin(la) * 0.24,
      0,
      la,
      0,
      1.3,
      0.7,
      0.9,
      0xe6f8d4
    );
  }
  const hangingVineGeo = mergeNormalizedGeos(vineParts, true)!;

  // ORGANIC DETAIL GEOMETRY: Fallen Mossy Amazonian Trunk Log
  const logParts: THREE.BufferGeometry[] = [];
  pushTransformedGeo(logParts, new THREE.CylinderGeometry(0.58, 0.78, 8.6, 6), 0, 0.48, 0, 0, 0, Math.PI * 0.5, 1, 1, 1, 0x4b331e);
  pushTransformedGeo(logParts, new THREE.CylinderGeometry(0.32, 0.45, 2.2, 5), 2.1, 0.75, 0.65, 0.4, 0.5, 0.9, 1, 1, 1, 0x3e2a18);
  // Lush green moss cushions growing across the damp fallen trunk
  pushTransformedGeo(logParts, new THREE.IcosahedronGeometry(0.72, 0), -1.4, 0.92, 0.08, 0, 0.4, 0, 1.9, 0.42, 0.92, 0x2d6625);
  pushTransformedGeo(logParts, new THREE.IcosahedronGeometry(0.65, 0), 1.2, 0.88, -0.06, 0, 1.2, 0, 1.65, 0.38, 0.88, 0x3a7a2c);
  const fallenLogGeo = mergeNormalizedGeos(logParts, true)!;

  // ORGANIC DETAIL GEOMETRY: Moss-Capped Amazonian Granite Boulder
  const mossyBoulderParts: THREE.BufferGeometry[] = [];
  pushTransformedGeo(mossyBoulderParts, new THREE.DodecahedronGeometry(2.6, 0), 0, 0.2, 0, 0, 0, 0, 1.0, 0.78, 1.0, 0x4b5657);
  pushTransformedGeo(mossyBoulderParts, new THREE.DodecahedronGeometry(2.15, 0), 0.15, 1.15, -0.1, 0, 0.7, 0, 1.05, 0.42, 1.02, 0x295e25);
  const mossyBoulderGeo = mergeNormalizedGeos(mossyBoulderParts, true)!;

  const palmTrunkGeo = trackGeo(new THREE.CylinderGeometry(0.24, 0.44, 8.6, 6));
  palmTrunkGeo.translate(0, 4.3, 0);
  palmTrunkGeo.rotateZ(0.14);
  const palmFrondGeo = trackGeo(new THREE.BoxGeometry(0.95, 0.18, 4.4));
  palmFrondGeo.translate(0, 0, 2.1);

  const cTrunkGeo = trackGeo(new THREE.CylinderGeometry(0.45, 0.52, 5.2, 6));
  cTrunkGeo.translate(0, 2.6, 0);
  const cArmLGeo = trackGeo(new THREE.CylinderGeometry(0.32, 0.36, 2.2, 6));
  cArmLGeo.translate(-0.95, 3.3, 0);
  const cArmRGeo = trackGeo(new THREE.CylinderGeometry(0.32, 0.36, 1.9, 6));
  cArmRGeo.translate(0.95, 2.6, 0);
  const cJointGeo = trackGeo(new THREE.BoxGeometry(2.1, 0.52, 0.52));
  cJointGeo.translate(0, 2.25, 0);

  const cactusParts: THREE.BufferGeometry[] = [];
  pushTransformedGeo(cactusParts, cTrunkGeo.clone(), 0, 0, 0);
  pushTransformedGeo(cactusParts, cArmLGeo.clone(), 0, 0, 0);
  pushTransformedGeo(cactusParts, cArmRGeo.clone(), 0, 0, 0);
  pushTransformedGeo(cactusParts, cJointGeo.clone(), 0, 0, 0);
  const cactusMergedGeo = mergeNormalizedGeos(cactusParts, false)!;

  // Shared GPU Wind Sway Uniforms (zero CPU loops!)
  const amazonWindUniforms = {
    uWindTime: { value: 0 },
    uWindStrength: { value: 1.0 },
  };

  const trunkMat = trackMat(new THREE.MeshLambertMaterial({ color: 0x5c3a1d }));
  const vertexColorSolidMat = trackMat(
    new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true, flatShading: true })
  );
  const foliageMat = trackMat(new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }));
  const rwFoliageMat = trackMat(
    new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true, flatShading: true })
  );
  rwFoliageMat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = amazonWindUniforms.uWindTime;
    shader.uniforms.uWindStrength = amazonWindUniforms.uWindStrength;
    shader.vertexShader =
      `uniform float uWindTime;\nuniform float uWindStrength;\n` +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec3 instOrg = vec3(0.0);
        #ifdef USE_INSTANCING
          instOrg = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        #endif
        float canopyW = smoothstep(0.35, 16.0, transformed.y);
        float cPh = instOrg.x * 0.045 + instOrg.z * 0.037 + transformed.x * 0.14;
        transformed.x += sin(uWindTime * 1.45 + cPh) * (0.24 * uWindStrength * canopyW);
        transformed.z += cos(uWindTime * 1.18 + cPh * 1.17) * (0.19 * uWindStrength * canopyW);`
      );
  };
  rwFoliageMat.customProgramCacheKey = () => 'amazon-canopy-wind';

  const grassWindMat = trackMat(
    new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true, flatShading: true })
  );
  grassWindMat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = amazonWindUniforms.uWindTime;
    shader.uniforms.uWindStrength = amazonWindUniforms.uWindStrength;
    shader.vertexShader =
      `uniform float uWindTime;\nuniform float uWindStrength;\n` +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec3 instOrg = vec3(0.0);
        #ifdef USE_INSTANCING
          instOrg = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        #endif
        float bladeW = clamp(transformed.y * 0.65, 0.0, 1.3);
        float gust = sin(uWindTime * 2.1 + instOrg.x * 0.075 + instOrg.z * 0.062)
          + 0.45 * cos(uWindTime * 3.4 + instOrg.z * 0.14 + transformed.x * 0.8);
        transformed.x += gust * 0.16 * uWindStrength * bladeW;
        transformed.z += sin(uWindTime * 1.8 + instOrg.z * 0.085) * 0.12 * uWindStrength * bladeW;`
      );
  };
  grassWindMat.customProgramCacheKey = () => 'amazon-grass-wind';

  const vineWindMat = trackMat(
    new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true, flatShading: true })
  );
  vineWindMat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = amazonWindUniforms.uWindTime;
    shader.uniforms.uWindStrength = amazonWindUniforms.uWindStrength;
    shader.vertexShader =
      `uniform float uWindTime;\nuniform float uWindStrength;\n` +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec3 instOrg = vec3(0.0);
        #ifdef USE_INSTANCING
          instOrg = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        #endif
        float hangW = clamp(-transformed.y / 10.6, 0.0, 1.0);
        float vPh = instOrg.x * 0.06 + instOrg.z * 0.05;
        transformed.x += sin(uWindTime * 1.35 + vPh - transformed.y * 0.22) * (0.42 * uWindStrength * hangW);
        transformed.z += cos(uWindTime * 1.08 + vPh * 1.2 - transformed.y * 0.18) * (0.32 * uWindStrength * hangW);`
      );
  };
  vineWindMat.customProgramCacheKey = () => 'amazon-vine-wind';

  const palmTrunkMat = trackMat(new THREE.MeshLambertMaterial({ color: 0x855a36 }));
  const palmFrondMat = trackMat(new THREE.MeshLambertMaterial({ color: 0x3b8c3e, flatShading: true }));
  const cactusMat = trackMat(new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }));

  const treePalettePark = [0x2f823d, 0x3b9444, 0x246f45, 0x45963e];
  const treePaletteForest = [0x1a4d2c, 0x205c33, 0x154225, 0x296938];
  const treePaletteSnowPine = [0x1a423b, 0x1e4c44, 0x153730, 0x23544b];
  const cactusPalette = [0x367538, 0x41823e, 0x2f6934, 0x4b8742];

  const frondDummy = new THREE.Object3D();
  const vegRootGroup = new THREE.Group();
  vegRootGroup.name = 'ContinentalInstancedVegetation';

  const sectorKey = (x: number, z: number): string => {
    const sx = Math.max(0, Math.min(7, Math.floor((x + 16600) / 4150)));
    const sz = Math.max(0, Math.min(7, Math.floor((z + 16600) / 4150)));
    return `${sx}_${sz}`;
  };

  // Dedicated Amazonian Forest spatial grid partitioners (12x12 canopy/detail chunks & 8x8 emergents/horizon for 60 FPS streaming!)
  const amazonMinX = FOREST_REGION.x - FOREST_REGION.rx * 1.18;
  const amazonSpanX = FOREST_REGION.rx * 2.36;
  const amazonMinZ = FOREST_REGION.z - FOREST_REGION.rz * 1.18;
  const amazonSpanZ = FOREST_REGION.rz * 2.36;
  const amazonSectorKey8 = (x: number, z: number): string => {
    const sx = Math.max(0, Math.min(7, Math.floor(((x - amazonMinX) / amazonSpanX) * 8)));
    const sz = Math.max(0, Math.min(7, Math.floor(((z - amazonMinZ) / amazonSpanZ) * 8)));
    return `${sx}_${sz}`;
  };
  const amazonSectorKey12 = (x: number, z: number): string => {
    const sx = Math.max(0, Math.min(11, Math.floor(((x - amazonMinX) / amazonSpanX) * 12)));
    const sz = Math.max(0, Math.min(11, Math.floor(((z - amazonMinZ) / amazonSpanZ) * 12)));
    return `${sx}_${sz}`;
  };

  // 1A. Pines (8x8 Distance + Frustum-Culled Sectors: Grand Park, Alpine Snow Cordillera & Non-Amazon Hillsides)
  const pineSectors = new Map<string, typeof treePositions>();
  for (const t of treePositions) {
    const k = sectorKey(t.x, t.z);
    let arr = pineSectors.get(k);
    if (!arr) {
      arr = [];
      pineSectors.set(k, arr);
    }
    arr.push(t);
  }
  pineSectors.forEach((list) => {
    const n = list.length;
    const tInst = new THREE.InstancedMesh(trunkGeo, trunkMat, n);
    const lInst = new THREE.InstancedMesh(lowerCrownGeo, foliageMat, n);
    const uInst = new THREE.InstancedMesh(upperCrownGeo, foliageMat, n);
    const secGroup = new THREE.Group();
    const box = new THREE.Box3();
    for (let i = 0; i < n; i++) {
      const t = list[i];
      const yaw = rand() * Math.PI * 2;
      dummy.position.set(t.x, t.y - 0.45, t.z);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.setScalar(t.scale);
      dummy.updateMatrix();
      tInst.setMatrixAt(i, dummy.matrix);
      lInst.setMatrixAt(i, dummy.matrix);
      uInst.setMatrixAt(i, dummy.matrix);
      box.expandByPoint(dummy.position);

      let lowerColor: number;
      let upperColor: number;
      if (t.biome === 'snow') {
        lowerColor = treePaletteSnowPine[i % treePaletteSnowPine.length];
        upperColor = i % 3 === 0 ? 0xcfdbe8 : 0xdce6f0;
      } else {
        const palette = t.biome === 'park' ? treePalettePark : treePaletteForest;
        lowerColor = palette[i % palette.length];
        instColor.setHex(lowerColor).offsetHSL(0, 0.02, 0.035);
        upperColor = instColor.getHex();
      }
      instColor.setHex(lowerColor);
      lInst.setColorAt(i, instColor);
      instColor.setHex(upperColor);
      uInst.setColorAt(i, instColor);
    }
    for (const im of [tInst, lInst, uInst]) {
      im.castShadow = false;
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.computeBoundingSphere();
      im.frustumCulled = true;
    }
    secGroup.add(tInst, lInst, uInst);
    vegRootGroup.add(secGroup);
    const sph = new THREE.Sphere();
    box.getBoundingSphere(sph);
    sph.radius += 26;
    spatialLOD.addFoliageChunk(sph, secGroup, 2650, 1750);
  });

  // 1B. Continental Broadleaf Groves (Outside Amazon — lush closed crowns across green hills & meadows!)
  if (continentBroadleafTrees.length > 0) {
    const contSectors = new Map<string, typeof continentBroadleafTrees>();
    for (const t of continentBroadleafTrees) {
      const k = sectorKey(t.x, t.z);
      let arr = contSectors.get(k);
      if (!arr) {
        arr = [];
        contSectors.set(k, arr);
      }
      arr.push(t);
    }
    contSectors.forEach((list) => {
      const n = list.length;
      const tInst = new THREE.InstancedMesh(amazonTrunkGeo, vertexColorSolidMat, n);
      const cInst = new THREE.InstancedMesh(amazonCanopyGeo, rwFoliageMat, n);
      const secGroup = new THREE.Group();
      const box = new THREE.Box3();
      for (let i = 0; i < n; i++) {
        const t = list[i];
        dummy.position.set(t.x, t.y - 1.0, t.z);
        dummy.rotation.set(0, t.yaw, 0);
        dummy.scale.set(t.scaleXZ, t.scaleY, t.scaleXZ);
        dummy.updateMatrix();
        tInst.setMatrixAt(i, dummy.matrix);
        cInst.setMatrixAt(i, dummy.matrix);
        box.expandByPoint(dummy.position);
        instColor.setHex(t.color);
        cInst.setColorAt(i, instColor);
      }
      for (const im of [tInst, cInst]) {
        im.castShadow = false;
        im.instanceMatrix.needsUpdate = true;
        if (im.instanceColor) im.instanceColor.needsUpdate = true;
        im.computeBoundingSphere();
        im.frustumCulled = true;
        secGroup.add(im);
      }
      vegRootGroup.add(secGroup);
      const sph = new THREE.Sphere();
      box.getBoundingSphere(sph);
      sph.radius += 32;
      spatialLOD.addFoliageChunk(sph, secGroup, 2700, 1800);
    });
  }

  // 1C. Main Airbase Perimeter Dense Forest Grove & Understory Shrubs (tightly wrapping the fence)
  if (airbaseBroadleafTrees.length > 0) {
    const n = airbaseBroadleafTrees.length;
    const tInst = new THREE.InstancedMesh(amazonTrunkGeo, vertexColorSolidMat, n);
    const cInst = new THREE.InstancedMesh(amazonCanopyGeo, rwFoliageMat, n);
    const abGroup = new THREE.Group();
    const box = new THREE.Box3();
    for (let i = 0; i < n; i++) {
      const t = airbaseBroadleafTrees[i];
      dummy.position.set(t.x, t.y - 0.9, t.z);
      dummy.rotation.set(0, t.yaw, 0);
      dummy.scale.set(t.scaleXZ, t.scaleY, t.scaleXZ);
      dummy.updateMatrix();
      tInst.setMatrixAt(i, dummy.matrix);
      cInst.setMatrixAt(i, dummy.matrix);
      box.expandByPoint(dummy.position);
      instColor.setHex(t.color);
      cInst.setColorAt(i, instColor);
    }
    for (const im of [tInst, cInst]) {
      im.castShadow = false;
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.computeBoundingSphere();
      im.frustumCulled = true;
      abGroup.add(im);
    }
    vegRootGroup.add(abGroup);
    const sph = new THREE.Sphere();
    box.getBoundingSphere(sph);
    sph.radius += 34;
    spatialLOD.addFoliageChunk(sph, abGroup, 2850, 1950);
  }
  if (airbasePerimeterPines.length > 0) {
    const n = airbasePerimeterPines.length;
    const tInst = new THREE.InstancedMesh(trunkGeo, trunkMat, n);
    const lInst = new THREE.InstancedMesh(lowerCrownGeo, foliageMat, n);
    const uInst = new THREE.InstancedMesh(upperCrownGeo, foliageMat, n);
    const abPineGroup = new THREE.Group();
    const box = new THREE.Box3();
    for (let i = 0; i < n; i++) {
      const t = airbasePerimeterPines[i];
      dummy.position.set(t.x, t.y - 0.45, t.z);
      dummy.rotation.set(0, rand() * Math.PI * 2, 0);
      dummy.scale.setScalar(t.scale);
      dummy.updateMatrix();
      tInst.setMatrixAt(i, dummy.matrix);
      lInst.setMatrixAt(i, dummy.matrix);
      uInst.setMatrixAt(i, dummy.matrix);
      box.expandByPoint(dummy.position);
      const col = treePalettePark[i % treePalettePark.length];
      instColor.setHex(col);
      lInst.setColorAt(i, instColor);
      instColor.offsetHSL(0, 0.02, 0.04);
      uInst.setColorAt(i, instColor);
    }
    for (const im of [tInst, lInst, uInst]) {
      im.castShadow = false;
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.computeBoundingSphere();
      im.frustumCulled = true;
      abPineGroup.add(im);
    }
    vegRootGroup.add(abPineGroup);
    const sph = new THREE.Sphere();
    box.getBoundingSphere(sph);
    sph.radius += 28;
    spatialLOD.addFoliageChunk(sph, abPineGroup, 2850, 1950);
  }
  if (airbasePerimeterBushes.length > 0) {
    const n = airbasePerimeterBushes.length;
    const bInst = new THREE.InstancedMesh(jungleShrubGeo, rwFoliageMat, n);
    const box = new THREE.Box3();
    for (let i = 0; i < n; i++) {
      const b = airbasePerimeterBushes[i];
      dummy.position.set(b.x, b.y - 0.35, b.z);
      dummy.rotation.set(0, b.yaw, 0);
      dummy.scale.set(b.sx, b.sy, b.sz);
      dummy.updateMatrix();
      bInst.setMatrixAt(i, dummy.matrix);
      box.expandByPoint(dummy.position);
      instColor.setHex(b.color);
      bInst.setColorAt(i, instColor);
    }
    bInst.castShadow = false;
    bInst.instanceMatrix.needsUpdate = true;
    if (bInst.instanceColor) bInst.instanceColor.needsUpdate = true;
    bInst.computeBoundingSphere();
    bInst.frustumCulled = true;
    vegRootGroup.add(bInst);
    const sph = new THREE.Sphere();
    box.getBoundingSphere(sph);
    sph.radius += 18;
    spatialLOD.addDetailLayer(bInst, sph, 960, 640);
  }

  // 2A. AMAZON LAYER 3A: Closed Multi-Shade Upper Canopy (12x12 Distance + Frustum-Culled Sectors out to ~3.1km!)
  const amzUpperSectors = new Map<string, AmazonTreeSpec[]>();
  for (const t of amazonUpperTrees) {
    const k = amazonSectorKey12(t.x, t.z);
    let arr = amzUpperSectors.get(k);
    if (!arr) {
      arr = [];
      amzUpperSectors.set(k, arr);
    }
    arr.push(t);
  }
  amzUpperSectors.forEach((list) => {
    const n = list.length;
    const tInst = new THREE.InstancedMesh(amazonTrunkGeo, vertexColorSolidMat, n);
    const cInst = new THREE.InstancedMesh(amazonCanopyGeo, rwFoliageMat, n);
    const secGroup = new THREE.Group();
    const box = new THREE.Box3();
    for (let i = 0; i < n; i++) {
      const t = list[i];
      dummy.position.set(t.x, t.y - 1.0, t.z);
      dummy.rotation.set(0, t.yaw, 0);
      dummy.scale.set(t.scaleXZ, t.scaleY, t.scaleXZ);
      dummy.updateMatrix();
      tInst.setMatrixAt(i, dummy.matrix);
      cInst.setMatrixAt(i, dummy.matrix);
      box.expandByPoint(dummy.position);
      instColor.setHex(t.color);
      cInst.setColorAt(i, instColor);
    }
    for (const im of [tInst, cInst]) {
      im.castShadow = false;
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.computeBoundingSphere();
      im.frustumCulled = true;
      secGroup.add(im);
    }
    vegRootGroup.add(secGroup);
    const sph = new THREE.Sphere();
    box.getBoundingSphere(sph);
    sph.radius += 42;
    spatialLOD.addFoliageChunk(sph, secGroup, 2850, 1900);
  });

  // 2A-HORIZON: Far-Horizon Macro Canopy Carpet (8x8 Sectors, 20 tris/instance, solid canopy to ~5.5km!)
  const amzHorizonSectors = new Map<string, AmazonTreeSpec[]>();
  for (const h of amazonHorizonClusters) {
    const k = amazonSectorKey8(h.x, h.z);
    let arr = amzHorizonSectors.get(k);
    if (!arr) {
      arr = [];
      amzHorizonSectors.set(k, arr);
    }
    arr.push(h);
  }
  amzHorizonSectors.forEach((list) => {
    const n = list.length;
    const hInst = new THREE.InstancedMesh(amazonHorizonGeo, vertexColorSolidMat, n);
    const box = new THREE.Box3();
    for (let i = 0; i < n; i++) {
      const h = list[i];
      dummy.position.set(h.x, h.y - 0.8, h.z);
      dummy.rotation.set(0, h.yaw, 0);
      dummy.scale.set(h.scaleXZ, h.scaleY, h.scaleXZ);
      dummy.updateMatrix();
      hInst.setMatrixAt(i, dummy.matrix);
      box.expandByPoint(dummy.position);
      instColor.setHex(h.color);
      hInst.setColorAt(i, instColor);
    }
    hInst.castShadow = false;
    hInst.instanceMatrix.needsUpdate = true;
    if (hInst.instanceColor) hInst.instanceColor.needsUpdate = true;
    hInst.computeBoundingSphere();
    hInst.frustumCulled = true;
    vegRootGroup.add(hInst);
    const sph = new THREE.Sphere();
    box.getBoundingSphere(sph);
    sph.radius += 60;
    spatialLOD.addFoliageChunk(sph, hInst, 4800, 3200);
  });

  // 2B. AMAZON LAYER 3B: Mid-Canopy Sub-Tree Layer (12x12 Distance + Frustum-Culled Sectors)
  const amzMidSectors = new Map<string, AmazonTreeSpec[]>();
  for (const t of amazonMidTrees) {
    const k = amazonSectorKey12(t.x, t.z);
    let arr = amzMidSectors.get(k);
    if (!arr) {
      arr = [];
      amzMidSectors.set(k, arr);
    }
    arr.push(t);
  }
  amzMidSectors.forEach((list) => {
    const n = list.length;
    const tInst = new THREE.InstancedMesh(amazonMidTrunkGeo, vertexColorSolidMat, n);
    const cInst = new THREE.InstancedMesh(amazonMidCanopyGeo, rwFoliageMat, n);
    const secGroup = new THREE.Group();
    const box = new THREE.Box3();
    for (let i = 0; i < n; i++) {
      const t = list[i];
      dummy.position.set(t.x, t.y - 0.85, t.z);
      dummy.rotation.set(0, t.yaw, 0);
      dummy.scale.set(t.scaleXZ, t.scaleY, t.scaleXZ);
      dummy.updateMatrix();
      tInst.setMatrixAt(i, dummy.matrix);
      cInst.setMatrixAt(i, dummy.matrix);
      box.expandByPoint(dummy.position);
      instColor.setHex(t.color);
      cInst.setColorAt(i, instColor);
    }
    for (const im of [tInst, cInst]) {
      im.castShadow = false;
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.computeBoundingSphere();
      im.frustumCulled = true;
      secGroup.add(im);
    }
    vegRootGroup.add(secGroup);
    const sph = new THREE.Sphere();
    box.getBoundingSphere(sph);
    sph.radius += 28;
    spatialLOD.addFoliageChunk(sph, secGroup, 1950, 1300);
  });

  // 3A. AMAZON LAYER 4A: Colossal Emergent Samaúma Giants with Buttress Roots & Hanging Lianas (8x8 Sectors!)
  const samaumaSectors = new Map<string, typeof samaumaPositions>();
  for (const s of samaumaPositions) {
    const k = amazonSectorKey8(s.x, s.z);
    let arr = samaumaSectors.get(k);
    if (!arr) {
      arr = [];
      samaumaSectors.set(k, arr);
    }
    arr.push(s);
  }
  samaumaSectors.forEach((list) => {
    const n = list.length;
    const tInst = new THREE.InstancedMesh(samaumaTrunkGeo, vertexColorSolidMat, n);
    const cInst = new THREE.InstancedMesh(samaumaCanopyGeo, rwFoliageMat, n);
    const g = new THREE.Group();
    const box = new THREE.Box3();
    for (let i = 0; i < n; i++) {
      const s = list[i];
      dummy.position.set(s.x, s.y - 1.4, s.z);
      dummy.rotation.set(0, s.yaw, 0);
      dummy.scale.set(s.scaleXZ, s.scaleY, s.scaleXZ);
      dummy.updateMatrix();
      tInst.setMatrixAt(i, dummy.matrix);
      cInst.setMatrixAt(i, dummy.matrix);
      box.expandByPoint(dummy.position);
      instColor.setHex(s.color);
      cInst.setColorAt(i, instColor);
    }
    for (const im of [tInst, cInst]) {
      im.castShadow = false;
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.computeBoundingSphere();
      im.frustumCulled = true;
      g.add(im);
    }
    vegRootGroup.add(g);
    const sph = new THREE.Sphere();
    box.getBoundingSphere(sph);
    sph.radius += 72;
    spatialLOD.addFoliageChunk(sph, g, 3400, 2300);
  });

  // 3B. AMAZON LAYER 4B: Emergent Castanheira-do-Pará / Angelim Hardwood Giants (8x8 Sectors!)
  const castSectors = new Map<string, typeof castanheiraPositions>();
  for (const c of castanheiraPositions) {
    const k = amazonSectorKey8(c.x, c.z);
    let arr = castSectors.get(k);
    if (!arr) {
      arr = [];
      castSectors.set(k, arr);
    }
    arr.push(c);
  }
  castSectors.forEach((list) => {
    const n = list.length;
    const tInst = new THREE.InstancedMesh(castanheiraTrunkGeo, vertexColorSolidMat, n);
    const cInst = new THREE.InstancedMesh(castanheiraCanopyGeo, rwFoliageMat, n);
    const grp = new THREE.Group();
    const box = new THREE.Box3();
    for (let i = 0; i < n; i++) {
      const g = list[i];
      dummy.position.set(g.x, g.y - 1.0, g.z);
      dummy.rotation.set(0, g.yaw, 0);
      dummy.scale.set(g.scaleXZ, g.scaleY, g.scaleXZ);
      dummy.updateMatrix();
      tInst.setMatrixAt(i, dummy.matrix);
      cInst.setMatrixAt(i, dummy.matrix);
      box.expandByPoint(dummy.position);
      instColor.setHex(g.color);
      cInst.setColorAt(i, instColor);
    }
    for (const im of [tInst, cInst]) {
      im.castShadow = false;
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.computeBoundingSphere();
      im.frustumCulled = true;
      grp.add(im);
    }
    vegRootGroup.add(grp);
    const sph = new THREE.Sphere();
    box.getBoundingSphere(sph);
    sph.radius += 60;
    spatialLOD.addFoliageChunk(sph, grp, 3200, 2150);
  });

  // Build spatial collision descriptors ONLY for emergent giants & landmark tall trees (keeps 60 FPS collision fast!)
  const treeColliders: TreeCollider[] = [];
  for (let i = 0; i < samaumaPositions.length; i++) {
    const s = samaumaPositions[i];
    treeColliders.push({
      x: s.x,
      z: s.z,
      baseY: s.y - 1.4,
      canopyBaseY: s.y - 1.4 + 26.0 * s.scaleY,
      topY: s.y - 1.4 + 39.2 * s.scaleY,
      trunkRadius: 2.35 * s.scaleXZ,
      canopyRadius: 11.4 * s.scaleXZ,
    });
  }
  for (let i = 0; i < castanheiraPositions.length; i++) {
    const c = castanheiraPositions[i];
    treeColliders.push({
      x: c.x,
      z: c.z,
      baseY: c.y - 1.0,
      canopyBaseY: c.y - 1.0 + 21.0 * c.scaleY,
      topY: c.y - 1.0 + 31.6 * c.scaleY,
      trunkRadius: 1.9 * c.scaleXZ,
      canopyRadius: 9.8 * c.scaleXZ,
    });
  }
  for (let i = 0; i < amazonUpperTrees.length; i += 14) {
    const a = amazonUpperTrees[i];
    if (a.scaleY < 1.15 && i % 28 !== 0) continue;
    treeColliders.push({
      x: a.x,
      z: a.z,
      baseY: a.y - 1.0,
      canopyBaseY: a.y - 1.0 + 12.2 * a.scaleY,
      topY: a.y - 1.0 + 20.6 * a.scaleY,
      trunkRadius: 0.9 * a.scaleXZ,
      canopyRadius: 8.6 * a.scaleXZ,
    });
  }
  for (let i = 0; i < treePositions.length; i += 3) {
    const t = treePositions[i];
    if (t.scale < 1.08) continue;
    treeColliders.push({
      x: t.x,
      z: t.z,
      baseY: t.y,
      canopyBaseY: t.y + 3.0 * t.scale,
      topY: t.y + 10.6 * t.scale,
      trunkRadius: 0.55 * t.scale,
      canopyRadius: 2.8 * t.scale,
    });
  }
  for (let i = 0; i < airbaseBroadleafTrees.length; i += 2) {
    const a = airbaseBroadleafTrees[i];
    treeColliders.push({
      x: a.x,
      z: a.z,
      baseY: a.y - 0.8,
      canopyBaseY: a.y + 10.5 * a.scaleY,
      topY: a.y + 18.8 * a.scaleY,
      trunkRadius: 0.85 * a.scaleXZ,
      canopyRadius: 7.4 * a.scaleXZ,
    });
  }
  for (let i = 0; i < airbasePerimeterPines.length; i += 2) {
    const t = airbasePerimeterPines[i];
    treeColliders.push({
      x: t.x,
      z: t.z,
      baseY: t.y,
      canopyBaseY: t.y + 3.0 * t.scale,
      topY: t.y + 10.6 * t.scale,
      trunkRadius: 0.55 * t.scale,
      canopyRadius: 2.8 * t.scale,
    });
  }

  // 4A. AMAZON LAYER 2C: Rainforest Palms — Açaí & Buriti (8x8 Sectors)
  const jPalmSectors = new Map<string, typeof junglePalmPositions>();
  for (const p of junglePalmPositions) {
    const k = amazonSectorKey8(p.x, p.z);
    let arr = jPalmSectors.get(k);
    if (!arr) {
      arr = [];
      jPalmSectors.set(k, arr);
    }
    arr.push(p);
  }
  jPalmSectors.forEach((list) => {
    const n = list.length;
    const pInst = new THREE.InstancedMesh(junglePalmGeo, vertexColorSolidMat, n);
    const box = new THREE.Box3();
    for (let i = 0; i < n; i++) {
      const p = list[i];
      dummy.position.set(p.x, p.y - 0.55, p.z);
      dummy.rotation.set(p.tilt, p.yaw, p.tilt * 0.6);
      dummy.scale.setScalar(p.scale);
      dummy.updateMatrix();
      pInst.setMatrixAt(i, dummy.matrix);
      box.expandByPoint(dummy.position);
    }
    pInst.castShadow = false;
    pInst.instanceMatrix.needsUpdate = true;
    pInst.computeBoundingSphere();
    pInst.frustumCulled = true;
    vegRootGroup.add(pInst);
    const sph = new THREE.Sphere();
    box.getBoundingSphere(sph);
    sph.radius += 28;
    spatialLOD.addFoliageChunk(sph, pInst, 1450, 960);
  });

  // 4B. AMAZON LAYER 2B: Wild Banana Trees / Bananeiras (12x12 Distance-Culled Detail Sectors!)
  const bananaSectors = new Map<string, typeof bananaTreePositions>();
  for (const b of bananaTreePositions) {
    const k = amazonSectorKey12(b.x, b.z);
    let arr = bananaSectors.get(k);
    if (!arr) {
      arr = [];
      bananaSectors.set(k, arr);
    }
    arr.push(b);
  }
  bananaSectors.forEach((list) => {
    const n = list.length;
    const bInst = new THREE.InstancedMesh(bananaTreeGeo, vertexColorSolidMat, n);
    const box = new THREE.Box3();
    for (let i = 0; i < n; i++) {
      const b = list[i];
      dummy.position.set(b.x, b.y - 0.35, b.z);
      dummy.rotation.set(0, b.yaw, 0);
      dummy.scale.setScalar(b.scale);
      dummy.updateMatrix();
      bInst.setMatrixAt(i, dummy.matrix);
      box.expandByPoint(dummy.position);
    }
    bInst.castShadow = false;
    bInst.instanceMatrix.needsUpdate = true;
    bInst.computeBoundingSphere();
    bInst.frustumCulled = true;
    vegRootGroup.add(bInst);
    const sph = new THREE.Sphere();
    box.getBoundingSphere(sph);
    sph.radius += 18;
    spatialLOD.addDetailLayer(bInst, sph, 720, 480);
  });

  // 4C. AMAZON LAYER 2A: Dense Jungle Understory Shrubs & Philodendron Thickets (12x12 Distance-Culled Sectors!)
  const bushSectors = new Map<string, typeof bushPositions>();
  for (const b of bushPositions) {
    const k = amazonSectorKey12(b.x, b.z);
    let arr = bushSectors.get(k);
    if (!arr) {
      arr = [];
      bushSectors.set(k, arr);
    }
    arr.push(b);
  }
  bushSectors.forEach((list) => {
    const n = list.length;
    const bInst = new THREE.InstancedMesh(jungleShrubGeo, rwFoliageMat, n);
    const box = new THREE.Box3();
    for (let i = 0; i < n; i++) {
      const b = list[i];
      dummy.position.set(b.x, b.y - 0.4, b.z);
      dummy.rotation.set(0, b.yaw, 0);
      dummy.scale.set(b.sx, b.sy, b.sz);
      dummy.updateMatrix();
      bInst.setMatrixAt(i, dummy.matrix);
      box.expandByPoint(dummy.position);
      instColor.setHex(b.color);
      bInst.setColorAt(i, instColor);
    }
    bInst.castShadow = false;
    bInst.instanceMatrix.needsUpdate = true;
    if (bInst.instanceColor) bInst.instanceColor.needsUpdate = true;
    bInst.computeBoundingSphere();
    bInst.frustumCulled = true;
    vegRootGroup.add(bInst);
    const sph = new THREE.Sphere();
    box.getBoundingSphere(sph);
    sph.radius += 16;
    spatialLOD.addDetailLayer(bInst, sph, 760, 520);
  });

  // 5A. AMAZON LAYER 1B: Tropical Ferns Carpet (12x12 Distance-Culled Detail Sectors + GPU Wind!)
  const fernSectors = new Map<string, typeof fernPositions>();
  for (const f of fernPositions) {
    const k = amazonSectorKey12(f.x, f.z);
    let arr = fernSectors.get(k);
    if (!arr) {
      arr = [];
      fernSectors.set(k, arr);
    }
    arr.push(f);
  }
  fernSectors.forEach((list) => {
    const n = list.length;
    const fInst = new THREE.InstancedMesh(fernClumpGeo, grassWindMat, n);
    const box = new THREE.Box3();
    for (let i = 0; i < n; i++) {
      const f = list[i];
      dummy.position.set(f.x, f.y - 0.2, f.z);
      dummy.rotation.set(0, f.yaw, 0);
      dummy.scale.set(f.sx, f.sy, f.sx);
      dummy.updateMatrix();
      fInst.setMatrixAt(i, dummy.matrix);
      box.expandByPoint(dummy.position);
      instColor.setHex(f.color);
      fInst.setColorAt(i, instColor);
    }
    fInst.castShadow = false;
    fInst.instanceMatrix.needsUpdate = true;
    if (fInst.instanceColor) fInst.instanceColor.needsUpdate = true;
    fInst.computeBoundingSphere();
    fInst.frustumCulled = true;
    vegRootGroup.add(fInst);
    const sph = new THREE.Sphere();
    box.getBoundingSphere(sph);
    sph.radius += 12;
    spatialLOD.addDetailLayer(fInst, sph, 420, 280);
  });

  // 5A-2. AMAZON LAYER 1A: Lush Forest Grass Tufts ("Relva") (12x12 Distance-Culled + GPU Wind!)
  const grassSectors = new Map<string, typeof grassTuftPositions>();
  for (const g of grassTuftPositions) {
    const k = amazonSectorKey12(g.x, g.z);
    let arr = grassSectors.get(k);
    if (!arr) {
      arr = [];
      grassSectors.set(k, arr);
    }
    arr.push(g);
  }
  grassSectors.forEach((list) => {
    const n = list.length;
    const gInst = new THREE.InstancedMesh(grassTuftGeo, grassWindMat, n);
    const box = new THREE.Box3();
    for (let i = 0; i < n; i++) {
      const g = list[i];
      dummy.position.set(g.x, g.y - 0.16, g.z);
      dummy.rotation.set(0, g.yaw, 0);
      dummy.scale.set(g.sx, g.sy, g.sx);
      dummy.updateMatrix();
      gInst.setMatrixAt(i, dummy.matrix);
      box.expandByPoint(dummy.position);
      instColor.setHex(g.color);
      gInst.setColorAt(i, instColor);
    }
    gInst.castShadow = false;
    gInst.instanceMatrix.needsUpdate = true;
    if (gInst.instanceColor) gInst.instanceColor.needsUpdate = true;
    gInst.computeBoundingSphere();
    gInst.frustumCulled = true;
    vegRootGroup.add(gInst);
    const sph = new THREE.Sphere();
    box.getBoundingSphere(sph);
    sph.radius += 12;
    spatialLOD.addDetailLayer(gInst, sph, 360, 240);
  });

  // 5B. HANGING VINES / CIPÓS (12x12 Distance-Culled + GPU Pendulum Wind!)
  const vineSectors = new Map<string, typeof hangingVinePositions>();
  for (const v of hangingVinePositions) {
    const k = amazonSectorKey12(v.x, v.z);
    let arr = vineSectors.get(k);
    if (!arr) {
      arr = [];
      vineSectors.set(k, arr);
    }
    arr.push(v);
  }
  vineSectors.forEach((list) => {
    const n = list.length;
    const vInst = new THREE.InstancedMesh(hangingVineGeo, vineWindMat, n);
    const box = new THREE.Box3();
    for (let i = 0; i < n; i++) {
      const v = list[i];
      dummy.position.set(v.x, v.y, v.z);
      dummy.rotation.set(0, v.yaw, 0);
      dummy.scale.setScalar(v.scale);
      dummy.updateMatrix();
      vInst.setMatrixAt(i, dummy.matrix);
      box.expandByPoint(dummy.position);
      instColor.setHex(v.color);
      vInst.setColorAt(i, instColor);
    }
    vInst.castShadow = false;
    vInst.instanceMatrix.needsUpdate = true;
    if (vInst.instanceColor) vInst.instanceColor.needsUpdate = true;
    vInst.computeBoundingSphere();
    vInst.frustumCulled = true;
    vegRootGroup.add(vInst);
    const sph = new THREE.Sphere();
    box.getBoundingSphere(sph);
    sph.radius += 18;
    spatialLOD.addDetailLayer(vInst, sph, 380, 260);
  });

  // 5C. ORGANIC FOREST FLOOR DETAILS: Fallen Mossy Logs (12x12 Distance-Culled!)
  const logSectors = new Map<string, typeof fallenLogPositions>();
  for (const l of fallenLogPositions) {
    const k = amazonSectorKey12(l.x, l.z);
    let arr = logSectors.get(k);
    if (!arr) {
      arr = [];
      logSectors.set(k, arr);
    }
    arr.push(l);
  }
  logSectors.forEach((list) => {
    const n = list.length;
    const lInst = new THREE.InstancedMesh(fallenLogGeo, vertexColorSolidMat, n);
    const box = new THREE.Box3();
    for (let i = 0; i < n; i++) {
      const l = list[i];
      dummy.position.set(l.x, l.y - 0.14, l.z);
      dummy.rotation.set(l.pitch, l.yaw, 0);
      dummy.scale.setScalar(l.scale);
      dummy.updateMatrix();
      lInst.setMatrixAt(i, dummy.matrix);
      box.expandByPoint(dummy.position);
    }
    lInst.castShadow = false;
    lInst.instanceMatrix.needsUpdate = true;
    lInst.computeBoundingSphere();
    lInst.frustumCulled = true;
    vegRootGroup.add(lInst);
    const sph = new THREE.Sphere();
    box.getBoundingSphere(sph);
    sph.radius += 14;
    spatialLOD.addDetailLayer(lInst, sph, 420, 280);
  });

  // 6. Coconut Palms (+50% Costa do Sol Beach) — partitioned into spatial sectors with expanded distance culling
  if (palmPositions.length > 0) {
    const palmSectors = new Map<string, typeof palmPositions>();
    for (const p of palmPositions) {
      const k = sectorKey(p.x, p.z);
      let arr = palmSectors.get(k);
      if (!arr) {
        arr = [];
        palmSectors.set(k, arr);
      }
      arr.push(p);
    }
    palmSectors.forEach((list) => {
      const n = list.length;
      const tInst = new THREE.InstancedMesh(palmTrunkGeo, palmTrunkMat, n);
      const fInst = new THREE.InstancedMesh(palmFrondGeo, palmFrondMat, n * 5);
      const box = new THREE.Box3();
      for (let i = 0; i < n; i++) {
        const p = list[i];
        dummy.position.set(p.x, p.y - 0.15, p.z);
        dummy.rotation.set(0, p.yaw, 0);
        dummy.scale.setScalar(p.scale);
        dummy.updateMatrix();
        tInst.setMatrixAt(i, dummy.matrix);
        box.expandByPoint(dummy.position);

        const topX = p.x - Math.sin(0.14) * 8.5 * p.scale * Math.cos(p.yaw);
        const topY = p.y - 0.15 + Math.cos(0.14) * 8.5 * p.scale;
        const topZ = p.z + Math.sin(0.14) * 8.5 * p.scale * Math.sin(p.yaw);
        for (let f = 0; f < 5; f++) {
          const fAng = p.yaw + (f / 5) * Math.PI * 2;
          frondDummy.position.set(topX, topY, topZ);
          frondDummy.rotation.set(0.32, fAng, 0);
          frondDummy.scale.setScalar(p.scale);
          frondDummy.updateMatrix();
          fInst.setMatrixAt(i * 5 + f, frondDummy.matrix);
        }
      }
      const grp = new THREE.Group();
      for (const im of [tInst, fInst]) {
        im.castShadow = false;
        im.instanceMatrix.needsUpdate = true;
        im.computeBoundingSphere();
        im.frustumCulled = true;
        grp.add(im);
      }
      vegRootGroup.add(grp);
      const sph = new THREE.Sphere();
      box.getBoundingSphere(sph);
      sph.radius += 24;
      spatialLOD.addFoliageChunk(sph, grp, 2300, 1550);
    });
  }

  // 7. Desert Saguaro Cacti (+90% Giant Desert) — partitioned into spatial sectors with expanded distance culling
  if (cactusPositions.length > 0) {
    const cactusSectors = new Map<string, typeof cactusPositions>();
    for (const c of cactusPositions) {
      const k = sectorKey(c.x, c.z);
      let arr = cactusSectors.get(k);
      if (!arr) {
        arr = [];
        cactusSectors.set(k, arr);
      }
      arr.push(c);
    }
    cactusSectors.forEach((list) => {
      const n = list.length;
      const cInst = new THREE.InstancedMesh(cactusMergedGeo, cactusMat, n);
      const box = new THREE.Box3();
      for (let i = 0; i < n; i++) {
        const c = list[i];
        dummy.position.set(c.x, c.y - 0.15, c.z);
        dummy.rotation.set(0, c.yaw, 0);
        dummy.scale.setScalar(c.scale);
        dummy.updateMatrix();
        cInst.setMatrixAt(i, dummy.matrix);
        box.expandByPoint(dummy.position);
        instColor.setHex(cactusPalette[i % cactusPalette.length]);
        cInst.setColorAt(i, instColor);
      }
      cInst.castShadow = false;
      cInst.instanceMatrix.needsUpdate = true;
      if (cInst.instanceColor) cInst.instanceColor.needsUpdate = true;
      cInst.computeBoundingSphere();
      cInst.frustumCulled = true;
      vegRootGroup.add(cInst);
      const sph = new THREE.Sphere();
      box.getBoundingSphere(sph);
      sph.radius += 18;
      spatialLOD.addFoliageChunk(sph, cInst, 2000, 1350);
    });
  }
  root.add(vegRootGroup);

  // Global Instanced Desert Sandstone Boulders & Moss-Capped Amazonian Granite Boulders (distance-culled!)
  const boulderGeo = trackGeo(new THREE.DodecahedronGeometry(2.8, 0));
  const boulderMat = trackMat(new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }));
  interface BoulderSpec {
    x: number;
    y: number;
    z: number;
    rx: number;
    ry: number;
    rz: number;
    sx: number;
    sy: number;
    sz: number;
    color: number;
  }
  const desertBoulders: BoulderSpec[] = [];
  for (let i = 0; i < 820 && desertBoulders.length < 360; i++) {
    const bx = DESERT_REGION.x + (rand() - 0.5) * DESERT_REGION.rx * 1.75;
    const bz = DESERT_REGION.z + (rand() - 0.5) * DESERT_REGION.rz * 1.75;
    if (Math.hypot(bx, bz) > getIslandCoastRadius(Math.atan2(bz, bx)) - 65) continue;
    if (!isClearOfStructures(bx, bz)) continue;
    const by = getTerrainHeight(bx, bz);
    if (by < 5) continue;
    desertBoulders.push({
      x: bx,
      y: by + 0.5,
      z: bz,
      rx: rand() * 2,
      ry: rand() * 3,
      rz: rand() * 2,
      sx: 1.0 + rand() * 2.2,
      sy: 0.65 + rand() * 1.1,
      sz: 1.0 + rand() * 2.2,
      color: i % 2 === 0 ? 0xb5673b : 0x9c4d2d,
    });
  }
  if (desertBoulders.length > 0) {
    const bInst = new THREE.InstancedMesh(boulderGeo, boulderMat, desertBoulders.length);
    bInst.castShadow = false;
    bInst.receiveShadow = false;
    for (let i = 0; i < desertBoulders.length; i++) {
      const b = desertBoulders[i];
      dummy.position.set(b.x, b.y, b.z);
      dummy.rotation.set(b.rx, b.ry, b.rz);
      dummy.scale.set(b.sx, b.sy, b.sz);
      dummy.updateMatrix();
      bInst.setMatrixAt(i, dummy.matrix);
      instColor.setHex(b.color);
      bInst.setColorAt(i, instColor);
    }
    bInst.instanceMatrix.needsUpdate = true;
    if (bInst.instanceColor) bInst.instanceColor.needsUpdate = true;
    bInst.computeBoundingSphere();
    bInst.frustumCulled = true;
    root.add(bInst);
    if (bInst.boundingSphere) {
      spatialLOD.addDetailLayer(bInst, bInst.boundingSphere.clone(), 1600, 1100);
    }
  }

  // Moss-Capped Amazonian Granite Boulders (~900 along riverbanks, rocky hillsides & deep forest floor — 12x12 Distance-Culled!)
  const forestBoulders: Array<{ x: number; y: number; z: number; ry: number; sx: number; sy: number; sz: number }> = [];
  for (let i = 0; i < 1950 && forestBoulders.length < 900; i++) {
    let bx: number;
    let bz: number;
    if (i < 380) {
      const edgePt = sampleRiverEdgePoint(i, 1.02, 1.65);
      bx = edgePt.x;
      bz = edgePt.z;
    } else if (i < 1050) {
      const hill = FOREST_HILLS[i % FOREST_HILLS.length];
      const ang = rand() * Math.PI * 2;
      const rr = Math.sqrt(rand()) * hill.r * 1.18;
      bx = hill.x + Math.cos(ang) * rr;
      bz = hill.z + Math.sin(ang) * rr;
    } else {
      bx = FOREST_REGION.x + (rand() - 0.5) * FOREST_REGION.rx * 1.88;
      bz = FOREST_REGION.z + (rand() - 0.5) * FOREST_REGION.rz * 1.88;
    }
    const by = isValidAmazonSpot(bx, bz, 58, 1.02);
    if (by === null || by < 1.5) continue;
    forestBoulders.push({
      x: bx,
      y: by + 0.12,
      z: bz,
      ry: rand() * Math.PI * 2,
      sx: 0.9 + rand() * 1.85,
      sy: 0.65 + rand() * 1.0,
      sz: 0.9 + rand() * 1.85,
    });
  }
  const boulderSectors = new Map<string, typeof forestBoulders>();
  for (const b of forestBoulders) {
    const k = amazonSectorKey12(b.x, b.z);
    let arr = boulderSectors.get(k);
    if (!arr) {
      arr = [];
      boulderSectors.set(k, arr);
    }
    arr.push(b);
  }
  boulderSectors.forEach((list) => {
    const fbInst = new THREE.InstancedMesh(mossyBoulderGeo, vertexColorSolidMat, list.length);
    fbInst.castShadow = false;
    fbInst.receiveShadow = false;
    const box = new THREE.Box3();
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      dummy.position.set(b.x, b.y, b.z);
      dummy.rotation.set((rand() - 0.5) * 0.22, b.ry, (rand() - 0.5) * 0.22);
      dummy.scale.set(b.sx, b.sy, b.sz);
      dummy.updateMatrix();
      fbInst.setMatrixAt(i, dummy.matrix);
      box.expandByPoint(dummy.position);
    }
    fbInst.instanceMatrix.needsUpdate = true;
    fbInst.computeBoundingSphere();
    fbInst.frustumCulled = true;
    vegRootGroup.add(fbInst);
    const sph = new THREE.Sphere();
    box.getBoundingSphere(sph);
    sph.radius += 14;
    spatialLOD.addDetailLayer(fbInst, sph, 580, 390);
  });

  // === 8. SOFT VOLUMETRIC COTTON-SMOKE CLOUDS (SPRITES) & ROUND RADIAL-GLOW STARFIELD ===
  const createSoftCloudTexture = (variant: number): THREE.CanvasTexture => {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, size, size);

    // Paint overlapping soft radial cotton/smoke puffs with 100% transparent feathered borders
    const puffs =
      variant === 0
        ? [
            { x: 128, y: 132, r: 86, a: 0.42 },
            { x: 86, y: 140, r: 66, a: 0.36 },
            { x: 170, y: 138, r: 68, a: 0.36 },
            { x: 108, y: 104, r: 64, a: 0.38 },
            { x: 152, y: 108, r: 60, a: 0.34 },
            { x: 64, y: 148, r: 46, a: 0.24 },
            { x: 194, y: 146, r: 46, a: 0.24 },
            { x: 128, y: 118, r: 54, a: 0.34 },
          ]
        : [
            { x: 128, y: 136, r: 82, a: 0.38 },
            { x: 76, y: 142, r: 58, a: 0.32 },
            { x: 180, y: 140, r: 60, a: 0.32 },
            { x: 100, y: 114, r: 54, a: 0.3 },
            { x: 156, y: 116, r: 56, a: 0.32 },
            { x: 54, y: 146, r: 40, a: 0.2 },
            { x: 204, y: 146, r: 40, a: 0.2 },
          ];

    for (const p of puffs) {
      const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r);
      grad.addColorStop(0.0, `rgba(255, 255, 255, ${p.a})`);
      grad.addColorStop(0.42, `rgba(255, 255, 255, ${(p.a * 0.62).toFixed(3)})`);
      grad.addColorStop(0.75, `rgba(255, 255, 255, ${(p.a * 0.18).toFixed(3)})`);
      grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Soft radial vignette mask guaranteeing zero hard edges near canvas boundary
    ctx.globalCompositeOperation = 'destination-in';
    const mask = ctx.createRadialGradient(size / 2, size / 2, size * 0.14, size / 2, size / 2, size * 0.49);
    mask.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
    mask.addColorStop(0.68, 'rgba(255, 255, 255, 0.88)');
    mask.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
    ctx.fillStyle = mask;
    ctx.fillRect(0, 0, size, size);
    ctx.globalCompositeOperation = 'source-over';

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  };

  const cloudTexA = trackTex(createSoftCloudTexture(0));
  const cloudTexB = trackTex(createSoftCloudTexture(1));

  // INSTANCED SHADER-BILLBOARD VOLUMETRIC CLOUDS (~490 individual THREE.Sprite draw calls -> 2 draw calls TOTAL!)
  const cloudsGroup = new THREE.Group();
  const cloudBillboardUniforms = {
    uCloudScaleXZ: { value: 1.0 },
    uCloudScaleY: { value: 1.0 },
  };
  const makeCloudBillboardMat = (tex: THREE.CanvasTexture, colorHex: number, opacity: number) => {
    const mat = trackMat(
      new THREE.MeshBasicMaterial({
        map: tex,
        color: colorHex,
        transparent: true,
        opacity,
        depthWrite: false,
        fog: true,
      })
    );
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uCloudScaleXZ = cloudBillboardUniforms.uCloudScaleXZ;
      shader.uniforms.uCloudScaleY = cloudBillboardUniforms.uCloudScaleY;
      shader.vertexShader =
        `uniform float uCloudScaleXZ;\nuniform float uCloudScaleY;\n` + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace(
        '#include <project_vertex>',
        `vec4 mvCenter = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        float cSx = length(vec3(instanceMatrix[0][0], instanceMatrix[0][1], instanceMatrix[0][2])) * uCloudScaleXZ;
        float cSy = length(vec3(instanceMatrix[1][0], instanceMatrix[1][1], instanceMatrix[1][2])) * uCloudScaleY;
        vec4 mvPosition = mvCenter;
        mvPosition.xy += position.xy * vec2(cSx, cSy);
        gl_Position = projectionMatrix * mvPosition;`
      );
    };
    mat.customProgramCacheKey = () => 'instanced-cloud-billboard';
    return mat;
  };

  const cloudTopMat = makeCloudBillboardMat(cloudTexA, 0xf4f8fc, 0.54);
  const cloudBaseMat = makeCloudBillboardMat(cloudTexB, 0xc8d8e8, 0.46);

  const cloudBasePuffs: Array<{ x: number; y: number; z: number; sx: number; sy: number }> = [];
  const cloudTopPuffs: Array<{ x: number; y: number; z: number; sx: number; sy: number }> = [];

  for (let i = 0; i < 190; i++) {
    const angle = (i / 190) * Math.PI * 2 + rand() * 0.35;
    const dist = 800 + rand() * 17200;
    const cx = Math.cos(angle) * dist;
    const cy = 465 + rand() * 165; // Soars majestically above the 352m Alpine Cordillera peaks
    const cz = Math.sin(angle) * dist;

    const baseCount = 3 + Math.floor(rand() * 2);
    for (let b = 0; b < baseCount; b++) {
      const spreadX = (b - (baseCount - 1) * 0.5) * (62 + rand() * 34);
      const spreadZ = (rand() - 0.5) * 64;
      cloudBasePuffs.push({
        x: cx + spreadX,
        y: cy - 3 + (rand() - 0.5) * 8,
        z: cz + spreadZ,
        sx: 165 + rand() * 125,
        sy: 58 + rand() * 36,
      });
    }

    const topCount = 2 + Math.floor(rand() * 3);
    for (let t = 0; t < topCount; t++) {
      const spreadX = (t - (topCount - 1) * 0.5) * (48 + rand() * 28);
      const spreadZ = (rand() - 0.5) * 48;
      cloudTopPuffs.push({
        x: cx + spreadX,
        y: cy + 18 + rand() * 16,
        z: cz + spreadZ,
        sx: 132 + rand() * 96,
        sy: 52 + rand() * 32,
      });
    }
  }

  const cloudQuadGeo = trackGeo(new THREE.PlaneGeometry(1, 1));
  const cloudBaseInst = new THREE.InstancedMesh(cloudQuadGeo, cloudBaseMat, cloudBasePuffs.length);
  const cloudTopInst = new THREE.InstancedMesh(cloudQuadGeo, cloudTopMat, cloudTopPuffs.length);
  const totalCloudBaseCount = cloudBasePuffs.length;
  const totalCloudTopCount = cloudTopPuffs.length;
  const cloudDummy = new THREE.Object3D();
  for (let i = 0; i < cloudBasePuffs.length; i++) {
    const p = cloudBasePuffs[i];
    cloudDummy.position.set(p.x, p.y, p.z);
    cloudDummy.rotation.set(0, 0, 0);
    cloudDummy.scale.set(p.sx, p.sy, 1);
    cloudDummy.updateMatrix();
    cloudBaseInst.setMatrixAt(i, cloudDummy.matrix);
  }
  for (let i = 0; i < cloudTopPuffs.length; i++) {
    const p = cloudTopPuffs[i];
    cloudDummy.position.set(p.x, p.y, p.z);
    cloudDummy.rotation.set(0, 0, 0);
    cloudDummy.scale.set(p.sx, p.sy, 1);
    cloudDummy.updateMatrix();
    cloudTopInst.setMatrixAt(i, cloudDummy.matrix);
  }
  cloudBaseInst.instanceMatrix.needsUpdate = true;
  cloudTopInst.instanceMatrix.needsUpdate = true;
  cloudBaseInst.castShadow = false;
  cloudTopInst.castShadow = false;
  cloudBaseInst.frustumCulled = false;
  cloudTopInst.frustumCulled = false;
  cloudsGroup.add(cloudBaseInst, cloudTopInst);
  root.add(cloudsGroup);

  // LOW-ALTITUDE AMAZONIAN HUMIDITY MIST / CANOPY VAPOR (1 draw call total, frustum-culled!)
  const amazonMistMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: cloudTexA,
      color: 0xe6f4ec,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: true,
    })
  );
  const amazonMistDayColor = new THREE.Color(0xe6f5ec);
  const amazonMistDuskColor = new THREE.Color(0xf5c89e);
  const amazonMistNightColor = new THREE.Color(0x284056);
  const tmpAmazonMistColor = new THREE.Color();

  const amazonMistSpecs: Array<{ x: number; y: number; z: number; sx: number; sz: number; yaw: number; tilt: number }> = [];
  // Soft morning vapor banks hovering along winding Amazonian rivers
  for (const river of FOREST_RIVERS) {
    for (let i = 2; i < river.points.length - 2; i += 3) {
      const rp = river.points[i];
      amazonMistSpecs.push({
        x: rp.x + (rand() - 0.5) * 70,
        y: rp.waterY + 12 + rand() * 14,
        z: rp.z + (rand() - 0.5) * 70,
        sx: 165 + rand() * 135,
        sz: 120 + rand() * 95,
        yaw: rand() * Math.PI * 2,
        tilt: (rand() - 0.5) * 0.08,
      });
    }
  }
  // Soft atmospheric vapor wisps tucked smoothly in valleys between layered Amazonian hills
  for (let i = 0; i < FOREST_HILLS.length; i++) {
    const h = FOREST_HILLS[i];
    const ang = rand() * Math.PI * 2;
    const mx = h.x + Math.cos(ang) * h.r * 0.85;
    const mz = h.z + Math.sin(ang) * h.r * 0.85;
    const my = getTerrainHeight(mx, mz) + 18 + rand() * 16;
    amazonMistSpecs.push({
      x: mx,
      y: my,
      z: mz,
      sx: 250 + rand() * 175,
      sz: 195 + rand() * 140,
      yaw: rand() * Math.PI * 2,
      tilt: (rand() - 0.5) * 0.06,
    });
  }
  // Gentle vapor wisps over the eastern Reservoir Lake
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    amazonMistSpecs.push({
      x: LAKE_CENTER_X + Math.cos(a) * LAKE_RADIUS_X * 0.45,
      y: LAKE_WATER_LEVEL + 9 + rand() * 10,
      z: LAKE_CENTER_Z + Math.sin(a) * LAKE_RADIUS_Z * 0.45,
      sx: 220 + rand() * 110,
      sz: 170 + rand() * 90,
      yaw: rand() * Math.PI * 2,
      tilt: 0.03,
    });
  }
  const amazonMistGeo = trackGeo(new THREE.PlaneGeometry(1, 1));
  amazonMistGeo.rotateX(-Math.PI / 2);
  const amazonMistInst = new THREE.InstancedMesh(amazonMistGeo, amazonMistMat, amazonMistSpecs.length);
  const mistBox = new THREE.Box3();
  for (let i = 0; i < amazonMistSpecs.length; i++) {
    const m = amazonMistSpecs[i];
    cloudDummy.position.set(m.x, m.y, m.z);
    cloudDummy.rotation.set(m.tilt, m.yaw, 0);
    cloudDummy.scale.set(m.sx, 1, m.sz);
    cloudDummy.updateMatrix();
    amazonMistInst.setMatrixAt(i, cloudDummy.matrix);
    mistBox.expandByPoint(cloudDummy.position);
  }
  amazonMistInst.instanceMatrix.needsUpdate = true;
  amazonMistInst.castShadow = false;
  amazonMistInst.frustumCulled = true;
  amazonMistInst.computeBoundingSphere();
  vegRootGroup.add(amazonMistInst);
  const mistSphere = new THREE.Sphere();
  mistBox.getBoundingSphere(mistSphere);
  mistSphere.radius += 220;
  spatialLOD.addFoliageChunk(mistSphere, amazonMistInst, 1600, 1150);

  // Soft circular radial-glow star texture (guaranteed 100% round dots, never squares)
  const createRoundStarTexture = (): THREE.CanvasTexture => {
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, size, size);
    const half = size / 2;
    const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
    grad.addColorStop(0.2, 'rgba(255, 255, 255, 0.92)');
    grad.addColorStop(0.45, 'rgba(230, 242, 255, 0.42)');
    grad.addColorStop(0.76, 'rgba(200, 224, 255, 0.08)');
    grad.addColorStop(1.0, 'rgba(200, 224, 255, 0.0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(half, half, half, 0, Math.PI * 2);
    ctx.fill();
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  };

  const starTex = trackTex(createRoundStarTexture());
  const starGroup = new THREE.Group();
  const starLayerSpecs = [
    { count: 520, size: 2.8, minBright: 0.36, maxBright: 0.72 },
    { count: 230, size: 4.4, minBright: 0.58, maxBright: 0.92 },
    { count: 72, size: 6.4, minBright: 0.78, maxBright: 1.0 },
  ];
  const starMaterials: THREE.PointsMaterial[] = [];

  for (const layer of starLayerSpecs) {
    const posArr = new Float32Array(layer.count * 3);
    const colArr = new Float32Array(layer.count * 3);
    for (let i = 0; i < layer.count; i++) {
      const u = rand();
      const v = rand();
      const theta = u * Math.PI * 2;
      const phi = Math.acos(0.1 + v * 0.9);
      const r = 36500;
      posArr[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      posArr[i * 3 + 1] = r * Math.cos(phi);
      posArr[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);

      const brightness = layer.minBright + rand() * (layer.maxBright - layer.minBright);
      // Subtle realistic star spectral tint variation (cool blue-white, pure white, soft warm ivory)
      const tintRoll = rand();
      const tintR = tintRoll < 0.22 ? 1.0 : tintRoll > 0.78 ? 0.84 : 0.96;
      const tintG = tintRoll < 0.22 ? 0.93 : tintRoll > 0.78 ? 0.92 : 0.98;
      const tintB = tintRoll < 0.22 ? 0.82 : 1.0;
      colArr[i * 3] = brightness * tintR;
      colArr[i * 3 + 1] = brightness * tintG;
      colArr[i * 3 + 2] = brightness * tintB;
    }
    const geo = trackGeo(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
    const mat = trackMat(
      new THREE.PointsMaterial({
        map: starTex,
        color: 0xffffff,
        vertexColors: true,
        size: layer.size,
        sizeAttenuation: false,
        transparent: true,
        opacity: 0,
        alphaTest: 0.01,
        blending: THREE.AdditiveBlending,
        fog: false,
        depthWrite: false,
      })
    );
    starMaterials.push(mat);
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    starGroup.add(pts);
  }
  starGroup.visible = false;
  root.add(starGroup);

  // === 9. DENSE WIND-SLANTED 3D STORM RAIN STREAKS (1 Draw Call LineSegments following camera/heli) ===
  const rainCount = 1150;
  const rainInnerCount = 560;
  const rainInnerX = 52;
  const rainInnerY = 44;
  const rainInnerZ = 52;
  const rainOuterX = 128;
  const rainOuterY = 74;
  const rainOuterZ = 128;
  const rainOffsets = new Float32Array(rainCount * 3);
  const rainSpeeds = new Float32Array(rainCount);
  const rainLengths = new Float32Array(rainCount);
  const rainPositions = new Float32Array(rainCount * 6);
  const rainColors = new Float32Array(rainCount * 6);

  for (let i = 0; i < rainCount; i++) {
    const isInner = i < rainInnerCount;
    const bx = isInner ? rainInnerX : rainOuterX;
    const by = isInner ? rainInnerY : rainOuterY;
    const bz = isInner ? rainInnerZ : rainOuterZ;

    rainOffsets[i * 3] = (rand() - 0.5) * bx;
    rainOffsets[i * 3 + 1] = (rand() - 0.5) * by;
    rainOffsets[i * 3 + 2] = (rand() - 0.5) * bz;
    rainSpeeds[i] = 74 + rand() * 28;
    rainLengths[i] = isInner ? 3.8 + rand() * 2.2 : 4.8 + rand() * 2.8;

    // Subtle tapered streak shading: translucent upper tail -> brighter raindrop tip
    const cIdx = i * 6;
    const bright = isInner ? 0.92 : 0.72;
    rainColors[cIdx] = 0.52 * bright;
    rainColors[cIdx + 1] = 0.64 * bright;
    rainColors[cIdx + 2] = 0.78 * bright;
    rainColors[cIdx + 3] = 0.88 * bright;
    rainColors[cIdx + 4] = 0.95 * bright;
    rainColors[cIdx + 5] = 1.0 * bright;
  }
  const rainGeo = trackGeo(new THREE.BufferGeometry());
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPositions, 3));
  rainGeo.setAttribute('color', new THREE.BufferAttribute(rainColors, 3));
  const rainMat = trackMat(
    new THREE.LineBasicMaterial({
      color: 0xdbeeff,
      vertexColors: true,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
      blending: THREE.NormalBlending,
    })
  );
  const rainLines = new THREE.LineSegments(rainGeo, rainMat);
  rainLines.frustumCulled = false;
  rainLines.visible = false;
  root.add(rainLines);

  // === 9B. SOFT CIRCULAR 3D SNOWFLAKES (Blizzard + Automatic Localized Snow in Alpine Biome) ===
  const createSoftSnowflakeTexture = (): THREE.CanvasTexture => {
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const half = size * 0.5;
      const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
      grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
      grad.addColorStop(0.28, 'rgba(250, 253, 255, 0.88)');
      grad.addColorStop(0.56, 'rgba(235, 244, 252, 0.36)');
      grad.addColorStop(0.82, 'rgba(220, 234, 248, 0.08)');
      grad.addColorStop(1.0, 'rgba(215, 230, 246, 0.0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return trackTex(tex);
  };

  const snowFlakeTex = createSoftSnowflakeTexture();

  interface SnowLayerData {
    count: number;
    bx: number;
    by: number;
    bz: number;
    offsets: Float32Array;
    positions: Float32Array;
    fallSpeeds: Float32Array;
    swayPhases: Float32Array;
    swayFreqs: Float32Array;
    swayAmps: Float32Array;
    geo: THREE.BufferGeometry;
    mat: THREE.PointsMaterial;
    points: THREE.Points;
  }

  const createSnowLayer = (
    count: number,
    bx: number,
    by: number,
    bz: number,
    pointSize: number,
    minFall: number,
    maxFall: number
  ): SnowLayerData => {
    const offsets = new Float32Array(count * 3);
    const positions = new Float32Array(count * 3);
    const fallSpeeds = new Float32Array(count);
    const swayPhases = new Float32Array(count);
    const swayFreqs = new Float32Array(count);
    const swayAmps = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      offsets[i * 3] = (rand() - 0.5) * bx;
      offsets[i * 3 + 1] = (rand() - 0.5) * by;
      offsets[i * 3 + 2] = (rand() - 0.5) * bz;
      fallSpeeds[i] = minFall + rand() * (maxFall - minFall);
      swayPhases[i] = rand() * Math.PI * 2;
      swayFreqs[i] = 0.85 + rand() * 1.25;
      swayAmps[i] = 1.6 + rand() * 2.8;
    }

    const geo = trackGeo(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = trackMat(
      new THREE.PointsMaterial({
        map: snowFlakeTex,
        color: 0xffffff,
        size: pointSize,
        sizeAttenuation: true,
        transparent: true,
        opacity: 0,
        alphaTest: 0.008,
        depthWrite: false,
        fog: true,
      })
    );
    const points = new THREE.Points(geo, mat);
    points.frustumCulled = false;
    points.visible = false;
    root.add(points);

    return {
      count,
      bx,
      by,
      bz,
      offsets,
      positions,
      fallSpeeds,
      swayPhases,
      swayFreqs,
      swayAmps,
      geo,
      mat,
      points,
    };
  };

  // Near-field soft snowflakes + mid/far-field drifting snow depth layer (zero hard square pixels)
  const snowLayers: SnowLayerData[] = [
    createSnowLayer(540, 56, 44, 56, 0.36, 4.2, 8.2),
    createSnowLayer(940, 132, 70, 132, 0.25, 3.2, 6.4),
  ];

  const snowFlakeDayColor = new THREE.Color(0xf8fbff);
  const snowFlakeDuskColor = new THREE.Color(0xffe7dc);
  const snowFlakeNightColor = new THREE.Color(0xbfd4ec);
  const tmpSnowFlakeColor = new THREE.Color();

  // === 10. ACTIVE ON-DUTY HELIPAD DISPATCH BEACON ===
  const dispatchBeacon = new THREE.Group();
  dispatchBeacon.visible = false;

  const beamMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0x34d399,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  const beamCyl = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(7.2, 8.6, 115, 20, 1, true)),
    beamMat
  );
  beamCyl.position.y = 57.5;
  dispatchBeacon.add(beamCyl);

  const ringMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xfacc15,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  const beaconRing = new THREE.Mesh(trackGeo(new THREE.RingGeometry(8.5, 10.6, 28)), ringMat);
  beaconRing.rotation.x = -Math.PI / 2;
  beaconRing.position.y = 0.35;
  dispatchBeacon.add(beaconRing);
  root.add(dispatchBeacon);

  const cloudTopDayColor = new THREE.Color(0xffffff);
  const cloudBotDayColor = new THREE.Color(0x8ea8c4);
  const cloudTopDuskColor = new THREE.Color(0x6c5478);
  const cloudBotDuskColor = new THREE.Color(0xf59970);
  const cloudTopStormDayColor = new THREE.Color(0x2d3745);
  const cloudBotStormDayColor = new THREE.Color(0x18202c);
  const cloudTopStormNightColor = new THREE.Color(0x141c28);
  const cloudBotStormNightColor = new THREE.Color(0x0b1019);
  const cloudTopBlizzardDayColor = new THREE.Color(0xdbe3eb);
  const cloudBotBlizzardDayColor = new THREE.Color(0xa2b2c1);
  const cloudTopBlizzardNightColor = new THREE.Color(0x28384c);
  const cloudBotBlizzardNightColor = new THREE.Color(0x192534);
  const cloudTopNightColor = new THREE.Color(0x1f2e48);
  const cloudBotNightColor = new THREE.Color(0x152236);
  const cloudLightningColor = new THREE.Color(0xbce0ff);
  const tmpCloudTopColor = new THREE.Color();
  const tmpCloudBotColor = new THREE.Color();
  const tmpStormTop = new THREE.Color();
  const tmpStormBot = new THREE.Color();
  const tmpBlizTop = new THREE.Color();
  const tmpBlizBot = new THREE.Color();

  const oceanDayColor = new THREE.Color(0x0b8ec9);
  const oceanDuskColor = new THREE.Color(0x274c6e);
  const oceanNightColor = new THREE.Color(0x092440);
  const oceanStormColor = new THREE.Color(0x0d2536);
  const oceanBlizzardColor = new THREE.Color(0x194969);
  const tmpOceanColor = new THREE.Color();

  const lakeDayColor = new THREE.Color(0x16a8bf);
  const lakeDuskColor = new THREE.Color(0x2e5b73);
  const lakeNightColor = new THREE.Color(0x0b3145);
  const lakeStormColor = new THREE.Color(0x113244);
  const lakeBlizzardColor = new THREE.Color(0x24627a);
  const tmpLakeColor = new THREE.Color();

  const riverDayColor = new THREE.Color(0x1b4736);
  const riverDuskColor = new THREE.Color(0x233d3a);
  const riverNightColor = new THREE.Color(0x0a1c19);
  const riverStormColor = new THREE.Color(0x142c24);
  const riverBlizzardColor = new THREE.Color(0x224640);
  const tmpRiverColor = new THREE.Color();

  const sunGlintDayColor = new THREE.Color(0xfff6e3);
  const sunGlintDuskColor = new THREE.Color(0xffb56e);
  const defaultSunDir = new THREE.Vector3(0.5, 0.72, 0.48).normalize();

  // Finalize global InstancedMeshes for all helipad perimeter beacons (2 draw calls) & skyscraper/crane red beacons (1 draw call)
  if (padBeaconCoordsA.length > 0) {
    const instA = new THREE.InstancedMesh(beaconBulbGeo, padBeaconMatA, padBeaconCoordsA.length);
    instA.castShadow = false;
    const tmpB = new THREE.Object3D();
    for (let i = 0; i < padBeaconCoordsA.length; i++) {
      const p = padBeaconCoordsA[i];
      tmpB.position.set(p.x, p.y, p.z);
      tmpB.rotation.set(0, 0, 0);
      tmpB.scale.setScalar(1);
      tmpB.updateMatrix();
      instA.setMatrixAt(i, tmpB.matrix);
    }
    instA.instanceMatrix.needsUpdate = true;
    instA.computeBoundingSphere();
    root.add(instA);
  }
  if (padBeaconCoordsB.length > 0) {
    const instB = new THREE.InstancedMesh(beaconBulbGeo, padBeaconMatB, padBeaconCoordsB.length);
    instB.castShadow = false;
    const tmpB = new THREE.Object3D();
    for (let i = 0; i < padBeaconCoordsB.length; i++) {
      const p = padBeaconCoordsB[i];
      tmpB.position.set(p.x, p.y, p.z);
      tmpB.rotation.set(0, 0, 0);
      tmpB.scale.setScalar(1);
      tmpB.updateMatrix();
      instB.setMatrixAt(i, tmpB.matrix);
    }
    instB.instanceMatrix.needsUpdate = true;
    instB.computeBoundingSphere();
    root.add(instB);
  }
  if (skyRedBeaconCoords.length > 0) {
    const unitBeaconGeo = trackGeo(new THREE.SphereGeometry(1, 7, 6));
    const skyBeaconInst = new THREE.InstancedMesh(
      unitBeaconGeo,
      skyRedBeaconMat,
      skyRedBeaconCoords.length
    );
    skyBeaconInst.castShadow = false;
    const tmpB = new THREE.Object3D();
    for (let i = 0; i < skyRedBeaconCoords.length; i++) {
      const p = skyRedBeaconCoords[i];
      tmpB.position.set(p.x, p.y, p.z);
      tmpB.rotation.set(0, 0, 0);
      tmpB.scale.setScalar(p.r);
      tmpB.updateMatrix();
      skyBeaconInst.setMatrixAt(i, tmpB.matrix);
    }
    skyBeaconInst.instanceMatrix.needsUpdate = true;
    skyBeaconInst.computeBoundingSphere();
    root.add(skyBeaconInst);
  }

  // === 10. GLOBAL STATIC LANDMARK AUTO-BATCHER (~350+ biome landmark meshes -> 2 draw calls!) & ZERO WORLD SHADOWS ===
  // Collapses all remaining static opaque meshes across Dam, Airbase, Forest, Farm, Snow Alpine Village,
  // Ski Lift pylons/cables, Summit Radar, Desert Outpost, Solar Station, Wind Turbine towers, Beach Piers,
  // Resorts, Kiosks, Lighthouse & 3 Oil Rigs into ONE vertex-colored MeshLambertMaterial mesh + ONE window mesh!
  {
    root.updateMatrixWorld(true);
    const skipSubtrees = new Set<THREE.Object3D>([
      radarDish,
      summitRadarDish,
      windsock,
      lighthouseBeamGroup,
      cloudsGroup,
      dispatchBeacon,
      starGroup,
      vegRootGroup,
      ...campfireFlames,
      campfireGlow,
      ...bobbingVessels.map((v) => v.group),
    ]);
    const isUnderSkipped = (obj: THREE.Object3D): boolean => {
      let cur: THREE.Object3D | null = obj;
      while (cur) {
        if (skipSubtrees.has(cur) || cityFixedMeshes.has(cur)) return true;
        cur = cur.parent;
      }
      return false;
    };

    const windowMatSet = new Set<THREE.Material>([
      chaletWindowMat,
      opsDarkWinMat,
      towerGlassMat,
    ]);
    const skipMatSet = new Set<THREE.Material>([
      lhLampMat,
      lampBulbMat,
      hangarBayLightMat,
      hangarSkylightMat,
      oceanMat,
      lakeMat,
      riverMat,
      shorelineFoamMat,
      rigBeaconGlowMat,
      rigFlareHaloMat,
      rigFlareMat,
      rigFlareCoreMat,
      campfireGlowMat,
      lighthouseBeamMat,
    ]);

    const landmarkSolidGeos: THREE.BufferGeometry[] = [];
    const landmarkWindowGeos: THREE.BufferGeometry[] = [];
    const landmarkBeaconGeos: THREE.BufferGeometry[] = [];
    const bakedMeshes: THREE.Mesh[] = [];
    const bakedRaycastSet = new Set<THREE.Object3D>();
    const raycastLookup = new Set<THREE.Object3D>(raycastTargets);
    const tmpCol = new THREE.Color();

    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) || obj instanceof THREE.InstancedMesh) return;
      if (isUnderSkipped(obj)) return;
      if (
        terrainChunks.has(obj) ||
        obj === oceanMesh ||
        obj === lakeMesh ||
        obj === lakeFoamMesh ||
        obj === pondWater ||
        obj === riverMesh ||
        obj === riverBankMesh
      ) {
        return;
      }
      const mat = obj.material;
      if (Array.isArray(mat)) return;
      if (skipMatSet.has(mat)) return;
      if (mat instanceof THREE.MeshBasicMaterial) return;
      if (mat.transparent || mat.polygonOffset) return;
      const anyMat = mat as THREE.MeshStandardMaterial;
      if (anyMat.map || anyMat.vertexColors) return;

      const cloned = obj.geometry.clone();
      cloned.applyMatrix4(obj.matrixWorld);

      if (windowMatSet.has(mat)) {
        landmarkWindowGeos.push(cloned);
      } else if (mat === skyRedBeaconMat || mat === rigRedBeaconMat) {
        landmarkBeaconGeos.push(cloned);
      } else {
        tmpCol.copy(anyMat.color ?? new THREE.Color(0xffffff));
        const count = cloned.attributes.position.count;
        const colors = new Float32Array(count * 3);
        for (let i = 0; i < count; i++) {
          colors[i * 3] = tmpCol.r;
          colors[i * 3 + 1] = tmpCol.g;
          colors[i * 3 + 2] = tmpCol.b;
        }
        cloned.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        landmarkSolidGeos.push(cloned);
      }

      bakedMeshes.push(obj);
      if (raycastLookup.has(obj)) {
        bakedRaycastSet.add(obj);
      }
    });

    for (let i = 0; i < bakedMeshes.length; i++) {
      bakedMeshes[i].parent?.remove(bakedMeshes[i]);
    }
    if (bakedRaycastSet.size > 0) {
      for (let i = raycastTargets.length - 1; i >= 0; i--) {
        if (bakedRaycastSet.has(raycastTargets[i])) {
          raycastTargets.splice(i, 1);
        }
      }
    }

    const mergedLandmarks = mergeNormalizedGeos(landmarkSolidGeos, true);
    if (mergedLandmarks) {
      const biomeSolidsMesh = new THREE.Mesh(mergedLandmarks, vertexColorLambertMat);
      biomeSolidsMesh.castShadow = false;
      biomeSolidsMesh.receiveShadow = true;
      root.add(biomeSolidsMesh);
      raycastTargets.push(biomeSolidsMesh);
    }

    const mergedLandmarkWins = mergeNormalizedGeos(landmarkWindowGeos, false);
    if (mergedLandmarkWins) {
      const biomeWindowsMesh = new THREE.Mesh(mergedLandmarkWins, chaletWindowMat);
      biomeWindowsMesh.castShadow = false;
      biomeWindowsMesh.receiveShadow = false;
      root.add(biomeWindowsMesh);
    }

    const mergedLandmarkBeacons = mergeNormalizedGeos(landmarkBeaconGeos, false);
    if (mergedLandmarkBeacons) {
      const m = new THREE.Mesh(mergedLandmarkBeacons, skyRedBeaconMat);
      m.castShadow = false;
      root.add(m);
    }
  }

  let stormBlend = 0;
  let blizzardBlend = 0;
  let snowIntensity = 0;
  let qualityParticleScale = 1.0;
  let prevEarlyWindowGlow = -1;
  let prevLateWindowGlow = -1;

  // Pre-computed world culling spheres for dynamic scenic animations (O CONE: skip updates outside camera frustum)
  const campSphere = new THREE.Sphere(
    new THREE.Vector3(FOREST_CAMP_POS.x, getTerrainHeight(FOREST_CAMP_POS.x, FOREST_CAMP_POS.z) + 2, FOREST_CAMP_POS.z),
    24
  );
  const skiLiftMid = liftStart.clone().add(liftEnd).multiplyScalar(0.5);
  const skiLiftSphere = new THREE.Sphere(skiLiftMid, liftStart.distanceTo(liftEnd) * 0.55 + 24);
  const rigVisibleFlags = OIL_RIGS.map(() => true);
  const _animDummy = new THREE.Object3D();

  // Scene-wide frustumCulled = true & ZERO castShadow on all world meshes (ONLY player helicopter casts shadows!)
  const noCullSet = new Set<THREE.Object3D>([
    rainLines,
    starGroup,
    dispatchBeacon,
    cloudBaseInst,
    cloudTopInst,
    gondolaHangerInst,
    gondolaCabinInst,
    windRotorInst,
    marinaHullInst,
    marinaCabinInst,
    rigFoamInst,
    rigFlameInst,
    rigCoreInst,
    rigHaloInst,
    rigSmokeInst,
    rigWindsockInst,
    osvInst,
  ]);
  for (let i = 0; i < snowLayers.length; i++) noCullSet.add(snowLayers[i].points);
  starGroup.children.forEach((c) => noCullSet.add(c));
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.castShadow = false;
      obj.receiveShadow = padReceiveShadowMeshes.has(obj);
    }
    if (!noCullSet.has(obj)) {
      obj.frustumCulled = true;
    }
  });

  const updateDynamicProps = (
    elapsed: number,
    dt: number,
    nightFactor: number,
    duskFactor: number,
    weather: WeatherMode,
    heliX: number,
    heliY: number,
    heliZ: number,
    lightningFlash = 0,
    sunDir?: THREE.Vector3,
    cameraPos?: THREE.Vector3,
    cameraFrustum?: THREE.Frustum,
    camForward?: THREE.Vector3
  ) => {
    const targetStorm = weather === 'STORM' ? 1 : 0;
    const targetBlizzard = weather === 'BLIZZARD' ? 1 : 0;
    stormBlend = THREE.MathUtils.damp(stormBlend, targetStorm, 4.0, dt);
    blizzardBlend = THREE.MathUtils.damp(blizzardBlend, targetBlizzard, 3.6, dt);

    // Localized light alpine snowfall inside Snow Mountain Range even when global weather is CLEAR
    const alpineWeight = getSnowWeight(heliX, heliZ);
    const localAlpineSnow =
      weather === 'CLEAR' ? THREE.MathUtils.clamp((alpineWeight - 0.08) * 0.62, 0, 0.36) : 0;
    const targetSnowIntensity = weather === 'BLIZZARD' ? 1.0 : localAlpineSnow;
    snowIntensity = THREE.MathUtils.damp(snowIntensity, targetSnowIntensity, 2.8, dt);

    // Streetlamps & Arena Stadium floodlights automatically come on in heavy Storm & Blizzard
    const lampOnFactor = THREE.MathUtils.clamp(
      Math.max(nightFactor * 1.15 + duskFactor * 0.72, stormBlend * 0.85, blizzardBlend * 0.62),
      0,
      1
    );

    // Keep infinite world-locked ocean centered under helicopter (grid-snapped so waves never slide!)
    oceanMesh.position.set(
      Math.round(heliX / oceanSnap) * oceanSnap,
      OCEAN_LEVEL,
      Math.round(heliZ / oceanSnap) * oceanSnap
    );

    // GTA-STYLE SPATIAL LOD & FRUSTUM CULLING UPDATE (O CONE + O LONGE)
    if (cameraPos && cameraFrustum) {
      spatialLOD.update(cameraPos, cameraFrustum, currentQuality, weather, lampOnFactor, camForward);
    }

    // Update GPU wind sway uniforms (zero CPU loops)
    amazonWindUniforms.uWindTime.value = elapsed;
    amazonWindUniforms.uWindStrength.value =
      weather === 'STORM' ? 2.15 : weather === 'BLIZZARD' ? 1.55 : weather === 'FOG' ? 0.65 : 1.0;

    const activeSunDir = sunDir ?? defaultSunDir;
    oceanUniforms.uTime.value = elapsed;
    oceanUniforms.uSunDir.value.copy(activeSunDir);
    const weatherGlintVis =
      weather === 'FOG'
        ? 0.16
        : Math.max(0, 1 - Math.max(stormBlend, blizzardBlend) * 1.15);
    oceanUniforms.uSunGlintStrength.value =
      THREE.MathUtils.clamp((1 - nightFactor) * 1.15 + duskFactor * 0.35, 0, 1.25) * weatherGlintVis;
    oceanUniforms.uSunGlintColor.value
      .copy(sunGlintDayColor)
      .lerp(sunGlintDuskColor, duskFactor * 0.92);

    const targetWaveAmp =
      weather === 'STORM' ? 2.95 : weather === 'BLIZZARD' ? 1.6 : weather === 'FOG' ? 0.85 : 1.0;
    oceanUniforms.uWaveAmp.value = THREE.MathUtils.damp(
      oceanUniforms.uWaveAmp.value,
      targetWaveAmp,
      2.2,
      dt
    );

    tmpOceanColor.copy(oceanDayColor).lerp(oceanNightColor, nightFactor);
    if (duskFactor > 0.01) tmpOceanColor.lerp(oceanDuskColor, duskFactor * 0.6);
    if (stormBlend > 0.005) tmpOceanColor.lerp(oceanStormColor, stormBlend * 0.86);
    if (blizzardBlend > 0.005) tmpOceanColor.lerp(oceanBlizzardColor, blizzardBlend * 0.72);
    oceanMat.color.copy(tmpOceanColor);

    tmpLakeColor.copy(lakeDayColor).lerp(lakeNightColor, nightFactor);
    if (duskFactor > 0.01) tmpLakeColor.lerp(lakeDuskColor, duskFactor * 0.55);
    if (stormBlend > 0.005) tmpLakeColor.lerp(lakeStormColor, stormBlend * 0.84);
    if (blizzardBlend > 0.005) tmpLakeColor.lerp(lakeBlizzardColor, blizzardBlend * 0.68);
    lakeMat.color.copy(tmpLakeColor);

    tmpRiverColor.copy(riverDayColor).lerp(riverNightColor, nightFactor);
    if (duskFactor > 0.01) tmpRiverColor.lerp(riverDuskColor, duskFactor * 0.55);
    if (stormBlend > 0.005) tmpRiverColor.lerp(riverStormColor, stormBlend * 0.82);
    if (blizzardBlend > 0.005) tmpRiverColor.lerp(riverBlizzardColor, blizzardBlend * 0.68);
    riverMat.color.copy(tmpRiverColor);
    riverReflectUniform.value = 1.0 - nightFactor * 0.72;

    const harshWeather = Math.max(stormBlend, blizzardBlend * 0.55);
    shorelineFoamMat.opacity =
      THREE.MathUtils.lerp(0.36, 0.64, harshWeather) *
      (0.55 + (1 - nightFactor) * 0.45) *
      (0.86 + Math.sin(elapsed * (2.1 + harshWeather * 1.7)) * 0.14);

    // Pre-test the 3 Oil Rigs against camera frustum once per frame
    let anyRigInView = false;
    for (let r = 0; r < rigSpheres.length; r++) {
      rigVisibleFlags[r] = !cameraFrustum || cameraFrustum.intersectsSphere(rigSpheres[r]);
      if (rigVisibleFlags[r]) anyRigInView = true;
    }
    const sockFreq = weather === 'STORM' ? 6.4 : weather === 'BLIZZARD' ? 5.2 : 1.9;
    const sockAmp = weather === 'STORM' ? 0.44 : weather === 'BLIZZARD' ? 0.39 : 0.32;
    const sockYaw = Math.sin(elapsed * sockFreq) * sockAmp + 0.3;
    if (anyRigInView) {
      for (let i = 0; i < rigLegFoamCoords.length; i++) {
        const f = rigLegFoamCoords[i];
        if (!rigVisibleFlags[f.rigIdx]) continue;
        const pulse =
          1 +
          Math.sin(elapsed * (2.1 + harshWeather * 2.6) + i * 1.4) * (0.16 + harshWeather * 0.08);
        _animDummy.position.set(f.x, f.y, f.z);
        _animDummy.rotation.set(0, 0, 0);
        _animDummy.scale.setScalar(pulse);
        _animDummy.updateMatrix();
        rigFoamInst.setMatrixAt(i, _animDummy.matrix);
      }
      rigFoamInst.instanceMatrix.needsUpdate = true;

      for (let i = 0; i < rigWindsockCoords.length; i++) {
        const ws = rigWindsockCoords[i];
        if (!rigVisibleFlags[ws.rigIdx]) continue;
        _animDummy.position.set(ws.x, ws.y, ws.z);
        _animDummy.rotation.set(0, sockYaw + i * 0.25, 0);
        _animDummy.scale.setScalar(1);
        _animDummy.updateMatrix();
        rigWindsockInst.setMatrixAt(i, _animDummy.matrix);
      }
      rigWindsockInst.instanceMatrix.needsUpdate = true;
    }

    radarDish.rotation.y += dt * 1.45;
    summitRadarDish.rotation.y += dt * 1.1;
    windsock.rotation.y = sockYaw;
    cloudsGroup.rotation.y +=
      dt * THREE.MathUtils.lerp(0.0035, 0.014, Math.max(stormBlend, blizzardBlend * 0.72));

    // O CONE: Rotate Instanced Wind Farm turbine rotors whenever inside camera frustum
    const windSpeed =
      weather === 'STORM' ? 3.25 : weather === 'BLIZZARD' ? 2.35 : weather === 'FOG' ? 0.65 : 1.18;
    let windUpdated = false;
    for (let i = 0; i < windTurbineRotors.length; i++) {
      const wt = windTurbineRotors[i];
      if (cameraFrustum && !cameraFrustum.intersectsSphere(wt.sphere)) continue;
      wt.roll -= dt * windSpeed * wt.speedMult;
      _animDummy.position.copy(wt.hubPos);
      _animDummy.rotation.set(0, wt.yaw, wt.roll, 'YXZ');
      _animDummy.scale.setScalar(1);
      _animDummy.updateMatrix();
      windRotorInst.setMatrixAt(i, _animDummy.matrix);
      windUpdated = true;
    }
    if (windUpdated) {
      windRotorInst.instanceMatrix.needsUpdate = true;
    }

    // Rotate Costa do Sol Lighthouse volumetric beam (bright at Dusk, Night, Storm & Blizzard)
    const lhBeamIntensity = THREE.MathUtils.clamp(
      Math.max(nightFactor * 1.15 + duskFactor * 0.65, stormBlend * 0.96, blizzardBlend * 0.74),
      0,
      1.08
    );
    lighthouseBeamGroup.rotation.y += dt * (weather === 'STORM' ? 0.85 : 0.68);
    lighthouseBeamGroup.visible = lhBeamIntensity > 0.05;
    lighthouseBeamMat.opacity = lhBeamIntensity * (0.24 + Math.max(stormBlend, blizzardBlend * 0.65) * 0.08);
    lhLampMat.emissiveIntensity = 0.6 + lhBeamIntensity * 4.2;

    // O CONE: Pause wave bobbing on moored vessels when outside camera frustum or > 1050m
    const vesselWaveMult = THREE.MathUtils.lerp(1.0, 2.65, Math.max(stormBlend, blizzardBlend * 0.42));
    for (let i = 0; i < bobbingVessels.length; i++) {
      const v = bobbingVessels[i];
      if (cameraFrustum) {
        _tmpCullSphere.center.copy(v.group.position);
        _tmpCullSphere.radius = 54;
        if (!cameraFrustum.intersectsSphere(_tmpCullSphere)) continue;
      }
      if (cameraPos && cameraPos.distanceToSquared(v.group.position) > 1050 * 1050) continue;
      v.group.position.y = v.baseY + Math.sin(elapsed * (1.65 + harshWeather * 0.75) + v.phase) * v.amp * vesselWaveMult;
      v.group.rotation.z = Math.sin(elapsed * (1.2 + harshWeather * 0.6) + v.phase) * 0.032 * vesselWaveMult;
    }

    // Instanced Marina Boats gentle bobbing (only when Costa do Sol is nearby)
    let marinaUpdated = false;
    for (let i = 0; i < marinaBoatEntries.length; i++) {
      const mb = marinaBoatEntries[i];
      if (cameraPos) {
        const dx = mb.x - cameraPos.x;
        const dz = mb.z - cameraPos.z;
        if (dx * dx + dz * dz > 850 * 850) continue;
      }
      const bobY = mb.baseY + Math.sin(elapsed * (1.65 + harshWeather * 0.75) + mb.phase) * 0.2 * vesselWaveMult;
      const rollZ = Math.sin(elapsed * (1.2 + harshWeather * 0.6) + mb.phase) * 0.032 * vesselWaveMult;
      _animDummy.position.set(mb.x, bobY + 0.45, mb.z);
      _animDummy.rotation.set(0, mb.yaw, rollZ, 'YXZ');
      _animDummy.scale.setScalar(1);
      _animDummy.updateMatrix();
      marinaHullInst.setMatrixAt(i, _animDummy.matrix);

      _animDummy.position.set(mb.x - Math.sin(mb.yaw) * 0.6, bobY + 1.45, mb.z - Math.cos(mb.yaw) * 0.6);
      _animDummy.updateMatrix();
      marinaCabinInst.setMatrixAt(i, _animDummy.matrix);
      marinaUpdated = true;
    }
    if (marinaUpdated) {
      marinaHullInst.instanceMatrix.needsUpdate = true;
      marinaCabinInst.instanceMatrix.needsUpdate = true;
    }

    // Instanced Oil Rig OSVs bobbing when rigs are in view
    if (anyRigInView) {
      for (let i = 0; i < osvEntries.length; i++) {
        if (!rigVisibleFlags[i]) continue;
        const o = osvEntries[i];
        const bobY = o.baseY + Math.sin(elapsed * (1.65 + harshWeather * 0.75) + o.phase) * 0.34 * vesselWaveMult;
        const rollZ = Math.sin(elapsed * (1.2 + harshWeather * 0.6) + o.phase) * 0.032 * vesselWaveMult;
        _animDummy.position.set(o.x, bobY, o.z);
        _animDummy.rotation.set(0, o.yaw, rollZ, 'YXZ');
        _animDummy.scale.setScalar(1);
        _animDummy.updateMatrix();
        osvInst.setMatrixAt(i, _animDummy.matrix);
      }
      osvInst.instanceMatrix.needsUpdate = true;
    }

    // O CONE: Forest campsite flickering campfire (pause when outside frustum or > 480m)
    const campInView =
      (!cameraFrustum || cameraFrustum.intersectsSphere(campSphere)) &&
      (!cameraPos || cameraPos.distanceToSquared(campSphere.center) < 480 * 480);
    if (campInView) {
      const campFlicker = 0.8 + Math.sin(elapsed * 14.2) * 0.16 + Math.cos(elapsed * 21.5) * 0.1;
      campfireFlames[0].scale.set(0.92 + campFlicker * 0.12, campFlicker * 1.15, 0.92 + campFlicker * 0.12);
      campfireFlames[1].scale.set(0.95, 0.85 + campFlicker * 0.25, 0.95);
      campfireGlow.scale.setScalar(0.9 + campFlicker * 0.22);
      campfireGlowMat.opacity =
        (0.18 + Math.max(nightFactor, stormBlend * 0.65, blizzardBlend * 0.5) * 0.26) * campFlicker;
    }

    // Zero-CPU-loop Instanced Cloud Shader Uniforms (2 draw calls total!)
    const overcastMix = Math.max(stormBlend, blizzardBlend * 0.76);
    cloudBillboardUniforms.uCloudScaleXZ.value = THREE.MathUtils.lerp(1.0, 1.34, overcastMix);
    cloudBillboardUniforms.uCloudScaleY.value = THREE.MathUtils.lerp(1.0, 1.42, overcastMix);
    const cloudDropY = stormBlend * 22 + blizzardBlend * 15;
    cloudsGroup.position.y = -cloudDropY + Math.sin(elapsed * 0.25) * 1.5;

    const sunShiftMag = (1 - nightFactor) * (1 - overcastMix) * 8.5;
    const cosCRot = Math.cos(-cloudsGroup.rotation.y);
    const sinCRot = Math.sin(-cloudsGroup.rotation.y);
    cloudTopInst.position.set(
      (activeSunDir.x * cosCRot - activeSunDir.z * sinCRot) * sunShiftMag,
      0,
      (activeSunDir.x * sinCRot + activeSunDir.z * cosCRot) * sunShiftMag
    );

    // Building & Alpine Chalet windows: crisp warm contrast during Dusk, Night, Storm & Blizzard
    const weatherGlow = Math.max(stormBlend, blizzardBlend * 0.68);
    const isClearFullDay = nightFactor < 0.01 && duskFactor < 0.01 && weatherGlow < 0.05;
    const earlyWindowGlow = isClearFullDay
      ? 0
      : THREE.MathUtils.clamp(
          Math.max((nightFactor * 0.94 + duskFactor * 0.72) * 1.45, weatherGlow * 1.12),
          0,
          1.45
        );
    const lateWindowGlow = isClearFullDay
      ? 0
      : THREE.MathUtils.clamp(
          Math.max((nightFactor * 0.94 + duskFactor * 0.24) * 1.45, weatherGlow * 0.25),
          0,
          1.45
        );
    if (
      Math.abs(earlyWindowGlow - prevEarlyWindowGlow) > 0.004 ||
      Math.abs(lateWindowGlow - prevLateWindowGlow) > 0.004
    ) {
      prevEarlyWindowGlow = earlyWindowGlow;
      prevLateWindowGlow = lateWindowGlow;
      for (let i = 0; i < nightWindowMats.length; i++) {
        const isEarlyLit = i < 4 || (i % 5 !== 0 && i % 3 !== 2);
        nightWindowMats[i].emissiveIntensity = isEarlyLit ? earlyWindowGlow : lateWindowGlow;
      }
    }

    lampBulbMat.emissiveIntensity = lampOnFactor * 3.1;
    lampGlowPoolMat.opacity = lampOnFactor * 0.28;
    stadiumFloodMat.emissiveIntensity = lampOnFactor * 3.6;

    // Helipad perimeter beacons & skyscraper/crane aviation warning lights pop crisply in Storm & Blizzard
    const blinkA = Math.sin(elapsed * 5.2) > 0 ? 1 : 0.15;
    const blinkB = Math.sin(elapsed * 5.2 + Math.PI) > 0 ? 1 : 0.15;
    const padBoost =
      0.55 + Math.max(duskFactor * 1.15 + nightFactor * 2.4, stormBlend * 2.55, blizzardBlend * 2.15);
    padBeaconMatA.emissiveIntensity = blinkA * padBoost;
    padBeaconMatB.emissiveIntensity = blinkB * padBoost;
    rigPadGreenMat.emissiveIntensity =
      0.7 + Math.max(duskFactor * 1.4 + nightFactor * 2.8, stormBlend * 2.7, blizzardBlend * 2.3);
    const rwyGlow =
      0.65 + Math.max(duskFactor * 1.4 + nightFactor * 2.8, stormBlend * 2.7, blizzardBlend * 2.3);
    rwyEdgeWhiteMat.emissiveIntensity = rwyGlow;
    rwyThreshGreenMat.emissiveIntensity = rwyGlow * 1.15;
    rwyEndRedMat.emissiveIntensity = rwyGlow * 1.15;

    const rigRedPulse = Math.sin(elapsed * 4.4) > 0.1 ? 1 : 0.12;
    const rigBeaconBoost = Math.max(
      duskFactor * 1.6 + nightFactor * 4.4,
      stormBlend * 3.9,
      blizzardBlend * 3.1
    );
    rigRedBeaconMat.emissiveIntensity = rigRedPulse * (1.2 + rigBeaconBoost);
    rigBeaconGlowMat.opacity =
      (0.14 + Math.max(duskFactor * 0.22 + nightFactor * 0.48, stormBlend * 0.44, blizzardBlend * 0.36)) *
      (rigRedPulse > 0.5 ? 1.0 : 0.25);

    const skyRedPulse = Math.sin(elapsed * 3.6 + 0.9) > 0.15 ? 1 : 0.1;
    skyRedBeaconMat.emissiveIntensity =
      skyRedPulse *
      (0.85 + Math.max(duskFactor * 1.5 + nightFactor * 3.6, stormBlend * 3.1, blizzardBlend * 2.4));

    // O CONE: Instanced Oil Rig Flares + rising smoke plumes animate only for rigs currently inside camera frustum
    const flareStormScale = 1 + harshWeather * 0.26;
    let avgFlareFlicker = 0.9;
    if (anyRigInView) {
      for (let i = 0; i < rigFlareCoords.length; i++) {
        const rf = rigFlareCoords[i];
        if (!rigVisibleFlags[rf.rigIdx]) continue;
        const f =
          0.82 +
          Math.sin(elapsed * (16.5 + harshWeather * 8.0) + rf.phase) * (0.18 + harshWeather * 0.08) +
          Math.cos(elapsed * 23.1 + rf.phase * 1.4) * 0.12;
        if (i === 0) avgFlareFlicker = f;
        _animDummy.rotation.set(0, 0, 0);
        _animDummy.position.set(rf.x, rf.y + 7.0, rf.z);
        _animDummy.scale.set(
          (0.92 + f * 0.18) * flareStormScale,
          f * 1.2 * flareStormScale,
          (0.92 + f * 0.18) * flareStormScale
        );
        _animDummy.updateMatrix();
        rigFlameInst.setMatrixAt(i, _animDummy.matrix);

        _animDummy.position.set(rf.x, rf.y + 4.4, rf.z);
        _animDummy.scale.set(
          0.95 * flareStormScale,
          (0.9 + f * 0.2) * flareStormScale,
          0.95 * flareStormScale
        );
        _animDummy.updateMatrix();
        rigCoreInst.setMatrixAt(i, _animDummy.matrix);

        _animDummy.position.set(rf.x, rf.y + 8.5, rf.z);
        _animDummy.scale.setScalar((0.95 + f * 0.26) * (1 + harshWeather * 0.35));
        _animDummy.updateMatrix();
        rigHaloInst.setMatrixAt(i, _animDummy.matrix);

        for (let p = 0; p < 4; p++) {
          const cycle = (elapsed * (0.28 + harshWeather * 0.12) + p * 0.25 + rf.phase * 0.17) % 1;
          const driftX = cycle * (16 + harshWeather * 10);
          const driftY = 14.5 + cycle * 32.0;
          const driftZ = -cycle * (9 + harshWeather * 6);
          const puffScale = (0.72 + cycle * 1.55) * (1 - cycle * 0.22);
          _animDummy.position.set(rf.x + driftX, rf.y + driftY, rf.z + driftZ);
          _animDummy.scale.setScalar(puffScale);
          _animDummy.updateMatrix();
          rigSmokeInst.setMatrixAt(i * 4 + p, _animDummy.matrix);
        }
      }
      rigFlameInst.instanceMatrix.needsUpdate = true;
      rigCoreInst.instanceMatrix.needsUpdate = true;
      rigHaloInst.instanceMatrix.needsUpdate = true;
      rigSmokeInst.instanceMatrix.needsUpdate = true;
    }
    rigFlareHaloMat.opacity =
      (0.22 + Math.max(duskFactor * 0.24 + nightFactor * 0.42, stormBlend * 0.38, blizzardBlend * 0.3)) *
      avgFlareFlicker;
    rigFlareSmokeMat.opacity = THREE.MathUtils.lerp(0.54, 0.24, nightFactor);

    // O CONE: Smoothly glide 14 instanced ski lift gondolas whenever ski mountain is inside frustum
    const skiLiftInView = !cameraFrustum || cameraFrustum.intersectsSphere(skiLiftSphere);
    if (skiLiftInView) {
      const segCount = liftTowerTops.length - 1;
      for (let i = 0; i < liftGondolas.length; i++) {
        const g = liftGondolas[i];
        const rawT = (g.phase + elapsed * 0.022 * g.side) % 1;
        const u = rawT < 0 ? rawT + 1 : rawT;
        const scaled = u * segCount;
        const segIdx = Math.min(segCount - 1, Math.floor(scaled));
        const localT = scaled - segIdx;
        const p0 = liftTowerTops[segIdx];
        const p1 = liftTowerTops[segIdx + 1];
        _animDummy.position.set(
          THREE.MathUtils.lerp(p0.x, p1.x, localT) + liftRight.x * g.side * 2.5,
          THREE.MathUtils.lerp(p0.y, p1.y, localT),
          THREE.MathUtils.lerp(p0.z, p1.z, localT) + liftRight.z * g.side * 2.5
        );
        _animDummy.rotation.set(
          0,
          liftYaw,
          Math.sin(elapsed * 1.8 + i) * (0.05 + stormBlend * 0.07 + blizzardBlend * 0.085),
          'YXZ'
        );
        _animDummy.scale.setScalar(1);
        _animDummy.updateMatrix();
        gondolaHangerInst.setMatrixAt(i, _animDummy.matrix);
        gondolaCabinInst.setMatrixAt(i, _animDummy.matrix);
      }
      gondolaHangerInst.instanceMatrix.needsUpdate = true;
      gondolaCabinInst.instanceMatrix.needsUpdate = true;
    }

    // STRICT RULE: Stars are 100% invisible during Day, Dusk, Storm, and Blizzard overcast.
    const starVis =
      weather === 'STORM' || weather === 'BLIZZARD' ? 0.0 : weather === 'FOG' ? 0.25 : 1.0;
    const isFullNightSky = duskFactor <= 0.02 && nightFactor > 0.78;
    const starOpacity = isFullNightSky
      ? THREE.MathUtils.smoothstep(nightFactor, 0.78, 0.98) * 0.95 * starVis
      : 0;
    starGroup.visible = starOpacity > 0.01;
    if (starGroup.visible) {
      starGroup.position.set(heliX, 0, heliZ);
    }
    for (let i = 0; i < starMaterials.length; i++) {
      starMaterials[i].opacity = starOpacity;
    }

    // Instanced billboard clouds tinted dynamically for Day / Dusk / Night / Storm / Blizzard
    tmpCloudTopColor.copy(cloudTopDayColor).lerp(cloudTopNightColor, nightFactor);
    tmpCloudBotColor.copy(cloudBotDayColor).lerp(cloudBotNightColor, nightFactor);
    if (duskFactor > 0.01) {
      tmpCloudTopColor.lerp(cloudTopDuskColor, duskFactor * 0.94);
      tmpCloudBotColor.lerp(cloudBotDuskColor, duskFactor * 0.96);
    }
    if (stormBlend > 0.005) {
      tmpStormTop.copy(cloudTopStormDayColor).lerp(cloudTopStormNightColor, nightFactor * 0.85);
      tmpStormBot.copy(cloudBotStormDayColor).lerp(cloudBotStormNightColor, nightFactor * 0.85);
      tmpCloudTopColor.lerp(tmpStormTop, stormBlend * 0.96);
      tmpCloudBotColor.lerp(tmpStormBot, stormBlend * 0.98);
    }
    if (blizzardBlend > 0.005) {
      tmpBlizTop.copy(cloudTopBlizzardDayColor).lerp(cloudTopBlizzardNightColor, nightFactor * 0.88);
      tmpBlizBot.copy(cloudBotBlizzardDayColor).lerp(cloudBotBlizzardNightColor, nightFactor * 0.88);
      tmpCloudTopColor.lerp(tmpBlizTop, blizzardBlend * 0.96);
      tmpCloudBotColor.lerp(tmpBlizBot, blizzardBlend * 0.96);
    }
    if (lightningFlash > 0.01) {
      tmpCloudTopColor.lerp(cloudLightningColor, lightningFlash * 0.62);
      tmpCloudBotColor.lerp(cloudLightningColor, lightningFlash * 0.76);
    }

    const clearTopOpacity = THREE.MathUtils.lerp(0.68, 0.34, nightFactor) + duskFactor * 0.08;
    const clearBotOpacity = THREE.MathUtils.lerp(0.56, 0.3, nightFactor) + duskFactor * 0.12;
    const topOpacity = THREE.MathUtils.lerp(
      THREE.MathUtils.lerp(clearTopOpacity, 0.79, blizzardBlend),
      0.86,
      stormBlend
    );
    const botOpacity = THREE.MathUtils.lerp(
      THREE.MathUtils.lerp(clearBotOpacity, 0.75, blizzardBlend),
      0.84,
      stormBlend
    );
    cloudTopMat.color.copy(tmpCloudTopColor);
    cloudBaseMat.color.copy(tmpCloudBotColor);
    cloudTopMat.opacity = topOpacity;
    cloudBaseMat.opacity = Math.min(0.92, botOpacity);

    // Subtle Amazonian canopy humidity vapor color & gentle breathing opacity
    tmpAmazonMistColor.copy(amazonMistDayColor).lerp(amazonMistNightColor, nightFactor);
    if (duskFactor > 0.01) {
      tmpAmazonMistColor.lerp(amazonMistDuskColor, duskFactor * 0.85);
    }
    amazonMistMat.color.copy(tmpAmazonMistColor);
    const mistWeatherBoost = weather === 'FOG' ? 0.14 : weather === 'STORM' ? 0.08 : 0.0;
    const mistBaseOp = THREE.MathUtils.lerp(0.17, 0.09, nightFactor) + mistWeatherBoost;
    const mistModeScale = isFullWorldMode ? 0.25 : 1.0;
    amazonMistMat.opacity = (mistBaseOp + Math.sin(elapsed * 0.32) * 0.018) * mistModeScale;
    amazonMistInst.position.y = Math.sin(elapsed * 0.22) * 1.8;

    // Dense high-speed wind-slanted 3D rain streaks around camera/helicopter (frustum-trimmed behind camera!)
    const hasCamCone = cameraPos !== undefined && camForward !== undefined;
    const camX = hasCamCone ? cameraPos.x : heliX;
    const camZ = hasCamCone ? cameraPos.z : heliZ;
    const camFx = hasCamCone ? camForward.x : 0;
    const camFz = hasCamCone ? camForward.z : -1;

    if (weather === 'STORM') {
      rainLines.visible = true;
      const posArr = (rainGeo.attributes.position as THREE.BufferAttribute).array as Float32Array;
      const gustOsc = Math.sin(elapsed * 0.65) * 3.8 + Math.cos(elapsed * 1.4) * 1.9;
      const windX = -(18.5 + gustOsc);
      const windZ = -(6.8 + gustOsc * 0.35);

      const slantX = windX * 0.056;
      const slantZ = windZ * 0.056;

      rainMat.opacity = THREE.MathUtils.clamp(0.46 + lightningFlash * 0.34, 0.42, 0.82);

      const activeRainCount = Math.max(220, Math.floor(rainCount * qualityParticleScale));
      let writtenLines = 0;

      for (let i = 0; i < activeRainCount; i++) {
        const isInner = i < rainInnerCount;
        const bx = isInner ? rainInnerX : rainOuterX;
        const by = isInner ? rainInnerY : rainOuterY;
        const bz = isInner ? rainInnerZ : rainOuterZ;
        const halfX = bx * 0.5;
        const halfY = by * 0.5;
        const halfZ = bz * 0.5;

        const speed = rainSpeeds[i];
        const len = rainLengths[i];

        let rx = rainOffsets[i * 3] + windX * dt;
        let ry = rainOffsets[i * 3 + 1] - speed * dt;
        let rz = rainOffsets[i * 3 + 2] + windZ * dt;

        if (ry < -halfY) ry += by;
        if (rx < -halfX) rx += bx;
        else if (rx > halfX) rx -= bx;
        if (rz < -halfZ) rz += bz;
        else if (rz > halfZ) rz -= bz;

        rainOffsets[i * 3] = rx;
        rainOffsets[i * 3 + 1] = ry;
        rainOffsets[i * 3 + 2] = rz;

        const wx = heliX + rx;
        const wy = heliY + ry + 6;
        const wz = heliZ + rz;

        // O CONE: Skip drawing outer rain streaks strictly behind the camera cone
        if (!isInner && hasCamCone) {
          const dotFwd = (wx - camX) * camFx + (wz - camZ) * camFz;
          if (dotFwd < -14) continue;
        }

        const idx = writtenLines * 6;
        posArr[idx] = wx;
        posArr[idx + 1] = wy;
        posArr[idx + 2] = wz;
        posArr[idx + 3] = wx + slantX * len;
        posArr[idx + 4] = wy - len;
        posArr[idx + 5] = wz + slantZ * len;
        writtenLines++;
      }
      rainGeo.setDrawRange(0, writtenLines * 2);
      rainGeo.attributes.position.needsUpdate = true;
    } else {
      rainLines.visible = false;
    }

    // Soft circular 3D snowflakes with organic sinusoidal wind sway (cone-culled outer layer behind camera)
    if (snowIntensity > 0.015) {
      tmpSnowFlakeColor.copy(snowFlakeDayColor).lerp(snowFlakeNightColor, nightFactor * 0.78);
      if (duskFactor > 0.01 && blizzardBlend < 0.85) {
        tmpSnowFlakeColor.lerp(snowFlakeDuskColor, duskFactor * 0.45 * (1 - blizzardBlend * 0.8));
      }

      const gustWave = Math.sin(elapsed * 0.55) * 2.8 + Math.cos(elapsed * 1.15) * 1.4;
      const baseWindX = THREE.MathUtils.lerp(-1.4, -12.6 - gustWave, blizzardBlend);
      const baseWindZ = THREE.MathUtils.lerp(0.6, 4.8 + gustWave * 0.42, blizzardBlend);
      const fallBoost = THREE.MathUtils.lerp(0.72, 1.32, blizzardBlend);

      for (let li = 0; li < snowLayers.length; li++) {
        const layer = snowLayers[li];
        const activeCount = Math.max(
          24,
          Math.min(
            layer.count,
            Math.floor(layer.count * (0.14 + snowIntensity * 0.86) * qualityParticleScale)
          )
        );
        layer.points.visible = true;
        layer.mat.color.copy(tmpSnowFlakeColor);
        const layerOpacityScale = li === 0 ? 0.92 : 0.74;
        layer.mat.opacity = THREE.MathUtils.clamp(
          (0.28 + snowIntensity * 0.66) * layerOpacityScale,
          0,
          0.92
        );

        const halfX = layer.bx * 0.5;
        const halfY = layer.by * 0.5;
        const halfZ = layer.bz * 0.5;
        const posArr = layer.positions;
        let writtenFlakes = 0;

        for (let i = 0; i < activeCount; i++) {
          const phase = layer.swayPhases[i];
          const freq = layer.swayFreqs[i];
          const amp = layer.swayAmps[i] * THREE.MathUtils.lerp(0.75, 1.18, blizzardBlend);

          const swayVx = Math.sin(elapsed * freq + phase) * amp;
          const swayVz = Math.cos(elapsed * (freq * 0.82) + phase * 1.3) * (amp * 0.72);

          let rx = layer.offsets[i * 3] + (baseWindX + swayVx) * dt;
          let ry = layer.offsets[i * 3 + 1] - layer.fallSpeeds[i] * fallBoost * dt;
          let rz = layer.offsets[i * 3 + 2] + (baseWindZ + swayVz) * dt;

          if (ry < -halfY) ry += layer.by;
          if (rx < -halfX) rx += layer.bx;
          else if (rx > halfX) rx -= layer.bx;
          if (rz < -halfZ) rz += layer.bz;
          else if (rz > halfZ) rz -= layer.bz;

          layer.offsets[i * 3] = rx;
          layer.offsets[i * 3 + 1] = ry;
          layer.offsets[i * 3 + 2] = rz;

          const wx = heliX + rx;
          const wy = heliY + ry + 5.5;
          const wz = heliZ + rz;

          // O CONE: Skip far-layer flakes strictly behind the camera
          if (li === 1 && hasCamCone) {
            const dotFwd = (wx - camX) * camFx + (wz - camZ) * camFz;
            if (dotFwd < -16) continue;
          }

          const idx = writtenFlakes * 3;
          posArr[idx] = wx;
          posArr[idx + 1] = wy;
          posArr[idx + 2] = wz;
          writtenFlakes++;
        }
        layer.geo.setDrawRange(0, writtenFlakes);
        (layer.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      }
    } else {
      for (let li = 0; li < snowLayers.length; li++) {
        snowLayers[li].points.visible = false;
      }
    }

    if (dispatchBeacon.visible) {
      const wave = 1 + Math.sin(elapsed * 3.2) * 0.08;
      beaconRing.scale.setScalar(wave);
      beamMat.opacity = 0.16 + Math.sin(elapsed * 2.5) * 0.06;
    }
  };

  const setDispatchTarget = (pad: HelipadData | null) => {
    if (!pad) {
      dispatchBeacon.visible = false;
      return;
    }
    dispatchBeacon.position.set(pad.x, pad.y, pad.z);
    dispatchBeacon.visible = true;
  };

  const setCompanyName = (companyName: string) => {
    const signCanvas = signTex.image as HTMLCanvasElement | undefined;
    if (signCanvas) {
      const ctx = signCanvas.getContext('2d');
      if (ctx) {
        drawHangarSignCanvas(ctx, companyName);
        signTex.needsUpdate = true;
      }
    }
    const padCanvas = basePadTex.image as HTMLCanvasElement | undefined;
    if (padCanvas) {
      const ctx = padCanvas.getContext('2d');
      if (ctx) {
        drawHelipadCanvas(ctx, padCanvas.width, 'base', companyName);
        basePadTex.needsUpdate = true;
      }
    }
    const floorCanvas = baseFloorSignTex.image as HTMLCanvasElement | undefined;
    if (floorCanvas) {
      const ctx = floorCanvas.getContext('2d');
      if (ctx) {
        drawAirbaseFloorSignCanvas(ctx, companyName);
        baseFloorSignTex.needsUpdate = true;
      }
    }
  };

  let isFullWorldMode = false;

  const setGraphicsQuality = (quality: GraphicsQuality) => {
    currentQuality = quality;
    qualityParticleScale =
      isFullWorldMode || quality === 'native' || quality === 'ultra'
        ? 1.0
        : quality === 'high'
          ? 0.92
          : quality === 'medium'
            ? 0.68
            : 0.45;
    const cloudFrac =
      isFullWorldMode ? 1.0 : quality === 'low' ? 0.55 : quality === 'medium' ? 0.78 : 1.0;
    cloudBaseInst.count = Math.max(12, Math.floor(totalCloudBaseCount * cloudFrac));
    cloudTopInst.count = Math.max(12, Math.floor(totalCloudTopCount * cloudFrac));
    const targetAniso =
      isFullWorldMode || quality === 'native'
        ? maxAnisotropy
        : quality === 'ultra' || quality === 'high'
          ? Math.min(maxAnisotropy, 8)
          : quality === 'medium'
            ? Math.min(maxAnisotropy, 4)
            : 1;
    for (let i = 0; i < textures.length; i++) {
      const t = textures[i];
      if (t.anisotropy !== targetAniso) {
        t.anisotropy = targetAniso;
        t.needsUpdate = true;
      }
    }
    cityShadowCasters.forEach((m) => {
      m.castShadow = false;
    });
  };

  // Cache original frustumCulled states & InstancedMesh list for zero-allocation full-world toggles
  const cullStateCache: Array<{ obj: THREE.Object3D; orig: boolean }> = [];
  const instancedMeshes: THREE.InstancedMesh[] = [];
  root.traverse((obj) => {
    const asMesh = obj as THREE.Mesh;
    if (asMesh.isMesh) {
      cullStateCache.push({ obj, orig: obj.frustumCulled });
    }
    const asInst = obj as THREE.InstancedMesh;
    if (asInst.isInstancedMesh) {
      instancedMeshes.push(asInst);
    }
  });

  const setFullWorldMode = (enabled: boolean) => {
    isFullWorldMode = enabled;
    spatialLOD.setFullWorldMode(enabled);
    if (enabled) {
      for (let i = 0; i < cullStateCache.length; i++) {
        cullStateCache[i].obj.frustumCulled = false;
      }
      cloudBaseInst.count = totalCloudBaseCount;
      cloudTopInst.count = totalCloudTopCount;
      qualityParticleScale = 1.0;
      for (let i = 0; i < textures.length; i++) {
        const t = textures[i];
        if (t.anisotropy !== maxAnisotropy) {
          t.anisotropy = maxAnisotropy;
          t.needsUpdate = true;
        }
      }
    } else {
      for (let i = 0; i < cullStateCache.length; i++) {
        cullStateCache[i].obj.frustumCulled = cullStateCache[i].orig;
      }
      setGraphicsQuality(currentQuality);
    }
  };

  const getActiveInstanceCount = (): number => {
    let total = 0;
    for (let i = 0; i < instancedMeshes.length; i++) {
      const im = instancedMeshes[i];
      if (im.visible) total += im.count;
    }
    return total;
  };

  return {
    root,
    raycastTargets,
    treeColliders,
    oceanUniforms,
    radarDish,
    windsock,
    cloudsGroup,
    dispatchBeacon,
    updateDynamicProps,
    setDispatchTarget,
    setCompanyName,
    setGraphicsQuality,
    setFullWorldMode,
    getActiveInstanceCount,
    dispose: () => {
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      textures.forEach((t) => t.dispose());
    },
  };
}
