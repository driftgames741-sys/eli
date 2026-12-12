import { useEffect, useState } from 'react';
import { Copy, RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import {
  clampFlightTuning,
  copyPlayerToPartnerTuning,
  DEFAULT_FLIGHT_TUNING,
  FLIGHT_TUNING_BOUNDS,
} from '../game/FlightTuning';
import type {
  FlightTuningSettings,
  PartnerUnitFlightTuning,
  PlayerFlightTuning,
} from '../game/types';

interface FlightSettingsModalProps {
  tuning: FlightTuningSettings;
  activeHelicopterName: string;
  infiniteMoney: boolean;
  onToggleInfiniteMoney: () => void;
  onUpdate: (next: FlightTuningSettings) => void;
  onClose: () => void;
}

type PartnerEditTarget = 'both' | 'eli1' | 'eli2';

function formatMultiplier(val: number): string {
  return `${val.toFixed(2)}x`;
}

export function FlightSettingsModal({
  tuning,
  activeHelicopterName,
  infiniteMoney,
  onToggleInfiniteMoney,
  onUpdate,
  onClose,
}: FlightSettingsModalProps) {
  const [partnerTab, setPartnerTab] = useState<PartnerEditTarget>(
    tuning.partnersSync ? 'both' : 'eli1'
  );

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey, true);
    return () => {
      window.removeEventListener('keydown', handleKey, true);
    };
  }, [onClose]);

  const updatePlayer = (patch: Partial<PlayerFlightTuning>) => {
    onUpdate(
      clampFlightTuning({
        ...tuning,
        player: {
          ...tuning.player,
          ...patch,
        },
      })
    );
  };

  const selectPartnerTab = (tab: PartnerEditTarget) => {
    setPartnerTab(tab);
    if (tab === 'both' && !tuning.partnersSync) {
      onUpdate(
        clampFlightTuning({
          ...tuning,
          partnersSync: true,
          eli2: { ...tuning.eli1 },
        })
      );
    } else if (tab !== 'both' && tuning.partnersSync) {
      onUpdate(
        clampFlightTuning({
          ...tuning,
          partnersSync: false,
        })
      );
    }
  };

  const activePartnerValues: PartnerUnitFlightTuning =
    partnerTab === 'eli2' ? tuning.eli2 : tuning.eli1;

  const updateActivePartner = (patch: Partial<PartnerUnitFlightTuning>) => {
    if (partnerTab === 'both') {
      const nextUnit = { ...tuning.eli1, ...patch };
      onUpdate(
        clampFlightTuning({
          ...tuning,
          partnersSync: true,
          eli1: nextUnit,
          eli2: { ...nextUnit },
        })
      );
    } else if (partnerTab === 'eli1') {
      onUpdate(
        clampFlightTuning({
          ...tuning,
          partnersSync: false,
          eli1: { ...tuning.eli1, ...patch },
        })
      );
    } else {
      onUpdate(
        clampFlightTuning({
          ...tuning,
          partnersSync: false,
          eli2: { ...tuning.eli2, ...patch },
        })
      );
    }
  };

  const handleCopyFromPlayer = () => {
    const copied = copyPlayerToPartnerTuning(tuning.player);
    if (partnerTab === 'both') {
      onUpdate(
        clampFlightTuning({
          ...tuning,
          partnersSync: true,
          eli1: copied,
          eli2: { ...copied },
        })
      );
    } else if (partnerTab === 'eli1') {
      onUpdate(
        clampFlightTuning({
          ...tuning,
          partnersSync: false,
          eli1: copied,
        })
      );
    } else {
      onUpdate(
        clampFlightTuning({
          ...tuning,
          partnersSync: false,
          eli2: copied,
        })
      );
    }
  };

  const handleResetDefaults = () => {
    setPartnerTab('both');
    onUpdate(clampFlightTuning(DEFAULT_FLIGHT_TUNING));
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-[#070d17]/78 p-3 sm:p-5 select-none"
      onClick={onClose}
    >
      <div
        className="bg-[#0B121E] border border-slate-700/80 rounded-xl w-full max-w-3xl max-h-[92vh] overflow-y-auto shadow-2xl p-4 sm:p-5"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-800">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-sky-400 shrink-0" />
              <h2 className="font-display font-bold text-lg sm:text-xl text-white tracking-wide truncate">
                SENSIBILIDADE E MANOBRAS DE VOO
              </h2>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Ajuste curvas inclinadas (Roll/Bank), giro 360° (Yaw), suavização e Flight Assist para{' '}
              <span className="text-sky-300 font-semibold">{activeHelicopterName}</span> e para os 2 parceiros.
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition-colors cursor-pointer shrink-0"
            title="Fechar (Esc)"
            aria-label="Fechar configurações de voo"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Two Columns: Player Official Helicopter | Wingman 1 & 2 */}
        <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {/* SECTION 1: PLAYER HELICOPTER */}
          <section className="rounded-lg bg-slate-900/85 border border-slate-800 p-3.5 flex flex-col justify-between gap-3">
            <div>
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-800/80">
                <h3 className="font-display font-bold text-sm tracking-wide text-sky-300">
                  HELICÓPTERO OFICIAL (JOGADOR)
                </h3>
                <span className="text-[10px] font-mono-tech text-slate-400 whitespace-nowrap">
                  {activeHelicopterName}
                </span>
              </div>

              <div className="mt-3 space-y-3">
                {/* Roll / Bank Sensitivity */}
                <div>
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span className="text-slate-200 font-medium">
                      Curva Lateral (Roll / Bank)
                    </span>
                    <span className="font-mono-tech text-sky-300 font-bold">
                      {formatMultiplier(tuning.player.rollSensitivity)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={FLIGHT_TUNING_BOUNDS.rollMin}
                    max={FLIGHT_TUNING_BOUNDS.rollMax}
                    step={0.05}
                    value={tuning.player.rollSensitivity}
                    onChange={(e) =>
                      updatePlayer({ rollSensitivity: Number(e.target.value) })
                    }
                    aria-label="Sensibilidade de curva lateral do jogador"
                    className="w-full accent-sky-400 cursor-pointer h-1.5"
                  />
                  <div className="flex justify-between text-[10px] font-mono-tech text-slate-500 mt-0.5">
                    <span>Suave ({FLIGHT_TUNING_BOUNDS.rollMin.toFixed(1)}x)</span>
                    <span>Inclinado ({FLIGHT_TUNING_BOUNDS.rollMax.toFixed(1)}x)</span>
                  </div>
                </div>

                {/* 360° Yaw Sensitivity */}
                <div>
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span className="text-slate-200 font-medium">
                      Giro 360° (Yaw / Cauda)
                    </span>
                    <span className="font-mono-tech text-sky-300 font-bold">
                      {formatMultiplier(tuning.player.yawSensitivity)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={FLIGHT_TUNING_BOUNDS.yawMin}
                    max={FLIGHT_TUNING_BOUNDS.yawMax}
                    step={0.05}
                    value={tuning.player.yawSensitivity}
                    onChange={(e) =>
                      updatePlayer({ yawSensitivity: Number(e.target.value) })
                    }
                    aria-label="Sensibilidade de giro 360 graus do jogador"
                    className="w-full accent-sky-400 cursor-pointer h-1.5"
                  />
                  <div className="flex justify-between text-[10px] font-mono-tech text-slate-500 mt-0.5">
                    <span>Preciso ({FLIGHT_TUNING_BOUNDS.yawMin.toFixed(1)}x)</span>
                    <span>Rápido ({FLIGHT_TUNING_BOUNDS.yawMax.toFixed(1)}x)</span>
                  </div>
                </div>

                {/* Damping / Smoothing */}
                <div>
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span className="text-slate-200 font-medium">
                      Suavização / Resposta (Damping)
                    </span>
                    <span className="font-mono-tech text-sky-300 font-bold">
                      {formatMultiplier(tuning.player.damping)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={FLIGHT_TUNING_BOUNDS.dampingMin}
                    max={FLIGHT_TUNING_BOUNDS.dampingMax}
                    step={0.05}
                    value={tuning.player.damping}
                    onChange={(e) => updatePlayer({ damping: Number(e.target.value) })}
                    aria-label="Suavização e resposta de manobra do jogador"
                    className="w-full accent-sky-400 cursor-pointer h-1.5"
                  />
                  <div className="flex justify-between text-[10px] font-mono-tech text-slate-500 mt-0.5">
                    <span>Fluido ({FLIGHT_TUNING_BOUNDS.dampingMin.toFixed(1)}x)</span>
                    <span>Firme ({FLIGHT_TUNING_BOUNDS.dampingMax.toFixed(1)}x)</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Flight Assist ON / OFF */}
            <div className="pt-2.5 border-t border-slate-800/80">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-100">
                    Flight Assist (Nivelamento / Deslize)
                  </div>
                  <div className="text-[11px] text-slate-400 leading-snug mt-0.5">
                    {tuning.player.flightAssist
                      ? 'Ligado: nivela o helicóptero suavemente ao soltar as teclas.'
                      : 'Desligado: mantém inclinação e deslize aerodinâmico contínuo nas curvas.'}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    updatePlayer({ flightAssist: !tuning.player.flightAssist })
                  }
                  className={`px-3 py-1.5 rounded-md font-mono-tech text-xs font-bold border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    tuning.player.flightAssist
                      ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-200 hover:bg-emerald-500/30'
                      : 'bg-amber-500/20 border-amber-400/60 text-amber-200 hover:bg-amber-500/30'
                  }`}
                >
                  {tuning.player.flightAssist ? 'ASSIST: ON' : 'ASSIST: OFF'}
                </button>
              </div>
            </div>
          </section>

          {/* SECTION 2: PARTNER HELICOPTERS (WINGMAN 1 & 2) */}
          <section className="rounded-lg bg-slate-900/85 border border-slate-800 p-3.5 flex flex-col justify-between gap-3">
            <div>
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-800/80">
                <h3 className="font-display font-bold text-sm tracking-wide text-amber-300">
                  PARCEIROS (ELI 1 E ELI 2)
                </h3>
                <span className="text-[10px] font-mono-tech text-slate-400 whitespace-nowrap">
                  {partnerTab === 'both'
                    ? 'Sincronizados'
                    : partnerTab === 'eli1'
                      ? 'Ajustando Eli 1'
                      : 'Ajustando Eli 2'}
                </span>
              </div>

              {/* Sync vs Individual Selector */}
              <div className="mt-2.5 grid grid-cols-3 gap-1 bg-slate-950/90 p-0.5 rounded-md border border-slate-800">
                {(
                  [
                    { id: 'both', label: 'Ambos' },
                    { id: 'eli1', label: 'Eli 1' },
                    { id: 'eli2', label: 'Eli 2' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => selectPartnerTab(tab.id)}
                    className={`px-2 py-1 rounded text-[11px] font-mono-tech font-bold transition-colors cursor-pointer border whitespace-nowrap ${
                      partnerTab === tab.id
                        ? 'bg-amber-500/20 text-amber-200 border-amber-400/55'
                        : 'text-slate-400 hover:text-slate-200 border-transparent'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="mt-3 space-y-3">
                {/* Partner Roll / Bank */}
                <div>
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span className="text-slate-200 font-medium">
                      Curva Lateral (Roll / Bank)
                    </span>
                    <span className="font-mono-tech text-amber-300 font-bold">
                      {formatMultiplier(activePartnerValues.rollSensitivity)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={FLIGHT_TUNING_BOUNDS.rollMin}
                    max={FLIGHT_TUNING_BOUNDS.rollMax}
                    step={0.05}
                    value={activePartnerValues.rollSensitivity}
                    onChange={(e) =>
                      updateActivePartner({ rollSensitivity: Number(e.target.value) })
                    }
                    aria-label="Curva lateral dos helicópteros parceiros"
                    className="w-full accent-amber-400 cursor-pointer h-1.5"
                  />
                  <div className="flex justify-between text-[10px] font-mono-tech text-slate-500 mt-0.5">
                    <span>Contida ({FLIGHT_TUNING_BOUNDS.rollMin.toFixed(1)}x)</span>
                    <span>Acentuada ({FLIGHT_TUNING_BOUNDS.rollMax.toFixed(1)}x)</span>
                  </div>
                </div>

                {/* Partner 360° Yaw */}
                <div>
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span className="text-slate-200 font-medium">
                      Giro 360° (Yaw)
                    </span>
                    <span className="font-mono-tech text-amber-300 font-bold">
                      {formatMultiplier(activePartnerValues.yawSensitivity)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={FLIGHT_TUNING_BOUNDS.yawMin}
                    max={FLIGHT_TUNING_BOUNDS.yawMax}
                    step={0.05}
                    value={activePartnerValues.yawSensitivity}
                    onChange={(e) =>
                      updateActivePartner({ yawSensitivity: Number(e.target.value) })
                    }
                    aria-label="Giro 360 graus dos helicópteros parceiros"
                    className="w-full accent-amber-400 cursor-pointer h-1.5"
                  />
                  <div className="flex justify-between text-[10px] font-mono-tech text-slate-500 mt-0.5">
                    <span>Gradual ({FLIGHT_TUNING_BOUNDS.yawMin.toFixed(1)}x)</span>
                    <span>Ágil ({FLIGHT_TUNING_BOUNDS.yawMax.toFixed(1)}x)</span>
                  </div>
                </div>

                {/* Partner Maneuver Agility / Response */}
                <div>
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span className="text-slate-200 font-medium">
                      Resposta / Agilidade de Manobra
                    </span>
                    <span className="font-mono-tech text-amber-300 font-bold">
                      {formatMultiplier(activePartnerValues.agility)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={FLIGHT_TUNING_BOUNDS.agilityMin}
                    max={FLIGHT_TUNING_BOUNDS.agilityMax}
                    step={0.05}
                    value={activePartnerValues.agility}
                    onChange={(e) =>
                      updateActivePartner({ agility: Number(e.target.value) })
                    }
                    aria-label="Agilidade de manobra dos helicópteros parceiros"
                    className="w-full accent-amber-400 cursor-pointer h-1.5"
                  />
                  <div className="flex justify-between text-[10px] font-mono-tech text-slate-500 mt-0.5">
                    <span>Pesada ({FLIGHT_TUNING_BOUNDS.agilityMin.toFixed(1)}x)</span>
                    <span>Ágil ({FLIGHT_TUNING_BOUNDS.agilityMax.toFixed(1)}x)</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Quick Copy Button */}
            <div className="pt-2.5 border-t border-slate-800/80">
              <button
                type="button"
                onClick={handleCopyFromPlayer}
                className="w-full flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/45 text-sky-200 font-display font-bold text-xs tracking-wide transition-colors cursor-pointer whitespace-nowrap"
              >
                <Copy className="w-3.5 h-3.5 shrink-0" />
                <span>Copiar Configuração do Meu Eli Oficial</span>
              </button>
            </div>
          </section>
        </div>

        {/* Footer Actions */}
        <div className="mt-4 pt-3 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleResetDefaults}
              className="flex items-center gap-1.5 py-2 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Restaurar Padrão</span>
            </button>

            <button
              type="button"
              onClick={onToggleInfiniteMoney}
              className={`flex items-center gap-1.5 py-2 px-3 rounded-lg border text-[11px] font-mono-tech font-bold transition-colors cursor-pointer whitespace-nowrap ${
                infiniteMoney
                  ? 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/45 text-emerald-300'
                  : 'bg-slate-900 hover:bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-200'
              }`}
              title="Alternar entre Dinheiro Infinito ($∞) e Saldo Normal"
            >
              <span>Dinheiro Infinito: {infiniteMoney ? 'ON ($∞)' : 'OFF'}</span>
            </button>
          </div>

          <div className="flex items-center gap-2 ml-auto">
            <span className="text-[11px] text-slate-400 hidden sm:inline">
              Alterações salvas automaticamente
            </span>
            <button
              type="button"
              onClick={onClose}
              className="py-2 px-4 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-display font-bold text-xs tracking-wider transition-colors cursor-pointer whitespace-nowrap"
            >
              CONCLUIR E VOAR
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
