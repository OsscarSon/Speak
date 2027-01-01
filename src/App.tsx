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
          <div className="pointer-events-auto mx-auto grid max-w-md grid-cols-3 gap-1 rounded-2xl border border-white/10 bg-[#12161E]/88 p-1.5 backdrop-blur-xl shadow-[0_14px_40px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(255,255,255,0.06)]">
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
