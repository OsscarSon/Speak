import React, { useEffect } from 'react';
import { History, Mic, Settings } from 'lucide-react';
import { DrillRoom } from './components/DrillRoom';
import { HistoryView } from './components/HistoryView';
import { HomeView } from './components/HomeView';
import { SettingsView } from './components/SettingsView';
import { useDrillStore } from './store/useDrillStore';
import type { ViewKey } from './types';

const NAV_ITEMS: { key: Exclude<ViewKey, 'drill'>; label: string; icon: React.FC<{ className?: string }> }[] = [
  { key: 'home', label: '开练', icon: Mic },
  { key: 'history', label: '历史', icon: History },
  { key: 'settings', label: '题库与设置', icon: Settings },
];

const StudioBackgroundArt: React.FC = () => (
  <svg
    aria-hidden="true"
    viewBox="0 0 1440 900"
    preserveAspectRatio="xMidYMid slice"
    className="pointer-events-none fixed inset-0 z-0 h-full w-full select-none"
  >
    <defs>
      <linearGradient id="wave-grad-1" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stopColor="#38BDF8" stopOpacity="0" />
        <stop offset="22%" stopColor="#38BDF8" stopOpacity="0.32" />
        <stop offset="50%" stopColor="#3B82F6" stopOpacity="0.22" />
        <stop offset="78%" stopColor="#6366F1" stopOpacity="0.32" />
        <stop offset="100%" stopColor="#6366F1" stopOpacity="0" />
      </linearGradient>
      <linearGradient id="wave-grad-2" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stopColor="#3B82F6" stopOpacity="0" />
        <stop offset="30%" stopColor="#60A5FA" stopOpacity="0.20" />
        <stop offset="70%" stopColor="#818CF8" stopOpacity="0.20" />
        <stop offset="100%" stopColor="#818CF8" stopOpacity="0" />
      </linearGradient>
      <linearGradient id="wave-fill-1" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#3B82F6" stopOpacity="0.14" />
        <stop offset="100%" stopColor="#3B82F6" stopOpacity="0" />
      </linearGradient>
      <linearGradient id="spec-grad" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stopColor="#6366F1" stopOpacity="0" />
        <stop offset="45%" stopColor="#6366F1" stopOpacity="0.34" />
        <stop offset="85%" stopColor="#38BDF8" stopOpacity="0.28" />
        <stop offset="100%" stopColor="#F59E0B" stopOpacity="0.22" />
      </linearGradient>
      <radialGradient id="polar-glow" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.24" />
        <stop offset="55%" stopColor="#3B82F6" stopOpacity="0.06" />
        <stop offset="100%" stopColor="#3B82F6" stopOpacity="0" />
      </radialGradient>
    </defs>

    {/* Left flank: condenser-mic polar pickup pattern rings */}
    <g transform="translate(150 320)">
      <circle r="210" fill="url(#polar-glow)" />
      <circle r="195" fill="none" stroke="rgba(148,163,184,0.12)" strokeWidth="1" strokeDasharray="4 8" />
      <circle r="145" fill="none" stroke="rgba(56,189,248,0.16)" strokeWidth="1" />
      <circle r="96" fill="none" stroke="rgba(59,130,246,0.20)" strokeWidth="1" />
      <circle r="48" fill="none" stroke="rgba(147,197,253,0.22)" strokeWidth="1" />
      {/* Cardioid pickup silhouette */}
      <path
        d="M 0,-122 C 88,-122 132,-48 118,22 C 106,82 54,102 0,68 C -54,102 -106,82 -118,22 C -132,-48 -88,-122 0,-122 Z"
        fill="rgba(59,130,246,0.04)"
        stroke="rgba(96,165,250,0.26)"
        strokeWidth="1.2"
      />
      {/* Subtle axis ticks */}
      <line x1="-215" y1="0" x2="215" y2="0" stroke="rgba(148,163,184,0.08)" strokeWidth="1" />
      <line x1="0" y1="-215" x2="0" y2="215" stroke="rgba(148,163,184,0.08)" strokeWidth="1" />
      <circle r="3.5" fill="#38BDF8" fillOpacity="0.65" />
    </g>

    {/* Right flank: calibrated frequency spectrum curve & console markings */}
    <g transform="translate(1030 160)">
      <path
        d="M 0,430 C 48,420 82,315 130,275 C 175,238 212,350 258,318 C 304,286 332,165 385,152 L 420,165 L 420,460 L 0,460 Z"
        fill="url(#wave-fill-1)"
      />
      <path
        d="M 0,430 C 48,420 82,315 130,275 C 175,238 212,350 258,318 C 304,286 332,165 385,152 L 420,165"
        fill="none"
        stroke="url(#spec-grad)"
        strokeWidth="1.8"
      />
      {/* Fine vertical meter ticks */}
      <g stroke="rgba(148,163,184,0.18)" strokeWidth="1">
        {Array.from({ length: 13 }).map((_, i) => {
          const y = 80 + i * 28;
          const len = i % 3 === 0 ? 18 : 9;
          return <line key={i} x1={372 - len} y1={y} x2={372} y2={y} />;
        })}
      </g>
      <g
        fill="rgba(148,163,184,0.28)"
        fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
        fontSize="10"
        letterSpacing="1.4"
      >
        <text x="292" y="84">0 dB</text>
        <text x="282" y="168">-12 dB</text>
        <text x="282" y="252">-24 dB</text>
        <text x="242" y="458">48 kHz · CH 01/02</text>
      </g>
    </g>

    {/* Flowing layered harmonic soundwave ribbons across the canvas */}
    <g className="studio-wave-drift">
      <path
        d="M -60,510 C 180,380 410,630 690,485 C 960,345 1210,565 1510,430 L 1510,920 L -60,920 Z"
        fill="url(#wave-fill-1)"
      />
      <path
        d="M -60,510 C 180,380 410,630 690,485 C 960,345 1210,565 1510,430"
        fill="none"
        stroke="url(#wave-grad-1)"
        strokeWidth="2.2"
      />
      <path
        d="M -60,555 C 220,665 460,410 740,535 C 1020,655 1250,430 1510,520"
        fill="none"
        stroke="url(#wave-grad-2)"
        strokeWidth="1.6"
      />
      <path
        d="M -60,455 C 210,535 450,350 730,445 C 1010,540 1240,365 1510,455"
        fill="none"
        stroke="url(#wave-grad-2)"
        strokeWidth="1.2"
        strokeDasharray="6 6"
      />
      <path
        d="M -60,615 C 260,525 510,700 810,595 C 1090,498 1280,660 1510,580"
        fill="none"
        stroke="url(#wave-grad-1)"
        strokeWidth="1.3"
        opacity="0.7"
      />
    </g>

    {/* Left bottom quiet studio label */}
    <text
      x="56"
      y="842"
      fill="rgba(148,163,184,0.22)"
      fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
      fontSize="10"
      letterSpacing="2"
    >
      SPEAK · STUDIO CONSOLE · STEREO IN
    </text>
  </svg>
);

export const App: React.FC = () => {
  const { activeView, setActiveView, runAudioCleanup } = useDrillStore();

  useEffect(() => {
    void runAudioCleanup();
  }, [runAudioCleanup]);

  return (
    <div className="relative min-h-dvh bg-bg-main text-text-main">
      {/* Subtle atmospheric studio backdrop */}
      <div
        aria-hidden="true"
        className={activeView === 'drill' ? 'studio-backdrop-drill' : 'studio-backdrop'}
      />

      {/* Acoustic vector artwork behind non-drill views */}
      {activeView !== 'drill' && <StudioBackgroundArt />}

      {/* Foreground app views */}
      <div className="relative z-10">
        {activeView === 'home' && <HomeView />}
        {activeView === 'history' && <HistoryView />}
        {activeView === 'settings' && <SettingsView />}
        {activeView === 'drill' && <DrillRoom />}
      </div>

      {/* Floating glass studio dock (hidden inside DrillRoom) */}
      {activeView !== 'drill' && (
        <nav className="pointer-events-none fixed inset-x-0 bottom-0 z-40 px-4 pb-[max(0.9rem,env(safe-area-inset-bottom))]">
          <div className="pointer-events-auto mx-auto grid max-w-md grid-cols-3 gap-1 rounded-2xl border border-white/10 bg-[#12161E]/85 p-1.5 backdrop-blur-xl shadow-[0_14px_40px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(255,255,255,0.06)]">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeView === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setActiveView(item.key)}
                  className={`flex h-12 flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-medium transition ${
                    active
                      ? 'bg-accent/18 text-accent shadow-[inset_0_1px_0_rgba(147,197,253,0.2)]'
                      : 'text-text-muted hover:bg-white/[0.03] hover:text-text-main'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </nav>
      )}
    </div>
  );
};

export default App;
