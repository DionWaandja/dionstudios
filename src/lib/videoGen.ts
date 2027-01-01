/**
 * AI video provider layer. Runs in the browser and talks straight to the video service.
 * The API key is passed in by the caller and is never stored or logged here.
 * To add another provider, add one object to PROVIDERS with a generate() method.
 */

export type VideoGenAspect = '9:16' | '16:9' | '1:1' | '3:4' | '4:3';
export type VideoGenResolution = '480p' | '720p' | '1080p';

export interface VideoGenRequest {
  prompt: string;
  duration: number;
  aspect: VideoGenAspect;
  resolution: VideoGenResolution;
}

export interface VideoGenProgress {
  phase: 'submitting' | 'queued' | 'generating' | 'downloading';
  message: string;
  queuePosition?: number;
}

export interface VideoGenResult {
  blob: Blob;
  mime: string;
  model: string;
  provider: string;
}

export interface VideoProvider {
  id: string;
  label: string;
  note: string;
  /** Aspect ratios the model accepts. */
  aspects: VideoGenAspect[];
  /** Clip lengths in seconds the UI offers (the model accepts 2 to 30). */
  durations: number[];
  generate: (
    request: VideoGenRequest,
    options: { apiKey: string; signal?: AbortSignal; onProgress?: (p: VideoGenProgress) => void }
  ) => Promise<VideoGenResult>;
}

/* ---------- fal.ai queue: alibaba/wan-3.0/text-to-video ---------- */

const FAL_QUEUE_BASE = 'https://queue.fal.run';
const FAL_MODEL = 'alibaba/wan-3.0/text-to-video';
const POLL_MS = 2500;
const MAX_WAIT_MS = 10 * 60 * 1000;

class FalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FalError';
  }
}

function readDetail(data: unknown): string {
  if (!data || typeof data !== 'object') return '';
  const o = data as { detail?: unknown; error?: unknown; message?: unknown };
  if (typeof o.detail === 'string') return o.detail;
  if (Array.isArray(o.detail)) {
    return o.detail
      .map((d) => (d && typeof d === 'object' && typeof (d as { msg?: unknown }).msg === 'string' ? (d as { msg: string }).msg : ''))
      .filter(Boolean)
      .join(' ');
  }
  if (typeof o.error === 'string') return o.error;
  if (typeof o.message === 'string') return o.message;
  return '';
}

async function safeJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

/** Turns a fal.ai HTTP error into a clear message for a normal user. */
function friendlyFalError(status: number, detail: string): string {
  const text = detail.toLowerCase();
  const dailyOrBilling = /balance|credit|billing|payment|quota|exhaust|insufficient|top ?up|funds|spend|daily|free (plan|tier)|limit reached|too many/.test(text);
  if (status === 402 || ((status === 403 || status === 429) && dailyOrBilling)) {
    return 'fal.ai did not accept this request: your free daily limit may be used up, or your fal.ai balance is empty. Wait until tomorrow or check your billing page on fal.ai.';
  }
  if (status === 401) return 'fal.ai rejected the key. Open App settings and check the AI video key.';
  if (status === 403) return `fal.ai refused this request for this key. Check the key permissions on fal.ai.${detail ? ` (${detail})` : ''}`;
  if (status === 429) return 'fal.ai is busy right now (rate limit). Wait a moment and try again.';
  if (status === 422) return `The prompt or settings were not accepted.${detail ? ` ${detail}` : ''} Change the prompt and try again.`;
  if (status === 400) return `fal.ai did not accept the request.${detail ? ` ${detail}` : ''}`;
  if (status >= 500) return 'fal.ai had a server problem. Try again in a moment.';
  return `fal.ai returned an error (${status}).${detail ? ` ${detail}` : ''}`;
}

async function falFetch(url: string, init: RequestInit, signal?: AbortSignal): Promise<Response> {
  const timeout = new AbortController();
  const timer = window.setTimeout(() => timeout.abort(), 60_000);
  const onAbort = () => timeout.abort();
  if (signal) {
    if (signal.aborted) timeout.abort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  try {
    return await fetch(url, { ...init, signal: timeout.signal });
  } catch (error) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    if (error instanceof DOMException && error.name === 'AbortError') throw new FalError('fal.ai did not answer in time. Check your internet connection and try again.');
    throw new FalError('Could not reach fal.ai from this browser. Check your internet connection and try again.');
  } finally {
    window.clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Cancelled', 'AbortError'));
      return;
    }
    const timer = window.setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Cancelled', 'AbortError'));
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

const falWan3: VideoProvider = {
  id: 'fal-wan-3',
  label: 'fal.ai · Wan 3',
  note: 'Wan 3 text-to-video by Alibaba, on fal.ai. The free plan includes 5 clips a day.',
  aspects: ['9:16', '16:9', '1:1', '3:4', '4:3'],
  durations: [5, 10, 15],
  async generate(request, { apiKey, signal, onProgress }) {
    const key = apiKey.trim();
    if (!key) throw new FalError('No AI video key is saved. Add your fal.ai key in App settings.');
    const prompt = request.prompt.trim();
    if (!prompt) throw new FalError('Type a prompt first.');
    const auth = { Authorization: `Key ${key}` };

    onProgress?.({ phase: 'submitting', message: 'Sending the prompt to fal.ai…' });
    const submitRes = await falFetch(
      `${FAL_QUEUE_BASE}/${FAL_MODEL}`,
      {
        method: 'POST',
        headers: { ...auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt,
          duration: request.duration,
          aspect_ratio: request.aspect,
          resolution: request.resolution,
          audio: true,
          enable_prompt_expansion: true,
          enable_safety_checker: true,
        }),
      },
      signal
    );
    const submitData = await safeJson(submitRes);
    if (!submitRes.ok) {
      throw new FalError(friendlyFalError(submitRes.status, readDetail(submitData)));
    }
    const submitted = (submitData ?? {}) as { request_id?: string; status_url?: string; response_url?: string; cancel_url?: string };
    if (!submitted.request_id) throw new FalError('fal.ai did not return a request id. Try again.');
    const statusUrl = submitted.status_url || `${FAL_QUEUE_BASE}/${FAL_MODEL}/requests/${submitted.request_id}/status`;
    const responseUrl = submitted.response_url || `${FAL_QUEUE_BASE}/${FAL_MODEL}/requests/${submitted.request_id}`;
    const cancelUrl = submitted.cancel_url;
    const startedAt = Date.now();

    const cancelRemote = () => {
      if (!cancelUrl) return;
      // Best effort: stop the job on fal.ai so it does not use credits for nothing.
      fetch(cancelUrl, { method: 'PUT', headers: auth, keepalive: true }).catch(() => undefined);
    };

    try {
      let done = false;
      let lastStatus = '';
      while (!done) {
        await wait(POLL_MS, signal);
        if (Date.now() - startedAt > MAX_WAIT_MS) {
          throw new FalError('fal.ai took longer than 10 minutes. Try again later. The clip was not added.');
        }
        const statusRes = await falFetch(statusUrl, { headers: auth }, signal);
        const statusData = await safeJson(statusRes);
        if (!statusRes.ok) {
          throw new FalError(friendlyFalError(statusRes.status, readDetail(statusData)));
        }
        const s = (statusData ?? {}) as { status?: string; queue_position?: number; error?: string; error_type?: string };
        const status = s.status || '';
        if (status === 'IN_QUEUE') {
          const pos = typeof s.queue_position === 'number' && s.queue_position > 0 ? s.queue_position : undefined;
          onProgress?.({
            phase: 'queued',
            message: pos ? `In the queue on fal.ai · ${pos} ahead of you` : 'In the queue on fal.ai…',
            queuePosition: pos,
          });
        } else if (status === 'IN_PROGRESS') {
          onProgress?.({ phase: 'generating', message: 'Wan 3 is making your clip…' });
        } else if (status === 'COMPLETED') {
          if (s.error || s.error_type) {
            throw new FalError(friendlyFalError(500, s.error || s.error_type || ''));
          }
          done = true;
        } else if (status && status !== lastStatus) {
          onProgress?.({ phase: 'queued', message: `Status: ${status}` });
        }
        lastStatus = status;
      }

      onProgress?.({ phase: 'downloading', message: 'Downloading the finished clip…' });
      const resultRes = await falFetch(responseUrl, { headers: auth }, signal);
      const resultData = await safeJson(resultRes);
      if (!resultRes.ok) {
        throw new FalError(friendlyFalError(resultRes.status, readDetail(resultData)));
      }
      const out = (resultData ?? {}) as { video?: { url?: string }; detail?: unknown; error?: unknown };
      const videoUrl = typeof out.video?.url === 'string' ? out.video.url : '';
      if (!videoUrl) {
        const detail = readDetail(resultData);
        throw new FalError(detail ? friendlyFalError(422, detail) : 'fal.ai finished but did not return a video file. Try a different prompt.');
      }
      let videoRes: Response;
      try {
        videoRes = await fetch(videoUrl, { signal });
      } catch (error) {
        if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
        throw new FalError('The clip is ready, but this browser could not download it. Check your connection and try again.');
      }
      if (!videoRes.ok) throw new FalError(`The clip is ready, but the download failed (${videoRes.status}). Try again.`);
      const blob = await videoRes.blob();
      if (!blob.size) throw new FalError('The downloaded clip was empty. Try again.');
      return {
        blob: blob.type ? blob : new Blob([blob], { type: 'video/mp4' }),
        mime: blob.type || 'video/mp4',
        model: 'Wan 3 (alibaba/wan-3.0/text-to-video)',
        provider: 'fal.ai',
      };
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        cancelRemote();
        throw error;
      }
      throw error;
    }
  },
};

export const VIDEO_PROVIDERS: VideoProvider[] = [falWan3];
export const DEFAULT_VIDEO_PROVIDER = falWan3;

export function errorText(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return 'The video could not be generated. Check your connection and try again.';
}
