// pipeline/content-engine.js
// Main pipeline orchestrator for the daily marketing engine.
// PM2 runs this file. It schedules and executes the full content pipeline.

import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { readFile, stat, mkdir } from 'node:fs/promises';
import { execSync } from 'node:child_process';
import { config } from 'dotenv';
import winston from 'winston';
import { createScheduler } from './scheduler.js';

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const ROOT = resolve(__dirname, '..');

config({ path: resolve(ROOT, '.env') });

// ---------------------------------------------------------------------------
// Logger (winston) — writes to console + logs/pipeline.log
// ---------------------------------------------------------------------------

// Ensure logs directory exists synchronously at startup
await mkdir(resolve(ROOT, 'logs'), { recursive: true });

const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(
    winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
    winston.format.printf(({ timestamp, level, message }) => {
      return `[${timestamp}] [${level.toUpperCase()}] ${message}`;
    }),
  ),
  transports: [
    new winston.transports.Console(),
    new winston.transports.File({
      filename: resolve(ROOT, 'logs', 'pipeline.log'),
      maxsize: 5 * 1024 * 1024, // 5 MB rotation
      maxFiles: 5,
    }),
    new winston.transports.File({
      filename: resolve(ROOT, 'logs', 'pipeline-error.log'),
      level: 'error',
      maxsize: 5 * 1024 * 1024,
      maxFiles: 3,
    }),
  ],
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function todayStr() {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function yesterdayStr() {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

async function readJSON(filePath) {
  const raw = await readFile(filePath, 'utf-8');
  return JSON.parse(raw);
}

/**
 * Check whether a file is older than `maxAgeDays` days.
 * Returns true if stale or missing.
 */
async function isFileStale(filePath, maxAgeDays = 7) {
  try {
    const stats = await stat(filePath);
    const ageMs = Date.now() - stats.mtimeMs;
    const maxAgeMs = maxAgeDays * 24 * 60 * 60 * 1000;
    return ageMs > maxAgeMs;
  } catch {
    // File doesn't exist — treat as stale
    return true;
  }
}

/**
 * Run a pipeline step with timing and error handling.
 * Returns { success, result, durationMs, error }.
 */
async function runStep(name, fn) {
  logger.info(`--- Step: ${name} ---`);
  const start = Date.now();
  try {
    const result = await fn();
    const durationMs = Date.now() - start;
    logger.info(`Step "${name}" completed in ${durationMs}ms`);
    return { success: true, result, durationMs, error: null };
  } catch (err) {
    const durationMs = Date.now() - start;
    logger.error(`Step "${name}" FAILED after ${durationMs}ms: ${err.message}`);
    logger.error(err.stack || '(no stack trace)');
    return { success: false, result: null, durationMs, error: err.message };
  }
}

// ---------------------------------------------------------------------------
// Pipeline steps
// ---------------------------------------------------------------------------

/**
 * Step 1: Load learnings.json for recommendations
 */
async function stepLoadLearnings() {
  const learningsPath = resolve(ROOT, 'data', 'learnings.json');
  const learnings = await readJSON(learningsPath);
  logger.info(`Learnings loaded. Last updated: ${learnings.lastUpdated || 'never'}`);
  if (learnings.recommendations?.length > 0) {
    logger.info(`Active recommendations: ${learnings.recommendations.join('; ')}`);
  }
  return learnings;
}

/**
 * Step 2: Run content planner
 */
async function stepPlanContent() {
  const { planContent } = await import('./content-planner.js');
  const brief = await planContent();
  logger.info(`Content planned: format=${brief.format}, pillar=${brief.pillar}, topic="${brief.topic}"`);
  return brief;
}

/**
 * Step 3: Check if analysis.json is stale and re-run analyzer if needed
 */
async function stepCheckAnalysis() {
  const analysisPath = resolve(ROOT, 'data', 'analysis.json');
  const stale = await isFileStale(analysisPath, 7);

  if (stale) {
    logger.info('analysis.json is stale or missing (>7 days). Running website analysis...');
    const siteUrl = process.env.SITE_URL || 'https://instagrowth-premium.vercel.app';
    const { analyzeWebsite } = await import('../scripts/analyze-web.js');
    const result = await analyzeWebsite(siteUrl, { force: true });
    logger.info(`Website analysis complete. Brand: ${result?.brand?.name || 'unknown'}`);
    return { refreshed: true, result };
  }

  logger.info('analysis.json is fresh (less than 7 days old). Skipping.');
  return { refreshed: false, result: null };
}

/**
 * Step 4: Generate content based on the planned format
 */
async function stepGenerateContent(brief) {
  const format = brief.format;
  logger.info(`Generating content for format: ${format}`);

  switch (format) {
    case 'carousel': {
      logger.info('Running generate-slides.sh for carousel...');
      const output = execSync('bash scripts/generate-slides.sh', {
        cwd: ROOT,
        encoding: 'utf-8',
        timeout: 300_000, // 5 minute timeout
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      logger.info(`Carousel generation output:\n${output}`);
      return { format, output };
    }

    case 'reel': {
      const { generateReel } = await import('../scripts/generate-reel.js');
      const result = await generateReel();
      logger.info(`Reel concept generated: ${result.conceptPath}`);
      return { format, result };
    }

    case 'story': {
      const { generateStory } = await import('../scripts/generate-story.js');
      const result = await generateStory();
      logger.info('Story content generated.');
      return { format, result };
    }

    case 'single': {
      const { generateSinglePost } = await import('../scripts/generate-single-post.js');
      const result = await generateSinglePost();
      logger.info('Single post generated.');
      return { format, result };
    }

    default: {
      logger.warn(`Unknown format "${format}". Falling back to carousel.`);
      const fallbackOutput = execSync('bash scripts/generate-slides.sh', {
        cwd: ROOT,
        encoding: 'utf-8',
        timeout: 300_000,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      logger.info(`Fallback carousel output:\n${fallbackOutput}`);
      return { format: 'carousel', output: fallbackOutput };
    }
  }
}

/**
 * Step 5: Publish content via Upload-Post API
 */
async function stepPublish() {
  const { publishContent } = await import('../scripts/publish-content.js');
  const today = todayStr();
  const result = await publishContent(today);

  if (result.success) {
    logger.info(`Content published successfully for ${today}. Platforms: ${result.platforms?.join(', ')}`);
  } else if (result.manualRequired) {
    logger.warn(`Manual upload required for ${today}: ${result.reason}`);
  } else {
    logger.error(`Publishing failed for ${today}: ${result.error}`);
  }

  return result;
}

/**
 * Step 6: Fetch yesterday's analytics
 */
async function stepFetchAnalytics() {
  const yesterday = yesterdayStr();
  logger.info(`Fetching analytics for yesterday (${yesterday})...`);

  const output = execSync(
    `bash scripts/check-analytics.sh post --date ${yesterday}`,
    {
      cwd: ROOT,
      encoding: 'utf-8',
      timeout: 60_000,
      stdio: ['pipe', 'pipe', 'pipe'],
    },
  );
  logger.info(`Analytics fetch output:\n${output}`);
  return { date: yesterday, output };
}

/**
 * Step 7: Run learning system
 */
async function stepLearnFromAnalytics() {
  const { learnFromAnalytics } = await import('../scripts/learn-from-analytics.js');
  const result = await learnFromAnalytics();
  logger.info('Learning system updated successfully.');
  return result;
}

// ---------------------------------------------------------------------------
// Main pipeline orchestrator
// ---------------------------------------------------------------------------

export async function runPipeline() {
  const startTime = Date.now();
  const today = todayStr();

  logger.info('================================================================');
  logger.info(`  Marketing Pipeline -- ${today}`);
  logger.info('  InstaGrowth: 6 AI agents. One mission. Grow your Instagram.');
  logger.info('================================================================');

  const results = {};

  // Step 1: Load learnings
  results.learnings = await runStep('Load Learnings', stepLoadLearnings);

  // Step 2: Plan content
  results.plan = await runStep('Plan Content', stepPlanContent);

  // Step 3: Check/refresh website analysis
  results.analysis = await runStep('Check Website Analysis', stepCheckAnalysis);

  // Step 4: Generate content (depends on plan)
  if (results.plan.success && results.plan.result) {
    results.generate = await runStep('Generate Content', () =>
      stepGenerateContent(results.plan.result),
    );
  } else {
    logger.warn('Skipping content generation -- planning step failed.');
    results.generate = { success: false, result: null, durationMs: 0, error: 'Skipped (plan failed)' };
  }

  // Step 5: Publish
  results.publish = await runStep('Publish Content', stepPublish);

  // Step 6: Fetch yesterday's analytics
  results.analytics = await runStep('Fetch Analytics', stepFetchAnalytics);

  // Step 7: Learn from analytics
  results.learning = await runStep('Learn From Analytics', stepLearnFromAnalytics);

  // ---------------------------------------------------------------------------
  // Summary
  // ---------------------------------------------------------------------------

  const totalDuration = Date.now() - startTime;
  const stepNames = Object.keys(results);
  const succeeded = stepNames.filter(k => results[k].success).length;
  const failed = stepNames.filter(k => !results[k].success).length;

  logger.info('================================================================');
  logger.info('  Pipeline Run Summary');
  logger.info('================================================================');
  logger.info(`  Date:       ${today}`);
  logger.info(`  Duration:   ${(totalDuration / 1000).toFixed(1)}s`);
  logger.info(`  Steps:      ${succeeded} succeeded, ${failed} failed`);
  logger.info('');

  for (const [name, stepResult] of Object.entries(results)) {
    const icon = stepResult.success ? 'OK' : 'FAIL';
    const time = stepResult.durationMs ? `${(stepResult.durationMs / 1000).toFixed(1)}s` : '-';
    const err = stepResult.error ? ` -- ${stepResult.error}` : '';
    logger.info(`  [${icon}] ${name.padEnd(20)} ${time.padStart(8)}${err}`);
  }

  logger.info('');
  logger.info('================================================================');
  logger.info(`  Pipeline complete. Next run scheduled via cron.`);
  logger.info('================================================================');

  return results;
}

// ---------------------------------------------------------------------------
// Entry point -- schedule or run immediately
// ---------------------------------------------------------------------------

const isCLI = process.argv[1] && (
  process.argv[1] === fileURLToPath(import.meta.url) ||
  process.argv[1].endsWith('/content-engine.js')
);

if (isCLI) {
  const isNow = process.argv.includes('--now');

  if (isNow) {
    // One-shot mode: run pipeline immediately (for testing / manual triggers)
    logger.info('[content-engine] --now flag detected. Running pipeline immediately.');
    runPipeline()
      .then((results) => {
        const anyFailed = Object.values(results).some(r => !r.success);
        if (anyFailed) {
          logger.warn('[content-engine] Pipeline finished with some failures.');
          process.exitCode = 1;
        } else {
          logger.info('[content-engine] Pipeline finished successfully.');
        }
      })
      .catch((err) => {
        logger.error(`[content-engine] Fatal error: ${err.message}`);
        logger.error(err.stack);
        process.exitCode = 1;
      });
  } else {
    // Scheduled mode: set up cron and keep process alive
    logger.info('[content-engine] Starting in scheduled mode...');

    createScheduler(runPipeline)
      .then((task) => {
        logger.info('[content-engine] Scheduler active. Process will remain alive for cron triggers.');
        logger.info('[content-engine] Use --now to run immediately, or wait for the scheduled time.');
        logger.info('[content-engine] Press Ctrl+C to stop.');

        // Keep the process alive
        process.on('SIGINT', () => {
          logger.info('[content-engine] Received SIGINT. Stopping scheduler...');
          task.stop();
          process.exit(0);
        });

        process.on('SIGTERM', () => {
          logger.info('[content-engine] Received SIGTERM. Stopping scheduler...');
          task.stop();
          process.exit(0);
        });
      })
      .catch((err) => {
        logger.error(`[content-engine] Failed to start scheduler: ${err.message}`);
        process.exitCode = 1;
      });
  }
}
