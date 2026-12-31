'use strict';

const { MessageFlags } = require('discord.js');
const config = require('./config');

const EMBED_KEYS = [
  'title',
  'description',
  'fields',
  'footer',
  'image',
  'thumbnail',
  'author',
  'color',
  'timestamp',
  'url',
];

function textEmbed(description, extra = {}) {
  return { color: config.colors.accent, description, ...extra };
}

// True when the value is a single embed object (e.g. errorEmbed(...)) rather
// than a full message payload ({ content, embeds, components }).
function isEmbedObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  if (
    'embeds' in value ||
    'content' in value ||
    'components' in value ||
    'files' in value ||
    'poll' in value ||
    'stickers' in value
  ) {
    return false;
  }
  return EMBED_KEYS.some((key) => key in value);
}

// Accepts a string, a single embed object, or a full message payload and
// returns a message payload with mentions disabled by default. A bare embed
// must be wrapped in `embeds: [...]` — Discord rejects `{ color, description }`
// on its own, which used to leave deferred replies stuck on "thinking...".
function basePayload(payload) {
  let base;
  if (typeof payload === 'string') base = { embeds: [textEmbed(payload)] };
  else if (isEmbedObject(payload)) base = { embeds: [payload] };
  else base = { ...payload };
  if (!base.allowedMentions) base.allowedMentions = { parse: [] };
  return base;
}

async function replyPrivate(interaction, payload) {
  const base = basePayload(payload);
  try {
    if (interaction.deferred) return await interaction.editReply(base);
    if (interaction.replied) {
      return await interaction.followUp({ ...base, flags: MessageFlags.Ephemeral });
    }
    return await interaction.reply({ ...base, flags: MessageFlags.Ephemeral });
  } catch (error) {
    console.warn('Could not send interaction reply:', error.message);
    return null;
  }
}

async function replyEdit(interaction, payload) {
  const base = basePayload(payload);
  try {
    return await interaction.editReply(base);
  } catch (error) {
    console.warn('Could not edit interaction reply:', error.message);
    return null;
  }
}

module.exports = {
  EMBED_KEYS,
  textEmbed,
  isEmbedObject,
  basePayload,
  replyPrivate,
  replyEdit,
};
