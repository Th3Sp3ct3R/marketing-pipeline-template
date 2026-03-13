# Marketing Automation Pipeline Template

## How to Use This Template

This is a reusable blueprint for building a persistent, self-improving marketing automation pipeline for any product or brand. Follow these steps to deploy it for a new client:

1. **Copy this template** -- duplicate this file and rename it to `pipeline-plan-<client>.md`.
2. **Fill in all `{{VARIABLES}}`** -- search for every `{{...}}` placeholder and replace it with client-specific values. A complete variable reference is listed in the next section.
3. **Run the scaffold setup** -- execute `bash setup.sh` from the project root. It will create the directory structure, install dependencies, and prompt for API keys.
4. **Configure API keys** -- provide `GEMINI_API_KEY`, `UPLOADPOST_TOKEN`, and `UPLOADPOST_USER` when prompted (or add them directly to `.env`).
5. **Start the pipeline** -- run `pm2 start ecosystem.config.js` to register the process, then verify with `pm2 list`.

Once running, the pipeline generates content daily, publishes automatically, tracks analytics, and feeds learnings back into the next day's content decisions.

---

## Variable Reference

| Variable | Description | Example |
|---|---|---|
| `{{PRODUCT_NAME}}` | Product or brand name | Acme Growth Tool |
| `{{SITE_URL}}` | Main website or landing page URL | https://acme-growth.vercel.app |
| `{{INSTAGRAM_HANDLE}}` | Instagram handle (without @) | acmegrowth |
| `{{TIKTOK_HANDLE}}` | TikTok handle (without @) | acmegrowth |
| `{{PRODUCT_DESCRIPTION}}` | One-line product description | AI-powered lead generation platform for Instagram marketers |
| `{{NICHE}}` | Market niche or vertical | Instagram growth / lead generation |
| `{{KEY_FEATURES}}` | Bullet list of key product features | See example below |
| `{{DIFFERENTIATORS}}` | What makes the product unique vs competitors | See example below |
| `{{CONTENT_PILLARS}}` | Content pillar breakdown with percentages | See example below |
| `{{FORMAT_MIX}}` | Format ratio across content types | 40% Carousel / 25% Reel / 20% Story / 15% Single |
| `{{CONTENT_RATIO}}` | Thought leadership vs product promotion split | 70/30 |
| `{{PRICING_TIERS}}` | Pricing structure summary | Free / Pro $29/mo / Enterprise $99/mo |
| `{{TARGET_AUDIENCE}}` | Ideal customer profile | SMB owners, 25-45, running service businesses, active on Instagram |

### Example Variable Values

**{{KEY_FEATURES}}:**
```
- Feature A: description
- Feature B: description
- Feature C: description
```

**{{DIFFERENTIATORS}}:**
```
- Unlike competitors, we do X
- Only platform that offers Y
- Z technology gives us an edge
```

**{{CONTENT_PILLARS}}:**
```
- Educational: 35%
- Social Proof: 25%
- Product Demos: 20%
- Behind the Scenes: 10%
- Community: 10%
```

---

## Context

The marketing-squad team of agents has delivered strategy documents (growth playbook, SEO audit, keyword strategy, Instagram strategy, 30-day content calendar, social strategy, content cascade, campaign framework). Now we need to build the **persistent automation infrastructure** -- a full content pipeline covering all 4 formats (carousels, Reels, Stories, single posts) that runs daily without human intervention.

**Product**: {{PRODUCT_NAME}} -- {{PRODUCT_DESCRIPTION}}. The canonical site is {{SITE_URL}}.

**Target audience**: {{TARGET_AUDIENCE}}

**Content strategy**: {{CONTENT_RATIO}} split -- thought leadership ({{NICHE}} education, authority building) / product promotion ({{PRODUCT_NAME}} features, results, social proof). Mix of both, not pure sales.

**Format mix**: {{FORMAT_MIX}}

**Content pillars**:
{{CONTENT_PILLARS}}

**Key features**:
{{KEY_FEATURES}}

**Differentiators**:
{{DIFFERENTIATORS}}

**Pricing**:
{{PRICING_TIERS}}

## What Exists (Pre-Implementation Checklist)

Before starting, verify the current environment:

- [ ] PM2 installed and running
- [ ] Node.js v20+ available
- [ ] Python 3.11+ available
- [ ] Playwright installed
- [ ] uv (Python package manager) installed
- [ ] Project directory created at the target path
- [ ] Strategy documents completed (growth playbook, SEO audit, keyword strategy, Instagram strategy, content calendar, social strategy, content cascade, campaign framework)
- [ ] Existing cron patterns documented (to avoid conflicts)

**Not yet created (this plan builds them):**
- Content generation scripts (carousel, reel, story, single post)
- API key configuration
- Pipeline orchestrator
- Analytics and learning system

## What We're Building

### Project Structure
```
{{PROJECT_ROOT}}/
├── package.json                    # Node dependencies
├── requirements.txt                # Python dependencies
├── .env                            # API keys (gitignored)
├── .gitignore
├── setup.sh                        # Interactive setup script
├── ecosystem.config.js             # PM2 process config
├── scripts/
│   ├── analyze-web.js              # Playwright website scraper
│   ├── generate-slides.sh          # Orchestrates 6-slide carousel generation
│   ├── generate_image.py           # Gemini API image generator
│   ├── generate-reel.js            # Reel concept + caption generator
│   ├── generate-story.js           # Story slide + poll/quiz generator
│   ├── generate-single-post.js     # Single image post + caption generator
│   ├── publish-content.js          # Unified Upload-Post publisher (all formats)
│   ├── check-analytics.sh          # Upload-Post analytics fetcher
│   └── learn-from-analytics.js     # Learning system updater
├── pipeline/
│   ├── content-engine.js           # Main pipeline orchestrator (PM2 runs this)
│   ├── scheduler.js                # Cron scheduler with optimal time logic
│   └── content-planner.js          # Reads content-calendar.md, picks today's format + topic
├── templates/
│   ├── carousel-hooks.json         # Hook templates by category (education, product, social proof)
│   ├── reel-concepts.json          # Reel format templates (tutorial, before/after, myth-busting)
│   ├── story-templates.json        # Story templates (poll, quiz, countdown, BTS)
│   └── caption-frameworks.json     # Caption structures by content type
├── data/
│   ├── learnings.json              # Persistent learning database
│   ├── post-history.json           # Rolling 100-post history
│   ├── slide-prompts.json          # Prompt-to-performance correlation
│   └── content-queue.json          # Upcoming scheduled content
├── output/                         # Generated content (gitignored)
│   └── YYYY-MM-DD/
│       ├── slide-1.jpg ... slide-6.jpg  (carousels)
│       ├── reel-concept.md              (reels - concept + script)
│       ├── story-slides/                (stories)
│       ├── single-post.jpg              (single posts)
│       ├── caption.txt
│       └── post-info.json
├── docs/                           # Strategy docs (already exist)
│   ├── growth-playbook.md
│   ├── seo-audit.md
│   ├── keyword-strategy.md
│   ├── instagram-strategy.md
│   ├── content-calendar.md
│   ├── social-strategy.md
│   ├── content-cascade.md
│   └── campaign-framework.md
└── logs/
    └── pipeline.log
```

## Implementation Steps

### Step 1: Project Scaffold and Environment Setup
- Create the full directory structure shown above
- `package.json` with: playwright, node-fetch, node-cron, dotenv, winston, sharp (image processing)
- `requirements.txt`: google-generativeai, Pillow, requests
- `.env` template with placeholder keys:
  ```
  GEMINI_API_KEY=your_key_here
  UPLOADPOST_TOKEN=your_token_here
  UPLOADPOST_USER=your_username_here
  SITE_URL={{SITE_URL}}
  PRODUCT_NAME={{PRODUCT_NAME}}
  INSTAGRAM_HANDLE={{INSTAGRAM_HANDLE}}
  TIKTOK_HANDLE={{TIKTOK_HANDLE}}
  ```
- `.gitignore` for output/, .env, node_modules/
- Move existing strategy docs into `docs/` (if not already there)
- Initialize `data/learnings.json`, `data/content-queue.json` with empty structures
- Populate `templates/` with hook, reel, story, and caption template libraries customized for {{NICHE}}
- Interactive `setup.sh` that prompts for API keys, installs deps, verifies connectivity

### Step 2: Website Analyzer (`scripts/analyze-web.js`)
- Playwright script targeting {{SITE_URL}}
- Extracts: brand info, key features, pricing tiers, stats, differentiators
- Outputs `data/analysis.json`
- Refreshed weekly (not daily) -- cached locally
- Reusable for any URL passed as argument

### Step 3: Content Planner (`pipeline/content-planner.js`)
- Reads `docs/content-calendar.md` to determine today's format and topic
- Applies {{CONTENT_RATIO}} thought leadership / product promotion ratio
- Format rotation: follows the {{FORMAT_MIX}} distribution
- Cross-references `data/learnings.json` for what performs best
- Outputs today's content brief to `data/content-queue.json`
- Content pillars: {{CONTENT_PILLARS}}

### Step 4: Carousel Generator
**`scripts/generate_image.py`** -- Gemini API image generator
- Uses google-generativeai SDK
- Model: gemini-2.0-flash-exp (or latest image-capable model)
- Slide 1: text-to-image (establishes visual DNA)
- Slides 2-6: image-to-image with slide-1 as reference for coherence
- Output: 768x1376 JPG (9:16 vertical), no text in bottom 20%
- Retry up to 3x on API failure

**`scripts/generate-slides.sh`** -- Orchestrator
- Calls generate_image.py 6 times via uv
- Uses content brief from content-planner for slide text and visual direction
- 6-slide arc: Hook -> Problem -> Agitation -> Solution -> Feature -> CTA
- Reads `templates/carousel-hooks.json` for hook style selection
- Creates dated output dir, converts PNG to JPG

### Step 5: Reel Generator (`scripts/generate-reel.js`)
- Generates reel concept and script based on content brief
- Formats: tutorial walkthrough, before/after results, myth-busting, trending audio hook
- Outputs: reel-concept.md (script, visual direction, audio suggestion, hashtags)
- Generates cover image via Gemini for the reel thumbnail
- NOTE: Actual video creation requires manual recording or additional tooling -- this generates the complete brief and caption for manual or future automated execution

### Step 6: Story Generator (`scripts/generate-story.js`)
- Generates 3-5 story slides based on content brief
- Types: poll/quiz engagement, countdown to feature launch, BTS glimpse, tip of the day
- Generates slide images via Gemini (1080x1920 format)
- Includes interactive element specs (poll options, quiz answers, emoji sliders)
- Outputs to story-slides/ directory

### Step 7: Single Post Generator (`scripts/generate-single-post.js`)
- Generates one high-impact image based on content brief
- Types: quote graphic, stat highlight, meme/relatable, product screenshot
- Image via Gemini (1080x1080 square format)
- Keyword-rich caption (algorithm-optimized: keywords > hashtags)
- 3-7 targeted hashtags relevant to {{NICHE}}

### Step 8: Unified Publisher (`scripts/publish-content.js`)
- Single publisher for ALL formats via Upload-Post API
- Carousels: POST /api/upload_photos with photos[] + platform[]=tiktok&platform[]=instagram
- Single posts: POST /api/upload_photos with single photo
- Stories: POST /api/upload_stories (if supported) or flag for manual posting
- Reels: POST /api/upload_videos (if supported) or flag for manual posting
- All posts: auto_add_music=true, privacy_level=PUBLIC_TO_EVERYONE
- Saves request_id to post-info.json for analytics tracking
- Falls back gracefully if format not supported by API -- queues for manual posting

### Step 9: Analytics and Learning System
**`scripts/check-analytics.sh`** -- Fetcher
- Profile analytics: GET /api/analytics/{user}?platforms=tiktok,instagram
- Per-post analytics: GET /api/uploadposts/post-analytics/{request_id}
- Impressions breakdown: GET /api/uploadposts/total-impressions/{user}

**`scripts/learn-from-analytics.js`** -- Learner
- Updates learnings.json: best hooks, optimal times, winning styles, format performance
- Tracks performance BY FORMAT (carousel vs reel vs story vs single) to optimize the mix
- Rolling 100-post history
- Generates actionable recommendations for next day's content

### Step 10: Pipeline Orchestrator (`pipeline/content-engine.js`)
- Main entry point -- PM2 runs this
- Daily pipeline:
  1. Read learnings.json for recommendations
  2. Run content-planner.js to pick today's format and topic
  3. Run analyze-web.js if stale (>7 days old)
  4. Generate content based on format (carousel/reel/story/single post)
  5. Publish via publish-content.js
  6. Fetch analytics for yesterday's post (24h delay for data)
  7. Update learnings via learn-from-analytics.js
  8. Log everything to logs/pipeline.log
- Scheduler: node-cron, default 10 AM PT, adjusts based on learnings.json bestTimes
- Error handling: logs failures, does not crash -- skips to next day

### Step 11: PM2 Configuration (`ecosystem.config.js`)
- Process name: `marketing-engine`
- Cron restart: daily at optimal time
- Log rotation: 7 days retention
- Environment: loads from .env
- Max restarts: 3 per day
- Integrates alongside any existing PM2 services

## API Keys Required (User Action)

| Key | Where to Get It | Cost |
|---|---|---|
| `GEMINI_API_KEY` | https://aistudio.google.com/app/apikey | Free tier available |
| `UPLOADPOST_TOKEN` | https://upload-post.com -> Dashboard -> API Keys | Free tier available |
| `UPLOADPOST_USER` | Upload-Post account username | N/A |

## Verification Checklist

After implementation, verify each component works independently before running the full pipeline:

1. `node scripts/analyze-web.js {{SITE_URL}}` -- produces `data/analysis.json`
2. `node pipeline/content-planner.js` -- outputs today's content brief
3. `python3 scripts/generate_image.py --slide 1 --prompt "test"` -- produces a JPG
4. `bash scripts/generate-slides.sh` -- produces 6 slides in `output/YYYY-MM-DD/`
5. `node scripts/generate-reel.js` -- produces `reel-concept.md`
6. `node scripts/generate-story.js` -- produces story slides
7. `node scripts/generate-single-post.js` -- produces single post image
8. `node scripts/publish-content.js` -- returns request_id from Upload-Post (needs API keys)
9. `pm2 start ecosystem.config.js` -- registers marketing-engine process
10. `pm2 list` -- shows marketing-engine alongside existing services
11. After 24h: `data/learnings.json` contains first post analytics

## What This Achieves

- **Daily multi-format content** (carousel + reel + story + single post) to Instagram + TikTok
- **{{CONTENT_RATIO}} content mix** -- thought leadership builds authority, product posts drive signups
- **Self-improving** -- analytics feed back into content selection, timing, and format mix
- **PM2 managed** -- auto-restart, logs, monitoring alongside existing services
- **Content-calendar driven** -- follows the 30-day plan, adapts based on performance
- **Graceful degradation** -- auto-publishes what the API supports, queues the rest for manual posting
- **Scalable** -- add platforms, increase frequency, or add more content types later

## Build Order (Parallel Where Possible)

1. **Step 1** -- Scaffold (must be first)
2. **Steps 2-7 in parallel** -- all generators are independent
3. **Step 8** -- Publisher (depends on generators existing)
4. **Step 9** -- Analytics (depends on publisher)
5. **Steps 10-11** -- Orchestrator + PM2 (ties everything together)

Estimated implementation: spawn 3-4 agents in parallel for Steps 2-7, then sequential for 8-11.
