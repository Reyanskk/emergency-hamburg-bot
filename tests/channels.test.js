'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  normalizeChannelName,
  isUsableTextChannel,
  findLogChannel,
  logChannelLabel,
  buildLogMessage,
} = require('../channels');

function fakeChannel(id, name, type = 0) {
  return { id, name, type, send: async () => ({}) };
}

function fakeGuild(channels) {
  return { channels: { cache: new Map(channels.map((channel) => [channel.id, channel])) } };
}

test('normalizeChannelName ignores #, case, emoji and punctuation', () => {
  assert.equal(normalizeChannelName('#promotions'), 'promotions');
  assert.equal(normalizeChannelName('Promotions'), 'promotions');
  assert.equal(normalizeChannelName('📢・promotions'), 'promotions');
  assert.equal(normalizeChannelName('#infractions'), 'infractions');
  assert.equal(normalizeChannelName('staff-infractions'), 'staffinfractions');
});

test('findLogChannel matches by name ignoring decorations and case', () => {
  const guild = fakeGuild([
    fakeChannel('1', 'general'),
    fakeChannel('2', 'promotions'),
    fakeChannel('3', 'infractions'),
  ]);

  assert.equal(findLogChannel(guild, { id: '', name: 'promotions' }).id, '2');
  assert.equal(findLogChannel(guild, { id: '', name: '#Promotions' }).id, '2');
  assert.equal(findLogChannel(guild, { id: '', name: 'infractions' }).id, '3');
  assert.equal(findLogChannel(guild, { id: '', name: 'missing' }), null);
});

test('findLogChannel prefers a configured channel ID over the name', () => {
  const guild = fakeGuild([
    fakeChannel('10', 'promotions'),
    fakeChannel('20', 'staff-promotions'),
  ]);

  assert.equal(findLogChannel(guild, { id: '20', name: 'promotions' }).id, '20');
  // Falls back to the name if the configured ID is not in the guild anymore.
  assert.equal(findLogChannel(guild, { id: '99', name: 'promotions' }).id, '10');
});

test('findLogChannel falls back to alias names when the preferred channel is missing', () => {
  // Real server channel names: the panel lives in `staff-application` and
  // finished applications in `applications-submissions`.
  const guild = fakeGuild([
    fakeChannel('1', '⌈👮‍♂️⌋-staff-application'),
    fakeChannel('2', '⌈📋⌋-applications-submissions'),
    fakeChannel('3', 'general'),
  ]);

  const submissions = findLogChannel(guild, {
    id: '',
    name: 'staff-applications',
    fallbackNames: ['staff-applications', 'applications-submissions', 'application-submissions'],
  });
  assert.equal(submissions.id, '2');

  const panel = findLogChannel(guild, {
    id: '',
    name: 'become-staff',
    fallbackNames: ['become-staff', 'staff-application', 'staff-applications'],
  });
  assert.equal(panel.id, '1');

  // A configured ID still wins over any fallback name.
  assert.equal(
    findLogChannel(guild, {
      id: '3',
      name: 'become-staff',
      fallbackNames: ['staff-application'],
    }).id,
    '3',
  );
});

test('findLogChannel ignores non-text channels and channels without send()', () => {
  const guild = fakeGuild([
    fakeChannel('1', 'promotions', 2), // GuildVoice
    { id: '2', name: 'promotions', type: 0 }, // no send()
    fakeChannel('3', 'promotions', 5), // GuildAnnouncement
  ]);

  assert.equal(findLogChannel(guild, { id: '', name: 'promotions' }).id, '3');
  assert.equal(isUsableTextChannel(fakeChannel('4', 'x', 2)), false);
  assert.equal(isUsableTextChannel(null), false);
});

test('logChannelLabel shows a mention for IDs and #name for names', () => {
  assert.equal(logChannelLabel({ id: '123', name: 'promotions' }), '<#123>');
  assert.equal(logChannelLabel({ id: '', name: 'promotions' }), '#promotions');
  assert.equal(logChannelLabel({ id: '', name: '#promotions' }), '#promotions');
});

test('buildLogMessage pings the target member from content and blocks every other mention', () => {
  const embed = {
    title: '✅ Promotion',
    description: '<@555> was promoted from <@&1> to <@&2>.',
  };
  const payload = buildLogMessage(embed, '555');

  assert.equal(payload.content, '<@555>');
  assert.deepEqual(payload.embeds, [embed]);
  assert.deepEqual(payload.allowedMentions, { parse: [], users: ['555'] });

  // A numeric ID is normalised to a string mention.
  assert.equal(buildLogMessage(embed, 987654321).content, '<@987654321>');
});

test('buildLogMessage without a target user sends no content and allows no mentions', () => {
  const embed = { title: 'Log' };
  const payload = buildLogMessage(embed);

  assert.equal('content' in payload, false);
  assert.deepEqual(payload.embeds, [embed]);
  assert.deepEqual(payload.allowedMentions, { parse: [], users: [] });
});
