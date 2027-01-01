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
    <div className="min-h-dvh bg-bg-main text-text-main">
      {activeView === 'home' && <HomeView />}
      {activeView === 'history' && <HistoryView />}
      {activeView === 'settings' && <SettingsView />}
      {activeView === 'drill' && <DrillRoom />}

      {/* Hide all navigation when DrillRoom is active */}
      {activeView !== 'drill' && (
        <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-border-sub bg-bg-card/95 backdrop-blur-md">
          <div className="mx-auto grid max-w-2xl grid-cols-3 pb-[env(safe-area-inset-bottom)]">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeView === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setActiveView(item.key)}
                  className={`flex h-14 flex-col items-center justify-center gap-1 text-[11px] font-medium transition ${
                    active ? 'text-accent' : 'text-text-muted hover:text-text-main'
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
