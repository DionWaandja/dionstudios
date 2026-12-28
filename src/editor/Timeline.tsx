import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { clamp } from '../lib/utils';
import { clipSpans, transitionName } from './presets';
import type { EditorProject, MediaAsset, SelectedItem } from './types';
import { cachedThumb, loadVideoThumb } from './thumbs';

export type TrimKind = 'clip' | 'audio' | 'text' | 'sticker';
export type MoveKind = 'audio' | 'text' | 'sticker';

interface TimelineProps {
  project: EditorProject;
  media: Map<string, MediaAsset>;
  duration: number;
  time: number;
  playing: boolean;
  pxPerSec: number;
  selected: SelectedItem;
  onSelect: (s: SelectedItem) => void;
  onScrub: (t: number) => void;
  onScrubStart: () => void;
  onZoom: (px: number) => void;
  onReorderClip: (clipId: string, targetIndex: number) => void;
  onTrim: (kind: TrimKind, id: string, edge: 'start' | 'end', deltaSec: number) => void;
  onMove: (kind: MoveKind, id: string, start: number) => void;
  notify: (msg: string) => void;
}

interface DragState {
  kind: 'trim' | 'move' | 'reorder' | 'scrub';
  id: string;
  edge?: 'start' | 'end';
  itemKind?: TrimKind;
  startX: number;
  dx: number;
  lastDelta: number;
}

const MIN_PX = 12;
const MAX_PX = 320;

/** Greedy lanes so overlapping audio / text clips never hide each other. */
function assignLanes(items: { id: string; start: number; end: number }[]): { map: Map<string, number>; count: number } {
  const order = [...items].sort((a, b) => a.start - b.start || a.end - b.end);
  const laneEnds: number[] = [];
  const map = new Map<string, number>();
  for (const it of order) {
    let lane = laneEnds.findIndex((e) => e <= it.start + 0.001);
    if (lane < 0) {
      lane = laneEnds.length;
      laneEnds.push(it.end);
    } else {
      laneEnds[lane] = it.end;
    }
    map.set(it.id, lane);
  }
  return { map, count: Math.max(1, laneEnds.length) };
}

export function Timeline(props: TimelineProps) {
  const { project, media, duration, time, playing, pxPerSec, selected, onSelect, onScrub, onScrubStart, onZoom, notify } = props;
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  const [, bump] = useState(0);
  const [dragVisual, setDragVisual] = useState<{ id: string; dx: number; kind: string } | null>(null);

  const spans = useMemo(() => clipSpans(project.clips), [project.clips]);
  const contentWidth = Math.max(duration * pxPerSec + 180, 320);
  const audioLanes = useMemo(
    () => assignLanes(project.audio.map((a) => ({ id: a.id, start: a.timelineStart, end: a.timelineStart + a.duration }))),
    [project.audio]
  );
  const overlayLanes = useMemo(
    () =>
      assignLanes([
        ...project.texts.map((t) => ({ id: t.id, start: t.timelineStart, end: t.timelineStart + t.duration })),
        ...project.stickers.map((t) => ({ id: t.id, start: t.timelineStart, end: t.timelineStart + t.duration })),
      ]),
    [project.texts, project.stickers]
  );

  /* ---------- Thumbnails ---------- */
  useEffect(() => {
    let alive = true;
    spans.forEach(({ clip }) => {
      if (clip.kind === 'image') return;
      const asset = media.get(clip.mediaId);
      if (!asset || asset.kind !== 'video') return;
      const times = clip.kind === 'freeze' ? [clip.sourceStart] : [0.12, 0.5, 0.88].map((f) => clip.sourceStart + clip.sourceDuration * f);
      times.forEach((t) => {
        const key = `${asset.id}:${t.toFixed(2)}`;
        if (cachedThumb(key)) return;
        void loadVideoThumb(asset, t).then((url) => {
          if (url && alive) bump((n) => n + 1);
        });
      });
    });
    return () => {
      alive = false;
    };
  }, [spans, media]);

  /* ---------- Pinch + wheel zoom (non-passive) ---------- */
  const pinchRef = useRef<{ dist: number; px: number } | null>(null);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
        pinchRef.current = { dist: Math.max(1, d), px: propsRef.current.pxPerSec };
      }
    };
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2 && pinchRef.current) {
        e.preventDefault();
        const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
        const next = clamp((pinchRef.current.px * d) / pinchRef.current.dist, MIN_PX, MAX_PX);
        propsRef.current.onZoom(Math.round(next));
      }
    };
    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) pinchRef.current = null;
    };
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const next = clamp(propsRef.current.pxPerSec * (e.deltaY < 0 ? 1.12 : 0.89), MIN_PX, MAX_PX);
        propsRef.current.onZoom(Math.round(next));
      }
    };
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', onTouchEnd, { passive: true });
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
      el.removeEventListener('wheel', onWheel);
    };
  }, []);

  /* ---------- Auto scroll while playing ---------- */
  useEffect(() => {
    if (!playing) return;
    const el = scrollRef.current;
    if (!el) return;
    const x = time * pxPerSec;
    const left = el.scrollLeft;
    if (x < left + 20 || x > left + el.clientWidth * 0.78) {
      el.scrollLeft = Math.max(0, x - el.clientWidth * 0.3);
    }
  }, [time, playing, pxPerSec]);

  const timeFromClientX = useCallback((clientX: number): number => {
    const rect = contentRef.current?.getBoundingClientRect();
    if (!rect) return 0;
    return clamp((clientX - rect.left) / propsRef.current.pxPerSec, 0, Math.max(0.1, propsRef.current.duration));
  }, []);

  /* ---------- Pointer handlers ---------- */
  const beginDrag = (e: React.PointerEvent, state: Omit<DragState, 'startX' | 'dx' | 'lastDelta'>) => {
    e.stopPropagation();
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = { ...state, startX: e.clientX, dx: 0, lastDelta: 0 };
  };

  const onHandleMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    d.dx = e.clientX - d.startX;
    if (d.kind === 'scrub') {
      propsRef.current.onScrub(timeFromClientX(e.clientX));
      return;
    }
    const deltaSec = d.dx / propsRef.current.pxPerSec;
    const step = deltaSec - d.lastDelta;
    d.lastDelta = deltaSec;
    if (d.kind === 'trim' && d.edge && d.itemKind) {
      propsRef.current.onTrim(d.itemKind, d.id, d.edge, step);
    } else if (d.kind === 'move' && d.itemKind) {
      propsRef.current.onMove(d.itemKind as MoveKind, d.id, step);
    } else if (d.kind === 'reorder') {
      setDragVisual({ id: d.id, dx: d.dx, kind: 'reorder' });
    }
  };

  const onHandleUp = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    dragRef.current = null;
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    if (d.kind === 'reorder') {
      setDragVisual(null);
      const current = propsRef.current;
      const list = current.project.clips;
      const from = list.findIndex((c) => c.id === d.id);
      if (from < 0) return;
      const starts = clipSpans(list);
      const origCenter = (starts[from].start + starts[from].end) / 2 + d.dx / current.pxPerSec;
      // A plain tap (almost no drag) must never reorder. The dragged clip must pass
      // closer to another clip's centre than to its own centre.
      let best = from;
      let bestDist = Math.abs(d.dx) / current.pxPerSec;
      starts.forEach((s, i) => {
        if (i === from) return;
        const c = (s.start + s.end) / 2;
        const dist = Math.abs(c - origCenter);
        if (dist < bestDist) {
          bestDist = dist;
          best = i;
        }
      });
      if (best !== from) {
        current.onReorderClip(d.id, best);
        notify('Clip moved.');
      }
    }
  };

  /* ---------- Ruler ticks ---------- */
  const tickStep = pxPerSec >= 120 ? 0.5 : pxPerSec >= 60 ? 1 : pxPerSec >= 30 ? 2 : pxPerSec >= 16 ? 5 : 10;
  const ticks: number[] = [];
  for (let t = 0; t <= Math.max(duration, 1) + tickStep; t += tickStep) {
    if (t * pxPerSec > contentWidth + 40) break;
    ticks.push(Math.round(t * 100) / 100);
  }

  const selectAnd = (s: SelectedItem) => (e: React.PointerEvent | React.MouseEvent) => {
    e.stopPropagation();
    onSelect(s);
  };

  const isSelected = (type: string, id: string) => Boolean(selected && selected.type === type && 'id' in selected && selected.id === id);

  const handleContentPointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('.tl-clip, .tl-handle, .tl-cut-badge')) return;
    onSelect(null);
  };

  const zoomFit = () => {
    const el = scrollRef.current;
    if (!el) return;
    const w = el.clientWidth - 24;
    onZoom(clamp(Math.floor(w / Math.max(1, duration || 1)), MIN_PX, MAX_PX));
  };

  return (
    <section className="ed-timeline" aria-label="Timeline">
      <div className="tl-head">
        <span className="tl-title">Timeline</span>
        <span className="tl-hint">Drag clips to move · drag edges to trim · pinch to zoom</span>
        <div className="tl-zoom">
          <button type="button" className="tl-zbtn" onClick={() => onZoom(clamp(Math.round(pxPerSec / 1.3), MIN_PX, MAX_PX))} aria-label="Zoom out timeline">
            −
          </button>
          <span className="tl-zval">{Math.round(pxPerSec)} px/s</span>
          <button type="button" className="tl-zbtn" onClick={() => onZoom(clamp(Math.round(pxPerSec * 1.3), MIN_PX, MAX_PX))} aria-label="Zoom in timeline">
            +
          </button>
          <button type="button" className="tl-zfit" onClick={zoomFit}>
            Fit
          </button>
        </div>
      </div>

      <div className="tl-scroll" ref={scrollRef}>
        <div className="tl-content" ref={contentRef} style={{ width: contentWidth }} onPointerDown={handleContentPointerDown}>
          {/* ruler */}
          <div
            className="tl-ruler"
            onPointerDown={(e) => {
              if ((e.target as HTMLElement).closest('.tl-clip, .tl-handle, .tl-cut-badge')) return;
              onScrubStart();
              beginDrag(e, { kind: 'scrub', id: 'ruler', itemKind: 'clip' });
              onScrub(timeFromClientX(e.clientX));
            }}
            onPointerMove={onHandleMove}
            onPointerUp={onHandleUp}
            onPointerCancel={onHandleUp}
          >
            {ticks.map((t) => (
              <span key={t} className="tl-tick" style={{ left: t * pxPerSec }}>
                {t % 1 === 0 ? `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}` : `${t}s`}
              </span>
            ))}
          </div>

          {/* video track */}
          <div className="tl-row tl-row-video">
            <span className="tl-row-tag">Video</span>
            {spans.length === 0 && <span className="tl-empty">Add a video or photo from the Media tool.</span>}
            {spans.map(({ clip, start, end }) => {
              const asset = media.get(clip.mediaId);
              const w = Math.max(8, (end - start) * pxPerSec);
              const selectedClip = isSelected('clip', clip.id);
              const dragging = dragVisual?.id === clip.id ? dragVisual.dx : 0;
              const speedLabel =
                clip.kind === 'video'
                  ? clip.speed !== 1
                    ? `${clip.speed}x${clip.interpolate && clip.speed < 1 ? ' blended' : ''}`
                    : clip.ramp !== 'none'
                      ? 'ramp'
                      : ''
                  : '';
              const thumbs: string[] = [];
              if (asset?.kind === 'image') thumbs.push(asset.url);
              else if (asset && clip.kind !== 'image') {
                const times = clip.kind === 'freeze' ? [clip.sourceStart] : [0.12, 0.5, 0.88].map((f) => clip.sourceStart + clip.sourceDuration * f);
                times.forEach((t) => {
                  const u = cachedThumb(`${asset.id}:${t.toFixed(2)}`);
                  if (u) thumbs.push(u);
                });
              }
              return (
                <div
                  key={clip.id}
                  className={`tl-clip tl-vclip ${selectedClip ? 'is-selected' : ''} ${clip.kind === 'image' ? 'is-image' : ''} ${clip.kind === 'freeze' ? 'is-freeze' : ''}`}
                  style={{ left: start * pxPerSec, width: w, transform: dragging ? `translateX(${dragging}px)` : undefined }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    onSelect({ type: 'clip', id: clip.id });
                    beginDrag(e, { kind: 'reorder', id: clip.id, itemKind: 'clip' });
                  }}
                  onPointerMove={onHandleMove}
                  onPointerUp={onHandleUp}
                  onPointerCancel={onHandleUp}
                  role="button"
                  tabIndex={0}
                  aria-label={`Clip ${clip.name}, ${clip.duration.toFixed(1)} seconds${selectedClip ? ', selected' : ''}`}
                >
                  <div className="tl-thumbs">
                    {thumbs.length ? (
                      thumbs.map((u, i) => <span key={i} className="tl-thumb" style={{ backgroundImage: `url(${u})` }} />)
                    ) : (
                      <span className="tl-thumb tl-thumb-empty" />
                    )}
                  </div>
                  <div className="tl-clip-meta">
                    <span className="tl-clip-name">{clip.name}</span>
                    {speedLabel && <span className="tl-badge">{speedLabel}</span>}
                    {clip.reverse && <span className="tl-badge">rev</span>}
                    {clip.muted && clip.kind === 'video' && <span className="tl-badge">muted</span>}
                    {clip.filter !== 'none' && <span className="tl-badge">filter</span>}
                    {clip.kind === 'freeze' && <span className="tl-badge">freeze</span>}
                    {clip.motion !== 'none' && <span className="tl-badge">fx</span>}
                  </div>
                  {selectedClip && (
                    <>
                      <button
                        type="button"
                        className="tl-handle tl-handle-l"
                        aria-label="Trim clip start"
                        onPointerDown={(e) => beginDrag(e, { kind: 'trim', id: clip.id, edge: 'start', itemKind: 'clip' })}
                        onPointerMove={onHandleMove}
                        onPointerUp={onHandleUp}
                        onPointerCancel={onHandleUp}
                      >
                        <i />
                      </button>
                      <button
                        type="button"
                        className="tl-handle tl-handle-r"
                        aria-label="Trim clip end"
                        onPointerDown={(e) => beginDrag(e, { kind: 'trim', id: clip.id, edge: 'end', itemKind: 'clip' })}
                        onPointerMove={onHandleMove}
                        onPointerUp={onHandleUp}
                        onPointerCancel={onHandleUp}
                      >
                        <i />
                      </button>
                    </>
                  )}
                </div>
              );
            })}
            {spans.map(({ clip, index, end }) => {
              if (index >= spans.length - 1) return null;
              const tr = clip.transitionOut;
              const has = tr && tr.type !== 'none';
              const sel = selected?.type === 'cut' && selected.clipId === clip.id;
              return (
                <button
                  key={`cut-${clip.id}`}
                  type="button"
                  className={`tl-cut-badge ${has ? 'is-on' : ''} ${sel ? 'is-selected' : ''}`}
                  style={{ left: end * pxPerSec - 11 }}
                  title={has ? `Cut: ${transitionName(tr.type)} · ${tr.duration.toFixed(1)}s` : 'Select this cut to add a transition'}
                  aria-label={has ? `Cut with ${transitionName(tr.type)}` : 'Cut. Open transitions for this cut.'}
                  onPointerDown={selectAnd({ type: 'cut', clipId: clip.id })}
                >
                  {has ? '✦' : '+'}
                </button>
              );
            })}
          </div>

          {/* text + overlay track */}
          <div className="tl-row tl-row-text" style={{ height: 8 + overlayLanes.count * 32 }}>
            <span className="tl-row-tag">Text</span>
            {project.texts.length === 0 && project.stickers.length === 0 && (
              <span className="tl-empty">Titles, captions and stickers show here.</span>
            )}
            {project.texts.map((tx) => {
              const w = Math.max(24, tx.duration * pxPerSec);
              const sel = isSelected('text', tx.id);
              return (
                <div
                  key={tx.id}
                  className={`tl-clip tl-tclip ${sel ? 'is-selected' : ''}`}
                  style={{ left: tx.timelineStart * pxPerSec, width: w, top: 5 + (overlayLanes.map.get(tx.id) ?? 0) * 32 }}
                  onPointerDown={(e) => {
                    onSelect({ type: 'text', id: tx.id });
                    beginDrag(e, { kind: 'move', id: tx.id, itemKind: 'text' });
                  }}
                  onPointerMove={onHandleMove}
                  onPointerUp={onHandleUp}
                  onPointerCancel={onHandleUp}
                  role="button"
                  tabIndex={0}
                  aria-label={`Text clip: ${tx.text}`}
                >
                  <span className="tl-tclip-label">T · {tx.text || 'Empty text'}</span>
                  {sel && (
                    <>
                      <button
                        type="button"
                        className="tl-handle tl-handle-l"
                        aria-label="Trim text start"
                        onPointerDown={(e) => beginDrag(e, { kind: 'trim', id: tx.id, edge: 'start', itemKind: 'text' })}
                        onPointerMove={onHandleMove}
                        onPointerUp={onHandleUp}
                        onPointerCancel={onHandleUp}
                      >
                        <i />
                      </button>
                      <button
                        type="button"
                        className="tl-handle tl-handle-r"
                        aria-label="Trim text end"
                        onPointerDown={(e) => beginDrag(e, { kind: 'trim', id: tx.id, edge: 'end', itemKind: 'text' })}
                        onPointerMove={onHandleMove}
                        onPointerUp={onHandleUp}
                        onPointerCancel={onHandleUp}
                      >
                        <i />
                      </button>
                    </>
                  )}
                </div>
              );
            })}
            {project.stickers.map((st) => {
              const w = Math.max(22, st.duration * pxPerSec);
              const sel = isSelected('sticker', st.id);
              return (
                <div
                  key={st.id}
                  className={`tl-clip tl-sclip ${sel ? 'is-selected' : ''}`}
                  style={{ left: st.timelineStart * pxPerSec, width: w, top: 5 + (overlayLanes.map.get(st.id) ?? 0) * 32 }}
                  onPointerDown={(e) => {
                    onSelect({ type: 'sticker', id: st.id });
                    beginDrag(e, { kind: 'move', id: st.id, itemKind: 'sticker' });
                  }}
                  onPointerMove={onHandleMove}
                  onPointerUp={onHandleUp}
                  onPointerCancel={onHandleUp}
                  role="button"
                  tabIndex={0}
                  aria-label={`Sticker clip: ${st.value}`}
                >
                  <span className="tl-sclip-label">{st.kind === 'emoji' ? st.value : '◆'}</span>
                  {sel && (
                    <>
                      <button
                        type="button"
                        className="tl-handle tl-handle-l"
                        aria-label="Trim sticker start"
                        onPointerDown={(e) => beginDrag(e, { kind: 'trim', id: st.id, edge: 'start', itemKind: 'sticker' })}
                        onPointerMove={onHandleMove}
                        onPointerUp={onHandleUp}
                        onPointerCancel={onHandleUp}
                      >
                        <i />
                      </button>
                      <button
                        type="button"
                        className="tl-handle tl-handle-r"
                        aria-label="Trim sticker end"
                        onPointerDown={(e) => beginDrag(e, { kind: 'trim', id: st.id, edge: 'end', itemKind: 'sticker' })}
                        onPointerMove={onHandleMove}
                        onPointerUp={onHandleUp}
                        onPointerCancel={onHandleUp}
                      >
                        <i />
                      </button>
                    </>
                  )}
                </div>
              );
            })}
          </div>

          {/* audio track */}
          <div className="tl-row tl-row-audio" style={{ height: 8 + audioLanes.count * 38 }}>
            <span className="tl-row-tag">Audio</span>
            {project.audio.length === 0 && (
              <span className="tl-empty">Music, voice-over and transition sounds show here.</span>
            )}
            {project.audio.map((ac) => {
              const w = Math.max(18, ac.duration * pxPerSec);
              const sel = isSelected('audio', ac.id);
              const bars = 26;
              const wave: number[] = [];
              for (let i = 0; i < bars; i += 1) {
                const idx = Math.floor((i / bars) * ac.waveform.length);
                wave.push(ac.waveform[idx] ?? 0.2);
              }
              return (
                <div
                  key={ac.id}
                  className={`tl-clip tl-aclip tl-audio-${ac.source} ${sel ? 'is-selected' : ''}`}
                  style={{ left: ac.timelineStart * pxPerSec, width: w, top: 5 + (audioLanes.map.get(ac.id) ?? 0) * 38 }}
                  onPointerDown={(e) => {
                    onSelect({ type: 'audio', id: ac.id });
                    beginDrag(e, { kind: 'move', id: ac.id, itemKind: 'audio' });
                  }}
                  onPointerMove={onHandleMove}
                  onPointerUp={onHandleUp}
                  onPointerCancel={onHandleUp}
                  role="button"
                  tabIndex={0}
                  aria-label={`Audio clip: ${ac.name}`}
                >
                  <div className="tl-wave" aria-hidden="true">
                    {wave.map((v, i) => (
                      <span key={i} style={{ height: `${Math.max(8, Math.min(100, v * 100))}%` }} />
                    ))}
                  </div>
                  <span className="tl-aclip-label">
                    {ac.source === 'sfx' ? '♪ ' : ac.source === 'music' ? '♫ ' : '🎙 '}
                    {ac.name}
                  </span>
                  {sel && (
                    <>
                      <button
                        type="button"
                        className="tl-handle tl-handle-l"
                        aria-label="Trim audio start"
                        onPointerDown={(e) => beginDrag(e, { kind: 'trim', id: ac.id, edge: 'start', itemKind: 'audio' })}
                        onPointerMove={onHandleMove}
                        onPointerUp={onHandleUp}
                        onPointerCancel={onHandleUp}
                      >
                        <i />
                      </button>
                      <button
                        type="button"
                        className="tl-handle tl-handle-r"
                        aria-label="Trim audio end"
                        onPointerDown={(e) => beginDrag(e, { kind: 'trim', id: ac.id, edge: 'end', itemKind: 'audio' })}
                        onPointerMove={onHandleMove}
                        onPointerUp={onHandleUp}
                        onPointerCancel={onHandleUp}
                      >
                        <i />
                      </button>
                    </>
                  )}
                </div>
              );
            })}
          </div>

          {/* playhead */}
          <div className="tl-playhead" style={{ left: time * pxPerSec }} aria-hidden="true">
            <span className="tl-playhead-cap" />
          </div>
        </div>
      </div>
    </section>
  );
}

export { MIN_PX, MAX_PX };
