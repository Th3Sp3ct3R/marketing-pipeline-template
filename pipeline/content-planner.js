// pipeline/content-planner.js
// Content planning brain for the daily marketing pipeline.
// Reads the 30-day calendar, templates, and learnings to produce a content brief.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const ROOT = resolve(__dirname, '..');

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------
const PATHS = {
  calendar:         resolve(ROOT, 'docs/content-calendar.md'),
  learnings:        resolve(ROOT, 'data/learnings.json'),
  carouselHooks:    resolve(ROOT, 'templates/carousel-hooks.json'),
  reelConcepts:     resolve(ROOT, 'templates/reel-concepts.json'),
  storyTemplates:   resolve(ROOT, 'templates/story-templates.json'),
  captionFrameworks: resolve(ROOT, 'templates/caption-frameworks.json'),
  contentQueue:     resolve(ROOT, 'data/content-queue.json'),
};

// ---------------------------------------------------------------------------
// Format rotation  (approx 40% carousel, 25% reel, 20% story, 15% single)
// Mon=0 … Sun=6  (JS getDay: 0=Sun … 6=Sat → we remap below)
// Mon/Thu → carousel, Tue → reel, Wed → story, Fri → single, Sat → carousel, Sun → story
// ---------------------------------------------------------------------------
const DAY_FORMAT_MAP = {
  1: 'carousel',  // Monday
  2: 'reel',      // Tuesday
  3: 'story',     // Wednesday
  4: 'carousel',  // Thursday
  5: 'single',    // Friday
  6: 'carousel',  // Saturday
  0: 'story',     // Sunday
};

// Fallback: use day-of-month modulo to pick a deterministic format when
// we want variety beyond the weekly map (e.g. multiple items in one run).
const FORMAT_ROTATION = ['carousel', 'carousel', 'reel', 'carousel', 'story', 'reel', 'single', 'carousel', 'story', 'single'];

function pickFormat(date) {
  const dow = date.getDay(); // 0=Sun … 6=Sat
  return DAY_FORMAT_MAP[dow] ?? FORMAT_ROTATION[date.getDate() % FORMAT_ROTATION.length];
}

// ---------------------------------------------------------------------------
// Content pillar rotation — 70% thought leadership / 30% product
//   Educational 35%, Social Proof 25%, Product Demo 20%, BTS 10%, Community 10%
// ---------------------------------------------------------------------------
const PILLAR_POOL = [
  'educational', 'educational', 'educational', 'educational', 'educational',
  'educational', 'educational',                                 // 35%
  'social_proof', 'social_proof', 'social_proof', 'social_proof', 'social_proof', // 25%
  'product_demo', 'product_demo', 'product_demo', 'product_demo', // 20%
  'bts', 'bts',                                                 // 10%
  'community', 'community',                                     // 10%
];

function pickPillar(dayOfMonth) {
  return PILLAR_POOL[dayOfMonth % PILLAR_POOL.length];
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function readJSON(path) {
  const raw = await readFile(path, 'utf-8');
  return JSON.parse(raw);
}

function deterministicPick(arr, seed) {
  if (!arr || arr.length === 0) return null;
  return arr[seed % arr.length];
}

function today() {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return { date: `${yyyy}-${mm}-${dd}`, now, dayOfMonth: now.getDate(), dow: now.getDay() };
}

// ---------------------------------------------------------------------------
// Calendar parser — extracts the entry for a given day number
// ---------------------------------------------------------------------------

function parseCalendarDay(calendarMd, dayNum) {
  // Match "### Day {dayNum}" block until next "### Day" or "## " heading or "---" separator
  // Do NOT use 'm' flag — we need $ to match end of string, not end of line
  const pattern = new RegExp(
    `### Day ${dayNum}\\b[^\\n]*\\n([\\s\\S]*?)(?=\\n### Day \\d|\\n## |\\n---\\n)`,
  );
  const match = calendarMd.match(pattern);
  if (!match) return null;

  const block = match[0];

  // Extract pillar
  const pillarMatch = block.match(/\*\*Pillar:\*\*\s*(.+)/);
  const rawPillar = pillarMatch ? pillarMatch[1].trim() : '';

  // Normalise pillar to our enum
  const pillarMap = {
    'educational': 'educational',
    'social proof': 'social_proof',
    'agent demo': 'product_demo',
    'product demo': 'product_demo',
    'behind-the-scenes': 'bts',
    'bts': 'bts',
    'behind-the-scenes / community': 'bts',
    'community': 'community',
    'community / bts': 'community',
    'bts / community': 'bts',
  };
  const pillar = pillarMap[rawPillar.toLowerCase()] || 'educational';

  // Extract format from the day header (needed before topic fallback logic)
  const fmtMatch = block.match(/Day \d+\s*\([^)]+\)\s*--\s*(\w[\w\s]*)/i);
  let format = 'carousel';
  if (fmtMatch) {
    const f = fmtMatch[1].trim().toLowerCase();
    if (f.includes('reel')) format = 'reel';
    else if (f.includes('stories') || f.includes('story')) format = 'story';
    else if (f.includes('single')) format = 'single';
    else if (f.includes('carousel')) format = 'carousel';
  }

  // Extract topic — strip surrounding quotes of any kind
  const topicLine = block.split('\n').find((l) => l.includes('**Topic:**'));
  let topic = '';
  if (topicLine) {
    topic = topicLine
      .replace(/.*\*\*Topic:\*\*\s*/, '')
      .replace(/^[""\u201c\u201d]+/, '')
      .replace(/[""\u201c\u201d]+$/, '')
      .trim();
  }

  // For stories-only days, extract content plan items as a topic summary
  if (!topic && format === 'story') {
    const contentPlanMatch = block.match(/\*\*Content Plan[^:]*:\*\*\s*\n([\s\S]*?)(?=\n- \*\*|\n###|$)/);
    if (contentPlanMatch) {
      const planItems = [];
      const itemRegex = /^\s*\d+\.\s+(.+)/gm;
      let m;
      while ((m = itemRegex.exec(contentPlanMatch[1])) !== null) {
        planItems.push(m[1].trim().replace(/[""\u201c\u201d]/g, ''));
      }
      if (planItems.length > 0) {
        topic = `Stories Day: ${planItems[0]}`;
      }
    }
  }

  // Extract slides if present
  const slides = [];
  const slidesSection = block.match(/\*\*Slides?:\*\*\s*\n([\s\S]*?)(?=\n- \*\*|\n###|$)/);
  if (slidesSection) {
    const slideRegex = /^\s*\d+\.\s+(.+)/gm;
    let m;
    while ((m = slideRegex.exec(slidesSection[1])) !== null) {
      // Clean up markdown formatting from slide text
      slides.push(m[1].trim().replace(/^[""]|[""]$/g, ''));
    }
  }

  // Extract hashtags
  const hashtagMatch = block.match(/\*\*Hashtags?:\*\*\s*(.+)/);
  const hashtags = hashtagMatch
    ? hashtagMatch[1].match(/#\w+/g) || []
    : [];

  // Extract hook — strip surrounding quotes of any kind
  const hookLine = block.split('\n').find((l) => /\*\*Hook/.test(l));
  let hook = '';
  if (hookLine) {
    hook = hookLine
      .replace(/.*\*\*Hook[^:]*:\*\*\s*/, '')
      .replace(/^[""\u201c\u201d]+/, '')
      .replace(/[""\u201c\u201d]+$/, '')
      .trim();
  }

  return { dayNum, format, pillar, topic, slides, hashtags, hook };
}

// ---------------------------------------------------------------------------
// Adjust pillar based on learnings — boost what's performing best
// ---------------------------------------------------------------------------

function adjustPillarFromLearnings(defaultPillar, learnings, dayOfMonth) {
  const perf = learnings?.contentPillarPerformance;
  if (!perf) return defaultPillar;

  // Find pillar with best avg engagement that has data
  let best = null;
  let bestEng = -1;
  for (const [key, val] of Object.entries(perf)) {
    if (val.avgEngagement != null && val.postCount > 0 && val.avgEngagement > bestEng) {
      best = key;
      bestEng = val.avgEngagement;
    }
  }

  // If we have a clear winner and it's not already the default, swap 30% of the time
  if (best && best !== defaultPillar && (dayOfMonth % 3 === 0)) {
    return best;
  }
  return defaultPillar;
}

function adjustFormatFromLearnings(defaultFormat, learnings, dayOfMonth) {
  const perf = learnings?.formatPerformance;
  if (!perf) return defaultFormat;

  let best = null;
  let bestEng = -1;
  for (const [key, val] of Object.entries(perf)) {
    if (val.avgEngagement != null && val.postCount > 0 && val.avgEngagement > bestEng) {
      best = key;
      bestEng = val.avgEngagement;
    }
  }

  // Boost best format on every 5th day
  if (best && best !== defaultFormat && (dayOfMonth % 5 === 0)) {
    return best;
  }
  return defaultFormat;
}

// ---------------------------------------------------------------------------
// Template selectors
// ---------------------------------------------------------------------------

function selectHookTemplate(pillar, format, carouselHooks, seed) {
  // carouselHooks has keys: education, product, social_proof with arrays
  const pillarToHookKey = {
    educational: 'education',
    social_proof: 'social_proof',
    product_demo: 'product',
    bts: 'education',
    community: 'social_proof',
  };
  const key = pillarToHookKey[pillar] || 'education';
  const hooks = carouselHooks[key];
  if (!hooks || hooks.length === 0) return 'Start with a bold claim your audience can not ignore';
  return deterministicPick(hooks, seed);
}

function selectCaptionFramework(pillar) {
  const map = {
    educational: 'education',
    social_proof: 'social_proof',
    product_demo: 'product',
    bts: 'bts',
    community: 'community',
  };
  return map[pillar] || 'education';
}

function selectReelConcept(reelConcepts, seed) {
  const formats = Object.keys(reelConcepts.formats || {});
  const key = deterministicPick(formats, seed);
  return reelConcepts.formats[key] || null;
}

function selectStoryTemplate(storyTemplates, seed) {
  const types = Object.keys(storyTemplates.types || {});
  const key = deterministicPick(types, seed);
  return storyTemplates.types[key] || null;
}

// ---------------------------------------------------------------------------
// Hashtag & keyword generation
// ---------------------------------------------------------------------------

function generateHashtags(pillar, calendarHashtags, captionFrameworks, seed) {
  const strat = captionFrameworks?.hashtag_strategy;
  if (!strat) return calendarHashtags.length > 0 ? calendarHashtags : ['#InstaGrowth', '#InstagramGrowth'];

  const branded = strat.branded || [];
  const niche = strat.niche || [];
  const broad = strat.broad || [];

  // Start with calendar-provided tags if available
  if (calendarHashtags.length >= 3) return calendarHashtags;

  // Otherwise build a set: 2 broad + 2 niche + 1-2 branded
  const tags = new Set();
  tags.add(deterministicPick(broad, seed));
  tags.add(deterministicPick(broad, seed + 1));
  tags.add(deterministicPick(niche, seed));
  tags.add(deterministicPick(niche, seed + 2));
  tags.add(deterministicPick(branded, seed));
  if (branded.length > 1) tags.add(deterministicPick(branded, seed + 1));

  return [...tags].filter(Boolean);
}

function generateKeywords(pillar, captionFrameworks, seed) {
  const strat = captionFrameworks?.keyword_strategy;
  if (!strat) return ['Instagram growth', 'AI agents'];

  const primary = strat.primary_keywords || [];
  const secondary = strat.secondary_keywords || [];

  return [
    deterministicPick(primary, seed),
    deterministicPick(primary, seed + 1),
    deterministicPick(secondary, seed),
  ].filter(Boolean);
}

// ---------------------------------------------------------------------------
// Visual direction
// ---------------------------------------------------------------------------

function generateVisualDirection(format, pillar) {
  const base = 'Dark background with purple/neon green accents. @itsthegrowthgod branding.';
  const formatVibes = {
    carousel: 'Swipeable slide deck. Bold headline per slide. Data callouts in neon green. Clean sans-serif type.',
    reel: 'Vertical video, fast cuts, text overlay with motion. Pixel 7a device footage where relevant.',
    story: '1080x1920 branded frames. Interactive stickers. Casual but on-brand aesthetic.',
    single: 'Single high-impact graphic. Large statement text. Stat-bomb or hot-take style.',
  };
  const pillarVibes = {
    educational: 'Authoritative, clean infographic style. Numbered lists.',
    social_proof: 'Screenshots, data overlays, before/after comparisons. Trust-building.',
    product_demo: 'Screen recordings, agent dashboard UI, real device footage. Tech-forward.',
    bts: 'Raw, authentic, slightly less polished. Real workspace / device farm photos.',
    community: 'Conversational, meme-adjacent, bold opinion text. Community feel.',
  };
  return `${base} ${formatVibes[format] || ''} ${pillarVibes[pillar] || ''}`.trim();
}

// ---------------------------------------------------------------------------
// Slide arc generator for carousels
// ---------------------------------------------------------------------------

function generateSlideArc(calendarSlides, carouselHooks, topic, pillar, seed) {
  // If the calendar already has slides, use them
  if (calendarSlides && calendarSlides.length >= 3) {
    return calendarSlides;
  }

  // Otherwise generate from the carousel-hooks slide_arc template
  const arcTemplate = carouselHooks?.slide_arc;
  if (!arcTemplate) {
    return [
      `Hook: ${topic}`,
      'Problem your audience faces right now',
      'Why the common approach fails',
      'The InstaGrowth framework / solution',
      'Proof point: real data or case study',
      'CTA: Save this + follow @itsthegrowthgod',
    ];
  }

  return Object.values(arcTemplate).map((desc) => {
    // Personalise the template descriptions
    return desc
      .replace('bold claim or question', topic || 'bold claim about Instagram growth')
      .replace('your audience', 'your ideal followers');
  });
}

// ---------------------------------------------------------------------------
// Main planning function
// ---------------------------------------------------------------------------

export async function planContent(targetDate) {
  const { date, now, dayOfMonth, dow } = targetDate
    ? (() => {
        // Parse YYYY-MM-DD without timezone shift by using explicit components
        const [yyyy, mm, dd] = targetDate.split('-').map(Number);
        const d = new Date(yyyy, mm - 1, dd); // local midnight
        return {
          date: `${String(yyyy).padStart(4, '0')}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`,
          now: d,
          dayOfMonth: dd,
          dow: d.getDay(),
        };
      })()
    : today();

  console.log(`\n[content-planner] Planning content for ${date}`);
  console.log(`[content-planner] Day of month: ${dayOfMonth} | Day of week: ${['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][dow]}`);

  // ------ Load all data sources ------
  console.log('[content-planner] Loading data sources...');

  const [calendarMd, learnings, carouselHooks, reelConcepts, storyTemplates, captionFrameworks] =
    await Promise.all([
      readFile(PATHS.calendar, 'utf-8').catch(() => { console.warn('[content-planner] WARN: content-calendar.md not found, using defaults'); return ''; }),
      readJSON(PATHS.learnings).catch(() => { console.warn('[content-planner] WARN: learnings.json not found, using defaults'); return {}; }),
      readJSON(PATHS.carouselHooks).catch(() => { console.warn('[content-planner] WARN: carousel-hooks.json not found'); return {}; }),
      readJSON(PATHS.reelConcepts).catch(() => { console.warn('[content-planner] WARN: reel-concepts.json not found'); return {}; }),
      readJSON(PATHS.storyTemplates).catch(() => { console.warn('[content-planner] WARN: story-templates.json not found'); return {}; }),
      readJSON(PATHS.captionFrameworks).catch(() => { console.warn('[content-planner] WARN: caption-frameworks.json not found'); return {}; }),
    ]);

  console.log('[content-planner] All data sources loaded');

  // ------ Parse calendar for today's day ------
  // The calendar runs Day 1-30. Map the current date to a day number.
  // If we are in the calendar month, dayOfMonth is the day number.
  // Wrap around if past 30.
  const calendarDayNum = ((dayOfMonth - 1) % 30) + 1;
  console.log(`[content-planner] Looking up calendar Day ${calendarDayNum}...`);

  const calendarEntry = parseCalendarDay(calendarMd, calendarDayNum);
  if (calendarEntry) {
    console.log(`[content-planner] Found calendar entry: "${calendarEntry.topic}" (${calendarEntry.format}, ${calendarEntry.pillar})`);
  } else {
    console.log('[content-planner] No calendar entry found for this day — generating from rotation');
  }

  // ------ Determine format ------
  let format = calendarEntry?.format || pickFormat(now);
  console.log(`[content-planner] Base format: ${format}`);

  format = adjustFormatFromLearnings(format, learnings, dayOfMonth);
  console.log(`[content-planner] Format after learnings adjustment: ${format}`);

  // ------ Determine pillar ------
  let pillar = calendarEntry?.pillar || pickPillar(dayOfMonth);
  console.log(`[content-planner] Base pillar: ${pillar}`);

  pillar = adjustPillarFromLearnings(pillar, learnings, dayOfMonth);
  console.log(`[content-planner] Pillar after learnings adjustment: ${pillar}`);

  // ------ Topic ------
  const topic = calendarEntry?.topic || generateFallbackTopic(format, pillar, dayOfMonth);
  console.log(`[content-planner] Topic: "${topic}"`);

  // ------ Seed for deterministic picks ------
  const seed = dayOfMonth * 7 + dow;

  // ------ Hook template ------
  let hookTemplate = calendarEntry?.hook || '';
  if (!hookTemplate) {
    hookTemplate = selectHookTemplate(pillar, format, carouselHooks, seed);
  }
  console.log(`[content-planner] Hook template: "${hookTemplate}"`);

  // ------ Caption framework ------
  const captionFramework = selectCaptionFramework(pillar);
  console.log(`[content-planner] Caption framework: ${captionFramework}`);

  // ------ Format-specific template info ------
  let reelConcept = null;
  let storyTemplate = null;
  if (format === 'reel') {
    reelConcept = selectReelConcept(reelConcepts, seed);
    if (reelConcept) {
      console.log(`[content-planner] Reel concept selected: ${reelConcept.description}`);
    }
  }
  if (format === 'story') {
    storyTemplate = selectStoryTemplate(storyTemplates, seed);
    if (storyTemplate) {
      console.log(`[content-planner] Story template selected: ${storyTemplate.description}`);
    }
  }

  // ------ Hashtags & keywords ------
  const hashtags = generateHashtags(pillar, calendarEntry?.hashtags || [], captionFrameworks, seed);
  const keywords = generateKeywords(pillar, captionFrameworks, seed);
  console.log(`[content-planner] Hashtags: ${hashtags.join(', ')}`);
  console.log(`[content-planner] Keywords: ${keywords.join(', ')}`);

  // ------ Visual direction ------
  const visualDirection = generateVisualDirection(format, pillar);

  // ------ Slide arc (carousels) ------
  const slideArc = format === 'carousel'
    ? generateSlideArc(calendarEntry?.slides, carouselHooks, topic, pillar, seed)
    : undefined;
  if (slideArc) {
    console.log(`[content-planner] Slide arc: ${slideArc.length} slides`);
  }

  // ------ Learnings-based notes ------
  const learningNotes = buildLearningNotes(learnings);
  if (learningNotes) {
    console.log(`[content-planner] Learnings applied: ${learningNotes}`);
  }

  // ------ Build the content brief ------
  const brief = {
    date,
    format,
    pillar,
    topic,
    hookTemplate,
    captionFramework,
    hashtags,
    keywords,
    visualDirection,
    ...(slideArc ? { slideArc } : {}),
    ...(reelConcept ? { reelConcept: { type: Object.keys(reelConcepts.formats || {}).find(k => reelConcepts.formats[k] === reelConcept) || 'tutorial', ...reelConcept } } : {}),
    ...(storyTemplate ? { storyTemplate: { type: Object.keys(storyTemplates.types || {}).find(k => storyTemplates.types[k] === storyTemplate) || 'tip_of_day', ...storyTemplate } } : {}),
    ...(learningNotes ? { learningNotes } : {}),
    calendarDayNum,
    contentMix: pillar === 'product_demo' ? 'product_promotion' : 'thought_leadership',
  };

  // ------ Read existing queue and append ------
  let queue;
  try {
    queue = await readJSON(PATHS.contentQueue);
  } catch {
    queue = { queue: [], lastPlanned: null };
  }

  // Remove any existing entry for the same date to avoid duplicates
  queue.queue = (queue.queue || []).filter((item) => item.date !== date);
  queue.queue.push(brief);
  queue.lastPlanned = new Date().toISOString();

  // Sort queue by date
  queue.queue.sort((a, b) => a.date.localeCompare(b.date));

  // ------ Write output ------
  await mkdir(resolve(ROOT, 'data'), { recursive: true });
  await writeFile(PATHS.contentQueue, JSON.stringify(queue, null, 2) + '\n', 'utf-8');
  console.log(`[content-planner] Content brief written to data/content-queue.json`);
  console.log(`[content-planner] Queue now has ${queue.queue.length} item(s)`);
  console.log('[content-planner] Done.\n');

  return brief;
}

// ---------------------------------------------------------------------------
// Fallback topic generator — when calendar has no entry for this day
// ---------------------------------------------------------------------------

function generateFallbackTopic(format, pillar, dayOfMonth) {
  const topics = {
    educational: [
      'Instagram Algorithm Update: What Changed This Week',
      'How to Write Scroll-Stopping Hooks in 2026',
      'The Content Batching System That Saves 10 Hours a Week',
      'Why Keywords Beat Hashtags for Discovery Now',
      'The Engagement Rate Formula Top Creators Use',
      '5 Caption Mistakes Killing Your Reach',
    ],
    social_proof: [
      'Real Results: How One Creator 4x-ed Their Engagement',
      'From Side Hustle to Full-Time: An InstaGrowth User Story',
      'The Numbers Behind 10M+ Followers Delivered',
      'Agency Spotlight: Scaling 50+ Accounts With 6 AI Agents',
      'What 500+ Accounts Taught Us About Instagram Growth',
    ],
    product_demo: [
      'How the Targeting Agent Finds Your Ideal Audience Overnight',
      'DM Agent Deep-Dive: 34% Reply Rate on Autopilot',
      'Watch the Workflow Agent Chain 5 Growth Actions Together',
      'Attribution Agent: Finally Know Your Exact Instagram ROI',
      'Content Agent: AI Captions, Hashtags, and Auto-Scheduling',
    ],
    bts: [
      'Inside the Pixel 7a Device Farm That Powers InstaGrowth',
      'How We Test Agent Updates Before They Ship',
      'A Day in the Life of Building a Growth Platform',
    ],
    community: [
      'Hot Take: Your Follower Count Does Not Matter (Here Is What Does)',
      'What Is Your Biggest Instagram Growth Challenge Right Now?',
      'The Browser Bot Era Is Over — Here Is What Comes Next',
    ],
  };

  const pool = topics[pillar] || topics.educational;
  return deterministicPick(pool, dayOfMonth);
}

// ---------------------------------------------------------------------------
// Build notes from learnings data
// ---------------------------------------------------------------------------

function buildLearningNotes(learnings) {
  const notes = [];

  // Best posting times
  if (learnings?.bestTimes?.instagram?.length > 0) {
    notes.push(`Best posting times: ${learnings.bestTimes.instagram.join(', ')}`);
  }

  // Top hooks
  if (learnings?.topHooks?.length > 0) {
    notes.push(`Top-performing hooks: ${learnings.topHooks.slice(0, 3).join(' | ')}`);
  }

  // Top hashtags
  if (learnings?.topHashtags?.length > 0) {
    notes.push(`Top hashtags: ${learnings.topHashtags.slice(0, 5).join(', ')}`);
  }

  // Recommendations
  if (learnings?.recommendations?.length > 0) {
    notes.push(`Recommendations: ${learnings.recommendations.slice(0, 2).join('; ')}`);
  }

  // Format performance insights
  const fp = learnings?.formatPerformance;
  if (fp) {
    const ranked = Object.entries(fp)
      .filter(([, v]) => v.avgEngagement != null && v.postCount > 0)
      .sort((a, b) => b[1].avgEngagement - a[1].avgEngagement);
    if (ranked.length > 0) {
      notes.push(`Top format by engagement: ${ranked[0][0]} (${ranked[0][1].avgEngagement}%)`);
    }
  }

  return notes.length > 0 ? notes.join('. ') : null;
}

// ---------------------------------------------------------------------------
// CLI entry point
// ---------------------------------------------------------------------------

const isCLI = process.argv[1] && (
  process.argv[1] === fileURLToPath(import.meta.url) ||
  process.argv[1].endsWith('content-planner.js')
);

if (isCLI) {
  const targetDate = process.argv[2] || null; // optional: pass YYYY-MM-DD
  console.log('='.repeat(60));
  console.log('  InstaGrowth Content Planner');
  console.log('  Six AI agents. One mission. Grow your Instagram.');
  console.log('='.repeat(60));

  planContent(targetDate)
    .then((brief) => {
      console.log('--- Content Brief Summary ---');
      console.log(`  Date:      ${brief.date}`);
      console.log(`  Format:    ${brief.format}`);
      console.log(`  Pillar:    ${brief.pillar}`);
      console.log(`  Topic:     ${brief.topic}`);
      console.log(`  Hook:      ${brief.hookTemplate}`);
      console.log(`  Framework: ${brief.captionFramework}`);
      console.log(`  Mix:       ${brief.contentMix}`);
      console.log(`  Hashtags:  ${brief.hashtags.join(' ')}`);
      if (brief.slideArc) {
        console.log(`  Slides:    ${brief.slideArc.length} slides`);
        brief.slideArc.forEach((s, i) => console.log(`    ${i + 1}. ${s}`));
      }
      console.log('--- End ---\n');
    })
    .catch((err) => {
      console.error('[content-planner] FATAL:', err.message);
      process.exitCode = 1;
    });
}
