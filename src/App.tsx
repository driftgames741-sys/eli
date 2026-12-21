/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Home,
  Radio,
  RotateCcw,
  SlidersHorizontal,
  Trophy,
  Volume2,
  VolumeX,
  Wrench,
} from 'lucide-react';
import { FlightSettingsModal } from './components/FlightSettingsModal';
import { HangarModal } from './components/HangarModal';
import { HUD } from './components/HUD';
import { PWAInstallButton } from './components/PWAInstallButton';
import { StatsAchievementsModal } from './components/StatsAchievementsModal';
import { TacticalMapModal } from './components/TacticalMapModal';
import { TitleScreen } from './components/TitleScreen';
import { TouchControls } from './components/TouchControls';
import { useFullscreen } from './hooks/useFullscreen';
import { createEmptyCareerStats } from './game/CareerStats';
import { createDefaultUpgrades, DEFAULT_COMPANY_NAME } from './game/FleetData';
import { DEFAULT_FLIGHT_TUNING } from './game/FlightTuning';
import { detectMobileTouchDevice, HelicopterEngine } from './game/HelicopterEngine';
import type {
  FlightTuningSettings,
  GamePhase,
  GraphicsQuality,
  HelicopterId,
  HudNotification,
  LiveryId,
  MinimapStaticData,
  PartnerId,
  TelemetryState,
  TouchFlightInput,
  UpgradeId,
} from './game/types';

const INITIAL_TELEMETRY: TelemetryState = {
  speedKnots: 0,
  maxPowerActive: false,
  altitudeFeet: 10,
  aglFeet: 0,
  verticalSpeedFpm: 0,
  headingDeg: 50,
  fuelPercent: 100,
  hullPercent: 100,
  rotorRpmPercent: 0,
  engineStatus: 'OFF',
  isLanded: true,
  landedPadId: 'pad_airbase',
  landedPadName: 'Base Aérea Rotor Ops',
  padAlignmentError: 0,
  bucketDeployed: false,
  bucketWaterPercent: 0,
  isScoopingWater: false,
  isDumpingWater: false,
  timeOfDay: 'DAY',
  weather: 'CLEAR',
  searchlightOn: false,
  searchlightMode: 'FRONTAL',
  wingmenSpotlightOn: false,
  radioStation: 'OFF',
  x: -4860,
  y: 3,
  z: 2260,
  yawRad: -0.88,
  pitchRad: 0,
  rollRad: 0,
  companyName: DEFAULT_COMPANY_NAME,
  activeHelicopterId: 'wren',
  activeHelicopterName: 'AS365 N3 Dauphin',
  aircraftKind: 'helicopter',
  jetThrottlePercent: 0,
  landingGearDown: true,
  stallWarning: false,
  machNumber: 0,
  hasIntegratedTank: false,
  unlockedHelicopters: ['mayfly', 'wren', 'falcon'],
  upgrades: createDefaultUpgrades(),
  liveryId: 'default',
  money: 0,
  infiniteMoney: true,
  xp: 0,
  xpToNextLevel: 120,
  level: 1,
  rankTitle: 'Cadete',
  gameTimeFormatted: '08:00',
  dutyStatus: 'OFF_DUTY',
  cameraMode: 'chase',
  muted: false,
  activeDispatch: null,
  activeFire: null,
  activePursuit: null,
  activeWinchRescue: null,
  activeSlingCargo: null,
  winchStatus: 'STOWED',
  aiHelicopters: [],
  partnerHelicopters: [],
  careerStats: createEmptyCareerStats(),
  unlockedAchievements: [],
  hasSavedCareer: false,
  masterVolume: 0.85,
  radioVolume: 0.72,
  graphicsQuality: 'high',
  fullWorldMode: true,
  flightTuning: DEFAULT_FLIGHT_TUNING,
  fps: 60,
  drawCalls: 0,
  triangles: 0,
  activeInstances: 0,
  frameTimeMs: 16.7,
};

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<HelicopterEngine | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const [phase, setPhase] = useState<GamePhase>('title');
  const [telemetry, setTelemetry] = useState<TelemetryState>(INITIAL_TELEMETRY);
  const [minimapData, setMinimapData] = useState<MinimapStaticData | null>(null);
  const [showControls, setShowControls] = useState<boolean>(false);
  const [showTacticalMap, setShowTacticalMap] = useState<boolean>(false);
  const [showStatsModal, setShowStatsModal] = useState<boolean>(false);
  const [showFlightSettings, setShowFlightSettings] = useState<boolean>(false);
  const [notification, setNotification] = useState<HudNotification | null>(null);
  const [isMobileDevice] = useState<boolean>(() => detectMobileTouchDevice());
  const { isFullscreen, isSupported: fullscreenSupported, toggleFullscreen } = useFullscreen();
  const [touchControlsEnabled, setTouchControlsEnabled] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem('rotor_ops_touch_controls');
      if (saved === '1') return true;
      if (saved === '0') return false;
    } catch {
      // Ignore storage access errors
    }
    return detectMobileTouchDevice();
  });

  useEffect(() => {
    const mount = canvasMountRef.current;
    if (!mount) return;

    const engine = new HelicopterEngine(mount, {
      onTelemetry: (next) => {
        setTelemetry(next);
      },
      onPhaseChange: (nextPhase) => {
        setPhase(nextPhase);
        if (nextPhase !== 'playing') {
          setShowTacticalMap(false);
        }
        if (nextPhase === 'hangar' || nextPhase === 'damaged' || nextPhase === 'title') {
          setShowStatsModal(false);
          setShowFlightSettings(false);
        }
      },
      onNotification: (note) => {
        setNotification(note);
        if (toastTimerRef.current !== null) {
          window.clearTimeout(toastTimerRef.current);
        }
        toastTimerRef.current = window.setTimeout(() => {
          setNotification((curr) => (curr && curr.id === note.id ? null : curr));
        }, 4200);
      },
      onToggleHelp: () => {
        setShowControls((prev) => !prev);
      },
      onToggleMap: () => {
        setShowTacticalMap((prev) => !prev);
      },
      onToggleStats: () => {
        setShowStatsModal((prev) => !prev);
      },
    });

    const blockReservedCtrlShortcuts = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (
        (e.ctrlKey || e.metaKey) &&
        (k === 's' || e.code === 'KeyS' || k === 'w' || e.code === 'KeyW')
      ) {
        e.preventDefault();
      }
    };
    window.addEventListener('keydown', blockReservedCtrlShortcuts, { capture: true });

    engineRef.current = engine;
    setMinimapData(engine.minimapData);

    return () => {
      window.removeEventListener('keydown', blockReservedCtrlShortcuts, { capture: true });
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const handleStart = useCallback(() => {
    setShowStatsModal(false);
    engineRef.current?.startFlight();
  }, []);

  const handleReturnToTitle = useCallback(() => {
    setShowStatsModal(false);
    setShowTacticalMap(false);
    setShowFlightSettings(false);
    engineRef.current?.returnToTitleMenu();
  }, []);

  const handleResetCareer = useCallback(() => {
    engineRef.current?.resetCareer();
  }, []);

  const handleOpenHangar = useCallback(() => {
    setShowStatsModal(false);
    setShowFlightSettings(false);
    engineRef.current?.openHangar();
  }, []);

  const handleCloseHangar = useCallback(() => {
    engineRef.current?.closeHangar();
  }, []);

  const handleUpdateCompanyName = useCallback((name: string) => {
    engineRef.current?.setCompanyName(name);
  }, []);

  const handlePurchaseHelicopter = useCallback((id: HelicopterId) => {
    engineRef.current?.purchaseHelicopter(id);
  }, []);

  const handleEquipHelicopter = useCallback((id: HelicopterId) => {
    engineRef.current?.equipHelicopter(id, true);
  }, []);

  const handlePurchaseUpgrade = useCallback((id: UpgradeId) => {
    engineRef.current?.purchaseUpgrade(id);
  }, []);

  const handleSelectLivery = useCallback((id: LiveryId) => {
    engineRef.current?.setLivery(id);
  }, []);

  const handleToggleDuty = useCallback(() => {
    engineRef.current?.toggleDutyStatus();
  }, []);

  const handleToggleBucket = useCallback(() => {
    engineRef.current?.toggleBucket();
  }, []);

  const handleToggleWinch = useCallback(() => {
    engineRef.current?.toggleWinch();
  }, []);

  const handleToggleCamera = useCallback(() => {
    engineRef.current?.toggleCameraMode();
  }, []);

  const handleToggleSearchlight = useCallback(() => {
    engineRef.current?.toggleSearchlight();
  }, []);

  const handleCycleSearchlightMode = useCallback(() => {
    engineRef.current?.cycleSearchlightMode();
  }, []);

  const handleToggleWingmenSpotlight = useCallback(() => {
    engineRef.current?.toggleWingmenSpotlight();
  }, []);

  const handleCycleTimeOfDay = useCallback(() => {
    engineRef.current?.cycleTimeOfDay();
  }, []);

  const handleCycleWeather = useCallback(() => {
    engineRef.current?.cycleWeather();
  }, []);

  const handleCycleRadio = useCallback(() => {
    engineRef.current?.cycleRadioStation();
  }, []);

  const handleToggleMute = useCallback(() => {
    engineRef.current?.toggleMute();
  }, []);

  const handleToggleEngine = useCallback(() => {
    engineRef.current?.toggleEngine();
  }, []);

  const handleToggleFlightAssist = useCallback(() => {
    engineRef.current?.toggleFlightAssist();
  }, []);

  const handleOpenFlightSettings = useCallback(() => {
    setShowStatsModal(false);
    setShowTacticalMap(false);
    setShowFlightSettings(true);
    engineRef.current?.setFlightSettingsOpen(true);
  }, []);

  const handleCloseFlightSettings = useCallback(() => {
    setShowFlightSettings(false);
    engineRef.current?.setFlightSettingsOpen(false);
  }, []);

  const handleUpdateFlightTuning = useCallback((next: FlightTuningSettings) => {
    engineRef.current?.updateFlightTuning(next);
  }, []);

  const handleMasterVolumeChange = useCallback((vol: number) => {
    engineRef.current?.setMasterVolume(vol);
  }, []);

  const handleRadioVolumeChange = useCallback((vol: number) => {
    engineRef.current?.setRadioVolume(vol);
  }, []);

  const handleGraphicsQualityChange = useCallback((quality: GraphicsQuality) => {
    engineRef.current?.setGraphicsQuality(quality);
  }, []);

  const handleCycleGraphicsQuality = useCallback(() => {
    const order: GraphicsQuality[] = ['low', 'medium', 'high', 'ultra', 'native'];
    const idx = order.indexOf(telemetry.graphicsQuality);
    const next = order[(idx + 1) % order.length];
    engineRef.current?.setGraphicsQuality(next);
  }, [telemetry.graphicsQuality]);

  const handleToggleFullWorldMode = useCallback(() => {
    engineRef.current?.toggleFullWorldMode();
  }, []);

  const handleToggleInfiniteMoney = useCallback(() => {
    engineRef.current?.toggleInfiniteMoney();
  }, []);

  const handleToggleControls = useCallback(() => {
    setShowControls((prev) => !prev);
  }, []);

  const handleOpenFullMap = useCallback(() => {
    setShowTacticalMap(true);
  }, []);

  const handleCloseFullMap = useCallback(() => {
    setShowTacticalMap(false);
  }, []);

  const handleOpenStats = useCallback(() => {
    setShowStatsModal(true);
  }, []);

  const handleCloseStats = useCallback(() => {
    setShowStatsModal(false);
  }, []);

  const handleTogglePause = useCallback(() => {
    engineRef.current?.togglePause();
  }, []);

  const handleResume = useCallback(() => {
    setShowStatsModal(false);
    setShowFlightSettings(false);
    engineRef.current?.resumeFlight();
  }, []);

  const handleResetToBase = useCallback(() => {
    setShowStatsModal(false);
    setShowFlightSettings(false);
    engineRef.current?.resetToBase(true);
  }, []);

  const handleSendPartnersToPoint = useCallback(
    (ids: PartnerId[], worldX: number, worldZ: number) => {
      engineRef.current?.sendPartnersToMapPoint(ids, worldX, worldZ);
    },
    []
  );

  const handleCallPartnersToPlayer = useCallback((ids: PartnerId[]) => {
    engineRef.current?.callPartnersToPlayer(ids);
  }, []);

  const handleReturnPartnersToPatrol = useCallback((ids: PartnerId[]) => {
    engineRef.current?.returnPartnersToPatrol(ids);
  }, []);

  const handleReturnPartnersToBase = useCallback((ids: PartnerId[]) => {
    engineRef.current?.returnPartnersToBase(ids);
  }, []);

  const handleTouchInput = useCallback((partial: Partial<TouchFlightInput>) => {
    engineRef.current?.setTouchInput(partial);
  }, []);

  const handleOrbitDrag = useCallback((dx: number, dy: number) => {
    engineRef.current?.orbitCameraBy(dx, dy);
  }, []);

  const handleZoomOrbit = useCallback((scaleFactor: number) => {
    engineRef.current?.zoomOrbitBy(scaleFactor);
  }, []);

  const handleToggleOrbitCamera = useCallback(() => {
    engineRef.current?.toggleOrbitCamera();
  }, []);

  const handleContextAction = useCallback(() => {
    engineRef.current?.triggerContextAction();
  }, []);

  const handleToggleTouchControls = useCallback(() => {
    setTouchControlsEnabled((prev) => {
      const next = !prev;
      if (!next) {
        engineRef.current?.resetTouchInput();
      }
      try {
        window.localStorage.setItem('rotor_ops_touch_controls', next ? '1' : '0');
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);

  return (
    <main className="relative w-screen h-dvh overflow-hidden bg-[#091428]">
      {/* Isolated WebGL Canvas Container — never re-rendered by HUD state */}
      <div ref={canvasMountRef} className="absolute inset-0 w-full h-full" />

      {/* Cinematic Orbital Title Screen */}
      {phase === 'title' && (
        <TitleScreen
          telemetry={telemetry}
          onStart={handleStart}
          onOpenStats={handleOpenStats}
          onUpdateCompanyName={handleUpdateCompanyName}
          onResetCareer={handleResetCareer}
        />
      )}

      {/* Active Gameplay HUD */}
      {phase !== 'title' && (
        <HUD
          telemetry={telemetry}
          minimapData={minimapData}
          showControls={showControls}
          notification={notification}
          onOpenHangar={handleOpenHangar}
          onUpdateCompanyName={handleUpdateCompanyName}
          onToggleDuty={handleToggleDuty}
          onToggleBucket={handleToggleBucket}
          onToggleWinch={handleToggleWinch}
          onToggleCamera={handleToggleCamera}
          onToggleSearchlight={handleToggleSearchlight}
          onCycleSearchlightMode={handleCycleSearchlightMode}
          onToggleWingmenSpotlight={handleToggleWingmenSpotlight}
          onCycleTimeOfDay={handleCycleTimeOfDay}
          onCycleWeather={handleCycleWeather}
          onCycleRadio={handleCycleRadio}
          onToggleMute={handleToggleMute}
          onToggleEngine={handleToggleEngine}
          onToggleFlightAssist={handleToggleFlightAssist}
          onOpenFlightSettings={handleOpenFlightSettings}
          onToggleControls={handleToggleControls}
          onOpenFullMap={handleOpenFullMap}
          onTogglePause={handleTogglePause}
          onResetToBase={handleResetToBase}
          touchControlsEnabled={touchControlsEnabled}
          onToggleTouchControls={handleToggleTouchControls}
          isFullscreen={isFullscreen}
          fullscreenSupported={fullscreenSupported}
          onToggleFullscreen={toggleFullscreen}
          onToggleFullWorldMode={handleToggleFullWorldMode}
        />
      )}

      {/* Mobile / Touch Virtual Joysticks & Quick Action Overlay */}
      {phase === 'playing' &&
        touchControlsEnabled &&
        !showTacticalMap &&
        !showStatsModal &&
        !showFlightSettings && (
          <TouchControls
            telemetry={telemetry}
            onTouchInput={handleTouchInput}
            onOrbitDrag={handleOrbitDrag}
            onZoomOrbit={handleZoomOrbit}
            onToggleEngine={handleToggleEngine}
            onToggleFlightAssist={handleToggleFlightAssist}
            onToggleOrbitCamera={handleToggleOrbitCamera}
            onToggleSearchlight={handleToggleSearchlight}
            onToggleWingmenSpotlight={handleToggleWingmenSpotlight}
            onOpenHangar={handleOpenHangar}
            onOpenFullMap={handleOpenFullMap}
            onToggleDuty={handleToggleDuty}
            onContextAction={handleContextAction}
            onTogglePause={handleTogglePause}
            onHideTouch={handleToggleTouchControls}
            onCycleGraphicsQuality={handleCycleGraphicsQuality}
            onToggleFullWorldMode={handleToggleFullWorldMode}
            isFullscreen={isFullscreen}
            fullscreenSupported={fullscreenSupported}
            onToggleFullscreen={toggleFullscreen}
          />
        )}

      {/* Full Tactical Island Map Overlay (Key Tab or Minimap Click) */}
      {phase === 'playing' && showTacticalMap && (
        <TacticalMapModal
          staticData={minimapData}
          telemetry={telemetry}
          onClose={handleCloseFullMap}
          onSendPartnersToPoint={handleSendPartnersToPoint}
          onCallPartnersToPlayer={handleCallPartnersToPlayer}
          onReturnPartnersToPatrol={handleReturnPartnersToPatrol}
          onReturnPartnersToBase={handleReturnPartnersToBase}
        />
      )}

      {/* Hangar, Fleet Tree & Workshop/Paint Modal */}
      {phase === 'hangar' && (
        <HangarModal
          telemetry={telemetry}
          onClose={handleCloseHangar}
          onUpdateCompanyName={handleUpdateCompanyName}
          onPurchaseHelicopter={handlePurchaseHelicopter}
          onEquipHelicopter={handleEquipHelicopter}
          onPurchaseUpgrade={handlePurchaseUpgrade}
          onSelectLivery={handleSelectLivery}
        />
      )}

      {/* Pause Modal (Esc) with Audio/Radio Sliders, Flight Settings, Stats, Hangar & Return to Menu */}
      {phase === 'paused' && !showFlightSettings && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-[#070d17]/72 backdrop-blur-[2px] p-4 select-none">
          <div className="bg-[#0B121E]/95 border border-slate-700/80 rounded-xl p-5 sm:p-6 w-full max-w-sm max-h-[92dvh] overflow-y-auto shadow-2xl">
            <h2 className="font-display font-bold text-2xl text-white tracking-wide">
              SIMULAÇÃO PAUSADA
            </h2>
            <p className="text-xs text-slate-400 mt-1">
              Operações aéreas de {telemetry.companyName} suspensas temporariamente.
            </p>

            {/* Audio & FM Radio Volume Controls */}
            <div className="mt-4 p-3 rounded-lg bg-slate-900/85 border border-slate-800 space-y-2.5">
              <div>
                <div className="flex items-center justify-between text-[11px] font-mono-tech text-slate-300 mb-1">
                  <span className="flex items-center gap-1.5">
                    {telemetry.muted ? (
                      <VolumeX className="w-3.5 h-3.5 text-red-400" />
                    ) : (
                      <Volume2 className="w-3.5 h-3.5 text-sky-400" />
                    )}
                    Volume Geral
                  </span>
                  <span className="text-slate-200 font-bold">
                    {telemetry.muted ? 'MUDO' : `${Math.round(telemetry.masterVolume * 100)}%`}
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={telemetry.muted ? 0 : Math.round(telemetry.masterVolume * 100)}
                  onChange={(e) => handleMasterVolumeChange(Number(e.target.value) / 100)}
                  aria-label="Volume geral do áudio"
                  className="w-full accent-sky-400 cursor-pointer h-1.5"
                />
              </div>

              <div>
                <div className="flex items-center justify-between text-[11px] font-mono-tech text-slate-300 mb-1">
                  <span className="flex items-center gap-1.5">
                    <Radio className="w-3.5 h-3.5 text-emerald-400" />
                    Volume Rádio FM
                  </span>
                  <span className="text-slate-200 font-bold">
                    {Math.round(telemetry.radioVolume * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(telemetry.radioVolume * 100)}
                  onChange={(e) => handleRadioVolumeChange(Number(e.target.value) / 100)}
                  aria-label="Volume da rádio FM"
                  className="w-full accent-emerald-400 cursor-pointer h-1.5"
                />
              </div>

              <div className="pt-2 border-t border-slate-800/90 space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-mono-tech">
                  <span className="text-slate-300">Gráficos / Nitidez</span>
                  <span className="text-[10px] text-slate-400">
                    {telemetry.graphicsQuality === 'native'
                      ? '2.5x máx. · Aniso Máx. · 2048'
                      : telemetry.graphicsQuality === 'ultra'
                        ? '2.0x máx. · Aniso 8x · 2048'
                        : telemetry.graphicsQuality === 'high'
                          ? isMobileDevice
                            ? '2.0x máx. · Aniso 8x · 1536'
                            : '1.25x · Aniso 8x · 1536'
                          : telemetry.graphicsQuality === 'medium'
                            ? isMobileDevice
                              ? '1.25x · Eco · 1024'
                              : '1.15x · Eco · 1024'
                            : '1.0x · Leve · Sem Sombras'}
                  </span>
                </div>
                <div className="grid grid-cols-5 gap-0.5 bg-slate-950/90 p-0.5 rounded-md border border-slate-800">
                  {(
                    [
                      { id: 'native', label: 'Nativo', activeCls: 'bg-emerald-500/25 text-emerald-200 border-emerald-400/50' },
                      { id: 'ultra', label: 'Ultra', activeCls: 'bg-violet-500/25 text-violet-200 border-violet-400/50' },
                      { id: 'high', label: 'Alto', activeCls: 'bg-sky-500/25 text-sky-200 border-sky-400/50' },
                      { id: 'medium', label: 'Médio', activeCls: 'bg-amber-500/25 text-amber-200 border-amber-400/50' },
                      { id: 'low', label: 'Leve', activeCls: 'bg-slate-600/35 text-slate-200 border-slate-400/50' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handleGraphicsQualityChange(opt.id)}
                      className={`px-1 py-1 rounded text-[10px] font-mono-tech font-bold transition-colors cursor-pointer border ${
                        telemetry.graphicsQuality === opt.id
                          ? opt.activeCls
                          : 'text-slate-400 hover:text-slate-200 border-transparent'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {/* Mapa 100% Renderizado / Otimizado Toggle */}
                <div className="pt-2 border-t border-slate-800/80 space-y-1">
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono-tech">
                    <span className="text-slate-300">
                      Visão do Mapa{' '}
                      <span className="text-slate-500">
                        ({telemetry.fullWorldMode ? '100%' : 'Otim.'})
                      </span>
                    </span>
                    <div className="grid grid-cols-2 gap-1 bg-slate-950/90 p-0.5 rounded-md border border-slate-800 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          if (!telemetry.fullWorldMode) handleToggleFullWorldMode();
                        }}
                        className={`px-2 py-0.5 rounded text-[10px] font-bold transition-colors cursor-pointer border ${
                          telemetry.fullWorldMode
                            ? 'bg-sky-500/25 text-sky-200 border-sky-400/60'
                            : 'text-slate-400 hover:text-slate-200 border-transparent'
                        }`}
                      >
                        Mapa Completo
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (telemetry.fullWorldMode) handleToggleFullWorldMode();
                        }}
                        className={`px-2 py-0.5 rounded text-[10px] font-bold transition-colors cursor-pointer border ${
                          !telemetry.fullWorldMode
                            ? 'bg-emerald-500/25 text-emerald-300 border-emerald-400/50'
                            : 'text-slate-400 hover:text-slate-200 border-transparent'
                        }`}
                      >
                        Otimizado
                      </button>
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-[9px] font-mono-tech text-slate-400 tabular-nums">
                    <span>{telemetry.fps} FPS · {telemetry.frameTimeMs.toFixed(1)} ms</span>
                    <span>
                      {telemetry.drawCalls} calls · {Math.round(telemetry.triangles / 1000)}k tris ·{' '}
                      {Math.round(telemetry.activeInstances / 1000)}k inst
                    </span>
                  </div>
                </div>
              </div>

              <div className="pt-2 border-t border-slate-800/90 flex items-center justify-between gap-2 text-[11px] font-mono-tech">
                <span className="text-slate-300">
                  Dinheiro Infinito{' '}
                  <span className="text-slate-500">
                    ({telemetry.infiniteMoney ? 'Saldo $∞' : 'Saldo Normal'})
                  </span>
                </span>
                <div className="grid grid-cols-2 gap-1 bg-slate-950/90 p-0.5 rounded-md border border-slate-800 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      if (!telemetry.infiniteMoney) handleToggleInfiniteMoney();
                    }}
                    className={`px-2 py-0.5 rounded text-[10px] font-bold transition-colors cursor-pointer border ${
                      telemetry.infiniteMoney
                        ? 'bg-emerald-500/25 text-emerald-300 border-emerald-400/50'
                        : 'text-slate-400 hover:text-slate-200 border-transparent'
                    }`}
                  >
                    ON
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (telemetry.infiniteMoney) handleToggleInfiniteMoney();
                    }}
                    className={`px-2 py-0.5 rounded text-[10px] font-bold transition-colors cursor-pointer border ${
                      !telemetry.infiniteMoney
                        ? 'bg-amber-500/25 text-amber-300 border-amber-400/50'
                        : 'text-slate-400 hover:text-slate-200 border-transparent'
                    }`}
                  >
                    OFF
                  </button>
                </div>
              </div>

              <div className="pt-2 border-t border-slate-800/90 flex items-center justify-between gap-2 text-[11px] font-mono-tech">
                <span className="text-slate-300">
                  Controles Touch{' '}
                  <span className="text-slate-500">
                    ({touchControlsEnabled ? 'Mobile ON' : 'Oculto'})
                  </span>
                </span>
                <div className="grid grid-cols-2 gap-1 bg-slate-950/90 p-0.5 rounded-md border border-slate-800 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      if (!touchControlsEnabled) handleToggleTouchControls();
                    }}
                    className={`px-2 py-0.5 rounded text-[10px] font-bold transition-colors cursor-pointer border ${
                      touchControlsEnabled
                        ? 'bg-sky-500/25 text-sky-300 border-sky-400/50'
                        : 'text-slate-400 hover:text-slate-200 border-transparent'
                    }`}
                  >
                    ON
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (touchControlsEnabled) handleToggleTouchControls();
                    }}
                    className={`px-2 py-0.5 rounded text-[10px] font-bold transition-colors cursor-pointer border ${
                      !touchControlsEnabled
                        ? 'bg-slate-700/60 text-slate-200 border-slate-500/50'
                        : 'text-slate-400 hover:text-slate-200 border-transparent'
                    }`}
                  >
                    OFF
                  </button>
                </div>
              </div>
            </div>

            <div className="mt-4 flex flex-col gap-2">
              <button
                type="button"
                onClick={handleResume}
                className="w-full py-2.5 px-4 bg-red-600 hover:bg-red-500 text-white font-display font-bold text-sm tracking-wider rounded-lg transition-colors cursor-pointer"
              >
                RETOMAR VOO
              </button>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={handleOpenHangar}
                  className="flex items-center justify-center gap-1.5 py-2 px-3 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/45 text-amber-200 font-display font-bold text-xs tracking-wider rounded-lg transition-colors cursor-pointer"
                >
                  <Wrench className="w-3.5 h-3.5" />
                  <span>HANGAR [P]</span>
                </button>
                <button
                  type="button"
                  onClick={handleOpenStats}
                  className="flex items-center justify-center gap-1.5 py-2 px-3 bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/45 text-sky-200 font-display font-bold text-xs tracking-wider rounded-lg transition-colors cursor-pointer"
                >
                  <Trophy className="w-3.5 h-3.5" />
                  <span>ESTATÍSTICAS [I]</span>
                </button>
              </div>

              <button
                type="button"
                onClick={handleOpenFlightSettings}
                className="w-full flex items-center justify-center gap-1.5 py-2 px-4 bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/45 text-sky-200 font-display font-bold text-xs tracking-wider rounded-lg transition-colors cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>SENSIBILIDADE E MANOBRAS DE VOO</span>
              </button>

              <button
                type="button"
                onClick={handleResetToBase}
                className="w-full flex items-center justify-center gap-1.5 py-2 px-4 bg-slate-800 hover:bg-slate-700 text-slate-100 font-medium text-xs rounded-lg transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Nova Partida / Resetar na Base</span>
              </button>

              <button
                type="button"
                onClick={handleReturnToTitle}
                className="w-full flex items-center justify-center gap-1.5 py-2 px-4 bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 hover:text-white font-medium text-xs rounded-lg transition-colors cursor-pointer"
              >
                <Home className="w-3.5 h-3.5" />
                <span>Voltar ao Menu Inicial</span>
              </button>

              <PWAInstallButton />
            </div>
          </div>
        </div>
      )}

      {/* Flight Sensitivity & Maneuver Settings Modal */}
      {showFlightSettings && (phase === 'playing' || phase === 'paused') && (
        <FlightSettingsModal
          tuning={telemetry.flightTuning}
          activeHelicopterName={telemetry.activeHelicopterName}
          infiniteMoney={telemetry.infiniteMoney}
          onToggleInfiniteMoney={handleToggleInfiniteMoney}
          onUpdate={handleUpdateFlightTuning}
          onClose={handleCloseFlightSettings}
        />
      )}

      {/* Company Logbook Statistics & Achievements Modal (Title, Pause, or Key I) */}
      {showStatsModal && (
        <StatsAchievementsModal telemetry={telemetry} onClose={handleCloseStats} />
      )}

      {/* Aircraft Damaged Recovery Modal */}
      {phase === 'damaged' && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-[#070d17]/78 p-4">
          <div className="bg-[#0B121E] border border-red-500/70 rounded-xl p-6 w-full max-w-sm shadow-2xl">
            <h2 className="font-display font-bold text-2xl text-red-400 tracking-wide">
              DANOS CRÍTICOS
            </h2>
            <p className="text-sm text-slate-300 mt-1.5">
              A integridade do casco chegou a 0%. A equipe de solo de {telemetry.companyName} pode
              rebocar e reparar a aeronave na Base Aérea.
            </p>

            <div className="mt-5 p-3 rounded-lg bg-slate-900 border border-slate-800 flex items-center justify-between text-xs font-mono-tech">
              <span className="text-slate-400">CAIXA DA EMPRESA</span>
              <span className="text-emerald-400 font-bold">
                {telemetry.infiniteMoney
                  ? '$∞ · Ilimitado'
                  : `$${telemetry.money.toLocaleString('pt-BR')}`}
              </span>
            </div>

            <button
              type="button"
              onClick={handleResetToBase}
              className="mt-5 w-full py-2.5 px-4 bg-red-600 hover:bg-red-500 text-white font-display font-bold text-sm tracking-wider rounded-lg transition-colors cursor-pointer"
            >
              REPARAR NA BASE AÉREA
            </button>
          </div>
        </div>
      )}
    </main>
  );
}
