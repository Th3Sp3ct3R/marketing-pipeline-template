#!/bin/bash
set -e

echo "=== Marketing Pipeline Setup ==="
echo ""

cd "$(dirname "$0")"

# Check prerequisites
echo "[1/5] Checking prerequisites..."
command -v node >/dev/null 2>&1 || { echo "ERROR: Node.js not found"; exit 1; }
command -v python3 >/dev/null 2>&1 || { echo "ERROR: Python 3 not found"; exit 1; }
command -v pm2 >/dev/null 2>&1 || { echo "ERROR: PM2 not found"; exit 1; }
echo "  Node $(node -v), Python $(python3 --version | cut -d' ' -f2), PM2 $(pm2 -v)"

# Install Node dependencies
echo ""
echo "[2/5] Installing Node dependencies..."
npm install --silent

# Install Python dependencies
echo ""
echo "[3/5] Installing Python dependencies..."
if command -v uv >/dev/null 2>&1; then
  uv pip install -r requirements.txt --quiet
else
  pip3 install -r requirements.txt --quiet
fi

# API Keys
echo ""
echo "[4/5] Configuring API keys..."
if [ -f .env ]; then
  source .env
fi

if [ -z "$GEMINI_API_KEY" ]; then
  echo ""
  echo "  GEMINI_API_KEY not set."
  echo "  Get one at: https://aistudio.google.com/app/apikey"
  read -p "  Enter GEMINI_API_KEY (or press Enter to skip): " key
  if [ -n "$key" ]; then
    sed -i '' "s/^GEMINI_API_KEY=.*/GEMINI_API_KEY=$key/" .env
    echo "  Saved."
  else
    echo "  Skipped. Set it later in .env"
  fi
fi

if [ -z "$UPLOADPOST_TOKEN" ]; then
  echo ""
  echo "  UPLOADPOST_TOKEN not set."
  echo "  Get one at: https://upload-post.com → Dashboard → API Keys"
  read -p "  Enter UPLOADPOST_TOKEN (or press Enter to skip): " token
  if [ -n "$token" ]; then
    sed -i '' "s/^UPLOADPOST_TOKEN=.*/UPLOADPOST_TOKEN=$token/" .env
    echo "  Saved."
  fi

  read -p "  Enter UPLOADPOST_USER (or press Enter to skip): " user
  if [ -n "$user" ]; then
    sed -i '' "s/^UPLOADPOST_USER=.*/UPLOADPOST_USER=$user/" .env
    echo "  Saved."
  fi
fi

# Verify connectivity
echo ""
echo "[5/5] Verifying setup..."
if [ -n "$GEMINI_API_KEY" ] && [ "$GEMINI_API_KEY" != "" ]; then
  echo "  Gemini API: configured"
else
  echo "  Gemini API: NOT configured (image generation will fail)"
fi

if [ -n "$UPLOADPOST_TOKEN" ] && [ "$UPLOADPOST_TOKEN" != "" ]; then
  echo "  Upload-Post API: configured"
else
  echo "  Upload-Post API: NOT configured (publishing will fail)"
fi

echo ""
echo "=== Setup complete ==="
echo ""
echo "Quick start:"
echo "  npm run plan        # Generate today's content brief"
echo "  npm run pipeline    # Run full pipeline (needs API keys)"
echo "  pm2 start ecosystem.config.js  # Start as PM2 service"
