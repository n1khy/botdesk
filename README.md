# BotDesk

Use any Discord bot like a regular user from a clean local desktop web UI — with live message control, voice channel join/leave, DMs, natural-language focus routing, usage/cost tracking, and **Bring Your Own Key (BYOK)** AI auto-reply.

No hardcoded servers, no hardcoded tokens, no cloud backend. Paste your own Discord bot token and AI API key in the in-app **Settings** modal (or `.env`) and go.

## Features

- **Manual bot chat** — browse servers, text/voice channels, and DMs; send, reply, edit, delete, and react as your bot in real time (SSE).
- **BYOK AI auto-reply** — 16 one-click provider presets with configurable cooldown, **Reply Mode** (`Smart auto`, `Mentions & replies only`, or `Manual only`), and 5 swappable **Persona presets**:
  - **9 Cloud APIs:** Google Gemini, OpenAI, OpenRouter, Groq, DeepSeek, Mistral, Together AI, Fireworks AI, xAI (Grok).
  - **7 Local LLMs (no key):** Ollama (`11434`), LM Studio (`1234`), Jan (`1337`), vLLM (`8000`), LocalAI (`8080`), llama.cpp (`8080`), KoboldCpp (`5001`) — auto-detected in parallel.
- **Natural-language Focus** — type instructions like `"only general in my server"` or `"pause AI"` to restrict or switch active channels.
- **Context memory UI** — add, view, and delete per-server, per-channel, and per-user notes directly from the right sidebar (injected into AI context).
- **Voice channels** — join and leave voice channels via Discord Gateway (`op 4`).
- **Human-readable Discord error hints** — plain-English troubleshooting for `401`, `403`, `404`, `429`, `Missing Access`, `Missing Permissions`, `Cannot DM user`, and disabled **Message Content Intent**.
- **Usage & cost estimates** — tracks requests, token counts, skips, manual sends, errors, and approximate USD spend.
- **Built-in animated setup guide** — click **Guide ?** in the top bar (or **Watch Setup Guide** on first run) for an auto-playing 4-step visual walkthrough covering bot creation, token testing, server invite, and AI setup.
- **Local-only security** — binds to `127.0.0.1` by default, saves keys to gitignored `data/config.json` with `0600` permissions, validates Discord snowflake IDs, and never sends raw tokens back to the browser.

## Quick Start

Requires Node.js 20+.

**Fastest (no clone):**

```bash
npx --yes github:n1khy/botdesk
```

**Or clone locally:**

```bash
git clone https://github.com/n1khy/botdesk.git
cd botdesk
npm install
npm start
```

Open `http://127.0.0.1:4747`, click the **Settings (⚙)** button in the bottom-left panel, and enter:

1. Your **Discord Bot Token** (from the [Discord Developer Portal](https://discord.com/developers/applications) — enable *Message Content Intent* if you want the bot to read message text).
2. Your **AI provider & API key** (Gemini or any OpenAI-compatible endpoint; API key is optional for `localhost` Ollama/LM Studio).

You can also use environment variables by copying `.env.example` to `.env`:

```bash
cp .env.example .env
```

On desktop Linux/macOS with Chromium/Brave/Chrome, `./launch.sh` starts the server and opens it in app-window mode.

## Local MCP Server (stdio)

BotDesk includes a zero-dependency local MCP server (`mcp-server.js`) so AI coding clients (Claude Desktop, Cursor, Antigravity, etc.) can control your running BotDesk instance directly:

```json
{
  "mcpServers": {
    "botdesk": {
      "command": "node",
      "args": ["/path/to/botdesk/mcp-server.js"],
      "env": {
        "BOTDESK_URL": "http://127.0.0.1:4747"
      }
    }
  }
}
```

Tools exposed: `botdesk_health`, `botdesk_state`, `botdesk_send`, `botdesk_toggle_ai`, `botdesk_focus`, `botdesk_memory_save`, `botdesk_detect_local_ai`.

## Bundled AI Skills

Ready-to-use `SKILL.md` guides live in [`skills/`](./skills):
- `botdesk-setup` — health check, local LLM detection, and safe onboarding.
- `botdesk-chat-operator` — reading context, sending threaded replies, and steering focus.
- `botdesk-memory-curator` — maintaining clean per-server, per-channel, and per-user notes.

## Tests

```bash
npm test
```

## License

Apache License 2.0 — see [LICENSE](./LICENSE) and [NOTICE](./NOTICE).
