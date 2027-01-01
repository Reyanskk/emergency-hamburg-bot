'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  SSU_ATTEND_PREFIX,
  MIN_ATTENDEES,
  MAX_ATTENDEES,
  buildPollComponents,
  parseSsuCustomId,
  buildPollEmbed,
  buildPollPayload,
  buildFullPingPayload,
  buildStartupPayload,
  SsuManager,
  createSsuManager,
} = require('../ssu');

function makeFakeMessage(channel, payload, id) {
  const message = {
    id,
    channelId: channel.id,
    payload,
    content: payload?.content || '',
    embeds: payload?.embeds || [],
    components: payload?.components || [],
    edits: [],
    async edit(next) {
      message.edits.push(next);
      if ('content' in next) message.content = next.content || '';
      if (next.embeds) message.embeds = next.embeds;
      if ('components' in next) message.components = next.components || [];
      return message;
    },
  };
  return message;
}

function makeFakeChannel(guild, { id, name, type = 0 }) {
  const store = new Map();
  let seq = 0;
  const channel = {
    id,
    name,
    type,
    guild,
    sent: [],
    async send(payload) {
      if (typeof channel.sendImpl === 'function') return channel.sendImpl(payload);
      seq += 1;
      const message = makeFakeMessage(channel, payload, `${id}-msg-${seq}`);
      store.set(message.id, message);
      channel.sent.push(message);
      return message;
    },
    messages: {
      async fetch(messageId) {
        const message = store.get(String(messageId));
        if (!message) throw new Error('Unknown Message');
        return message;
      },
    },
  };
  channel.store = store;
  return channel;
}

function makeHarness({ dataDir = '' } = {}) {
  const clock = { now: 1_700_000_000_000 };
  const roleCache = new Map([
    ['1', { id: '1', name: '@everyone', position: 0 }],
    ['901', { id: '901', name: 'SSU Ping', position: 1 }],
  ]);
  const channelCache = new Map();
  const guild = {
    id: '111',
    name: 'Test Guild',
    roles: { cache: roleCache },
    channels: { cache: channelCache },
  };
  const makeChannel = (options) => {
    const channel = makeFakeChannel(guild, options);
    channelCache.set(channel.id, channel);
    return channel;
  };
  const pollChannel = makeChannel({ id: '501', name: '📣・staff-sub-announcement' });
  const startChannel = makeChannel({ id: '502', name: '🎉・server-start-up' });
  const otherChannel = makeChannel({ id: '503', name: 'general' });

  const client = {
    user: { id: '999' },
    channels: {
      cache: new Map(),
      async fetch(id) {
        return channelCache.get(String(id)) || null;
      },
    },
  };

  const manager = createSsuManager({
    client,
    dataDir,
    pollChannel: { id: '', name: 'staff-sub-announcement' },
    startChannel: { id: '', name: 'server-start-up' },
    pingRoleId: '',
    pingRoleName: 'SSU Ping',
    now: () => clock.now,
    quiet: true,
  });

  return {
    manager,
    client,
    guild,
    clock,
    roleCache,
    channelCache,
    pollChannel,
    startChannel,
    otherChannel,
    makeChannel,
  };
}

const HOST = { id: 'host1', tag: 'Host#0001' };
const USER_A = 'user-a';
const USER_B = 'user-b';
const USER_C = 'user-c';

test('poll helpers build the Session Poll embed, button and custom ids', () => {
  const poll = {
    id: 'abc123',
    hostId: HOST.id,
    required: 5,
    attendees: [USER_A, USER_B],
    status: 'open',
  };
  const embed = buildPollEmbed(poll);
  assert.equal(embed.title, '🟢 Session Poll');
  assert.match(embed.description, /Server Start Up/);
  assert.match(embed.description, /strike/);
  const fields = Object.fromEntries(embed.fields.map((f) => [f.name, f.value]));
  assert.equal(fields['Session Host'], `<@${HOST.id}>`);
  assert.equal(fields.Attendees, '**2 / 5**');
  assert.match(fields.Status, /Waiting for 3 more/);
  assert.equal('image' in embed, false);

  const fullEmbed = buildPollEmbed({ ...poll, status: 'full' });
  const fullFields = Object.fromEntries(fullEmbed.fields.map((f) => [f.name, f.value]));
  assert.match(fullFields.Status, /Full/);

  const components = buildPollComponents('abc123');
  assert.equal(components[0].type, 1);
  const button = components[0].components[0];
  assert.equal(button.label, 'Attend');
  assert.equal(button.style, 3);
  assert.equal(button.custom_id, `${SSU_ATTEND_PREFIX}abc123`);
  assert.equal(button.disabled, false);
  assert.equal(buildPollComponents('abc123', { disabled: true })[0].components[0].disabled, true);

  const payload = buildPollPayload(poll);
  assert.deepEqual(payload.allowedMentions, { parse: [] });
  assert.equal(payload.components[0].components[0].disabled, false);
  const fullPayload = buildPollPayload({ ...poll, status: 'full' });
  assert.equal(fullPayload.components[0].components[0].disabled, true);

  assert.deepEqual(parseSsuCustomId(`${SSU_ATTEND_PREFIX}abc123`), {
    action: 'attend',
    pollId: 'abc123',
  });
  assert.equal(parseSsuCustomId('apply:start'), null);
  assert.equal(parseSsuCustomId('ssu:attend:'), null);
  assert.equal(parseSsuCustomId('ssu:attend:no spaces'), null);
  assert.equal(parseSsuCustomId(''), null);
  assert.equal(MIN_ATTENDEES, 1);
  assert.equal(MAX_ATTENDEES, 50);
});

test('full ping mentions attendees and startup message mentions only the SSU Ping role', () => {
  const poll = {
    id: 'abc123',
    hostId: HOST.id,
    required: 2,
    attendees: [USER_A, USER_B],
    status: 'full',
  };
  const full = buildFullPingPayload(poll);
  assert.match(full.content, new RegExp(`<@${USER_A}>`));
  assert.match(full.content, new RegExp(`<@${USER_B}>`));
  assert.match(full.content, /join Emergency Hamburg in-game/i);
  assert.deepEqual(full.allowedMentions, { parse: [], users: [USER_A, USER_B] });

  const role = { id: '901', name: 'SSU Ping' };
  const start = buildStartupPayload(poll, role);
  assert.match(start.content, /^<@&901> /);
  assert.equal(start.content.includes(USER_A), false);
  assert.equal(start.content.includes(USER_B), false);
  assert.match(start.content, /Server Start Up/);
  assert.match(start.content, /join Emergency Hamburg in-game/i);
  assert.deepEqual(start.allowedMentions, {
    parse: [],
    roles: ['901'],
    users: [],
  });
  assert.equal(start.embeds[0].title, '🎉 Server Start Up');
  assert.equal(start.embeds[0].description.includes('attendee'), false);
  assert.equal(JSON.stringify(start.embeds[0]).includes('are ready'), false);
  const fields = Object.fromEntries(start.embeds[0].fields.map((f) => [f.name, f.value]));
  assert.equal(fields['Session Host'], `<@${HOST.id}>`);
  assert.equal('Attendees' in fields, false);
  assert.equal(JSON.stringify(start.embeds[0]).includes(USER_A), false);
  assert.equal(JSON.stringify(start.embeds[0]).includes(USER_B), false);

  const noRole = buildStartupPayload(poll, null);
  assert.equal(noRole.content.includes('<@&'), false);
  assert.equal(noRole.content.includes(USER_A), false);
  assert.deepEqual(noRole.allowedMentions.roles, []);
  assert.deepEqual(noRole.allowedMentions.users, []);
});

test('createPoll posts the poll in staff-sub-announcement with the host as Session Host', async () => {
  const harness = makeHarness();
  const { manager, guild, pollChannel, startChannel } = harness;
  const result = await manager.createPoll(guild, HOST, 5);
  assert.equal(result.ok, true);
  assert.equal(result.poll.hostId, HOST.id);
  assert.equal(result.poll.required, 5);
  assert.equal(result.poll.status, 'open');
  assert.equal(result.channel.id, pollChannel.id);
  assert.equal(pollChannel.sent.length, 1);
  assert.equal(startChannel.sent.length, 0);
  assert.equal(harness.otherChannel.sent.length, 0);

  const message = pollChannel.sent[0];
  const embed = message.embeds[0];
  assert.equal(embed.title, '🟢 Session Poll');
  const fields = Object.fromEntries(embed.fields.map((f) => [f.name, f.value]));
  assert.equal(fields['Session Host'], `<@${HOST.id}>`);
  assert.equal(fields.Attendees, '**0 / 5**');
  const button = message.components[0].components[0];
  assert.equal(button.custom_id, `${SSU_ATTEND_PREFIX}${result.poll.id}`);
  assert.equal(button.disabled, false);
  assert.equal(manager.getOpenPoll('111').id, result.poll.id);
});

test('createPoll validates attendee counts, channels, ping role, and blocks duplicate open polls', async () => {
  const harness = makeHarness();
  const { manager, guild, pollChannel, startChannel, roleCache } = harness;

  for (const bad of [0, 51, -1, 1.5, '5', null, undefined]) {
    const result = await manager.createPoll(guild, HOST, bad);
    assert.equal(result.ok, false, `expected ${bad} to be rejected`);
    assert.match(result.error, /between 1 and 50/);
  }
  assert.equal(pollChannel.sent.length, 0);

  const created = await manager.createPoll(guild, HOST, 3);
  assert.equal(created.ok, true);
  const duplicate = await manager.createPoll(guild, { id: 'host2' }, 4);
  assert.equal(duplicate.ok, false);
  assert.match(duplicate.error, /already open/);
  assert.equal(pollChannel.sent.length, 1);

  // Another guild/channel setup: missing channels / role.
  const missingStart = makeHarness();
  missingStart.channelCache.delete(missingStart.startChannel.id);
  const noStart = await missingStart.manager.createPoll(missingStart.guild, HOST, 3);
  assert.equal(noStart.ok, false);
  assert.match(noStart.error, /server-start-up/);

  const missingPoll = makeHarness();
  missingPoll.channelCache.delete(missingPoll.pollChannel.id);
  const noPoll = await missingPoll.manager.createPoll(missingPoll.guild, HOST, 3);
  assert.equal(noPoll.ok, false);
  assert.match(noPoll.error, /staff-sub-announcement/);

  const missingRole = makeHarness();
  missingRole.roleCache.delete('901');
  const noRole = await missingRole.manager.createPoll(missingRole.guild, HOST, 3);
  assert.equal(noRole.ok, false);
  assert.match(noRole.error, /SSU Ping/);

  // Role matching ignores emoji/case/punctuation, and max 50 is allowed.
  roleCache.get('901').name = '✨ ssu ping ✨';
  const renamed = await manager.createPoll(guild, { id: 'host3' }, 3);
  assert.equal(renamed.ok, false);
  const fresh = makeHarness();
  fresh.roleCache.get('901').name = '✨ ssu ping ✨';
  const fifty = await fresh.manager.createPoll(fresh.guild, HOST, 50);
  assert.equal(fifty.ok, true);
  assert.equal(fifty.poll.required, 50);
});

test('attend votes toggle until the poll fills; full triggers pings in both channels and disables the button', async () => {
  const harness = makeHarness();
  const { manager, guild, pollChannel, startChannel } = harness;
  const created = await manager.createPoll(guild, HOST, 2);
  const pollId = created.poll.id;

  // First attendee: not full yet.
  const first = await manager.handleAttend({ guild, pollId, userId: USER_A });
  assert.equal(first.ok, true);
  assert.equal(first.attending, true);
  assert.equal(first.full, false);
  assert.equal(first.poll.attendees.length, 1);
  assert.equal(first.poll.status, 'open');
  assert.equal(pollChannel.sent.length, 1);
  assert.equal(startChannel.sent.length, 0);
  const pollMessage = pollChannel.sent[0];
  assert.equal(pollMessage.edits.length, 1);
  const fields1 = Object.fromEntries(pollMessage.embeds[0].fields.map((f) => [f.name, f.value]));
  assert.equal(fields1.Attendees, '**1 / 2**');
  assert.equal(pollMessage.components[0].components[0].disabled, false);

  // Clicking again removes the vote.
  const removed = await manager.handleAttend({ guild, pollId, userId: USER_A });
  assert.equal(removed.ok, true);
  assert.equal(removed.removed, true);
  assert.equal(removed.attending, false);
  assert.equal(removed.full, false);
  assert.deepEqual(removed.poll.attendees, []);
  assert.match(
    JSON.stringify(pollMessage.embeds[0].fields),
    /\*\*0 \/ 2\*\*/,
  );

  // Both users attend: second one fills the poll.
  await manager.handleAttend({ guild, pollId, userId: USER_A });
  const second = await manager.handleAttend({ guild, pollId, userId: USER_B });
  assert.equal(second.ok, true);
  assert.equal(second.full, true);
  assert.equal(second.poll.status, 'full');
  assert.equal(second.poll.attendees.length, 2);
  assert.equal(second.edited, true);
  assert.deepEqual(second.warnings, []);

  const finalButton = pollMessage.components[0].components[0];
  assert.equal(finalButton.disabled, true);
  const finalFields = Object.fromEntries(pollMessage.embeds[0].fields.map((f) => [f.name, f.value]));
  assert.equal(finalFields.Attendees, '**2 / 2**');
  assert.match(finalFields.Status, /Full/);

  // Poll channel has the original poll + attendee ping.
  assert.equal(pollChannel.sent.length, 2);
  const pollPing = pollChannel.sent[1];
  assert.match(pollPing.content, new RegExp(`<@${USER_A}>`));
  assert.match(pollPing.content, new RegExp(`<@${USER_B}>`));
  assert.match(pollPing.content, /in-game/i);
  assert.deepEqual(pollPing.payload.allowedMentions, {
    parse: [],
    users: [USER_A, USER_B],
  });

  // server-start-up pings only the SSU Ping role, never attendees.
  assert.equal(startChannel.sent.length, 1);
  const startup = startChannel.sent[0];
  assert.match(startup.content, /^<@&901> /);
  assert.equal(startup.content.includes(USER_A), false);
  assert.equal(startup.content.includes(USER_B), false);
  assert.equal(JSON.stringify(startup.embeds).includes(USER_A), false);
  assert.equal(JSON.stringify(startup.embeds).includes(USER_B), false);
  assert.match(startup.content, /join Emergency Hamburg in-game/i);
  assert.deepEqual(startup.payload.allowedMentions, {
    parse: [],
    roles: ['901'],
    users: [],
  });
  assert.equal(second.poll.announcementMessageId, pollPing.id);
  assert.equal(second.poll.startMessageId, startup.id);

  // Further clicks are rejected and send nothing new.
  const late = await manager.handleAttend({ guild, pollId, userId: USER_C });
  assert.equal(late.ok, false);
  assert.match(late.error, /already full/);
  assert.equal(pollChannel.sent.length, 2);
  assert.equal(startChannel.sent.length, 1);
  assert.equal(manager.getOpenPoll('111'), null);

  // A fresh poll can be opened once the previous one is full.
  const next = await manager.createPoll(guild, { id: 'host2' }, 1);
  assert.equal(next.ok, true);

  const unknown = await manager.handleAttend({ guild, pollId: 'missing123', userId: USER_A });
  assert.equal(unknown.ok, false);
  assert.match(unknown.error, /no longer available/);
});

test('open and full polls persist across manager restarts', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eh-ssu-'));
  try {
    const first = makeHarness({ dataDir });
    const created = await first.manager.createPoll(first.guild, HOST, 2);
    await first.manager.handleAttend({
      guild: first.guild,
      pollId: created.poll.id,
      userId: USER_A,
    });

    const secondManager = new SsuManager({
      client: first.client,
      dataDir,
      pollChannel: { id: '', name: 'staff-sub-announcement' },
      startChannel: { id: '', name: 'server-start-up' },
      pingRoleId: '',
      pingRoleName: 'SSU Ping',
      now: () => first.clock.now + 1000,
      quiet: true,
    });
    const loaded = secondManager.getPoll(created.poll.id);
    assert.ok(loaded);
    assert.equal(loaded.status, 'open');
    assert.deepEqual(loaded.attendees, [USER_A]);
    assert.equal(loaded.hostId, HOST.id);

    const filled = await secondManager.handleAttend({
      guild: first.guild,
      pollId: created.poll.id,
      userId: USER_B,
    });
    assert.equal(filled.ok, true);
    assert.equal(filled.full, true);

    const thirdManager = new SsuManager({
      client: first.client,
      dataDir,
      pollChannel: { id: '', name: 'staff-sub-announcement' },
      startChannel: { id: '', name: 'server-start-up' },
      pingRoleId: '',
      pingRoleName: 'SSU Ping',
      now: () => first.clock.now + 2000,
      quiet: true,
    });
    assert.equal(thirdManager.getPoll(created.poll.id).status, 'full');
    assert.equal(thirdManager.getPoll(created.poll.id).startMessageId, filled.poll.startMessageId);
    const rejected = await thirdManager.handleAttend({
      guild: first.guild,
      pollId: created.poll.id,
      userId: USER_C,
    });
    assert.equal(rejected.ok, false);
    assert.match(rejected.error, /already full/);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('full poll still pings attendees and reports warnings when the start channel or role is missing', async () => {
  const harness = makeHarness();
  const { manager, guild, pollChannel, startChannel, channelCache, roleCache } = harness;
  const created = await manager.createPoll(guild, HOST, 1);

  channelCache.delete(startChannel.id);
  const full = await manager.handleAttend({ guild, pollId: created.poll.id, userId: USER_A });
  assert.equal(full.ok, true);
  assert.equal(full.full, true);
  assert.equal(full.poll.status, 'full');
  assert.equal(pollChannel.sent.length, 2);
  assert.match(pollChannel.sent[1].content, new RegExp(`<@${USER_A}>`));
  assert.equal(startChannel.sent.length, 0);
  assert.ok(full.warnings.some((warning) => /server-start-up/.test(warning)));
  assert.equal(full.poll.startMessageId, '');

  const second = makeHarness();
  const poll2 = await second.manager.createPoll(second.guild, HOST, 1);
  second.roleCache.delete('901');
  const full2 = await second.manager.handleAttend({
    guild: second.guild,
    pollId: poll2.poll.id,
    userId: USER_A,
  });
  assert.equal(full2.ok, true);
  assert.ok(full2.warnings.some((warning) => /SSU Ping/.test(warning)));
  assert.equal(second.startChannel.sent.length, 1);
  assert.equal(second.startChannel.sent[0].content.includes('<@&'), false);
  assert.equal(second.startChannel.sent[0].content.includes(USER_A), false);
  assert.deepEqual(second.startChannel.sent[0].payload.allowedMentions.roles, []);
  assert.deepEqual(second.startChannel.sent[0].payload.allowedMentions.users, []);
});

test('a deleted poll message does not stop the vote or the full announcements', async () => {
  const harness = makeHarness();
  const { manager, guild, pollChannel, startChannel } = harness;
  const created = await manager.createPoll(guild, HOST, 1);
  pollChannel.store.clear();

  const result = await manager.handleAttend({ guild, pollId: created.poll.id, userId: USER_A });
  assert.equal(result.ok, true);
  assert.equal(result.edited, false);
  assert.equal(result.full, true);
  assert.ok(result.warnings.some((warning) => /could not update the poll message/i.test(warning)));
  assert.equal(pollChannel.sent.length, 2);
  assert.equal(startChannel.sent.length, 1);
});

test('expired full polls are pruned on load/save but open polls are kept', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eh-ssu-prune-'));
  try {
    const harness = makeHarness({ dataDir });
    const oldFull = await harness.manager.createPoll(harness.guild, HOST, 1);
    await harness.manager.handleAttend({
      guild: harness.guild,
      pollId: oldFull.poll.id,
      userId: USER_A,
    });
    const open = await harness.manager.createPoll(harness.guild, { id: 'host2' }, 5);
    assert.equal(open.ok, true);

    const future = harness.clock.now + 31 * 24 * 60 * 60 * 1000;
    const reloaded = new SsuManager({
      client: harness.client,
      dataDir,
      pollChannel: { id: '', name: 'staff-sub-announcement' },
      startChannel: { id: '', name: 'server-start-up' },
      pingRoleId: '',
      pingRoleName: 'SSU Ping',
      now: () => future,
      quiet: true,
    });
    assert.equal(reloaded.getPoll(oldFull.poll.id), null);
    assert.equal(reloaded.getPoll(open.poll.id).status, 'open');
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
