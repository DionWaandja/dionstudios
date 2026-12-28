import { Icon } from './Icon';
import { APK_FILENAME, APK_URL, APP_VERSION } from '../lib/appSettings';
import { isAndroidApk } from '../lib/appMode';

interface InstallSheetProps {
  open: boolean;
  onClose: () => void;
  onPromptInstall: () => void;
  hasPrompt: boolean;
}

/** Explains how to install DionStudios as an app when the browser does not offer its own install prompt. */
export function InstallSheet({ open, onClose, onPromptInstall, hasPrompt }: InstallSheetProps) {
  if (!open) return null;
  const androidApk = isAndroidApk();
  return (
    <div className="appset-backdrop" role="dialog" aria-modal="true" aria-label="Install DionStudios app">
      <div className="appset-screen appset-screen-sm">
        <header className="appset-head">
          <div>
            <p className="step-label">Install</p>
            <h2>Get DionStudios as an app</h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close install help">
            <Icon name="close" size={18} />
          </button>
        </header>
        <div className="appset-body">
          {hasPrompt && (
            <section className="appset-card">
              <h3>Quick install</h3>
              <p className="pn-note">This browser can install DionStudios now.</p>
              <button type="button" className="btn btn-gold btn-full btn-small" onClick={onPromptInstall}>
                <Icon name="download" size={15} /> Install app
              </button>
            </section>
          )}

          <section className="appset-card">
            <h3>Android phone</h3>
            <ol className="appset-steps">
              <li>Install the DionStudios app file (APK). Tap the button below. Chrome downloads the file.</li>
              <li>Open the downloaded <strong>{APK_FILENAME}</strong> from Downloads or the notification bar.</li>
              <li>If Android asks, allow “Install unknown apps” for Chrome, then tap <strong>Install</strong>.</li>
              <li>Open the DionStudios app from your home screen. It works offline.</li>
            </ol>
            <a className="btn btn-gold btn-full btn-small" href={APK_URL} download={APK_FILENAME}>
              <Icon name="download" size={15} /> Download Android app (APK · v{APP_VERSION})
            </a>
            {androidApk && <p className="pn-note">You are already using the Android app.</p>}
          </section>

          <section className="appset-card">
            <h3>Or add the web app to your home screen</h3>
            <p className="pn-note">In Chrome on Android: tap the three dots ⋮ in the top corner, then tap <strong>Add to Home screen</strong> or <strong>Install app</strong>. It then opens like an app and works offline.</p>
            <p className="pn-note">On a laptop (Chrome or Edge): tap the install icon in the address bar, or open the browser menu and choose <strong>Install DionStudios</strong>.</p>
            <p className="pn-note">On an iPhone (Safari): tap Share, then <strong>Add to Home Screen</strong>.</p>
          </section>
        </div>
      </div>
    </div>
  );
}
