---
name: docker
description: Docker support modeled on ../recoral - Dockerfile, compose files, data layout (/data bind mount), GHCR publish workflow
type: decision
---
*(as of 2026-11-07)* The user asked for Docker container support "just like ../recoral" (see [[recoral-reference]]).
- Files: `Dockerfile` (build stage builds `web/dist`; runtime stage does `bun install --production`, copies `packages/shared`, `server/src`, `web/dist`), `.dockerignore`, `docker-compose.yml` (builds locally), `docker-compose.release.yml` (pulls `ghcr.io/luniiya/halolesson`), `.env.example`, `.github/workflows/docker-publish.yml`, `test-docker.sh`.
- Port 7246. Env: `PORT`, `DATA_DIR=/data`, `PUBLIC_URL`, `COOKIE_SECURE` (set `HALOLESSON_PUBLIC_URL` / `HALOLESSON_COOKIE_SECURE=1` behind HTTPS).
- ALL state lives in `DATA_DIR`: `halolesson.sqlite` (+WAL), `anki/secret.key`, `anki/<userId>.anki2` mirrors. Nothing else is written, so the image holds only code. `/data` is a bind mount (host folder), plus `VOLUME /data` as a safety net.
- The repo's compose file bind-mounts a git-ignored `./docker-data` (not `./data`), because `./data` is the local dev database. The release compose uses `./data` in the user's own install folder, like recoral. `.gitignore` has `docker-data/` and `.env`.
- Does not run as a non-root user (same as recoral); files in the bind mount are owned by root.

## Verified *(as of 2026-11-07)*
Built with `docker build` (369 MB), ran with a throwaway bind mount: `/api/health` ok, healthcheck healthy, web app and manifest served, `halolesson.sqlite` (+WAL) written to the host folder. A user registered in one container could log in from a brand-new container on the same folder. A fresh container without a mount has an empty `/data`. Both compose files pass `docker compose config`. `docker-publish.yml` and `test-docker.sh` have NOT been run (no registry push / not exercised).
