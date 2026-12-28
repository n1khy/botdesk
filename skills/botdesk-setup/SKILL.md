---
name: botdesk-setup
description: Diagnose and set up a local BotDesk Discord bot client and BYOK AI provider (Gemini, OpenAI-compatible, or local LLM) via the BotDesk MCP server.
---

# BotDesk Setup

Use this skill when the user wants to configure, verify, or troubleshoot a local BotDesk instance.

## Workflow
1. Call `botdesk_health` to check whether the local server is running, Discord is connected, and an AI key or local endpoint is ready.
2. If AI is not configured yet, call `botdesk_detect_local_ai` to scan for running Ollama, LM Studio, Jan, vLLM, LocalAI, llama.cpp, or KoboldCpp instances.
3. If Discord is not connected, direct the user to `http://127.0.0.1:4747` → **Settings → 1. Bot** to paste their bot token, click **Test**, and use the generated **Invite Bot to Server** link.
4. For safety, default new public-server setups to **Reply Mode: `mentions`** so the bot does not spam busy channels.
5. Re-run `botdesk_health` to confirm `discordConnected: true` and `hasAiKey: true`.
