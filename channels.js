'use strict';

// ChannelType.GuildText (0) and ChannelType.GuildAnnouncement (5).
const TEXT_CHANNEL_TYPES = new Set([0, 5]);

// "#Promotions", "promotions" and "📢・promotions" all become "promotions".
function normalizeChannelName(name) {
  return String(name ?? '')
    .trim()
    .replace(/^#+/, '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

function isUsableTextChannel(channel) {
  if (!channel || typeof channel.send !== 'function') return false;
  return TEXT_CHANNEL_TYPES.has(Number(channel.type));
}

// Finds the log channel in a guild. A configured channel ID wins; otherwise
// the channel is matched by name (case, #, emoji and punctuation ignored).
function findLogChannel(guild, target) {
  if (!guild || !guild.channels || !guild.channels.cache) return null;
  const channels = [...guild.channels.cache.values()].filter(isUsableTextChannel);

  const id = target && target.id ? String(target.id) : '';
  if (id) {
    const byId = channels.find((channel) => String(channel.id) === id);
    if (byId) return byId;
  }

  const names = [];
  const addName = (value) => {
    const name = String(value ?? '')
      .trim()
      .replace(/^#+/, '');
    if (name) names.push(name);
  };
  if (target) {
    addName(target.name);
    if (Array.isArray(target.fallbackNames)) {
      for (const fallback of target.fallbackNames) addName(fallback);
    }
  }

  // Try each name in order (configured name first, then fallbacks). For each
  // one, an exact match beats a decorated/punctuated match.
  for (const name of names) {
    const wantedExact = name.toLowerCase();
    const exact = channels.find(
      (channel) => String(channel.name ?? '').trim().replace(/^#+/, '').toLowerCase() === wantedExact,
    );
    if (exact) return exact;

    const wanted = normalizeChannelName(name);
    if (!wanted) continue;
    const normalized = channels.find((channel) => normalizeChannelName(channel.name) === wanted);
    if (normalized) return normalized;
  }

  return null;
}

function logChannelLabel(target) {
  if (!target) return 'the log channel';
  if (target.id) return `<#${target.id}>`;
  return `#${String(target.name ?? '').replace(/^#+/, '')}`;
}

// Message payload for /promote and /demote logs. The member is mentioned in
// `content` because Discord only notifies mentions that are not inside an
// embed; every other user/role/everyone mention stays disabled.
function buildLogMessage(embed, targetUserId) {
  const id = targetUserId ? String(targetUserId) : '';
  const payload = {
    embeds: [embed],
    allowedMentions: { parse: [], users: id ? [id] : [] },
  };
  if (id) payload.content = `<@${id}>`;
  return payload;
}

module.exports = {
  TEXT_CHANNEL_TYPES,
  normalizeChannelName,
  isUsableTextChannel,
  findLogChannel,
  logChannelLabel,
  buildLogMessage,
};
