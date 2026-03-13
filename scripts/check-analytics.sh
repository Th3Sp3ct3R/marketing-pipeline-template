#!/usr/bin/env bash
# --------------------------------------------------------------------------
# check-analytics.sh — Fetch analytics from Upload-Post API.
#
# Three modes:
#   profile      — Overall profile analytics (TikTok + Instagram)
#   post         — Per-post analytics for a specific date's published post
#   impressions  — Total lifetime impressions
#
# Usage:
#   bash scripts/check-analytics.sh profile
#   bash scripts/check-analytics.sh post --date 2026-03-12
#   bash scripts/check-analytics.sh impressions
#
# Defaults to yesterday's date for "post" mode (24h delay for data).
# Saves results to data/analytics-YYYY-MM-DD.json
# --------------------------------------------------------------------------
set -euo pipefail

# ── Paths ─────────────────────────────────────────────────────────────────
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"
ENV_FILE="$PROJECT_ROOT/.env"
DATA_DIR="$PROJECT_ROOT/data"

API_BASE="https://app.upload-post.com/api"

# ── Helpers ───────────────────────────────────────────────────────────────
log()  { echo "[check-analytics] $(date +%H:%M:%S) $*"; }
warn() { echo "[check-analytics] $(date +%H:%M:%S) WARN: $*" >&2; }
fail() { echo "[check-analytics] $(date +%H:%M:%S) ERROR: $*" >&2; exit 1; }

# Get yesterday's date (cross-platform: macOS + Linux)
yesterday() {
    if date -v -1d +%Y-%m-%d 2>/dev/null; then
        return
    fi
    date -d "yesterday" +%Y-%m-%d 2>/dev/null || date +%Y-%m-%d
}

# ── Load .env ─────────────────────────────────────────────────────────────
if [ -f "$ENV_FILE" ]; then
    # Source .env safely — only export KEY=VALUE lines, skip comments/blanks
    while IFS='=' read -r key value; do
        # Skip comments and blank lines
        [[ -z "$key" || "$key" =~ ^# ]] && continue
        # Trim whitespace from key
        key="$(echo "$key" | xargs)"
        # Remove surrounding quotes from value
        value="$(echo "$value" | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//")"
        export "$key=$value" 2>/dev/null || true
    done < "$ENV_FILE"
else
    warn ".env file not found at $ENV_FILE"
fi

# ── Validate credentials ─────────────────────────────────────────────────
UPLOADPOST_TOKEN="${UPLOADPOST_TOKEN:-}"
UPLOADPOST_USER="${UPLOADPOST_USER:-}"

if [ -z "$UPLOADPOST_TOKEN" ]; then
    fail "UPLOADPOST_TOKEN not set. Add it to .env or export it."
fi

if [ -z "$UPLOADPOST_USER" ]; then
    fail "UPLOADPOST_USER not set. Add it to .env or export it."
fi

# ── Parse CLI args ────────────────────────────────────────────────────────
MODE="${1:-}"
DATE_ARG=""

shift 2>/dev/null || true

while [ $# -gt 0 ]; do
    case "$1" in
        --date)
            if [ -n "${2:-}" ]; then
                DATE_ARG="$2"
                shift 2
            else
                fail "--date requires a YYYY-MM-DD argument"
            fi
            ;;
        *)
            warn "Unknown argument: $1"
            shift
            ;;
    esac
done

# Default date: yesterday (analytics need ~24h to populate)
TARGET_DATE="${DATE_ARG:-$(yesterday)}"

# Validate mode
if [ -z "$MODE" ]; then
    echo ""
    echo "Usage: bash scripts/check-analytics.sh [profile|post|impressions] [--date YYYY-MM-DD]"
    echo ""
    echo "Modes:"
    echo "  profile      Fetch overall profile analytics (TikTok + Instagram)"
    echo "  post         Fetch per-post analytics for a specific date"
    echo "  impressions  Fetch total lifetime impressions"
    echo ""
    echo "Options:"
    echo "  --date YYYY-MM-DD   Target date (defaults to yesterday)"
    echo ""
    exit 0
fi

# Validate date format
if ! echo "$TARGET_DATE" | grep -qE '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'; then
    fail "Invalid date format: $TARGET_DATE. Expected YYYY-MM-DD."
fi

# Ensure data directory exists
mkdir -p "$DATA_DIR"

OUTPUT_FILE="$DATA_DIR/analytics-${TARGET_DATE}.json"

log "Mode:   $MODE"
log "Date:   $TARGET_DATE"
log "User:   $UPLOADPOST_USER"
log "Token:  ***${UPLOADPOST_TOKEN: -8}"
log "Output: $OUTPUT_FILE"
log ""

# ── API helper ────────────────────────────────────────────────────────────
# Makes an authenticated GET request and returns the HTTP status code.
# Response body is saved to a temp file for parsing.
api_get() {
    local url="$1"
    local tmp_file
    tmp_file="$(mktemp)"

    log "GET $url"

    local http_code
    http_code=$(curl -s -o "$tmp_file" -w "%{http_code}" \
        -H "Authorization: Bearer ${UPLOADPOST_TOKEN}" \
        -H "Content-Type: application/json" \
        -H "Accept: application/json" \
        "$url" 2>/dev/null) || {
        warn "curl request failed for $url"
        rm -f "$tmp_file"
        echo "000"
        return
    }

    log "Response: HTTP $http_code"

    # Print the temp file path so the caller can read the body
    echo "$http_code|$tmp_file"
}

# ── Mode: profile ────────────────────────────────────────────────────────
fetch_profile() {
    local url="${API_BASE}/analytics/${UPLOADPOST_USER}?platforms=tiktok,instagram"
    local result
    result="$(api_get "$url")"

    local http_code="${result%%|*}"
    local tmp_file="${result##*|}"

    if [ "$http_code" -ge 200 ] && [ "$http_code" -lt 300 ] 2>/dev/null; then
        log "Profile analytics fetched successfully"

        # Build the output JSON with metadata
        python3 -c "
import json, sys
try:
    with open('$tmp_file', 'r') as f:
        data = json.load(f)
except (json.JSONDecodeError, FileNotFoundError):
    with open('$tmp_file', 'r') as f:
        data = {'raw': f.read()}

output = {
    'fetchedAt': '$(date -u +%Y-%m-%dT%H:%M:%SZ)',
    'date': '$TARGET_DATE',
    'mode': 'profile',
    'user': '$UPLOADPOST_USER',
    'platforms': ['tiktok', 'instagram'],
    'data': data
}
print(json.dumps(output, indent=2))
" > "$OUTPUT_FILE" 2>/dev/null || {
            # Fallback if python3 fails — just save raw response
            cp "$tmp_file" "$OUTPUT_FILE"
        }

        log "Saved to $OUTPUT_FILE"
    else
        warn "Profile analytics request failed (HTTP $http_code)"
        if [ -f "$tmp_file" ]; then
            log "Response body:"
            cat "$tmp_file" >&2
        fi
    fi

    rm -f "$tmp_file"
}

# ── Mode: post ────────────────────────────────────────────────────────────
fetch_post() {
    local post_info_path="$PROJECT_ROOT/output/${TARGET_DATE}/post-info.json"

    if [ ! -f "$post_info_path" ]; then
        warn "No post-info.json found for $TARGET_DATE at: $post_info_path"
        warn "Cannot fetch per-post analytics without a request_id."
        warn "Make sure content was published for this date."
        return 1
    fi

    # Extract request_id from post-info.json
    local request_id
    request_id="$(python3 -c "
import json, pathlib
data = json.loads(pathlib.Path('$post_info_path').read_text())
rid = data.get('request_id', '')
if not rid:
    # Try nested in api_response
    api = data.get('api_response', {})
    rid = api.get('request_id', api.get('id', ''))
print(rid)
" 2>/dev/null)" || request_id=""

    if [ -z "$request_id" ]; then
        warn "No request_id found in $post_info_path"
        warn "Post may not have been published via the API."
        return 1
    fi

    log "Request ID: $request_id"

    local url="${API_BASE}/uploadposts/post-analytics/${request_id}"
    local result
    result="$(api_get "$url")"

    local http_code="${result%%|*}"
    local tmp_file="${result##*|}"

    if [ "$http_code" -ge 200 ] && [ "$http_code" -lt 300 ] 2>/dev/null; then
        log "Post analytics fetched successfully"

        # Read post metadata from post-info.json for enrichment
        python3 -c "
import json, pathlib
try:
    with open('$tmp_file', 'r') as f:
        analytics = json.load(f)
except (json.JSONDecodeError, FileNotFoundError):
    with open('$tmp_file', 'r') as f:
        analytics = {'raw': f.read()}

# Read post-info for metadata enrichment
try:
    post_info = json.loads(pathlib.Path('$post_info_path').read_text())
except:
    post_info = {}

output = {
    'fetchedAt': '$(date -u +%Y-%m-%dT%H:%M:%SZ)',
    'date': '$TARGET_DATE',
    'mode': 'post',
    'user': '$UPLOADPOST_USER',
    'request_id': '$request_id',
    'postMeta': {
        'format': post_info.get('format', None),
        'pillar': post_info.get('pillar', None),
        'hook': post_info.get('hookTemplate', post_info.get('hook', None)),
        'hashtags': post_info.get('hashtags', []),
        'published_at': post_info.get('published_at', None),
    },
    'data': analytics
}
print(json.dumps(output, indent=2))
" > "$OUTPUT_FILE" 2>/dev/null || {
            cp "$tmp_file" "$OUTPUT_FILE"
        }

        log "Saved to $OUTPUT_FILE"
    else
        warn "Post analytics request failed (HTTP $http_code)"
        if [ -f "$tmp_file" ]; then
            log "Response body:"
            cat "$tmp_file" >&2
        fi
    fi

    rm -f "$tmp_file"
}

# ── Mode: impressions ────────────────────────────────────────────────────
fetch_impressions() {
    local url="${API_BASE}/uploadposts/total-impressions/${UPLOADPOST_USER}"
    local result
    result="$(api_get "$url")"

    local http_code="${result%%|*}"
    local tmp_file="${result##*|}"

    if [ "$http_code" -ge 200 ] && [ "$http_code" -lt 300 ] 2>/dev/null; then
        log "Impressions data fetched successfully"

        python3 -c "
import json
try:
    with open('$tmp_file', 'r') as f:
        data = json.load(f)
except (json.JSONDecodeError, FileNotFoundError):
    with open('$tmp_file', 'r') as f:
        data = {'raw': f.read()}

output = {
    'fetchedAt': '$(date -u +%Y-%m-%dT%H:%M:%SZ)',
    'date': '$TARGET_DATE',
    'mode': 'impressions',
    'user': '$UPLOADPOST_USER',
    'data': data
}
print(json.dumps(output, indent=2))
" > "$OUTPUT_FILE" 2>/dev/null || {
            cp "$tmp_file" "$OUTPUT_FILE"
        }

        log "Saved to $OUTPUT_FILE"
    else
        warn "Impressions request failed (HTTP $http_code)"
        if [ -f "$tmp_file" ]; then
            log "Response body:"
            cat "$tmp_file" >&2
        fi
    fi

    rm -f "$tmp_file"
}

# ── Dispatch ──────────────────────────────────────────────────────────────
case "$MODE" in
    profile)
        fetch_profile
        ;;
    post)
        fetch_post
        ;;
    impressions)
        fetch_impressions
        ;;
    *)
        fail "Unknown mode: $MODE. Use one of: profile, post, impressions"
        ;;
esac

log ""
log "Done."
