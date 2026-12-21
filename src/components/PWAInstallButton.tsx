import { useState } from 'react';
import { Download } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export function PWAInstallButton() {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => {
          void install();
        }}
        className="w-full flex items-center justify-center gap-1.5 py-2 px-4 bg-emerald-500/18 hover:bg-emerald-500/28 border border-emerald-400/55 text-emerald-200 font-display font-bold text-xs tracking-wider rounded-lg transition-colors cursor-pointer"
      >
        <Download className="w-3.5 h-3.5" />
        <span>INSTALAR APP (TELA CHEIA)</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <div className="w-full">
        <button
          type="button"
          onClick={() => setShowIOSGuide((prev) => !prev)}
          className="w-full flex items-center justify-center gap-1.5 py-2 px-4 bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/50 text-emerald-200 font-display font-bold text-xs tracking-wider rounded-lg transition-colors cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          <span>INSTALAR NO IPHONE / IPAD</span>
        </button>
        {showIOSGuide && (
          <p className="mt-1.5 px-2.5 py-2 rounded-lg bg-slate-900 border border-slate-700/80 text-[11px] text-slate-300 leading-snug">
            No Safari, toque em <strong>Compartilhar</strong> e depois em{' '}
            <strong>Adicionar à Tela de Início</strong> para abrir em tela cheia.
          </p>
        )}
      </div>
    );
  }

  return null;
}
