/**
 * publish-content.js — Unified content publisher for ALL formats via Upload-Post API.
 *
 * Reads today's (or --date specified) output from output/YYYY-MM-DD/,
 * detects the format from post-info.json, and publishes via the Upload-Post API.
 *
 * Usage:
 *   node scripts/publish-content.js                  # publishes today's content
 *   node scripts/publish-content.js --date 2026-03-13
 *
 * Exports:
 *   publishContent(dateStr) — async function for programmatic use
 */

import { readFile, readdir, writeFile, access } from 'node:fs/promises';
import { join, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from 'dotenv';

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

const __filename = fileURLToPath(import.meta.url);
const PROJECT_ROOT = join(__filename, '..', '..');

config({ path: join(PROJECT_ROOT, '.env') });

const API_BASE = 'https://app.upload-post.com/api';

// ---------------------------------------------------------------------------
// Logger — writes to both console and logs/publisher.log
// ---------------------------------------------------------------------------

async function log(level, message, data = null) {
  const ts = new Date().toISOString();
  const line = `[${ts}] [${level.toUpperCase()}] ${message}${data ? ' ' + JSON.stringify(data) : ''}`;
  console[level === 'error' ? 'error' : 'log'](line);

  try {
    const logDir = join(PROJECT_ROOT, 'logs');
    const logFile = join(logDir, 'publisher.log');
    await writeFile(logFile, line + '\n', { flag: 'a' });
  } catch {
    // Logging to file failed — not critical, move on
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function todayDateStr() {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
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

/** Read a file as a Buffer (for uploading). */
async function readFileBuffer(filePath) {
  return readFile(filePath);
}

/**
 * Build a multipart/form-data body manually using native Node.js primitives.
 * Returns { body: Buffer, contentType: string }.
 */
function buildMultipart(fields, files) {
  const boundary = `----FormBoundary${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
  const CRLF = '\r\n';
  const parts = [];

  // Text fields — handles repeated keys like platform[]
  for (const { name, value } of fields) {
    parts.push(
      `--${boundary}${CRLF}` +
      `Content-Disposition: form-data; name="${name}"${CRLF}${CRLF}` +
      `${value}${CRLF}`
    );
  }

  // File fields — handles repeated keys like photos[]
  const fileParts = [];
  for (const { name, filename, buffer, contentType } of files) {
    const header =
      `--${boundary}${CRLF}` +
      `Content-Disposition: form-data; name="${name}"; filename="${filename}"${CRLF}` +
      `Content-Type: ${contentType}${CRLF}${CRLF}`;
    fileParts.push({ header, buffer });
  }

  // Assemble everything into a single Buffer
  const textBuf = Buffer.from(parts.join(''), 'utf-8');
  const closingBuf = Buffer.from(`--${boundary}--${CRLF}`, 'utf-8');

  const buffers = [textBuf];
  for (const fp of fileParts) {
    buffers.push(Buffer.from(fp.header, 'utf-8'));
    buffers.push(fp.buffer);
    buffers.push(Buffer.from(CRLF, 'utf-8'));
  }
  buffers.push(closingBuf);

  return {
    body: Buffer.concat(buffers),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

/**
 * Detect MIME type from file extension.
 */
function mimeFromExt(filename) {
  const ext = extname(filename).toLowerCase();
  const map = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.mp4': 'video/mp4',
    '.mov': 'video/quicktime',
    '.avi': 'video/x-msvideo',
    '.mkv': 'video/x-matroska',
  };
  return map[ext] || 'application/octet-stream';
}

// ---------------------------------------------------------------------------
// API interaction
// ---------------------------------------------------------------------------

/**
 * Make an authenticated POST request to the Upload-Post API.
 * Returns { ok, status, data } where data is the parsed JSON response.
 */
async function apiPost(endpoint, multipart, token) {
  const url = `${API_BASE}/${endpoint}`;
  await log('info', `POST ${url} (${multipart.body.length} bytes)`);

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': multipart.contentType,
      },
      body: multipart.body,
    });

    let data = null;
    const text = await response.text();
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text };
    }

    await log('info', `Response ${response.status}`, data);
    return { ok: response.ok, status: response.status, data };
  } catch (err) {
    await log('error', `Request to ${url} failed: ${err.message}`);
    return { ok: false, status: 0, data: null, error: err.message };
  }
}

// ---------------------------------------------------------------------------
// Publishing strategies by format
// ---------------------------------------------------------------------------

/**
 * Publish a carousel (multiple photos) or single photo post.
 */
async function publishPhotos(imageFiles, caption, platforms, token, user) {
  const fields = [];

  fields.push({ name: 'caption', value: caption });
  for (const plat of platforms) {
    fields.push({ name: 'platform[]', value: plat });
  }
  fields.push({ name: 'auto_add_music', value: 'true' });
  fields.push({ name: 'privacy_level', value: 'PUBLIC_TO_EVERYONE' });
  fields.push({ name: 'user', value: user });

  const files = [];
  for (const imgFile of imageFiles) {
    const buf = await readFileBuffer(imgFile.path);
    files.push({
      name: 'photos[]',
      filename: imgFile.name,
      buffer: buf,
      contentType: mimeFromExt(imgFile.name),
    });
  }

  const multipart = buildMultipart(fields, files);
  return apiPost('upload_photos', multipart, token);
}

/**
 * Publish a story.
 * Falls back to manual_required if the endpoint is unavailable.
 */
async function publishStory(imageFiles, caption, platforms, token, user) {
  const fields = [];

  fields.push({ name: 'caption', value: caption });
  for (const plat of platforms) {
    fields.push({ name: 'platform[]', value: plat });
  }
  fields.push({ name: 'auto_add_music', value: 'true' });
  fields.push({ name: 'privacy_level', value: 'PUBLIC_TO_EVERYONE' });
  fields.push({ name: 'user', value: user });

  const files = [];
  for (const imgFile of imageFiles) {
    const buf = await readFileBuffer(imgFile.path);
    files.push({
      name: 'photos[]',
      filename: imgFile.name,
      buffer: buf,
      contentType: mimeFromExt(imgFile.name),
    });
  }

  const multipart = buildMultipart(fields, files);
  const result = await apiPost('upload_stories', multipart, token);

  if (!result.ok && (result.status === 404 || result.status === 405 || result.status === 501)) {
    return {
      ok: false,
      status: result.status,
      data: null,
      manualRequired: true,
      reason: 'Stories not supported by Upload-Post API',
    };
  }

  return result;
}

/**
 * Publish a reel/video.
 * Falls back to manual_required if the endpoint is unavailable.
 */
async function publishVideo(videoFiles, caption, platforms, token, user) {
  const fields = [];

  fields.push({ name: 'caption', value: caption });
  for (const plat of platforms) {
    fields.push({ name: 'platform[]', value: plat });
  }
  fields.push({ name: 'auto_add_music', value: 'true' });
  fields.push({ name: 'privacy_level', value: 'PUBLIC_TO_EVERYONE' });
  fields.push({ name: 'user', value: user });

  const files = [];
  for (const vFile of videoFiles) {
    const buf = await readFileBuffer(vFile.path);
    files.push({
      name: 'videos[]',
      filename: vFile.name,
      buffer: buf,
      contentType: mimeFromExt(vFile.name),
    });
  }

  const multipart = buildMultipart(fields, files);
  const result = await apiPost('upload_videos', multipart, token);

  if (!result.ok && (result.status === 404 || result.status === 405 || result.status === 501)) {
    return {
      ok: false,
      status: result.status,
      data: null,
      manualRequired: true,
      reason: 'Video upload not supported',
    };
  }

  return result;
}

// ---------------------------------------------------------------------------
// Core publish logic
// ---------------------------------------------------------------------------

export async function publishContent(dateStr) {
  const date = dateStr || todayDateStr();
  const outputDir = join(PROJECT_ROOT, 'output', date);

  await log('info', `Publishing content for ${date}`);
  await log('info', `Output directory: ${outputDir}`);

  // ---- Validate environment ------------------------------------------------
  const token = process.env.UPLOADPOST_TOKEN;
  const user = process.env.UPLOADPOST_USER;

  if (!token || !user) {
    await log('error', 'Missing API credentials. Set UPLOADPOST_TOKEN and UPLOADPOST_USER in .env');
    return { success: false, error: 'Missing API credentials' };
  }

  const platforms = (process.env.PUBLISH_PLATFORMS || 'instagram,tiktok')
    .split(',')
    .map(p => p.trim())
    .filter(Boolean);

  await log('info', `Platforms: ${platforms.join(', ')}`);

  // ---- Verify output directory exists --------------------------------------
  if (!(await fileExists(outputDir))) {
    await log('error', `Output directory not found: ${outputDir}`);
    return { success: false, error: `No output for ${date}` };
  }

  // ---- Load post-info.json -------------------------------------------------
  const postInfoPath = join(outputDir, 'post-info.json');
  let postInfo = {};

  if (await fileExists(postInfoPath)) {
    try {
      const raw = await readFile(postInfoPath, 'utf-8');
      postInfo = JSON.parse(raw);
      await log('info', 'Loaded post-info.json', postInfo);
    } catch (err) {
      await log('error', `Failed to parse post-info.json: ${err.message}`);
      postInfo = {};
    }
  } else {
    await log('info', 'No post-info.json found — will auto-detect format from files');
  }

  // ---- Read caption --------------------------------------------------------
  const captionPath = join(outputDir, 'caption.txt');
  let caption = '';

  if (await fileExists(captionPath)) {
    caption = (await readFile(captionPath, 'utf-8')).trim();
    await log('info', `Caption loaded (${caption.length} chars)`);
  } else {
    await log('warn', 'No caption.txt found — publishing with empty caption');
  }

  // ---- Discover media files ------------------------------------------------
  const allFiles = await readdir(outputDir);

  const imageExts = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp']);
  const videoExts = new Set(['.mp4', '.mov', '.avi', '.mkv']);

  const imageFiles = allFiles
    .filter(f => imageExts.has(extname(f).toLowerCase()))
    .sort((a, b) => {
      // Sort slide-*.jpg files numerically: slide-1.jpg, slide-2.jpg, ...
      const numA = a.match(/slide[_-]?(\d+)/i);
      const numB = b.match(/slide[_-]?(\d+)/i);
      if (numA && numB) return parseInt(numA[1]) - parseInt(numB[1]);
      if (numA) return -1;
      if (numB) return 1;
      return a.localeCompare(b);
    })
    .map(f => ({ name: f, path: join(outputDir, f) }));

  const videoFiles = allFiles
    .filter(f => videoExts.has(extname(f).toLowerCase()))
    .sort()
    .map(f => ({ name: f, path: join(outputDir, f) }));

  await log('info', `Found ${imageFiles.length} image(s), ${videoFiles.length} video(s)`);

  // ---- Detect format -------------------------------------------------------
  let format = postInfo.format || postInfo.type || null;

  if (!format) {
    // Auto-detect from files present
    if (videoFiles.length > 0) {
      format = 'reel';
    } else if (imageFiles.length > 1) {
      format = 'carousel';
    } else if (imageFiles.length === 1) {
      // Check filename hints for story
      const name = imageFiles[0].name.toLowerCase();
      if (name.includes('story')) {
        format = 'story';
      } else {
        format = 'single';
      }
    } else {
      await log('error', 'No media files found in output directory');
      postInfo.status = 'failed';
      postInfo.error = 'No media files found';
      postInfo.published_at = new Date().toISOString();
      await writeFile(postInfoPath, JSON.stringify(postInfo, null, 2) + '\n');
      return { success: false, error: 'No media files found' };
    }
  }

  format = format.toLowerCase();
  await log('info', `Detected format: ${format}`);

  // ---- Publish based on format ---------------------------------------------
  let result;

  try {
    switch (format) {
      case 'carousel': {
        // Limit to 6 photos per Upload-Post API constraint
        const slides = imageFiles.slice(0, 6);
        if (imageFiles.length > 6) {
          await log('warn', `Carousel has ${imageFiles.length} images — only the first 6 will be uploaded`);
        }
        await log('info', `Publishing carousel with ${slides.length} slide(s)`);
        result = await publishPhotos(slides, caption, platforms, token, user);
        break;
      }

      case 'single':
      case 'single_photo':
      case 'photo': {
        const photo = imageFiles.slice(0, 1);
        if (photo.length === 0) {
          throw new Error('No image files found for single-photo post');
        }
        await log('info', 'Publishing single photo post');
        result = await publishPhotos(photo, caption, platforms, token, user);
        break;
      }

      case 'story':
      case 'stories': {
        const storyFiles = imageFiles.length > 0 ? imageFiles : videoFiles;
        if (storyFiles.length === 0) {
          throw new Error('No media files found for story');
        }
        await log('info', `Publishing story (${storyFiles.length} file(s))`);
        result = await publishStory(storyFiles, caption, platforms, token, user);
        break;
      }

      case 'reel':
      case 'video':
      case 'reels': {
        if (videoFiles.length === 0) {
          throw new Error('No video files found for reel/video post');
        }
        await log('info', `Publishing reel/video (${videoFiles.length} file(s))`);
        result = await publishVideo(videoFiles, caption, platforms, token, user);
        break;
      }

      default: {
        // Unknown format — try as photo if images exist, otherwise fail
        if (imageFiles.length > 0) {
          await log('warn', `Unknown format "${format}" — falling back to photo upload`);
          result = await publishPhotos(imageFiles.slice(0, 6), caption, platforms, token, user);
        } else if (videoFiles.length > 0) {
          await log('warn', `Unknown format "${format}" — falling back to video upload`);
          result = await publishVideo(videoFiles, caption, platforms, token, user);
        } else {
          throw new Error(`Unknown format "${format}" and no media files found`);
        }
      }
    }
  } catch (err) {
    await log('error', `Publish error: ${err.message}`);
    postInfo.status = 'failed';
    postInfo.error = err.message;
    postInfo.published_at = new Date().toISOString();
    await writeFile(postInfoPath, JSON.stringify(postInfo, null, 2) + '\n');
    return { success: false, error: err.message };
  }

  // ---- Process result and update post-info.json ----------------------------
  if (result.manualRequired) {
    await log('warn', `Manual upload required: ${result.reason}`);
    postInfo.status = 'manual_required';
    postInfo.reason = result.reason;
    postInfo.published_at = new Date().toISOString();
    postInfo.platforms = platforms;
    await writeFile(postInfoPath, JSON.stringify(postInfo, null, 2) + '\n');
    return { success: false, manualRequired: true, reason: result.reason };
  }

  if (result.ok) {
    await log('info', 'Content published successfully');
    postInfo.status = 'published';
    postInfo.published_at = new Date().toISOString();
    postInfo.platforms = platforms;
    postInfo.format = format;

    // Save the request_id from the API response for analytics tracking
    if (result.data) {
      if (result.data.request_id) {
        postInfo.request_id = result.data.request_id;
      } else if (result.data.id) {
        postInfo.request_id = result.data.id;
      }
      postInfo.api_response = result.data;
    }

    await writeFile(postInfoPath, JSON.stringify(postInfo, null, 2) + '\n');
    return { success: true, data: result.data, format, platforms };
  }

  // API returned an error
  await log('error', `API error (HTTP ${result.status})`, result.data);
  postInfo.status = 'failed';
  postInfo.error = `API returned HTTP ${result.status}`;
  postInfo.api_response = result.data;
  postInfo.published_at = new Date().toISOString();
  postInfo.platforms = platforms;
  await writeFile(postInfoPath, JSON.stringify(postInfo, null, 2) + '\n');
  return { success: false, error: `API error ${result.status}`, data: result.data };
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
    dateStr = todayDateStr();
  }

  // Validate date format
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    console.error(`Invalid date format: ${dateStr}. Expected YYYY-MM-DD.`);
    process.exit(1);
  }

  console.log(`\n=== Upload-Post Publisher ===`);
  console.log(`Date:      ${dateStr}`);
  console.log(`Platforms: ${process.env.PUBLISH_PLATFORMS || 'instagram,tiktok'}`);
  console.log(`User:      ${process.env.UPLOADPOST_USER || '(not set)'}`);
  console.log(`Token:     ${process.env.UPLOADPOST_TOKEN ? '***' + process.env.UPLOADPOST_TOKEN.slice(-8) : '(not set)'}`);
  console.log('');

  const result = await publishContent(dateStr);

  if (result.success) {
    console.log('\nPublished successfully.');
    if (result.data?.request_id) {
      console.log(`Request ID: ${result.data.request_id}`);
    }
    process.exit(0);
  } else if (result.manualRequired) {
    console.log(`\nManual upload required: ${result.reason}`);
    console.log('Post info has been updated — upload manually and update status.');
    process.exit(0);
  } else {
    console.error(`\nPublish failed: ${result.error}`);
    process.exit(1);
  }
}

// Run as CLI if invoked directly
const isMainModule = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isMainModule) {
  main().catch(async (err) => {
    await log('error', `Unhandled error: ${err.message}`);
    console.error('Fatal error:', err);
    process.exit(1);
  });
}
