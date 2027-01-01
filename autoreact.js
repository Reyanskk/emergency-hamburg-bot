'use strict';

const { readJson, writeJson } = require('./store');

// Matches user mentions in both forms Discord sends: <@123> and <@!123>.
// Role mentions (<@&123>) are intentionally ignored.
const USER_MENTION_PATTERN = /<@!?(\d+)>/g;
const SNOWFLAKE_PATTERN = /^\d{15,25}$/;

function extractMentionedUserIds(content) {
  if (typeof content !== 'string' || !content) return [];
  const ids = new Set();
  for (const match of content.matchAll(USER_MENTION_PATTERN)) {
    ids.add(match[1]);
  }
  return [...ids];
}

function normalizeRule(rule) {
  if (!rule || typeof rule !== 'object') return null;
  const userId = String(rule.userId ?? '').trim();
  const emojiId = String(rule.emojiId ?? '').trim();
  const emojiName = String(rule.emojiName ?? '').trim();
  if (!SNOWFLAKE_PATTERN.test(userId) || !SNOWFLAKE_PATTERN.test(emojiId) || !emojiName) {
    return null;
  }
  const keywords = Array.isArray(rule.keywords)
    ? [...new Set(rule.keywords.map((keyword) => String(keyword).trim()).filter(Boolean))]
    : [];
  return {
    userId,
    emojiId,
    emojiName,
    animated: Boolean(rule.animated),
    keywords,
  };
}

function messageText(message) {
  if (!message) return '';
  const parts = [];
  if (typeof message.content === 'string' && message.content) parts.push(message.content);
  if (Array.isArray(message.embeds)) {
    for (const embed of message.embeds) {
      if (embed?.title) parts.push(String(embed.title));
      if (embed?.description) parts.push(String(embed.description));
    }
  }
  return parts.join('\n');
}

// Whole-word, case-insensitive match so "Rey" triggers but "storey" or
// "teddy" does not. Unicode letter/number boundaries are used instead of \b
// so the same logic works next to emoji or non-Latin text.
function textContainsKeyword(text, keyword) {
  if (typeof text !== 'string' || !text || !keyword) return false;
  const escaped = String(keyword).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, 'iu');
  return pattern.test(text);
}

function formatCustomEmoji({ name, id, animated = false } = {}) {
  if (!id || !name) return null;
  return `<${animated ? 'a' : ''}:${name}:${id}>`;
}

// Custom emojis need their name in the reaction key ("name:id"); an ID alone
// is rejected by Discord. Prefer the live guild emoji (in case it was renamed),
// otherwise use the name resolved for application emojis at build time.
function resolveRuleEmoji(rule, guild) {
  if (!rule) return null;
  const cached = guild?.emojis?.cache?.get?.(rule.emojiId);
  if (cached?.id && cached?.name) {
    return formatCustomEmoji({
      name: cached.name,
      id: cached.id,
      animated: cached.animated,
    });
  }
  return formatCustomEmoji({
    name: rule.emojiName,
    id: rule.emojiId,
    animated: rule.animated,
  });
}

// Looks up an emoji by ID so the web panel can accept just an emoji ID.
// Checks cached guild emojis, then application emojis (the bot's own emojis),
// then fetches from the application or each guild.
async function resolveEmojiById(client, emojiId) {
  const id = String(emojiId ?? '').trim();
  if (!SNOWFLAKE_PATTERN.test(id)) return null;

  const guilds = client?.guilds?.cache;
  if (guilds) {
    for (const guild of guilds.values()) {
      const emoji = guild?.emojis?.cache?.get?.(id);
      if (emoji?.name) {
        return { emojiId: id, emojiName: emoji.name, animated: Boolean(emoji.animated) };
      }
    }
  }

  const appEmojis = client?.application?.emojis;
  if (appEmojis) {
    const cached = appEmojis.cache?.get?.(id);
    if (cached?.name) {
      return { emojiId: id, emojiName: cached.name, animated: Boolean(cached.animated) };
    }
    if (typeof appEmojis.fetch === 'function') {
      try {
        const fetched = await appEmojis.fetch(id);
        if (fetched?.name) {
          return { emojiId: id, emojiName: fetched.name, animated: Boolean(fetched.animated) };
        }
      } catch {
        // Try guild emoji fetch below.
      }
    }
  }

  if (guilds) {
    for (const guild of guilds.values()) {
      if (typeof guild?.emojis?.fetch !== 'function') continue;
      try {
        const fetched = await guild.emojis.fetch(id);
        if (fetched?.name) {
          return { emojiId: id, emojiName: fetched.name, animated: Boolean(fetched.animated) };
        }
      } catch {
        // Not in this guild.
      }
    }
  }

  return null;
}

function matchAutoReactions(rules, mentionedUserIds = [], text = '') {
  const mentioned = new Set(mentionedUserIds);
  const matched = [];
  const seenEmoji = new Set();
  for (const rule of rules || []) {
    if (!rule) continue;
    const pinged = mentioned.has(rule.userId);
    const keywordHit = (rule.keywords || []).some((keyword) => textContainsKeyword(text, keyword));
    if (!pinged && !keywordHit) continue;
    if (seenEmoji.has(rule.emojiId)) continue;
    seenEmoji.add(rule.emojiId);
    matched.push(rule);
  }
  return matched;
}

function createAutoReacter({ rules = [], dataFile = '', logger = console } = {}) {
  const builtInRules = (rules || []).map(normalizeRule).filter(Boolean);
  let customRules = [];

  if (dataFile) {
    const stored = readJson(dataFile, { rules: [] });
    const list = Array.isArray(stored) ? stored : Array.isArray(stored?.rules) ? stored.rules : [];
    customRules = list.map(normalizeRule).filter(Boolean);
  }

  function persist() {
    if (dataFile) writeJson(dataFile, { rules: customRules });
  }

  function allRules() {
    return [...builtInRules, ...customRules];
  }

  function findRule(list, userId, emojiId) {
    return list.find((rule) => rule.userId === userId && rule.emojiId === emojiId) || null;
  }

  return {
    get rules() {
      return allRules();
    },
    listRules() {
      return [
        ...builtInRules.map((rule) => ({ ...rule, builtIn: true })),
        ...customRules.map((rule) => ({ ...rule, builtIn: false })),
      ];
    },
    addRule(rule) {
      const normalized = normalizeRule(rule);
      if (!normalized) return { ok: false, error: 'Invalid auto-reaction rule.' };

      const existingBuiltIn = findRule(builtInRules, normalized.userId, normalized.emojiId);
      if (existingBuiltIn) {
        return { ok: true, added: false, rule: { ...existingBuiltIn, builtIn: true } };
      }
      const existingCustom = findRule(customRules, normalized.userId, normalized.emojiId);
      if (existingCustom) {
        return { ok: true, added: false, rule: { ...existingCustom, builtIn: false } };
      }

      customRules.push(normalized);
      persist();
      return { ok: true, added: true, rule: { ...normalized, builtIn: false } };
    },
    removeRule({ userId, emojiId } = {}) {
      const uid = String(userId ?? '').trim();
      const eid = String(emojiId ?? '').trim();
      const index = customRules.findIndex(
        (rule) => rule.userId === uid && rule.emojiId === eid,
      );
      if (index === -1) return false;
      customRules.splice(index, 1);
      persist();
      return true;
    },
    async handleMessage(message, { allowBot = false } = {}) {
      if (!message || !message.guild) return [];
      const text = messageText(message);
      if (!text) return [];
      if (message.author?.bot && !allowBot) return [];

      const mentioned = extractMentionedUserIds(text);

      const reacted = [];
      for (const rule of matchAutoReactions(allRules(), mentioned, text)) {
        const emoji = resolveRuleEmoji(rule, message.guild);
        if (!emoji) continue;
        try {
          await message.react(emoji);
          reacted.push({
            userId: rule.userId,
            emojiId: rule.emojiId,
            emoji,
            builtIn: builtInRules.includes(rule),
          });
        } catch (error) {
          if (logger?.warn) {
            logger.warn(
              `Auto-reaction failed for user ${rule.userId} (${emoji}):`,
              error?.message || error,
            );
          }
        }
      }
      return reacted;
    },
  };
}

module.exports = {
  SNOWFLAKE_PATTERN,
  extractMentionedUserIds,
  normalizeRule,
  messageText,
  textContainsKeyword,
  formatCustomEmoji,
  resolveRuleEmoji,
  resolveEmojiById,
  matchAutoReactions,
  createAutoReacter,
};
