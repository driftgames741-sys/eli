import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  Anchor,
  Compass,
  Droplets,
  EyeOff,
  Flashlight,
  Map as MapIcon,
  Maximize2,
  Minimize2,
  Pause,
  Power,
  Shield,
  Siren,
  Wrench,
  Zap,
} from 'lucide-react';
import type { TelemetryState, TouchFlightInput } from '../game/types';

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
  isFullscreen: boolean;
  fullscreenSupported: boolean;
  onToggleFullscreen: () => void;
}

interface AnalogJoystickProps {
  label: string;
  axisTop: string;
  axisBottom: string;
  axisLeft: string;
  axisRight: string;
  accentClass: string;
  ringActiveClass: string;
  onChange: (nx: number, ny: number) => void; // nx: -1..+1 (right=+1), ny: -1..+1 (up=+1)
}

function AnalogJoystick({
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
  const centerRef = useRef<{ x: number; y: number; maxR: number }>({ x: 0, y: 0, maxR: 42 });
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
      const ny = Math.max(-1, Math.min(1, -dy / Math.max(1, maxR))); // up is positive
      onChange(nx, ny);
    },
    [onChange]
  );

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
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
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore pointer capture rejection on older browsers
    }
    setEngaged(true);
    updateFromClient(e.clientX, e.clientY);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    e.stopPropagation();
    updateFromClient(e.clientX, e.clientY);
  };

  const handlePointerEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    e.stopPropagation();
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
      onChange(0, 0);
    };
  }, [onChange]);

  return (
    <div className="flex flex-col items-center gap-1 touch-guard">
      <span className="text-[9px] font-mono-tech font-bold tracking-widest text-slate-300/85 uppercase drop-shadow">
        {label}
      </span>
      <div
        ref={baseRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onLostPointerCapture={() => {
          if (activePointerIdRef.current !== null) {
            activePointerIdRef.current = null;
            resetKnob();
          }
        }}
        role="application"
        aria-label={label}
        className={`relative w-[108px] h-[108px] sm:w-[122px] sm:h-[122px] rounded-full bg-slate-950/52 border-2 flex items-center justify-center shadow-lg transition-colors touch-guard ${
          engaged ? ringActiveClass : 'border-slate-500/45'
        }`}
      >
        {/* Crosshair guide lines */}
        <div className="absolute inset-x-4 top-1/2 h-px bg-slate-400/20 pointer-events-none" />
        <div className="absolute inset-y-4 left-1/2 w-px bg-slate-400/20 pointer-events-none" />
        <div className="absolute w-[62%] h-[62%] rounded-full border border-dashed border-slate-400/20 pointer-events-none" />

        {/* Directional micro labels */}
        <span className="absolute top-1.5 text-[8px] font-mono-tech font-bold text-slate-300/75 pointer-events-none">
          {axisTop}
        </span>
        <span className="absolute bottom-1.5 text-[8px] font-mono-tech font-bold text-slate-300/75 pointer-events-none">
          {axisBottom}
        </span>
        <span className="absolute left-1.5 text-[8px] font-mono-tech font-bold text-slate-300/75 pointer-events-none">
          {axisLeft}
        </span>
        <span className="absolute right-1.5 text-[8px] font-mono-tech font-bold text-slate-300/75 pointer-events-none">
          {axisRight}
        </span>

        {/* Analog thumb knob (updated via direct DOM transform for 60 FPS zero re-render drag) */}
        <div
          ref={knobRef}
          className={`w-11 h-11 sm:w-12 sm:h-12 rounded-full border-2 shadow-md flex items-center justify-center pointer-events-none will-change-transform ${
            engaged ? accentClass : 'bg-slate-800/80 border-slate-300/55'
          }`}
        >
          <div className="w-3.5 h-3.5 rounded-full bg-white/80" />
        </div>
      </div>
    </div>
  );
}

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
  isFullscreen,
  fullscreenSupported,
  onToggleFullscreen,
}: TouchControlsProps) {
  const [boostLocked, setBoostLocked] = useState(false);
  const [dumpHeld, setDumpHeld] = useState(false);
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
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
      // Left Stick: vertical = collective (climb/descend), horizontal = lateral strafe/roll
      onTouchInput({ collective: ny, strafe: nx });
    },
    [onTouchInput]
  );

  const handleRightStick = useCallback(
    (nx: number, ny: number) => {
      // Right Stick: vertical = forward/brake, horizontal = yaw (turn left = +1, right = -1)
      onTouchInput({ throttle: ny, yaw: -nx });
    },
    [onTouchInput]
  );

  const toggleBoost = () => {
    setBoostLocked((prev) => {
      const next = !prev;
      onTouchInput({ boost: next });
      return next;
    });
  };

  const setDump = (active: boolean) => {
    setDumpHeld(active);
    onTouchInput({ dumpWater: active });
  };

  // Dedicated background touch area for 360° camera orbit & two-finger pinch zoom
  const handleCameraPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values());
      pinchDistRef.current = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    }
  };

  const handleCameraPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const map = pointersRef.current;
    const prev = map.get(e.pointerId);
    if (!prev) return;

    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    map.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (map.size >= 2) {
      const pts = Array.from(map.values());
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
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) {
      pinchDistRef.current = null;
    }
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
  };

  useEffect(() => {
    return () => {
      onTouchInput({ boost: false, dumpWater: false, collective: 0, strafe: 0, throttle: 0, yaw: 0 });
    };
  }, [onTouchInput]);

  return (
    <div className="fixed inset-0 z-[15] pointer-events-none select-none touch-guard">
      {/* === DEDICATED TOUCH CAMERA ORBIT & PINCH ZOOM ZONE (behind sticks/buttons) === */}
      <div
        onPointerDown={handleCameraPointerDown}
        onPointerMove={handleCameraPointerMove}
        onPointerUp={handleCameraPointerEnd}
        onPointerCancel={handleCameraPointerEnd}
        aria-label="Área de câmera orbital 360 graus"
        className="absolute inset-y-[18%] inset-x-[24%] pointer-events-auto touch-guard"
      />

      {/* === SAFE-AREA FOREGROUND TOUCH HUD === */}
      <div className="absolute inset-0 flex flex-col justify-between safe-area-touch pointer-events-none">
        {/* TOP QUICK MENU & COMPACT TOUCH BAR */}
        <div className="flex flex-col items-center pointer-events-none">
          <div className="pointer-events-auto flex items-center gap-1.5 bg-slate-950/68 border border-slate-500/40 rounded-xl px-2 py-1 shadow-lg touch-guard">
            <button
              type="button"
              onClick={onOpenHangar}
              className="flex items-center gap-1 px-2 py-1.5 rounded-lg bg-amber-500/20 active:bg-amber-500/40 border border-amber-400/50 text-amber-200 font-display font-bold text-[10px] tracking-wider whitespace-nowrap cursor-pointer"
              title="Hangar e Frota"
            >
              <Wrench className="w-3.5 h-3.5" />
              <span>HANGAR</span>
            </button>

            <button
              type="button"
              onClick={onOpenFullMap}
              className="flex items-center gap-1 px-2 py-1.5 rounded-lg bg-sky-500/20 active:bg-sky-500/40 border border-sky-400/50 text-sky-200 font-display font-bold text-[10px] tracking-wider whitespace-nowrap cursor-pointer"
              title="Mapa Tático (TAB)"
            >
              <MapIcon className="w-3.5 h-3.5" />
              <span>MAPA</span>
            </button>

            <button
              type="button"
              onClick={onToggleDuty}
              className={`flex items-center gap-1 px-2 py-1.5 rounded-lg border font-display font-bold text-[10px] tracking-wider whitespace-nowrap cursor-pointer ${
                isOnDuty
                  ? 'bg-emerald-500/28 active:bg-emerald-500/45 border-emerald-400/65 text-emerald-200'
                  : 'bg-slate-800/80 active:bg-slate-700 border-slate-600/60 text-slate-200'
              }`}
              title="Alternar Serviço / Missão (J)"
            >
              <Siren className="w-3.5 h-3.5" />
              <span>{isOnDuty ? 'EM SERVIÇO' : 'SERVIÇO'}</span>
            </button>

            {fullscreenSupported && (
              <button
                type="button"
                onClick={onToggleFullscreen}
                className={`p-1.5 rounded-lg border cursor-pointer ${
                  isFullscreen
                    ? 'bg-emerald-500/28 active:bg-emerald-500/45 border-emerald-400/65 text-emerald-200'
                    : 'bg-slate-800/80 active:bg-slate-700 border-slate-600/60 text-slate-200'
                }`}
                title={isFullscreen ? 'Sair da Tela Cheia' : 'Tela Cheia'}
                aria-label={isFullscreen ? 'Sair da tela cheia' : 'Ativar tela cheia'}
              >
                {isFullscreen ? (
                  <Minimize2 className="w-3.5 h-3.5" />
                ) : (
                  <Maximize2 className="w-3.5 h-3.5" />
                )}
              </button>
            )}

            <button
              type="button"
              onClick={onTogglePause}
              className="p-1.5 rounded-lg bg-slate-800/80 active:bg-slate-700 border border-slate-600/60 text-slate-200 cursor-pointer"
              aria-label="Pausar"
            >
              <Pause className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={onHideTouch}
              className="p-1.5 rounded-lg bg-slate-800/80 active:bg-slate-700 border border-slate-600/60 text-slate-300 cursor-pointer"
              title="Ocultar controles touch"
              aria-label="Ocultar controles touch"
            >
              <EyeOff className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Ultra-compact live telemetry readout for mobile landscape */}
          <div className="pointer-events-none mt-1 flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 bg-slate-950/62 border border-slate-600/35 rounded-lg px-2.5 py-0.5 text-[9px] font-mono-tech tabular-nums text-slate-200 shadow">
            <span className={telemetry.maxPowerActive ? 'text-amber-300 font-bold' : 'text-slate-50 font-bold'}>
              {telemetry.speedKnots}
              <span className="text-slate-400 font-normal ml-0.5">KTS</span>
            </span>
            <span className="text-slate-600">·</span>
            <span className="text-slate-100 font-bold">
              {telemetry.altitudeFeet}
              <span className="text-slate-400 font-normal ml-0.5">FT</span>
            </span>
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
              {telemetry.rotorRpmPercent}%
              <span className="text-slate-400 font-normal ml-0.5">{isJet ? 'N1' : 'RPM'}</span>
            </span>
            <span className="text-slate-600">·</span>
            <span className={telemetry.fuelPercent <= 20 ? 'text-red-400 font-bold' : 'text-amber-300 font-bold'}>
              CMB {telemetry.fuelPercent}%
            </span>
            <span className="text-slate-600">·</span>
            <span className={telemetry.hullPercent <= 35 ? 'text-red-400 font-bold' : 'text-emerald-300 font-bold'}>
              CASCO {telemetry.hullPercent}%
            </span>
            <span className="text-slate-600">·</span>
            {isJet ? (
              <span className={telemetry.maxPowerActive ? 'text-orange-300 font-bold' : 'text-sky-300 font-bold'}>
                THR {telemetry.jetThrottlePercent}%
              </span>
            ) : (
              <span className="text-sky-300 font-bold">
                ÁGUA {telemetry.bucketWaterPercent}%
              </span>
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
              {telemetry.fps} FPS
            </span>
          </div>
        </div>

        {/* BOTTOM LEFT & RIGHT THUMB CLUSTERS */}
        <div className="flex items-end justify-between gap-2 pointer-events-none">
          {/* LEFT THUMB CLUSTER: Quick flight actions + Left Analog Joystick (Collective / Strafe) */}
          <div className="pointer-events-auto flex flex-col items-start gap-2 touch-guard">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={toggleBoost}
                className={`flex items-center gap-1 px-2.5 py-2 rounded-lg border font-display font-bold text-[10px] tracking-wider shadow cursor-pointer transition-colors ${
                  boostLocked
                    ? 'bg-amber-500/35 border-amber-300 text-amber-100'
                    : 'bg-slate-950/65 active:bg-slate-800 border-slate-500/45 text-slate-200'
                }`}
              >
                <Zap className="w-3.5 h-3.5 text-amber-300" />
                <span>{isJet ? 'AB' : 'BOOST'}</span>
              </button>

              {!isJet && (
                <button
                  type="button"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setDump(true);
                  }}
                  onPointerUp={(e) => {
                    e.stopPropagation();
                    setDump(false);
                  }}
                  onPointerCancel={(e) => {
                    e.stopPropagation();
                    setDump(false);
                  }}
                  onPointerLeave={() => {
                    if (dumpHeld) setDump(false);
                  }}
                  className={`flex items-center gap-1 px-2.5 py-2 rounded-lg border font-display font-bold text-[10px] tracking-wider shadow cursor-pointer transition-colors touch-guard ${
                    dumpHeld
                      ? 'bg-sky-500/40 border-sky-300 text-sky-100'
                      : 'bg-slate-950/65 border-slate-500/45 text-sky-200'
                  }`}
                >
                  <Droplets className="w-3.5 h-3.5" />
                  <span>ÁGUA</span>
                </button>
              )}

              <button
                type="button"
                onClick={onContextAction}
                className="flex items-center gap-1 px-2.5 py-2 rounded-lg bg-slate-950/65 active:bg-emerald-500/30 border border-slate-500/45 text-emerald-200 font-display font-bold text-[10px] tracking-wider shadow cursor-pointer"
              >
                <Anchor className="w-3.5 h-3.5" />
                <span>{isJet ? 'TREM' : 'AÇÃO'}</span>
              </button>
            </div>

            <AnalogJoystick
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

          {/* Subtle center camera gesture hint (compact landscape) */}
          <div className="hidden sm:flex items-center gap-1.5 text-[9px] font-mono-tech text-slate-300/65 bg-slate-950/38 px-2 py-0.5 rounded-full pointer-events-none mb-1">
            <Compass className="w-3 h-3" />
            <span>Arraste no centro: 360° · Pinça: Zoom</span>
          </div>

          {/* RIGHT THUMB CLUSTER: Quick system toggles + Right Analog Joystick (Throttle / Yaw) */}
          <div className="pointer-events-auto flex flex-col items-end gap-2 touch-guard">
            <div className="flex flex-wrap justify-end gap-1.5 max-w-[230px]">
              <button
                type="button"
                onClick={onToggleEngine}
                className={`flex items-center gap-1 px-2 py-1.5 rounded-lg border font-display font-bold text-[10px] tracking-wider shadow cursor-pointer ${
                  engineActive
                    ? 'bg-emerald-500/30 border-emerald-400/70 text-emerald-100'
                    : engineTransition
                      ? 'bg-amber-500/30 border-amber-400/70 text-amber-100'
                      : 'bg-slate-950/65 active:bg-slate-800 border-slate-500/45 text-slate-200'
                }`}
              >
                <Power className="w-3.5 h-3.5" />
                <span>MOTOR</span>
              </button>

              <button
                type="button"
                onClick={onToggleFlightAssist}
                className={`flex items-center gap-1 px-2 py-1.5 rounded-lg border font-display font-bold text-[10px] tracking-wider shadow cursor-pointer ${
                  flightAssistOn
                    ? 'bg-sky-500/28 border-sky-400/65 text-sky-100'
                    : 'bg-amber-500/25 border-amber-400/60 text-amber-100'
                }`}
              >
                <Shield className="w-3.5 h-3.5" />
                <span>ASSIST</span>
              </button>

              <button
                type="button"
                onClick={onToggleOrbitCamera}
                className={`flex items-center gap-1 px-2 py-1.5 rounded-lg border font-display font-bold text-[10px] tracking-wider shadow cursor-pointer ${
                  isOrbit
                    ? 'bg-cyan-500/30 border-cyan-300 text-cyan-100'
                    : 'bg-slate-950/65 active:bg-slate-800 border-slate-500/45 text-slate-200'
                }`}
              >
                <Compass className="w-3.5 h-3.5" />
                <span>360°</span>
              </button>

              <button
                type="button"
                onClick={onToggleSearchlight}
                className={`flex items-center gap-1 px-2 py-1.5 rounded-lg border font-display font-bold text-[10px] tracking-wider shadow cursor-pointer ${
                  telemetry.searchlightOn
                    ? 'bg-amber-500/30 border-amber-300 text-amber-100'
                    : 'bg-slate-950/65 active:bg-slate-800 border-slate-500/45 text-slate-200'
                }`}
              >
                <Flashlight className="w-3.5 h-3.5" />
                <span>LUZ</span>
              </button>

              <button
                type="button"
                onClick={onToggleWingmenSpotlight}
                className={`flex items-center gap-1 px-2 py-1.5 rounded-lg border font-display font-bold text-[10px] tracking-wider shadow cursor-pointer ${
                  telemetry.wingmenSpotlightOn
                    ? 'bg-emerald-500/30 border-emerald-400/70 text-emerald-100'
                    : 'bg-slate-950/65 active:bg-slate-800 border-slate-500/45 text-slate-200'
                }`}
              >
                <Flashlight className="w-3.5 h-3.5" />
                <span>ESQ</span>
              </button>
            </div>

            <AnalogJoystick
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
