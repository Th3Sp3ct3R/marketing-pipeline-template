#!/usr/bin/env node

/**
 * generate-reel.js — Generates reel concepts, scripts, and cover thumbnails
 *
 * Reads content brief from data/content-queue.json (first item where format === "reel").
 * If none found, generates a default educational reel concept.
 * Uses templates/reel-concepts.json for format selection and
 * templates/caption-frameworks.json for caption generation.
 *
 * Outputs:
 *   output/YYYY-MM-DD/reel-concept.md   — full reel brief
 *   output/YYYY-MM-DD/reel-cover.jpg    — cover thumbnail (via Gemini / generate_image.py)
 *
 * NOTE: This generates the CONCEPT and BRIEF only.
 *       Actual video recording requires manual effort.
 *
 * Usage:
 *   node scripts/generate-reel.js
 *   npm run generate:reel
 */

import fs from "fs";
import path from "path";
import { execSync } from "child_process";
import { fileURLToPath } from "url";

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");

const CONTENT_QUEUE_PATH = path.join(ROOT, "data", "content-queue.json");
const REEL_CONCEPTS_PATH = path.join(ROOT, "templates", "reel-concepts.json");
const CAPTION_FRAMEWORKS_PATH = path.join(ROOT, "templates", "caption-frameworks.json");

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

function readJSON(filepath) {
  return JSON.parse(fs.readFileSync(filepath, "utf-8"));
}

function pickRandom(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function pickRandomN(arr, n) {
  const shuffled = [...arr].sort(() => 0.5 - Math.random());
  return shuffled.slice(0, n);
}

// ---------------------------------------------------------------------------
// Default reel concept (used when queue is empty)
// ---------------------------------------------------------------------------

function buildDefaultBrief() {
  return {
    format: "reel",
    topic: "How AI agents grow your Instagram while you sleep",
    angle: "educational",
    target_audience: "Instagram creators and small businesses struggling with organic growth",
    key_message:
      "InstaGrowth uses 6 AI agents on real Pixel 7a devices to handle targeting, DMs, engagement, and content — so you can focus on your business.",
    cta: "Link in bio to see how it works",
    product_mention: true,
  };
}

// ---------------------------------------------------------------------------
// Caption generator
// ---------------------------------------------------------------------------

function generateCaption(brief, captionFrameworks, hashtags) {
  const fw = captionFrameworks.frameworks;
  const kw = captionFrameworks.keyword_strategy;

  // Choose framework based on brief angle
  let framework;
  if (brief.product_mention) {
    framework = fw.product;
  } else if (brief.angle === "social_proof") {
    framework = fw.social_proof;
  } else if (brief.angle === "bts" || brief.angle === "behind_the_scenes") {
    framework = fw.bts;
  } else {
    framework = fw.education;
  }

  // Build a keyword-rich caption following the selected framework structure
  const primaryKWs = pickRandomN(kw.primary_keywords, 2);
  const secondaryKWs = pickRandomN(kw.secondary_keywords, 2);

  let caption = "";

  if (framework === fw.product) {
    caption += `Growing on Instagram shouldn't mean spending every waking hour glued to your phone.\n\n`;
    caption += `You're posting, engaging, optimizing — and your follower count barely moves. Sound familiar?\n\n`;
    caption += `What if ${primaryKWs[0]} could handle the heavy lifting — targeting ideal followers, sending personalized DMs, boosting ${secondaryKWs[0]} — all on real Pixel 7a devices, 24/7?\n\n`;
    caption += `That's InstaGrowth. 6 AI agents. Real devices. Real ${primaryKWs[1]}. Zero risk of bans.\n\n`;
    caption += `${brief.cta || "See how it works — link in bio"}\n\n`;
  } else if (framework === fw.education) {
    caption += `${brief.topic}\n\n`;
    caption += `Here's what most people get wrong about ${primaryKWs[0]}:\n\n`;
    caption += `-> They focus on vanity metrics instead of ${secondaryKWs[0]}\n`;
    caption += `-> They ignore ${secondaryKWs[1]} entirely\n`;
    caption += `-> They don't leverage ${primaryKWs[1]} to scale\n\n`;
    caption += `The creators who win in 2026 are the ones who work smarter, not harder.\n\n`;
    caption += `Save this for later and share with someone who needs it.\n\n`;
    caption += `${brief.cta || "Full breakdown in bio"}\n\n`;
  } else {
    caption += `${brief.topic}\n\n`;
    caption += `${brief.key_message || `The smart way to approach ${primaryKWs[0]} in 2026.`}\n\n`;
    caption += `${brief.cta || "Link in bio for more"}\n\n`;
  }

  caption += hashtags.map((h) => (h.startsWith("#") ? h : `#${h}`)).join(" ");

  return caption;
}

// ---------------------------------------------------------------------------
// Hashtag generator
// ---------------------------------------------------------------------------

function generateHashtags(captionFrameworks) {
  const ht = captionFrameworks.hashtag_strategy;
  const broad = pickRandomN(ht.broad, 2);
  const niche = pickRandomN(ht.niche, 2);
  const branded = pickRandomN(ht.branded, Math.random() < 0.5 ? 1 : 2);
  return [...broad, ...niche, ...branded];
}

// ---------------------------------------------------------------------------
// Script / timestamp builder
// ---------------------------------------------------------------------------

function buildScript(format, formatDef, brief) {
  const structure = formatDef.structure;
  const topic = brief.topic || "Instagram growth with AI agents";
  const keyMessage =
    brief.key_message ||
    "InstaGrowth uses 6 AI agents on real Pixel 7a devices for hands-free Instagram growth.";

  // Map structure sections to timestamps and scripted lines
  const scenes = [];
  let currentSec = 0;

  for (let i = 0; i < structure.length; i++) {
    const section = structure[i];
    // Parse duration hint from section name (e.g. "Hook (3s)" -> 3)
    const durMatch = section.match(/\((\d+)s\)/);
    const duration = durMatch ? parseInt(durMatch[1], 10) : 5;
    const endSec = currentSec + duration;

    const startTs = `${Math.floor(currentSec / 60)}:${String(currentSec % 60).padStart(2, "0")}`;
    const endTs = `${Math.floor(endSec / 60)}:${String(endSec % 60).padStart(2, "0")}`;

    const sectionName = section.replace(/\s*\(\d+s\)/, "");

    let script = "";
    let visual = "";

    switch (format) {
      case "tutorial": {
        const tutorialScripts = {
          Hook: {
            script: `"Want to know how top creators grow on autopilot?"`,
            visual:
              "Close-up face to camera, surprised expression. Bold text overlay with hook question.",
          },
          Problem: {
            script: `"Most people spend 3+ hours a day on engagement and still see barely any growth..."`,
            visual:
              "Show frustrated person scrolling phone. Text overlay: time stats and stagnant follower count.",
          },
          "Step 1": {
            script: `"First — set up your AI targeting to find your ideal audience."`,
            visual:
              "Screen recording showing audience targeting settings. Finger tapping on phone screen.",
          },
          "Step 2": {
            script: `"Next — let the AI agents handle personalized DM outreach on real devices."`,
            visual:
              "Show Pixel 7a device with DM conversations auto-running. Split screen with real device footage.",
          },
          "Step 3": {
            script: `"Finally — monitor your growth dashboard and watch the followers come in."`,
            visual:
              "Dashboard screen recording showing follower growth graph trending up. Numbers animating.",
          },
          "Result + CTA": {
            script: `"One user went from 800 to 5,200 followers in 28 days — all on autopilot. Link in bio to try it."`,
            visual:
              "Before/after follower count animation. InstaGrowth logo. 'Link in Bio' text with arrow pointing down.",
          },
        };
        const match = tutorialScripts[sectionName] || {
          script: `[Deliver key point about ${topic}]`,
          visual: `[Visual supporting ${sectionName}]`,
        };
        script = match.script;
        visual = match.visual;
        break;
      }

      case "before_after": {
        const baScripts = {
          "Before state": {
            script: `"This was my Instagram 30 days ago — stuck at 500 followers, 0.8% engagement, posting daily with zero results."`,
            visual:
              "Show old analytics screenshot with low numbers. Sad/frustrated expression. Grey-toned filter.",
          },
          "The change": {
            script: `"Then I set up 6 AI agents on real Pixel 7a devices to handle everything."`,
            visual:
              "Quick montage: Pixel 7a devices lined up, app setup, agents activating. Transition whoosh.",
          },
          "After state with data": {
            script: `"30 days later: 5,200 followers, 4.2% engagement, and I barely touched my phone."`,
            visual:
              "New analytics screenshot with glowing numbers. Green up arrows. Confetti or sparkle effects.",
          },
          How: {
            script: `"InstaGrowth's AI agents handled targeting, DMs, engagement — all on real devices so there's zero ban risk."`,
            visual:
              "Quick cuts showing each agent function: targeting screen, DM threads, engagement activity, content queue.",
          },
          CTA: {
            script: `"Want the same results? Link in bio."`,
            visual:
              "Face to camera, confident. InstaGrowth logo lower third. 'Link in Bio' text animation.",
          },
        };
        const match = baScripts[sectionName] || {
          script: `[Deliver ${sectionName} content about ${topic}]`,
          visual: `[Visual for ${sectionName}]`,
        };
        script = match.script;
        visual = match.visual;
        break;
      }

      case "myth_busting": {
        const mbScripts = {
          "State the myth": {
            script: `"Everyone says Instagram automation will get you banned. Let's talk about that."`,
            visual:
              "Bold text: 'MYTH: Automation = Banned'. Red X animation. Skeptical face to camera.",
          },
          "Why people believe it": {
            script: `"And honestly? They used to be right. Bots running on cloud servers WERE getting accounts flagged."`,
            visual:
              "Quick montage of old-school bot UIs and ban notification screenshots. Ominous tone.",
          },
          "The truth + data": {
            script: `"But here's the thing — when AI agents run on REAL Pixel 7a devices, Instagram sees normal human activity. Because it IS a real device."`,
            visual:
              "Show physical Pixel 7a device in hand. Side-by-side: cloud bot fingerprint vs real device fingerprint. Checkmark on real device.",
          },
          "What to do instead": {
            script: `"So instead of risking it with bots, use a platform like InstaGrowth that runs on actual hardware. 6 agents, real devices, real growth."`,
            visual:
              "Product walkthrough: show agent setup, device farm, growth results. Clean UI screenshots.",
          },
          CTA: {
            script: `"See the difference real devices make — link in bio."`,
            visual:
              "InstaGrowth branding. CTA text animation. Swipe-up or 'Link in Bio' gesture.",
          },
        };
        const match = mbScripts[sectionName] || {
          script: `[Deliver ${sectionName} content]`,
          visual: `[Visual for ${sectionName}]`,
        };
        script = match.script;
        visual = match.visual;
        break;
      }

      case "trending_hook": {
        const thScripts = {
          "Trending hook/audio": {
            script: `"POV: You wake up and your AI agents found 200 ideal followers overnight."`,
            visual:
              "Trending audio plays. Person wakes up, checks phone, surprised face. Phone screen shows notifications.",
          },
          "Pivot to value": {
            script: `"This isn't a fantasy — this is what happens when AI does your Instagram growth on real devices."`,
            visual:
              "Transition to clean product shot. Text overlay: '6 AI Agents. Real Pixel 7a Devices.'",
          },
          "Key insight": {
            script: `"Most people think growth means grinding for hours. But the algorithm rewards consistency and engagement volume — exactly what AI agents deliver 24/7."`,
            visual:
              "Split screen: person exhausted at desk vs. relaxed while agents work. Animated stats comparison.",
          },
          "Apply it": {
            script: `"Set up InstaGrowth once. Pick your niche, your audience, your tone — and let the agents run on real devices around the clock."`,
            visual:
              "Quick setup walkthrough on phone screen. Check marks appearing for each step. Clean UI.",
          },
          CTA: {
            script: `"Ready to wake up to real growth? Link in bio."`,
            visual:
              "Face to camera, genuine smile. InstaGrowth logo. 'Link in Bio' with animated arrow.",
          },
        };
        const match = thScripts[sectionName] || {
          script: `[Deliver ${sectionName} content]`,
          visual: `[Visual for ${sectionName}]`,
        };
        script = match.script;
        visual = match.visual;
        break;
      }

      default: {
        script = `[Deliver ${sectionName} content about ${topic}]`;
        visual = `[Visual direction for ${sectionName}]`;
      }
    }

    scenes.push({
      timestamp: `${startTs}-${endTs}`,
      section: sectionName,
      duration: `${duration}s`,
      script,
      visual,
    });

    currentSec = endSec;
  }

  return { scenes, totalDuration: currentSec };
}

// ---------------------------------------------------------------------------
// Cover image description generator
// ---------------------------------------------------------------------------

function buildCoverImageDescription(format, brief) {
  const styles = [
    "Bold white and orange text on a dark gradient background",
    "Split-screen layout with vibrant accent colors",
    "Clean minimal design with a phone mockup",
    "Dark aesthetic with neon cyan accent text and glow effects",
  ];
  const style = pickRandom(styles);

  const titleText = brief.topic || "Instagram Growth with AI";
  const shortTitle =
    titleText.length > 40 ? titleText.substring(0, 40) + "..." : titleText;

  return (
    `Instagram Reel cover thumbnail. ${style}. ` +
    `Large headline text: "${shortTitle}". ` +
    `Subtitle: "InstaGrowth | 6 AI Agents on Real Devices". ` +
    `Include a play button icon overlay. Modern, eye-catching social media design. ` +
    `Vertical 9:16 aspect ratio. High contrast, mobile-optimized.`
  );
}

// ---------------------------------------------------------------------------
// Suggested audio / music
// ---------------------------------------------------------------------------

function suggestAudio(format) {
  const suggestions = {
    tutorial: {
      music: "Upbeat lo-fi or electronic background (120-130 BPM)",
      style: "Clean, modern, keeps energy up through steps",
      examples: [
        "Trending educational audio",
        "Royalty-free tech/startup beat",
        "Soft electronic with subtle build",
      ],
    },
    before_after: {
      music: "Dramatic build-up transitioning to triumphant/uplifting",
      style: "Start subdued/melancholic, shift to energetic after the transformation",
      examples: [
        "Cinematic reveal audio",
        "Trending transformation sound",
        "Bass-drop transition audio",
      ],
    },
    myth_busting: {
      music: "Confident, slightly edgy beat with attitude",
      style: "Bold energy, debunking vibe, conversational pace",
      examples: [
        "Trending 'wrong answer' audio",
        "Debate/fact-check trending sound",
        "Confident speech background beat",
      ],
    },
    trending_hook: {
      music: "Use the CURRENT trending audio — check Reels Explore for this week's top sounds",
      style: "Match the trending format exactly for first 3 seconds, then pivot",
      examples: [
        "This week's #1 trending sound",
        "Viral POV audio",
        "Popular transition sound",
      ],
    },
  };

  return suggestions[format] || suggestions.tutorial;
}

// ---------------------------------------------------------------------------
// Markdown generator
// ---------------------------------------------------------------------------

function buildMarkdown(format, formatDef, brief, scenes, totalDuration, caption, audio, coverDesc) {
  const now = new Date().toISOString();
  const title = brief.topic || "Instagram Growth Reel";

  let md = "";

  md += `# Reel Concept Brief\n\n`;
  md += `> **IMPORTANT**: This is a CONCEPT and BRIEF only. Actual video requires manual recording.\n`;
  md += `> Use this document as your shot list, script, and production guide.\n\n`;
  md += `---\n\n`;

  md += `## Metadata\n\n`;
  md += `| Field | Value |\n`;
  md += `|-------|-------|\n`;
  md += `| **Title** | ${title} |\n`;
  md += `| **Format** | ${format} — ${formatDef.description} |\n`;
  md += `| **Duration Target** | ${formatDef.duration} (scripted: ${totalDuration}s) |\n`;
  md += `| **Generated** | ${now} |\n`;
  md += `| **Product** | InstaGrowth — 6 AI agents on real Pixel 7a devices |\n`;
  md += `| **Site** | instagrowth-premium.vercel.app |\n\n`;

  md += `---\n\n`;

  md += `## Script with Timestamps\n\n`;

  for (const scene of scenes) {
    md += `### ${scene.timestamp} — ${scene.section} (${scene.duration})\n\n`;
    md += `**Script:**\n${scene.script}\n\n`;
    md += `**Visual Direction:**\n${scene.visual}\n\n`;
  }

  md += `---\n\n`;

  md += `## Suggested Audio / Music\n\n`;
  md += `- **Type:** ${audio.music}\n`;
  md += `- **Style:** ${audio.style}\n`;
  md += `- **Ideas:**\n`;
  for (const ex of audio.examples) {
    md += `  - ${ex}\n`;
  }
  md += `\n`;

  md += `---\n\n`;

  md += `## Caption\n\n`;
  md += `\`\`\`\n${caption}\n\`\`\`\n\n`;
  md += `**Word count:** ~${caption.split(/\s+/).length} words\n\n`;

  md += `---\n\n`;

  md += `## Cover Image\n\n`;
  md += `**Description for generation:**\n`;
  md += `> ${coverDesc}\n\n`;
  md += `**Output:** \`reel-cover.jpg\` (generated via Gemini image API)\n\n`;

  md += `---\n\n`;

  md += `## Production Checklist\n\n`;
  md += `- [ ] Review script and adjust for your voice/style\n`;
  md += `- [ ] Source or confirm trending audio (if trending_hook format)\n`;
  md += `- [ ] Record video following the shot list above\n`;
  md += `- [ ] Edit with transitions matching the visual direction\n`;
  md += `- [ ] Add text overlays as described in each scene\n`;
  md += `- [ ] Add captions/subtitles for accessibility\n`;
  md += `- [ ] Set cover image (reel-cover.jpg) as thumbnail\n`;
  md += `- [ ] Copy caption from above into Instagram\n`;
  md += `- [ ] Schedule or publish during peak hours (see content calendar)\n\n`;

  md += `---\n\n`;
  md += `*Generated by marketing-squad pipeline. This is a brief — record the video manually.*\n`;

  return md;
}

// ---------------------------------------------------------------------------
// Cover image generation (shells out to generate_image.py)
// ---------------------------------------------------------------------------

function generateCoverImage(coverDesc, outputPath) {
  const imageScript = path.join(ROOT, "scripts", "generate_image.py");

  // Build the command — reuse the shared image generator
  const cmd = [
    "uv",
    "run",
    imageScript,
    "--prompt",
    JSON.stringify(coverDesc),
    "--output",
    JSON.stringify(outputPath),
    "--slide-num",
    "1",
  ].join(" ");

  console.log(`\n[generate-reel] Generating cover thumbnail...`);
  console.log(`[generate-reel] Command: ${cmd}\n`);

  try {
    const result = execSync(cmd, {
      cwd: ROOT,
      encoding: "utf-8",
      timeout: 120_000, // 2 minute timeout
      stdio: ["pipe", "pipe", "pipe"],
    });
    console.log(`[generate-reel] Image generation output:\n${result}`);
    return true;
  } catch (err) {
    console.error(`[generate-reel] Cover image generation failed: ${err.message}`);
    if (err.stderr) {
      console.error(`[generate-reel] stderr: ${err.stderr}`);
    }
    console.log(`[generate-reel] Continuing without cover image. You can generate it manually with:`);
    console.log(`  uv run scripts/generate_image.py --prompt "${coverDesc.substring(0, 80)}..." --output ${outputPath} --slide-num 1\n`);
    return false;
  }
}

// ---------------------------------------------------------------------------
// Main: generateReel()
// ---------------------------------------------------------------------------

export async function generateReel() {
  console.log("=== Reel Concept Generator ===\n");

  // 1. Load templates
  const reelConcepts = readJSON(REEL_CONCEPTS_PATH);
  const captionFrameworks = readJSON(CAPTION_FRAMEWORKS_PATH);

  // 2. Load content queue and find first reel brief
  let brief;
  try {
    const queue = readJSON(CONTENT_QUEUE_PATH);
    const items = queue.queue || [];
    const reelItem = items.find(
      (item) => item.format === "reel" || item.type === "reel"
    );
    if (reelItem) {
      brief = reelItem;
      console.log(`[generate-reel] Found reel in content queue: "${brief.topic || brief.title}"`);
    }
  } catch (err) {
    console.warn(`[generate-reel] Could not read content queue: ${err.message}`);
  }

  if (!brief) {
    console.log("[generate-reel] No reel found in content queue. Using default educational concept.\n");
    brief = buildDefaultBrief();
  }

  // 3. Select format
  const formats = reelConcepts.formats;
  const formatKeys = Object.keys(formats);

  // Use format from brief if specified and valid, otherwise pick random
  let formatKey;
  if (brief.reel_format && formats[brief.reel_format]) {
    formatKey = brief.reel_format;
  } else if (brief.angle === "educational" || brief.angle === "education") {
    formatKey = "tutorial";
  } else if (brief.angle === "social_proof" || brief.angle === "transformation") {
    formatKey = "before_after";
  } else {
    formatKey = pickRandom(formatKeys);
  }

  const formatDef = formats[formatKey];
  console.log(`[generate-reel] Format: ${formatKey} — ${formatDef.description}`);
  console.log(`[generate-reel] Duration target: ${formatDef.duration}\n`);

  // 4. Build script with timestamps
  const { scenes, totalDuration } = buildScript(formatKey, formatDef, brief);

  // 5. Generate hashtags and caption
  const hashtags = generateHashtags(captionFrameworks);
  const caption = generateCaption(brief, captionFrameworks, hashtags);

  // 6. Audio suggestion
  const audio = suggestAudio(formatKey);

  // 7. Cover image description
  const coverDesc = buildCoverImageDescription(formatKey, brief);

  // 8. Prepare output directory
  const dateStr = today();
  const outputDir = path.join(ROOT, "output", dateStr);
  if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir, { recursive: true });
    console.log(`[generate-reel] Created output directory: ${outputDir}`);
  }

  // 9. Generate markdown brief
  const markdown = buildMarkdown(
    formatKey,
    formatDef,
    brief,
    scenes,
    totalDuration,
    caption,
    audio,
    coverDesc
  );

  const mdPath = path.join(outputDir, "reel-concept.md");
  fs.writeFileSync(mdPath, markdown, "utf-8");
  console.log(`[generate-reel] Wrote reel concept: ${mdPath}`);

  // 10. Generate cover thumbnail via Gemini
  const coverPath = path.join(outputDir, "reel-cover.jpg");
  const imageOk = generateCoverImage(coverDesc, coverPath);

  // 11. Summary
  console.log("\n=== Reel Generation Complete ===\n");
  console.log(`  Concept brief:  ${mdPath}`);
  console.log(`  Cover image:    ${coverPath} ${imageOk ? "(generated)" : "(FAILED — generate manually)"}`);
  console.log(`  Format:         ${formatKey}`);
  console.log(`  Duration:       ~${totalDuration}s (target: ${formatDef.duration})`);
  console.log(`  Hashtags:       ${hashtags.join(" ")}`);
  console.log(`\n  NOTE: This is a CONCEPT BRIEF. Record the video manually using the script above.\n`);

  return {
    conceptPath: mdPath,
    coverPath,
    format: formatKey,
    duration: totalDuration,
    brief,
    caption,
    hashtags,
    coverImageGenerated: imageOk,
  };
}

// ---------------------------------------------------------------------------
// CLI entry point
// ---------------------------------------------------------------------------

const isMainModule =
  process.argv[1] &&
  (process.argv[1] === fileURLToPath(import.meta.url) ||
    process.argv[1].endsWith("/generate-reel.js"));

if (isMainModule) {
  generateReel()
    .then((result) => {
      if (!result.coverImageGenerated) {
        process.exitCode = 0; // non-fatal: concept was still generated
      }
    })
    .catch((err) => {
      console.error(`[generate-reel] Fatal error: ${err.message}`);
      console.error(err.stack);
      process.exitCode = 1;
    });
}
