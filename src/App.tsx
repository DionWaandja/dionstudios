import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppSettings } from './types';
import { assetRuntime } from './lib/media';
import { clearLlmKey, loadSettings, saveSettings } from './lib/storage';
import { BrandMark, Icon } from './components/Icon';
import type { IconName } from './components/Icon';
import { SettingsModal } from './components/SettingsModal';
import { StudioPage } from './pages/StudioPage';
import { ContentPage } from './pages/ContentPage';
import { TextVideoPage } from './pages/TextVideoPage';
import type { T2VSeed } from './pages/TextVideoPage';

type Tab = 'studio' | 'content' | 'text';
type OfflineState = 'checking' | 'ready' | 'unavailable' | 'dev';

const TABS: { id: Tab; no: string; label: string; short: string; sub: string; icon: IconName }[] = [
  { id: 'studio', no: '01', label: 'Editing Agent', short: 'Edit', sub: 'Plan, cut and render', icon: 'studio' },
  { id: 'content', no: '02', label: 'Content Agent', short: 'Content', sub: 'Hooks, script, captions', icon: 'sparkles' },
  { id: 'text', no: '03', label: 'Text → Video', short: 'Text → Video', sub: 'Type a script, get a film', icon: 'film' },
];

function readTabFromHash(): Tab {
  const hash = window.location.hash.replace('#', '').toLowerCase();
  if (hash === 'content') return 'content';
  if (hash === 'text' || hash === 'text-video') return 'text';
  return 'studio';
}

export function App() {
  const [tab, setTab] = useState<Tab>(() => readTabFromHash());
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [toast, setToast] = useState<{ id: number; message: string } | null>(null);
  const [t2vSeed, setT2vSeed] = useState<T2VSeed | null>(null);
  const [offline, setOffline] = useState<OfflineState>('checking');
  const hostRef = useRef<HTMLDivElement>(null);

  const notify = useCallback((message: string) => {
    setToast({ id: Date.now() + Math.random(), message });
  }, []);

  const switchTab = useCallback((next: Tab) => {
    setTab(next);
    try {
      window.history.replaceState(null, '', next === 'studio' ? '#studio' : `#${next}`);
    } catch {
      // hash update is optional
    }
  }, []);

  useEffect(() => {
    const onHash = () => setTab(readTabFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // Hidden media elements for preview + export live here.
  useEffect(() => {
    assetRuntime.attachHost(hostRef.current);
    return () => assetRuntime.attachHost(null);
  }, []);

  // Service worker: cache the shell and every loaded asset so a reload works offline.
  useEffect(() => {
    if (!import.meta.env.PROD || !('serviceWorker' in navigator)) {
      setOffline('dev');
      return;
    }
    let cancelled = false;
    const register = async () => {
      try {
        const reg = await navigator.serviceWorker.register('/sw.js');
        await navigator.serviceWorker.ready;
        const origin = window.location.origin;
        const resources = performance
          .getEntriesByType('resource')
          .map((entry) => entry.name)
          .filter((url) => url.startsWith(origin) && /\.(js|css|woff2?|ttf|svg|webmanifest)(\?|$)/i.test(url));
        const urls = Array.from(new Set([...resources, `${origin}/`, `${origin}/index.html`, `${origin}/manifest.webmanifest`, `${origin}/favicon.svg`]));
        const worker = reg.active ?? navigator.serviceWorker.controller;
        if (worker) worker.postMessage({ type: 'CACHE_URLS', urls });
        if (!cancelled) setOffline('ready');
      } catch {
        if (!cancelled) setOffline('unavailable');
      }
    };
    if (document.readyState === 'complete') {
      void register();
    } else {
      window.addEventListener('load', register, { once: true });
    }
    return () => {
      cancelled = true;
      window.removeEventListener('load', register);
    };
  }, []);

  const handleSaveSettings = (next: AppSettings) => {
    setSettings(next);
    const ok = saveSettings(next);
    notify(ok ? 'Settings saved in this browser.' : 'Settings applied for this session only. Local storage is blocked.');
  };

  const handleRemoveLlmKey = () => {
    setSettings((prev) => clearLlmKey(prev));
    notify('Writing model key removed from this browser.');
  };

  const handleSendToTextVideo = (script: string) => {
    setT2vSeed({ id: Date.now(), text: script });
    switchTab('text');
  };

  const offlineText =
    offline === 'ready'
      ? 'Cached for offline use'
      : offline === 'unavailable'
        ? 'Offline cache unavailable'
        : offline === 'dev'
          ? 'No server API'
          : 'Checking offline cache…';

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <button type="button" className="brand" onClick={() => switchTab('studio')} aria-label="DionStudios home">
          <BrandMark size={44} />
          <span>
            <span className="brand-word">Dion<em>Studios</em></span>
            <span className="brand-sub">Swakopmund · Namibia</span>
          </span>
        </button>
        <nav className="side-nav" aria-label="Studio tools">
          {TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`nav-item ${tab === item.id ? 'is-active' : ''}`}
              onClick={() => switchTab(item.id)}
              aria-current={tab === item.id ? 'page' : undefined}
            >
              <span className="nav-icon"><Icon name={item.icon} size={19} /></span>
              <span className="nav-text">
                <strong>{item.label}</strong>
                <small>{item.sub}</small>
              </span>
              <span className="nav-no">{item.no}</span>
            </button>
          ))}
        </nav>

        <div className="side-note">
          <span className="side-note-rule" />
          <p>Cut with intent.<br />Post with a plan.</p>
          <span className="side-note-by">Paulus Dion Waandja · Founder</span>
        </div>

        <div className="side-foot">
          <span className="offline-chip" title="The app has no server API. Its shell and loaded assets are cached in this browser.">
            <span className={`offline-dot offline-${offline}`} /> {offlineText}
          </span>
          <button type="button" className="icon-btn" onClick={() => setSettingsOpen(true)} aria-label="Open key settings" title="Keys & connections">
            <Icon name="settings" size={18} />
          </button>
        </div>
      </aside>

      <div className="main-shell">
        <header className="topbar">
          <button type="button" className="topbar-brand" onClick={() => switchTab('studio')} aria-label="DionStudios home">
            <BrandMark size={32} />
            <span className="brand-word">Dion<em>Studios</em></span>
          </button>
          <div className="topbar-right">
            <span className="top-chip">ON-DEVICE</span>
            <button type="button" className="icon-btn" onClick={() => setSettingsOpen(true)} aria-label="Open key settings">
              <Icon name="settings" size={18} />
            </button>
          </div>
        </header>

        <main className="main-content">
          <div className="page-wrap" hidden={tab !== 'studio'}>
            <StudioPage active={tab === 'studio'} notify={notify} />
          </div>
          <div className="page-wrap" hidden={tab !== 'content'}>
            <ContentPage
              active={tab === 'content'}
              notify={notify}
              settings={settings}
              onOpenSettings={() => setSettingsOpen(true)}
              onSendToTextVideo={handleSendToTextVideo}
            />
          </div>
          <div className="page-wrap" hidden={tab !== 'text'}>
            <TextVideoPage
              active={tab === 'text'}
              notify={notify}
              seed={t2vSeed}
              settings={settings}
              onOpenSettings={() => setSettingsOpen(true)}
            />
          </div>
        </main>

        <footer className="site-footer">
          <span>DionStudios · A studio tool for Paulus Dion Waandja, Swakopmund, Namibia.</span>
          <span>No server. Your files and keys stay in this browser.</span>
        </footer>
      </div>

      <nav className="bottom-nav" aria-label="Studio tools">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`bottom-item ${tab === item.id ? 'is-active' : ''}`}
            onClick={() => switchTab(item.id)}
            aria-current={tab === item.id ? 'page' : undefined}
          >
            <Icon name={item.icon} size={20} />
            <span>{item.short}</span>
          </button>
        ))}
      </nav>

      <SettingsModal
        open={settingsOpen}
        settings={settings}
        onClose={() => setSettingsOpen(false)}
        onSave={handleSaveSettings}
        onRemoveLlmKey={handleRemoveLlmKey}
      />

      <div className={`toast ${toast ? 'is-visible' : ''}`} role="status" aria-live="polite">
        {toast && (
          <>
            <Icon name="check" size={16} />
            <span>{toast.message}</span>
          </>
        )}
      </div>

      <div className="asset-host" ref={hostRef} aria-hidden="true" />
    </div>
  );
}
