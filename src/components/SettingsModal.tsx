import { useEffect, useState } from 'react';
import type { AppSettings } from '../types';
import { DEFAULT_SETTINGS, storageAvailable } from '../lib/storage';
import { Icon } from './Icon';

interface SettingsModalProps {
  open: boolean;
  settings: AppSettings;
  onClose: () => void;
  onSave: (settings: AppSettings) => void;
  onRemoveLlmKey: () => void;
}

export function SettingsModal({ open, settings, onClose, onSave, onRemoveLlmKey }: SettingsModalProps) {
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [showLlmKey, setShowLlmKey] = useState(false);
  const [showVideoKeys, setShowVideoKeys] = useState(false);
  const [localNote, setLocalNote] = useState<string | null>(null);
  const canStore = storageAvailable();

  useEffect(() => {
    if (open) {
      setDraft(JSON.parse(JSON.stringify(settings)) as AppSettings);
      setShowLlmKey(false);
      setShowVideoKeys(false);
      setLocalNote(null);
    }
  }, [open, settings]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const next: AppSettings = {
      llm: {
        apiKey: draft.llm.apiKey.trim(),
        endpoint: draft.llm.endpoint.trim() || DEFAULT_SETTINGS.llm.endpoint,
        model: draft.llm.model.trim() || DEFAULT_SETTINGS.llm.model,
      },
      videoModels: {
        runway: draft.videoModels.runway.trim(),
        luma: draft.videoModels.luma.trim(),
        kling: draft.videoModels.kling.trim(),
      },
    };
    onSave(next);
    onClose();
  };

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="modal-panel" role="dialog" aria-modal="true" aria-labelledby="settings-title">
        <div className="modal-head">
          <div>
            <p className="eyebrow">Keys &amp; connections</p>
            <h2 id="settings-title">Studio settings</h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close settings">
            <Icon name="close" size={20} />
          </button>
        </div>

        <form onSubmit={submit} className="modal-body">
          <div className="notice notice-soft">
            <Icon name="lock" size={16} />
            <p>
              Keys are saved only in this browser&apos;s local storage. They are sent straight to the provider you choose when you press
              generate. They never go to a DionStudios server. This app has no server.
            </p>
          </div>
          {!canStore && (
            <div className="notice notice-warn">
              <Icon name="alert" size={16} />
              <p>This browser is blocking local storage (private mode or privacy settings). Keys can be used for this session, but they will not be saved.</p>
            </div>
          )}

          <section className="settings-section">
            <div className="section-heading">
              <div>
                <h3>Writing model</h3>
                <p>Optional. Use an OpenAI-compatible chat model for the Content Agent. Leave the key empty to use the built-in writer.</p>
              </div>
              <span className={`status-pill ${draft.llm.apiKey.trim() ? 'status-on' : ''}`}>{draft.llm.apiKey.trim() ? 'Key saved' : 'Built-in writer'}</span>
            </div>
            <label className="field">
              <span>API key</span>
              <div className="input-with-btn">
                <input
                  type={showLlmKey ? 'text' : 'password'}
                  value={draft.llm.apiKey}
                  onChange={(event) => setDraft({ ...draft, llm: { ...draft.llm, apiKey: event.target.value } })}
                  placeholder="sk-…"
                  autoComplete="off"
                  spellCheck={false}
                />
                <button type="button" className="icon-btn" onClick={() => setShowLlmKey((v) => !v)} aria-label={showLlmKey ? 'Hide API key' : 'Show API key'}>
                  <Icon name={showLlmKey ? 'eyeOff' : 'eye'} size={18} />
                </button>
              </div>
            </label>
            <div className="field-row">
              <label className="field">
                <span>Model</span>
                <input
                  type="text"
                  value={draft.llm.model}
                  onChange={(event) => setDraft({ ...draft, llm: { ...draft.llm, model: event.target.value } })}
                  placeholder="gpt-4o-mini"
                  autoComplete="off"
                  spellCheck={false}
                />
              </label>
              <label className="field field-grow">
                <span>Chat completions endpoint</span>
                <input
                  type="url"
                  value={draft.llm.endpoint}
                  onChange={(event) => setDraft({ ...draft, llm: { ...draft.llm, endpoint: event.target.value } })}
                  placeholder="https://api.openai.com/v1/chat/completions"
                  autoComplete="off"
                  spellCheck={false}
                />
              </label>
            </div>
            <div className="inline-actions">
              <button
                type="button"
                className="btn btn-ghost btn-small"
                disabled={!draft.llm.apiKey.trim() && !settings.llm.apiKey}
                onClick={() => {
                  setDraft({ ...draft, llm: { ...draft.llm, apiKey: '' } });
                  onRemoveLlmKey();
                  setLocalNote('The writing model key was removed from this browser.');
                }}
              >
                Remove key
              </button>
              <span className="field-note">The key must allow requests from a browser (CORS). Provider billing applies.</span>
            </div>
            {localNote && <p className="field-success">{localNote}</p>}
          </section>

          <section className="settings-section">
            <div className="section-heading">
              <div>
                <h3>Video models <span className="muted-tag">Reserved</span></h3>
                <p>
                  Slots for a later connector. No video model is called today, and nothing here is sent anywhere. Saving a key only stores it on this device.
                  Text-to-video runs fully on your device.
                </p>
              </div>
            </div>
            <label className="field">
              <span>Runway API key</span>
              <div className="input-with-btn">
                <input
                  type={showVideoKeys ? 'text' : 'password'}
                  value={draft.videoModels.runway}
                  onChange={(event) => setDraft({ ...draft, videoModels: { ...draft.videoModels, runway: event.target.value } })}
                  placeholder="Reserved — not connected"
                  autoComplete="off"
                  spellCheck={false}
                />
              </div>
            </label>
            <div className="field-row">
              <label className="field">
                <span>Luma API key</span>
                <input
                  type={showVideoKeys ? 'text' : 'password'}
                  value={draft.videoModels.luma}
                  onChange={(event) => setDraft({ ...draft, videoModels: { ...draft.videoModels, luma: event.target.value } })}
                  placeholder="Reserved — not connected"
                  autoComplete="off"
                  spellCheck={false}
                />
              </label>
              <label className="field">
                <span>Kling API key</span>
                <input
                  type={showVideoKeys ? 'text' : 'password'}
                  value={draft.videoModels.kling}
                  onChange={(event) => setDraft({ ...draft, videoModels: { ...draft.videoModels, kling: event.target.value } })}
                  placeholder="Reserved — not connected"
                  autoComplete="off"
                  spellCheck={false}
                />
              </label>
            </div>
            <button type="button" className="btn btn-ghost btn-small" onClick={() => setShowVideoKeys((v) => !v)}>
              <Icon name={showVideoKeys ? 'eyeOff' : 'eye'} size={16} /> {showVideoKeys ? 'Hide keys' : 'Show keys'}
            </button>
          </section>

          <div className="modal-actions">
            <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn btn-gold">
              <Icon name="check" size={17} /> Save settings
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
