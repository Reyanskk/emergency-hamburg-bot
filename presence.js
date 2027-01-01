'use strict';

const { ActivityType } = require('discord.js');

const DEFAULT_STATUS = 'online';
const DEFAULT_ACTIVITY_TYPE = 'Watching';
const DEFAULT_ACTIVITY_TEXT = 'Emergency Hamburg | /promote';
const MAX_ACTIVITY_NAME_LENGTH = 128;

const STATUS_ALIASES = {
  online: 'online',
  idle: 'idle',
  away: 'idle',
  dnd: 'dnd',
  donotdisturb: 'dnd',
  donotdisturbstatus: 'dnd',
  invisible: 'invisible',
  offline: 'invisible',
};

const ACTIVITY_TYPE_ALIASES = {
  playing: ActivityType.Playing,
  play: ActivityType.Playing,
  game: ActivityType.Playing,
  streaming: ActivityType.Streaming,
  stream: ActivityType.Streaming,
  listening: ActivityType.Listening,
  listen: ActivityType.Listening,
  watching: ActivityType.Watching,
  watch: ActivityType.Watching,
  custom: ActivityType.Custom,
  customstatus: ActivityType.Custom,
  competing: ActivityType.Competing,
  compete: ActivityType.Competing,
};

const VALID_ACTIVITY_TYPES = new Set(Object.values(ActivityType));

function normalizePresenceStatus(value, fallback = DEFAULT_STATUS) {
  const key = String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
  if (STATUS_ALIASES[key]) return STATUS_ALIASES[key];
  return fallback;
}

function resolveActivityType(value, fallback = ActivityType.Watching) {
  if (typeof value === 'number' && VALID_ACTIVITY_TYPES.has(value)) return value;
  const key = String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
  if (key in ACTIVITY_TYPE_ALIASES) return ACTIVITY_TYPE_ALIASES[key];
  if (/^\d+$/.test(key) && VALID_ACTIVITY_TYPES.has(Number(key))) return Number(key);
  return fallback;
}

// Builds the object passed to client.user.setPresence() from env-style
// settings. Defaults reproduce "Watching Emergency Hamburg | /promote".
function buildPresencePayload({
  status = DEFAULT_STATUS,
  activityType = DEFAULT_ACTIVITY_TYPE,
  activityText = DEFAULT_ACTIVITY_TEXT,
  activityUrl = '',
} = {}) {
  const cleanStatus = normalizePresenceStatus(status);
  let type = resolveActivityType(activityType);
  const text = String(activityText ?? '').trim().slice(0, MAX_ACTIVITY_NAME_LENGTH);
  if (!text) return { status: cleanStatus, activities: [] };

  const url = String(activityUrl ?? '').trim();
  let activity;
  if (type === ActivityType.Custom) {
    activity = { type, name: 'Custom Status', state: text };
  } else {
    activity = { type, name: text };
  }

  if (type === ActivityType.Streaming) {
    // Discord only shows Streaming (with a Watch button) when a URL is set;
    // without one, fall back to Playing so the activity still displays.
    if (/^https?:\/\//i.test(url)) activity.url = url;
    else activity.type = ActivityType.Playing;
  }

  return { status: cleanStatus, activities: [activity] };
}

function describePresence(payload) {
  const status = payload?.status || DEFAULT_STATUS;
  const activity = payload?.activities?.[0];
  if (!activity) return `${status} (no activity)`;
  const typeName =
    Object.keys(ActivityType).find((key) => ActivityType[key] === activity.type) || 'Activity';
  if (activity.type === ActivityType.Custom) {
    return `${status} — Custom Status: ${activity.state || ''}`.trim();
  }
  const suffix = activity.url ? ` (${activity.url})` : '';
  return `${status} — ${typeName} ${activity.name}${suffix}`;
}

module.exports = {
  DEFAULT_STATUS,
  DEFAULT_ACTIVITY_TYPE,
  DEFAULT_ACTIVITY_TEXT,
  MAX_ACTIVITY_NAME_LENGTH,
  STATUS_ALIASES,
  ACTIVITY_TYPE_ALIASES,
  normalizePresenceStatus,
  resolveActivityType,
  buildPresencePayload,
  describePresence,
};
