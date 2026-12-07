#!/usr/bin/env bash
# Runs once when the dev container is created.
set -euo pipefail

# Docker creates the named config volume root-owned on first use; hand it to the dev user.
sudo mkdir -p /home/vscode/.claude
sudo chown -R "$(id -u):$(id -g)" /home/vscode/.claude

# Install project dependencies once the project has them.
if [ -f package-lock.json ]; then
  npm ci
elif [ -f package.json ]; then
  npm install
fi

# Browser + system libs for Playwright smoke tests, once Playwright is a dependency.
if [ -f package.json ] && grep -q '"@playwright/test"' package.json; then
  npx playwright install --with-deps chromium
fi

echo "node $(node --version), npm $(npm --version)"
