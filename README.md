# Marketing Automation Pipeline -- Operations Guide

This document covers everything needed to operate, maintain, and customize the marketing automation pipeline. Hand this to any team member who will manage the system day-to-day.

---

## Table of Contents

1. [What the Pipeline Does](#what-the-pipeline-does)
2. [Architecture Overview](#architecture-overview)
3. [Setup Instructions](#setup-instructions)
4. [Daily Operation Flow](#daily-operation-flow)
5. [Scripts Reference](#scripts-reference)
6. [Configuration (.env Variables)](#configuration)
7. [Template System](#template-system)
8. [Learning System](#learning-system)
9. [PM2 Management](#pm2-management)
10. [Troubleshooting](#troubleshooting)
11. [Customizing for Other Clients](#customizing-for-other-clients)

---

## What the Pipeline Does

This is a fully automated content marketing system that:

- **Generates** daily social media content across 4 formats: carousels (6-slide), Reels (concept + script), Stories (3-5 slides with interactive elements), and single posts.
- **Publishes** automatically to Instagram and TikTok via the Upload-Post API.
- **Tracks** post-level and profile-level analytics for every piece of content.
- **Learns** from performance data and adjusts future content decisions (topics, formats, timing, hooks) accordingly.
- **Runs autonomously** via PM2 -- no daily human intervention required after initial setup.

The system follows a configurable content ratio (e.g., 70% thought leadership / 30% product promotion) and distributes posts across formats according to a configurable mix (e.g., 40% carousels, 25% Reels, 20% Stories, 15% single posts).

---

## Architecture Overview

```
                    +-----------------------+
                    |   ecosystem.config.js |
                    |       (PM2)           |
                    +-----------+-----------+
                                |
                                v
                    +-----------+-----------+
                    |  content-engine.js    |    <-- Main orchestrator
                    |  (pipeline/)          |
                    +-----------+-----------+
                                |
              +-----------------+-----------------+
              |                 |                 |
              v                 v                 v
     +--------+------+  +------+-------+  +------+--------+
     | content-       |  | analyze-     |  | learn-from-   |
     | planner.js     |  | web.js       |  | analytics.js  |
     | (pipeline/)    |  | (scripts/)   |  | (scripts/)    |
     +--------+-------+  +------+-------+  +------+--------+
              |                 |                 ^
              v                 v                 |
     +--------+---------+   +--+---+     +-------+--------+
     | Format generators |   | data/|     | check-         |
     | (scripts/)        |   |      |     | analytics.sh   |
     +--------+----------+   +------+     +----------------+
              |
    +---------+---------+---------+
    |         |         |         |
    v         v         v         v
 Carousel   Reel     Story    Single
 Generator  Gen      Gen      Post Gen
    |         |         |         |
    +---------+---------+---------+
              |
              v
     +--------+---------+
     | publish-content.js|  --> Upload-Post API --> Instagram + TikTok
     +-------------------+
```

**Data flow**: Content planner decides what to create -> Generator builds it -> Publisher posts it -> Analytics tracks it -> Learner feeds insights back to the planner.

---

## Setup Instructions

### Prerequisites

- Node.js v20 or later
- Python 3.11 or later
- PM2 (`npm install -g pm2`)
- Playwright (`npx playwright install`)
- uv (Python package manager: `curl -LsSf https://astral.sh/uv/install.sh | sh`)

### Initial Setup

1. **Run the setup script:**
   ```bash
   cd /path/to/marketing-squad
   bash setup.sh
   ```
   The script will:
   - Create all directories (scripts/, pipeline/, templates/, data/, output/, logs/)
   - Install Node.js dependencies from package.json
   - Install Python dependencies from requirements.txt via uv
   - Prompt you for API keys (GEMINI_API_KEY, UPLOADPOST_TOKEN, UPLOADPOST_USER)
   - Write them to `.env`
   - Run a connectivity check against both APIs
   - Initialize empty data files (learnings.json, content-queue.json, post-history.json)

2. **Verify the setup:**
   ```bash
   # Test the website analyzer
   node scripts/analyze-web.js https://your-site.com

   # Test image generation
   python3 scripts/generate_image.py --slide 1 --prompt "test image"

   # Test the content planner
   node pipeline/content-planner.js
   ```

3. **Start the pipeline:**
   ```bash
   pm2 start ecosystem.config.js
   pm2 save
   ```

### API Keys

| Key | Purpose | Where to Get It |
|---|---|---|
| `GEMINI_API_KEY` | AI image generation via Google Gemini | https://aistudio.google.com/app/apikey |
| `UPLOADPOST_TOKEN` | Publishing to Instagram/TikTok via Upload-Post | https://upload-post.com -> Dashboard -> API Keys |
| `UPLOADPOST_USER` | Upload-Post account identifier | Your Upload-Post account username |

All keys go in the `.env` file at the project root. This file is gitignored.

---

## Daily Operation Flow

When the pipeline runs each day (default: 10 AM PT), it executes the following sequence:

| Step | Component | What Happens |
|---|---|---|
| 1 | content-engine.js | Reads learnings.json for yesterday's recommendations |
| 2 | content-planner.js | Picks today's format (carousel/reel/story/single) and topic based on the content calendar, content ratio, and past performance |
| 3 | analyze-web.js | Refreshes website data if the cache is older than 7 days |
| 4 | Generator (varies) | Creates the content -- images, captions, hashtags, scripts |
| 5 | publish-content.js | Uploads to Instagram and TikTok via Upload-Post API |
| 6 | check-analytics.sh | Fetches analytics for yesterday's post (24h delay for data to populate) |
| 7 | learn-from-analytics.js | Updates learnings.json with new insights |
| 8 | Logging | Writes the full run summary to logs/pipeline.log |

If any step fails, the pipeline logs the error and continues to the next step. It will not crash or require a restart.

### What Gets Created Each Day

Depending on the format rotation, one of these output sets appears in `output/YYYY-MM-DD/`:

- **Carousel day**: slide-1.jpg through slide-6.jpg, caption.txt, post-info.json
- **Reel day**: reel-concept.md (script + visual direction), cover image, caption.txt, post-info.json
- **Story day**: story-slides/ directory (3-5 images), interactive element specs, post-info.json
- **Single post day**: single-post.jpg, caption.txt, post-info.json

---

## Scripts Reference

### Content Generation

| Script | Language | Purpose | Usage |
|---|---|---|---|
| `scripts/analyze-web.js` | Node.js | Scrapes the product website using Playwright to extract brand info, features, pricing, and differentiators. Outputs `data/analysis.json`. | `node scripts/analyze-web.js <url>` |
| `scripts/generate-slides.sh` | Bash | Orchestrates 6-slide carousel creation. Calls generate_image.py six times with sequential prompts following a Hook -> Problem -> Agitation -> Solution -> Feature -> CTA arc. | `bash scripts/generate-slides.sh` |
| `scripts/generate_image.py` | Python | Generates a single image via the Gemini API. Supports text-to-image (slide 1) and image-to-image (slides 2-6 for visual coherence). Retries up to 3 times on failure. | `python3 scripts/generate_image.py --slide <n> --prompt "<text>"` |
| `scripts/generate-reel.js` | Node.js | Creates a full reel brief: script, visual direction, audio suggestion, hashtags, and a cover image. | `node scripts/generate-reel.js` |
| `scripts/generate-story.js` | Node.js | Creates 3-5 story slides with interactive elements (polls, quizzes, emoji sliders). Images at 1080x1920. | `node scripts/generate-story.js` |
| `scripts/generate-single-post.js` | Node.js | Creates one high-impact image (1080x1080) with a keyword-rich caption and 3-7 targeted hashtags. | `node scripts/generate-single-post.js` |

### Publishing and Analytics

| Script | Language | Purpose | Usage |
|---|---|---|---|
| `scripts/publish-content.js` | Node.js | Publishes to Instagram and TikTok via Upload-Post API. Handles all formats. Falls back to manual queue if a format is not API-supported. | `node scripts/publish-content.js` |
| `scripts/check-analytics.sh` | Bash | Fetches profile analytics, per-post analytics, and total impressions from the Upload-Post API. | `bash scripts/check-analytics.sh` |
| `scripts/learn-from-analytics.js` | Node.js | Processes analytics data and updates the learning database. Tracks best hooks, optimal times, winning styles, and format-level performance. | `node scripts/learn-from-analytics.js` |

### Pipeline Orchestration

| Script | Language | Purpose | Usage |
|---|---|---|---|
| `pipeline/content-engine.js` | Node.js | Main entry point. Runs the full daily pipeline in sequence. PM2 manages this process. | `node pipeline/content-engine.js` (normally run via PM2) |
| `pipeline/scheduler.js` | Node.js | Cron scheduler with optimal-time logic. Default 10 AM PT, adjusts based on learnings. | Imported by content-engine.js |
| `pipeline/content-planner.js` | Node.js | Reads the content calendar, applies content ratio and format mix, cross-references learnings, and outputs today's content brief. | `node pipeline/content-planner.js` |

---

## Configuration

All configuration lives in the `.env` file at the project root.

### Required Variables

```env
# API Keys
GEMINI_API_KEY=your_gemini_api_key
UPLOADPOST_TOKEN=your_upload_post_token
UPLOADPOST_USER=your_upload_post_username

# Product Configuration
SITE_URL=https://your-product-site.com
PRODUCT_NAME=Your Product Name
INSTAGRAM_HANDLE=your_ig_handle
TIKTOK_HANDLE=your_tiktok_handle
```

### Optional / Advanced Variables

```env
# Scheduling
PIPELINE_CRON_HOUR=10          # Hour to run (24h format, PT timezone)
PIPELINE_CRON_MINUTE=0         # Minute to run
ADAPTIVE_TIMING=true           # Let the learning system adjust post times

# Content Ratios
THOUGHT_LEADERSHIP_PCT=70      # Percentage of thought leadership content
PRODUCT_PROMOTION_PCT=30       # Percentage of product promotion content

# Format Mix
CAROUSEL_PCT=40
REEL_PCT=25
STORY_PCT=20
SINGLE_POST_PCT=15

# Image Generation
GEMINI_MODEL=gemini-2.0-flash-exp
IMAGE_RETRY_COUNT=3
CAROUSEL_WIDTH=768
CAROUSEL_HEIGHT=1376
STORY_WIDTH=1080
STORY_HEIGHT=1920
SINGLE_POST_SIZE=1080

# Publishing
AUTO_ADD_MUSIC=true
PRIVACY_LEVEL=PUBLIC_TO_EVERYONE
PLATFORMS=instagram,tiktok

# Logging
LOG_RETENTION_DAYS=7
LOG_LEVEL=info
```

---

## Template System

The `templates/` directory contains JSON template libraries that guide content generation. These templates are customizable and should be tailored to the brand's voice and niche.

### carousel-hooks.json

Hook templates organized by category. Each hook has a style, opening line pattern, and visual direction.

```json
{
  "education": [
    { "hook": "Most people get {topic} wrong. Here's why.", "visual": "bold text on contrasting background" },
    { "hook": "I analyzed {number} {things}. Here's what I found.", "visual": "data visualization style" }
  ],
  "product": [
    { "hook": "Stop doing {pain_point} manually.", "visual": "before/after split screen" }
  ],
  "social_proof": [
    { "hook": "{result} in {timeframe}. Here's the exact process.", "visual": "results screenshot with overlay" }
  ]
}
```

### reel-concepts.json

Reel format templates with script structures, visual direction, and audio suggestions.

Categories: tutorial walkthrough, before/after results, myth-busting, trending audio hooks.

### story-templates.json

Story templates with interactive element specifications.

Types: poll/quiz engagement, countdown to feature launch, behind-the-scenes glimpse, tip of the day.

### caption-frameworks.json

Caption structures organized by content type. Includes opening hook patterns, body frameworks, CTA variations, and hashtag strategies.

### Customizing Templates

To modify templates for a new brand:

1. Edit the JSON files directly in `templates/`.
2. Keep the same structure (the generators expect specific keys).
3. Add new categories as needed -- generators will randomly select from available options.
4. Test with a manual run: `node scripts/generate-single-post.js` to verify output quality.

---

## Learning System

The pipeline includes a feedback loop that improves content quality over time.

### How It Works

1. **Every post gets tracked.** When content is published, the request_id and metadata are saved to `data/post-history.json`.

2. **Analytics are fetched daily** (with a 24-hour delay for data to populate). The system pulls impressions, reach, engagement rate, saves, and shares for each post.

3. **Patterns are extracted.** The learner (`scripts/learn-from-analytics.js`) identifies:
   - Which hook styles get the most engagement
   - Which posting times drive the most reach
   - Which visual styles perform best
   - Which content formats (carousel vs reel vs story vs single) deliver the best results
   - Which topics resonate with the audience

4. **Insights are stored** in `data/learnings.json` and read by the content planner the next morning.

5. **The planner adapts.** Based on learnings, it may:
   - Favor a format that is outperforming
   - Shift posting time toward the best-performing window
   - Select hook styles that have proven effective
   - Adjust the thought leadership / product promotion ratio

### Data Files

| File | Purpose | Retention |
|---|---|---|
| `data/learnings.json` | Aggregated insights and recommendations | Persistent, continuously updated |
| `data/post-history.json` | Per-post metadata and performance data | Rolling 100 posts |
| `data/slide-prompts.json` | Prompt-to-performance correlation for image generation | Persistent |
| `data/content-queue.json` | Upcoming scheduled content briefs | Overwritten daily |
| `data/analysis.json` | Website scrape data | Refreshed weekly |

### Resetting the Learning System

To start fresh (e.g., after a major brand pivot):

```bash
echo '{"hooks": [], "times": [], "formats": [], "recommendations": []}' > data/learnings.json
echo '[]' > data/post-history.json
echo '{}' > data/slide-prompts.json
```

The system will rebuild its knowledge base over the next 2-4 weeks of operation.

---

## PM2 Management

The pipeline runs as a PM2-managed process named `marketing-engine`.

### Common Commands

```bash
# Start the pipeline
pm2 start ecosystem.config.js

# Check status
pm2 list

# View logs (live tail)
pm2 logs marketing-engine

# View last 100 log lines
pm2 logs marketing-engine --lines 100

# Restart the pipeline
pm2 restart marketing-engine

# Stop the pipeline
pm2 stop marketing-engine

# Remove from PM2 (does not delete files)
pm2 delete marketing-engine

# Save the current process list (survives reboots)
pm2 save

# Resurrect saved processes after reboot
pm2 resurrect
```

### ecosystem.config.js Configuration

```javascript
module.exports = {
  apps: [{
    name: 'marketing-engine',
    script: 'pipeline/content-engine.js',
    cron_restart: '0 10 * * *',        // Daily at 10 AM
    autorestart: false,                  // Cron handles restarts
    max_restarts: 3,
    env: {
      NODE_ENV: 'production'
    },
    log_date_format: 'YYYY-MM-DD HH:mm:ss',
    error_file: 'logs/error.log',
    out_file: 'logs/pipeline.log',
    merge_logs: true,
    log_type: 'json'
  }]
};
```

### Monitoring

```bash
# Real-time dashboard
pm2 monit

# Process details
pm2 describe marketing-engine

# Memory and CPU usage
pm2 list
```

---

## Troubleshooting

### Pipeline did not run today

1. Check if the process is running: `pm2 list`
2. Check logs for errors: `pm2 logs marketing-engine --lines 200`
3. Check the cron schedule: `pm2 describe marketing-engine | grep cron`
4. Manually trigger a run: `node pipeline/content-engine.js`

### Image generation failing

1. Verify your Gemini API key: check `.env` for `GEMINI_API_KEY`
2. Test directly: `python3 scripts/generate_image.py --slide 1 --prompt "simple test"`
3. Check if you have hit the free tier rate limit (Gemini free tier: 15 requests/minute)
4. Verify the model name in `.env` -- `gemini-2.0-flash-exp` or whichever is current
5. Check Python dependencies: `uv pip list | grep google-generativeai`

### Publishing failing

1. Verify Upload-Post credentials in `.env`
2. Test the API directly:
   ```bash
   curl -H "Authorization: Bearer $UPLOADPOST_TOKEN" \
        https://app.upload-post.com/api/analytics/$UPLOADPOST_USER
   ```
3. Check if the account is active at https://upload-post.com
4. Review `output/YYYY-MM-DD/post-info.json` for error details
5. Check if the content was queued for manual posting (some formats may not be API-supported)

### Content planner picking the wrong format

1. Review `data/learnings.json` -- the learning system may be skewing format selection
2. Check `docs/content-calendar.md` -- ensure it covers today's date
3. Reset learnings if needed (see "Resetting the Learning System" above)
4. Manually run the planner: `node pipeline/content-planner.js` and inspect the output

### Website analyzer returning empty data

1. Test the URL directly: `node scripts/analyze-web.js https://your-site.com`
2. Verify the site is accessible (not behind auth, not down)
3. Check if Playwright browsers are installed: `npx playwright install`
4. Delete the stale cache: `rm data/analysis.json` and re-run

### PM2 process keeps restarting

1. Check error logs: `pm2 logs marketing-engine --err --lines 100`
2. Verify `max_restarts` in ecosystem.config.js (default: 3)
3. Look for crash-causing errors in `logs/error.log`
4. Test the pipeline manually first: `node pipeline/content-engine.js`

### Output directory is empty

1. Confirm the pipeline ran: check `logs/pipeline.log`
2. Check the date folder: `ls output/$(date +%Y-%m-%d)/`
3. Run the generator manually for the format you expect:
   ```bash
   bash scripts/generate-slides.sh          # carousel
   node scripts/generate-reel.js            # reel
   node scripts/generate-story.js           # story
   node scripts/generate-single-post.js     # single post
   ```

### General debugging

- All logs go to `logs/pipeline.log` with timestamps
- Each daily run creates a dated output directory in `output/`
- Post metadata is saved to `output/YYYY-MM-DD/post-info.json`
- The pipeline is designed to fail gracefully -- if one step breaks, it logs the error and moves to the next step

---

## Customizing for Other Products / Clients

This pipeline is designed to be reusable. To deploy it for a different product, brand, or client:

1. **Start from the template.** See `docs/PIPELINE-TEMPLATE.md` for a complete templatized version of the pipeline plan with placeholder variables for all client-specific details.

2. **Fill in the variables.** Replace every `{{VARIABLE}}` with the new client's information:
   - `{{PRODUCT_NAME}}`, `{{SITE_URL}}`, `{{INSTAGRAM_HANDLE}}`, `{{TIKTOK_HANDLE}}`
   - `{{PRODUCT_DESCRIPTION}}`, `{{NICHE}}`, `{{TARGET_AUDIENCE}}`
   - `{{KEY_FEATURES}}`, `{{DIFFERENTIATORS}}`, `{{PRICING_TIERS}}`
   - `{{CONTENT_PILLARS}}`, `{{FORMAT_MIX}}`, `{{CONTENT_RATIO}}`

3. **Create a new project directory** and run the scaffold (Step 1 from the template).

4. **Customize the templates.** Edit the JSON files in `templates/` to reflect the new brand's voice, niche terminology, and content style.

5. **Update the content calendar.** Replace `docs/content-calendar.md` with a 30-day plan tailored to the new client.

6. **Configure `.env`** with the new client's API keys and product details.

7. **Run the verification checklist** from the template to confirm everything works.

Each client gets their own independent pipeline instance with its own PM2 process, learning database, and output directory. They do not share state.
