import type { AppSettings, ContentInput, ContentPack, PostingSlot, ScriptBeat } from '../types';
import { buildBuiltInPack, TONE_LABELS } from './content';
import { uid } from './utils';

function asString(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((v) => (typeof v === 'string' ? v.trim() : '')).filter(Boolean);
}

function extractJson(text: string): unknown {
  const trimmed = text.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  const body = fenced ? fenced[1] : trimmed;
  try {
    return JSON.parse(body);
  } catch {
    const start = body.indexOf('{');
    const end = body.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(body.slice(start, end + 1));
    }
    throw new Error('The model did not return valid JSON.');
  }
}

function toScriptBeats(value: unknown, fallback: ScriptBeat[]): ScriptBeat[] {
  if (!Array.isArray(value)) return fallback;
  const beats: ScriptBeat[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const time = asString(o.time, '');
    const voiceover = asString(o.voiceover, '');
    const shot = asString(o.shot, '');
    if (voiceover && shot) beats.push({ time: time || `${beats.length * 5}s`, voiceover, shot });
  }
  return beats.length >= 3 ? beats.slice(0, 8) : fallback;
}

function toPostingPlan(value: unknown, fallback: PostingSlot[]): PostingSlot[] {
  if (!Array.isArray(value)) return fallback;
  const slots: PostingSlot[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const note = asString(o.note, '');
    if (!note) continue;
    slots.push({
      day: asString(o.day, `Day ${slots.length + 1}`),
      time: asString(o.time, '18:30 CAT'),
      format: asString(o.format, 'Reel · 9:16'),
      note,
    });
  }
  return slots.length >= 5 ? slots.slice(0, 10) : fallback;
}

function normalizePack(raw: unknown, input: ContentInput, model: string): ContentPack {
  const fallback = buildBuiltInPack(input);
  if (!raw || typeof raw !== 'object') {
    throw new Error('The model returned an unexpected shape.');
  }
  const o = raw as Record<string, unknown>;
  const hooks = asStringArray(o.hooks);
  const shapedHooks = typeof o.hooks === 'object' && o.hooks && !Array.isArray(o.hooks)
    ? asStringArray(Object.values(o.hooks as Record<string, unknown>))
    : hooks;
  const mergedHooks = [...shapedHooks];
  for (const h of fallback.hooks) {
    if (mergedHooks.length >= 5) break;
    mergedHooks.push(h);
  }
  const captionsRaw = (o.captions && typeof o.captions === 'object' ? o.captions : {}) as Record<string, unknown>;
  const hashtags = asStringArray(o.hashtags).map((h) => (h.startsWith('#') ? h : `#${h.replace(/^#+/, '')}`));
  const thumbRaw = (o.thumbnail && typeof o.thumbnail === 'object' ? o.thumbnail : {}) as Record<string, unknown>;
  const styleRaw = asString(thumbRaw.style, fallback.thumbnail.style);
  const style: ContentPack['thumbnail']['style'] =
    styleRaw === 'gold-noir' || styleRaw === 'bold-block' || styleRaw === 'editorial' ? styleRaw : fallback.thumbnail.style;
  const title = asString(o.title, fallback.title).replace(/^#+\s*/, '').slice(0, 90);

  return {
    id: uid('pack'),
    title,
    idea: input.idea,
    generator: 'llm',
    generatorLabel: `AI model · ${model}`,
    model,
    hooks: mergedHooks.slice(0, 5),
    script: toScriptBeats(o.script, fallback.script),
    captions: {
      tiktok: asString(captionsRaw.tiktok, fallback.captions.tiktok),
      instagram: asString(captionsRaw.instagram, fallback.captions.instagram),
      youtube: asString(captionsRaw.youtube, fallback.captions.youtube),
    },
    hashtags: (hashtags.length >= 5 ? hashtags : fallback.hashtags).slice(0, 18),
    postingPlan: toPostingPlan(o.postingPlan ?? o.posting_plan, fallback.postingPlan),
    thumbnail: {
      headline: asString(thumbRaw.headline, fallback.thumbnail.headline).slice(0, 60),
      kicker: asString(thumbRaw.kicker, fallback.thumbnail.kicker).toUpperCase().slice(0, 40),
      style,
      cta: asString(thumbRaw.cta, fallback.thumbnail.cta).toUpperCase().slice(0, 38),
    },
    createdAt: new Date().toISOString(),
  };
}

function buildPrompt(input: ContentInput): string {
  return [
    'Create a complete social content pack for Dion Studios, a video and content studio in Swakopmund, Namibia.',
    'Brand tone: dark, gold, confident, warm, never cheesy. Write in plain, strong English. Avoid generic filler and corporate speak.',
    '',
    'BRIEF',
    `Idea: ${input.idea}`,
    `Audience: ${input.audience || 'general social audience'}`,
    `Tone: ${TONE_LABELS[input.tone]}`,
    `Goal: ${input.goal}`,
    `Call to action: ${input.cta || 'Save this and follow for more.'}`,
    input.videoName ? `Existing footage: ${input.videoName}` : 'Existing footage: none yet',
    '',
    'Return ONLY one JSON object with exactly these keys:',
    '{',
    '  "title": "short pack title",',
    '  "hooks": ["five different scroll-stopping opening lines"],',
    '  "script": [{"time": "0:00 – 0:03", "voiceover": "spoken line", "shot": "camera and edit direction"}],',
    '  "captions": {"tiktok": "caption with hashtags", "instagram": "caption with hashtags", "youtube": "TITLE: ... description ... CHAPTERS ... hashtags"},',
    '  "hashtags": ["#tag"],',
    '  "postingPlan": [{"day": "Day 1", "time": "18:30 CAT", "format": "Reel · 9:16", "note": "what to post and why"}],',
    '  "thumbnail": {"headline": "2-5 word thumbnail headline", "kicker": "2-4 word kicker", "style": "gold-noir | bold-block | editorial", "cta": "short CTA"}',
    '}',
    'Rules: exactly 5 hooks. 5 to 7 script beats covering about 30 seconds, with real shot directions (push in, orbit, whip pan, handheld, end card). Write three distinct platform captions. Give 10 to 14 hashtags that include #Swakopmund #Namibia #DionStudios. Give a 7-day posting plan in Central Africa Time. No markdown, no commentary outside the JSON.',
  ].join('\n');
}

/** Calls an OpenAI-compatible chat completions endpoint directly from the browser. */
export async function generateWithLlm(input: ContentInput, settings: AppSettings): Promise<ContentPack> {
  const key = settings.llm.apiKey.trim();
  const endpoint = settings.llm.endpoint.trim() || 'https://api.openai.com/v1/chat/completions';
  const model = settings.llm.model.trim() || 'gpt-4o-mini';
  if (!key) throw new Error('No API key is saved. Add one in Settings, or use the built-in writer.');
  let url: URL;
  try {
    url = new URL(endpoint);
    if (!/^https?:$/.test(url.protocol)) throw new Error('bad protocol');
  } catch {
    throw new Error('The API endpoint is not a valid http(s) URL. Check it in Settings.');
  }

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 60_000);
  let response: Response;
  try {
    response = await fetch(url.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.85,
        messages: [
          {
            role: 'system',
            content:
              'You are the senior creative director and copywriter at Dion Studios in Swakopmund, Namibia. You write sharp, specific, human social content. You always answer with a single valid JSON object and nothing else.',
          },
          { role: 'user', content: buildPrompt(input) },
        ],
      }),
      signal: controller.signal,
    });
  } catch (error) {
    window.clearTimeout(timeout);
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new Error('The AI model took longer than 60 seconds to answer. Try again, or use the built-in writer.');
    }
    throw new Error(
      'Could not reach the AI endpoint from this browser. Check your connection, the endpoint URL, or whether the provider allows browser (CORS) requests. The built-in writer still works.'
    );
  }
  window.clearTimeout(timeout);

  if (!response.ok) {
    let detail = '';
    try {
      const data = (await response.json()) as { error?: { message?: string } };
      detail = data?.error?.message ? ` — ${data.error.message}` : '';
    } catch {
      // ignore body
    }
    if (response.status === 401) throw new Error('The AI provider rejected the API key (401). Check the key in Settings.');
    if (response.status === 429) throw new Error('The AI provider is rate-limiting this key (429). Wait a moment and try again.');
    throw new Error(`The AI provider returned ${response.status}${detail}`);
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new Error('The AI provider sent a response that was not JSON.');
  }
  const content = (data as { choices?: { message?: { content?: unknown } }[] })?.choices?.[0]?.message?.content;
  let text = '';
  if (typeof content === 'string') {
    text = content;
  } else if (Array.isArray(content)) {
    text = content
      .map((part) => (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string' ? (part as { text: string }).text : ''))
      .join('');
  }
  if (!text.trim()) throw new Error('The AI provider returned an empty message.');
  const parsed = extractJson(text);
  return normalizePack(parsed, input, model);
}
