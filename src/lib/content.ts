import type { ContentGoal, ContentInput, ContentPack, PostingSlot, ScriptBeat, Tone } from '../types';
import { titleCase, uid } from './utils';

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'for', 'with', 'without', 'from', 'into', 'onto', 'about', 'this', 'that',
  'these', 'those', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'to', 'of', 'in', 'on', 'at', 'by', 'as',
  'it', 'its', 'my', 'our', 'your', 'their', 'his', 'her', 'we', 'you', 'they', 'i', 'me', 'how', 'why', 'what',
  'when', 'where', 'who', 'can', 'do', 'does', 'did', 'should', 'would', 'could', 'will', 'not', 'no', 'so', 'if',
  'make', 'making', 'get', 'getting', 'want', 'need', 'new', 'best', 'more', 'most', 'very', 'really', 'just',
]);

const TONE_LABEL: Record<Tone, string> = {
  luxury: 'quiet luxury',
  bold: 'bold and direct',
  friendly: 'warm and friendly',
  cinematic: 'cinematic',
  educational: 'clear and useful',
};

const TONE_KICKER: Record<Tone, string> = {
  luxury: 'QUIET LUXURY',
  bold: 'WATCH THIS',
  friendly: 'YOU HAVE TO SEE THIS',
  cinematic: 'A SHORT FILM',
  educational: 'THE BREAKDOWN',
};

const TONE_CAPTION_LINE: Record<Tone, string> = {
  luxury: 'The details are the whole story. Watch to the end.',
  bold: 'Wait for the last shot. It hits different.',
  friendly: 'Trust me, watch to the end — it is worth it.',
  cinematic: 'Sound on. Lights low. Watch closely.',
  educational: 'Three quick points. The second one is the one most people miss.',
};

interface Idea {
  raw: string;
  clean: string;
  core: string;
  isHowTo: boolean;
  isQuestion: boolean;
  action: string;
  topic: string;
  title: string;
}

function analyzeIdea(idea: string): Idea {
  const raw = idea.replace(/\s+/g, ' ').trim();
  const clean = raw.replace(/[.!?]+$/g, '').trim();
  const isHowTo = /^how\s+(to|do\s+you|do\s+i|can\s+you|can\s+i)\s+/i.test(clean);
  const isQuestion = /\?$/.test(raw) || /^(why|what|how|when|where|who|can|do|does|is|are|should|would|could)\b/i.test(clean);
  let action = '';
  if (isHowTo) {
    action = clean.replace(/^how\s+(to|do\s+you|do\s+i|can\s+you|can\s+i)\s+/i, '').trim();
  }
  const core = isHowTo ? action : clean;
  const topic = core.charAt(0).toLowerCase() + core.slice(1);
  const title = titleCase(core);
  return { raw, clean, core, isHowTo, isQuestion, action, topic, title };
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function buildHooks(idea: Idea, tone: Tone): string[] {
  const p = idea.isHowTo ? idea.action : idea.topic;
  const P = capitalize(p);

  if (idea.isHowTo) {
    const sets: Record<Tone, string[]> = {
      luxury: [
        `The quiet way to ${idea.action}.`,
        `Stop scrolling. This is how you ${idea.action} without the noise.`,
        `A slower, better way to ${idea.action}.`,
        `Watch this once before you ${idea.action} again.`,
        `Save this: ${idea.action} should feel effortless.`,
      ],
      bold: [
        `Stop scrolling. This is how you ${idea.action} without the guesswork.`,
        `You are probably making this mistake when you ${idea.action}.`,
        `3 steps to ${idea.action} — no fluff, no fancy gear.`,
        `Save this before you ${idea.action} again.`,
        `Here is how you ${idea.action} in the time it takes to drink your coffee.`,
      ],
      friendly: [
        `Okay, here is the easiest way to ${idea.action}.`,
        `I wish someone showed me this before I tried to ${idea.action}.`,
        `You can ${idea.action} without the stress. Here is how.`,
        `Save this before you ${idea.action} again.`,
        `Here is how to ${idea.action}, one simple step at a time.`,
      ],
      cinematic: [
        `Every good frame starts before the camera rolls. Here is how to ${idea.action}.`,
        `The secret to ${idea.action}? Slow down and mean it.`,
        `Watch this before you ${idea.action}.`,
        `Three moves to ${idea.action} with a little more soul.`,
        `Save this: ${idea.action} is a craft, not a shortcut.`,
      ],
      educational: [
        `How to ${idea.action}: a clear, three-step breakdown.`,
        `Most people make this mistake when they ${idea.action}.`,
        `Three things I wish I knew before I tried to ${idea.action}.`,
        `Watch this if you want a simple way to ${idea.action}.`,
        `Save this quick guide to ${idea.action}.`,
      ],
    };
    return sets[tone];
  }

  if (idea.isQuestion) {
    const q = idea.clean.replace(/\?+$/, '');
    return [
      `${capitalize(q)}?`,
      `Stop scrolling if you have ever asked: ${q.toLowerCase()}?`,
      `The short answer to "${q.toLowerCase()}" might surprise you.`,
      `Everyone has an opinion on this. Here is what actually worked for me.`,
      `Save this before you ask "${q.toLowerCase()}" again.`,
    ];
  }

  const sets: Record<Tone, string[]> = {
    luxury: [
      `Quiet luxury is not a price tag. It is ${p}.`,
      `Stop scrolling. This is ${p}, shot the way it deserves.`,
      `Nobody talks about the detail behind ${p}. We do.`,
      `Watch this once. Then look at ${p} differently.`,
      `Save this for the next time you think about ${p}.`,
    ],
    bold: [
      `Stop scrolling. You need to see ${p}.`,
      `Everyone talks about ${p}. Almost nobody shows you this.`,
      `The truth about ${p} — in under thirty seconds.`,
      `3 things nobody tells you about ${p}.`,
      `Watch this before you scroll past ${p}.`,
    ],
    friendly: [
      `Okay, you have to see ${p}.`,
      `I did not expect ${p} to turn out like this.`,
      `Here is what I learned about ${p} — the easy way.`,
      `If you love ${p}, this one is for you.`,
      `Save this. You will want to share ${p} later.`,
    ],
    cinematic: [
      `Some things do not need an introduction. ${P} is one of them.`,
      `Golden hour, one camera, and ${p}.`,
      `This is ${p} — before the noise, before the edits.`,
      `Turn the sound on. ${P} deserves it.`,
      `A quiet frame can say more than a loud caption. Here is ${p}.`,
    ],
    educational: [
      `Here is how ${p} actually works.`,
      `Most people get ${p} wrong. Here is the simple fix.`,
      `3 lessons from ${p} that took me too long to learn.`,
      `Watch this if you want a clear answer on ${p}.`,
      `Save this quick breakdown of ${p}.`,
    ],
  };
  return sets[tone];
}

function topicReference(idea: Idea): string {
  if (idea.isHowTo) return `how you ${idea.action}`;
  if (idea.isQuestion) return `the honest answer to "${idea.clean.replace(/\?+$/, '').toLowerCase()}"`;
  return idea.topic;
}

function buildScript(idea: Idea, input: ContentInput, hooks: string[], topicRef: string): ScriptBeat[] {
  const cta = input.cta.trim() || 'Save this for later and follow for more.';
  const goalLine: Record<ContentGoal, string> = {
    awareness: 'The goal is simple: make people remember the feeling first, and the name second.',
    engagement: 'The goal is a conversation: give people something to agree with, or politely argue with.',
    sales: 'The goal is trust: show the result clearly enough that the next step feels obvious.',
  };
  const isHow = idea.isHowTo;
  const isQ = idea.isQuestion;
  const setup = isHow
    ? `Everyone wants to ${idea.action}. Few people talk about the small choices that decide whether it works.`
    : isQ
      ? `It looks like a simple question, but most answers are noise. Let us strip it back to what actually matters.`
      : `Most people only see the finished frame. The real story of ${idea.topic} lives in the details nobody stopped to notice.`;
  const pointOne = isHow
    ? `Start before you touch the tool. Decide what the viewer should feel in the first second, then work backwards.`
    : isQ
      ? `First, separate what is true from what is popular. The popular answer is usually faster; the true one is usually simpler.`
      : input.goal === 'sales'
        ? `Start with the result, not the feature. Show what changes when ${topicRef} is done right.`
        : `Start with the detail only you would notice. That is the part people cannot scroll past.`;
  const pointTwo = isHow
    ? `Next, cut the step everyone else skips: check it in the real world before you call it finished.`
    : isQ
      ? `Second, test it on one real example. A clear example beats ten strong opinions.`
      : input.goal === 'sales'
        ? `Answer the quiet objection before it is asked: time, price or trust. Name it, then show the proof.`
        : input.goal === 'engagement'
          ? `Take a clear side. A point of view gives people something to reply to.`
          : `Make the feeling bigger with one strong choice: light, sound or a single piece of text.`
  ;
  const pointThree = isHow
    ? `Finally, repeat it until it feels easy. Speed comes from a clean process, not from rushing.`
    : input.goal === 'engagement'
      ? `Then leave one small gap: a question, a tip or a hot take. Give people a reason to comment.`
      : input.goal === 'sales'
        ? `Then make the next step tiny and specific: ${cta}`
        : `Then end on one clear idea. Not three. One idea is what people repeat for you.`;

  return [
    {
      time: '0:00 – 0:03',
      voiceover: hooks[0],
      shot: 'Open tight on a texture or detail. Push in slowly. The title lands on the first beat, bold and centred.',
    },
    {
      time: '0:03 – 0:08',
      voiceover: setup,
      shot: input.videoName
        ? `Pull the strongest moving frames from ${input.videoName}. Handheld drift, no zoom yet. Let the scene breathe.`
        : 'Cut to the widest shot you have. Slow orbit left. Keep the first caption to five words or less.',
    },
    {
      time: '0:08 – 0:14',
      voiceover: pointOne,
      shot: 'Cut to a close-up on the beat. Quick push in. Show the detail while the line lands; do not cover the subject with text.',
    },
    {
      time: '0:14 – 0:20',
      voiceover: pointTwo,
      shot: 'Fast whip pan into the next angle. Small gold caption at the bottom. Cut two frames before the movement ends.',
    },
    {
      time: '0:20 – 0:26',
      voiceover: `${pointThree} ${goalLine[input.goal]}`,
      shot: 'Slow pull-out to reveal more of the scene. Let the music open up. Hold one clean frame with no caption.',
    },
    {
      time: '0:26 – 0:30',
      voiceover: `${cta} ${capitalize(toneSignOff(input.tone))}`,
      shot: 'End card: Dion Studios mark, one line of text, then black. Hold the last frame for two seconds. Music resolves.',
    },
  ];
}

function toneSignOff(tone: Tone): string {
  switch (tone) {
    case 'luxury':
      return 'made slowly, in Swakopmund.';
    case 'bold':
      return 'follow for the next cut.';
    case 'friendly':
      return 'see you in the next one.';
    case 'cinematic':
      return 'shot on the coast, cut with care.';
    case 'educational':
    default:
      return 'keep it simple and keep going.';
  }
}

function keywordsFromIdea(idea: Idea): string[] {
  const words = idea.core
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP_WORDS.has(w));
  const unique: string[] = [];
  for (const w of words) {
    if (!unique.includes(w)) unique.push(w);
  }
  return unique.slice(0, 4);
}

function buildHashtags(idea: Idea, tone: Tone, goal: ContentGoal): string[] {
  const tags: string[] = [];
  const add = (tag: string) => {
    const clean = `#${tag.replace(/[^a-zA-Z0-9]/g, '')}`;
    if (clean.length > 2 && !tags.some((t) => t.toLowerCase() === clean.toLowerCase())) tags.push(clean);
  };
  const combined = keywordsFromIdea(idea).map((k) => k.replace(/-/g, ''));
  combined.forEach((k) => {
    if (k.length >= 4) add(k);
  });
  // One or two natural compounds read better than tacking a suffix onto every word.
  if (combined.length >= 2) {
    const join = (a: string, b: string) => `${a}${b}`.replace(/namibian$/, 'namibia');
    const first = join(combined[0], combined[1]);
    if (first.length >= 8 && first.length <= 24) add(first);
    const last = join(combined[combined.length - 2], combined[combined.length - 1]);
    if (last.length >= 8 && last.length <= 24) add(last);
  }
  const toneTags: Record<Tone, string[]> = {
    luxury: ['quietluxury', 'luxurytravel', 'luxurylifestyle', 'slowliving', 'goldenhour'],
    bold: ['reels', 'viralreels', 'watchthis', 'contentcreator'],
    friendly: ['behindthescenes', 'dailyinspo', 'reelsinstagram', 'creatorlife'],
    cinematic: ['cinematic', 'filmmaking', 'shotonlocation', 'shortfilm'],
    educational: ['howto', 'tipsandtricks', 'learnwithme', 'creatortips'],
  };
  toneTags[tone].forEach(add);
  const goalTags: Record<ContentGoal, string[]> = {
    awareness: ['brandstory', 'discover'],
    engagement: ['community', 'letstalk'],
    sales: ['enquirenow', 'supportlocal'],
  };
  goalTags[goal].forEach(add);
  ['Swakopmund', 'Namibia', 'DionStudios'].forEach(add);
  return tags.slice(0, 14);
}

function buildCaptions(idea: Idea, input: ContentInput, hooks: string[], hashtags: string[], cta: string): ContentPack['captions'] {
  const topicRef = topicReference(idea);
  const toneLine = TONE_CAPTION_LINE[input.tone];

  const tiktok = [
    hooks[0],
    '',
    toneLine,
    cta,
    '',
    hashtags.slice(0, 5).join(' '),
  ].join('\n');

  const shortVersion = idea.isQuestion
    ? 'Here is the short version: one clear example is worth more than ten strong opinions.'
    : idea.isHowTo
      ? `Here is the short version of how you ${idea.action}: keep it simple and make every step count.`
      : `Here is the short version: ${topicRef} works when the details pull in the same direction.`;

  const instagram = [
    hooks[1],
    '',
    shortVersion,
    input.tone === 'educational'
      ? '1. Keep the first second clear.\n2. Show one useful thing.\n3. End with one action.'
      : '1. Start with the feeling.\n2. Show the detail nobody else shows.\n3. End with one clear next step.',
    '',
    `${cta}`,
    '',
    hashtags.slice(0, 9).join(' '),
  ].join('\n');

  const ytTitle = `${idea.title} | Dion Studios`.slice(0, 78);
  const ytHashtags = hashtags.slice(0, 3).join(' ');
  const youtube = [
    `TITLE: ${ytTitle}`,
    '',
    `${hooks[2]}`,
    '',
    `In this short film from Dion Studios in Swakopmund, we look at ${topicRef}. ${topicRef.charAt(0).toUpperCase() + topicRef.slice(1)} does not need more noise. It needs a clear idea, a steady frame and a cut that lands on time.`,
    '',
    `Made for: ${input.audience.trim() || 'people who value the details'}.`,
    `Next step: ${cta}`,
    '',
    'CHAPTERS',
    '0:00 The hook',
    '0:03 The idea',
    '0:08 What matters most',
    '0:14 The detail people miss',
    '0:20 The takeaway',
    '0:26 Next step',
    '',
    `${ytHashtags}`,
  ].join('\n');

  return { tiktok, instagram, youtube };
}

function buildPostingPlan(idea: Idea, input: ContentInput, cta: string): PostingSlot[] {
  const topicRef = topicReference(idea);
  const name = titleCase(idea.isHowTo ? idea.action : idea.isQuestion ? idea.clean.replace(/\?+$/, '') : idea.topic);
  const sales = input.goal === 'sales';
  const engage = input.goal === 'engagement';
  return [
    {
      day: 'Day 1',
      time: '18:30 CAT',
      format: 'Main reel · 9:16',
      note: `Post the full cut of "${name}". Pin a comment with the first hook or a question about ${topicRef}.`,
    },
    {
      day: 'Day 2',
      time: '12:15 CAT',
      format: 'Story · 3 frames',
      note: 'Behind the scenes: one raw clip, one caption line, one poll. Ask which frame should open the next cut.',
    },
    {
      day: 'Day 3',
      time: '19:00 CAT',
      format: 'Photo carousel · 4:5',
      note: 'Use three stills from the reel plus the thumbnail. First slide is the hook; last slide carries the call to action.',
    },
    {
      day: 'Day 4',
      time: '18:30 CAT',
      format: 'Alt hook reel · 9:16',
      note: `Re-cut the same footage with a different hook: "${idea.isHowTo ? `Stop doing ${idea.action} the hard way.` : `The truth about ${idea.topic}.`}" Compare saves and watch time.`,
    },
    {
      day: 'Day 5',
      time: '13:00 CAT',
      format: engage ? 'Story question box' : 'Reel · 12 seconds',
      note: engage
        ? `Ask: "What is the one thing you want to know about ${topicRef}?" Turn the best answer into tomorrow's post.`
        : `One useful tip from the script, delivered straight to camera. Close with: ${cta}`,
    },
    {
      day: 'Day 6',
      time: '18:30 CAT',
      format: 'Testimonial or detail shot',
      note: sales
        ? 'Share a client result or a close-up of the work. Be specific about the problem you solved and who it is for.'
        : 'Post one close-up detail with a short story about why it matters. No hard sell.',
    },
    {
      day: 'Day 7',
      time: '17:45 CAT',
      format: 'Recap + CTA · 9:16',
      note: `Best-performing moment from the week, re-cut with a new opening line. End with: ${cta}`,
    },
  ];
}

function buildThumbnail(idea: Idea, input: ContentInput, cta: string): ContentPack['thumbnail'] {
  const style: ContentPack['thumbnail']['style'] =
    input.tone === 'bold' || input.tone === 'educational'
      ? 'bold-block'
      : input.tone === 'friendly'
        ? 'editorial'
        : 'gold-noir';
  let headline = idea.title;
  if (headline.length > 38) headline = `${headline.slice(0, 35).trim()}…`;
  return {
    headline,
    kicker: TONE_KICKER[input.tone],
    style,
    cta: cta.length > 34 ? 'SAVE THIS' : cta.toUpperCase(),
  };
}

function packTitle(idea: Idea): string {
  const base = idea.isHowTo ? `How to ${idea.action}` : idea.isQuestion ? idea.clean.replace(/\?+$/, '') : idea.topic;
  return titleCase(base).slice(0, 64);
}

export function buildBuiltInPack(input: ContentInput): ContentPack {
  const idea = analyzeIdea(input.idea);
  const hooks = buildHooks(idea, input.tone);
  const topicRef = topicReference(idea);
  const cta = input.cta.trim() || 'Save this for later and follow for more.';
  const hashtags = buildHashtags(idea, input.tone, input.goal);
  const script = buildScript(idea, { ...input, cta }, hooks, topicRef);
  const captions = buildCaptions(idea, { ...input, cta }, hooks, hashtags, cta);
  const postingPlan = buildPostingPlan(idea, { ...input, cta }, cta);
  const thumbnail = buildThumbnail(idea, input, cta);
  return {
    id: uid('pack'),
    title: packTitle(idea),
    idea: input.idea,
    generator: 'builtin',
    generatorLabel: 'Built-in writer · no API key needed',
    hooks,
    script,
    captions,
    hashtags,
    postingPlan,
    thumbnail,
    createdAt: new Date().toISOString(),
  };
}

export function packToMarkdown(pack: ContentPack): string {
  const lines: string[] = [];
  lines.push(`# ${pack.title}`);
  lines.push('');
  lines.push(`**Idea:** ${pack.idea}`);
  lines.push(`**Generated by:** ${pack.generatorLabel}`);
  lines.push('');
  lines.push('## 5 hooks');
  pack.hooks.forEach((hook, i) => lines.push(`${i + 1}. ${hook}`));
  lines.push('');
  lines.push('## Script and shot list');
  pack.script.forEach((beat) => {
    lines.push(`### ${beat.time}`);
    lines.push(`**Voiceover:** ${beat.voiceover}`);
    lines.push(`**Shot:** ${beat.shot}`);
    lines.push('');
  });
  lines.push('## Captions');
  lines.push('### TikTok');
  lines.push(pack.captions.tiktok);
  lines.push('');
  lines.push('### Instagram');
  lines.push(pack.captions.instagram);
  lines.push('');
  lines.push('### YouTube');
  lines.push(pack.captions.youtube);
  lines.push('');
  lines.push('## Hashtags');
  lines.push(pack.hashtags.join(' '));
  lines.push('');
  lines.push('## 7-day posting plan (Namibia time, CAT)');
  pack.postingPlan.forEach((slot) => {
    lines.push(`- **${slot.day} · ${slot.time} — ${slot.format}:** ${slot.note}`);
  });
  lines.push('');
  lines.push('## Thumbnail');
  lines.push(`Headline: ${pack.thumbnail.headline}`);
  lines.push(`Kicker: ${pack.thumbnail.kicker}`);
  lines.push(`Style: ${pack.thumbnail.style}`);
  lines.push('');
  lines.push('_Made with DionStudios. Text was written on this device._');
  return lines.join('\n');
}

export function scriptToVoiceover(pack: Pick<ContentPack, 'script'>): string {
  return pack.script.map((beat) => beat.voiceover).join('\n');
}

export const TONE_LABELS = TONE_LABEL;
export const SAMPLE_IDEAS: { label: string; input: ContentInput }[] = [
  {
    label: 'Luxury lodge',
    input: {
      idea: 'a quiet luxury lodge on the Namibian coast',
      audience: 'travellers who want calm, design and good food',
      tone: 'luxury',
      goal: 'awareness',
      cta: 'Save this for your next Namibian escape.',
    },
  },
  {
    label: 'Editing tip',
    input: {
      idea: 'how to edit a reel on your phone without paid apps',
      audience: 'small business owners and creators',
      tone: 'educational',
      goal: 'engagement',
      cta: 'Follow for more phone-only editing tips.',
    },
  },
  {
    label: 'Studio launch',
    input: {
      idea: 'my new short film shot in Swakopmund',
      audience: 'brands and music artists',
      tone: 'cinematic',
      goal: 'sales',
      cta: 'Message Dion Studios to book your next cut.',
    },
  },
];
