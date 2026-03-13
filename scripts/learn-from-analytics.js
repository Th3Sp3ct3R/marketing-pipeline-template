/**
 * learn-from-analytics.js — Process analytics data into actionable learnings.
 *
 * Reads analytics from data/analytics-*.json files and updates:
 *   - data/learnings.json       (best times, format perf, pillar perf, hooks, hashtags, recs)
 *   - data/post-history.json    (rolling 100-post log)
 *   - data/slide-prompts.json   (prompt-to-engagement correlation)
 *
 * Usage:
 *   node scripts/learn-from-analytics.js                  # processes yesterday
 *   node scripts/learn-from-analytics.js --date 2026-03-12
 *
 * Exports:
 *   learnFromAnalytics(dateStr) — async function for programmatic use
 */

import { readFile, writeFile, readdir, access } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

const __filename = fileURLToPath(import.meta.url);
const PROJECT_ROOT = join(__filename, '..', '..');

const DATA_DIR = join(PROJECT_ROOT, 'data');
const OUTPUT_DIR = join(PROJECT_ROOT, 'output');

const LEARNINGS_PATH = join(DATA_DIR, 'learnings.json');
const POST_HISTORY_PATH = join(DATA_DIR, 'post-history.json');
const SLIDE_PROMPTS_PATH = join(DATA_DIR, 'slide-prompts.json');

const MAX_POST_HISTORY = 100;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function log(message, data = null) {
  const ts = new Date().toISOString().slice(11, 19);
  const line = `[learn] ${ts} ${message}`;
  if (data !== null) {
    console.log(line, typeof data === 'object' ? JSON.stringify(data, null, 2) : data);
  } else {
    console.log(line);
  }
}

function warn(message) {
  console.warn(`[learn] WARN: ${message}`);
}

function yesterdayDateStr() {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

async function fileExists(filePath) {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function readJSON(filePath, fallback) {
  try {
    const raw = await readFile(filePath, 'utf-8');
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

async function writeJSON(filePath, data) {
  await writeFile(filePath, JSON.stringify(data, null, 2) + '\n');
}

/**
 * Safely extract a nested value from an object. Returns fallback if missing.
 */
function dig(obj, path, fallback = null) {
  const keys = path.split('.');
  let current = obj;
  for (const key of keys) {
    if (current == null || typeof current !== 'object') return fallback;
    current = current[key];
  }
  return current ?? fallback;
}

// ---------------------------------------------------------------------------
// Load all analytics files (for aggregate analysis)
// ---------------------------------------------------------------------------

async function loadAllAnalytics() {
  const files = [];
  try {
    const entries = await readdir(DATA_DIR);
    for (const entry of entries) {
      if (entry.startsWith('analytics-') && entry.endsWith('.json')) {
        const filePath = join(DATA_DIR, entry);
        const data = await readJSON(filePath, null);
        if (data) {
          files.push({ filename: entry, data });
        }
      }
    }
  } catch {
    warn('Could not read data directory');
  }
  return files.sort((a, b) => a.filename.localeCompare(b.filename));
}

// ---------------------------------------------------------------------------
// Extract engagement metrics from analytics data
// ---------------------------------------------------------------------------

/**
 * Normalize analytics data from different API response shapes.
 * The Upload-Post API may return metrics in various structures.
 */
function extractMetrics(analyticsData) {
  const d = analyticsData?.data || analyticsData || {};

  // Try common shapes for engagement metrics
  const engagement =
    d.engagement ??
    d.total_engagement ??
    d.likes + d.comments + d.shares + d.saves ??
    (d.metrics?.engagement) ??
    null;

  const reach =
    d.reach ??
    d.total_reach ??
    d.impressions ??
    (d.metrics?.reach) ??
    null;

  const saves =
    d.saves ??
    d.bookmarks ??
    (d.metrics?.saves) ??
    null;

  const likes =
    d.likes ??
    (d.metrics?.likes) ??
    null;

  const comments =
    d.comments ??
    (d.metrics?.comments) ??
    null;

  const shares =
    d.shares ??
    (d.metrics?.shares) ??
    null;

  const views =
    d.views ??
    d.video_views ??
    (d.metrics?.views) ??
    null;

  return { engagement, reach, saves, likes, comments, shares, views };
}

// ---------------------------------------------------------------------------
// Update best posting times
// ---------------------------------------------------------------------------

function updateBestTimes(learnings, postHistory) {
  // Analyze posting hours and their engagement
  const hourEngagement = {};

  for (const post of postHistory) {
    const publishedAt = post.published_at || post.date;
    if (!publishedAt || post.engagement == null) continue;

    let hour;
    try {
      const d = new Date(publishedAt);
      if (isNaN(d.getTime())) continue;
      hour = String(d.getHours()).padStart(2, '0') + ':00';
    } catch {
      continue;
    }

    if (!hourEngagement[hour]) {
      hourEngagement[hour] = { totalEngagement: 0, count: 0 };
    }
    hourEngagement[hour].totalEngagement += post.engagement;
    hourEngagement[hour].count += 1;
  }

  // Rank hours by average engagement
  const ranked = Object.entries(hourEngagement)
    .map(([hour, stats]) => ({
      hour,
      avg: stats.totalEngagement / stats.count,
      count: stats.count,
    }))
    .filter(h => h.count >= 1)
    .sort((a, b) => b.avg - a.avg);

  if (ranked.length > 0) {
    // Take top 3 hours for each platform
    const topHours = ranked.slice(0, 3).map(h => h.hour);
    learnings.bestTimes = {
      instagram: topHours.length > 0 ? topHours : learnings.bestTimes?.instagram || ['10:00', '13:00', '19:00'],
      tiktok: topHours.length > 0 ? topHours : learnings.bestTimes?.tiktok || ['09:00', '12:00', '17:00'],
    };
    log(`Best times updated: ${topHours.join(', ')}`);
  }

  return learnings;
}

// ---------------------------------------------------------------------------
// Update format performance
// ---------------------------------------------------------------------------

function updateFormatPerformance(learnings, postHistory) {
  const formats = {};

  for (const post of postHistory) {
    const fmt = (post.format || '').toLowerCase();
    if (!fmt) continue;

    if (!formats[fmt]) {
      formats[fmt] = { totalEngagement: 0, totalReach: 0, count: 0 };
    }
    formats[fmt].count += 1;
    if (post.engagement != null) formats[fmt].totalEngagement += post.engagement;
    if (post.reach != null) formats[fmt].totalReach += post.reach;
  }

  // Merge into learnings — preserve format keys from the schema
  const knownFormats = ['carousel', 'reel', 'story', 'single'];
  for (const fmt of knownFormats) {
    const stats = formats[fmt];
    if (stats && stats.count > 0) {
      learnings.formatPerformance[fmt] = {
        avgEngagement: Math.round(stats.totalEngagement / stats.count),
        avgReach: Math.round(stats.totalReach / stats.count),
        postCount: stats.count,
      };
      log(`Format "${fmt}": avg engagement=${learnings.formatPerformance[fmt].avgEngagement}, posts=${stats.count}`);
    }
  }

  // Also include any non-standard formats found in data
  for (const [fmt, stats] of Object.entries(formats)) {
    if (!knownFormats.includes(fmt) && stats.count > 0) {
      learnings.formatPerformance[fmt] = {
        avgEngagement: Math.round(stats.totalEngagement / stats.count),
        avgReach: Math.round(stats.totalReach / stats.count),
        postCount: stats.count,
      };
    }
  }

  return learnings;
}

// ---------------------------------------------------------------------------
// Update content pillar performance
// ---------------------------------------------------------------------------

function updatePillarPerformance(learnings, postHistory) {
  const pillars = {};

  for (const post of postHistory) {
    const pillar = (post.pillar || '').toLowerCase();
    if (!pillar) continue;

    if (!pillars[pillar]) {
      pillars[pillar] = { totalEngagement: 0, totalSaves: 0, count: 0 };
    }
    pillars[pillar].count += 1;
    if (post.engagement != null) pillars[pillar].totalEngagement += post.engagement;
    if (post.saves != null) pillars[pillar].totalSaves += post.saves;
  }

  // Merge into learnings — preserve known pillar keys
  const knownPillars = ['educational', 'social_proof', 'product_demo', 'bts', 'community'];
  const allPillars = [...new Set([...knownPillars, ...Object.keys(pillars)])];

  for (const pillar of allPillars) {
    const stats = pillars[pillar];
    if (stats && stats.count > 0) {
      learnings.contentPillarPerformance[pillar] = {
        avgEngagement: Math.round(stats.totalEngagement / stats.count),
        avgSaves: Math.round(stats.totalSaves / stats.count),
        postCount: stats.count,
      };
      log(`Pillar "${pillar}": avg engagement=${learnings.contentPillarPerformance[pillar].avgEngagement}, posts=${stats.count}`);
    }
  }

  return learnings;
}

// ---------------------------------------------------------------------------
// Update top hooks
// ---------------------------------------------------------------------------

function updateTopHooks(learnings, postHistory) {
  const hookStats = {};

  for (const post of postHistory) {
    const hook = post.hook || post.hookTemplate;
    if (!hook || post.engagement == null) continue;

    if (!hookStats[hook]) {
      hookStats[hook] = { totalEngagement: 0, totalSaves: 0, count: 0 };
    }
    hookStats[hook].count += 1;
    hookStats[hook].totalEngagement += post.engagement;
    if (post.saves != null) hookStats[hook].totalSaves += post.saves;
  }

  // Rank by average engagement, keep top 10
  const ranked = Object.entries(hookStats)
    .map(([hook, stats]) => ({
      hook,
      avgEngagement: Math.round(stats.totalEngagement / stats.count),
      avgSaves: Math.round(stats.totalSaves / stats.count),
      usageCount: stats.count,
    }))
    .sort((a, b) => b.avgEngagement - a.avgEngagement)
    .slice(0, 10);

  if (ranked.length > 0) {
    learnings.topHooks = ranked;
    log(`Top hooks updated: ${ranked.length} hooks ranked`);
    if (ranked[0]) {
      log(`  #1 hook: "${ranked[0].hook.slice(0, 60)}..." (avg engagement: ${ranked[0].avgEngagement})`);
    }
  }

  return learnings;
}

// ---------------------------------------------------------------------------
// Update top hashtags
// ---------------------------------------------------------------------------

function updateTopHashtags(learnings, postHistory) {
  const tagStats = {};

  for (const post of postHistory) {
    const hashtags = post.hashtags || [];
    if (!Array.isArray(hashtags) || hashtags.length === 0) continue;
    if (post.engagement == null) continue;

    // Create a set key from sorted hashtags to track sets
    const setKey = [...hashtags].sort().join(' ');

    if (!tagStats[setKey]) {
      tagStats[setKey] = { hashtags, totalEngagement: 0, totalReach: 0, count: 0 };
    }
    tagStats[setKey].count += 1;
    tagStats[setKey].totalEngagement += post.engagement;
    if (post.reach != null) tagStats[setKey].totalReach += post.reach;
  }

  // Rank by average engagement, keep top 10 sets
  const ranked = Object.values(tagStats)
    .map(stats => ({
      hashtags: stats.hashtags,
      avgEngagement: Math.round(stats.totalEngagement / stats.count),
      avgReach: Math.round(stats.totalReach / stats.count),
      usageCount: stats.count,
    }))
    .sort((a, b) => b.avgEngagement - a.avgEngagement)
    .slice(0, 10);

  if (ranked.length > 0) {
    learnings.topHashtags = ranked;
    log(`Top hashtags updated: ${ranked.length} sets ranked`);
  }

  return learnings;
}

// ---------------------------------------------------------------------------
// Generate recommendations
// ---------------------------------------------------------------------------

function generateRecommendations(learnings, postHistory) {
  const recs = [];

  if (postHistory.length < 2) {
    recs.push('Not enough data yet -- keep posting daily to build analytics baseline.');
    learnings.recommendations = recs;
    return learnings;
  }

  // ---- Format comparison ----
  const fmtPerf = learnings.formatPerformance || {};
  const formatsWithData = Object.entries(fmtPerf)
    .filter(([, v]) => v.postCount > 0 && v.avgEngagement != null)
    .sort((a, b) => b[1].avgEngagement - a[1].avgEngagement);

  if (formatsWithData.length >= 2) {
    const best = formatsWithData[0];
    const worst = formatsWithData[formatsWithData.length - 1];
    if (worst[1].avgEngagement > 0) {
      const ratio = (best[1].avgEngagement / worst[1].avgEngagement).toFixed(1);
      if (parseFloat(ratio) >= 1.5) {
        recs.push(
          `${capitalize(best[0])}s outperform ${worst[0]}s by ${ratio}x -- increase ${best[0]} ratio.`
        );
      }
    }
  }

  // ---- Pillar comparison ----
  const pillarPerf = learnings.contentPillarPerformance || {};
  const pillarsWithData = Object.entries(pillarPerf)
    .filter(([, v]) => v.postCount > 0 && v.avgEngagement != null)
    .sort((a, b) => b[1].avgEngagement - a[1].avgEngagement);

  if (pillarsWithData.length >= 2) {
    const bestPillar = pillarsWithData[0];
    const avgAll =
      pillarsWithData.reduce((sum, [, v]) => sum + v.avgEngagement, 0) / pillarsWithData.length;
    if (avgAll > 0) {
      const pctAbove = Math.round(((bestPillar[1].avgEngagement - avgAll) / avgAll) * 100);
      if (pctAbove >= 20) {
        recs.push(
          `${capitalize(bestPillar[0].replace('_', ' '))} content gets ${pctAbove}% more engagement -- lean into ${bestPillar[0].replace('_', ' ')} pillar.`
        );
      }
    }

    // Check for saves specifically
    const pillarsWithSaves = pillarsWithData.filter(([, v]) => v.avgSaves != null && v.avgSaves > 0);
    if (pillarsWithSaves.length >= 2) {
      const bestSaves = pillarsWithSaves.sort((a, b) => b[1].avgSaves - a[1].avgSaves)[0];
      const avgSaves =
        pillarsWithSaves.reduce((sum, [, v]) => sum + v.avgSaves, 0) / pillarsWithSaves.length;
      if (avgSaves > 0) {
        const savePct = Math.round(((bestSaves[1].avgSaves - avgSaves) / avgSaves) * 100);
        if (savePct >= 30) {
          recs.push(
            `${capitalize(bestSaves[0].replace('_', ' '))} content gets ${savePct}% more saves -- lean into ${bestSaves[0].replace('_', ' ')} pillar.`
          );
        }
      }
    }
  }

  // ---- Posting time ----
  const bestTimes = learnings.bestTimes?.instagram || [];
  if (bestTimes.length > 0 && postHistory.length >= 5) {
    // Check if recent posts are at best times
    const recentPosts = postHistory.slice(-10);
    const atBestTime = recentPosts.filter(p => {
      if (!p.published_at) return false;
      try {
        const hour = String(new Date(p.published_at).getHours()).padStart(2, '0') + ':00';
        return bestTimes.includes(hour);
      } catch {
        return false;
      }
    });

    if (atBestTime.length < recentPosts.length * 0.5 && bestTimes[0]) {
      recs.push(
        `Posts at ${bestTimes[0]} get the most reach -- shift posting schedule to morning if not already.`
      );
    }
  }

  // ---- Hook performance ----
  const topHooks = learnings.topHooks || [];
  if (topHooks.length >= 2) {
    const bestHook = topHooks[0];
    recs.push(
      `Top-performing hook style: "${bestHook.hook.slice(0, 50)}..." -- use similar patterns.`
    );
  }

  // ---- Hashtag suggestion ----
  const topTags = learnings.topHashtags || [];
  if (topTags.length >= 1) {
    recs.push(
      `Best hashtag set averages ${topTags[0].avgEngagement} engagement -- reuse and iterate on: ${topTags[0].hashtags.slice(0, 3).join(' ')}`
    );
  }

  // ---- Default if we have data but no strong signal ----
  if (recs.length === 0) {
    recs.push('Data is accumulating but no strong signals yet -- continue posting consistently.');
  }

  learnings.recommendations = recs;

  log(`Generated ${recs.length} recommendation(s):`);
  for (const rec of recs) {
    log(`  -> ${rec}`);
  }

  return learnings;
}

function capitalize(str) {
  return str.charAt(0).toUpperCase() + str.slice(1);
}

// ---------------------------------------------------------------------------
// Update slide-prompts.json — correlate image prompts with engagement
// ---------------------------------------------------------------------------

async function updateSlidePrompts(slidePrompts, analyticsEntry, dateStr) {
  // Try to read the post-info.json which may contain slide prompts or slideArc
  const postInfoPath = join(OUTPUT_DIR, dateStr, 'post-info.json');
  const postInfo = await readJSON(postInfoPath, null);
  if (!postInfo) return slidePrompts;

  const metrics = extractMetrics(analyticsEntry);
  const engagement = metrics.engagement;
  if (engagement == null) return slidePrompts;

  // Get slide prompts from content-queue item or post-info
  const slideArc = postInfo.slideArc || [];
  const format = (postInfo.format || '').toLowerCase();

  if (!Array.isArray(slidePrompts.prompts)) {
    slidePrompts.prompts = [];
  }

  // Build a prompt entry
  const promptEntry = {
    date: dateStr,
    format,
    engagement,
    reach: metrics.reach,
    saves: metrics.saves,
    slideArc: Array.isArray(slideArc) ? slideArc : [],
    visualDirection: postInfo.visualDirection || null,
  };

  // Check if we already have an entry for this date
  const existingIdx = slidePrompts.prompts.findIndex(p => p.date === dateStr);
  if (existingIdx >= 0) {
    slidePrompts.prompts[existingIdx] = promptEntry;
    log(`Updated slide-prompts entry for ${dateStr}`);
  } else {
    slidePrompts.prompts.push(promptEntry);
    log(`Added slide-prompts entry for ${dateStr}`);
  }

  // Sort by engagement descending so best-performing prompts are first
  slidePrompts.prompts.sort((a, b) => (b.engagement || 0) - (a.engagement || 0));

  // Keep a reasonable cap
  if (slidePrompts.prompts.length > 50) {
    slidePrompts.prompts = slidePrompts.prompts.slice(0, 50);
  }

  return slidePrompts;
}

// ---------------------------------------------------------------------------
// Core learning function
// ---------------------------------------------------------------------------

export async function learnFromAnalytics(dateStr) {
  const targetDate = dateStr || yesterdayDateStr();

  log('========================================');
  log(`Learning from analytics: ${targetDate}`);
  log('========================================');
  log('');

  // ---- Load current state files ----
  let learnings = await readJSON(LEARNINGS_PATH, {
    version: 1,
    lastUpdated: null,
    bestTimes: {
      instagram: ['10:00', '13:00', '19:00'],
      tiktok: ['09:00', '12:00', '17:00'],
    },
    formatPerformance: {
      carousel: { avgEngagement: null, avgReach: null, postCount: 0 },
      reel: { avgEngagement: null, avgReach: null, postCount: 0 },
      story: { avgEngagement: null, avgReach: null, postCount: 0 },
      single: { avgEngagement: null, avgReach: null, postCount: 0 },
    },
    topHooks: [],
    topHashtags: [],
    recommendations: [],
    contentPillarPerformance: {
      educational: { avgEngagement: null, postCount: 0 },
      social_proof: { avgEngagement: null, postCount: 0 },
      product_demo: { avgEngagement: null, postCount: 0 },
      bts: { avgEngagement: null, postCount: 0 },
      community: { avgEngagement: null, postCount: 0 },
    },
  });

  let postHistory = await readJSON(POST_HISTORY_PATH, { maxEntries: MAX_POST_HISTORY, posts: [] });
  let slidePrompts = await readJSON(SLIDE_PROMPTS_PATH, { prompts: [] });

  // Ensure structure
  if (!Array.isArray(postHistory.posts)) postHistory.posts = [];
  if (!postHistory.maxEntries) postHistory.maxEntries = MAX_POST_HISTORY;
  if (!learnings.formatPerformance) learnings.formatPerformance = {};
  if (!learnings.contentPillarPerformance) learnings.contentPillarPerformance = {};

  // ---- Load analytics for the target date ----
  const analyticsPath = join(DATA_DIR, `analytics-${targetDate}.json`);
  const analyticsData = await readJSON(analyticsPath, null);

  if (!analyticsData) {
    warn(`No analytics file found: analytics-${targetDate}.json`);
    warn('This is expected in early days. Run check-analytics.sh first to fetch data.');
    log('');

    // Even without new analytics, we can still regenerate learnings from existing history
    if (postHistory.posts.length > 0) {
      log(`Regenerating learnings from ${postHistory.posts.length} existing posts...`);
      learnings = updateBestTimes(learnings, postHistory.posts);
      learnings = updateFormatPerformance(learnings, postHistory.posts);
      learnings = updatePillarPerformance(learnings, postHistory.posts);
      learnings = updateTopHooks(learnings, postHistory.posts);
      learnings = updateTopHashtags(learnings, postHistory.posts);
      learnings = generateRecommendations(learnings, postHistory.posts);
      learnings.lastUpdated = new Date().toISOString();

      await writeJSON(LEARNINGS_PATH, learnings);
      log('Learnings regenerated from existing history.');
    } else {
      log('No post history yet. Nothing to learn from.');
    }

    return { success: true, newData: false, postCount: postHistory.posts.length };
  }

  log(`Loaded analytics from analytics-${targetDate}.json`);
  log(`Analytics mode: ${analyticsData.mode || 'unknown'}`);

  // ---- Extract metrics from analytics ----
  const metrics = extractMetrics(analyticsData);
  log('Extracted metrics:', metrics);

  // ---- Load post metadata from post-info.json ----
  const postInfoPath = join(OUTPUT_DIR, targetDate, 'post-info.json');
  const postInfo = await readJSON(postInfoPath, null);

  // Also try to get metadata from the analytics entry itself (enriched by check-analytics.sh)
  const postMeta = analyticsData.postMeta || {};

  const format = postInfo?.format || postMeta.format || null;
  const pillar = postInfo?.pillar || postMeta.pillar || null;
  const hook = postInfo?.hookTemplate || postInfo?.hook || postMeta.hook || null;
  const hashtags = postInfo?.hashtags || postMeta.hashtags || [];
  const requestId = postInfo?.request_id || analyticsData.request_id || null;
  const publishedAt = postInfo?.published_at || postMeta.published_at || null;

  log(`Post metadata: format=${format}, pillar=${pillar}, hook="${(hook || '').slice(0, 40)}..."`);

  // ---- Update post history ----
  // Check if this date is already in history
  const existingPostIdx = postHistory.posts.findIndex(p => p.date === targetDate);

  const postEntry = {
    date: targetDate,
    format: format || 'unknown',
    pillar: pillar || 'unknown',
    hook: hook || null,
    hashtags: hashtags,
    engagement: metrics.engagement,
    reach: metrics.reach,
    saves: metrics.saves,
    likes: metrics.likes,
    comments: metrics.comments,
    shares: metrics.shares,
    views: metrics.views,
    request_id: requestId,
    published_at: publishedAt,
    analytics_fetched: analyticsData.fetchedAt || new Date().toISOString(),
  };

  if (existingPostIdx >= 0) {
    postHistory.posts[existingPostIdx] = postEntry;
    log(`Updated existing post history entry for ${targetDate}`);
  } else {
    postHistory.posts.push(postEntry);
    log(`Appended new post history entry for ${targetDate}`);
  }

  // Sort by date descending and enforce rolling max
  postHistory.posts.sort((a, b) => b.date.localeCompare(a.date));
  if (postHistory.posts.length > MAX_POST_HISTORY) {
    const removed = postHistory.posts.length - MAX_POST_HISTORY;
    postHistory.posts = postHistory.posts.slice(0, MAX_POST_HISTORY);
    log(`Trimmed ${removed} oldest post(s) to maintain ${MAX_POST_HISTORY}-post rolling window`);
  }

  // ---- Recompute all learnings from full history ----
  log('');
  log('Recomputing learnings from full post history...');

  learnings = updateBestTimes(learnings, postHistory.posts);
  learnings = updateFormatPerformance(learnings, postHistory.posts);
  learnings = updatePillarPerformance(learnings, postHistory.posts);
  learnings = updateTopHooks(learnings, postHistory.posts);
  learnings = updateTopHashtags(learnings, postHistory.posts);
  learnings = generateRecommendations(learnings, postHistory.posts);

  learnings.lastUpdated = new Date().toISOString();
  learnings.version = (learnings.version || 0) + 1;

  // ---- Update slide prompts ----
  slidePrompts = await updateSlidePrompts(slidePrompts, analyticsData, targetDate);

  // ---- Write everything back ----
  await writeJSON(LEARNINGS_PATH, learnings);
  await writeJSON(POST_HISTORY_PATH, postHistory);
  await writeJSON(SLIDE_PROMPTS_PATH, slidePrompts);

  log('');
  log('========================================');
  log('Learning complete.');
  log(`  Posts in history : ${postHistory.posts.length}`);
  log(`  Recommendations : ${learnings.recommendations.length}`);
  log(`  Slide prompts   : ${slidePrompts.prompts.length}`);
  log(`  Learnings ver.  : ${learnings.version}`);
  log('========================================');

  return {
    success: true,
    newData: true,
    postCount: postHistory.posts.length,
    recommendations: learnings.recommendations,
  };
}

// ---------------------------------------------------------------------------
// CLI entry point
// ---------------------------------------------------------------------------

async function main() {
  const args = process.argv.slice(2);
  let dateStr = null;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--date' && args[i + 1]) {
      dateStr = args[i + 1];
      i++;
    }
  }

  if (!dateStr) {
    dateStr = yesterdayDateStr();
  }

  // Validate date format
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    console.error(`Invalid date format: ${dateStr}. Expected YYYY-MM-DD.`);
    process.exit(1);
  }

  console.log('');
  console.log('=== Analytics Learning Engine ===');
  console.log(`Date: ${dateStr}`);
  console.log('');

  try {
    const result = await learnFromAnalytics(dateStr);

    if (result.success) {
      console.log('');
      if (result.newData) {
        console.log('New analytics processed and learnings updated.');
      } else {
        console.log('No new analytics data. Learnings regenerated from existing history.');
      }
      process.exit(0);
    } else {
      console.error('Learning failed.');
      process.exit(1);
    }
  } catch (err) {
    console.error(`Fatal error: ${err.message}`);
    console.error(err.stack);
    process.exit(1);
  }
}

// Run as CLI if invoked directly
const isMainModule = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isMainModule) {
  main();
}
