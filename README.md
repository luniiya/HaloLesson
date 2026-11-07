<img width="2126" height="1420" alt="image" src="https://github.com/user-attachments/assets/7e38f629-8c8d-4f0b-8e62-4bd12d2a5855" />

## Run with Docker

```bash
mkdir halolesson && cd halolesson # go into the directory where you want to install haloLesson
curl -o docker-compose.yml https://raw.githubusercontent.com/luniiya/haloLesson/main/docker-compose.release.yml
curl -o .env https://raw.githubusercontent.com/luniiya/haloLesson/main/.env.example
docker compose up -d
```

Then open `http://<your-server-ip-or-domain>:7246` (or whatever port you set in `.env`).

Everything haloLesson stores (the database, and the sign-in and downloaded collection of a linked Anki account) lives in a plain `./data` folder next to `docker-compose.yml`, not inside the container. Back that folder up and you have backed up everything.

### Updating

```bash
docker compose pull
docker compose up -d
```

Your `./data` folder isn't touched. Pin `HALOLESSON_VERSION` in `.env` to a release tag instead of `latest` if you'd rather upgrade deliberately.

### Behind HTTPS

Behind a reverse proxy that serves HTTPS, set `HALOLESSON_PUBLIC_URL` to the address people use and `HALOLESSON_COOKIE_SECURE=1` in `.env`.

### From source

`docker compose up -d --build` in a clone builds the image locally and keeps its data in `./docker-data`.
