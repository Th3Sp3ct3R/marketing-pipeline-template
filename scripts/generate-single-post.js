#!/usr/bin/env node
/**
 * generate-single-post.js — Generate a single Instagram post (image + caption).
 *
 * Reads the content queue for items where format === "single", generates a
 * 1080x1080 square image via Gemini (through generate_image.py), crafts a
 * keyword-rich caption following the 2026 algorithm strategy, and writes
 * everything to output/YYYY-MM-DD/.
 *
 * Usage:
 *   node scripts/generate-single-post.js
 *
 * Product: InstaGrowth — 6 AI agents on real Pixel 7a devices.
 *          Site: instagrowth-premium.vercel.app | IG: @itsthegrowthgod
 */

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { execFile } from "node:child_process";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PROJECT_ROOT = resolve(__dirname, "..");

const CONTENT_QUEUE_PATH = resolve(PROJECT_ROOT, "data/content-queue.json");
const CAPTION_FRAMEWORKS_PATH = resolve(PROJECT_ROOT, "templates/caption-frameworks.json");
const IMAGE_SCRIPT_PATH = resolve(PROJECT_ROOT, "scripts/generate_image.py");

// ---------------------------------------------------------------------------
// Constants — product context & content defaults
// ---------------------------------------------------------------------------

const PRODUCT = {
  name: "InstaGrowth",
  tagline: "6 AI agents on real Pixel 7a devices",
  site: "instagrowth-premium.vercel.app",
  ig: "@itsthegrowthgod",
  features: [
    "24/7 automated engagement on real Pixel 7a devices",
    "AI-powered DM outreach and audience targeting",
    "Intelligent content scheduling and hashtag optimization",
    "Organic follower growth — no bots, no fake accounts",
    "Real-time analytics dashboard",
    "6 specialized AI agents working in parallel",
  ],
};

const PRIMARY_KEYWORDS = [
  "Instagram growth",
  "AI agents",
  "grow Instagram followers",
];

const IMAGE_TYPES = [
  "quote_graphic",
  "stat_highlight",
  "meme_relatable",
  "product_screenshot",
];

/**
 * Default content briefs used when the content queue has no "single" items.
 * Rotated by day-of-year for variety.
 */
const DEFAULT_BRIEFS = [
  {
    format: "single",
    pillar: "educational",
    topic: "2026 Instagram Algorithm: Keywords Beat Hashtags",
    imageType: "quote_graphic",
    imagePrompt:
      "Bold white text on dark gradient background reading 'Keywords > Hashtags in 2026'. " +
      "Minimalist design, dark premium aesthetic, subtle grid pattern overlay, " +
      "InstaGrowth logo watermark bottom-right.",
    captionHook: "Stop relying on hashtags like it's 2023.",
    captionPoints: [
      "The 2026 Instagram algorithm indexes keywords in your captions for search and Explore",
      "Accounts using keyword-rich captions see 3x more reach from non-followers",
      "Hashtags still matter for category signals — but keywords drive discovery",
      "AI agents can optimize keyword placement across every post automatically",
    ],
    cta: "Want your captions optimized on autopilot? Link in bio.",
  },
  {
    format: "single",
    pillar: "product",
    topic: "What 6 AI Agents Actually Do on Your Account",
    imageType: "product_screenshot",
    imagePrompt:
      "Clean dashboard UI mockup showing 6 AI agent cards — Engagement Agent, DM Agent, " +
      "Content Agent, Targeting Agent, Analytics Agent, Growth Agent — each with a green " +
      "active status indicator. Dark premium background, modern UI aesthetic, 1080x1080 square.",
    captionHook: "Growing on Instagram shouldn't feel like a second full-time job.",
    captionPoints: [
      "The Engagement Agent likes, comments, and interacts with your ideal audience 24/7",
      "The DM Agent sends personalized outreach that converts followers into customers",
      "The Content Agent schedules and optimizes your posts for peak times",
      "All running on real Pixel 7a devices — zero risk of bans",
    ],
    cta: "See all 6 agents in action. Link in bio.",
  },
  {
    format: "single",
    pillar: "social_proof",
    topic: "800 to 5,200 Followers in 28 Days — Real Results",
    imageType: "stat_highlight",
    imagePrompt:
      "Large stat callout: '800 → 5,200 followers in 28 days' in bold white type on dark " +
      "background. Upward growth chart graphic in accent blue/purple. Clean premium aesthetic, " +
      "1080x1080 square format.",
    captionHook: "From 800 to 5,200 followers in 28 days. No paid ads. No follow-for-follow.",
    captionPoints: [
      "Real account, real Pixel 7a devices, real organic growth",
      "Average engagement rate jumped from 1.2% to 4.8%",
      "DM response rate hit 34% with AI-personalized outreach",
      "All while the account owner posted just 3 times per week",
    ],
    cta: "Ready for results like these? Link in bio to get started.",
  },
  {
    format: "single",
    pillar: "community",
    topic: "The Instagram Growth Struggle Is Real",
    imageType: "meme_relatable",
    imagePrompt:
      "Relatable meme-style graphic: split comparison — left side 'What people think Instagram " +
      "growth looks like' (rocket emoji, champagne, easy) vs right side 'What it actually looks " +
      "like' (exhausted person at laptop, 3am, empty engagement). Dark humor aesthetic, clean " +
      "typography, dark background, 1080x1080 square.",
    captionHook: "POV: You've been posting consistently for 6 months and your follower count went up by... 47.",
    captionPoints: [
      "The algorithm in 2026 rewards consistency AND strategy",
      "Most creators burn out before they see compounding growth",
      "AI agents don't get tired, don't need motivation, and never miss a day",
    ],
    cta: "Tag someone who needs to hear this. And check the link in bio if you're ready to stop grinding alone.",
  },
  {
    format: "single",
    pillar: "educational",
    topic: "5 Caption Mistakes Killing Your Reach in 2026",
    imageType: "quote_graphic",
    imagePrompt:
      "Clean listicle graphic: '5 Caption Mistakes Killing Your Reach' in bold white type. " +
      "Numbered list items faintly visible below. Dark premium gradient background, " +
      "modern sans-serif typography, 1080x1080 square.",
    captionHook: "Your captions are sabotaging your reach. Here's how.",
    captionPoints: [
      "Mistake #1: No keywords — the algorithm can't categorize your content",
      "Mistake #2: Front-loading hashtags instead of leading with a hook",
      "Mistake #3: No CTA — you're leaving engagement on the table",
      "Mistake #4: Writing for yourself instead of your ideal follower",
      "Mistake #5: Ignoring caption length — educational posts need 150-300 words to rank",
    ],
    cta: "Save this for your next post. Follow @itsthegrowthgod for more growth tips.",
  },
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function today() {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function dayOfYear() {
  const now = new Date();
  const start = new Date(now.getFullYear(), 0, 0);
  const diff = now - start;
  return Math.floor(diff / (1000 * 60 * 60 * 24));
}

async function readJSON(filePath) {
  const raw = await readFile(filePath, "utf-8");
  return JSON.parse(raw);
}

async function writeJSON(filePath, data) {
  await writeFile(filePath, JSON.stringify(data, null, 2) + "\n", "utf-8");
}

/**
 * Shell out to `uv run scripts/generate_image.py` to generate an image via
 * Gemini. The Python script handles API keys, retries, and placeholder
 * fallback.
 */
function runImageGeneration(prompt, outputPath) {
  return new Promise((resolve, reject) => {
    const args = [
      "run",
      IMAGE_SCRIPT_PATH,
      "--prompt",
      prompt,
      "--output",
      outputPath,
      "--slide-num",
      "1", // reuse slide-num; the Python script uses it for labeling
    ];

    console.log(`  Spawning: uv ${args.join(" ")}`);

    execFile("uv", args, { cwd: PROJECT_ROOT, timeout: 120_000 }, (err, stdout, stderr) => {
      if (stdout) process.stdout.write(stdout);
      if (stderr) process.stderr.write(stderr);
      if (err) {
        reject(new Error(`Image generation failed: ${err.message}`));
      } else {
        resolve(outputPath);
      }
    });
  });
}

// ---------------------------------------------------------------------------
// Hashtag selection
// ---------------------------------------------------------------------------

function selectHashtags(frameworks, pillar) {
  const strategy = frameworks.hashtag_strategy;
  const branded = strategy.branded || [];
  const niche = strategy.niche || [];
  const broad = strategy.broad || [];

  // Pick 2 broad (random)
  const shuffledBroad = [...broad].sort(() => Math.random() - 0.5);
  const pickedBroad = shuffledBroad.slice(0, 2);

  // Pick 2 niche (random)
  const shuffledNiche = [...niche].sort(() => Math.random() - 0.5);
  const pickedNiche = shuffledNiche.slice(0, 2);

  // Pick 1-3 branded (always include at least #InstaGrowth)
  const brandedCount = Math.min(branded.length, 1 + Math.floor(Math.random() * 3));
  const pickedBranded = branded.slice(0, brandedCount);

  return [...pickedBroad, ...pickedNiche, ...pickedBranded];
}

// ---------------------------------------------------------------------------
// Caption generation
// ---------------------------------------------------------------------------

function buildCaption(brief, frameworks) {
  const pillar = brief.pillar || "educational";
  const framework = frameworks.frameworks[pillar] || frameworks.frameworks.education;
  const keywords = PRIMARY_KEYWORDS;

  const sections = [];

  // --- Hook ---
  sections.push(brief.captionHook || `Here's what most people get wrong about ${brief.topic}.`);
  sections.push(""); // blank line

  // --- Body (bullet points / value dump) ---
  if (brief.captionPoints && brief.captionPoints.length > 0) {
    for (const point of brief.captionPoints) {
      sections.push(`\u2192 ${point}`);
    }
    sections.push(""); // blank line
  }

  // --- Keyword-rich bridge paragraph ---
  const bridgeParagraphs = {
    educational: `If you're serious about Instagram growth in 2026, you need to understand how AI agents are changing the game. The accounts that grow Instagram followers fastest aren't grinding manually — they're leveraging automation that works 24/7 on real devices.`,
    product: `InstaGrowth puts 6 AI agents to work on your account — running on real Pixel 7a devices around the clock. No fake engagement, no shadow-ban risk. Just consistent, intelligent Instagram growth that compounds over time. This is how you grow Instagram followers without burning out.`,
    social_proof: `These results aren't outliers. When AI agents handle your Instagram growth strategy — targeting the right audience, engaging at the right times, sending the right DMs — the numbers speak for themselves. This is what it looks like to grow Instagram followers with real automation.`,
    community: `We get it. Instagram growth feels impossible some days. But the creators winning in 2026 aren't doing it alone — they're using AI agents that handle engagement, DMs, and targeting while they focus on content. Work smarter, not harder.`,
    bts: `Behind the scenes, our AI agents are constantly learning and adapting to help you grow Instagram followers organically. Real Pixel 7a devices, real engagement, real growth.`,
  };
  sections.push(bridgeParagraphs[pillar] || bridgeParagraphs.educational);
  sections.push(""); // blank line

  // --- CTA ---
  sections.push(brief.cta || `Follow ${PRODUCT.ig} for more. Link in bio to get started.`);
  sections.push(""); // blank line

  // --- Hashtags ---
  const hashtags = selectHashtags(frameworks, pillar);
  sections.push(hashtags.join(" "));

  return { caption: sections.join("\n"), hashtags };
}

// ---------------------------------------------------------------------------
// Image prompt enhancement
// ---------------------------------------------------------------------------

function buildImagePrompt(brief) {
  const base = brief.imagePrompt || `Instagram post graphic about "${brief.topic}"`;

  // Ensure the prompt specifies square format and dark premium aesthetic
  const styleOverrides = [
    "1080x1080 square Instagram feed post",
    "dark premium aesthetic",
    "clean modern typography",
    "high contrast",
    "professional social media graphic",
  ];

  // Only append overrides that aren't already in the base prompt
  const additions = styleOverrides.filter(
    (s) => !base.toLowerCase().includes(s.toLowerCase().slice(0, 15))
  );

  return additions.length > 0 ? `${base}. ${additions.join(", ")}.` : base;
}

// ---------------------------------------------------------------------------
// Core: generateSinglePost()
// ---------------------------------------------------------------------------

export async function generateSinglePost() {
  const dateStr = today();
  console.log(`\n========================================`);
  console.log(`  Single Post Generator`);
  console.log(`  Date: ${dateStr}`);
  console.log(`========================================\n`);

  // --- 1. Read content queue -------------------------------------------------
  console.log("[1/6] Reading content queue...");
  let brief = null;

  try {
    const queue = await readJSON(CONTENT_QUEUE_PATH);
    const items = queue.queue || [];
    brief = items.find((item) => item.format === "single") || null;

    if (brief) {
      console.log(`  Found queued single post: "${brief.topic}"`);
    } else {
      console.log("  No single post found in queue.");
    }
  } catch (err) {
    console.log(`  Could not read content queue: ${err.message}`);
  }

  // --- 2. Fall back to default brief -----------------------------------------
  if (!brief) {
    console.log("[2/6] Using default content brief...");
    const idx = dayOfYear() % DEFAULT_BRIEFS.length;
    brief = DEFAULT_BRIEFS[idx];
    console.log(`  Selected default brief: "${brief.topic}" (pillar: ${brief.pillar})`);
  } else {
    console.log("[2/6] Using queued content brief.");
  }

  // --- 3. Read caption frameworks --------------------------------------------
  console.log("[3/6] Loading caption frameworks...");
  let frameworks;
  try {
    frameworks = await readJSON(CAPTION_FRAMEWORKS_PATH);
    console.log("  Caption frameworks loaded.");
  } catch (err) {
    console.error(`  ERROR: Could not read caption frameworks: ${err.message}`);
    process.exit(1);
  }

  // --- 4. Create output directory --------------------------------------------
  const outputDir = resolve(PROJECT_ROOT, "output", dateStr);
  console.log(`[4/6] Ensuring output directory: ${outputDir}`);
  await mkdir(outputDir, { recursive: true });
  console.log("  Output directory ready.");

  // --- 5. Generate image -----------------------------------------------------
  const imageFile = "single-post.jpg";
  const imagePath = resolve(outputDir, imageFile);

  console.log("[5/6] Generating image...");
  console.log(`  Type: ${brief.imageType || "quote_graphic"}`);
  console.log(`  Output: ${imagePath}`);

  const imagePrompt = buildImagePrompt(brief);
  console.log(`  Prompt: ${imagePrompt.slice(0, 120)}...`);

  try {
    await runImageGeneration(imagePrompt, imagePath);
    console.log("  Image generated successfully.");
  } catch (err) {
    console.error(`  ERROR generating image: ${err.message}`);
    console.log("  Continuing with caption generation...");
  }

  // --- 6. Generate caption + hashtags ----------------------------------------
  console.log("[6/6] Generating caption...");
  const { caption, hashtags } = buildCaption(brief, frameworks);

  const captionFile = "caption.txt";
  const captionPath = resolve(outputDir, captionFile);
  await writeFile(captionPath, caption, "utf-8");
  console.log(`  Caption saved to ${captionPath}`);
  console.log(`  Hashtags: ${hashtags.join(" ")}`);

  // --- 7. Write post-info.json -----------------------------------------------
  const postInfo = {
    format: "single",
    date: dateStr,
    pillar: brief.pillar || "educational",
    topic: brief.topic || "Instagram Growth Tips",
    imageFile,
    captionFile,
    hashtags,
    keywords: PRIMARY_KEYWORDS,
    status: "generated",
  };

  const postInfoPath = resolve(outputDir, "post-info.json");
  await writeJSON(postInfoPath, postInfo);
  console.log(`  Post info saved to ${postInfoPath}`);

  // --- Done ------------------------------------------------------------------
  console.log(`\n========================================`);
  console.log(`  Single post generated successfully!`);
  console.log(`  Output: ${outputDir}`);
  console.log(`========================================\n`);

  return postInfo;
}

// ---------------------------------------------------------------------------
// CLI entry point
// ---------------------------------------------------------------------------

const isMain =
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(__filename);

if (isMain) {
  generateSinglePost()
    .then((info) => {
      console.log("Post info:", JSON.stringify(info, null, 2));
    })
    .catch((err) => {
      console.error("FATAL:", err.message);
      process.exit(1);
    });
}
