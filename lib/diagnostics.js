'use strict';

const DISCORD_API_CODES = {
  40001: 'Unauthorized. Check that your Discord bot token is valid and has not been reset.',
  40004: 'Disallowed intent or feature. Enable the required Privileged Gateway Intents (e.g., Message Content Intent) in the Discord Developer Portal.',
  40014: 'Disallowed intent. Enable the required Privileged Gateway Intents (e.g., Message Content Intent) in the Discord Developer Portal.',
  50001: 'Missing Access. The bot is not in this server/channel or cannot view it. Re-invite the bot or grant View Channel permission.',
  50007: 'Cannot send messages to this user. They may have DMs disabled or have blocked the bot.',
  50013: 'Missing Permissions. Grant the bot the required channel permissions (such as Send Messages and Read Message History).',
  50035: 'Invalid Form Body. The request payload failed Discord validation; check field formats, lengths, and IDs.',
};

const HTTP_STATUS_MESSAGES = {
  401: 'Discord authentication failed (HTTP 401). Your bot token is invalid or expired—copy a fresh token from the Discord Developer Portal.',
  403: 'Discord denied access (HTTP 403). Check the bot\'s role permissions and channel overrides.',
  404: 'Discord resource not found (HTTP 404). Verify the server, channel, or message ID still exists and the bot can see it.',
  429: 'Discord rate limit reached (HTTP 429). Wait a moment before retrying.',
};

function humanizeDiscordError(status, apiCode, fallbackMessage) {
  const numericCode = Number(apiCode);
  if (Number.isFinite(numericCode) && DISCORD_API_CODES[numericCode]) {
    return DISCORD_API_CODES[numericCode];
  }

  const numericStatus = Number(status);
  if (Number.isFinite(numericStatus) && HTTP_STATUS_MESSAGES[numericStatus]) {
    return HTTP_STATUS_MESSAGES[numericStatus];
  }

  if (typeof fallbackMessage === 'string') {
    const trimmed = fallbackMessage.trim();
    if (/disallowed intent/i.test(trimmed)) {
      return 'Disallowed intent. Enable the required Privileged Gateway Intents (e.g., Message Content Intent) in the Discord Developer Portal.';
    }
    if (trimmed.length > 0) {
      return trimmed;
    }
  }

  if (Number.isFinite(numericStatus) && numericStatus > 0) {
    return `Discord API request failed (HTTP ${numericStatus}).`;
  }

  return 'Discord API request failed.';
}

function normalizeReplyMode(mode) {
  if (typeof mode !== 'string') return 'auto';
  const normalized = mode.trim().toLowerCase();
  if (normalized === 'mentions' || normalized === 'manual' || normalized === 'auto') {
    return normalized;
  }
  return 'auto';
}

function mentionsHasBot(mentions, botId) {
  if (!mentions || !botId) return false;
  if (Array.isArray(mentions)) {
    return mentions.some((m) => m === botId || (m && typeof m === 'object' && m.id === botId));
  }
  if (typeof mentions === 'object') {
    if (mentions.users && typeof mentions.users.has === 'function') {
      return Boolean(mentions.users.has(botId));
    }
    if (Array.isArray(mentions.users)) {
      return mentions.users.some((u) => u === botId || (u && typeof u === 'object' && u.id === botId));
    }
    if (typeof mentions.has === 'function') {
      return Boolean(mentions.has(botId));
    }
    return Object.prototype.hasOwnProperty.call(mentions, botId);
  }
  return false;
}

function shouldAiReply({ replyMode, msg, botId } = {}) {
  const mode = normalizeReplyMode(replyMode);
  if (mode === 'manual') return false;
  if (!msg || typeof msg !== 'object') return false;

  const author = msg.author || null;
  if (author && author.bot) return false;
  if (botId && author && author.id === botId) return false;

  const content = typeof msg.content === 'string' ? msg.content.trim() : '';

  if (mode === 'mentions') {
    if (!botId) return false;
    if (content.includes(`<@${botId}>`) || content.includes(`<@!${botId}>`)) {
      return true;
    }
    const referencedAuthorId = msg.referenced_message && msg.referenced_message.author
      ? msg.referenced_message.author.id
      : msg.referencedMessage && msg.referencedMessage.author
        ? msg.referencedMessage.author.id
        : null;
    if (referencedAuthorId && referencedAuthorId === botId) {
      return true;
    }
    if (mentionsHasBot(msg.mentions, botId)) {
      return true;
    }
    return false;
  }

  // 'auto'
  return content.length > 0;
}

module.exports = {
  humanizeDiscordError,
  normalizeReplyMode,
  shouldAiReply,
};
