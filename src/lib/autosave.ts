import type { AudioAsset, EditorProject, MediaAsset } from '../editor/types';

/** Auto-save store. Keeps the current project and its media files in IndexedDB on this device. */
const DB_NAME = 'dionstudios-autosave';
const STORE = 'state';
const KEY = 'current';

export interface SavedMedia {
  id: string;
  name: string;
  kind: 'video' | 'image';
  mime: string;
  duration: number;
  width: number;
  height: number;
  size: number;
  blob: Blob;
}

export interface SavedAudio {
  id: string;
  name: string;
  duration: number;
  waveform: number[];
  blob: Blob;
}

export interface AutosaveRecord {
  savedAt: number;
  project: EditorProject;
  media: SavedMedia[];
  audio: SavedAudio[];
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not available.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Could not open the auto-save store.'));
  });
}

export async function writeAutosave(record: AutosaveRecord): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(record, KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Auto-save failed.'));
      tx.onabort = () => reject(tx.error ?? new Error('Auto-save aborted.'));
    });
  } finally {
    db.close();
  }
}

export async function readAutosave(): Promise<AutosaveRecord | null> {
  const db = await openDb();
  try {
    return await new Promise<AutosaveRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(KEY);
      req.onsuccess = () => resolve((req.result as AutosaveRecord | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error('Could not read the auto-save.'));
    });
  } finally {
    db.close();
  }
}

export async function clearAutosave(): Promise<void> {
  try {
    const db = await openDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).delete(KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('Could not clear auto-save.'));
      });
    } finally {
      db.close();
    }
  } catch {
    // nothing stored yet
  }
}

export function savedMediaToAsset(m: SavedMedia, url: string): MediaAsset {
  return { id: m.id, name: m.name, kind: m.kind, mime: m.mime, url, duration: m.duration, width: m.width, height: m.height, size: m.size };
}

export function savedAudioToAsset(a: SavedAudio, url: string): AudioAsset {
  return { id: a.id, name: a.name, url, duration: a.duration, waveform: a.waveform };
}
