import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import type { ExportProgress, ExportResult, MusicId } from '../types';
import { generateMusic } from './music';
import { clamp } from './utils';

export interface ExportAudio {
  style: MusicId;
  volume: number;
  bpm: number;
}

export interface ExportVideoOptions {
  width: number;
  height: number;
  fps: number;
  duration: number;
  drawFrame: (ctx: CanvasRenderingContext2D, time: number) => Promise<void> | void;
  audio?: ExportAudio | null;
  filenameBase?: string;
  onProgress?: (progress: ExportProgress) => void;
  signal?: AbortSignal;
}

const AUDIO_RATE = 48000;

function abortError(): DOMException {
  return new DOMException('Render cancelled.', 'AbortError');
}

function checkAbort(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError();
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, Math.max(0, ms)));
}

function yieldToUi(): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, 0));
}

function videoBitsPerSecond(width: number, height: number, fps: number): number {
  return Math.round(clamp(width * height * fps * 0.11, 2_000_000, 10_000_000));
}

interface AvcChoice {
  codec: string;
  config: VideoEncoderConfig;
}

async function pickAvcConfig(width: number, height: number, fps: number): Promise<AvcChoice | null> {
  if (typeof VideoEncoder === 'undefined') return null;
  const bitrate = videoBitsPerSecond(width, height, fps);
  const candidates = ['avc1.640028', 'avc1.4d0028', 'avc1.42001f', 'avc1.64002a'];
  for (const codec of candidates) {
    const config: VideoEncoderConfig = {
      codec,
      width,
      height,
      bitrate,
      framerate: fps,
      latencyMode: 'quality',
      avc: { format: 'avc' },
    };
    try {
      const support = await VideoEncoder.isConfigSupported(config);
      if (support.supported) return { codec, config };
    } catch {
      // try the next profile
    }
  }
  return null;
}

interface AudioChoice {
  encoderCodec: string;
  muxCodec: 'aac' | 'opus';
  bitrate: number;
}

/**
 * Some browsers report AAC as "supported" but fail when the encoder actually
 * runs. Probe with one tiny frame before we commit to a 600-frame render.
 */
async function probeAudioCodec(codec: string, bitrate: number): Promise<boolean> {
  if (typeof AudioEncoder === 'undefined' || typeof AudioData === 'undefined') return false;
  let failed = false;
  let bytes = 0;
  let encoder: AudioEncoder | null = null;
  try {
    const support = await AudioEncoder.isConfigSupported({ codec, sampleRate: AUDIO_RATE, numberOfChannels: 2, bitrate });
    if (!support.supported) return false;
    encoder = new AudioEncoder({
      output: (chunk) => {
        bytes += chunk.byteLength;
      },
      error: () => {
        failed = true;
      },
    });
    encoder.configure({ codec, sampleRate: AUDIO_RATE, numberOfChannels: 2, bitrate });
    const data = new AudioData({
      format: 'f32-planar',
      sampleRate: AUDIO_RATE,
      numberOfFrames: 1024,
      numberOfChannels: 2,
      timestamp: 0,
      data: new Float32Array(2048),
    });
    encoder.encode(data);
    data.close();
    await encoder.flush();
    try {
      encoder.close();
    } catch {
      // ignore
    }
    encoder = null;
    return !failed && bytes > 0;
  } catch {
    if (encoder && encoder.state !== 'closed') {
      try {
        encoder.close();
      } catch {
        // ignore
      }
    }
    return false;
  }
}

async function pickAudioChoice(audio: ExportAudio | null | undefined): Promise<AudioChoice | null> {
  if (!audio || audio.style === 'none' || audio.volume <= 0.005) return null;
  // AAC gives the widest playback support when the browser can really encode it.
  if (await probeAudioCodec('mp4a.40.2', 192_000)) {
    return { encoderCodec: 'mp4a.40.2', muxCodec: 'aac', bitrate: 192_000 };
  }
  // Chromium on many platforms can decode AAC but not encode it; Opus in MP4 is the working path there.
  if (await probeAudioCodec('opus', 160_000)) {
    return { encoderCodec: 'opus', muxCodec: 'opus', bitrate: 160_000 };
  }
  return null;
}

function makeMp4Muxer(width: number, height: number, fps: number, audio: AudioChoice | null) {
  const muxer = new Muxer({
    target: new ArrayBufferTarget(),
    video: { codec: 'avc', width, height, frameRate: fps },
    ...(audio
      ? { audio: { codec: audio.muxCodec, numberOfChannels: 2, sampleRate: AUDIO_RATE } }
      : {}),
    fastStart: 'in-memory',
  });
  return muxer;
}

async function encodeWithWebCodecs(
  opts: ExportVideoOptions,
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  avc: AvcChoice,
  audioChoice: AudioChoice | null
): Promise<ExportResult> {
  const { width, height, fps, duration } = opts;
  const totalFrames = Math.max(1, Math.round(duration * fps));
  const muxer = makeMp4Muxer(width, height, fps, audioChoice);
  let muxError: Error | null = null;
  let videoError: Error | null = null;

  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => {
      try {
        muxer.addVideoChunk(chunk, meta);
      } catch (error) {
        muxError = error instanceof Error ? error : new Error(String(error));
      }
    },
    error: (error) => {
      videoError = error instanceof Error ? error : new Error(String(error));
    },
  });

  let audioEncoder: AudioEncoder | null = null;
  let audioError: Error | null = null;
  const audioWanted = Boolean(audioChoice && opts.audio && opts.audio.style !== 'none' && opts.audio.volume > 0.005);
  let audioIncluded = false;

  try {
    videoEncoder.configure(avc.config);

    for (let i = 0; i < totalFrames; i += 1) {
      checkAbort(opts.signal);
      if (videoError) throw videoError;
      if (muxError) throw muxError;
      const t = i / fps;
      await opts.drawFrame(ctx, t);
      const frame = new VideoFrame(canvas, {
        timestamp: Math.round((i * 1_000_000) / fps),
        duration: Math.round(1_000_000 / fps),
      });
      videoEncoder.encode(frame, { keyFrame: i % Math.max(1, fps * 2) === 0 });
      frame.close();
      if (videoEncoder.encodeQueueSize > 8) {
        await new Promise<void>((resolve) => {
          const check = () => {
            if (!videoEncoder.encode || videoEncoder.encodeQueueSize <= 8) resolve();
            else window.setTimeout(check, 4);
          };
          window.setTimeout(check, 4);
        });
      }
      opts.onProgress?.({
        phase: 'render',
        frame: i + 1,
        totalFrames,
        ratio: ((i + 1) / totalFrames) * 0.9,
        message: `Rendering frame ${i + 1} of ${totalFrames}`,
      });
      await yieldToUi();
    }
    await videoEncoder.flush();
    if (videoError) throw videoError;
    if (muxError) throw muxError;
    checkAbort(opts.signal);

    if (audioWanted && audioChoice && opts.audio) {
      opts.onProgress?.({
        phase: 'audio',
        frame: totalFrames,
        totalFrames,
        ratio: 0.92,
        message: 'Encoding the music bed',
      });
      await yieldToUi();
      const pcm = generateMusic(opts.audio.style, duration, opts.audio.bpm, AUDIO_RATE);
      const volume = clamp(opts.audio.volume, 0, 1);
      const frames = pcm.left.length;
      audioEncoder = new AudioEncoder({
        output: (chunk, meta) => {
          try {
            muxer.addAudioChunk(chunk, meta);
          } catch (error) {
            muxError = error instanceof Error ? error : new Error(String(error));
          }
        },
        error: (error) => {
          audioError = error instanceof Error ? error : new Error(String(error));
        },
      });
      audioEncoder.configure({
        codec: audioChoice.encoderCodec,
        sampleRate: AUDIO_RATE,
        numberOfChannels: 2,
        bitrate: audioChoice.bitrate,
      });
      const CHUNK = 4800;
      for (let offset = 0; offset < frames; offset += CHUNK) {
        checkAbort(opts.signal);
        if (audioError) throw audioError;
        if (muxError) throw muxError;
        const count = Math.min(CHUNK, frames - offset);
        const data = new Float32Array(count * 2);
        for (let i = 0; i < count; i += 1) {
          data[i] = pcm.left[offset + i] * volume;
          data[count + i] = pcm.right[offset + i] * volume;
        }
        const audioData = new AudioData({
          format: 'f32-planar',
          sampleRate: AUDIO_RATE,
          numberOfFrames: count,
          numberOfChannels: 2,
          timestamp: Math.round((offset / AUDIO_RATE) * 1_000_000),
          data,
        });
        audioEncoder.encode(audioData);
        audioData.close();
        if (audioEncoder.encodeQueueSize > 10) {
          await audioEncoder.flush();
        }
      }
      await audioEncoder.flush();
      if (audioError) throw audioError;
      if (muxError) throw muxError;
      audioIncluded = true;
      audioEncoder.close();
      audioEncoder = null;
      opts.onProgress?.({
        phase: 'mux',
        frame: totalFrames,
        totalFrames,
        ratio: 0.97,
        message: 'Writing the MP4 file',
      });
      await yieldToUi();
    }

    checkAbort(opts.signal);
    if (videoEncoder.state !== 'closed') videoEncoder.close();
    muxer.finalize();
    const buffer = muxer.target.buffer;
    if (!buffer || buffer.byteLength < 128) {
      throw new Error('The MP4 writer returned an empty file.');
    }
    const blob = new Blob([buffer], { type: 'video/mp4' });
    opts.onProgress?.({
      phase: 'mux',
      frame: totalFrames,
      totalFrames,
      ratio: 1,
      message: 'Render complete',
    });

    let note: string | undefined;
    if (audioWanted && !audioIncluded) {
      note = 'This browser has no AAC or Opus audio encoder for MP4, so the MP4 has no sound track. The preview and Video Studio render use this same music code.';
    } else if (audioIncluded && audioChoice?.muxCodec === 'opus') {
      note = 'This browser has no AAC encoder, so the audio track uses Opus inside the MP4. Chrome, Edge and VLC play it; QuickTime may not play the sound.';
    }
    const base = opts.filenameBase || 'dionstudios-export';
    return {
      blob,
      container: 'mp4',
      mime: 'video/mp4',
      hasAudio: audioIncluded,
      width,
      height,
      fps,
      duration: totalFrames / fps,
      filename: `${base}.mp4`,
      note,
    };
  } catch (error) {
    if (audioEncoder && audioEncoder.state !== 'closed') {
      try {
        audioEncoder.close();
      } catch {
        // ignore
      }
    }
    throw error;
  } finally {
    if (videoEncoder.state !== 'closed') {
      try {
        videoEncoder.close();
      } catch {
        // ignore
      }
    }
  }
}

const RECORDER_CANDIDATES = [
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/mp4;codecs=avc1.4D401E,mp4a.40.2',
  'video/mp4;codecs=avc1,mp4a.40.2',
  'video/mp4',
];

/**
 * isTypeSupported can say yes while the native recorder refuses the exact
 * codec list. Build a real recorder on a tiny canvas stream to be sure.
 */
function pickRecorderMime(): string | null {
  if (typeof MediaRecorder === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  if (typeof canvas.captureStream !== 'function') return null;
  const stream = canvas.captureStream(30);
  let chosen: string | null = null;
  for (const mime of RECORDER_CANDIDATES) {
    try {
      if (!MediaRecorder.isTypeSupported(mime)) continue;
      const test = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 500_000 });
      chosen = mime;
      void test;
      break;
    } catch {
      // try the next candidate
    }
  }
  stream.getTracks().forEach((track) => track.stop());
  return chosen;
}

async function recordFallback(
  opts: ExportVideoOptions,
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  reason: string
): Promise<ExportResult> {
  const { width, height, fps, duration } = opts;
  if (typeof MediaRecorder === 'undefined' || typeof canvas.captureStream !== 'function') {
    throw new Error(
      'This browser has no WebCodecs H.264 encoder and no MediaRecorder canvas recorder. Use a recent Chrome, Edge, Safari or Firefox on desktop or phone.'
    );
  }
  const mime = pickRecorderMime();
  if (!mime) {
    throw new Error('This browser has no supported video recorder format. Use a recent Chrome, Edge, Safari or Firefox.');
  }

  const totalFrames = Math.max(1, Math.round(duration * fps));
  const stream = canvas.captureStream(fps);
  let audioCtx: AudioContext | null = null;
  let source: AudioBufferSourceNode | null = null;
  let hasAudio = false;
  if (opts.audio && opts.audio.style !== 'none' && opts.audio.volume > 0.005) {
    try {
      const AudioCtor: typeof AudioContext | undefined =
        window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtor) {
        audioCtx = new AudioCtor();
        const pcm = generateMusic(opts.audio.style, duration + 0.4, opts.audio.bpm, audioCtx.sampleRate);
        const buffer = audioCtx.createBuffer(2, pcm.left.length, audioCtx.sampleRate);
        buffer.copyToChannel(pcm.left, 0);
        buffer.copyToChannel(pcm.right, 1);
        const gain = audioCtx.createGain();
        gain.gain.value = clamp(opts.audio.volume, 0, 1);
        const dest = audioCtx.createMediaStreamDestination();
        source = audioCtx.createBufferSource();
        source.buffer = buffer;
        source.connect(gain);
        gain.connect(dest);
        dest.stream.getAudioTracks().forEach((track) => stream.addTrack(track));
        hasAudio = dest.stream.getAudioTracks().length > 0;
      }
    } catch {
      hasAudio = false;
    }
  }

  const chunks: Blob[] = [];
  let recorderError: Error | null = null;
  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(stream, {
      mimeType: mime,
      videoBitsPerSecond: videoBitsPerSecond(width, height, fps),
      audioBitsPerSecond: 160_000,
    });
  } catch (error) {
    stream.getTracks().forEach((t) => t.stop());
    if (audioCtx) await audioCtx.close().catch(() => undefined);
    throw new Error(`The fallback recorder could not start: ${error instanceof Error ? error.message : String(error)}`);
  }
  recorder.ondataavailable = (event) => {
    if (event.data && event.data.size > 0) chunks.push(event.data);
  };
  recorder.onerror = (event) => {
    const e = (event as unknown as { error?: DOMException }).error;
    recorderError = new Error(e?.message || 'The fallback recorder failed.');
  };
  const stopped = new Promise<void>((resolve) => {
    recorder.onstop = () => resolve();
  });

  const cleanup = async () => {
    try {
      if (source) source.stop();
    } catch {
      // already stopped
    }
    stream.getTracks().forEach((track) => track.stop());
    if (audioCtx) await audioCtx.close().catch(() => undefined);
  };

  try {
    recorder.start(250);
    if (source && audioCtx) {
      await audioCtx.resume().catch(() => undefined);
      source.start();
    }
    const start = performance.now();
    let lastReported = -1;
    for (;;) {
      checkAbort(opts.signal);
      if (recorderError) throw recorderError;
      const elapsed = (performance.now() - start) / 1000;
      const t = Math.min(duration, elapsed);
      await opts.drawFrame(ctx, t);
      const frame = Math.min(totalFrames, Math.floor(t * fps) + 1);
      if (frame !== lastReported) {
        lastReported = frame;
        opts.onProgress?.({
          phase: 'fallback',
          frame,
          totalFrames,
          ratio: clamp(t / duration, 0, 1) * 0.97,
          message: 'Recording in real time with the fallback encoder',
        });
      }
      if (elapsed >= duration) break;
      const nextFrameAt = start + (Math.floor(elapsed * fps) + 1) * (1000 / fps);
      await sleep(nextFrameAt - performance.now());
    }
    // Let the last frame land before closing the recorder.
    await sleep(Math.max(120, 1000 / fps));
    if (recorder.state !== 'inactive') recorder.stop();
    await stopped;
    await cleanup();
    if (recorderError) throw recorderError;
    const type = mime.split(';')[0];
    const blob = new Blob(chunks, { type });
    if (blob.size < 64) throw new Error('The fallback recorder produced an empty file.');
    const container: 'mp4' | 'webm' = type === 'video/mp4' ? 'mp4' : 'webm';
    const base = opts.filenameBase || 'dionstudios-export';
    opts.onProgress?.({
      phase: 'mux',
      frame: totalFrames,
      totalFrames,
      ratio: 1,
      message: 'Render complete',
    });
    return {
      blob,
      container,
      mime: type,
      hasAudio,
      width,
      height,
      fps,
      duration,
      filename: `${base}.${container}`,
      note: `${reason} Used the real-time fallback recorder (${type}). The output is ${container.toUpperCase()}${container === 'webm' ? ' — it plays in browsers and most editors' : ''}.${hasAudio ? '' : ' No audio track was available.'}`,
    };
  } catch (error) {
    try {
      if (recorder.state !== 'inactive') recorder.stop();
    } catch {
      // ignore
    }
    await cleanup();
    throw error;
  }
}

/**
 * Renders a real video file on the device.
 * 1. WebCodecs H.264 + AAC/Opus, muxed to MP4. Fast and exact.
 * 2. If WebCodecs H.264 is not available, records the same canvas in real time
 *    with MediaRecorder (MP4 if the browser supports it, otherwise WebM).
 */
export async function exportVideo(opts: ExportVideoOptions): Promise<ExportResult> {
  if (!Number.isFinite(opts.duration) || opts.duration <= 0.1) {
    throw new Error('Nothing to render. The timeline is empty.');
  }
  checkAbort(opts.signal);
  const canvas = document.createElement('canvas');
  canvas.width = opts.width;
  canvas.height = opts.height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('This browser cannot create a 2D canvas for rendering.');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  opts.onProgress?.({
    phase: 'render',
    frame: 0,
    totalFrames: Math.max(1, Math.round(opts.duration * opts.fps)),
    ratio: 0,
    message: 'Preparing the render',
  });

  const avc = await pickAvcConfig(opts.width, opts.height, opts.fps).catch(() => null);
  let webCodecsError: unknown = null;

  if (avc) {
    try {
      const audioChoice = await pickAudioChoice(opts.audio);
      return await encodeWithWebCodecs(opts, canvas, ctx, avc, audioChoice);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') throw error;
      webCodecsError = error;
    }
  }

  checkAbort(opts.signal);
  const reason = avc
    ? `WebCodecs H.264 stopped with an error (${webCodecsError instanceof Error ? webCodecsError.message : 'unknown error'}).`
    : 'WebCodecs H.264 encoding is not available in this browser.';
  try {
    return await recordFallback(opts, canvas, ctx, reason);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    const fallbackMessage = error instanceof Error ? error.message : String(error);
    if (webCodecsError) {
      throw new Error(
        `The MP4 encoder failed (${webCodecsError instanceof Error ? webCodecsError.message : 'unknown error'}) and the fallback recorder also failed (${fallbackMessage}).`
      );
    }
    throw error;
  }
}

/** A quick, honest capability probe for the UI. */
export async function probeExportSupport(): Promise<{ h264: boolean; recorder: boolean }> {
  let h264 = false;
  try {
    const choice = await pickAvcConfig(720, 1280, 30);
    h264 = Boolean(choice);
  } catch {
    h264 = false;
  }
  const recorder = Boolean(pickRecorderMime());
  return { h264, recorder };
}
