import * as THREE from 'three';
import type { GraphicsQuality, WeatherMode } from './types';

export interface FoliageChunk {
  sphere: THREE.Sphere;
  group: THREE.Object3D;
  maxDistHigh: number;
  maxDistLow: number;
  isVisible: boolean;
}

export interface SpatialDetailLayer {
  object: THREE.Object3D;
  sphere: THREE.Sphere;
  maxDistHigh: number;
  maxDistLow: number;
  requireLightsOn?: boolean;
  isVisible: boolean;
}

/**
 * Creates a crisp 64x64 additive radial glow dot for distant night traffic headlights/taillights (> 220m).
 */
export function createTrafficLightDotTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 30);
  grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  grad.addColorStop(0.28, 'rgba(255, 255, 255, 0.92)');
  grad.addColorStop(0.58, 'rgba(255, 255, 255, 0.36)');
  grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Spatial Frustum & Distance Culling Manager:
 * - Vegetation chunks (trees, giant redwoods, snow pines, palms, cacti) use Frustum Culling + distance cutoff
 *   by sector sphere edge distance so distant out-of-view biome sectors never drain FPS.
 * - Micro-detail layers (streetlamps, rooftop HVAC, understory ferns/grass/vines, parked cars) cull tightly.
 */
export class SpatialLODManager {
  private foliageChunks: FoliageChunk[] = [];
  private detailLayers: SpatialDetailLayer[] = [];

  private lastCamPos = new THREE.Vector3(1e9, 1e9, 1e9);
  private lastCamFwd = new THREE.Vector3(0, 0, -1);
  private lastQuality: GraphicsQuality | null = null;
  private lastWeather: WeatherMode | null = null;
  private lastLightsActive = false;
  private updateTick = 0;
  private fullWorldMode = false;

  public addFoliageChunk(
    sphere: THREE.Sphere,
    group: THREE.Object3D,
    maxDistHigh = 1250,
    maxDistLow = 900
  ): void {
    group.frustumCulled = true;
    this.foliageChunks.push({
      sphere,
      group,
      maxDistHigh,
      maxDistLow,
      isVisible: group.visible,
    });
  }

  public addDetailLayer(
    object: THREE.Object3D,
    sphere: THREE.Sphere,
    maxDistHigh: number,
    maxDistLow: number,
    requireLightsOn = false
  ): void {
    object.frustumCulled = true;
    this.detailLayers.push({
      object,
      sphere,
      maxDistHigh,
      maxDistLow,
      requireLightsOn,
      isVisible: object.visible,
    });
  }

  public setFullWorldMode(enabled: boolean): void {
    this.fullWorldMode = enabled;
    // Force immediate refresh on the next update when returning to optimized mode
    this.lastCamPos.set(1e9, 1e9, 1e9);
    this.lastQuality = null;

    if (enabled) {
      for (let i = 0; i < this.foliageChunks.length; i++) {
        const ch = this.foliageChunks[i];
        ch.group.frustumCulled = false;
        ch.group.visible = true;
        ch.isVisible = true;
      }
      for (let i = 0; i < this.detailLayers.length; i++) {
        const layer = this.detailLayers[i];
        layer.object.frustumCulled = false;
        const show = layer.requireLightsOn ? this.lastLightsActive : true;
        layer.object.visible = show;
        layer.isVisible = show;
      }
    } else {
      for (let i = 0; i < this.foliageChunks.length; i++) {
        this.foliageChunks[i].group.frustumCulled = true;
      }
      for (let i = 0; i < this.detailLayers.length; i++) {
        this.detailLayers[i].object.frustumCulled = true;
      }
    }
  }

  public update(
    cameraPos: THREE.Vector3,
    frustum: THREE.Frustum,
    quality: GraphicsQuality,
    weather: WeatherMode,
    lightsOnFactor: number,
    camForward?: THREE.Vector3
  ): void {
    const lightsActive = lightsOnFactor > 0.04;

    if (this.fullWorldMode) {
      const lightsChanged = lightsActive !== this.lastLightsActive;
      this.lastLightsActive = lightsActive;
      this.lastQuality = quality;
      this.lastWeather = weather;
      this.lastCamPos.copy(cameraPos);
      if (camForward) this.lastCamFwd.copy(camForward);

      for (let i = 0; i < this.foliageChunks.length; i++) {
        const ch = this.foliageChunks[i];
        if (!ch.isVisible) {
          ch.group.visible = true;
          ch.isVisible = true;
        }
      }
      if (lightsChanged) {
        for (let i = 0; i < this.detailLayers.length; i++) {
          const layer = this.detailLayers[i];
          const show = layer.requireLightsOn ? lightsActive : true;
          if (show !== layer.isVisible) {
            layer.object.visible = show;
            layer.isVisible = show;
          }
        }
      }
      return;
    }

    this.updateTick = (this.updateTick + 1) & 255;

    const movedFar = cameraPos.distanceToSquared(this.lastCamPos) > 16; // > 4m
    const rotated = camForward !== undefined && camForward.dot(this.lastCamFwd) < 0.9985;
    const stateChanged =
      quality !== this.lastQuality ||
      weather !== this.lastWeather ||
      lightsActive !== this.lastLightsActive;

    if (!movedFar && !rotated && !stateChanged && (this.updateTick & 3) !== 0) {
      return;
    }

    this.lastCamPos.copy(cameraPos);
    if (camForward) this.lastCamFwd.copy(camForward);
    this.lastQuality = quality;
    this.lastWeather = weather;
    this.lastLightsActive = lightsActive;

    const weatherDistMult =
      weather === 'FOG' ? 0.68 : weather === 'BLIZZARD' ? 0.78 : weather === 'STORM' ? 0.88 : 1.0;

    const qualityMult =
      quality === 'ultra' ? 1.0 : quality === 'high' ? 0.90 : quality === 'medium' ? 0.78 : 0.66;

    // 1. Frustum + Strict Squared-Distance Culling for Vegetation & Macro Sectors (zero Math.sqrt)
    for (let i = 0; i < this.foliageChunks.length; i++) {
      const ch = this.foliageChunks[i];
      let show = frustum.intersectsSphere(ch.sphere);
      if (show) {
        const baseDist = quality === 'low' ? ch.maxDistLow : ch.maxDistHigh * qualityMult;
        const maxDist = Math.max(240, baseDist * weatherDistMult);
        const cutoff = maxDist + ch.sphere.radius * 0.82;
        if (cameraPos.distanceToSquared(ch.sphere.center) > cutoff * cutoff) {
          show = false;
        }
      }
      if (show !== ch.isVisible) {
        ch.group.visible = show;
        ch.isVisible = show;
      }
    }

    // 2. Tight Squared-Distance + Frustum Culling for Micro-Details & City Layers
    for (let i = 0; i < this.detailLayers.length; i++) {
      const layer = this.detailLayers[i];
      let show = true;

      if (layer.requireLightsOn && !lightsActive) {
        show = false;
      } else if (!frustum.intersectsSphere(layer.sphere)) {
        show = false;
      } else {
        const baseDist =
          quality === 'low' ? layer.maxDistLow : layer.maxDistHigh * qualityMult;
        const maxDist = Math.max(120, baseDist * weatherDistMult);
        const cutoff = maxDist + layer.sphere.radius * 0.65;
        if (cameraPos.distanceToSquared(layer.sphere.center) > cutoff * cutoff) {
          show = false;
        }
      }

      if (show !== layer.isVisible) {
        layer.object.visible = show;
        layer.isVisible = show;
      }
    }
  }
}
