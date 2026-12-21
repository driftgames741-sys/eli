import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import {
  Anchor,
  Compass,
  Droplets,
  EyeOff,
  Flashlight,
  Layers,
  Map as MapIcon,
  Maximize2,
  Minimize2,
  Pause,
  Power,
  Shield,
  Siren,
  Sparkles,
  Wrench,
  Zap,
} from 'lucide-react';
import type { GraphicsQuality, TelemetryState, TouchFlightInput } from '../game/types';

type TouchSlotKind =
  | 'left_stick'
  | 'right_stick'
  | 'camera'
  | 'btn_boost'
  | 'btn_dump'
  | 'btn_action'
  | 'btn_engine'
  | 'btn_assist'
  | 'btn_orbit'
  | 'btn_light'
  | 'btn_squad'
  | 'btn_hangar'
  | 'btn_map'
  | 'btn_duty'
  | 'btn_quality'
  | 'btn_full'
  | 'btn_fs'
  | 'btn_pause'
  | 'btn_hide';

interface TouchSlot {
  kind: TouchSlotKind;
  x: number;
  y: number;
}

interface TouchControlsProps {
  telemetry: TelemetryState;
  onTouchInput: (partial: Partial<TouchFlightInput>) => void;
  onOrbitDrag: (dx: number, dy: number) => void;
  onZoomOrbit: (scaleFactor: number) => void;
  onToggleEngine: () => void;
  onToggleFlightAssist: () => void;
  onToggleOrbitCamera: () => void;
  onToggleSearchlight: () => void;
  onToggleWingmenSpotlight: () => void;
  onOpenHangar: () => void;
  onOpenFullMap: () => void;
  onToggleDuty: () => void;
  onContextAction: () => void;
  onTogglePause: () => void;
  onHideTouch: () => void;
  onCycleGraphicsQuality: () => void;
  onToggleFullWorldMode: () => void;
  isFullscreen: boolean;
  fullscreenSupported: boolean;
  onToggleFullscreen: () => void;
}

interface MultiTouchButtonProps {
  slotKind: TouchSlotKind;
  activePointersRef: MutableRefObject<Map<number, TouchSlot>>;
  onPress?: () => void;
  onHoldChange?: (active: boolean) => void;
  className: string;
  title?: string;
  ariaLabel?: string;
  children: ReactNode;
}

function MultiTouchButton({
  slotKind,
  activePointersRef,
  onPress,
  onHoldChange,
  className,
  title,
  ariaLabel,
  children,
}: MultiTouchButtonProps) {
  const countHeld = () => {
    let n = 0;
    activePointersRef.current.forEach((slot) => {
      if (slot.kind === slotKind) n++;
    });
    return n;
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const hadAny = countHeld() > 0;
    activePointersRef.current.set(e.pointerId, {
      kind: slotKind,
      x: e.clientX,
      y: e.clientY,
    });
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore capture errors on older mobile webviews
    }
    if (!hadAny && onHoldChange) {
      onHoldChange(true);
    }
    if (onPress) {
      onPress();
    }
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const existing = activePointersRef.current.get(e.pointerId);
    if (!existing || existing.kind !== slotKind) return;
    e.stopPropagation();
    existing.x = e.clientX;
    existing.y = e.clientY;
  };

  const releasePointer = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const existing = activePointersRef.current.get(e.pointerId);
    if (!existing || existing.kind !== slotKind) return;
    e.stopPropagation();
    activePointersRef.current.delete(e.pointerId);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    if (onHoldChange && countHeld() === 0) {
      onHoldChange(false);
    }
  };

  return (
    <button
      type="button"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={releasePointer}
      onPointerCancel={releasePointer}
      onLostPointerCapture={releasePointer}
      title={title}
      aria-label={ariaLabel}
      className={`${className} touch-guard select-none`}
    >
      {children}
    </button>
  );
}

interface AnalogJoystickProps {
  slotKind: 'left_stick' | 'right_stick';
  activePointersRef: MutableRefObject<Map<number, TouchSlot>>;
  label: string;
  axisTop: string;
  axisBottom: string;
  axisLeft: string;
  axisRight: string;
  accentClass: string;
  ringActiveClass: string;
  onChange: (nx: number, ny: number) => void;
}

function AnalogJoystick({
  slotKind,
  activePointersRef,
  label,
  axisTop,
  axisBottom,
  axisLeft,
  axisRight,
  accentClass,
  ringActiveClass,
  onChange,
}: AnalogJoystickProps) {
  const baseRef = useRef<HTMLDivElement | null>(null);
  const knobRef = useRef<HTMLDivElement | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const centerRef = useRef<{ x: number; y: number; maxR: number }>({ x: 0, y: 0, maxR: 34 });
  const [engaged, setEngaged] = useState(false);

  const resetKnob = useCallback(() => {
    if (knobRef.current) {
      knobRef.current.style.transform = 'translate3d(0px, 0px, 0px)';
    }
    setEngaged(false);
    onChange(0, 0);
  }, [onChange]);

  const updateFromClient = useCallback(
    (clientX: number, clientY: number) => {
      const { x: cx, y: cy, maxR } = centerRef.current;
      let dx = clientX - cx;
      let dy = clientY - cy;
      const dist = Math.hypot(dx, dy);
      if (dist > maxR && dist > 0.001) {
        const ratio = maxR / dist;
        dx *= ratio;
        dy *= ratio;
      }
      if (knobRef.current) {
        knobRef.current.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0px)`;
      }
      const nx = Math.max(-1, Math.min(1, dx / Math.max(1, maxR)));
      const ny = Math.max(-1, Math.min(1, -dy / Math.max(1, maxR)));
      onChange(nx, ny);
    },
    [onChange]
  );

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (activePointerIdRef.current !== null) return;
    const base = baseRef.current;
    if (!base) return;
    const rect = base.getBoundingClientRect();
    centerRef.current = {
      x: rect.left + rect.width * 0.5,
      y: rect.top + rect.height * 0.5,
      maxR: rect.width * 0.36,
    };
    activePointerIdRef.current = e.pointerId;
    activePointersRef.current.set(e.pointerId, {
      kind: slotKind,
      x: e.clientX,
      y: e.clientY,
    });
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    setEngaged(true);
    updateFromClient(e.clientX, e.clientY);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    e.stopPropagation();
    const slot = activePointersRef.current.get(e.pointerId);
    if (slot) {
      slot.x = e.clientX;
      slot.y = e.clientY;
    }
    updateFromClient(e.clientX, e.clientY);
  };

  const handlePointerEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    e.stopPropagation();
    activePointersRef.current.delete(e.pointerId);
    activePointerIdRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    resetKnob();
  };

  useEffect(() => {
    return () => {
      if (activePointerIdRef.current !== null) {
        activePointersRef.current.delete(activePointerIdRef.current);
        activePointerIdRef.current = null;
      }
      onChange(0, 0);
    };
  }, [activePointersRef, onChange]);

  return (
    <div className="flex flex-col items-center gap-0.5 touch-guard">
      <span className="text-[7.5px] font-mono-tech font-bold tracking-wider text-slate-300/80 uppercase drop-shadow leading-none">
        {label}
      </span>
      <div
        ref={baseRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onLostPointerCapture={(e) => {
          if (activePointerIdRef.current === e.pointerId) {
            activePointersRef.current.delete(e.pointerId);
            activePointerIdRef.current = null;
            resetKnob();
          }
        }}
        role="application"
        aria-label={label}
        className={`relative w-[96px] h-[96px] sm:w-[106px] sm:h-[106px] rounded-full bg-slate-950/50 border-[1.5px] flex items-center justify-center shadow-lg transition-colors touch-guard ${
          engaged ? ringActiveClass : 'border-slate-500/45'
        }`}
      >
        <div className="absolute inset-x-3.5 top-1/2 h-px bg-slate-400/20 pointer-events-none" />
        <div className="absolute inset-y-3.5 left-1/2 w-px bg-slate-400/20 pointer-events-none" />
        <div className="absolute w-[62%] h-[62%] rounded-full border border-dashed border-slate-400/20 pointer-events-none" />

        <span className="absolute top-1 text-[7px] font-mono-tech font-bold text-slate-300/75 pointer-events-none">
          {axisTop}
        </span>
        <span className="absolute bottom-1 text-[7px] font-mono-tech font-bold text-slate-300/75 pointer-events-none">
          {axisBottom}
        </span>
        <span className="absolute left-1.5 text-[7px] font-mono-tech font-bold text-slate-300/75 pointer-events-none">
          {axisLeft}
        </span>
        <span className="absolute right-1.5 text-[7px] font-mono-tech font-bold text-slate-300/75 pointer-events-none">
          {axisRight}
        </span>

        <div
          ref={knobRef}
          className={`w-10 h-10 sm:w-11 sm:h-11 rounded-full border-[1.5px] shadow-md flex items-center justify-center pointer-events-none will-change-transform ${
            engaged ? accentClass : 'bg-slate-800/80 border-slate-300/55'
          }`}
        >
          <div className="w-3 h-3 rounded-full bg-white/80" />
        </div>
      </div>
    </div>
  );
}

const QUALITY_SHORT_LABELS: Record<GraphicsQuality, string> = {
  native: 'NAT',
  ultra: 'ULT',
  high: 'ALT',
  medium: 'MED',
  low: 'LEV',
};

export function TouchControls({
  telemetry,
  onTouchInput,
  onOrbitDrag,
  onZoomOrbit,
  onToggleEngine,
  onToggleFlightAssist,
  onToggleOrbitCamera,
  onToggleSearchlight,
  onToggleWingmenSpotlight,
  onOpenHangar,
  onOpenFullMap,
  onToggleDuty,
  onContextAction,
  onTogglePause,
  onHideTouch,
  onCycleGraphicsQuality,
  onToggleFullWorldMode,
  isFullscreen,
  fullscreenSupported,
  onToggleFullscreen,
}: TouchControlsProps) {
  const [boostHeld, setBoostHeld] = useState(false);
  const [dumpHeld, setDumpHeld] = useState(false);
  // Unified multi-touch pointer registry isolated per pointerId so simultaneous sticks/buttons/camera never cancel each other
  const activePointersRef = useRef<Map<number, TouchSlot>>(new Map());
  const pinchDistRef = useRef<number | null>(null);

  const isJet = telemetry.aircraftKind === 'jet';
  const engineActive = telemetry.engineStatus === 'RUNNING';
  const engineTransition =
    telemetry.engineStatus === 'STARTING' || telemetry.engineStatus === 'STOPPING';
  const isOrbit = telemetry.cameraMode === 'orbit';
  const flightAssistOn = telemetry.flightTuning.player.flightAssist;
  const isOnDuty = telemetry.dutyStatus === 'ON_DUTY';

  const handleLeftStick = useCallback(
    (nx: number, ny: number) => {
      onTouchInput({ collective: ny, strafe: nx });
    },
    [onTouchInput]
  );

  const handleRightStick = useCallback(
    (nx: number, ny: number) => {
      onTouchInput({ throttle: ny, yaw: -nx });
    },
    [onTouchInput]
  );

  const handleBoostHold = useCallback(
    (active: boolean) => {
      setBoostHeld(active);
      onTouchInput({ boost: active });
    },
    [onTouchInput]
  );

  const handleDumpHold = useCallback(
    (active: boolean) => {
      setDumpHeld(active);
      onTouchInput({ dumpWater: active });
    },
    [onTouchInput]
  );

  const getCameraPoints = () => {
    const pts: Array<{ x: number; y: number }> = [];
    activePointersRef.current.forEach((slot) => {
      if (slot.kind === 'camera') pts.push({ x: slot.x, y: slot.y });
    });
    return pts;
  };

  const handleCameraPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    activePointersRef.current.set(e.pointerId, {
      kind: 'camera',
      x: e.clientX,
      y: e.clientY,
    });
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    const pts = getCameraPoints();
    if (pts.length >= 2) {
      pinchDistRef.current = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    }
  };

  const handleCameraPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const slot = activePointersRef.current.get(e.pointerId);
    if (!slot || slot.kind !== 'camera') return;

    const dx = e.clientX - slot.x;
    const dy = e.clientY - slot.y;
    slot.x = e.clientX;
    slot.y = e.clientY;

    const pts = getCameraPoints();
    if (pts.length >= 2) {
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const lastDist = pinchDistRef.current;
      if (lastDist !== null && lastDist > 12 && dist > 12) {
        const scaleFactor = lastDist / dist;
        if (Math.abs(scaleFactor - 1) > 0.005) {
          onZoomOrbit(scaleFactor);
        }
      }
      pinchDistRef.current = dist;
    } else if (Math.abs(dx) + Math.abs(dy) > 0.25) {
      onOrbitDrag(dx, dy);
    }
  };

  const handleCameraPointerEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    const slot = activePointersRef.current.get(e.pointerId);
    if (!slot || slot.kind !== 'camera') return;
    activePointersRef.current.delete(e.pointerId);
    if (getCameraPoints().length < 2) {
      pinchDistRef.current = null;
    }
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
  };

  useEffect(() => {
    const ptrMap = activePointersRef.current;
    return () => {
      ptrMap.clear();
      onTouchInput({
        boost: false,
        dumpWater: false,
        collective: 0,
        strafe: 0,
        throttle: 0,
        yaw: 0,
      });
    };
  }, [onTouchInput]);

  return (
    <div className="fixed inset-0 z-[15] pointer-events-none select-none touch-guard">
      {/* === DEDICATED MULTI-TOUCH CAMERA ORBIT & PINCH ZOOM ZONE === */}
      <div
        onPointerDown={handleCameraPointerDown}
        onPointerMove={handleCameraPointerMove}
        onPointerUp={handleCameraPointerEnd}
        onPointerCancel={handleCameraPointerEnd}
        onLostPointerCapture={handleCameraPointerEnd}
        aria-label="Área de câmera orbital 360 graus"
        className="absolute inset-y-[14%] inset-x-[20%] pointer-events-auto touch-guard"
      />

      {/* === COMPACT SAFE-AREA FOREGROUND TOUCH HUD (~30% smaller, zero minimap overlap) === */}
      <div className="absolute inset-0 flex flex-col justify-between safe-area-touch pointer-events-none">
        {/* TOP QUICK BAR + SINGLE-LINE TELEMETRY (kept clear of top-right compact radar) */}
        <div className="flex flex-col items-center pr-[86px] sm:pr-[92px] pointer-events-none">
          <div className="pointer-events-auto flex items-center gap-1 bg-slate-950/66 border border-slate-500/40 rounded-lg px-1.5 py-0.5 shadow-md touch-guard">
            <MultiTouchButton
              slotKind="btn_hangar"
              activePointersRef={activePointersRef}
              onPress={onOpenHangar}
              className="flex items-center gap-0.5 px-1.5 py-1 rounded bg-amber-500/20 active:bg-amber-500/45 border border-amber-400/50 text-amber-200 font-display font-bold text-[8.5px] tracking-wider whitespace-nowrap cursor-pointer"
              title="Hangar e Frota"
            >
              <Wrench className="w-2.5 h-2.5" />
              <span>HANGAR</span>
            </MultiTouchButton>

            <MultiTouchButton
              slotKind="btn_map"
              activePointersRef={activePointersRef}
              onPress={onOpenFullMap}
              className="flex items-center gap-0.5 px-1.5 py-1 rounded bg-sky-500/20 active:bg-sky-500/45 border border-sky-400/50 text-sky-200 font-display font-bold text-[8.5px] tracking-wider whitespace-nowrap cursor-pointer"
              title="Mapa Tático"
            >
              <MapIcon className="w-2.5 h-2.5" />
              <span>MAPA</span>
            </MultiTouchButton>

            <MultiTouchButton
              slotKind="btn_duty"
              activePointersRef={activePointersRef}
              onPress={onToggleDuty}
              className={`flex items-center gap-0.5 px-1.5 py-1 rounded border font-display font-bold text-[8.5px] tracking-wider whitespace-nowrap cursor-pointer ${
                isOnDuty
                  ? 'bg-emerald-500/28 active:bg-emerald-500/45 border-emerald-400/65 text-emerald-200'
                  : 'bg-slate-800/80 active:bg-slate-700 border-slate-600/60 text-slate-200'
              }`}
              title="Alternar Serviço / Missão"
            >
              <Siren className="w-2.5 h-2.5" />
              <span>{isOnDuty ? 'EM MISSÃO' : 'SERVIÇO'}</span>
            </MultiTouchButton>

            <MultiTouchButton
              slotKind="btn_quality"
              activePointersRef={activePointersRef}
              onPress={onCycleGraphicsQuality}
              className={`flex items-center gap-0.5 px-1.5 py-1 rounded border font-mono-tech font-bold text-[8.5px] whitespace-nowrap cursor-pointer ${
                telemetry.graphicsQuality === 'native' || telemetry.graphicsQuality === 'ultra'
                  ? 'bg-violet-500/28 border-violet-400/60 text-violet-200'
                  : telemetry.graphicsQuality === 'high'
                    ? 'bg-sky-500/22 border-sky-400/50 text-sky-200'
                    : 'bg-slate-800/80 border-slate-600/60 text-slate-300'
              }`}
              title="Alternar Qualidade Gráfica (Nativo / Ultra / Alto / Médio / Leve)"
            >
              <Sparkles className="w-2.5 h-2.5" />
              <span>{QUALITY_SHORT_LABELS[telemetry.graphicsQuality]}</span>
            </MultiTouchButton>

            <MultiTouchButton
              slotKind="btn_full"
              activePointersRef={activePointersRef}
              onPress={onToggleFullWorldMode}
              className={`flex items-center gap-0.5 px-1.5 py-1 rounded border font-mono-tech font-bold text-[8.5px] whitespace-nowrap cursor-pointer ${
                telemetry.fullWorldMode
                  ? 'bg-sky-500/30 border-sky-300/80 text-sky-100'
                  : 'bg-slate-800/80 border-slate-600/60 text-slate-300'
              }`}
              title={
                telemetry.fullWorldMode
                  ? 'Alternar para Modo Otimizado'
                  : 'Ativar Mapa Completo (100% Renderizado)'
              }
            >
              <Layers className="w-2.5 h-2.5" />
              <span>{telemetry.fullWorldMode ? '100%' : 'OTIM'}</span>
            </MultiTouchButton>

            {fullscreenSupported && (
              <MultiTouchButton
                slotKind="btn_fs"
                activePointersRef={activePointersRef}
                onPress={onToggleFullscreen}
                className={`p-1 rounded border cursor-pointer ${
                  isFullscreen
                    ? 'bg-emerald-500/28 border-emerald-400/65 text-emerald-200'
                    : 'bg-slate-800/80 active:bg-slate-700 border-slate-600/60 text-slate-200'
                }`}
                title={isFullscreen ? 'Sair da Tela Cheia' : 'Tela Cheia'}
                ariaLabel={isFullscreen ? 'Sair da tela cheia' : 'Ativar tela cheia'}
              >
                {isFullscreen ? (
                  <Minimize2 className="w-3 h-3" />
                ) : (
                  <Maximize2 className="w-3 h-3" />
                )}
              </MultiTouchButton>
            )}

            <MultiTouchButton
              slotKind="btn_pause"
              activePointersRef={activePointersRef}
              onPress={onTogglePause}
              className="p-1 rounded bg-slate-800/80 active:bg-slate-700 border border-slate-600/60 text-slate-200 cursor-pointer"
              ariaLabel="Pausar"
            >
              <Pause className="w-3 h-3" />
            </MultiTouchButton>

            <MultiTouchButton
              slotKind="btn_hide"
              activePointersRef={activePointersRef}
              onPress={onHideTouch}
              className="p-1 rounded bg-slate-800/80 active:bg-slate-700 border border-slate-600/60 text-slate-300 cursor-pointer"
              title="Ocultar controles touch"
              ariaLabel="Ocultar controles touch"
            >
              <EyeOff className="w-3 h-3" />
            </MultiTouchButton>
          </div>

          {/* Ultra-compact single-row telemetry pill */}
          <div className="pointer-events-none mt-0.5 flex items-center gap-1.5 bg-slate-950/58 border border-slate-600/35 rounded px-2 py-[1px] text-[8px] font-mono-tech tabular-nums text-slate-200 shadow whitespace-nowrap">
            <span className={telemetry.maxPowerActive ? 'text-amber-300 font-bold' : 'text-slate-50 font-bold'}>
              {telemetry.speedKnots}KT
            </span>
            <span className="text-slate-600">·</span>
            <span className="text-slate-100 font-bold">{telemetry.altitudeFeet}FT</span>
            <span className="text-slate-600">·</span>
            <span
              className={
                telemetry.rotorRpmPercent >= 88
                  ? 'text-emerald-300 font-bold'
                  : telemetry.rotorRpmPercent > 0
                    ? 'text-amber-300 font-bold'
                    : 'text-slate-400 font-bold'
              }
            >
              {telemetry.rotorRpmPercent}%{isJet ? 'N1' : 'R'}
            </span>
            <span className="text-slate-600">·</span>
            <span className={telemetry.fuelPercent <= 20 ? 'text-red-400 font-bold' : 'text-amber-300 font-bold'}>
              F{telemetry.fuelPercent}%
            </span>
            <span className="text-slate-600">·</span>
            <span className={telemetry.hullPercent <= 35 ? 'text-red-400 font-bold' : 'text-emerald-300 font-bold'}>
              H{telemetry.hullPercent}%
            </span>
            <span className="text-slate-600">·</span>
            {isJet ? (
              <span className={telemetry.maxPowerActive ? 'text-orange-300 font-bold' : 'text-sky-300 font-bold'}>
                T{telemetry.jetThrottlePercent}%
              </span>
            ) : (
              <span className="text-sky-300 font-bold">W{telemetry.bucketWaterPercent}%</span>
            )}
            <span className="text-slate-600">·</span>
            <span
              className={
                telemetry.fps >= 50
                  ? 'text-emerald-300 font-semibold'
                  : telemetry.fps >= 30
                    ? 'text-amber-300 font-semibold'
                    : 'text-red-400 font-semibold'
              }
            >
              {telemetry.fps}FPS
            </span>
          </div>

          {telemetry.fullWorldMode && (
            <div className="pointer-events-auto mt-0.5 flex items-center gap-1.5 bg-slate-950/68 border border-sky-400/45 rounded px-2 py-[1px] text-[8px] font-mono-tech tabular-nums text-sky-100 shadow whitespace-nowrap">
              <span className="font-bold text-amber-300">{telemetry.frameTimeMs.toFixed(1)}ms</span>
              <span className="text-slate-600">·</span>
              <span className="text-sky-200">{telemetry.drawCalls}c</span>
              <span className="text-slate-600">·</span>
              <span className="text-violet-200">{Math.round(telemetry.triangles / 1000)}kt</span>
              <span className="text-slate-600">·</span>
              <span className="text-amber-200">
                {Math.round(telemetry.activeInstances / 1000)}ki
              </span>
              <MultiTouchButton
                slotKind="btn_full"
                activePointersRef={activePointersRef}
                onPress={onToggleFullWorldMode}
                className="ml-0.5 px-1 rounded bg-sky-500/35 border border-sky-300/70 text-[7.5px] font-bold text-white cursor-pointer"
              >
                OTIM.
              </MultiTouchButton>
            </div>
          )}
        </div>

        {/* BOTTOM LEFT & RIGHT COMPACT MULTI-TOUCH THUMB CLUSTERS */}
        <div className="flex items-end justify-between gap-2 pointer-events-none">
          {/* LEFT THUMB CLUSTER */}
          <div className="pointer-events-auto flex flex-col items-start gap-1.5 touch-guard">
            <div className="flex items-center gap-1">
              <MultiTouchButton
                slotKind="btn_boost"
                activePointersRef={activePointersRef}
                onHoldChange={handleBoostHold}
                className={`flex items-center gap-0.5 px-2 py-1 rounded-md border font-display font-bold text-[9px] tracking-wider shadow cursor-pointer ${
                  boostHeld
                    ? 'bg-amber-500/42 border-amber-300 text-amber-50'
                    : 'bg-slate-950/62 border-slate-500/45 text-slate-200'
                }`}
              >
                <Zap className="w-3 h-3 text-amber-300" />
                <span>{isJet ? 'AB' : 'BOOST'}</span>
              </MultiTouchButton>

              {!isJet && (
                <MultiTouchButton
                  slotKind="btn_dump"
                  activePointersRef={activePointersRef}
                  onHoldChange={handleDumpHold}
                  className={`flex items-center gap-0.5 px-2 py-1 rounded-md border font-display font-bold text-[9px] tracking-wider shadow cursor-pointer ${
                    dumpHeld
                      ? 'bg-sky-500/45 border-sky-300 text-sky-50'
                      : 'bg-slate-950/62 border-slate-500/45 text-sky-200'
                  }`}
                >
                  <Droplets className="w-3 h-3" />
                  <span>ÁGUA</span>
                </MultiTouchButton>
              )}

              <MultiTouchButton
                slotKind="btn_action"
                activePointersRef={activePointersRef}
                onPress={onContextAction}
                className="flex items-center gap-0.5 px-2 py-1 rounded-md bg-slate-950/62 active:bg-emerald-500/35 border border-slate-500/45 text-emerald-200 font-display font-bold text-[9px] tracking-wider shadow cursor-pointer"
              >
                <Anchor className="w-3 h-3" />
                <span>{isJet ? 'TREM' : 'AÇÃO'}</span>
              </MultiTouchButton>
            </div>

            <AnalogJoystick
              slotKind="left_stick"
              activePointersRef={activePointersRef}
              label={isJet ? 'ARFAGEM / ROL' : 'COLETIVO / LAT'}
              axisTop={isJet ? 'SUB' : '↑'}
              axisBottom={isJet ? 'DES' : '↓'}
              axisLeft="←"
              axisRight="→"
              accentClass="bg-sky-500/80 border-sky-200"
              ringActiveClass="border-sky-400/85 bg-slate-950/68"
              onChange={handleLeftStick}
            />
          </div>

          {/* RIGHT THUMB CLUSTER: Single compact row strictly below Minimap zone */}
          <div className="pointer-events-auto flex flex-col items-end gap-1.5 touch-guard">
            <div className="flex flex-nowrap items-center gap-1">
              <MultiTouchButton
                slotKind="btn_engine"
                activePointersRef={activePointersRef}
                onPress={onToggleEngine}
                className={`flex items-center gap-0.5 px-1.5 py-1 rounded-md border font-display font-bold text-[8.5px] tracking-wide shadow cursor-pointer whitespace-nowrap ${
                  engineActive
                    ? 'bg-emerald-500/32 border-emerald-400/70 text-emerald-100'
                    : engineTransition
                      ? 'bg-amber-500/32 border-amber-400/70 text-amber-100'
                      : 'bg-slate-950/62 border-slate-500/45 text-slate-200'
                }`}
              >
                <Power className="w-2.5 h-2.5" />
                <span>MOTOR</span>
              </MultiTouchButton>

              <MultiTouchButton
                slotKind="btn_assist"
                activePointersRef={activePointersRef}
                onPress={onToggleFlightAssist}
                className={`flex items-center gap-0.5 px-1.5 py-1 rounded-md border font-display font-bold text-[8.5px] tracking-wide shadow cursor-pointer whitespace-nowrap ${
                  flightAssistOn
                    ? 'bg-sky-500/28 border-sky-400/65 text-sky-100'
                    : 'bg-amber-500/28 border-amber-400/60 text-amber-100'
                }`}
              >
                <Shield className="w-2.5 h-2.5" />
                <span>ASSIST</span>
              </MultiTouchButton>

              <MultiTouchButton
                slotKind="btn_orbit"
                activePointersRef={activePointersRef}
                onPress={onToggleOrbitCamera}
                className={`flex items-center gap-0.5 px-1.5 py-1 rounded-md border font-display font-bold text-[8.5px] tracking-wide shadow cursor-pointer whitespace-nowrap ${
                  isOrbit
                    ? 'bg-cyan-500/32 border-cyan-300 text-cyan-100'
                    : 'bg-slate-950/62 border-slate-500/45 text-slate-200'
                }`}
              >
                <Compass className="w-2.5 h-2.5" />
                <span>360°</span>
              </MultiTouchButton>

              <MultiTouchButton
                slotKind="btn_light"
                activePointersRef={activePointersRef}
                onPress={onToggleSearchlight}
                className={`flex items-center gap-0.5 px-1.5 py-1 rounded-md border font-display font-bold text-[8.5px] tracking-wide shadow cursor-pointer whitespace-nowrap ${
                  telemetry.searchlightOn
                    ? 'bg-amber-500/32 border-amber-300 text-amber-100'
                    : 'bg-slate-950/62 border-slate-500/45 text-slate-200'
                }`}
              >
                <Flashlight className="w-2.5 h-2.5" />
                <span>LUZ</span>
              </MultiTouchButton>

              <MultiTouchButton
                slotKind="btn_squad"
                activePointersRef={activePointersRef}
                onPress={onToggleWingmenSpotlight}
                className={`flex items-center gap-0.5 px-1.5 py-1 rounded-md border font-display font-bold text-[8.5px] tracking-wide shadow cursor-pointer whitespace-nowrap ${
                  telemetry.wingmenSpotlightOn
                    ? 'bg-emerald-500/32 border-emerald-400/70 text-emerald-100'
                    : 'bg-slate-950/62 border-slate-500/45 text-slate-200'
                }`}
              >
                <Flashlight className="w-2.5 h-2.5" />
                <span>ESQ</span>
              </MultiTouchButton>
            </div>

            <AnalogJoystick
              slotKind="right_stick"
              activePointersRef={activePointersRef}
              label={isJet ? 'EMPUXO / LEME' : 'AVANÇO / GIRO'}
              axisTop="W"
              axisBottom="S"
              axisLeft="A"
              axisRight="D"
              accentClass="bg-amber-500/80 border-amber-200"
              ringActiveClass="border-amber-400/85 bg-slate-950/68"
              onChange={handleRightStick}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
