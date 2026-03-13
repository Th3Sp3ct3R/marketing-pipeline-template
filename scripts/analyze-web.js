#!/usr/bin/env node

/**
 * analyze-web.js — Playwright website scraper for the marketing pipeline.
 *
 * Scrapes instagrowth-premium.vercel.app (or any given URL) and extracts
 * brand info, agents, pricing, stats, differentiators, and CTAs.
 *
 * Usage:
 *   node scripts/analyze-web.js https://instagrowth-premium.vercel.app
 *   node scripts/analyze-web.js https://instagrowth-premium.vercel.app --force
 *
 * Programmatic:
 *   import { analyzeWebsite } from './scripts/analyze-web.js';
 *   const data = await analyzeWebsite('https://instagrowth-premium.vercel.app');
 */

import { chromium } from 'playwright';
import { writeFileSync, readFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PROJECT_ROOT = dirname(__dirname);
const DATA_DIR = join(PROJECT_ROOT, 'data');
const OUTPUT_PATH = join(DATA_DIR, 'analysis.json');

const CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Returns true if the cached analysis.json is fresh (less than 7 days old).
 */
function isCacheFresh() {
  try {
    if (!existsSync(OUTPUT_PATH)) return false;
    const stats = statSync(OUTPUT_PATH);
    const ageMs = Date.now() - stats.mtimeMs;
    return ageMs < CACHE_MAX_AGE_MS;
  } catch {
    return false;
  }
}

/**
 * Safely evaluate an expression inside the page context.
 * Returns null instead of throwing on failure.
 */
async function safeEval(page, fn) {
  try {
    return await page.evaluate(fn);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Extraction helpers (run inside page.evaluate)
// ---------------------------------------------------------------------------

function extractBrandInfo() {
  const getText = (sel) => {
    const el = document.querySelector(sel);
    return el ? el.textContent.trim() : '';
  };

  // Brand name — try meta, then the first prominent heading, then <title>
  const ogSiteName = document.querySelector('meta[property="og:site_name"]')?.content;
  const name = ogSiteName
    || getText('h1')
    || document.title.split(/[|\-–]/)[0].trim()
    || '';

  // Tagline — look for common patterns
  const ogDesc = document.querySelector('meta[property="og:description"]')?.content || '';
  const metaDesc = document.querySelector('meta[name="description"]')?.content || '';

  // The hero subtitle / tagline is usually the first <p> or large text near <h1>
  const heroSubtitle = document.querySelector('h1 + p')?.textContent.trim()
    || document.querySelector('[class*="hero"] p')?.textContent.trim()
    || document.querySelector('[class*="Hero"] p')?.textContent.trim()
    || '';

  const tagline = heroSubtitle || ogDesc || metaDesc;

  // Full description — combine meta descriptions
  const description = ogDesc || metaDesc || tagline;

  // Try to find the domain from canonical or og:url
  const canonical = document.querySelector('link[rel="canonical"]')?.href || '';
  const ogUrl = document.querySelector('meta[property="og:url"]')?.content || '';
  let domain = '';
  try {
    domain = new URL(canonical || ogUrl || window.location.href).hostname;
  } catch { /* ignore */ }

  return {
    name: name.replace(/\s+/g, ' '),
    domain,
    live_site: window.location.hostname,
    tagline: tagline.replace(/\s+/g, ' '),
    description: description.replace(/\s+/g, ' '),
  };
}

function extractAgents() {
  const agents = [];

  // Strategy: look for repeated card-like structures that mention "agent"
  // Try several common patterns

  // Pattern 1: sections/cards with "agent" in heading
  const allHeadings = Array.from(document.querySelectorAll('h2, h3, h4'));
  const agentHeadings = allHeadings.filter(
    (h) => /agent/i.test(h.textContent)
  );

  for (const heading of agentHeadings) {
    const name = heading.textContent.trim();
    // Grab the next sibling paragraph(s) as description
    const container = heading.closest('[class*="card"], [class*="Card"], article, section, div[class]') || heading.parentElement;
    const paragraphs = container ? Array.from(container.querySelectorAll('p')) : [];
    const description = paragraphs.map((p) => p.textContent.trim()).filter(Boolean).join(' ');

    // Look for stats / highlighted numbers inside the same container
    const statEl = container?.querySelector('[class*="stat"], [class*="Stat"], [class*="metric"], [class*="number"], strong, em');
    const key_stat = statEl ? statEl.textContent.trim() : '';

    agents.push({
      name: name.replace(/\s+/g, ' '),
      description: description.replace(/\s+/g, ' ').slice(0, 500),
      key_stat: key_stat.replace(/\s+/g, ' '),
    });
  }

  // Pattern 2: if we found none via headings, try data-attribute or class-based cards
  if (agents.length === 0) {
    const cards = document.querySelectorAll(
      '[class*="agent"], [class*="Agent"], [data-agent], [class*="feature-card"], [class*="FeatureCard"]'
    );
    for (const card of cards) {
      const h = card.querySelector('h2, h3, h4, [class*="title"], [class*="Title"]');
      const p = card.querySelector('p, [class*="desc"], [class*="Desc"]');
      const s = card.querySelector('[class*="stat"], [class*="Stat"], strong');
      if (h) {
        agents.push({
          name: h.textContent.trim().replace(/\s+/g, ' '),
          description: p ? p.textContent.trim().replace(/\s+/g, ' ').slice(0, 500) : '',
          key_stat: s ? s.textContent.trim().replace(/\s+/g, ' ') : '',
        });
      }
    }
  }

  return agents;
}

function extractPricing() {
  const plans = [];

  // Look for pricing cards/tiers
  const pricingContainers = document.querySelectorAll(
    '[class*="pricing"], [class*="Pricing"], [class*="plan"], [class*="Plan"], [class*="tier"], [class*="Tier"], [id*="pricing"] [class*="card"], [id*="pricing"] [class*="Card"]'
  );

  // If we found specific pricing containers, use them
  let cards = Array.from(pricingContainers);

  // Fallback: look for a pricing section then find cards inside
  if (cards.length === 0) {
    const pricingSection = document.querySelector(
      '#pricing, [id*="pricing"], [id*="Pricing"], section:has(h2:is([class*="pricing"], :where(:scope)))'
    );
    if (pricingSection) {
      cards = Array.from(pricingSection.querySelectorAll('[class*="card"], [class*="Card"], article, > div > div'));
    }
  }

  for (const card of cards) {
    const nameEl = card.querySelector('h2, h3, h4, [class*="name"], [class*="Name"], [class*="title"], [class*="Title"]');
    if (!nameEl) continue;

    const name = nameEl.textContent.trim();

    // Find price — look for $ or numbers near "month" / "mo"
    const allText = card.textContent;
    const priceMatches = allText.match(/\$(\d[\d,]*(?:\.\d{2})?)/g) || [];
    const prices = priceMatches.map((m) => m.replace('$', '').replace(',', ''));

    // Features — list items
    const features = Array.from(card.querySelectorAll('li, [class*="feature"], [class*="Feature"]'))
      .map((li) => li.textContent.trim().replace(/\s+/g, ' '))
      .filter(Boolean);

    // Popular badge
    const popular = /popular|recommended|best/i.test(card.textContent) ||
      card.querySelector('[class*="popular"], [class*="Popular"], [class*="badge"], [class*="Badge"]') !== null;

    // Accounts info
    const accountsMatch = allText.match(/(\d+[-–]\d+\+?)\s*accounts?/i);
    const accounts = accountsMatch ? accountsMatch[1] : '';

    // Per-account pricing
    const perAccountMatch = allText.match(/\$(\d+)\s*(?:\/|per)\s*(?:additional\s*)?account/i);

    plans.push({
      name: name.replace(/\s+/g, ' '),
      prices,
      ...(perAccountMatch ? { per_account: parseInt(perAccountMatch[1], 10) } : {}),
      ...(accounts ? { accounts } : {}),
      popular,
      features: features.slice(0, 20),
    });
  }

  // Deduplicate by name
  const seen = new Set();
  const unique = plans.filter((p) => {
    if (seen.has(p.name)) return false;
    seen.add(p.name);
    return true;
  });

  // Try to find free trial info
  const bodyText = document.body.textContent;
  const trialMatch = bodyText.match(/(\d+)[- ]day\s+free\s+trial/i);
  const freeTrial = trialMatch ? `${trialMatch[1]}-day free trial` : '';
  const noCCMatch = /no\s+credit\s+card/i.test(bodyText);
  const fullTrial = freeTrial + (noCCMatch ? ', no credit card required' : '');

  return {
    currency: 'USD',
    free_trial: fullTrial || '',
    plans: unique,
  };
}

function extractStats() {
  const stats = {};
  const bodyText = document.body.textContent;

  // Look for prominent numbers with context
  const patterns = [
    { key: 'accounts_managed', regex: /([\d,]+\+?)\s*(?:accounts?\s*managed|active\s*accounts?)/i },
    { key: 'followers_delivered', regex: /([\d.]+[MmKk]\+?)\s*(?:followers?\s*(?:delivered|grown|gained))/i },
    { key: 'engagement_rate', regex: /([\d.]+%)\s*(?:engagement\s*rate|avg\.?\s*engagement)/i },
    { key: 'dm_reply_rate', regex: /([\d.]+%)\s*(?:(?:DM|dm|message)\s*reply\s*rate|reply\s*rate)/i },
    { key: 'daily_actions', regex: /([\d,]+)\s*(?:actions?\s*(?:per\s*)?(?:day|daily)|daily\s*actions?)/i },
    { key: 'monthly_growth', regex: /\+?([\d,]+)\s*followers?\s*\/?\s*month/i },
  ];

  for (const { key, regex } of patterns) {
    const match = bodyText.match(regex);
    if (match) {
      stats[key] = match[0].trim();
    }
  }

  // Also try to extract from stat-like elements
  const statEls = document.querySelectorAll(
    '[class*="stat"], [class*="Stat"], [class*="metric"], [class*="Metric"], [class*="number"], [class*="Number"], [class*="counter"], [class*="Counter"]'
  );
  for (const el of statEls) {
    const text = el.textContent.trim();
    if (text && !stats._raw) stats._raw = [];
    if (text) stats._raw = [...(stats._raw || []), text.replace(/\s+/g, ' ')];
  }

  return stats;
}

function extractDifferentiators() {
  const differentiators = [];
  const bodyText = document.body.textContent;

  // Look for sections about "why", "different", "unique", "vs", "compared"
  const sections = document.querySelectorAll('section, [class*="section"], [class*="Section"]');

  for (const section of sections) {
    const heading = section.querySelector('h2, h3');
    if (!heading) continue;
    const headingText = heading.textContent.toLowerCase();

    if (/why|different|unique|better|advantage|vs|compared|stand.?out|what.?sets/i.test(headingText)) {
      const items = section.querySelectorAll('li, p, [class*="item"], [class*="feature"]');
      for (const item of items) {
        const text = item.textContent.trim().replace(/\s+/g, ' ');
        if (text.length > 10 && text.length < 500) {
          differentiators.push(text);
        }
      }
    }
  }

  // Also look for value prop / USP sections
  const uspEls = document.querySelectorAll(
    '[class*="usp"], [class*="USP"], [class*="value-prop"], [class*="ValueProp"], [class*="benefit"], [class*="Benefit"]'
  );
  for (const el of uspEls) {
    const text = el.textContent.trim().replace(/\s+/g, ' ');
    if (text.length > 10 && text.length < 500) {
      differentiators.push(text);
    }
  }

  // Deduplicate
  return [...new Set(differentiators)];
}

function extractCTAs() {
  const ctas = [];

  // All links and buttons that look like CTAs
  const candidates = document.querySelectorAll(
    'a[class*="cta"], a[class*="CTA"], a[class*="btn"], a[class*="Btn"], a[class*="button"], a[class*="Button"], button[class*="cta"], button[class*="CTA"], button[class*="btn"], button[class*="Button"], a[href*="signup"], a[href*="register"], a[href*="trial"], a[href*="start"], a[href*="get-started"], a[href*="book"], a[href*="demo"]'
  );

  for (const el of candidates) {
    const text = el.textContent.trim().replace(/\s+/g, ' ');
    const href = el.href || el.getAttribute('href') || '';
    if (text && text.length < 100) {
      ctas.push({ text, href });
    }
  }

  // Also grab any prominent buttons in hero / header sections
  const heroButtons = document.querySelectorAll(
    '[class*="hero"] a, [class*="Hero"] a, [class*="hero"] button, [class*="Hero"] button, header a[class*="btn"], header a[class*="button"]'
  );
  for (const el of heroButtons) {
    const text = el.textContent.trim().replace(/\s+/g, ' ');
    const href = el.href || el.getAttribute('href') || '';
    if (text && text.length < 100) {
      ctas.push({ text, href });
    }
  }

  // Deduplicate by text
  const seen = new Set();
  return ctas.filter((c) => {
    const key = c.text.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// ---------------------------------------------------------------------------
// Full-page text extraction (fallback for structured extraction)
// ---------------------------------------------------------------------------

function extractFullPageText() {
  return document.body.innerText.replace(/\n{3,}/g, '\n\n').trim();
}

// ---------------------------------------------------------------------------
// Main scraper
// ---------------------------------------------------------------------------

/**
 * Scrape the website at the given URL and return a structured analysis object.
 *
 * @param {string} url - The URL to analyze.
 * @param {object} [options]
 * @param {boolean} [options.force=false] - Skip cache check.
 * @returns {Promise<object>} The analysis data.
 */
export async function analyzeWebsite(url, options = {}) {
  const { force = false } = options;

  // ---- Cache check ----
  if (!force && isCacheFresh()) {
    console.log('Analysis cached, skipping');
    const cached = JSON.parse(readFileSync(OUTPUT_PATH, 'utf-8'));
    return cached;
  }

  console.log(`Analyzing ${url} ...`);

  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({
      userAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      viewport: { width: 1440, height: 900 },
    });
    const page = await context.newPage();

    // Navigate and wait for network idle so JS-rendered content is available
    await page.goto(url, { waitUntil: 'networkidle', timeout: 60_000 });

    // Give client-side hydration a moment
    await page.waitForTimeout(2000);

    // Scroll to bottom to trigger lazy-loaded content, then back to top
    await page.evaluate(async () => {
      const delay = (ms) => new Promise((r) => setTimeout(r, ms));
      const step = Math.max(window.innerHeight / 2, 400);
      for (let y = 0; y < document.body.scrollHeight; y += step) {
        window.scrollTo(0, y);
        await delay(300);
      }
      window.scrollTo(0, 0);
    });
    await page.waitForTimeout(1000);

    // ---- Extract structured data ----
    const brand = await safeEval(page, extractBrandInfo) || {};
    const agents = await safeEval(page, extractAgents) || [];
    const pricing = await safeEval(page, extractPricing) || {};
    const social_proof = await safeEval(page, extractStats) || {};
    const differentiators = await safeEval(page, extractDifferentiators) || [];
    const ctas = await safeEval(page, extractCTAs) || [];
    const fullText = await safeEval(page, extractFullPageText) || '';

    await browser.close();
    browser = null;

    // ---- Assemble analysis object ----
    const analysis = {
      brand: {
        name: brand.name || '',
        domain: brand.domain || '',
        live_site: brand.live_site || new URL(url).hostname,
        tagline: brand.tagline || '',
        description: brand.description || '',
      },
      product: {
        agents: agents.length > 0 ? agents : [],
      },
      pricing: {
        currency: pricing.currency || 'USD',
        free_trial: pricing.free_trial || '',
        plans: pricing.plans || [],
      },
      social_proof: (() => {
        const { _raw, ...rest } = social_proof;
        return {
          ...rest,
          ...((_raw && _raw.length > 0) ? { raw_stats: _raw } : {}),
        };
      })(),
      differentiators,
      ctas,
      analysis_date: new Date().toISOString().slice(0, 10),
      data_source: new URL(url).hostname,
      _meta: {
        scraped_at: new Date().toISOString(),
        url,
        full_text_length: fullText.length,
      },
    };

    // ---- Write to disk ----
    if (!existsSync(DATA_DIR)) {
      mkdirSync(DATA_DIR, { recursive: true });
    }
    writeFileSync(OUTPUT_PATH, JSON.stringify(analysis, null, 2) + '\n', 'utf-8');
    console.log(`Analysis written to ${OUTPUT_PATH}`);

    return analysis;
  } catch (err) {
    console.error('Error during website analysis:', err.message || err);
    if (browser) {
      try { await browser.close(); } catch { /* ignore */ }
    }

    // If we have a stale cache, return it as fallback
    if (existsSync(OUTPUT_PATH)) {
      console.log('Returning stale cached analysis as fallback.');
      return JSON.parse(readFileSync(OUTPUT_PATH, 'utf-8'));
    }

    return null;
  }
}

// ---------------------------------------------------------------------------
// CLI entry point
// ---------------------------------------------------------------------------

async function main() {
  const args = process.argv.slice(2);
  const force = args.includes('--force');
  const url = args.find((a) => !a.startsWith('--'));

  if (!url) {
    console.error('Usage: node scripts/analyze-web.js <URL> [--force]');
    process.exit(1);
  }

  try {
    new URL(url);
  } catch {
    console.error(`Invalid URL: ${url}`);
    process.exit(1);
  }

  const result = await analyzeWebsite(url, { force });

  if (result) {
    console.log('\nExtracted:');
    console.log(`  Brand:          ${result.brand?.name || '(unknown)'}`);
    console.log(`  Agents:         ${result.product?.agents?.length || 0}`);
    console.log(`  Pricing plans:  ${result.pricing?.plans?.length || 0}`);
    console.log(`  Differentiators:${result.differentiators?.length || 0}`);
    console.log(`  CTAs:           ${result.ctas?.length || 0}`);
  }
}

// Run CLI only when executed directly (not imported)
const isDirectRun =
  process.argv[1] &&
  (process.argv[1] === fileURLToPath(import.meta.url) ||
   process.argv[1].endsWith('/analyze-web.js'));

if (isDirectRun) {
  main();
}
