#!/usr/bin/env bash
# Simulates what an end user does per the README's Quick Start, using the image
# built on this machine instead of pulling from GHCR. Runs from a throwaway dir
# under /tmp, not the repo, so the data folder (./data next to the compose
# file) lands somewhere disposable, as it would for a user who never cloned
# this repo.
set -euo pipefail
cd "$(dirname "$0")"

echo "Stopping any repo-local compose stack (would otherwise clash on :7246)..."
docker compose down 2>/dev/null || true

echo "Building the local image..."
docker compose build halolesson

echo "Tagging it as the published image, so docker-compose.release.yml can use it without a registry pull..."
docker tag halolesson-halolesson:latest ghcr.io/luniiya/halolesson:latest

TESTDIR=$(mktemp -d /tmp/halolesson-install-test.XXXXXX)
echo "Simulating a fresh install in $TESTDIR"
cp docker-compose.release.yml "$TESTDIR/docker-compose.yml"
cp .env.example "$TESTDIR/.env"

cd "$TESTDIR"
docker compose up -d

echo ""
echo "Up at http://localhost:7246"
echo "Database and Anki collections landed in: $TESTDIR/data"
echo ""
echo "Tear down: (cd $TESTDIR && docker compose down) && rm -rf $TESTDIR"
