import type { AppSettings, ContentPack } from '../types';

const SETTINGS_KEY = 'dionstudios.settings.v1';
const PACK_KEY = 'dionstudios.pack.v1';

export const DEFAULT_SETTINGS: AppSettings = {
  llm: {
    apiKey: '',
    endpoint: 'https://api.openai.com/v1/chat/completions',
    model: 'gpt-4o-mini',
  },
  videoModels: {
    runway: '',
    luma: '',
    kling: '',
  },
};

function safeGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string): boolean {
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function safeRemove(key: string): boolean {
  try {
    window.localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export function loadSettings(): AppSettings {
  const raw = safeGet(SETTINGS_KEY);
  if (!raw) return { llm: { ...DEFAULT_SETTINGS.llm }, videoModels: { ...DEFAULT_SETTINGS.videoModels } };
  try {
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      llm: {
        apiKey: typeof parsed.llm?.apiKey === 'string' ? parsed.llm.apiKey : '',
        endpoint: typeof parsed.llm?.endpoint === 'string' && parsed.llm.endpoint.trim() ? parsed.llm.endpoint : DEFAULT_SETTINGS.llm.endpoint,
        model: typeof parsed.llm?.model === 'string' && parsed.llm.model.trim() ? parsed.llm.model : DEFAULT_SETTINGS.llm.model,
      },
      videoModels: {
        runway: typeof parsed.videoModels?.runway === 'string' ? parsed.videoModels.runway : '',
        luma: typeof parsed.videoModels?.luma === 'string' ? parsed.videoModels.luma : '',
        kling: typeof parsed.videoModels?.kling === 'string' ? parsed.videoModels.kling : '',
      },
    };
  } catch {
    return { llm: { ...DEFAULT_SETTINGS.llm }, videoModels: { ...DEFAULT_SETTINGS.videoModels } };
  }
}

export function saveSettings(settings: AppSettings): boolean {
  return safeSet(SETTINGS_KEY, JSON.stringify(settings));
}

export function clearLlmKey(settings: AppSettings): AppSettings {
  const next: AppSettings = { ...settings, llm: { ...settings.llm, apiKey: '' } };
  saveSettings(next);
  return next;
}

export function loadPack(): ContentPack | null {
  const raw = safeGet(PACK_KEY);
  if (!raw) return null;
  try {
    const pack = JSON.parse(raw) as ContentPack;
    if (!pack || !Array.isArray(pack.hooks) || !pack.captions || !Array.isArray(pack.script)) return null;
    if (!pack.thumbnail) return null;
    return pack;
  } catch {
    return null;
  }
}

export function savePack(pack: ContentPack): void {
  safeSet(PACK_KEY, JSON.stringify(pack));
}

export function removePack(): void {
  safeRemove(PACK_KEY);
}

export function storageAvailable(): boolean {
  try {
    const key = '__dionstudios_test__';
    window.localStorage.setItem(key, '1');
    window.localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}
