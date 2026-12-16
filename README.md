<div align="center">

<img src="public/favicon.svg" width="88" alt="CVEgram logo">

# CVEgram

**Fresh CVEs, straight to your Telegram group.**

Self-hosted vulnerability alerts from the NVD, filtered per team, managed from a bold little web panel.
Zero dependencies — just Node.js and SQLite.

[![License: MIT](https://img.shields.io/badge/license-MIT-d8f65a?style=flat-square&labelColor=141414)](LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A5%2022.13-d8f65a?style=flat-square&labelColor=141414&logo=nodedotjs&logoColor=white)](https://nodejs.org)
[![Dependencies](https://img.shields.io/badge/dependencies-0-f8a9c9?style=flat-square&labelColor=141414)](package.json)
[![Docker](https://img.shields.io/badge/docker-ready-a9dcf5?style=flat-square&labelColor=141414&logo=docker&logoColor=white)](docker-compose.yml)
[![Data: NVD](https://img.shields.io/badge/data-NVD%20API%202.0-ffe066?style=flat-square&labelColor=141414)](https://nvd.nist.gov/developers/vulnerabilities)

[Features](#-features) · [Quick start](#-quick-start) · [Deploy](#-deploy-to-a-server) · [Configuration](#%EF%B8%8F-configuration) · [API](#-api) · [🇮🇩 Bahasa Indonesia](README.id.md)

<br>

<img src="docs/screenshots/dashboard.png" alt="CVEgram dashboard" width="900">

</div>

---

## ✳ Why CVEgram?

Thousands of CVEs are published every month. Your team only cares about a handful of them,
and they want to hear about those **where they already are**: in Telegram.

CVEgram polls the official [NVD CVE API](https://nvd.nist.gov/developers/vulnerabilities), applies a filter **per recipient**
(minimum CVSS score, keywords like `nginx` or `wordpress`), and posts a clean, readable alert to each group, topic, channel or person.
No SaaS, no account, no tracking: it runs on your own box.

## ✨ Features

| | |
|---|---|
| 📡 **Automatic polling** | Checks NVD every *N* minutes, with pagination, retries and NVD rate-limit handling |
| 🎯 **Per-recipient filters** | Minimum CVSS, keyword match (description + affected products), include/exclude unscored CVEs |
| 💬 **Any Telegram target** | Groups, supergroup **topics**, channels and private chats |
| 🔍 **Chat auto-detect** | Send `/start@yourbot` in a group → click **+ Add**. No hunting for chat IDs |
| 🖥️ **Web admin panel** | Full CRUD for recipients, test-send, check-now, delivery history, built-in step-by-step guide |
| ⚙️ **Live settings** | Change bot token, NVD key, interval, default filter, branding and admin PIN without touching `.env` or restarting |
| 🛡️ **Secure by default** | Single admin PIN (scrypt hashed), brute-force lockout, CSRF tokens, HttpOnly/SameSite cookies, strict CSP, binds to `127.0.0.1` |
| 🧠 **Smart delivery** | No duplicates, round-robin across recipients, respects Telegram flood limits, auto-follows group → supergroup migration |
| 📦 **Zero dependencies** | Built-in `node:sqlite` and `fetch`. No `npm install`, no `node_modules` |
| 🐳 **Docker ready** | Small Alpine image, non-root user, health check, persistent volume |

## 📸 Screenshots

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/edit-recipient.png" alt="Add / edit a recipient"><p align="center"><sub><b>Per-recipient filters</b>: CVSS, keywords, topic</sub></p></td>
    <td width="50%"><img src="docs/screenshots/settings.png" alt="Settings"><p align="center"><sub><b>Live settings</b>: no restart, no <code>.env</code> editing</sub></p></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/guide.png" alt="Built-in guide"><p align="center"><sub><b>Built-in guide</b> for groups, topics, channels and DMs</sub></p></td>
    <td width="50%"><img src="docs/screenshots/login.png" alt="Login"><p align="center"><sub><b>Single admin PIN</b> with brute-force lockout</sub></p></td>
  </tr>
</table>

> The panel UI is in Bahasa Indonesia.

### What lands in Telegram

```text
🛡 CVE-2026-154170
🟨 MEDIUM (5.3, CVSS 4.0)
📅 Published: 2026-12-16 14:20 UTC
🏷 CWE-79

MDXEditor before 4.6.3 contains a stored cross-site scripting vulnerability in
GenericHTMLNode.createDOM() and the image plugin, which copy markdown HTML
attributes onto live DOM elements unfiltered...

🔗 NVD | CVE.org
• https://github.com/mdx-editor/editor/commit/6bc4b43...
• https://github.com/mdx-editor/editor/releases/tag/v4.6.3
```

Severity is color-coded (🟥 Critical · 🟧 High · 🟨 Medium · 🟩 Low), using the newest CVSS version available (v4.0 → v3.1 → v3.0 → v2), with NVD's own score preferred.

## ⚙️ How it works

```mermaid
flowchart LR
    NVD[(NVD CVE API 2.0)] -->|every N minutes| P[Poller]
    P --> D{New CVE?}
    D -->|seen before| X[skip]
    D -->|new| F[Filter per recipient<br/>CVSS · keywords]
    F --> T1[💬 SecOps group]
    F --> T2[🧵 Infra topic]
    F --> T3[📣 Channel]
    DB[(SQLite)] <--> P
    A[Web admin panel] <--> DB
```

## 🚀 Quick start

**Requirements:** Node.js ≥ 22.13, or Docker.

```bash
git clone https://github.com/mazkama/cvegram.git
cd cvegram
cp .env.example .env        # set ADMIN_PASSWORD (the bot token can be added later from the panel)
npm start                   # → http://127.0.0.1:8088
```

### Connect Telegram in 4 steps

1. Create a bot with **[@BotFather](https://t.me/BotFather)** → `/newbot` → paste the token in **Settings → Telegram bot**.
2. Add the bot to your group (make it admin if only admins can post).
3. In the group (or inside a specific topic), send `/start@YourBotName`.
4. In the panel: **🔍 Detect chat** → **+ Add** → set the filter → **Save** → **Test**. Done ✅

## 🖥 Deploy to a server

### Option A: Docker (recommended)

Works on any distro, including old ones, because it doesn't depend on the host's Node or glibc version.

```bash
git clone https://github.com/mazkama/cvegram.git && cd cvegram
cp .env.example .env && nano .env            # at least ADMIN_PASSWORD
mkdir -p data && sudo chown 1000:1000 data   # container runs as the non-root "node" user
docker compose up -d --build
docker compose logs -f
```

Update later with `git pull && docker compose up -d --build`. Your data stays in `./data`.

### Option B: systemd

```bash
sudo useradd -r -s /usr/sbin/nologin cvegram
sudo mkdir -p /opt/cvegram/data
sudo cp -r server.js package.json lib public .env /opt/cvegram/
sudo chown -R cvegram:cvegram /opt/cvegram && sudo chmod 600 /opt/cvegram/.env
sudo cp deploy/cvegram.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now cvegram
```

### Reaching the panel

The panel listens on `127.0.0.1` only. Pick one:

- **SSH tunnel** (simplest, opens no ports): `ssh -L 8088:127.0.0.1:8088 you@server` → open `http://localhost:8088`
- **Nginx + HTTPS**: see [`deploy/nginx.conf.example`](deploy/nginx.conf.example), then set `ADMIN_COOKIE_SECURE=true` and `ADMIN_TRUST_PROXY=true`.

Health check: `GET /healthz`.

## 🛠️ Configuration

Everything lives in `.env` (see [`.env.example`](.env.example)). Most values can also be changed live from **Settings** in the panel.
Panel values are stored in SQLite and override `.env`; **Reset to .env** reverts them.

| Variable | Default | Description |
|---|---|---|
| `ADMIN_PASSWORD` / `ADMIN_PASSWORD_HASH` | — | **Required** (one of them). Generate a hash with `npm run hash-password` |
| `TELEGRAM_BOT_TOKEN` | — | From @BotFather. Can also be set in the panel |
| `NVD_API_KEY` | — | Optional, [free](https://nvd.nist.gov/developers/request-an-api-key). Raises the limit from 5 to 50 requests / 30 s |
| `POLL_INTERVAL` | `1800` | Seconds between checks |
| `MIN_CVSS` | `7` | Default minimum score for new recipients |
| `KEYWORDS` | — | Default keywords for new recipients (comma-separated) |
| `MAX_MESSAGES_PER_RUN` | `50` | Per recipient, per round (anti-spam) |
| `APP_NAME` / `APP_TAGLINE` | `CVEgram` / `Vulnerability Alert Station` | Branding shown in the panel |
| `ADMIN_BIND` / `ADMIN_PORT` | `127.0.0.1` / `8088` | Where the panel listens |
| `ADMIN_COOKIE_SECURE` | `false` | Set `true` behind HTTPS |
| `ADMIN_TRUST_PROXY` | `false` | Set `true` behind nginx (real client IP for lockout) |
| `DB_FILE` | `data/cvegram.db` | SQLite database path |

## ⌨️ CLI

```bash
npm run dry-run         # print what would be sent, send nothing
npm run hash-password   # create ADMIN_PASSWORD_HASH
npm run chat-id         # list chats that recently messaged the bot
node server.js --once   # single check, then exit (cron-friendly)
node server.js --no-web # poller only, no panel
```

## 🔌 API

Everything except `/api/login`, `/api/brand` and `/healthz` requires a session.
Non-GET requests need the `x-csrf-token` header (returned by `/api/status`).

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/api/login` · `/api/logout` | Sign in with `{ "password": "..." }` / sign out |
| `GET` | `/api/status` | Poller state, bot info, CSRF token |
| `GET` `POST` | `/api/chats` | List / create recipients |
| `PUT` `DELETE` | `/api/chats/:id` | Update / delete a recipient |
| `POST` | `/api/chats/:id/toggle` · `/test` | Enable-disable / send a test message |
| `GET` | `/api/detect` | Chats the bot has seen (via `getUpdates`) |
| `POST` | `/api/poll` | Check NVD now |
| `GET` | `/api/history` | Last 30 deliveries |
| `GET` `PUT` | `/api/settings` | Read / change live settings |
| `POST` | `/api/settings/test-token` · `/password` | Validate a bot token / change the admin PIN |

## 📁 Project structure

```
server.js           HTTP server, REST API, CLI
lib/
  db.js             SQLite storage (recipients, seen CVEs, history, settings)
  cve.js            NVD client, filters, message formatting
  telegram.js       Telegram Bot API client
  poller.js         scheduler + delivery (round-robin, flood-safe)
  auth.js           PIN hashing, sessions, brute-force lockout
  settings.js       live settings (override .env)
public/             panel: login, dashboard, settings, guide (vanilla HTML/CSS/JS)
deploy/             systemd unit, nginx example
```

## 🤝 Contributing

Issues and pull requests are welcome. Ideas: Slack/Discord/email targets, CISA KEV and EPSS enrichment,
a vendor/product (CPE) filter, an English UI.

1. Fork the repo and create a branch: `git checkout -b feat/my-idea`
2. Keep it dependency-free: stdlib and built-ins only
3. Check before submitting: `npm run dry-run`
4. Open a pull request describing what changed and why

## 📄 License & credits

[MIT](LICENSE) © [mazkama](https://github.com/mazkama)

This product uses data from the NVD API but is not endorsed or certified by the NVD.

<div align="center"><sub>Built with ✳ by <a href="https://github.com/mazkama">mazkama</a></sub></div>
