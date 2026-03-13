#!/usr/bin/env python3
"""
generate_image.py — Generate a single carousel slide image via Gemini API.

Usage:
    python3 scripts/generate_image.py \
        --prompt "slide text" \
        --output output/2026-03-13/slide-1.jpg \
        --slide-num 1 \
        [--reference output/2026-03-13/slide-1.jpg]

Exit codes:
    0  success
    1  failure
"""

import argparse
import io
import os
import sys
import time

# ---------------------------------------------------------------------------
# ENV / .env loading
# ---------------------------------------------------------------------------

def load_env_file(path: str) -> None:
    """Minimal dotenv-style parser — loads KEY=VALUE lines into os.environ."""
    if not os.path.isfile(path):
        return
    with open(path, "r") as fh:
        for line in fh:
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            if "=" not in line:
                continue
            key, _, value = line.partition("=")
            key = key.strip()
            value = value.strip()
            # Strip surrounding quotes if present
            if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
                value = value[1:-1]
            os.environ.setdefault(key, value)


def get_api_key() -> str:
    """Return GEMINI_API_KEY from env, falling back to ../.env relative to this script."""
    key = os.environ.get("GEMINI_API_KEY")
    if key:
        return key

    # Try loading from project-root .env (one level up from scripts/)
    script_dir = os.path.dirname(os.path.abspath(__file__))
    project_root = os.path.dirname(script_dir)
    env_path = os.path.join(project_root, ".env")
    load_env_file(env_path)

    key = os.environ.get("GEMINI_API_KEY")
    if not key:
        print("ERROR: GEMINI_API_KEY not found in environment or .env file", file=sys.stderr)
        sys.exit(1)
    return key


# ---------------------------------------------------------------------------
# Image generation
# ---------------------------------------------------------------------------

TARGET_WIDTH = 768
TARGET_HEIGHT = 1376

STYLE_PREFIX = (
    "Professional Instagram carousel slide, dark premium aesthetic, "
    "clean modern typography, high contrast, no text in bottom 20% of image, "
    "9:16 vertical format"
)


def build_prompt(user_prompt: str, slide_num: int) -> str:
    """Combine the style prefix with the user-supplied slide prompt."""
    return f"{STYLE_PREFIX}. Slide {slide_num} of 6. {user_prompt}"


def load_reference_image(ref_path: str) -> bytes:
    """Read a reference image file and return raw bytes."""
    with open(ref_path, "rb") as f:
        return f.read()


def generate_image(
    prompt: str,
    slide_num: int,
    output_path: str,
    reference_path: str | None = None,
    max_retries: int = 3,
) -> None:
    """Call Gemini to generate an image and save it to *output_path*.

    Uses the google-genai client with response_modalities=["TEXT", "IMAGE"]
    so the model returns inline image data when supported.

    Falls back gracefully: if the response contains no image part, it saves a
    placeholder via Pillow so the rest of the pipeline can continue.
    """
    from google import genai
    from google.genai import types as genai_types

    api_key = get_api_key()
    client = genai.Client(api_key=api_key)

    full_prompt = build_prompt(prompt, slide_num)

    # Build the content parts -------------------------------------------------
    contents: list = []

    if reference_path and os.path.isfile(reference_path):
        ref_bytes = load_reference_image(reference_path)
        contents.append(
            genai_types.Part.from_bytes(data=ref_bytes, mime_type="image/jpeg")
        )
        contents.append(
            f"Using the attached image as a visual style reference for color palette, "
            f"typography style, and overall aesthetic, generate a NEW slide image. "
            f"{full_prompt}"
        )
    else:
        contents.append(full_prompt)

    # Retry loop with exponential backoff -------------------------------------
    last_error: Exception | None = None
    for attempt in range(1, max_retries + 1):
        try:
            print(f"  [attempt {attempt}/{max_retries}] Generating slide {slide_num}...")
            response = client.models.generate_content(
                model="gemini-2.0-flash-exp",
                contents=contents,
                config=genai_types.GenerateContentConfig(
                    response_modalities=["TEXT", "IMAGE"],
                ),
            )

            # Extract image part from response --------------------------------
            image_saved = False
            if response.candidates:
                for part in response.candidates[0].content.parts:
                    if part.inline_data and part.inline_data.mime_type.startswith("image/"):
                        image_bytes = part.inline_data.data
                        _save_and_resize(image_bytes, output_path)
                        image_saved = True
                        break

            if image_saved:
                print(f"  Slide {slide_num} saved to {output_path}")
                return

            # No image part — generate a placeholder --------------------------
            print(
                f"  WARNING: Gemini did not return an image part. "
                f"Creating placeholder for slide {slide_num}.",
                file=sys.stderr,
            )
            _create_placeholder(full_prompt, slide_num, output_path)
            return

        except Exception as exc:
            last_error = exc
            wait = 2 ** attempt  # 2, 4, 8 seconds
            print(
                f"  ERROR on attempt {attempt}: {exc}",
                file=sys.stderr,
            )
            if attempt < max_retries:
                print(f"  Retrying in {wait}s...", file=sys.stderr)
                time.sleep(wait)

    # All retries exhausted ---------------------------------------------------
    print(
        f"  FATAL: All {max_retries} attempts failed for slide {slide_num}. "
        f"Last error: {last_error}",
        file=sys.stderr,
    )
    sys.exit(1)


# ---------------------------------------------------------------------------
# Image helpers
# ---------------------------------------------------------------------------

def _save_and_resize(raw_bytes: bytes, output_path: str) -> None:
    """Decode *raw_bytes* as an image, resize to target dims, save as JPG."""
    from PIL import Image

    os.makedirs(os.path.dirname(output_path) or ".", exist_ok=True)
    img = Image.open(io.BytesIO(raw_bytes))
    img = img.resize((TARGET_WIDTH, TARGET_HEIGHT), Image.LANCZOS)
    img = img.convert("RGB")
    img.save(output_path, "JPEG", quality=92)


def _create_placeholder(prompt: str, slide_num: int, output_path: str) -> None:
    """Create a dark placeholder image with the slide number overlaid."""
    from PIL import Image, ImageDraw, ImageFont

    os.makedirs(os.path.dirname(output_path) or ".", exist_ok=True)
    img = Image.new("RGB", (TARGET_WIDTH, TARGET_HEIGHT), color=(18, 18, 24))
    draw = ImageDraw.Draw(img)

    # Attempt to use a reasonable font; fall back to default
    try:
        font = ImageFont.truetype("/System/Library/Fonts/Helvetica.ttc", 64)
        font_small = ImageFont.truetype("/System/Library/Fonts/Helvetica.ttc", 28)
    except (OSError, IOError):
        font = ImageFont.load_default()
        font_small = font

    # Slide number centered
    text = f"Slide {slide_num}"
    bbox = draw.textbbox((0, 0), text, font=font)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    draw.text(
        ((TARGET_WIDTH - tw) / 2, (TARGET_HEIGHT - th) / 2 - 60),
        text,
        fill=(255, 255, 255),
        font=font,
    )

    # Prompt snippet below
    snippet = prompt[:120] + ("..." if len(prompt) > 120 else "")
    draw.text(
        (40, (TARGET_HEIGHT + th) / 2 + 20),
        snippet,
        fill=(160, 160, 170),
        font=font_small,
    )

    img.save(output_path, "JPEG", quality=92)
    print(f"  Placeholder saved to {output_path}")


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

def main() -> None:
    parser = argparse.ArgumentParser(
        description="Generate a single Instagram carousel slide via Gemini."
    )
    parser.add_argument(
        "--prompt", required=True, help="Text prompt describing the slide content."
    )
    parser.add_argument(
        "--output", required=True, help="Output path for the generated JPG."
    )
    parser.add_argument(
        "--slide-num",
        type=int,
        required=True,
        help="Slide number (1-6).",
    )
    parser.add_argument(
        "--reference",
        default=None,
        help="Path to slide-1.jpg for visual coherence (slides 2-6).",
    )

    args = parser.parse_args()

    generate_image(
        prompt=args.prompt,
        slide_num=args.slide_num,
        output_path=args.output,
        reference_path=args.reference,
    )

    sys.exit(0)


if __name__ == "__main__":
    main()
