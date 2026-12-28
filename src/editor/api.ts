import type { MusicId } from '../types';
import type {
  Adjust,
  AudioAsset,
  AudioClip,
  EditorProject,
  MediaAsset,
  SelectedItem,
  StickerClip,
  TextClip,
  TransitionSetting,
  VideoClip,
} from './types';

export interface CutInfo {
  clipId: string;
  fromName: string;
  toName: string;
  cutTime: number;
  setting: TransitionSetting | null;
}

export interface EditorApi {
  project: EditorProject;
  media: MediaAsset[];
  mediaMap: Map<string, MediaAsset>;
  audioAssets: AudioAsset[];
  selected: SelectedItem;
  selectedClip: VideoClip | null;
  selectedAudio: AudioClip | null;
  selectedText: TextClip | null;
  selectedSticker: StickerClip | null;
  cutClipId: string | null;
  cutInfo: CutInfo | null;
  time: number;
  duration: number;
  notify: (message: string) => void;
  select: (s: SelectedItem) => void;
  commit: (label: string, updater: (p: EditorProject) => EditorProject) => void;
  seek: (t: number) => void;
  playFrom: (t: number) => void;
  addMediaFiles: (files: File[]) => Promise<void>;
  addAssetToTimeline: (assetId: string) => void;
  addAudioFiles: (files: File[]) => Promise<void>;
  addAudioAssetToTimeline: (assetId: string) => void;
  addMusicTrack: (style: MusicId) => void;
  addSoundAtPlayhead: (soundId: string) => void;
  recording: boolean;
  recSeconds: number;
  startRecording: () => void;
  stopRecording: () => void;
  addText: (role: 'title' | 'caption') => void;
  addCaptionLines: (text: string) => void;
  addSticker: (kind: 'shape' | 'emoji', value: string) => void;
  dictation: { supported: boolean; active: boolean; interim: string; error: string | null };
  startDictation: () => void;
  stopDictation: () => void;
  applyTransition: (clipId: string, type: string, sound: string, duration: number) => void;
  setTransitionDuration: (clipId: string, duration: number) => void;
  setSoundVolume: (clipId: string, volume: number) => void;
  updateClip: (id: string, patch: Partial<VideoClip>, label?: string) => void;
  updateAdjust: (id: string, patch: Partial<Adjust>) => void;
  freezeFrame: () => void;
  reverseClip: (id: string) => void;
  bgRemovalSupported: boolean;
}
