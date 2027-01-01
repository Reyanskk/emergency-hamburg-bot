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
  const keywords = Array.isArray(rule.keywords)
    ? [...new Set(rule.keywords.map((keyword) => String(keyword).trim()).filter(Boolean))]
    : [];
  if (!SNOWFLAKE_PATTERN.test(emojiId) || !emojiName) return null;
  if (userId && !SNOWFLAKE_PATTERN.test(userId)) return null;
  if (!userId && !keywords.length) return null;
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

function textContainsUserId(text, userId) {
  if (typeof text !== 'string' || !text || !userId) return false;
  return new RegExp(`(?<!\\d)${String(userId)}(?!\\d)`).test(text);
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

// Lists the bot's own application emojis for the web panel picker. Cached
// emojis are used first; a fetch fills in anything that is not cached yet.
async function listApplicationEmojis(client) {
  const appEmojis = client?.application?.emojis;
  if (!appEmojis) return [];
  const found = new Map();
  const add = (emoji) => {
    if (!emoji?.id || !emoji?.name) return;
    const emojiId = String(emoji.id);
    if (!SNOWFLAKE_PATTERN.test(emojiId)) return;
    found.set(emojiId, {
      emojiId,
      emojiName: String(emoji.name),
      animated: Boolean(emoji.animated),
    });
  };

  if (appEmojis.cache && typeof appEmojis.cache.values === 'function') {
    for (const emoji of appEmojis.cache.values()) add(emoji);
  }
  if (typeof appEmojis.fetch === 'function') {
    try {
      const fetched = await appEmojis.fetch();
      if (fetched && typeof fetched.values === 'function') {
        for (const emoji of fetched.values()) add(emoji);
      } else {
        add(fetched);
      }
    } catch {
      // Return whatever was cached.
    }
  }

  return [...found.values()].sort((a, b) =>
    a.emojiName.localeCompare(b.emojiName, undefined, { sensitivity: 'base' }),
  );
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

// Lets the panel accept an emoji name (or pasted <:name:id> / :name:) as long
// as the emoji is in the server or is one of the bot's application emojis.
async function resolveEmojiByName(client, rawName) {
  const name = String(rawName ?? '')
    .trim()
    .replace(/^<a?:/, '')
    .replace(/>$/, '')
    .replace(/^:+|:+$/g, '')
    .trim();
  if (!name || !/^[\w-]{2,64}$/.test(name)) return null;
  const lower = name.toLowerCase();

  const matchEmoji = (emoji) => {
    if (!emoji?.id || !emoji?.name) return null;
    if (String(emoji.name).toLowerCase() !== lower) return null;
    return {
      emojiId: String(emoji.id),
      emojiName: emoji.name,
      animated: Boolean(emoji.animated),
    };
  };
  const matchCollection = (collection) => {
    if (!collection || typeof collection.values !== 'function') return null;
    for (const emoji of collection.values()) {
      const match = matchEmoji(emoji);
      if (match) return match;
    }
    return null;
  };

  const guilds = client?.guilds?.cache;
  if (guilds) {
    for (const guild of guilds.values()) {
      const match = matchCollection(guild?.emojis?.cache);
      if (match) return match;
    }
  }

  const appEmojis = client?.application?.emojis;
  if (appEmojis) {
    const cachedMatch = matchCollection(appEmojis.cache);
    if (cachedMatch) return cachedMatch;
    if (typeof appEmojis.fetch === 'function') {
      try {
        const match = matchCollection(await appEmojis.fetch());
        if (match) return match;
      } catch {
        // Try guild emoji fetch below.
      }
    }
  }

  if (guilds) {
    for (const guild of guilds.values()) {
      if (typeof guild?.emojis?.fetch !== 'function') continue;
      try {
        const match = matchCollection(await guild.emojis.fetch());
        if (match) return match;
      } catch {
        // Not in this guild.
      }
    }
  }

  return null;
}

const ACTIVITY_LIMIT = 40;

function clampText(text, max = 120) {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1)}…`;
}

function matchAutoReactions(rules, mentionedUserIds = [], text = '') {
  const mentioned = new Set(mentionedUserIds);
  const matched = [];
  const seenEmoji = new Set();
  for (const rule of rules || []) {
    if (!rule) continue;
    const pinged =
      Boolean(rule.userId) &&
      (mentioned.has(rule.userId) || textContainsUserId(text, rule.userId));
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
  const activity = [];

  function logActivity(entry) {
    activity.unshift({ at: new Date().toISOString(), ...entry });
    if (activity.length > ACTIVITY_LIMIT) activity.length = ACTIVITY_LIMIT;
  }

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
    listActivity() {
      return activity.map((entry) => ({
        ...entry,
        matched: (entry.matched || []).map((match) => ({ ...match })),
      }));
    },
    clearActivity() {
      activity.length = 0;
    },
    preview(text) {
      const source = String(text ?? '');
      const mentioned = extractMentionedUserIds(source);
      return matchAutoReactions(allRules(), mentioned, source).map((rule) => ({
        userId: rule.userId,
        emojiId: rule.emojiId,
        emojiName: rule.emojiName,
        emoji: formatCustomEmoji({
          name: rule.emojiName,
          id: rule.emojiId,
          animated: rule.animated,
        }),
        keywords: [...(rule.keywords || [])],
        builtIn: builtInRules.includes(rule),
      }));
    },
    addRule(rule) {
      const normalized = normalizeRule(rule);
      if (!normalized) return { ok: false, error: 'Invalid auto-reaction rule.' };

      const hasKeyword = (rule, keyword) =>
        (rule.keywords || []).some(
          (existing) => existing.toLowerCase() === keyword.toLowerCase(),
        );

      const existingCustom = findRule(customRules, normalized.userId, normalized.emojiId);
      if (existingCustom) {
        const missing = normalized.keywords.filter((keyword) => !hasKeyword(existingCustom, keyword));
        if (!missing.length) {
          return { ok: true, added: false, rule: { ...existingCustom, builtIn: false } };
        }
        existingCustom.keywords = [...existingCustom.keywords, ...missing];
        persist();
        return { ok: true, added: false, rule: { ...existingCustom, builtIn: false } };
      }

      const existingBuiltIn = findRule(builtInRules, normalized.userId, normalized.emojiId);
      if (existingBuiltIn) {
        const missing = normalized.keywords.filter((keyword) => !hasKeyword(existingBuiltIn, keyword));
        if (!missing.length) {
          return { ok: true, added: false, rule: { ...existingBuiltIn, builtIn: true } };
        }
        normalized.keywords = missing;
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
      const matchedRules = matchAutoReactions(allRules(), mentioned, text);
      const reacted = [];
      const attempts = [];

      for (const rule of matchedRules) {
        const emoji = resolveRuleEmoji(rule, message.guild);
        const base = {
          userId: rule.userId,
          emojiId: rule.emojiId,
          emojiName: rule.emojiName,
          builtIn: builtInRules.includes(rule),
        };
        if (!emoji) {
          attempts.push({ ...base, ok: false, error: 'Could not build the emoji key.' });
          continue;
        }
        try {
          await message.react(emoji);
          reacted.push({
            userId: rule.userId,
            emojiId: rule.emojiId,
            emoji,
            builtIn: base.builtIn,
          });
          attempts.push({ ...base, emoji, ok: true });
        } catch (error) {
          const reason = String(error?.message || error).slice(0, 200);
          attempts.push({ ...base, emoji, ok: false, error: reason });
          if (logger?.warn) {
            logger.warn(
              `Auto-reaction failed for user ${rule.userId || rule.keywords.join(', ')} (${emoji}):`,
              reason,
            );
          }
        }
      }

      if (attempts.length) {
        logActivity({
          source: allowBot ? 'web' : 'discord',
          author: message.author?.username || '',
          text: clampText(text),
          matched: attempts,
        });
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
  textContainsUserId,
  formatCustomEmoji,
  resolveRuleEmoji,
  resolveEmojiById,
  resolveEmojiByName,
  listApplicationEmojis,
  matchAutoReactions,
  createAutoReacter,
};
