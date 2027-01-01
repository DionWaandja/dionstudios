import type { EditorAspect } from '../editor/types';

/** Version of the app bundle and the APK. Keep in sync with package.json and public/version.json. */
export const APP_VERSION = '2.0.1';
export const APP_BUILD = '2027-01-01';
export const APK_URL = '/api/download/android';
export const APK_FILENAME = `DionStudios-${APP_VERSION}.apk`;
export const UPDATE_INFO_URL = 'https://video.dionstudios.org/version.json';

export interface EditorAppSettings {
  /** Default export quality in the export dialog. */
  exportQuality: 'hd' | 'full';
  /** Aspect ratio for new projects. */
  aspect: EditorAspect;
  /** Default volume for a new transition sound (0..1.5). */
  transitionSoundVolume: number;
  /** Save the project and media in this device automatically. */
  autoSave: boolean;
  /** fal.ai API key for AI video. Kept on this device only. Empty means no key. */
  videoApiKey: string;
}

export const DEFAULT_APP_SETTINGS: EditorAppSettings = {
  exportQuality: 'hd',
  aspect: '9:16',
  transitionSoundVolume: 0.9,
  autoSave: true,
  videoApiKey: '',
};

const KEY = 'dionstudios.appsettings.v1';

function isAspect(v: unknown): v is EditorAspect {
  return v === '9:16' || v === '16:9' || v === '1:1' || v === '4:5';
}

export function loadAppSettings(): EditorAppSettings {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULT_APP_SETTINGS };
    const p = JSON.parse(raw) as Partial<EditorAppSettings>;
    return {
      exportQuality: p.exportQuality === 'full' ? 'full' : 'hd',
      aspect: isAspect(p.aspect) ? p.aspect : DEFAULT_APP_SETTINGS.aspect,
      transitionSoundVolume:
        typeof p.transitionSoundVolume === 'number' && Number.isFinite(p.transitionSoundVolume)
          ? Math.min(1.5, Math.max(0, p.transitionSoundVolume))
          : DEFAULT_APP_SETTINGS.transitionSoundVolume,
      autoSave: p.autoSave !== false,
      videoApiKey: typeof p.videoApiKey === 'string' ? p.videoApiKey : '',
    };
  } catch {
    return { ...DEFAULT_APP_SETTINGS };
  }
}

export function saveAppSettings(settings: EditorAppSettings): boolean {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(settings));
    return true;
  } catch {
    return false;
  }
}
