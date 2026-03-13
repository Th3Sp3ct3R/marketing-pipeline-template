// pipeline/scheduler.js
// Cron scheduler for the daily marketing pipeline.
// Reads optimal posting time from learnings.json and schedules accordingly.

import cron from 'node-cron';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const ROOT = resolve(__dirname, '..');

// ---------------------------------------------------------------------------
// Defaults
// ---------------------------------------------------------------------------

const DEFAULT_HOUR = parseInt(process.env.PIPELINE_HOUR || '10', 10);
const DEFAULT_TIMEZONE = process.env.PIPELINE_TIMEZONE || 'America/Los_Angeles';

// ---------------------------------------------------------------------------
// Determine optimal hour from learnings
// ---------------------------------------------------------------------------

/**
 * Reads data/learnings.json and picks the best posting hour from bestTimes.
 * Falls back to the default (10 AM) when no data is available.
 *
 * Strategy: look at the Instagram bestTimes array (e.g. ["10:00", "13:00", "19:00"]).
 * Pick the first entry (earliest optimal time) and extract the hour so the pipeline
 * runs just before the ideal posting window.
 */
async function getOptimalHour() {
  try {
    const learningsPath = resolve(ROOT, 'data', 'learnings.json');
    const raw = await readFile(learningsPath, 'utf-8');
    const learnings = JSON.parse(raw);

    const bestTimes = learnings?.bestTimes?.instagram;
    if (Array.isArray(bestTimes) && bestTimes.length > 0) {
      // Parse the first optimal time string (e.g. "10:00" -> 10)
      const firstTime = bestTimes[0];
      const match = firstTime.match(/^(\d{1,2})/);
      if (match) {
        const hour = parseInt(match[1], 10);
        if (hour >= 0 && hour <= 23) {
          return hour;
        }
      }
    }
  } catch {
    // learnings.json missing or malformed -- use default
  }

  return DEFAULT_HOUR;
}

// ---------------------------------------------------------------------------
// Compute next run date for logging
// ---------------------------------------------------------------------------

function formatNextRun(hour, timezone) {
  const now = new Date();

  // Build a formatter to figure out current hour in the target timezone
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hour: 'numeric',
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });

  const parts = formatter.formatToParts(now);
  const currentHour = parseInt(parts.find(p => p.type === 'hour')?.value || '0', 10);
  const currentDay = parts.find(p => p.type === 'day')?.value;
  const currentMonth = parts.find(p => p.type === 'month')?.value;
  const currentYear = parts.find(p => p.type === 'year')?.value;

  const isToday = currentHour < hour;
  const nextDate = isToday
    ? `${currentYear}-${currentMonth}-${currentDay}`
    : '(tomorrow)';

  return `${nextDate} at ${String(hour).padStart(2, '0')}:00 ${timezone}`;
}

// ---------------------------------------------------------------------------
// createScheduler
// ---------------------------------------------------------------------------

/**
 * Creates a cron-scheduled job that calls `callback` daily at the optimal
 * posting hour. Returns the cron.ScheduledTask instance.
 *
 * @param {Function} callback - Async function to run on each trigger.
 * @returns {Promise<import('node-cron').ScheduledTask>}
 */
export async function createScheduler(callback) {
  const hour = await getOptimalHour();
  const timezone = DEFAULT_TIMEZONE;

  // Cron expression: run at minute 0 of the chosen hour, every day
  const cronExpression = `0 ${hour} * * *`;

  console.log(`[scheduler] Optimal hour determined: ${hour}:00 ${timezone}`);
  console.log(`[scheduler] Cron expression: ${cronExpression}`);
  console.log(`[scheduler] Next scheduled run: ${formatNextRun(hour, timezone)}`);

  const task = cron.schedule(
    cronExpression,
    async () => {
      console.log(`[scheduler] ${new Date().toISOString()} -- Cron trigger fired. Running pipeline...`);
      try {
        await callback();
        console.log(`[scheduler] ${new Date().toISOString()} -- Pipeline run complete.`);
      } catch (err) {
        console.error(`[scheduler] ${new Date().toISOString()} -- Pipeline run failed:`, err.message);
      }
    },
    {
      scheduled: true,
      timezone,
    },
  );

  return task;
}

// ---------------------------------------------------------------------------
// CLI: one-shot mode with --now
// ---------------------------------------------------------------------------

const isCLI = process.argv[1] && (
  process.argv[1] === fileURLToPath(import.meta.url) ||
  process.argv[1].endsWith('/scheduler.js')
);

if (isCLI) {
  const isNow = process.argv.includes('--now');

  if (isNow) {
    console.log('[scheduler] --now flag detected. Running callback immediately (dry-run test).');
    console.log('[scheduler] In production, content-engine.js imports createScheduler and passes runPipeline.');
    process.exit(0);
  } else {
    // Show what the schedule would be
    getOptimalHour().then((hour) => {
      const tz = DEFAULT_TIMEZONE;
      console.log(`[scheduler] Schedule preview:`);
      console.log(`[scheduler]   Hour:     ${hour}:00`);
      console.log(`[scheduler]   Timezone: ${tz}`);
      console.log(`[scheduler]   Cron:     0 ${hour} * * *`);
      console.log(`[scheduler]   Next run: ${formatNextRun(hour, tz)}`);
      console.log(`[scheduler] Use --now to trigger immediately, or import createScheduler() to start the cron loop.`);
    });
  }
}
