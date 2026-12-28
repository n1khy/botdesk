---
name: botdesk-chat-operator
description: Operate a connected Discord bot through BotDesk MCP tools — read context, reply concisely, toggle AI auto-reply, and focus channels cleanly.
---

# BotDesk Chat Operator

Use this skill when the user asks you to check Discord messages, send replies as their bot, or steer AI auto-reply behavior.

## Workflow
1. Always call `botdesk_state` first to inspect the active server, channel, DMs, AI toggle, and recent messages before sending anything.
2. Keep replies compact, context-aware, and grounded in the actual conversation. Pass `replyTo` when answering a specific message.
3. Never spam channels or send unsolicited bulk messages. Confirm with the user before messaging a new DM or sensitive channel.
4. Use `botdesk_focus` to narrow AI auto-reply to specific channels/servers (or `"clear"` to reset).
5. Use `botdesk_toggle_ai` (`enabled: true | false`) to pause or resume auto-reply cleanly.
