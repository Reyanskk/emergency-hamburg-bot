'use strict';

// Matches user mentions in both forms Discord sends: <@123> and <@!123>.
// Role mentions (<@&123>) are intentionally ignored.
const USER_MENTION_PATTERN = /<@!?(\d+)>/g;

function extractMentionedUserIds(content) {
  if (typeof content !== 'string' || !content) return [];
  const ids = new Set();
  for (const match of content.matchAll(USER_MENTION_PATTERN)) {
    ids.add(match[1]);
  }
  return [...ids];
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

function matchAutoReactions(rules, mentionedUserIds) {
  const mentioned = new Set(mentionedUserIds);
  const matched = [];
  const seenEmoji = new Set();
  for (const rule of rules || []) {
    if (!rule || !mentioned.has(rule.userId)) continue;
    if (seenEmoji.has(rule.emojiId)) continue;
    seenEmoji.add(rule.emojiId);
    matched.push(rule);
  }
  return matched;
}

function createAutoReacter({ rules = [], logger = console } = {}) {
  return {
    rules,
    async handleMessage(message) {
      if (!message || !message.guild || !message.content) return [];
      if (message.author?.bot) return [];

      const mentioned = extractMentionedUserIds(message.content);
      if (!mentioned.length) return [];

      const reacted = [];
      for (const rule of matchAutoReactions(rules, mentioned)) {
        const emoji = resolveRuleEmoji(rule, message.guild);
        if (!emoji) continue;
        try {
          await message.react(emoji);
          reacted.push({ userId: rule.userId, emojiId: rule.emojiId, emoji });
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
  extractMentionedUserIds,
  formatCustomEmoji,
  resolveRuleEmoji,
  matchAutoReactions,
  createAutoReacter,
};
