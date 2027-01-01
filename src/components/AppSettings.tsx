import { useCallback, useEffect, useState } from 'react';
import { Icon } from './Icon';
import type { EditorAspect } from '../editor/types';
import {
  APP_BUILD,
  APP_VERSION,
  APK_FILENAME,
  APK_URL,
  DEFAULT_APP_SETTINGS,
  UPDATE_INFO_URL,
  loadAppSettings,
  saveAppSettings,
  type EditorAppSettings,
} from '../lib/appSettings';
import { clearAutosave } from '../lib/autosave';
import { isAndroidApk, isInstalledApp } from '../lib/appMode';

interface AppSettingsProps {
  open: boolean;
  onClose: () => void;
  settings: EditorAppSettings;
  onChange: (next: EditorAppSettings) => void;
  notify: (message: string) => void;
}

const ASPECTS: { id: EditorAspect; label: string; note: string }[] = [
  { id: '9:16', label: '9:16', note: 'Vertical video' },
  { id: '16:9', label: '16:9', note: 'Wide video' },
  { id: '1:1', label: '1:1', note: 'Square post' },
  { id: '4:5', label: '4:5', note: 'Portrait post' },
];

function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0 MB';
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export function AppSettingsScreen({ open, onClose, settings, onChange, notify }: AppSettingsProps) {
  const [usage, setUsage] = useState<number | null>(null);
  const [cacheBytes, setCacheBytes] = useState<number | null>(null);
  const [quota, setQuota] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [keyDraft, setKeyDraft] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [updateState, setUpdateState] = useState<{ kind: 'idle' | 'checking' | 'ok' | 'new' | 'error'; text: string; url?: string }>({
    kind: 'idle',
    text: '',
  });

  const savedKey = settings.videoApiKey.trim();

  useEffect(() => {
    if (open) {
      setKeyDraft(settings.videoApiKey);
      setShowKey(false);
    }
  }, [open, settings.videoApiKey]);

  const saveKey = () => {
    const next = keyDraft.trim();
    update({ videoApiKey: next });
    setKeyDraft(next);
    setShowKey(false);
    notify(next ? 'AI video key saved on this device.' : 'AI video key removed from this device.');
  };

  const clearKey = () => {
    setKeyDraft('');
    setShowKey(false);
    update({ videoApiKey: '' });
    notify('AI video key removed from this device.');
  };

  const refreshSizes = useCallback(async () => {
    try {
      if (navigator.storage?.estimate) {
        const est = await navigator.storage.estimate();
        setUsage(est.usage ?? 0);
        setQuota(est.quota ?? 0);
      }
    } catch {
      setUsage(null);
    }
    try {
      let bytes = 0;
      if (typeof caches !== 'undefined') {
        const names = await caches.keys();
        for (const name of names) {
          const cache = await caches.open(name);
          const keys = await cache.keys();
          for (const req of keys) {
            const res = await cache.match(req);
            if (res) {
              const len = Number(res.headers.get('content-length'));
              if (Number.isFinite(len) && len > 0) bytes += len;
              else bytes += (await res.clone().blob().catch(() => new Blob())).size;
            }
          }
        }
      }
      setCacheBytes(bytes);
    } catch {
      setCacheBytes(null);
    }
  }, []);

  useEffect(() => {
    if (open) void refreshSizes();
  }, [open, refreshSizes]);

  const update = (patch: Partial<EditorAppSettings>) => {
    const next = { ...settings, ...patch };
    const ok = saveAppSettings(next);
    onChange(next);
    notify(ok ? 'App setting saved.' : 'Could not save. Local storage is blocked.');
  };

  const clearCache = async () => {
    setBusy(true);
    try {
      let removed = 0;
      if (typeof caches !== 'undefined') {
        const names = await caches.keys();
        for (const name of names) {
          if (await caches.delete(name)) removed += 1;
        }
      }
      await clearAutosave();
      notify(removed ? `Cache cleared (${removed} cache${removed === 1 ? '' : 's'}). Your app settings are kept.` : 'Cache cleared. Your app settings are kept.');
      if (navigator.serviceWorker?.controller) {
        // The worker caches again on the next load.
      }
      await refreshSizes();
    } catch {
      notify('Could not clear the whole cache. Close the app and open it again.');
    } finally {
      setBusy(false);
    }
  };

  const checkUpdates = async () => {
    setUpdateState({ kind: 'checking', text: 'Checking for updates…' });
    try {
      let info: { version?: string; apk?: string; notes?: string } | null = null;
      try {
        const res = await fetch(`${UPDATE_INFO_URL}?t=${Date.now()}`, { cache: 'no-store' });
        if (res.ok) info = (await res.json()) as { version?: string; apk?: string };
      } catch {
        info = null;
      }
      if (!info) {
        try {
          const res = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' });
          if (res.ok) info = (await res.json()) as { version?: string; apk?: string };
        } catch {
          info = null;
        }
      }
      try {
        const reg = await navigator.serviceWorker?.getRegistration?.();
        await reg?.update?.();
      } catch {
        // ignore
      }
      if (!info || !info.version) {
        setUpdateState({ kind: 'error', text: 'Could not reach the update server. Check your internet connection and try again.' });
        notify('Update check failed.');
        return;
      }
      const newest = String(info.version);
      if (newest === APP_VERSION) {
        setUpdateState({ kind: 'ok', text: `You have the newest version (${APP_VERSION}).` });
        notify('You have the newest version.');
      } else {
        setUpdateState({
          kind: 'new',
          text: `Version ${newest} is available. You have ${APP_VERSION}.`,
          url: info.apk || APK_URL,
        });
        notify(`Update available: version ${newest}.`);
      }
    } catch {
      setUpdateState({ kind: 'error', text: 'Could not check for updates. Check your internet connection and try again.' });
    }
  };

  if (!open) return null;
  const installed = isInstalledApp();
  const apk = isAndroidApk();
  const volPct = Math.round(settings.transitionSoundVolume * 100);
  const totalKnown = (usage ?? 0) > 0 || (cacheBytes ?? 0) > 0;

  return (
    <div className="appset-backdrop" role="dialog" aria-modal="true" aria-label="App settings">
      <div className="appset-screen">
        <header className="appset-head">
          <div>
            <p className="step-label">{installed ? 'DionStudios app' : 'DionStudios'}</p>
            <h2>App settings</h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close app settings">
            <Icon name="close" size={18} />
          </button>
        </header>

        <div className="appset-body">
          <section className="appset-card">
            <h3>Export</h3>
            <div className="appset-row">
              <div>
                <strong>Default export quality</strong>
                <small>Used when you open Export. You can change it there too.</small>
              </div>
              <div className="appset-seg" role="group" aria-label="Default export quality">
                <button type="button" className={settings.exportQuality === 'hd' ? 'is-active' : ''} aria-pressed={settings.exportQuality === 'hd'} onClick={() => update({ exportQuality: 'hd' })}>
                  720p
                </button>
                <button type="button" className={settings.exportQuality === 'full' ? 'is-active' : ''} aria-pressed={settings.exportQuality === 'full'} onClick={() => update({ exportQuality: 'full' })}>
                  1080p
                </button>
              </div>
            </div>
            <div className="appset-row">
              <div>
                <strong>Default aspect ratio</strong>
                <small>Used for each new project.</small>
              </div>
              <div className="appset-seg appset-seg-wrap" role="group" aria-label="Default aspect ratio">
                {ASPECTS.map((a) => (
                  <button key={a.id} type="button" className={settings.aspect === a.id ? 'is-active' : ''} aria-pressed={settings.aspect === a.id} title={a.note} onClick={() => update({ aspect: a.id })}>
                    {a.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="appset-row appset-col">
              <div className="appset-row-top">
                <div>
                  <strong>Default transition sound volume</strong>
                  <small>Applied to the sound when you add a transition sound on a cut.</small>
                </div>
                <span className="appset-val">{volPct}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={150}
                step={5}
                value={volPct}
                aria-label="Default transition sound volume"
                onChange={(e) => update({ transitionSoundVolume: Number(e.target.value) / 100 })}
              />
            </div>
          </section>

          <section className="appset-card">
            <h3>Editing</h3>
            <div className="appset-row">
              <div>
                <strong>Auto-save edits</strong>
                <small>Keeps your project and media on this device. The editor opens it again next time.</small>
              </div>
              <label className="appset-switch">
                <input type="checkbox" checked={settings.autoSave} onChange={(e) => update({ autoSave: e.target.checked })} aria-label="Auto-save edits" />
                <span />
              </label>
            </div>
          </section>

          <section className="appset-card">
            <h3>AI video</h3>
            <div className="appset-row appset-col">
              <div>
                <strong>AI video key (fal.ai)</strong>
                <small>Used by the AI video tool in the editor to make a clip from a text prompt with Wan 3.</small>
              </div>
              <div className="appset-key-row">
                <div className="appset-key-input">
                  <input
                    type={showKey ? 'text' : 'password'}
                    value={keyDraft}
                    onChange={(e) => setKeyDraft(e.target.value)}
                    placeholder="Paste your fal.ai key"
                    autoComplete="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    aria-label="AI video key"
                  />
                  <button type="button" className="icon-btn" onClick={() => setShowKey((v) => !v)} aria-label={showKey ? 'Hide AI video key' : 'Show AI video key'} title={showKey ? 'Hide key' : 'Show key'}>
                    <Icon name={showKey ? 'eyeOff' : 'eye'} size={18} />
                  </button>
                </div>
                <div className="appset-actions">
                  <button type="button" className="btn btn-gold btn-small" onClick={saveKey} disabled={!keyDraft.trim()}>
                    Save key
                  </button>
                  <button type="button" className="btn btn-ghost btn-small" onClick={clearKey} disabled={!savedKey && !keyDraft.trim()}>
                    Clear key
                  </button>
                </div>
              </div>
              <p className="appset-key-status" role="status" aria-live="polite">
                {savedKey ? `Saved on this device: ${'•'.repeat(8)}${savedKey.slice(-4)}` : 'No key saved yet.'}
              </p>
              <p className="pn-note">
                The key stays on this device only and is never uploaded to our server. This app has no server. The key is sent straight to fal.ai when you press Generate.
              </p>
            </div>
          </section>

          <section className="appset-card">
            <h3>Storage</h3>
            <div className="appset-stat">
              <div className="appset-stat-box">
                <small>App data used</small>
                <strong>{usage === null ? '—' : formatBytes(usage)}</strong>
              </div>
              <div className="appset-stat-box">
                <small>Offline cache</small>
                <strong>{cacheBytes === null ? '—' : formatBytes(cacheBytes)}</strong>
              </div>
              {quota !== null && quota > 0 && (
                <div className="appset-stat-box">
                  <small>Space allowed</small>
                  <strong>{formatBytes(quota)}</strong>
                </div>
              )}
            </div>
            <div className="appset-actions">
              <button type="button" className="btn btn-ghost btn-small" onClick={() => void refreshSizes()} disabled={busy}>
                Refresh size
              </button>
              <button type="button" className="btn btn-ghost btn-small" onClick={() => void clearCache()} disabled={busy}>
                <Icon name="trash" size={14} /> {busy ? 'Clearing…' : 'Clear cache'}
              </button>
            </div>
            <p className="pn-note">
              Clear cache removes saved videos, photos and the offline copy of the editor. Your app settings stay. {totalKnown ? '' : 'Nothing is stored yet.'}
            </p>
          </section>

          <section className="appset-card">
            <h3>About</h3>
            <div className="appset-row">
              <div>
                <strong>App version</strong>
                <small>
                  Version {APP_VERSION} · built {APP_BUILD} · {apk ? 'Android app' : installed ? 'Installed web app' : 'Browser'}
                </small>
              </div>
            </div>
            <div className="appset-actions">
              <button type="button" className="btn btn-gold btn-small" onClick={() => void checkUpdates()} disabled={updateState.kind === 'checking'}>
                {updateState.kind === 'checking' ? 'Checking…' : 'Check for updates'}
              </button>
            </div>
            {updateState.kind !== 'idle' && (
              <p className={`appset-update appset-update-${updateState.kind}`} role="status" aria-live="polite">
                {updateState.text}
                {updateState.kind === 'new' && (
                  <>
                    {' '}
                    <a href={updateState.url || APK_URL} download={APK_FILENAME}>
                      Download version update
                    </a>
                  </>
                )}
              </p>
            )}
            <p className="pn-note">DionStudios · made by Dion Studios, Swakopmund, Namibia. Your files stay on this device.</p>
          </section>

          <div className="appset-foot">
            <button type="button" className="btn btn-ghost btn-small" onClick={() => { const next = { ...DEFAULT_APP_SETTINGS, videoApiKey: settings.videoApiKey }; onChange(next); saveAppSettings(next); notify('App settings reset to defaults. Your AI video key is kept.'); }}>
              Reset app settings
            </button>
            <span>App settings are stored on this device, separate from the website settings.</span>
          </div>
        </div>
      </div>
    </div>
  );
}

export function readAppSettings(): EditorAppSettings {
  return loadAppSettings();
}
