import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppSettings } from './types';
import { assetRuntime } from './lib/media';
import { clearLlmKey, loadSettings, saveSettings } from './lib/storage';
import { BrandMark, Icon } from './components/Icon';
import type { IconName } from './components/Icon';
import { SettingsModal } from './components/SettingsModal';
import { AppSettingsScreen } from './components/AppSettings';
import { InstallSheet } from './components/InstallSheet';
import { loadAppSettings, saveAppSettings, type EditorAppSettings } from './lib/appSettings';
import { isAndroidApk, isInstalledApp } from './lib/appMode';
import { EditorPage } from './editor/EditorPage';
import { ContentPage } from './pages/ContentPage';
import { TextVideoPage } from './pages/TextVideoPage';
import type { T2VSeed } from './pages/TextVideoPage';

type Tab = 'studio' | 'content' | 'text';
type OfflineState = 'checking' | 'ready' | 'unavailable' | 'dev';

const TABS: { id: Tab; no: string; label: string; short: string; sub: string; icon: IconName }[] = [
  { id: 'studio', no: '01', label: 'Editor', short: 'Edit', sub: 'Full CapCut-style editor', icon: 'studio' },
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
  const [appSettingsOpen, setAppSettingsOpen] = useState(false);
  const [installOpen, setInstallOpen] = useState(false);
  const [appMode, setAppMode] = useState<boolean>(() => isInstalledApp());
  const [appSettings, setAppSettings] = useState<EditorAppSettings>(() => loadAppSettings());
  const [installPrompt, setInstallPrompt] = useState<{ prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> } | null>(null);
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

  // Installed app mode: the APK bundles every file, so there is nothing to cache.
  // An installed web app (PWA) still registers the worker so updates arrive.
  const openSettings = useCallback(() => {
    if (isInstalledApp()) setAppSettingsOpen(true);
    else setSettingsOpen(true);
  }, []);

  const handleAppSettingsChange = useCallback((next: EditorAppSettings) => {
    setAppSettings(next);
    saveAppSettings(next);
  }, []);

  // The install prompt offered by Chrome / Edge, when the browser decides the app can be installed.
  useEffect(() => {
    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as unknown as { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> });
    };
    const onInstalled = () => {
      setInstallPrompt(null);
      setAppMode(true);
      notify('DionStudios is installed. Open it from your home screen or app list.');
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, [notify]);

  // Open the app when launched from the home screen: the App settings screen opens first, once per launch.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const wantsSettings = window.location.hash.replace('#', '').toLowerCase() === 'app-settings';
    if (!isInstalledApp() && params.get('app') !== '1' && !wantsSettings) return;
    setAppMode(true);
    if (wantsSettings) {
      setAppSettingsOpen(true);
      return;
    }
    try {
      const KEY = 'dionstudios.appsettings.opened';
      if (!window.sessionStorage.getItem(KEY)) {
        window.sessionStorage.setItem(KEY, '1');
        setAppSettingsOpen(true);
      }
    } catch {
      // session storage blocked: skip the first-open screen
    }
  }, []);

  // Service worker: cache the shell and every loaded asset so a reload works offline.
  useEffect(() => {
    if (isAndroidApk()) {
      setOffline('ready');
      return;
    }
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
        const urls = Array.from(new Set([...resources, `${origin}/`, `${origin}/index.html`, `${origin}/manifest.webmanifest`, `${origin}/favicon.svg`, `${origin}/version.json`]));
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

  const promptInstall = async () => {
    setInstallOpen(false);
    if (!installPrompt) return;
    try {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      setInstallPrompt(null);
      notify(choice.outcome === 'accepted' ? 'Installing DionStudios…' : 'Install cancelled. You can install later from this button.');
    } catch {
      setInstallOpen(true);
    }
  };

  const handleInstallClick = () => {
    if (isInstalledApp()) {
      setAppSettingsOpen(true);
      return;
    }
    setInstallOpen(true);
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
          {appMode ? (
            <button type="button" className="install-btn side-install" onClick={() => setAppSettingsOpen(true)} aria-label="Open app settings" data-testid="app-settings-btn-side">
              <Icon name="settings" size={15} /> <span>App settings</span>
            </button>
          ) : (
            <button type="button" className="install-btn side-install" onClick={handleInstallClick} aria-label="Install app" data-testid="install-app-btn-side">
              <Icon name="download" size={15} /> <span>Install app</span>
            </button>
          )}
          <div className="side-foot-row">
            <span className="offline-chip" title="The app has no server API. Its shell and loaded assets are cached in this browser.">
              <span className={`offline-dot offline-${offline}`} /> {offlineText}
            </span>
            <button type="button" className="icon-btn" onClick={openSettings} aria-label={appMode ? 'Open app settings' : 'Open key settings'} title={appMode ? 'App settings' : 'Keys & connections'}>
              <Icon name="settings" size={18} />
            </button>
          </div>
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
            {appMode ? (
              <button type="button" className="install-btn" onClick={() => setAppSettingsOpen(true)} aria-label="Open app settings" data-testid="app-settings-btn">
                <Icon name="settings" size={16} /> <span>App settings</span>
              </button>
            ) : (
              <button type="button" className="install-btn" onClick={handleInstallClick} aria-label="Install app" data-testid="install-app-btn">
                <Icon name="download" size={16} /> <span>Install app</span>
              </button>
            )}
            <button type="button" className="icon-btn" onClick={openSettings} aria-label={appMode ? 'Open app settings' : 'Open key settings'} title={appMode ? 'App settings' : 'Keys & connections'}>
              <Icon name="settings" size={18} />
            </button>
          </div>
        </header>

        <main className="main-content">
          <div className="page-wrap" hidden={tab !== 'studio'}>
            <EditorPage active={tab === 'studio'} notify={notify} appSettings={appSettings} onOpenAppSettings={() => setAppSettingsOpen(true)} />
          </div>
          <div className="page-wrap" hidden={tab !== 'content'}>
            <ContentPage
              active={tab === 'content'}
              notify={notify}
              settings={settings}
              onOpenSettings={openSettings}
              onSendToTextVideo={handleSendToTextVideo}
            />
          </div>
          <div className="page-wrap" hidden={tab !== 'text'}>
            <TextVideoPage
              active={tab === 'text'}
              notify={notify}
              seed={t2vSeed}
              settings={settings}
              onOpenSettings={openSettings}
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

      <AppSettingsScreen
        open={appSettingsOpen}
        onClose={() => setAppSettingsOpen(false)}
        settings={appSettings}
        onChange={handleAppSettingsChange}
        notify={notify}
      />

      <InstallSheet
        open={installOpen}
        onClose={() => setInstallOpen(false)}
        onPromptInstall={() => void promptInstall()}
        hasPrompt={Boolean(installPrompt)}
      />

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
