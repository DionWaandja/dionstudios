import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AppSettings, ContentGoal, ContentInput, ContentPack, MediaItem, Tone } from '../types';
import {
  SAMPLE_IDEAS,
  buildBuiltInPack,
  packToMarkdown,
  scriptToVoiceover,
} from '../lib/content';
import { generateWithLlm } from '../lib/llm';
import { loadMediaFiles } from '../lib/media';
import { renderThumbnail } from '../lib/thumbnail';
import { loadPack, savePack } from '../lib/storage';
import { copyToClipboard, downloadBlob, errorMessage, formatBytes, formatTime, slugify, titleCase } from '../lib/utils';
import { Icon } from '../components/Icon';

interface ContentPageProps {
  active: boolean;
  notify: (message: string) => void;
  settings: AppSettings;
  onOpenSettings: () => void;
  onSendToTextVideo: (script: string) => void;
}

const TONE_OPTIONS: { value: Tone; label: string }[] = [
  { value: 'luxury', label: 'Quiet luxury' },
  { value: 'bold', label: 'Bold & direct' },
  { value: 'cinematic', label: 'Cinematic' },
  { value: 'friendly', label: 'Warm & friendly' },
  { value: 'educational', label: 'Clear & educational' },
];

const GOAL_OPTIONS: { value: ContentGoal; label: string }[] = [
  { value: 'awareness', label: 'Awareness — make people remember' },
  { value: 'engagement', label: 'Engagement — start conversations' },
  { value: 'sales', label: 'Sales — build trust and enquiries' },
];

function ideaFromVideoName(name: string): string {
  const base = name.replace(/\.[a-z0-9]+$/i, '').replace(/[-_.]+/g, ' ').trim();
  const generic = /^(img|vid|video|photo|image|dsc|mov|clip|final|export|untitled|screen ?record(ing)?)[\s\d-]*$/i.test(base);
  if (generic || !base) return 'a new short film from Dion Studios';
  return base
    .replace(/\b(1080p|720p|4k|hd|uhd|final|export|copy|edit|raw|draft)\b/gi, ' ')
    .replace(/\b\d{3,}\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function CopyButton({ text, label = 'Copy', notify }: { text: string; label?: string; notify: (message: string) => void }) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef(0);
  useEffect(() => () => window.clearTimeout(timerRef.current), []);
  return (
    <button
      type="button"
      className="btn btn-ghost btn-small"
      onClick={async () => {
        const ok = await copyToClipboard(text);
        notify(ok ? 'Copied to clipboard' : 'Copy failed. Select the text and copy it manually.');
        if (ok) {
          setCopied(true);
          window.clearTimeout(timerRef.current);
          timerRef.current = window.setTimeout(() => setCopied(false), 1800);
        }
      }}
      aria-label={`${label} to clipboard`}
    >
      <Icon name={copied ? 'check' : 'copy'} size={15} /> {copied ? 'Copied' : label}
    </button>
  );
}

export function ContentPage({ active, notify, settings, onOpenSettings, onSendToTextVideo }: ContentPageProps) {
  const [idea, setIdea] = useState('');
  const [audience, setAudience] = useState('');
  const [tone, setTone] = useState<Tone>('luxury');
  const [goal, setGoal] = useState<ContentGoal>('awareness');
  const [cta, setCta] = useState('');
  const [pack, setPack] = useState<ContentPack | null>(() => loadPack());
  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);
  const [genNote, setGenNote] = useState<string | null>(null);

  const [source, setSource] = useState<MediaItem | null>(null);
  const sourceRef = useRef<MediaItem | null>(null);
  sourceRef.current = source;
  const [sourceAdding, setSourceAdding] = useState(false);
  const [sourceError, setSourceError] = useState<string | null>(null);
  const sourceInputRef = useRef<HTMLInputElement>(null);

  const thumbCanvasRef = useRef<HTMLCanvasElement>(null);
  const packRef = useRef<HTMLDivElement>(null);

  const hasKey = Boolean(settings.llm.apiKey.trim());
  const model = settings.llm.model.trim() || 'gpt-4o-mini';

  useEffect(() => {
    if (pack) savePack(pack);
  }, [pack]);

  useEffect(() => {
    return () => {
      if (sourceRef.current) URL.revokeObjectURL(sourceRef.current.url);
    };
  }, []);

  // Render the thumbnail whenever the pack or its thumbnail text changes.
  useEffect(() => {
    const canvas = thumbCanvasRef.current;
    if (!canvas || !pack) return;
    let cancelled = false;
    const paint = (backdrop: CanvasImageSource | null) => {
      if (!cancelled) renderThumbnail(canvas, pack.thumbnail, backdrop);
    };
    const draw = () => {
      const poster = pack.thumbnail.sourcePoster;
      if (!poster) {
        paint(null);
        return;
      }
      const img = new Image();
      img.onload = () => paint(img);
      img.onerror = () => paint(null);
      img.src = poster;
    };
    if (document.fonts?.ready) {
      void document.fonts.ready.then(draw).catch(draw);
    } else {
      draw();
    }
    return () => {
      cancelled = true;
    };
  }, [pack]);

  const scrollToPack = () => {
    window.setTimeout(() => packRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80);
  };

  const handleSourceFile = async (files: File[]) => {
    if (!files.length || sourceAdding) return;
    setSourceAdding(true);
    setSourceError(null);
    const result = await loadMediaFiles([files[0]], 0);
    setSourceAdding(false);
    if (sourceInputRef.current) sourceInputRef.current.value = '';
    if (result.errors.length) {
      setSourceError(result.errors[0]);
      return;
    }
    const item = result.items[0];
    if (!item) return;
    if (item.kind !== 'video') {
      URL.revokeObjectURL(item.url);
      setSourceError('Add a video file here. Use a photo as media in the Editing Agent instead.');
      return;
    }
    if (sourceRef.current) URL.revokeObjectURL(sourceRef.current.url);
    setSource(item);
    notify('Source video added. The pack will use its name, format and poster frame.');
    if (!idea.trim()) {
      const derived = ideaFromVideoName(item.name);
      setIdea(titleCase(derived));
    }
  };

  const removeSource = () => {
    if (sourceRef.current) URL.revokeObjectURL(sourceRef.current.url);
    setSource(null);
    setSourceError(null);
    if (sourceInputRef.current) sourceInputRef.current.value = '';
    notify('Source video removed');
  };

  const loadSample = (index: number) => {
    const sample = SAMPLE_IDEAS[index];
    if (!sample) return;
    setIdea(sample.input.idea);
    setAudience(sample.input.audience);
    setTone(sample.input.tone);
    setGoal(sample.input.goal);
    setCta(sample.input.cta);
    setGenError(null);
    setGenNote('Sample brief loaded. Press generate to build the pack.');
    notify('Sample brief loaded');
  };

  const handleGenerate = async () => {
    if (generating) return;
    setGenError(null);
    setGenNote(null);
    let ideaText = idea.trim();
    if (!ideaText && !source) {
      setGenError('Type an idea or add a video first.');
      return;
    }
    if (!ideaText && source) {
      ideaText = ideaFromVideoName(source.name);
    }
    const input: ContentInput = {
      idea: ideaText,
      audience: audience.trim(),
      tone,
      goal,
      cta: cta.trim(),
      videoName: source?.name,
    };
    setGenerating(true);
    try {
      if (hasKey) {
        setGenNote(`Asking ${model} for the pack…`);
        try {
          const generated = await generateWithLlm(input, settings);
          const withPoster: ContentPack = {
            ...generated,
            thumbnail: { ...generated.thumbnail, sourcePoster: source?.poster },
          };
          setPack(withPoster);
          setGenNote(`Generated with the AI model (${generated.model ?? model}). Your key was used for this one request.`);
          notify('Content pack ready');
          scrollToPack();
        } catch (error) {
          const message = errorMessage(error);
          const fallback = buildBuiltInPack(input);
          const withPoster: ContentPack = { ...fallback, thumbnail: { ...fallback.thumbnail, sourcePoster: source?.poster } };
          setPack(withPoster);
          setGenError(message);
          setGenNote('The AI model did not deliver, so the built-in writer made this pack instead. No key was needed for this result.');
          notify('AI model failed. Built-in writer generated the pack.');
          scrollToPack();
        }
      } else {
        const built = buildBuiltInPack(input);
        const withPoster: ContentPack = { ...built, thumbnail: { ...built.thumbnail, sourcePoster: source?.poster } };
        setPack(withPoster);
        setGenNote('Built-in writer used. No API key is saved, so no text request left this device.');
        notify('Content pack ready');
        scrollToPack();
      }
    } finally {
      setGenerating(false);
    }
  };

  const handleCopyPack = async () => {
    if (!pack) return;
    const ok = await copyToClipboard(packToMarkdown(pack));
    notify(ok ? 'Full content pack copied as Markdown' : 'Copy failed. Download the pack instead.');
  };

  const handleDownloadPack = () => {
    if (!pack) return;
    const md = packToMarkdown(pack);
    downloadBlob(new Blob([md], { type: 'text/markdown;charset=utf-8' }), `dionstudios-content-${slugify(pack.title)}.md`);
    notify('Content pack downloaded');
  };

  const handleSendToTextVideo = () => {
    if (!pack) return;
    onSendToTextVideo(scriptToVoiceover(pack));
    notify('Script sent to Text → Video. Storyboard it there.');
  };

  const handleDownloadThumbnail = () => {
    const canvas = thumbCanvasRef.current;
    if (!canvas || !pack) return;
    try {
      canvas.toBlob((blob) => {
        if (!blob) {
          notify('Could not export the thumbnail from this browser.');
          return;
        }
        downloadBlob(blob, `dionstudios-thumbnail-${slugify(pack.thumbnail.headline)}.png`);
        notify('Thumbnail PNG downloaded');
      }, 'image/png');
    } catch (error) {
      notify(`Thumbnail download failed: ${errorMessage(error)}`);
    }
  };

  const updateThumb = (patch: Partial<ContentPack['thumbnail']>) => {
    setPack((prev) => (prev ? { ...prev, thumbnail: { ...prev.thumbnail, ...patch } } : prev));
  };

  const captionCards = useMemo(() => {
    if (!pack) return [];
    return [
      { id: 'tiktok', title: 'TikTok', note: 'Short, punchy, built for the first line.', text: pack.captions.tiktok },
      { id: 'instagram', title: 'Instagram', note: 'A little more story, with a save-worthy close.', text: pack.captions.instagram },
      { id: 'youtube', title: 'YouTube', note: 'Title, description and chapters for a Short or upload.', text: pack.captions.youtube },
    ];
  }, [pack]);

  useEffect(() => {
    // Keep keyboard access to the pack when it arrives while this page is hidden.
    if (!active) return;
  }, [active]);

  return (
    <div className="page content-page">
      <section className="page-hero">
        <p className="eyebrow"><span>02</span> Content agent</p>
        <h1>
          One idea in.
          <br />
          <em>A full campaign out.</em>
        </h1>
        <p className="lede">
          Five hooks, a 30-second script with shot directions, captions for TikTok, Instagram and YouTube, hashtags, a seven-day posting plan and a
          thumbnail rendered on canvas. Works with no key. Add a model key only if you want one.
        </p>
        <div className="hero-facts">
          <span><Icon name="lock" size={14} /> Built-in writer needs no key or network</span>
          <span><Icon name="sparkles" size={14} /> Optional OpenAI-compatible model</span>
          <span><Icon name="image" size={14} /> Thumbnail rendered on canvas</span>
        </div>
      </section>

      <div className="content-grid">
        <section className="panel brief-panel content-form" aria-labelledby="content-brief-heading">
          <div className="panel-heading">
            <div>
              <p className="step-label">The brief</p>
              <h2 id="content-brief-heading">What are we selling, saying or showing?</h2>
            </div>
            <span className="agent-chip"><Icon name="sparkles" size={14} /> Content writer</span>
          </div>

          <div className="chip-row">
            {SAMPLE_IDEAS.map((sample, index) => (
              <button key={sample.label} type="button" className="chip" onClick={() => loadSample(index)}>
                {sample.label}
              </button>
            ))}
          </div>

          <label className="field">
            <span>Idea, topic or angle</span>
            <textarea
              rows={3}
              value={idea}
              onChange={(event) => setIdea(event.target.value)}
              placeholder="A quiet luxury lodge on the Namibian coast, or: how to edit a reel on your phone."
              onKeyDown={(event) => {
                if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') void handleGenerate();
              }}
            />
          </label>

          <div className="source-video-block">
            <div className="source-head">
              <span className="source-title">From a video instead <em>optional</em></span>
              {source && (
                <button type="button" className="btn btn-ghost btn-small" onClick={removeSource}>
                  <Icon name="trash" size={14} /> Remove
                </button>
              )}
            </div>
            <input
              ref={sourceInputRef}
              id="content-video-input"
              type="file"
              accept="video/*"
              className="visually-hidden"
              onChange={(event) => {
                const files = event.target.files ? Array.from(event.target.files) : [];
                void handleSourceFile(files);
              }}
            />
            {source ? (
              <div className="source-card">
                <div className="source-thumb">
                  {source.poster ? <img src={source.poster} alt="" /> : <Icon name="film" size={22} />}
                </div>
                <div className="source-meta">
                  <p className="media-name" title={source.name}>{source.name}</p>
                  <p className="media-sub">{formatTime(source.duration, 1)} · {source.width}×{source.height} · {formatBytes(source.size)}</p>
                  <p className="field-note">The pack uses this file’s name, format and poster frame. It does not transcribe speech.</p>
                </div>
              </div>
            ) : (
              <button type="button" className="btn btn-ghost btn-small source-add-btn" onClick={() => sourceInputRef.current?.click()} disabled={sourceAdding}>
                <Icon name={sourceAdding ? 'refresh' : 'upload'} size={15} /> {sourceAdding ? 'Reading video…' : 'Add one video'}
              </button>
            )}
            {sourceError && (
              <div className="notice notice-warn" role="alert">
                <Icon name="alert" size={16} />
                <p>{sourceError}</p>
              </div>
            )}
          </div>

          <div className="field-row">
            <label className="field">
              <span>Audience</span>
              <input
                type="text"
                value={audience}
                onChange={(event) => setAudience(event.target.value)}
                placeholder="Who is this for?"
              />
            </label>
            <label className="field">
              <span>Tone</span>
              <select value={tone} onChange={(event) => setTone(event.target.value as Tone)}>
                {TONE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </label>
          </div>

          <div className="field-row">
            <label className="field">
              <span>Main goal</span>
              <select value={goal} onChange={(event) => setGoal(event.target.value as ContentGoal)}>
                {GOAL_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Call to action <em>optional</em></span>
              <input
                type="text"
                value={cta}
                onChange={(event) => setCta(event.target.value)}
                placeholder="Save this. Message us to book."
              />
            </label>
          </div>

          <div className="writer-box">
            <div className="writer-line">
              <span className={`status-pill ${hasKey ? 'status-on' : ''}`}>
                <Icon name={hasKey ? 'sparkles' : 'lock'} size={13} /> {hasKey ? `AI model: ${model}` : 'Built-in writer'}
              </span>
              <button type="button" className="btn btn-ghost btn-small" onClick={onOpenSettings}>
                <Icon name="settings" size={15} /> API key settings
              </button>
            </div>
            <p className="field-note">
              {hasKey
                ? 'A key is saved in this browser. The Content Agent will call your model directly. If it fails, the built-in writer takes over and says so.'
                : 'No key is saved, so the built-in writer will make the pack from strong templates and rewriting rules. It runs fully on this device.'}
            </p>
          </div>

          {genError && (
            <div className="notice notice-warn" role="alert">
              <Icon name="alert" size={16} />
              <p>{genError}</p>
            </div>
          )}

          <button type="button" className="btn btn-gold btn-large btn-full" onClick={() => void handleGenerate()} disabled={generating}>
            <Icon name={generating ? 'refresh' : 'sparkles'} size={18} className={generating ? 'spin' : ''} />
            {generating ? (hasKey ? `Asking ${model}…` : 'Writing the pack…') : hasKey ? 'Generate with AI model' : 'Generate content pack'}
          </button>
          <p className="field-note center-note">Text generation is instant with the built-in writer. A model call can take a few seconds.</p>
        </section>

        <div className="content-output" ref={packRef}>
          {!pack && (
            <section className="panel empty-pack-panel">
              <div className="empty-plan-art" aria-hidden="true">
                <span className="empty-quote">“</span>
                <span className="empty-line" />
                <span className="empty-line short" />
                <span className="empty-line shorter" />
              </div>
              <p className="step-label">Your pack</p>
              <h2>Five hooks. Three platforms. One plan.</h2>
              <p>Fill the brief or load a sample. The pack will appear here with a canvas thumbnail you can edit and download.</p>
              <ul className="tick-list">
                <li><Icon name="check" size={15} /> Hooks, script beats and a shot list with camera moves.</li>
                <li><Icon name="check" size={15} /> TikTok, Instagram and YouTube captions with hashtags.</li>
                <li><Icon name="check" size={15} /> A seven-day posting plan in Namibia time (CAT).</li>
                <li><Icon name="check" size={15} /> A 1280×720 thumbnail, ready as PNG.</li>
              </ul>
            </section>
          )}

          {pack && (
            <>
              {(genNote || genError) && (
                <div className={`notice ${genError ? 'notice-warn' : 'notice-soft'} pack-note`} role="status">
                  <Icon name={genError ? 'alert' : pack.generator === 'llm' ? 'sparkles' : 'lock'} size={16} />
                  <div>
                    {genError && <p>{genError}</p>}
                    {genNote && <p>{genNote}</p>}
                  </div>
                </div>
              )}

              <section className="panel pack-panel">
                <div className="pack-head">
                  <div>
                    <p className="step-label">Content pack</p>
                    <h2>{pack.title}</h2>
                    <p className="pack-idea">“{pack.idea}”</p>
                    <div className="pack-meta">
                      <span className={`generator-stamp ${pack.generator === 'llm' ? 'is-llm' : ''}`}>
                        <Icon name={pack.generator === 'llm' ? 'sparkles' : 'lock'} size={13} /> {pack.generatorLabel}
                      </span>
                      <span className="pack-time">
                        {new Date(pack.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}
                      </span>
                    </div>
                  </div>
                  <div className="pack-actions">
                    <button type="button" className="btn btn-ghost btn-small" onClick={handleCopyPack}>
                      <Icon name="copy" size={15} /> Copy pack
                    </button>
                    <button type="button" className="btn btn-ghost btn-small" onClick={handleDownloadPack}>
                      <Icon name="download" size={15} /> Download .md
                    </button>
                    <button type="button" className="btn btn-gold btn-small" onClick={handleSendToTextVideo}>
                      <Icon name="film" size={15} /> Send to Text → Video
                    </button>
                  </div>
                </div>

                <div className="pack-section">
                  <div className="pack-section-head">
                    <h3><span className="section-no">01</span> Five hooks</h3>
                    <span className="tiny-label">Use one, test another</span>
                  </div>
                  <ol className="hook-list">
                    {pack.hooks.map((hook, index) => (
                      <li key={`${hook}-${index}`}>
                        <span className="hook-no">{String(index + 1).padStart(2, '0')}</span>
                        <p>{hook}</p>
                      </li>
                    ))}
                  </ol>
                </div>

                <div className="pack-section">
                  <div className="pack-section-head">
                    <h3><span className="section-no">02</span> Script &amp; shot list</h3>
                    <span className="tiny-label">About 30 seconds</span>
                  </div>
                  <div className="script-list">
                    {pack.script.map((beat, index) => (
                      <article className="script-beat" key={`${beat.time}-${index}`}>
                        <div className="beat-time">{beat.time}</div>
                        <div className="beat-body">
                          <p className="beat-label">Voiceover</p>
                          <p className="beat-vo">{beat.voiceover}</p>
                          <p className="beat-label beat-label-shot"><Icon name="camera" size={13} /> Shot</p>
                          <p className="beat-shot">{beat.shot}</p>
                        </div>
                      </article>
                    ))}
                  </div>
                </div>

                <div className="pack-section">
                  <div className="pack-section-head">
                    <h3><span className="section-no">03</span> Platform captions</h3>
                    <span className="tiny-label">Copy each one</span>
                  </div>
                  <div className="caption-card-list">
                    {captionCards.map((card) => (
                      <article className="caption-card" key={card.id}>
                        <div className="caption-card-head">
                          <div>
                            <h4>{card.title}</h4>
                            <p>{card.note}</p>
                          </div>
                          <CopyButton text={card.text} label={`Copy ${card.title}`} notify={notify} />
                        </div>
                        <pre className="caption-text">{card.text}</pre>
                      </article>
                    ))}
                  </div>
                </div>

                <div className="pack-section">
                  <div className="pack-section-head">
                    <h3><span className="section-no">04</span> Hashtags</h3>
                    <span className="tiny-label">{pack.hashtags.length} tags</span>
                  </div>
                  <div className="hashtag-row">
                    {pack.hashtags.map((tag) => (
                      <span className="hashtag" key={tag}>{tag}</span>
                    ))}
                  </div>
                </div>

                <div className="pack-section">
                  <div className="pack-section-head">
                    <h3><span className="section-no">05</span> Seven-day posting plan</h3>
                    <span className="tiny-label">Namibia time · CAT</span>
                  </div>
                  <div className="posting-list">
                    {pack.postingPlan.map((slot, index) => (
                      <article className="posting-row" key={`${slot.day}-${index}`}>
                        <div className="posting-day">
                          <strong>{slot.day}</strong>
                          <span><Icon name="clock" size={13} /> {slot.time}</span>
                        </div>
                        <div className="posting-body">
                          <span className="posting-format">{slot.format}</span>
                          <p>{slot.note}</p>
                        </div>
                      </article>
                    ))}
                  </div>
                </div>

                <div className="pack-section">
                  <div className="pack-section-head">
                    <h3><span className="section-no">06</span> Thumbnail</h3>
                    <span className="tiny-label">1280 × 720 · canvas</span>
                  </div>
                  <div className="thumb-workspace">
                    <div className="thumb-stage">
                      <canvas ref={thumbCanvasRef} className="thumb-canvas" width={1280} height={720} aria-label="Generated thumbnail preview" />
                    </div>
                    <div className="thumb-controls">
                      <label className="field">
                        <span>Headline</span>
                        <input
                          type="text"
                          value={pack.thumbnail.headline}
                          maxLength={64}
                          onChange={(event) => updateThumb({ headline: event.target.value })}
                        />
                      </label>
                      <div className="field-row">
                        <label className="field">
                          <span>Kicker</span>
                          <input
                            type="text"
                            value={pack.thumbnail.kicker}
                            maxLength={40}
                            onChange={(event) => updateThumb({ kicker: event.target.value })}
                          />
                        </label>
                        <label className="field">
                          <span>Style</span>
                          <select
                            value={pack.thumbnail.style}
                            onChange={(event) => updateThumb({ style: event.target.value as ContentPack['thumbnail']['style'] })}
                          >
                            <option value="gold-noir">Gold Noir</option>
                            <option value="bold-block">Bold Block</option>
                            <option value="editorial">Editorial</option>
                          </select>
                        </label>
                      </div>
                      <label className="field">
                        <span>Button text</span>
                        <input
                          type="text"
                          value={pack.thumbnail.cta}
                          maxLength={40}
                          onChange={(event) => updateThumb({ cta: event.target.value })}
                        />
                      </label>
                      <button type="button" className="btn btn-gold btn-full" onClick={handleDownloadThumbnail}>
                        <Icon name="download" size={17} /> Download PNG
                      </button>
                      <p className="field-note">The thumbnail redraws as you type. Changes are saved in this browser with the pack.</p>
                    </div>
                  </div>
                </div>
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
