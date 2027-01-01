'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { ActivityType } = require('discord.js');

const {
  DEFAULT_STATUS,
  DEFAULT_ACTIVITY_TYPE,
  DEFAULT_ACTIVITY_TEXT,
  MAX_ACTIVITY_NAME_LENGTH,
  normalizePresenceStatus,
  resolveActivityType,
  buildPresencePayload,
  describePresence,
} = require('../presence');

test('default presence matches Watching Emergency Hamburg | /promote', () => {
  const payload = buildPresencePayload();
  assert.equal(DEFAULT_STATUS, 'online');
  assert.equal(DEFAULT_ACTIVITY_TYPE, 'Watching');
  assert.equal(DEFAULT_ACTIVITY_TEXT, 'Emergency Hamburg | /promote');
  assert.deepEqual(payload, {
    status: 'online',
    activities: [
      { type: ActivityType.Watching, name: 'Emergency Hamburg | /promote' },
    ],
  });
});

test('status and activity type accept friendly env values and aliases', () => {
  assert.equal(normalizePresenceStatus('online'), 'online');
  assert.equal(normalizePresenceStatus(' IDLE '), 'idle');
  assert.equal(normalizePresenceStatus('away'), 'idle');
  assert.equal(normalizePresenceStatus('dnd'), 'dnd');
  assert.equal(normalizePresenceStatus('Do Not Disturb'), 'dnd');
  assert.equal(normalizePresenceStatus('do_not_disturb'), 'dnd');
  assert.equal(normalizePresenceStatus('invisible'), 'invisible');
  assert.equal(normalizePresenceStatus('nonsense'), 'online');

  assert.equal(resolveActivityType('Playing'), ActivityType.Playing);
  assert.equal(resolveActivityType('play'), ActivityType.Playing);
  assert.equal(resolveActivityType(' STREAMING '), ActivityType.Streaming);
  assert.equal(resolveActivityType('listening'), ActivityType.Listening);
  assert.equal(resolveActivityType('watching'), ActivityType.Watching);
  assert.equal(resolveActivityType('competing'), ActivityType.Competing);
  assert.equal(resolveActivityType('custom'), ActivityType.Custom);
  assert.equal(resolveActivityType('custom status'), ActivityType.Custom);
  assert.equal(resolveActivityType('3'), ActivityType.Watching);
  assert.equal(resolveActivityType(ActivityType.Listening), ActivityType.Listening);
  assert.equal(resolveActivityType('nonsense'), ActivityType.Watching);
});

test('buildPresencePayload supports custom status, playing, streaming and empty text', () => {
  assert.deepEqual(
    buildPresencePayload({
      status: 'dnd',
      activityType: 'Playing',
      activityText: 'Emergency Hamburg',
    }),
    {
      status: 'dnd',
      activities: [{ type: ActivityType.Playing, name: 'Emergency Hamburg' }],
    },
  );

  const custom = buildPresencePayload({
    status: 'idle',
    activityType: 'Custom',
    activityText: 'Join the server!',
  });
  assert.equal(custom.status, 'idle');
  assert.deepEqual(custom.activities, [
    { type: ActivityType.Custom, name: 'Custom Status', state: 'Join the server!' },
  ]);

  const streaming = buildPresencePayload({
    activityType: 'Streaming',
    activityText: 'Live session',
    activityUrl: 'https://twitch.tv/example',
  });
  assert.deepEqual(streaming.activities, [
    {
      type: ActivityType.Streaming,
      name: 'Live session',
      url: 'https://twitch.tv/example',
    },
  ]);

  const streamingNoUrl = buildPresencePayload({
    activityType: 'Streaming',
    activityText: 'Live session',
  });
  assert.deepEqual(streamingNoUrl.activities, [
    { type: ActivityType.Playing, name: 'Live session' },
  ]);

  const empty = buildPresencePayload({ activityText: '   ' });
  assert.deepEqual(empty, { status: 'online', activities: [] });

  const long = buildPresencePayload({ activityText: 'x'.repeat(200) });
  assert.equal(long.activities[0].name.length, MAX_ACTIVITY_NAME_LENGTH);

  const longCustom = buildPresencePayload({
    activityType: 'Custom',
    activityText: 'y'.repeat(200),
  });
  assert.equal(longCustom.activities[0].state.length, MAX_ACTIVITY_NAME_LENGTH);
});

test('describePresence summarizes the payload for the startup log', () => {
  assert.equal(
    describePresence(buildPresencePayload()),
    'online — Watching Emergency Hamburg | /promote',
  );
  assert.equal(
    describePresence(buildPresencePayload({ status: 'idle', activityType: 'Custom', activityText: 'Hello' })),
    'idle — Custom Status: Hello',
  );
  assert.equal(
    describePresence(
      buildPresencePayload({
        activityType: 'Streaming',
        activityText: 'Live',
        activityUrl: 'https://twitch.tv/example',
      }),
    ),
    'online — Streaming Live (https://twitch.tv/example)',
  );
  assert.equal(describePresence({ status: 'invisible', activities: [] }), 'invisible (no activity)');
});

test('config exposes presence settings with env overrides', () => {
  const config = require('../config');
  assert.equal(typeof config.presence.status, 'string');
  assert.equal(typeof config.presence.activityType, 'string');
  assert.equal(typeof config.presence.activityText, 'string');
  assert.equal(typeof config.presence.activityUrl, 'string');
  assert.ok(config.presence.activityText.length > 0);
});
