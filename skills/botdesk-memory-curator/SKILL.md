---
name: botdesk-memory-curator
description: Maintain clean, concise per-server, per-channel, and per-user context notes in BotDesk via MCP to prevent AI context amnesia.
---

# BotDesk Memory Curator

Use this skill to save, update, or prune persistent context notes that BotDesk injects into AI prompts.

## Rules
- Keep each note under 1–2 crisp sentences (focus on durable preferences, channel norms, or server rules).
- Never store secrets, tokens, API keys, or private personal data in memory notes.
- To add or update: call `botdesk_memory_save` with `scope` (`"server"`, `"channel"`, or `"user"`), valid Discord snowflake `id`, optional `name`, and `note`.
- To delete a stale note: call `botdesk_memory_save` with the same `scope` and `id` and `note: ""`.
