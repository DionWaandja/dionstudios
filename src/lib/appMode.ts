/** Helpers for the installed app (PWA) and the Android APK. */

export interface DionAndroidBridge {
  appVersion?: () => string;
  beginSave?: (name: string, mime: string) => string;
  writeChunk?: (base64: string) => boolean;
  endSave?: () => string;
}

declare global {
  interface Window {
    DionAndroid?: DionAndroidBridge;
  }
}

export function androidBridge(): DionAndroidBridge | null {
  if (typeof window === 'undefined') return null;
  const b = window.DionAndroid;
  return b && typeof b.beginSave === 'function' ? b : null;
}

export function isAndroidApk(): boolean {
  return androidBridge() !== null || /DionStudiosApp\//.test(navigator.userAgent || '');
}

/** True when the editor runs as an installed app: Android APK or installed PWA (standalone). */
export function isInstalledApp(): boolean {
  if (typeof window === 'undefined') return false;
  if (isAndroidApk()) return true;
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('app') === '1') return true;
    if (window.matchMedia?.('(display-mode: standalone)').matches) return true;
    if (window.matchMedia?.('(display-mode: fullscreen)').matches) return true;
    if (window.matchMedia?.('(display-mode: minimal-ui)').matches) return true;
  } catch {
    // ignore
  }
  return Boolean((navigator as unknown as { standalone?: boolean }).standalone);
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const s = String(reader.result || '');
      const i = s.indexOf(',');
      resolve(i >= 0 ? s.slice(i + 1) : s);
    };
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the file.'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Saves a finished export to the phone (Movies/DionStudios) through the Android app.
 * Returns null when not running inside the APK.
 */
export async function saveBlobToDevice(blob: Blob, filename: string): Promise<{ ok: boolean; message: string } | null> {
  const bridge = androidBridge();
  if (!bridge || !bridge.beginSave || !bridge.writeChunk || !bridge.endSave) return null;
  const mime = blob.type || 'application/octet-stream';
  const started = bridge.beginSave(filename, mime);
  if (!started || started.startsWith('ERR')) {
    return { ok: false, message: started ? started.replace(/^ERR:/, '') : 'The app could not open a file to save.' };
  }
  const CHUNK = 384 * 1024;
  try {
    for (let offset = 0; offset < blob.size; offset += CHUNK) {
      const part = blob.slice(offset, Math.min(blob.size, offset + CHUNK));
      const b64 = await blobToBase64(part);
      const ok = bridge.writeChunk(b64);
      if (!ok) {
        bridge.endSave();
        return { ok: false, message: 'The phone ran out of space or blocked the save.' };
      }
      // Let the page paint the progress and keep the bridge responsive.
      await new Promise((r) => window.setTimeout(r, 0));
    }
    if (blob.size === 0) bridge.writeChunk('');
  } catch (error) {
    try {
      bridge.endSave();
    } catch {
      // ignore
    }
    return { ok: false, message: error instanceof Error ? error.message : 'Could not save the file.' };
  }
  const done = bridge.endSave();
  if (done && done.startsWith('ERR')) return { ok: false, message: done.replace(/^ERR:/, '') };
  return { ok: true, message: done || `Saved to Movies/DionStudios/${filename}` };
}
