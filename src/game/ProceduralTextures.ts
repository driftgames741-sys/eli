import * as THREE from 'three';

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function finalizeColorTexture(
  canvas: HTMLCanvasElement,
  maxAnisotropy: number,
  repeatX = 1,
  repeatY = 1,
  isLinearData = false
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = isLinearData ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  tex.anisotropy = Math.max(1, Math.min(maxAnisotropy, 8));
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  if (repeatX !== 1 || repeatY !== 1) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
  }
  tex.needsUpdate = true;
  return tex;
}

/**
 * Crisp helipad asphalt/concrete pad with vibrant yellow safety ring and high-contrast "H".
 */
export type HelipadTextureVariant =
  | 'standard'
  | 'base'
  | 'hospital'
  | 'snow'
  | 'oilrig'
  | 'forest'
  | 'desert'
  | 'beach';

export function createHelipadTexture(
  maxAnisotropy: number,
  variant: HelipadTextureVariant = 'standard',
  companyName = 'ROTOR OPS'
): THREE.CanvasTexture {
  const size = 512;
  const [canvas, ctx] = makeCanvas(size, size);
  drawHelipadCanvas(ctx, size, variant, companyName);
  return finalizeColorTexture(canvas, maxAnisotropy);
}

export function drawHelipadCanvas(
  ctx: CanvasRenderingContext2D,
  size: number,
  variant: HelipadTextureVariant,
  companyName = 'ROTOR OPS'
): void {
  ctx.fillStyle =
    variant === 'oilrig'
      ? '#2b3945'
      : variant === 'snow'
        ? '#455464'
        : variant === 'forest'
          ? '#2f4037'
          : variant === 'desert'
            ? '#524034'
            : variant === 'beach'
              ? '#3d4c59'
              : variant === 'base'
                ? '#3d4754'
                : '#353e4a';
  ctx.fillRect(0, 0, size, size);

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
  ctx.lineWidth = 3;
  for (let i = 64; i < size; i += 64) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, size);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(size, i);
    ctx.stroke();
  }

  const cx = size / 2;
  const cy = size / 2;

  if (variant === 'oilrig') {
    // Octagonal anti-skid offshore helideck markings (no clipped square corners)
    ctx.strokeStyle = '#facc15';
    ctx.lineWidth = 10;
    ctx.beginPath();
    const octR = 232;
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4 + Math.PI / 8;
      const ox = cx + Math.cos(a) * octR;
      const oy = cy + Math.sin(a) * octR;
      if (k === 0) ctx.moveTo(ox, oy);
      else ctx.lineTo(ox, oy);
    }
    ctx.closePath();
    ctx.stroke();

    ctx.strokeStyle = '#fb923c';
    ctx.lineWidth = 5;
    ctx.setLineDash([18, 12]);
    ctx.beginPath();
    ctx.arc(cx, cy, 206, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  } else {
    ctx.strokeStyle =
      variant === 'snow'
        ? '#7dd3fc'
        : variant === 'forest'
          ? '#4ade80'
          : variant === 'desert'
            ? '#f59e0b'
            : variant === 'beach'
              ? '#38bdf8'
              : '#facc15';
    ctx.lineWidth = 10;
    ctx.setLineDash([28, 18]);
    ctx.strokeRect(22, 22, size - 44, size - 44);
    ctx.setLineDash([]);
  }

  ctx.fillStyle =
    variant === 'oilrig'
      ? '#153a35'
      : variant === 'forest'
        ? '#1d3326'
        : variant === 'desert'
          ? '#3b2c22'
          : variant === 'beach'
            ? '#1d384a'
            : variant === 'hospital'
              ? '#2c3542'
              : '#28303b';
  ctx.beginPath();
  ctx.arc(cx, cy, variant === 'oilrig' ? 182 : 188, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle =
    variant === 'forest'
      ? '#4ade80'
      : variant === 'beach'
        ? '#38bdf8'
        : variant === 'oilrig'
          ? '#facc15'
          : '#fbbf24';
  ctx.lineWidth = variant === 'oilrig' ? 22 : 24;
  ctx.beginPath();
  ctx.arc(cx, cy, variant === 'oilrig' ? 162 : 168, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(cx, cy, variant === 'oilrig' ? 138 : 144, 0, Math.PI * 2);
  ctx.stroke();

  if (variant === 'hospital') {
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(cx - 108, cy - 36, 216, 72);
    ctx.fillRect(cx - 36, cy - 108, 72, 216);
  }

  ctx.fillStyle =
    variant === 'hospital' || variant === 'oilrig' || variant === 'beach'
      ? '#ffffff'
      : '#fde047';
  const hW = 112;
  const hH = 152;
  const bar = 28;
  ctx.fillRect(cx - hW / 2, cy - hH / 2, bar, hH);
  ctx.fillRect(cx + hW / 2 - bar, cy - hH / 2, bar, hH);
  ctx.fillRect(cx - hW / 2, cy - bar / 2, hW, bar);

  if (variant === 'base') {
    ctx.fillStyle = '#f8fafc';
    const label = `${companyName.slice(0, 18)} HQ`;
    const fontSize = label.length > 16 ? 22 : 26;
    ctx.font = `700 ${fontSize}px "Chakra Petch", sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(label, cx, size - 40);
  } else if (variant === 'oilrig') {
    ctx.fillStyle = '#fef08a';
    ctx.font = '700 22px "Chakra Petch", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('12.8t  ·  D-22', cx, 66);
    ctx.fillText('OFFSHORE HELIDECK', cx, size - 48);
  } else if (variant === 'snow') {
    ctx.fillStyle = '#e0f2fe';
    ctx.font = '700 24px "Chakra Petch", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('ALPINE RESCUE', cx, size - 40);
  } else if (variant === 'forest') {
    ctx.fillStyle = '#bbf7d0';
    ctx.font = '700 24px "Chakra Petch", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('BASE FLORESTAL', cx, size - 40);
  } else if (variant === 'desert') {
    ctx.fillStyle = '#fde68a';
    ctx.font = '700 24px "Chakra Petch", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('POSTO CÂNION', cx, size - 40);
  } else if (variant === 'beach') {
    ctx.fillStyle = '#bae6fd';
    ctx.font = '700 24px "Chakra Petch", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('COSTA DO SOL', cx, size - 40);
  }
}

/**
 * Stylized modern low-poly building facade albedo + rich organic night-window emissive map.
 * Supports a deterministic variantSeed so neighboring buildings have unique lit/unlit patterns.
 */
export function createFacadeTextures(
  maxAnisotropy: number,
  baseHex: string,
  windowHex: string,
  accentHex: string,
  style: 'office' | 'residential' | 'hospital' | 'civic' | 'tower',
  variantSeed = 0
): {
  map: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 512;
  const [canvas, ctx] = makeCanvas(size, size);
  const [emCanvas, emCtx] = makeCanvas(size, size);
  const [roughCanvas, roughCtx] = makeCanvas(size, size);

  // Day base wall, dark night emissive base & matte wall roughness (0.78 -> ~200/255)
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, size, size);

  emCtx.fillStyle = '#000000';
  emCtx.fillRect(0, 0, size, size);

  const wallRoughVal = style === 'tower' ? 165 : style === 'office' ? 185 : 212;
  roughCtx.fillStyle = `rgb(${wallRoughVal}, ${wallRoughVal}, ${wallRoughVal})`;
  roughCtx.fillRect(0, 0, size, size);

  // Subtle vertical architectural pilasters/ribs for crisp modern skyline read
  ctx.fillStyle = 'rgba(255, 255, 255, 0.10)';
  ctx.fillRect(0, 0, 18, size);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.14)';
  ctx.fillRect(size - 18, 0, 18, size);

  const rows = style === 'tower' ? 15 : style === 'office' ? 12 : 10;
  const cols = style === 'residential' ? 4 : style === 'tower' ? 6 : 5;
  const rowH = size / rows;
  const colW = size / cols;

  // Deterministic hash helper for natural lit/unlit window clusters
  const hash = (r: number, c: number, salt: number): number => {
    let n = (r * 374761393 + c * 668265263 + (variantSeed + salt) * 1442695041) | 0;
    n = (n ^ (n >>> 13)) * 1274126177;
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };

  for (let r = 0; r < rows; r++) {
    const y = r * rowH;

    // Ground floor lobby band (warmly illuminated at night + glossy glass front)
    if (r === rows - 1) {
      ctx.fillStyle = accentHex;
      ctx.fillRect(0, y, size, rowH);
      ctx.fillStyle = '#182738';
      ctx.fillRect(32, y + 9, size - 64, rowH - 13);
      roughCtx.fillStyle = 'rgb(30, 30, 30)';
      roughCtx.fillRect(32, y + 9, size - 64, rowH - 13);

      // Lobby glass mullions
      ctx.fillStyle = accentHex;
      ctx.fillRect(168, y + 9, 12, rowH - 13);
      ctx.fillRect(332, y + 9, 12, rowH - 13);
      roughCtx.fillStyle = `rgb(${wallRoughVal}, ${wallRoughVal}, ${wallRoughVal})`;
      roughCtx.fillRect(168, y + 9, 12, rowH - 13);
      roughCtx.fillRect(332, y + 9, 12, rowH - 13);

      emCtx.fillStyle = '#ffd68a';
      emCtx.fillRect(40, y + 13, 120, rowH - 19);
      emCtx.fillRect(188, y + 13, 136, rowH - 19);
      emCtx.fillRect(352, y + 13, 120, rowH - 19);
      continue;
    }

    // Horizontal floor slab / spandrel ledge
    ctx.fillStyle = style === 'tower' ? 'rgba(15, 23, 42, 0.24)' : 'rgba(15, 23, 42, 0.13)';
    ctx.fillRect(0, y, size, style === 'tower' ? 4 : 3);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.fillRect(0, y + 3, size, 2);

    // Hospital red cross accent floor
    if (style === 'hospital' && r === 1) {
      ctx.fillStyle = '#dc2626';
      ctx.fillRect(0, y + 5, size, rowH - 10);
      emCtx.fillStyle = '#ff4b4b';
      emCtx.fillRect(20, y + 9, size - 40, rowH - 18);
      continue;
    }

    // Floor occupancy bias (some office floors mostly lit for late shift, others mostly dark)
    const floorBias = hash(r, 99, 17);
    const floorActive = style === 'office' || style === 'tower' ? floorBias > 0.28 : true;
    const glassRoughVal = style === 'tower' ? 28 : style === 'office' ? 38 : 52;

    for (let c = 0; c < cols; c++) {
      const x = c * colW;
      const padX = style === 'tower' ? 8 : 13;
      const padY = style === 'tower' ? 5 : 8;
      const winW = colW - padX * 2;
      const winH = rowH - padY * 2;

      // Recessed window sill & architectural frame
      ctx.fillStyle = 'rgba(15, 23, 42, 0.42)';
      ctx.fillRect(x + padX - 3, y + padY - 2, winW + 6, winH + 4);

      const hVal = hash(r, c, 3);
      const toneVal = hash(r, c, 29);

      // Day glass color with subtle sky/sunset reflection variation
      ctx.fillStyle =
        hVal < 0.14
          ? '#8ec0de'
          : hVal < 0.30
            ? '#5293b8'
            : windowHex;
      ctx.fillRect(x + padX, y + padY, winW, winH);

      // Glossy low-roughness glass pane in roughnessMap for realistic sunset reflection
      roughCtx.fillStyle = `rgb(${glassRoughVal}, ${glassRoughVal}, ${glassRoughVal})`;
      roughCtx.fillRect(x + padX, y + padY, winW, winH);

      // Crisp diagonal daylight glass specular glint
      ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.beginPath();
      ctx.moveTo(x + padX, y + padY);
      ctx.lineTo(x + padX + winW * 0.56, y + padY);
      ctx.lineTo(x + padX, y + padY + winH * 0.62);
      ctx.closePath();
      ctx.fill();

      // Fine architectural window mullion / residential balcony rail
      if (style === 'residential') {
        ctx.fillStyle = 'rgba(15, 23, 42, 0.32)';
        ctx.fillRect(x + padX, y + padY + winH * 0.62, winW, 2);
      } else if (style === 'office' || style === 'civic' || style === 'tower') {
        ctx.fillStyle = 'rgba(15, 23, 42, 0.26)';
        ctx.fillRect(x + padX + winW * 0.49, y + padY, 3, winH);
      }

      // Organic night window illumination: realistic mix of lit warm/cool/dim & unlit dark windows
      const litChance =
        style === 'hospital'
          ? 0.78
          : style === 'tower'
            ? floorActive
              ? 0.58
              : 0.12
            : style === 'office'
              ? floorActive
                ? 0.52
                : 0.15
              : 0.48;

      if (hVal < litChance) {
        if (style === 'hospital') {
          emCtx.fillStyle = toneVal > 0.35 ? '#fff2d1' : '#d7ecff';
        } else if (toneVal < 0.14) {
          emCtx.fillStyle = '#bfe3ff';
        } else if (toneVal < 0.34) {
          emCtx.fillStyle = '#996f34';
        } else if (toneVal < 0.68) {
          emCtx.fillStyle = '#ffcb6b';
        } else {
          emCtx.fillStyle = '#fff0c2';
        }

        const blindFrac = style === 'residential' && toneVal > 0.78 ? 0.55 : 1.0;
        emCtx.fillRect(
          x + padX,
          y + padY + winH * (1 - blindFrac),
          winW,
          winH * blindFrac
        );
      }
    }
  }

  return {
    map: finalizeColorTexture(canvas, maxAnisotropy, 1, 1, false),
    emissiveMap: finalizeColorTexture(emCanvas, maxAnisotropy, 1, 1, false),
    roughnessMap: finalizeColorTexture(roughCanvas, maxAnisotropy, 1, 1, true),
  };
}

/**
 * Draws the customizable Company Name onto the Coastal Airbase Hangar sign board canvas.
 */
export function drawHangarSignCanvas(ctx: CanvasRenderingContext2D, companyName: string): void {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, w, h);

  // Full crisp red rectangular border framing the sign plate
  ctx.strokeStyle = '#dc2626';
  ctx.lineWidth = 14;
  ctx.strokeRect(7, 7, w - 14, h - 14);

  // Subtle thin inner highlight trim
  ctx.strokeStyle = 'rgba(248, 250, 252, 0.14)';
  ctx.lineWidth = 2;
  ctx.strokeRect(18, 18, w - 36, h - 36);

  const label = (companyName || 'ROTOR OPS').trim().toUpperCase().slice(0, 22);
  const fontSize = label.length > 16 ? 34 : label.length > 12 ? 42 : 54;
  ctx.fillStyle = '#f8fafc';
  ctx.font = `800 ${fontSize}px "Chakra Petch", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, w / 2, h / 2 + 2);
}

/**
 * Hangar sign board texture for Coastal Airbase HQ.
 */
export function createHangarSignTexture(
  maxAnisotropy: number,
  companyName = 'ROTOR OPS'
): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 128);
  drawHangarSignCanvas(ctx, companyName);
  return finalizeColorTexture(canvas, maxAnisotropy);
}

/**
 * Corrugated steel cladding texture for realistic low-poly operational hangars.
 */
export function createHangarCorrugatedTexture(
  maxAnisotropy: number,
  baseHex = '#c5ced8',
  repeatX = 6,
  repeatY = 2
): THREE.CanvasTexture {
  const size = 256;
  const [canvas, ctx] = makeCanvas(size, size);
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, size, size);

  // Vertical corrugated sheet ribs
  const ribW = 8;
  for (let x = 0; x < size; x += ribW) {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.fillRect(x, 0, 2, size);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.12)';
    ctx.fillRect(x + 4, 0, 3, size);
  }

  // Horizontal structural sheet panel seams
  ctx.fillStyle = 'rgba(15, 23, 42, 0.18)';
  ctx.fillRect(0, size * 0.5 - 1, size, 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
  ctx.fillRect(0, size * 0.5 + 1, size, 1);

  return finalizeColorTexture(canvas, maxAnisotropy, repeatX, repeatY);
}

/**
 * Concrete hangar bay floor texture with slab joints, yellow safety perimeter and service bay lines.
 */
export function createHangarFloorTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 512;
  const [canvas, ctx] = makeCanvas(size, size);

  ctx.fillStyle = '#535d68';
  ctx.fillRect(0, 0, size, size);

  // Subtle concrete aggregate & workshop tire wear
  let seed = 4099;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 3600; i++) {
    const x = nextRand() * size;
    const y = nextRand() * size;
    const s = 1 + nextRand() * 2.5;
    ctx.fillStyle = nextRand() > 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(15,23,42,0.055)';
    ctx.fillRect(x, y, s, s);
  }

  // Concrete expansion grid
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.25)';
  ctx.lineWidth = 2;
  for (let g = 0; g <= size; g += 128) {
    ctx.beginPath();
    ctx.moveTo(g, 0);
    ctx.lineTo(g, size);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, g);
    ctx.lineTo(size, g);
    ctx.stroke();
  }

  // Yellow safety bay border & central nose-wheel guide line (+Y is front portal)
  ctx.strokeStyle = '#facc15';
  ctx.lineWidth = 8;
  ctx.strokeRect(30, 30, size - 60, size - 60);

  // Dashed yellow equipment clearance inner line
  ctx.save();
  ctx.setLineDash([16, 12]);
  ctx.lineWidth = 4;
  ctx.strokeStyle = 'rgba(250, 204, 21, 0.72)';
  ctx.strokeRect(56, 56, size - 112, size - 112);
  ctx.restore();

  // Central lead-in taxi line from front portal toward rear maintenance zone
  ctx.fillStyle = '#facc15';
  ctx.fillRect(size / 2 - 4, 88, 8, size - 110);
  ctx.fillRect(size / 2 - 46, 120, 92, 8);

  // Threshold yellow/black hazard bar near front portal (bottom of UV = +Z front)
  const barY = size - 22;
  for (let x = 24; x < size - 24; x += 24) {
    ctx.fillStyle = ((x / 24) | 0) % 2 === 0 ? '#facc15' : '#1e293b';
    ctx.fillRect(x, barY, 24, 14);
  }

  return finalizeColorTexture(canvas, maxAnisotropy);
}

/**
 * Tiled tactical aviation asphalt tarmac texture with subtle aggregate grain & expansion seams.
 */
export function createAirbaseApronTexture(
  maxAnisotropy: number,
  repeatX = 12,
  repeatY = 10
): THREE.CanvasTexture {
  const size = 512;
  const [canvas, ctx] = makeCanvas(size, size);

  ctx.fillStyle = '#3d4550';
  ctx.fillRect(0, 0, size, size);

  // Subtle deterministic asphalt aggregate speckle
  let seed = 1337;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 4200; i++) {
    const x = nextRand() * size;
    const y = nextRand() * size;
    const s = 1 + nextRand() * 2.2;
    const bright = nextRand() > 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(10,15,24,0.065)';
    ctx.fillStyle = bright;
    ctx.fillRect(x, y, s, s);
  }

  // Subtle concrete/tarmac expansion slab grid
  ctx.strokeStyle = 'rgba(18, 24, 34, 0.24)';
  ctx.lineWidth = 2;
  for (let g = 0; g < size; g += 128) {
    ctx.beginPath();
    ctx.moveTo(g, 0);
    ctx.lineTo(g, size);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, g);
    ctx.lineTo(size, g);
    ctx.stroke();
  }

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.03)';
  ctx.lineWidth = 1;
  for (let g = 64; g < size; g += 128) {
    ctx.beginPath();
    ctx.moveTo(g, 0);
    ctx.lineTo(g, size);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, g);
    ctx.lineTo(size, g);
    ctx.stroke();
  }

  return finalizeColorTexture(canvas, maxAnisotropy, repeatX, repeatY);
}

/**
 * Draws crisp high-contrast stencil lettering ("ROTOR OPS HQ") onto the main front tarmac decal.
 */
export function drawAirbaseFloorSignCanvas(
  ctx: CanvasRenderingContext2D,
  companyName = 'ROTOR OPS'
): void {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  ctx.clearRect(0, 0, w, h);

  const cleanName = (companyName || 'ROTOR OPS').trim().toUpperCase();
  const label = cleanName.endsWith('HQ') ? cleanName : `${cleanName.slice(0, 18)} HQ`;
  const fontSize = label.length > 16 ? 78 : label.length > 12 ? 92 : 108;

  ctx.save();
  ctx.font = `800 ${fontSize}px "Chakra Petch", "Arial Black", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  // Subtle worn asphalt shadow outline for razor-sharp readability
  ctx.lineWidth = 10;
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.35)';
  ctx.strokeText(label, w / 2, h / 2);

  ctx.fillStyle = 'rgba(248, 250, 252, 0.94)';
  ctx.fillText(label, w / 2, h / 2);

  // Crisp tactical yellow accent bars flanking the floor stencil
  ctx.fillStyle = 'rgba(250, 204, 21, 0.88)';
  ctx.fillRect(36, h - 22, w - 72, 8);
  ctx.restore();
}

export function createAirbaseFloorSignTexture(
  maxAnisotropy: number,
  companyName = 'ROTOR OPS'
): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(1024, 256);
  drawAirbaseFloorSignCanvas(ctx, companyName);
  return finalizeColorTexture(canvas, maxAnisotropy);
}

/**
 * Woven metallic chain-link fence texture (opaque wires on transparent background for alphaTest rendering).
 */
export function createChainLinkFenceTexture(
  maxAnisotropy: number,
  repeatX = 16,
  repeatY = 4
): THREE.CanvasTexture {
  const size = 128;
  const [canvas, ctx] = makeCanvas(size, size);
  ctx.clearRect(0, 0, size, size);

  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 4.5;
  ctx.lineCap = 'square';

  const step = 32;
  for (let offset = -size; offset <= size * 2; offset += step) {
    ctx.beginPath();
    ctx.moveTo(offset, 0);
    ctx.lineTo(offset + size, size);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(offset, size);
    ctx.lineTo(offset + size, 0);
    ctx.stroke();
  }

  // Highlight crossing wire glints
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.65)';
  ctx.lineWidth = 1.6;
  for (let offset = -size; offset <= size * 2; offset += step) {
    ctx.beginPath();
    ctx.moveTo(offset - 1, 0);
    ctx.lineTo(offset + size - 1, size);
    ctx.stroke();
  }

  return finalizeColorTexture(canvas, maxAnisotropy, repeatX, repeatY);
}

/**
 * Soft radial drop shadow + crisp circular landing reticle projected below the helicopter.
 */
export function createLandingMarkerTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const [canvas, ctx] = makeCanvas(size, size);
  const cx = size / 2;
  const cy = size / 2;

  const grad = ctx.createRadialGradient(cx, cy, 8, cx, cy, 98);
  grad.addColorStop(0, 'rgba(8, 15, 28, 0.62)');
  grad.addColorStop(0.55, 'rgba(8, 15, 28, 0.28)');
  grad.addColorStop(1, 'rgba(8, 15, 28, 0.0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(cx, cy, 100, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
  ctx.lineWidth = 6;
  ctx.setLineDash([20, 12]);
  ctx.beginPath();
  ctx.arc(cx, cy, 112, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(cx - 24, cy);
  ctx.lineTo(cx - 8, cy);
  ctx.moveTo(cx + 8, cy);
  ctx.lineTo(cx + 24, cy);
  ctx.moveTo(cx, cy - 24);
  ctx.lineTo(cx, cy - 8);
  ctx.moveTo(cx, cy + 8);
  ctx.lineTo(cx, cy + 24);
  ctx.stroke();

  return finalizeColorTexture(canvas, maxAnisotropy);
}

/**
 * Translucent streaked rotor motion-blur disc texture for high-RPM main and tail rotors.
 */
export function createRotorBlurTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const [canvas, ctx] = makeCanvas(size, size);
  const cx = size / 2;
  const cy = size / 2;

  // Base soft motion disc
  const grad = ctx.createRadialGradient(cx, cy, 14, cx, cy, 124);
  grad.addColorStop(0, 'rgba(30, 41, 59, 0.08)');
  grad.addColorStop(0.58, 'rgba(30, 41, 59, 0.20)');
  grad.addColorStop(0.84, 'rgba(51, 65, 85, 0.26)');
  grad.addColorStop(0.91, 'rgba(250, 204, 21, 0.42)');
  grad.addColorStop(0.96, 'rgba(250, 204, 21, 0.56)');
  grad.addColorStop(1, 'rgba(250, 204, 21, 0.0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(cx, cy, 124, 0, Math.PI * 2);
  ctx.fill();

  // Radial swept blade motion wedges so spinning disc reads as genuine high-speed rotation
  const sectors = 4;
  for (let i = 0; i < sectors; i++) {
    const startA = (i * Math.PI * 2) / sectors;
    const endA = startA + 0.58;
    const sweepGrad = ctx.createRadialGradient(cx, cy, 18, cx, cy, 122);
    sweepGrad.addColorStop(0, 'rgba(15, 23, 42, 0.0)');
    sweepGrad.addColorStop(0.45, 'rgba(15, 23, 42, 0.26)');
    sweepGrad.addColorStop(0.85, 'rgba(15, 23, 42, 0.34)');
    sweepGrad.addColorStop(0.95, 'rgba(253, 224, 71, 0.48)');
    sweepGrad.addColorStop(1, 'rgba(253, 224, 71, 0.0)');

    ctx.fillStyle = sweepGrad;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, 122, startA, endA);
    ctx.closePath();
    ctx.fill();
  }

  // Subtle concentric rotor sheen ring
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, 94, 0, Math.PI * 2);
  ctx.stroke();

  return finalizeColorTexture(canvas, maxAnisotropy);
}

/**
 * Seamless 512x512 organic Amazonian Rainforest floor texture:
 * rich humid dark soil, emerald moss cushions, fallen dry tropical leaves, twigs & surface roots.
 */
export function createAmazonFloorTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 512;
  const [canvas, ctx] = makeCanvas(size, size);

  // Deterministic PRNG for seamless repeatable organic detail
  let seed = 918273645;
  const rand = (): number => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  // Helper to draw seamlessly tiled across all 9 wrapped offsets
  const drawWrapped = (fn: (ox: number, oy: number) => void): void => {
    for (let dx = -size; dx <= size; dx += size) {
      for (let dy = -size; dy <= size; dy += size) {
        fn(dx, dy);
      }
    }
  };

  // 1. Rich humid rainforest loam base
  ctx.fillStyle = '#2b2217';
  ctx.fillRect(0, 0, size, size);

  // 2. Soft humus, wet dark earth & rich soil mottling
  const soilColors = [
    'rgba(28, 21, 14, 0.55)',
    'rgba(48, 35, 22, 0.45)',
    'rgba(34, 46, 23, 0.42)',
    'rgba(22, 32, 16, 0.48)',
    'rgba(60, 44, 26, 0.36)',
  ];
  for (let i = 0; i < 110; i++) {
    const cx = rand() * size;
    const cy = rand() * size;
    const r = 24 + rand() * 64;
    const col = soilColors[Math.floor(rand() * soilColors.length)];
    drawWrapped((ox, oy) => {
      const gx = cx + ox;
      const gy = cy + oy;
      if (gx + r < 0 || gx - r > size || gy + r < 0 || gy - r > size) return;
      const grad = ctx.createRadialGradient(gx, gy, r * 0.12, gx, gy, r);
      grad.addColorStop(0, col);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(gx, gy, r, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  // 3. Lush emerald, olive moss cushions & organic grassy turf bands ("faixas de relva")
  const mossColors = [
    ['rgba(29, 64, 24, 0.64)', 'rgba(22, 48, 19, 0.0)'],
    ['rgba(44, 88, 31, 0.56)', 'rgba(28, 56, 22, 0.0)'],
    ['rgba(62, 102, 34, 0.48)', 'rgba(38, 66, 22, 0.0)'],
    ['rgba(78, 114, 40, 0.42)', 'rgba(42, 70, 24, 0.0)'],
    ['rgba(24, 52, 22, 0.65)', 'rgba(18, 38, 16, 0.0)'],
  ];
  for (let i = 0; i < 125; i++) {
    const cx = rand() * size;
    const cy = rand() * size;
    const rx = 20 + rand() * 58;
    const ry = 14 + rand() * 44;
    const rot = rand() * Math.PI;
    const [c0, c1] = mossColors[Math.floor(rand() * mossColors.length)];
    drawWrapped((ox, oy) => {
      const gx = cx + ox;
      const gy = cy + oy;
      const mr = Math.max(rx, ry);
      if (gx + mr < 0 || gx - mr > size || gy + mr < 0 || gy - mr > size) return;
      ctx.save();
      ctx.translate(gx, gy);
      ctx.rotate(rot);
      ctx.scale(1, ry / rx);
      const grad = ctx.createRadialGradient(0, 0, rx * 0.14, 0, 0, rx);
      grad.addColorStop(0, c0);
      grad.addColorStop(1, c1);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, rx, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    });
  }

  // 3B. Fine woven grass-blade strips across turf patches (natural "relva" texture)
  ctx.lineCap = 'round';
  const grassStrokes = [
    'rgba(58, 104, 34, 0.48)',
    'rgba(74, 118, 42, 0.44)',
    'rgba(44, 82, 28, 0.52)',
    'rgba(92, 122, 44, 0.36)',
  ];
  for (let i = 0; i < 420; i++) {
    const gx0 = rand() * size;
    const gy0 = rand() * size;
    const gAng = -Math.PI * 0.5 + (rand() - 0.5) * 1.4;
    const gLen = 5 + rand() * 11;
    const gx1 = gx0 + Math.cos(gAng) * gLen;
    const gy1 = gy0 + Math.sin(gAng) * gLen;
    const col = grassStrokes[Math.floor(rand() * grassStrokes.length)];
    drawWrapped((ox, oy) => {
      const sx0 = gx0 + ox;
      const sy0 = gy0 + oy;
      if (sx0 < -14 || sx0 > size + 14 || sy0 < -14 || sy0 > size + 14) return;
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.1 + rand() * 1.1;
      ctx.beginPath();
      ctx.moveTo(sx0, sy0);
      ctx.lineTo(gx1 + ox, gy1 + oy);
      ctx.stroke();
    });
  }

  // 4. Tangled dark surface roots & fallen twigs
  for (let i = 0; i < 66; i++) {
    const x0 = rand() * size;
    const y0 = rand() * size;
    const ang = rand() * Math.PI * 2;
    const len = 28 + rand() * 88;
    const mx = x0 + Math.cos(ang + (rand() - 0.5) * 0.6) * len * 0.52;
    const my = y0 + Math.sin(ang + (rand() - 0.5) * 0.6) * len * 0.52;
    const x1 = x0 + Math.cos(ang) * len;
    const y1 = y0 + Math.sin(ang) * len;
    const lw = 1.6 + rand() * 4.2;
    const rootTone = rand() > 0.45 ? 'rgba(54, 37, 22, 0.72)' : 'rgba(35, 24, 14, 0.78)';
    const hiTone = 'rgba(84, 62, 38, 0.34)';
    drawWrapped((ox, oy) => {
      const minX = Math.min(x0, mx, x1) + ox;
      const maxX = Math.max(x0, mx, x1) + ox;
      const minY = Math.min(y0, my, y1) + oy;
      const maxY = Math.max(y0, my, y1) + oy;
      if (maxX < -8 || minX > size + 8 || maxY < -8 || minY > size + 8) return;
      ctx.strokeStyle = rootTone;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(x0 + ox, y0 + oy);
      ctx.quadraticCurveTo(mx + ox, my + oy, x1 + ox, y1 + oy);
      ctx.stroke();

      ctx.strokeStyle = hiTone;
      ctx.lineWidth = Math.max(0.8, lw * 0.38);
      ctx.beginPath();
      ctx.moveTo(x0 + ox - 0.8, y0 + oy - 0.8);
      ctx.quadraticCurveTo(mx + ox - 0.8, my + oy - 0.8, x1 + ox - 0.8, y1 + oy - 0.8);
      ctx.stroke();
    });
  }

  // 5. Dense carpet of serapilheira (fallen ochre, amber, russet & olive tropical leaves)
  const leafColors = [
    '#664321',
    '#7d5428',
    '#96642b',
    '#a3752c',
    '#4c331a',
    '#3e4f21',
    '#7c4324',
    '#5c6626',
    '#2f5924',
    '#49371e',
  ];
  for (let i = 0; i < 820; i++) {
    const lx = rand() * size;
    const ly = rand() * size;
    const lw = 3.2 + rand() * 7.4;
    const lh = 1.7 + rand() * 3.6;
    const rot = rand() * Math.PI * 2;
    const col = leafColors[Math.floor(rand() * leafColors.length)];
    drawWrapped((ox, oy) => {
      const gx = lx + ox;
      const gy = ly + oy;
      if (gx < -12 || gx > size + 12 || gy < -12 || gy > size + 12) return;
      ctx.save();
      ctx.translate(gx, gy);
      ctx.rotate(rot);
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.ellipse(0, 0, lw, lh, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    });
  }

  // 6. Fine organic micro-grain & damp pebbles/moss specks
  for (let i = 0; i < 1400; i++) {
    const px = rand() * size;
    const py = rand() * size;
    const pr = 0.8 + rand() * 2.1;
    const pick = rand();
    ctx.fillStyle =
      pick < 0.32
        ? 'rgba(18, 14, 9, 0.42)'
        : pick < 0.68
          ? 'rgba(64, 108, 42, 0.40)'
          : 'rgba(142, 96, 46, 0.34)';
    ctx.fillRect(px, py, pr, pr);
  }

  const tex = finalizeColorTexture(canvas, maxAnisotropy, 1, 1, false);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

/**
 * Woven offshore helideck perimeter safety net texture (alpha-tested diamond rope grid)
 */
export function createHelideckNetTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 128;
  const [canvas, ctx] = makeCanvas(size, size);
  ctx.clearRect(0, 0, size, size);

  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 5;
  const step = 32;
  for (let i = -size; i <= size * 2; i += step) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + size, size);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(i + size, 0);
    ctx.lineTo(i, size);
    ctx.stroke();
  }

  // Outer frame ropes
  ctx.fillStyle = '#eab308';
  ctx.fillRect(0, 0, size, 8);
  ctx.fillRect(0, size - 8, size, 8);

  return finalizeColorTexture(canvas, maxAnisotropy, 24, 1, true);
}

function makeTexSeededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function paintAsphaltGrain(
  ctx: CanvasRenderingContext2D,
  size: number,
  baseHex: string,
  seed: number,
  laneWearCenters: number[]
): void {
  const rand = makeTexSeededRand(seed);
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, size, size);

  // Subtle longitudinal tire-wear tracks along active lanes
  for (const cx of laneWearCenters) {
    const grad = ctx.createLinearGradient(cx - 26, 0, cx + 26, 0);
    grad.addColorStop(0, 'rgba(15, 20, 28, 0)');
    grad.addColorStop(0.5, 'rgba(12, 16, 23, 0.24)');
    grad.addColorStop(1, 'rgba(15, 20, 28, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(cx - 26, 0, 52, size);
  }

  // Fine mineral aggregate speckle (wrapped vertically for seamless tiling)
  for (let i = 0; i < 4200; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const w = 1 + rand() * 1.8;
    const bright = rand();
    ctx.fillStyle =
      bright > 0.6
        ? 'rgba(165, 178, 196, 0.11)'
        : bright > 0.28
          ? 'rgba(105, 118, 136, 0.09)'
          : 'rgba(12, 16, 22, 0.20)';
    ctx.fillRect(x, y, w, w);
  }
}

/**
 * Crisp seamless asphalt textures for urban main avenues (2-3 lanes/dir),
 * neighborhood secondary streets (2-way), and inter-biome highways.
 * U = across road width [0..1], V = along road length (RepeatWrapping).
 */
export function createRoadSurfaceTexture(
  maxAnisotropy: number,
  variant: 'avenue' | 'street' | 'highway'
): THREE.CanvasTexture {
  const size = 512;
  const [canvas, ctx] = makeCanvas(size, size);

  if (variant === 'avenue') {
    // 6-lane metropolitan avenue (3 lanes per direction, double yellow centerline)
    paintAsphaltGrain(
      ctx,
      size,
      '#28303b',
      9011,
      [78, 146, 212, 300, 366, 434]
    );

    // Asphalt curb gutter shadow on edges
    ctx.fillStyle = 'rgba(12, 16, 22, 0.35)';
    ctx.fillRect(0, 0, 14, size);
    ctx.fillRect(size - 14, 0, 14, size);

    // Crisp outer white edge lines
    ctx.fillStyle = '#e8eef5';
    ctx.fillRect(16, 0, 7, size);
    ctx.fillRect(size - 23, 0, 7, size);

    // Double continuous yellow centerline
    ctx.fillStyle = '#facc15';
    ctx.fillRect(size * 0.5 - 10, 0, 7, size);
    ctx.fillRect(size * 0.5 + 3, 0, 7, size);

    // Dashed white lane dividers (2 dividers per side -> 3 lanes per direction)
    ctx.fillStyle = '#e2e8f0';
    const laneDividers = [104, 180, 332, 408];
    const dashStep = size / 4;
    for (const lx of laneDividers) {
      for (let d = 0; d < 4; d++) {
        ctx.fillRect(lx - 3, d * dashStep + 14, 6, dashStep * 0.48);
      }
    }
  } else if (variant === 'street') {
    // Secondary two-way neighborhood street with dashed yellow centerline
    paintAsphaltGrain(ctx, size, '#2c3542', 9022, [155, 357]);

    ctx.fillStyle = 'rgba(12, 16, 22, 0.30)';
    ctx.fillRect(0, 0, 14, size);
    ctx.fillRect(size - 14, 0, 14, size);

    // Crisp outer white edge lines
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(16, 0, 8, size);
    ctx.fillRect(size - 24, 0, 8, size);

    // Dashed yellow center divider
    ctx.fillStyle = '#fde047';
    const dashStep = size / 4;
    for (let d = 0; d < 4; d++) {
      ctx.fillRect(size * 0.5 - 4, d * dashStep + 16, 8, dashStep * 0.5);
    }
  } else {
    // Inter-biome highway: weathered asphalt shoulders + double yellow center + crisp white shoulder lines
    paintAsphaltGrain(ctx, size, '#262e39', 9033, [150, 362]);

    // Slightly lighter paved shoulder strips outside edge lines
    ctx.fillStyle = 'rgba(71, 85, 105, 0.25)';
    ctx.fillRect(0, 0, 32, size);
    ctx.fillRect(size - 32, 0, 32, size);

    // Solid white shoulder lines
    ctx.fillStyle = '#f1f5f9';
    ctx.fillRect(32, 0, 10, size);
    ctx.fillRect(size - 42, 0, 10, size);

    // Double yellow highway centerline (1 continuous + 1 dashed or clean double line)
    ctx.fillStyle = '#facc15';
    ctx.fillRect(size * 0.5 - 11, 0, 8, size);
    const dashStep = size / 4;
    for (let d = 0; d < 4; d++) {
      ctx.fillRect(size * 0.5 + 3, d * dashStep + 14, 8, dashStep * 0.54);
    }
  }

  const tex = finalizeColorTexture(canvas, maxAnisotropy, 1, 1, false);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

/**
 * Urban intersection pad with dark asphalt core, 4-way white pedestrian zebra
 * crosswalks, and crisp stop lines (PARE) on incoming right-hand lanes.
 */
export function createIntersectionTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 512;
  const [canvas, ctx] = makeCanvas(size, size);
  paintAsphaltGrain(ctx, size, '#272f3a', 9101, [160, 352]);

  const zebraDepth = 64;
  const edgePad = 14;
  const stripeW = 20;
  const stripeGap = 20;

  // Zebra pedestrian crosswalks on all 4 sides
  ctx.fillStyle = '#f1f5f9';
  for (let x = edgePad + 44; x <= size - edgePad - 64; x += stripeW + stripeGap) {
    // North & South crosswalks
    ctx.fillRect(x, edgePad, stripeW, zebraDepth);
    ctx.fillRect(x, size - edgePad - zebraDepth, stripeW, zebraDepth);
  }
  for (let y = edgePad + 44; y <= size - edgePad - 64; y += stripeW + stripeGap) {
    // West & East crosswalks
    ctx.fillRect(edgePad, y, zebraDepth, stripeW);
    ctx.fillRect(size - edgePad - zebraDepth, y, zebraDepth, stripeW);
  }

  // Stop bars (right-hand approaching lane half on each side)
  ctx.fillStyle = '#f8fafc';
  const barThick = 9;
  // North incoming (right half from driver perspective -> left side x < 250)
  ctx.fillRect(36, 4, size * 0.5 - 42, barThick);
  // South incoming (right side x > 262)
  ctx.fillRect(size * 0.5 + 6, size - 4 - barThick, size * 0.5 - 42, barThick);
  // West incoming (bottom half y > 262)
  ctx.fillRect(4, size * 0.5 + 6, barThick, size * 0.5 - 42);
  // East incoming (top half y < 250)
  ctx.fillRect(size - 4 - barThick, 36, barThick, size * 0.5 - 42);

  return finalizeColorTexture(canvas, maxAnisotropy);
}

/**
 * Circular roundabout (rotatória) asphalt texture mapped in planar XZ [0..1]
 * onto a RingGeometry with 2 curved lanes, dashed lane ring, and edge stripes.
 */
export function createRoundaboutTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 512;
  const [canvas, ctx] = makeCanvas(size, size);
  paintAsphaltGrain(ctx, size, '#262e39', 9202, []);

  const cx = size * 0.5;
  const cy = size * 0.5;

  // Outer white edge arcs ONLY along the 4 curved sidewalk corners (leaving N/S/E/W road entrances 100% open!)
  const outerR = size * 0.47;
  const mouthHalfAngle = 0.365; // ~21 deg clears 22m avenue width cleanly on 34m roundabout radius
  ctx.strokeStyle = '#f1f5f9';
  ctx.lineWidth = 7;
  for (let q = 0; q < 4; q++) {
    const a0 = q * (Math.PI * 0.5) + mouthHalfAngle;
    const a1 = (q + 1) * (Math.PI * 0.5) - mouthHalfAngle;
    ctx.beginPath();
    ctx.arc(cx, cy, outerR, a0, a1);
    ctx.stroke();
  }

  // Subtle dashed yield lines across the 4 cardinal road entrances
  ctx.save();
  ctx.strokeStyle = 'rgba(241, 245, 249, 0.78)';
  ctx.lineWidth = 5;
  ctx.setLineDash([10, 10]);
  for (let q = 0; q < 4; q++) {
    const cAng = q * (Math.PI * 0.5);
    ctx.beginPath();
    ctx.arc(cx, cy, outerR * 0.96, cAng - mouthHalfAngle * 0.82, cAng + mouthHalfAngle * 0.82);
    ctx.stroke();
  }
  ctx.restore();

  // Middle dashed lane divider ring
  ctx.save();
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 5;
  ctx.setLineDash([22, 18]);
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.34, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // Inner yellow safety ring bordering the central landscaped island
  ctx.strokeStyle = '#facc15';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.21, 0, Math.PI * 2);
  ctx.stroke();

  return finalizeColorTexture(canvas, maxAnisotropy);
}

/**
 * Light architectural concrete sidewalk paver tiles (+0.25m raised urban blocks).
 */
export function createSidewalkTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 512;
  const [canvas, ctx] = makeCanvas(size, size);
  const rand = makeTexSeededRand(9303);

  ctx.fillStyle = '#c2cbd6';
  ctx.fillRect(0, 0, size, size);

  const tiles = 8;
  const tile = size / tiles;
  for (let ty = 0; ty < tiles; ty++) {
    for (let tx = 0; tx < tiles; tx++) {
      const shade = Math.round((rand() - 0.5) * 14);
      const r = 194 + shade;
      const g = 202 + shade;
      const b = 212 + shade;
      ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
      ctx.fillRect(tx * tile + 2, ty * tile + 2, tile - 4, tile - 4);
    }
  }

  // Subtle concrete micro-grain
  for (let i = 0; i < 1600; i++) {
    ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.06)';
    ctx.fillRect(rand() * size, rand() * size, 2, 2);
  }

  // Crisp paver joint grid
  ctx.strokeStyle = 'rgba(71, 85, 105, 0.28)';
  ctx.lineWidth = 2;
  for (let i = 0; i <= tiles; i++) {
    const p = i * tile;
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, size);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(size, p);
    ctx.stroke();
  }

  const tex = finalizeColorTexture(canvas, maxAnisotropy, 1, 1, false);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

/**
 * Marked asphalt parking lot surface with crisp white parking stalls,
 * central driving aisle, and accessible bay accents.
 */
export function createParkingLotTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 512;
  const [canvas, ctx] = makeCanvas(size, size);
  paintAsphaltGrain(ctx, size, '#2a333f', 9404, [256]);

  // Yellow perimeter frame border
  ctx.strokeStyle = '#facc15';
  ctx.lineWidth = 7;
  ctx.strokeRect(8, 8, size - 16, size - 16);

  // Double parking stall bays on left & right halves separated by center driving lane
  ctx.fillStyle = '#f1f5f9';
  const rows = 6;
  const padY = 26;
  const rowStep = (size - padY * 2) / rows;
  for (let r = 0; r <= rows; r++) {
    const y = padY + r * rowStep;
    // Left bays
    ctx.fillRect(18, y - 2, 138, 4);
    // Right bays
    ctx.fillRect(size - 156, y - 2, 138, 4);
  }
  // Vertical bay backstop lines
  ctx.fillRect(18, padY, 5, size - padY * 2);
  ctx.fillRect(size - 23, padY, 5, size - padY * 2);

  // Accessible parking blue accent stall
  ctx.fillStyle = 'rgba(37, 99, 235, 0.55)';
  ctx.fillRect(24, padY + 4, 130, rowStep - 8);
  ctx.fillStyle = '#e0f2fe';
  ctx.fillRect(78, padY + rowStep * 0.35, 22, rowStep * 0.3);

  // Central aisle dashed yellow guide line
  ctx.fillStyle = 'rgba(250, 204, 21, 0.72)';
  for (let y = 38; y < size - 48; y += 52) {
    ctx.fillRect(size * 0.5 - 3, y, 6, 26);
  }

  const tex = finalizeColorTexture(canvas, maxAnisotropy, 1, 1, false);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

/**
 * Coastal boardwalk (Calçadão da Orla) stone mosaic paver texture with sunlit cream
 * center paving and dark basalt wave/edge borders.
 */
export function createBoardwalkTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 512;
  const [canvas, ctx] = makeCanvas(size, size);
  const rand = makeTexSeededRand(9505);

  ctx.fillStyle = '#dfd9ce';
  ctx.fillRect(0, 0, size, size);

  // Granite edge curbs on left & right of boardwalk
  ctx.fillStyle = '#9aa5b1';
  ctx.fillRect(0, 0, 28, size);
  ctx.fillRect(size - 28, 0, 28, size);

  // Decorative dark basalt wave band along coastal promenade
  ctx.fillStyle = '#2d3748';
  ctx.beginPath();
  for (let y = 0; y <= size; y += 8) {
    const x = 110 + Math.sin((y / size) * Math.PI * 4) * 32;
    if (y === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  for (let y = size; y >= 0; y -= 8) {
    const x = 166 + Math.sin((y / size) * Math.PI * 4) * 32;
    ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();

  // Mirror subtle band on inland side
  ctx.beginPath();
  for (let y = 0; y <= size; y += 8) {
    const x = size - 166 + Math.sin((y / size) * Math.PI * 4) * 32;
    if (y === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  for (let y = size; y >= 0; y -= 8) {
    const x = size - 110 + Math.sin((y / size) * Math.PI * 4) * 32;
    ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();

  // Subtle Portuguese-stone micro-speckle
  for (let i = 0; i < 2400; i++) {
    ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.12)' : 'rgba(30,41,59,0.08)';
    ctx.fillRect(rand() * size, rand() * size, 2.5, 2.5);
  }

  const tex = finalizeColorTexture(canvas, maxAnisotropy, 1, 1, false);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

