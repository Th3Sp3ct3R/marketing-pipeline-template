#!/usr/bin/env bash
# --------------------------------------------------------------------------
# generate-slides.sh — Orchestrate a 6-slide Instagram carousel generation.
#
# Reads the first item from data/content-queue.json (if available) and calls
# scripts/generate_image.py once per slide.  Slide 1 is text-to-image; slides
# 2-6 pass slide-1.jpg as a --reference for visual coherence.
#
# Usage:
#   bash scripts/generate-slides.sh            # uses today's date
#   DATE=2026-03-14 bash scripts/generate-slides.sh  # override date
# --------------------------------------------------------------------------
set -euo pipefail

# ── Paths ─────────────────────────────────────────────────────────────────
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"
QUEUE_FILE="$PROJECT_ROOT/data/content-queue.json"
HOOKS_FILE="$PROJECT_ROOT/templates/carousel-hooks.json"
PYTHON_SCRIPT="$SCRIPT_DIR/generate_image.py"
TODAY="${DATE:-$(date +%Y-%m-%d)}"
OUTPUT_DIR="$PROJECT_ROOT/output/$TODAY"

# ── Helpers ───────────────────────────────────────────────────────────────
log()  { echo "[generate-slides] $*"; }
fail() { echo "[generate-slides] ERROR: $*" >&2; exit 1; }

# Minimal JSON string reader — extracts a top-level string value by key.
# Usage: json_string '{"a":"b"}' a  =>  b
# Falls back to empty string when the key is missing.
json_string() {
    local json="$1" key="$2"
    echo "$json" | python3 -c "
import sys, json
d = json.load(sys.stdin)
print(d.get('$key', ''))" 2>/dev/null || echo ""
}

# Read a JSON array element by index. Returns the element as a JSON string.
json_array_item() {
    local file="$1" path="$2" index="$3"
    python3 -c "
import sys, json, pathlib
data = json.loads(pathlib.Path('$file').read_text())
items = data
for key in '$path'.split('.'):
    if key:
        items = items[key]
item = items[$index] if len(items) > $index else None
if item is None:
    sys.exit(1)
if isinstance(item, dict):
    print(json.dumps(item))
else:
    print(item)
" 2>/dev/null
}

# ── Read content brief ────────────────────────────────────────────────────
HOOK=""
TOPIC=""
SLIDE_ARC_RAW=""
CONTENT_TYPE=""
HAS_BRIEF=false

if [ -f "$QUEUE_FILE" ]; then
    BRIEF="$(json_array_item "$QUEUE_FILE" "queue" 0 2>/dev/null || echo "")"
    if [ -n "$BRIEF" ] && [ "$BRIEF" != "null" ]; then
        HAS_BRIEF=true
        HOOK="$(echo "$BRIEF" | python3 -c "import sys,json; d=json.load(sys.stdin); print(d.get('hook',''))" 2>/dev/null || echo "")"
        TOPIC="$(echo "$BRIEF" | python3 -c "import sys,json; d=json.load(sys.stdin); print(d.get('topic',''))" 2>/dev/null || echo "")"
        CONTENT_TYPE="$(echo "$BRIEF" | python3 -c "import sys,json; d=json.load(sys.stdin); print(d.get('contentType',''))" 2>/dev/null || echo "")"
        # Try to read slideArc as a JSON object
        SLIDE_ARC_RAW="$(echo "$BRIEF" | python3 -c "
import sys, json
d = json.load(sys.stdin)
arc = d.get('slideArc', {})
if isinstance(arc, dict):
    for k in sorted(arc.keys()):
        print(arc[k])
elif isinstance(arc, list):
    for v in arc:
        print(v)
" 2>/dev/null || echo "")"
    fi
fi

log "Date:     $TODAY"
log "Brief:    $([ "$HAS_BRIEF" = true ] && echo 'loaded from content-queue.json' || echo 'none — using defaults')"
log "Hook:     ${HOOK:-<default>}"
log "Topic:    ${TOPIC:-<default>}"
log ""

# ── Build per-slide prompts ───────────────────────────────────────────────
# If we have a slideArc from the brief, use it. Otherwise fall back to
# generic prompts built around the hook/topic (or fully generic defaults).

declare -a SLIDE_PROMPTS

if [ -n "$SLIDE_ARC_RAW" ]; then
    # Read slideArc lines into array
    mapfile -t ARC_LINES <<< "$SLIDE_ARC_RAW"
    for i in "${!ARC_LINES[@]}"; do
        SLIDE_PROMPTS[$((i+1))]="${ARC_LINES[$i]}"
    done
fi

# Ensure we have exactly 6 prompts — fill gaps with defaults.
DEFAULT_TOPIC="${TOPIC:-Instagram growth strategies}"
DEFAULT_HOOK="${HOOK:-The secret strategy top creators use in 2026}"

[ -z "${SLIDE_PROMPTS[1]:-}" ] && SLIDE_PROMPTS[1]="Bold hook slide: '${DEFAULT_HOOK}'. Large eye-catching typography on dark background, sense of urgency, scroll-stopping visual."
[ -z "${SLIDE_PROMPTS[2]:-}" ] && SLIDE_PROMPTS[2]="Problem slide about ${DEFAULT_TOPIC}: show a relatable pain point creators face. Frustrated person looking at declining metrics, dark moody tones."
[ -z "${SLIDE_PROMPTS[3]:-}" ] && SLIDE_PROMPTS[3]="Agitation slide: why common solutions for ${DEFAULT_TOPIC} fail. Visual comparison of bad vs good approaches, warning iconography, dark aesthetic."
[ -z "${SLIDE_PROMPTS[4]:-}" ] && SLIDE_PROMPTS[4]="Solution slide: introduce the proven framework for ${DEFAULT_TOPIC}. Clean diagram or step-by-step visual, glowing accent colors on dark background."
[ -z "${SLIDE_PROMPTS[5]:-}" ] && SLIDE_PROMPTS[5]="Evidence slide: data and proof supporting the solution for ${DEFAULT_TOPIC}. Charts, statistics, before-and-after metrics, professional data visualization."
[ -z "${SLIDE_PROMPTS[6]:-}" ] && SLIDE_PROMPTS[6]="CTA slide: 'Save this for later. Follow for more.' Clean call-to-action with arrow icons, bookmark icon, dark premium background, strong contrast."

# ── Create output directory ───────────────────────────────────────────────
mkdir -p "$OUTPUT_DIR"
log "Output:   $OUTPUT_DIR"
log ""

# ── Generate slides ───────────────────────────────────────────────────────
SLIDE1_PATH="$OUTPUT_DIR/slide-1.jpg"
FAILED=0

for SLIDE_NUM in 1 2 3 4 5 6; do
    SLIDE_PATH="$OUTPUT_DIR/slide-${SLIDE_NUM}.jpg"
    PROMPT="${SLIDE_PROMPTS[$SLIDE_NUM]}"

    log "────────────────────────────────────────────"
    log "Slide $SLIDE_NUM / 6"
    log "Prompt: ${PROMPT:0:100}$([ ${#PROMPT} -gt 100 ] && echo '...')"

    CMD=(uv run "$PYTHON_SCRIPT"
        --prompt "$PROMPT"
        --output "$SLIDE_PATH"
        --slide-num "$SLIDE_NUM"
    )

    # Slides 2-6 reference slide 1 for visual coherence
    if [ "$SLIDE_NUM" -gt 1 ] && [ -f "$SLIDE1_PATH" ]; then
        CMD+=(--reference "$SLIDE1_PATH")
    fi

    if "${CMD[@]}"; then
        log "Slide $SLIDE_NUM: OK"
    else
        log "Slide $SLIDE_NUM: FAILED"
        FAILED=$((FAILED + 1))
    fi
    log ""
done

# ── Summary ───────────────────────────────────────────────────────────────
log "════════════════════════════════════════════"
log "Carousel generation complete."
log "  Output dir : $OUTPUT_DIR"
log "  Succeeded  : $((6 - FAILED)) / 6"
log "  Failed     : $FAILED / 6"

if [ "$FAILED" -gt 0 ]; then
    log "WARNING: $FAILED slide(s) failed to generate."
    exit 1
fi

log "All slides generated successfully."
exit 0
