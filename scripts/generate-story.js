#!/usr/bin/env node
/**
 * generate-story.js — Generate Instagram Story slide sets with interactive elements.
 *
 * Reads from data/content-queue.json for story briefs, selects a template from
 * templates/story-templates.json, generates 3-5 slides via Gemini image generation,
 * and outputs a story-brief.json with interactive element specs.
 *
 * Usage:
 *   node scripts/generate-story.js
 *
 * Product: InstaGrowth — 6 AI agents on real Pixel 7a devices.
 * Site: instagrowth-premium.vercel.app
 */

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { execFile } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PROJECT_ROOT = join(__dirname, "..");

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function todayStr() {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function log(msg) {
  console.log(`[generate-story] ${msg}`);
}

function logError(msg) {
  console.error(`[generate-story] ERROR: ${msg}`);
}

async function readJSON(relPath) {
  const fullPath = join(PROJECT_ROOT, relPath);
  const raw = await readFile(fullPath, "utf-8");
  return JSON.parse(raw);
}

/**
 * Shell out to generate_image.py for a single slide.
 * Image size: 1080x1920 (9:16 vertical stories format).
 */
async function generateSlideImage(prompt, slideNum, outputPath, referencePath) {
  const scriptPath = join(PROJECT_ROOT, "scripts", "generate_image.py");
  const args = [
    "run",
    scriptPath,
    "--prompt", prompt,
    "--output", outputPath,
    "--slide-num", String(slideNum),
  ];

  if (referencePath && existsSync(referencePath)) {
    args.push("--reference", referencePath);
  }

  log(`  Generating slide ${slideNum} image...`);
  try {
    const { stdout, stderr } = await execFileAsync("uv", args, {
      cwd: PROJECT_ROOT,
      timeout: 120_000,
    });
    if (stdout) console.log(stdout.trimEnd());
    if (stderr) console.error(stderr.trimEnd());
  } catch (err) {
    logError(`Image generation failed for slide ${slideNum}: ${err.message}`);
    if (err.stdout) console.log(err.stdout.trimEnd());
    if (err.stderr) console.error(err.stderr.trimEnd());
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Story type content generators
// ---------------------------------------------------------------------------

const SITE_URL = "instagrowth-premium.vercel.app";

/**
 * Pick a random element from an array.
 */
function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

/**
 * Generate slide content for a POLL story.
 * Structure: Context slide -> Poll question with 2 options -> Reveal/CTA
 */
function buildPollSlides(template, brief) {
  const topic = brief?.topic || "Instagram growth with AI agents";
  const hook = brief?.hook || "Most people get this wrong about Instagram growth...";

  const example = pick(template.examples);
  const question = brief?.pollQuestion || example.question;
  const options = brief?.pollOptions || example.options;

  return {
    type: "poll",
    slides: [
      {
        file: "slide-1.jpg",
        text: hook,
        imagePrompt: `Instagram Story slide, 1080x1920 vertical, dark premium background with subtle gradient, large bold white text reading "${hook}", InstaGrowth branding, modern tech aesthetic, 9:16 format`,
      },
      {
        file: "slide-2.jpg",
        interactive: {
          type: "poll",
          question,
          options: options.slice(0, 2),
        },
        imagePrompt: `Instagram Story poll slide, 1080x1920 vertical, dark premium background, bold question text "${question}" at top, space for poll UI widget in center, clean modern design, InstaGrowth branding, 9:16 format`,
      },
      {
        file: "slide-3.jpg",
        text: `Ready to automate your growth? 6 AI agents. Real Pixel 7a devices. Zero risk.`,
        link: SITE_URL,
        imagePrompt: `Instagram Story CTA slide, 1080x1920 vertical, dark premium background with vibrant accent glow, "Swipe Up" or "Link" CTA element, text about AI-powered Instagram growth, InstaGrowth branding, bold modern typography, 9:16 format`,
      },
    ],
  };
}

/**
 * Generate slide content for a QUIZ story.
 * Structure: Question -> Options -> Answer reveal -> CTA
 */
function buildQuizSlides(template, brief) {
  const example = pick(template.examples);
  const question = brief?.quizQuestion || example.question;
  const correct = brief?.quizAnswer || example.correct;
  const wrong = brief?.quizWrong || example.wrong;

  const allOptions = [correct, ...wrong].sort(() => Math.random() - 0.5);

  return {
    type: "quiz",
    slides: [
      {
        file: "slide-1.jpg",
        text: `Pop Quiz Time!`,
        imagePrompt: `Instagram Story quiz intro slide, 1080x1920 vertical, dark premium background with neon accent, large text "POP QUIZ" with brain emoji energy, exciting and playful, InstaGrowth branded, 9:16 format`,
      },
      {
        file: "slide-2.jpg",
        interactive: {
          type: "quiz",
          question,
          options: allOptions,
          correctIndex: allOptions.indexOf(correct),
        },
        imagePrompt: `Instagram Story quiz question slide, 1080x1920 vertical, dark background, question "${question}" in bold white text, space for quiz sticker with multiple choice options, clean modern design, 9:16 format`,
      },
      {
        file: "slide-3.jpg",
        text: `The answer: ${correct}`,
        imagePrompt: `Instagram Story answer reveal slide, 1080x1920 vertical, dark background with green success glow, bold text revealing "${correct}" as the answer, celebratory design, checkmark element, 9:16 format`,
      },
      {
        file: "slide-4.jpg",
        text: `Want the full breakdown? InstaGrowth uses 6 AI agents on real devices to grow your account 24/7.`,
        link: SITE_URL,
        imagePrompt: `Instagram Story CTA slide, 1080x1920 vertical, dark premium gradient, bold CTA text about InstaGrowth AI agents, "Learn More" button element, professional tech aesthetic, 9:16 format`,
      },
    ],
  };
}

/**
 * Generate slide content for a COUNTDOWN story.
 * Structure: Teaser -> Feature preview -> Countdown + CTA
 */
function buildCountdownSlides(template, brief) {
  const feature = brief?.feature || "a brand-new AI agent that 10x's your engagement overnight";
  const teaser = brief?.teaser || "Something big is coming to InstaGrowth...";

  return {
    type: "countdown",
    slides: [
      {
        file: "slide-1.jpg",
        text: teaser,
        imagePrompt: `Instagram Story teaser slide, 1080x1920 vertical, dark moody background with mysterious lighting, bold text "${teaser}", suspenseful design with subtle reveal elements, InstaGrowth branding, 9:16 format`,
      },
      {
        file: "slide-2.jpg",
        text: `Sneak peek: ${feature}`,
        imagePrompt: `Instagram Story feature preview slide, 1080x1920 vertical, dark background with tech holographic preview effect, text about "${feature}", futuristic UI mockup elements, InstaGrowth branding, 9:16 format`,
      },
      {
        file: "slide-3.jpg",
        text: `The countdown is ON. Don't miss the launch.`,
        interactive: {
          type: "countdown",
          label: "Launch Day",
        },
        link: SITE_URL,
        imagePrompt: `Instagram Story countdown slide, 1080x1920 vertical, dark background with countdown timer graphic, urgent "Don't miss it" text, space for countdown sticker, vibrant accent colors, InstaGrowth branding, 9:16 format`,
      },
    ],
  };
}

/**
 * Generate slide content for a BTS (Behind The Scenes) story.
 * Structure: Scene setter -> Process -> Detail -> CTA
 */
function buildBTSSlides(template, brief) {
  const scene = brief?.scene || pick(template.examples);
  const processText = brief?.process || "Our AI scans thousands of profiles, analyzes engagement patterns, and targets the exact right audience for your niche.";
  const detail = brief?.detail || "Every action runs on a real Pixel 7a device — no emulators, no API hacks. Just authentic growth.";

  return {
    type: "bts",
    slides: [
      {
        file: "slide-1.jpg",
        text: `Behind the scenes`,
        imagePrompt: `Instagram Story behind-the-scenes intro slide, 1080x1920 vertical, dark tech lab aesthetic, "BEHIND THE SCENES" text with film reel / peek-behind-curtain motif, server room or device farm vibe, InstaGrowth branding, 9:16 format`,
      },
      {
        file: "slide-2.jpg",
        text: typeof scene === "string" ? scene : scene.toString(),
        imagePrompt: `Instagram Story BTS process slide, 1080x1920 vertical, dark background showing tech process visualization, code or data flowing, text about "${typeof scene === "string" ? scene : "AI agent workflow"}", InstaGrowth branding, 9:16 format`,
      },
      {
        file: "slide-3.jpg",
        text: detail,
        imagePrompt: `Instagram Story detail slide, 1080x1920 vertical, close-up of Pixel 7a phone running InstaGrowth, dark premium background, text about real devices and authentic growth, InstaGrowth branding, 9:16 format`,
      },
      {
        file: "slide-4.jpg",
        text: `Want to see your account grow on autopilot? Tap the link.`,
        link: SITE_URL,
        imagePrompt: `Instagram Story CTA slide, 1080x1920 vertical, dark gradient with bright accent, "See It In Action" CTA, InstaGrowth branding with link prompt, professional finish, 9:16 format`,
      },
    ],
  };
}

/**
 * Generate slide content for a TIP OF THE DAY story.
 * Structure: Headline -> Explanation -> Save + CTA
 */
function buildTipSlides(template, brief) {
  const tip = brief?.tip || pick(template.examples);
  const explanation = brief?.explanation ||
    "The Instagram algorithm in 2026 rewards accounts that drive meaningful engagement. " +
    "Keywords in captions now outrank hashtags for discovery. " +
    "Focus on save-worthy content and DM conversations from your posts.";

  return {
    type: "tip_of_day",
    slides: [
      {
        file: "slide-1.jpg",
        text: `Tip of the Day`,
        imagePrompt: `Instagram Story tip headline slide, 1080x1920 vertical, dark premium background with lightbulb or spark icon, large bold "TIP OF THE DAY" text, subtitle "${tip}", InstaGrowth branding, modern and clean, 9:16 format`,
      },
      {
        file: "slide-2.jpg",
        text: explanation,
        imagePrompt: `Instagram Story explanation slide, 1080x1920 vertical, dark background with organized text layout, bullet points or numbered tips about Instagram growth strategy, educational and clean design, InstaGrowth branding, 9:16 format`,
      },
      {
        file: "slide-3.jpg",
        text: `Save this for later! Want AI to handle your growth? 6 agents, real devices, 24/7.`,
        link: SITE_URL,
        imagePrompt: `Instagram Story save+CTA slide, 1080x1920 vertical, dark background with bookmark/save icon, "SAVE THIS" prominent text, CTA about InstaGrowth AI agents, link prompt at bottom, InstaGrowth branding, 9:16 format`,
      },
    ],
  };
}

// Map of type -> builder function
const STORY_BUILDERS = {
  poll: buildPollSlides,
  quiz: buildQuizSlides,
  countdown: buildCountdownSlides,
  bts: buildBTSSlides,
  tip_of_day: buildTipSlides,
};

// ---------------------------------------------------------------------------
// Main generation function
// ---------------------------------------------------------------------------

export async function generateStory() {
  log("Starting story generation...");

  // 1. Load templates and frameworks
  const storyTemplates = await readJSON("templates/story-templates.json");
  const captionFrameworks = await readJSON("templates/caption-frameworks.json");
  log("Loaded story templates and caption frameworks.");

  // 2. Load content queue and find first story item
  let contentQueue;
  try {
    contentQueue = await readJSON("data/content-queue.json");
  } catch {
    contentQueue = { queue: [] };
  }

  let storyBrief = null;
  let storyType = null;

  if (contentQueue.queue && contentQueue.queue.length > 0) {
    const storyItem = contentQueue.queue.find(
      (item) => item.format === "story"
    );
    if (storyItem) {
      storyBrief = storyItem;
      storyType = storyItem.storyType || storyItem.type || null;
      log(`Found story brief in queue: type="${storyType}", topic="${storyItem.topic || "N/A"}"`);
    }
  }

  // 3. If no story in queue, generate a default tip-of-the-day story
  if (!storyBrief) {
    log("No story found in content queue. Generating default tip-of-the-day story.");
    storyType = "tip_of_day";
    storyBrief = {
      format: "story",
      storyType: "tip_of_day",
      topic: "Instagram growth tip",
      tip: pick(storyTemplates.types.tip_of_day.examples),
    };
  }

  // 4. Validate and select story type
  const availableTypes = Object.keys(storyTemplates.types);
  if (!storyType || !availableTypes.includes(storyType)) {
    // Pick a random type if not specified or invalid
    storyType = pick(availableTypes);
    log(`Story type resolved to: "${storyType}"`);
  } else {
    log(`Using story type: "${storyType}"`);
  }

  const template = storyTemplates.types[storyType];
  log(`Template: ${template.description} (${template.slides} slides, structure: ${template.structure.join(" -> ")})`);

  // 5. Build the slide content using the appropriate builder
  const builder = STORY_BUILDERS[storyType];
  if (!builder) {
    throw new Error(`No builder found for story type: ${storyType}`);
  }

  const storyContent = builder(template, storyBrief);
  log(`Built ${storyContent.slides.length} slides for "${storyContent.type}" story.`);

  // 6. Create output directory
  const dateStr = todayStr();
  const outputDir = join(PROJECT_ROOT, "output", dateStr, "story-slides");
  await mkdir(outputDir, { recursive: true });
  log(`Output directory: ${outputDir}`);

  // 7. Generate images for each slide
  const slideCount = storyContent.slides.length;
  for (let i = 0; i < slideCount; i++) {
    const slide = storyContent.slides[i];
    const slideNum = i + 1;
    const outputPath = join(outputDir, slide.file);

    // Build image prompt — include 1080x1920 size in the prompt for the generator
    const imagePrompt =
      slide.imagePrompt ||
      `Instagram Story slide, 1080x1920 vertical (9:16), dark premium aesthetic, slide ${slideNum} of ${slideCount}, ${slide.text || storyContent.type}`;

    // Use slide-1 as reference for subsequent slides to maintain visual coherence
    const referencePath = slideNum > 1
      ? join(outputDir, "slide-1.jpg")
      : null;

    log(`Slide ${slideNum}/${slideCount}: ${slide.file}`);
    try {
      await generateSlideImage(imagePrompt, slideNum, outputPath, referencePath);
      log(`  Slide ${slideNum} complete.`);
    } catch (err) {
      logError(`  Failed to generate slide ${slideNum}: ${err.message}`);
      log(`  Continuing with remaining slides...`);
    }
  }

  // 8. Build the story brief JSON (strip imagePrompt from output)
  const briefOutput = {
    type: storyContent.type,
    generatedAt: new Date().toISOString(),
    date: dateStr,
    topic: storyBrief.topic || storyContent.type,
    slideCount: storyContent.slides.length,
    dimensions: {
      width: storyTemplates.dimensions.width,
      height: storyTemplates.dimensions.height,
    },
    slides: storyContent.slides.map((slide) => {
      const out = { file: slide.file };
      if (slide.text) out.text = slide.text;
      if (slide.interactive) out.interactive = slide.interactive;
      if (slide.link) out.link = slide.link;
      return out;
    }),
  };

  // 9. Write story-brief.json
  const briefPath = join(outputDir, "story-brief.json");
  await writeFile(briefPath, JSON.stringify(briefOutput, null, 2), "utf-8");
  log(`Story brief written to: ${briefPath}`);

  // 10. Summary
  log("--- Story Generation Summary ---");
  log(`  Type: ${storyContent.type}`);
  log(`  Slides: ${storyContent.slides.length}`);
  log(`  Output: ${outputDir}`);
  log(`  Brief: ${briefPath}`);
  storyContent.slides.forEach((slide, i) => {
    const interactiveTag = slide.interactive
      ? ` [interactive: ${slide.interactive.type}]`
      : "";
    const linkTag = slide.link ? ` [link: ${slide.link}]` : "";
    log(`  Slide ${i + 1}: ${slide.file}${interactiveTag}${linkTag}`);
  });
  log("Story generation complete.");

  return briefOutput;
}

// ---------------------------------------------------------------------------
// CLI entry point
// ---------------------------------------------------------------------------

const isMainModule =
  process.argv[1] &&
  (process.argv[1] === fileURLToPath(import.meta.url) ||
    process.argv[1].endsWith("/generate-story.js"));

if (isMainModule) {
  generateStory()
    .then((brief) => {
      process.exit(0);
    })
    .catch((err) => {
      logError(`Fatal: ${err.message}`);
      console.error(err);
      process.exit(1);
    });
}
