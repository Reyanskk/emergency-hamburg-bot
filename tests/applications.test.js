'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ChannelType, PermissionFlagsBits } = require('discord.js');

const {
  PANEL_BUTTON_ID,
  HOURS_SELECT_ID,
  REVIEW_ACCEPT_PREFIX,
  REVIEW_DENY_PREFIX,
  REVIEW_DENY_MODAL_PREFIX,
  APPLICATION_QUESTIONS,
  HOURS_OPTIONS,
  cleanAnswer,
  formatDuration,
  pickChannelName,
  buildPanelPayload,
  buildIntroMessage,
  buildQuestionMessage,
  buildApplicationEmbeds,
  buildReviewComponents,
  parseReviewCustomId,
  buildReviewModal,
  buildReviewedEmbeds,
  buildDeniedDm,
  applicationPermissionOverwrites,
  createApplicationManager,
  DEFAULT_COOLDOWN_BYPASS,
  isCooldownExempt,
} = require('../applications');

const APPLICANT = {
  id: '42',
  username: 'Lost In Her',
  tag: 'lostinher#0001',
  toString: () => '<@42>',
};

const TEXT_ANSWERS = [
  '17 / robloxuser / discorduser',
  'FRP = fail roleplay, VDM = vehicle deathmatch, RDM = random deathmatch',
];
const SELECT_ANSWER = '9-12 Hours a week';
const REST_ANSWERS = [
  'I would listen to both sides and calm them down',
  'IST (UTC+5:30)',
  'I want to help the server and keep it fair',
  'I am active, fair and know the rules',
  'No previous staff experience',
  'I would tell my supervisor and learn from it',
  'I lead by example and stay calm under pressure',
];

function makeFakeChannel(guild, { id, name, type = ChannelType.GuildText, parentId = null }) {
  const store = new Map();
  let seq = 0;
  const channel = {
    id,
    name,
    type,
    parentId,
    guild,
    sent: [],
    messageStore: store,
    deleted: false,
    deleteReason: null,
    async send(payload) {
      if (typeof channel.sendImpl === 'function') return channel.sendImpl(payload);
      channel.sent.push(payload);
      seq += 1;
      const message = {
        id: `${id}-msg-${seq}`,
        channelId: id,
        payload,
        embeds: payload?.embeds || [],
        components: payload?.components || [],
        edits: [],
        async edit(next) {
          message.edits.push(next);
          if (next.embeds) message.embeds = next.embeds;
          if ('components' in next) message.components = next.components || [];
          return message;
        },
      };
      store.set(message.id, message);
      return message;
    },
    messages: {
      async fetch(messageId) {
        const message = store.get(String(messageId));
        if (!message) throw new Error('Unknown Message');
        return message;
      },
    },
    async delete(reason) {
      channel.deleted = true;
      channel.deleteReason = reason;
      return channel;
    },
  };
  return channel;
}

function makeHarness(overrides = {}) {
  const cache = new Map();
  let nextId = 700;

  const roleCache = new Map();
  const makeRole = (id, name, position) => {
    const role = { id, name, position };
    roleCache.set(id, role);
    return role;
  };
  const everyoneRole = makeRole('111', '@everyone', 0);
  makeRole('201', 'Trial Moderator 🛡️', 40);
  makeRole('202', 'Moderation Division', 38);
  makeRole('203', 'Staff Team🛡️', 37);
  makeRole('204', 'Support Team', 36);

  const memberCache = new Map();
  const roleAddCalls = [];
  const makeMember = (id, initialRoles = []) => {
    const owned = new Set(initialRoles.map(String));
    const member = {
      id: String(id),
      user: { id: String(id), bot: false },
      roleSet: owned,
      roles: {
        cache: {
          has: (roleId) => owned.has(String(roleId)),
          keys: () => owned.values(),
        },
        addCalls: [],
        async add(ids, reason) {
          const list = (Array.isArray(ids) ? ids : [ids]).map(String);
          member.roles.addCalls.push({ ids: list, reason });
          roleAddCalls.push({ memberId: String(id), ids: list, reason });
          for (const roleId of list) owned.add(roleId);
          return member;
        },
        async remove() {
          return member;
        },
      },
    };
    return member;
  };
  const applicantMember = makeMember('42');
  memberCache.set('42', applicantMember);

  const guild = {
    id: '111',
    name: 'Test Guild',
    ownerId: 'owner-id',
    roles: { everyone: everyoneRole, cache: roleCache },
    members: {
      me: {
        id: '999',
        permissions: { has: () => true },
        roles: {
          highest: { position: 100 },
          cache: { has: () => false, keys: () => [][Symbol.iterator]() },
        },
      },
      cache: memberCache,
      fetch: async (id) => memberCache.get(String(id)) || null,
    },
    channels: {
      cache,
      created: [],
    },
  };
  const makeChannel = (options) => makeFakeChannel(guild, options);

  guild.channels.create = async (options) => {
    const channel = makeChannel({
      id: String(nextId++),
      name: options.name,
      type: options.type,
      parentId: options.parent || null,
    });
    channel.createOptions = options;
    guild.channels.created.push(channel);
    cache.set(channel.id, channel);
    return channel;
  };

  const category = makeChannel({
    id: '900',
    name: '🪖・Become-Staff!',
    type: ChannelType.GuildCategory,
  });
  category.permissionOverwrites = { cache: new Map() };
  const log = makeChannel({ id: '500', name: '📋・staff-applications' });
  const panel = makeChannel({ id: '600', name: '🎖️・become-staff', parentId: '900' });

  for (const channel of [category, log, panel]) cache.set(channel.id, channel);

  const dmUsers = new Map();
  const client = {
    user: { id: '999', tag: 'TestBot#0001' },
    guilds: { cache: new Map([[guild.id, guild]]) },
    channels: {
      cache,
      fetch: async (id) => cache.get(id) || null,
    },
    dmFail: false,
    users: {
      async fetch(userId) {
        const key = String(userId);
        if (!dmUsers.has(key)) {
          dmUsers.set(key, {
            id: key,
            dms: [],
            async send(payload) {
              if (client.dmFail) throw new Error('Cannot send messages to this user');
              this.dms.push(payload);
              return { id: `dm-${this.dms.length}` };
            },
          });
        }
        return dmUsers.get(key);
      },
    },
  };

  const clock = { now: Date.parse('2027-01-01T00:00:00.000Z') };

  const manager = createApplicationManager({
    client,
    dataDir: '',
    logChannel: { id: '', name: 'staff-applications' },
    panelChannel: { id: '', name: 'become-staff' },
    cooldownMs: 24 * 60 * 60 * 1000,
    cooldownBypass: [],
    timeoutMs: 30 * 60 * 1000,
    deleteDelayMs: 0,
    quiet: true,
    now: () => clock.now,
    ...overrides,
  });

  return {
    manager,
    guild,
    client,
    clock,
    category,
    log,
    panel,
    makeChannel,
    dmUsers,
    roleCache,
    memberCache,
    roleAddCalls,
    applicantMember,
    makeMember,
    makeRole,
  };
}

async function submitFullApplication(harness, applicant = APPLICANT) {
  const { manager, guild, log } = harness;
  const { channel } = await manager.startApplication(guild, applicant);
  await answerUntilSelect(manager, channel, applicant.id);
  await finishRemaining(manager, channel, applicant.id);
  const message = [...log.messageStore.values()].find((m) =>
    m.embeds?.some((embed) => String(embed.title || '').startsWith('📋 Staff Application —')),
  );
  return { channel, message };
}

async function sendAnswer(manager, channel, userId, content) {
  const replies = [];
  const message = {
    channelId: channel.id,
    guildId: '111',
    author: { id: userId, bot: false },
    content,
    channel,
    async reply(payload) {
      replies.push(payload);
      return {};
    },
  };
  const handled = await manager.handleMessage(message);
  return { handled, replies };
}

function makeSelectInteraction({ channel, userId, values }) {
  const interaction = {
    channelId: channel.id,
    guildId: '111',
    channel,
    user: { id: userId },
    values,
    deferred: false,
    replied: false,
    updateCalls: [],
    replyCalls: [],
    async update(payload) {
      interaction.updateCalls.push(payload);
      interaction.replied = true;
    },
    async reply(payload) {
      interaction.replyCalls.push(payload);
    },
    async followUp(payload) {
      interaction.replyCalls.push(payload);
    },
  };
  return interaction;
}

async function answerUntilSelect(manager, channel, userId) {
  await sendAnswer(manager, channel, userId, TEXT_ANSWERS[0]);
  await sendAnswer(manager, channel, userId, TEXT_ANSWERS[1]);
  const select = makeSelectInteraction({ channel, userId, values: [SELECT_ANSWER] });
  await manager.handleHoursSelect(select);
  return select;
}

async function finishRemaining(manager, channel, userId) {
  for (const answer of REST_ANSWERS) {
    await sendAnswer(manager, channel, userId, answer);
  }
}

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

test('application has 10 questions with question 3 as the hours dropdown', () => {
  assert.equal(APPLICATION_QUESTIONS.length, 10);
  assert.match(APPLICATION_QUESTIONS[0].text, /How old are you/);
  assert.match(APPLICATION_QUESTIONS[0].text, /Roblox username/);
  assert.match(APPLICATION_QUESTIONS[1].text, /FRP, VDM, and RDM/);
  assert.equal(APPLICATION_QUESTIONS[2].type, 'select');
  assert.match(APPLICATION_QUESTIONS[2].text, /How many hours a week/);
  assert.deepEqual(APPLICATION_QUESTIONS[2].options, HOURS_OPTIONS);
  assert.equal(HOURS_OPTIONS.includes('9-12 Hours a week'), true);
  assert.equal(APPLICATION_QUESTIONS[9].text, 'How would you describe your leadership skills?');
  assert.equal(APPLICATION_QUESTIONS.filter((q) => q.type !== 'select').length, 9);
});

test('cleanAnswer validates empty, whitespace, length and normalises newlines', () => {
  assert.equal(cleanAnswer('').ok, false);
  assert.equal(cleanAnswer('   ').ok, false);
  assert.equal(cleanAnswer(null).ok, false);
  assert.deepEqual(cleanAnswer('  hello\r\nworld  '), { ok: true, value: 'hello\nworld' });
  assert.equal(cleanAnswer('a'.repeat(1000)).ok, true);
  const tooLong = cleanAnswer('a'.repeat(1001));
  assert.equal(tooLong.ok, false);
  assert.match(tooLong.error, /1000/);
});

test('formatDuration renders minutes, hours and days', () => {
  assert.equal(formatDuration(30 * 1000), '1m');
  assert.equal(formatDuration(45 * 60 * 1000), '45m');
  assert.equal(formatDuration(2 * 60 * 60 * 1000), '2h 0m');
  assert.equal(formatDuration((24 + 3) * 60 * 60 * 1000), '1d 3h');
});

test('pickChannelName sanitises usernames and avoids collisions', () => {
  assert.equal(pickChannelName({ username: 'Lost In Her', id: '42' }), 'staff-app-lost-in-her');
  assert.equal(pickChannelName({ username: '🔥🔥', id: '42' }), 'staff-app-applicant');
  assert.equal(
    pickChannelName({ username: 'Lost In Her', id: '123456' }, ['staff-app-lost-in-her']),
    'staff-app-lost-in-her-3456',
  );
  assert.equal(
    pickChannelName({ username: 'Lost In Her', id: '123456' }, [
      'staff-app-lost-in-her',
      'staff-app-lost-in-her-3456',
    ]),
    'staff-app-lost-in-her-2',
  );
});

test('buildPanelPayload is the Option 5 community panel with the Apply Now button', () => {
  const payload = buildPanelPayload();
  assert.equal(payload.embeds.length, 1);
  assert.equal(payload.embeds[0].title, '🚨 Staff Applications Are Open!');
  assert.match(payload.embeds[0].description, /Ready to step up\?/);
  assert.match(payload.embeds[0].description, /What you need:/);
  assert.match(payload.embeds[0].description, /What happens when you click Apply:/);
  assert.match(payload.embeds[0].description, /Ownership receives your application/);
  assert.match(payload.embeds[0].description, /Think you’ve got what it takes\?/);
  assert.deepEqual(payload.components, [
    {
      type: 1,
      components: [
        {
          type: 2,
          style: 1,
          label: 'Apply Now',
          emoji: { name: '🚀' },
          custom_id: PANEL_BUTTON_ID,
        },
      ],
    },
  ]);
  assert.deepEqual(payload.allowedMentions, { parse: [] });
});

test('buildIntroMessage and buildQuestionMessage format text and select questions', () => {
  const intro = buildIntroMessage(APPLICANT);
  assert.equal(intro.content, '<@42>');
  assert.match(intro.embeds[0].description, /10 questions/);
  assert.deepEqual(intro.allowedMentions, { parse: [], users: ['42'] });

  const first = buildQuestionMessage(APPLICATION_QUESTIONS[0], 0);
  assert.equal(first.embeds[0].description, `**1/10.** ${APPLICATION_QUESTIONS[0].text}`);
  assert.equal(first.components, undefined);

  const hours = buildQuestionMessage(APPLICATION_QUESTIONS[2], 2);
  const menu = hours.components[0].components[0];
  assert.equal(menu.type, 3);
  assert.equal(menu.custom_id, HOURS_SELECT_ID);
  assert.equal(menu.options.length, 4);
  assert.equal(menu.options.some((o) => o.label === SELECT_ANSWER), true);
  assert.match(hours.content, /\*\*3\/10\.\*\*/);
});

test('buildApplicationEmbeds includes all answers and splits long applications', () => {
  const answers = REST_ANSWERS.slice();
  const short = buildApplicationEmbeds(
    {
      userId: '42',
      userTag: 'lostinher#0001',
      answers: [
        TEXT_ANSWERS[0],
        TEXT_ANSWERS[1],
        SELECT_ANSWER,
        ...answers,
      ],
    },
    new Date('2027-01-01T00:00:00Z'),
  );
  assert.equal(short.length, 1);
  const text = JSON.stringify(short);
  assert.match(text, /<@42>/);
  assert.match(text, /lostinher#0001/);
  assert.match(text, /9-12 Hours a week/);
  assert.match(text, /How would you describe your leadership skills\?/);
  assert.equal(short[0].fields.length, 13); // 3 header fields + 10 questions
  assert.equal(short[0].footer.text, 'TRP | Texas Roleplay • Staff Applications');
  assert.equal(short[0].timestamp, '2027-01-01T00:00:00.000Z');

  const longAnswers = Array.from({ length: 10 }, (_, i) => `${i}:${'x'.repeat(995)}`);
  const long = buildApplicationEmbeds({
    userId: '42',
    userTag: 'lostinher#0001',
    answers: longAnswers,
  });
  assert.equal(long.length >= 2, true);
  for (const embed of long) {
    assert.equal(embed.fields.length <= 25, true);
    for (const field of embed.fields) {
      assert.equal(field.value.length <= 1024, true);
      assert.equal(field.name.length <= 256, true);
    }
    const total =
      (embed.title?.length || 0) +
      (embed.footer?.text?.length || 0) +
      embed.fields.reduce((sum, f) => sum + f.name.length + f.value.length, 0);
    assert.equal(total <= 6000, true);
  }
  assert.equal(long.flatMap((embed) => embed.fields).length, 13); // 3 header fields + 10 questions
  assert.equal(long[0].title, '📋 Staff Application — lostinher#0001');
  for (const embed of long.slice(1)) {
    assert.equal(embed.title, '📋 Staff Application (continued)');
  }
  assert.equal(long[0].footer, undefined);
  assert.equal(long[long.length - 1].footer.text, 'TRP | Texas Roleplay • Staff Applications');
});

test('applicationPermissionOverwrites keeps the channel private to applicant and bot', () => {
  const category = {
    permissionOverwrites: {
      cache: new Map([
        ['role-staff', { id: 'role-staff', allow: new Set([PermissionFlagsBits.ViewChannel]) }],
        ['role-other', { id: 'role-other', allow: new Set([PermissionFlagsBits.SendMessages]) }],
      ]),
    },
  };
  const overwrites = applicationPermissionOverwrites({
    guild: { id: '111' },
    applicantId: '42',
    botId: '999',
    category,
  });

  const find = (id) => overwrites.find((o) => o.id === id);
  assert.deepEqual(find('111').deny, [PermissionFlagsBits.ViewChannel]);
  assert.equal(find('42').allow.includes(PermissionFlagsBits.ViewChannel), true);
  assert.equal(find('42').allow.includes(PermissionFlagsBits.SendMessages), true);
  assert.equal(find('999').allow.includes(PermissionFlagsBits.ManageChannels), true);
  assert.deepEqual(find('role-staff').deny, [PermissionFlagsBits.ViewChannel]);
  assert.equal(find('role-other'), undefined);
});

// ---------------------------------------------------------------------------
// Manager flows
// ---------------------------------------------------------------------------

test('startApplication creates a private channel and asks question 1', async () => {
  const { manager, guild, log, panel } = makeHarness();
  const result = await manager.startApplication(guild, APPLICANT);

  assert.equal(result.ok, true);
  const channel = result.channel;
  assert.equal(channel.name, 'staff-app-lost-in-her');
  const options = channel.createOptions;
  assert.equal(options.type, ChannelType.GuildText);
  assert.equal(options.parent, '900');
  assert.match(options.topic, /lostinher#0001/);

  const everyoneOverwrite = options.permissionOverwrites.find((o) => o.id === '111');
  assert.deepEqual(everyoneOverwrite.deny, [PermissionFlagsBits.ViewChannel]);
  const applicantOverwrite = options.permissionOverwrites.find((o) => o.id === '42');
  assert.equal(applicantOverwrite.allow.includes(PermissionFlagsBits.SendMessages), true);
  const botOverwrite = options.permissionOverwrites.find((o) => o.id === '999');
  assert.equal(botOverwrite.allow.includes(PermissionFlagsBits.ManageChannels), true);

  assert.equal(channel.sent.length, 2);
  assert.equal(channel.sent[0].content, '<@42>');
  assert.equal(channel.sent[0].embeds[0].title, '📋 Staff Application');
  assert.match(channel.sent[1].embeds[0].description, /^\*\*1\/10\.\*\*/);
  assert.match(channel.sent[1].embeds[0].description, /How old are you/);

  assert.equal(manager.getOpenForUser('111', '42').channelId, channel.id);
  assert.equal(manager.getOpenForUser('111', '42').questionIndex, 0);

  // Existing open application is returned instead of creating a second channel.
  const again = await manager.startApplication(guild, APPLICANT);
  assert.equal(again.ok, false);
  assert.match(again.error, /already have an open staff application/);
  assert.equal(again.channelId, channel.id);
  assert.equal(guild.channels.created.length, 1);

  // Channels used for lookup were not modified by starting.
  assert.equal(log.sent.length, 0);
  assert.equal(panel.sent.length, 0);
});

test('full application flow asks all questions, posts to staff-applications and sets cooldown', async () => {
  const { manager, guild, log, clock } = makeHarness();
  const { channel } = await manager.startApplication(guild, APPLICANT);

  const select = await answerUntilSelect(manager, channel, '42');
  assert.equal(select.updateCalls.length, 1);
  assert.match(select.updateCalls[0].content, /Question answered/);
  assert.match(select.updateCalls[0].content, /9-12 Hours a week/);
  assert.deepEqual(select.updateCalls[0].components, []);
  assert.equal(openQuestionIndex(manager), 3);

  await finishRemaining(manager, channel, '42');

  assert.equal(log.sent.length, 1);
  assert.deepEqual(log.sent[0].allowedMentions, { parse: [] });
  const posted = JSON.stringify(log.sent[0].embeds);
  assert.match(posted, /<@42>/);
  assert.match(posted, /lostinher#0001/);
  assert.match(posted, new RegExp(TEXT_ANSWERS[0]));
  assert.match(posted, /FRP = fail roleplay/);
  assert.match(posted, /9-12 Hours a week/);
  assert.match(posted, /I lead by example/);
  assert.match(posted, /How old are you/);
  assert.match(posted, /How would you describe your leadership skills/);

  const successMessage = channel.sent[channel.sent.length - 1];
  assert.equal(successMessage.embeds[0].title, '✅ Application submitted');
  assert.equal(channel.deleted, true);
  assert.equal(manager.getOpenForUser('111', '42'), null);
  assert.equal(log.sent[0].content, undefined);

  const cooldown = manager.getCooldownRemaining('111', '42');
  assert.equal(cooldown, 24 * 60 * 60 * 1000);
  const blocked = await manager.startApplication(guild, APPLICANT);
  assert.equal(blocked.ok, false);
  assert.match(blocked.error, /You can apply again in 1d 0h/);

  clock.now += 25 * 60 * 60 * 1000;
  assert.equal(manager.getCooldownRemaining('111', '42'), 0);
  const next = await manager.startApplication(guild, APPLICANT);
  assert.equal(next.ok, true);
  assert.notEqual(next.channel.id, channel.id);
});

// Helper reading the question index from the open state for the test above.
function openQuestionIndex(manager) {
  const entry = manager.getOpenForUser('111', '42');
  return entry ? entry.questionIndex : -1;
}

test('answers are validated and only the applicant can answer in the channel', async () => {
  const { manager, guild, log } = makeHarness();
  const { channel } = await manager.startApplication(guild, APPLICANT);

  const empty = await sendAnswer(manager, channel, '42', '   ');
  assert.equal(empty.handled, true);
  assert.equal(empty.replies.length, 1);
  assert.match(empty.replies[0].embeds[0].description, /text answer/);

  const tooLong = await sendAnswer(manager, channel, '42', 'a'.repeat(1001));
  assert.equal(tooLong.handled, true);
  assert.match(tooLong.replies[0].embeds[0].description, /1000/);

  const otherUser = await sendAnswer(manager, channel, '77', 'hello');
  assert.equal(otherUser.handled, false);
  assert.equal(otherUser.replies.length, 0);

  const notApplicationChannel = await sendAnswer(manager, { id: '500' }, '42', 'hello');
  assert.equal(notApplicationChannel.handled, false);
  assert.equal(manager.getOpenForUser('111', '42').questionIndex, 0);

  // Valid answer advances to question 2.
  const first = await sendAnswer(manager, channel, '42', TEXT_ANSWERS[0]);
  assert.equal(first.handled, true);
  assert.equal(first.replies.length, 0);
  assert.equal(manager.getOpenForUser('111', '42').questionIndex, 1);
  assert.match(channel.sent[channel.sent.length - 1].embeds[0].description, /^\*\*2\/10\.\*\*/);

  await sendAnswer(manager, channel, '42', TEXT_ANSWERS[1]);
  assert.equal(manager.getOpenForUser('111', '42').questionIndex, 2);

  // Text message during the dropdown question gets a reminder and does not advance.
  const textDuringSelect = await sendAnswer(manager, channel, '42', '9-12 Hours a week');
  assert.equal(textDuringSelect.handled, true);
  assert.match(textDuringSelect.replies[0].content, /dropdown above/);
  assert.equal(manager.getOpenForUser('111', '42').questionIndex, 2);

  // Another user cannot use the dropdown.
  const intruder = makeSelectInteraction({ channel, userId: '77', values: [SELECT_ANSWER] });
  const denied = await manager.handleHoursSelect(intruder);
  assert.equal(denied, false);
  assert.match(intruder.replyCalls[0].embeds[0].description, /not your application/);
  assert.equal(manager.getOpenForUser('111', '42').questionIndex, 2);

  // Invalid option rejected.
  const badOption = makeSelectInteraction({ channel, userId: '42', values: ['500 Hours'] });
  await manager.handleHoursSelect(badOption);
  assert.match(badOption.replyCalls[0].embeds[0].description, /choose one of the options/);
  assert.equal(manager.getOpenForUser('111', '42').questionIndex, 2);

  // Reusing the dropdown after it was answered is rejected.
  const select = makeSelectInteraction({ channel, userId: '42', values: [SELECT_ANSWER] });
  await manager.handleHoursSelect(select);
  assert.equal(manager.getOpenForUser('111', '42').questionIndex, 3);
  const reuse = makeSelectInteraction({ channel, userId: '42', values: [SELECT_ANSWER] });
  await manager.handleHoursSelect(reuse);
  assert.match(reuse.replyCalls[0].embeds[0].description, /already been answered/);
  assert.equal(manager.getOpenForUser('111', '42').questionIndex, 3);

  assert.equal(log.sent.length, 0);
});

test('cancelApplication closes the channel and removes the open application', async () => {
  const { manager, guild } = makeHarness();
  const { channel } = await manager.startApplication(guild, APPLICANT);

  const missing = await manager.cancelApplication(guild, '77');
  assert.equal(missing.ok, false);

  const result = await manager.cancelApplication(guild, '42');
  assert.equal(result.ok, true);
  assert.equal(result.channelId, channel.id);
  assert.equal(channel.deleted, true);
  assert.equal(manager.getOpenForUser('111', '42'), null);
  assert.match(channel.sent[channel.sent.length - 1].embeds[0].title, /cancelled/i);
});

test('expireInactive closes old applications without giving a cooldown', async () => {
  const { manager, guild, clock } = makeHarness();
  const { channel } = await manager.startApplication(guild, APPLICANT);
  await sendAnswer(manager, channel, '42', TEXT_ANSWERS[0]);

  // Still within the 30 minute window.
  clock.now += 10 * 60 * 1000;
  assert.equal(await manager.expireInactive(), 0);
  assert.ok(manager.getOpenForUser('111', '42'));

  clock.now += 25 * 60 * 1000;
  assert.equal(await manager.expireInactive(), 1);
  assert.equal(channel.deleted, true);
  assert.equal(manager.getOpenForUser('111', '42'), null);
  assert.equal(manager.getCooldownRemaining('111', '42'), 0);
  assert.match(channel.sent[channel.sent.length - 1].embeds[0].title, /expired/i);

  const again = await manager.startApplication(guild, APPLICANT);
  assert.equal(again.ok, true);
});

test('failed submission keeps answers and retries on the next message', async () => {
  const { manager, guild, log } = makeHarness({ deleteDelayMs: 5000 });
  const { channel } = await manager.startApplication(guild, APPLICANT);
  await answerUntilSelect(manager, channel, '42');
  for (const answer of REST_ANSWERS.slice(0, 6)) {
    await sendAnswer(manager, channel, '42', answer);
  }

  // The last answer triggers submission, which fails.
  const originalSend = log.send;
  log.send = async () => {
    throw new Error('Missing Access');
  };
  await sendAnswer(manager, channel, '42', REST_ANSWERS[6]);

  const entry = manager.getOpenForUser('111', '42');
  assert.ok(entry);
  assert.equal(entry.status, 'post_failed');
  assert.equal(entry.questionIndex, 10);
  assert.equal(entry.answers.length, 10);
  assert.equal(channel.deleted, false);
  assert.match(channel.sent[channel.sent.length - 1].embeds[0].description, /could not submit/i);

  // Restore the log channel; any message retries submission.
  log.send = originalSend;
  await sendAnswer(manager, channel, '42', 'retry');
  assert.equal(log.sent.length, 1);
  assert.equal(manager.getOpenForUser('111', '42'), null);
  // deleteDelayMs is 5000 in this harness; the channel is scheduled to close, not deleted yet.
  assert.equal(channel.deleted, false);
});

test('startApplication reports missing log channel and missing Manage Channels', async () => {
  const harnessA = makeHarness();
  harnessA.log.name = 'general';
  const missingLog = await harnessA.manager.startApplication(harnessA.guild, APPLICANT);
  assert.equal(missingLog.ok, false);
  assert.match(missingLog.error, /staff applications channel was not found/);
  assert.equal(harnessA.guild.channels.created.length, 0);

  const harnessB = makeHarness();
  harnessB.guild.members.me.permissions.has = () => false;
  const noPerms = await harnessB.manager.startApplication(harnessB.guild, APPLICANT);
  assert.equal(noPerms.ok, false);
  assert.match(noPerms.error, /Manage Channels/);
});

test('startApplication finds applications-submissions via fallback channel names', async () => {
  const harness = makeHarness({
    logChannel: {
      id: '',
      name: 'staff-applications',
      fallbackNames: ['staff-applications', 'applications-submissions', 'application-submissions'],
    },
  });
  // The real server calls these channels `staff-application` and
  // `applications-submissions` (with decorations), not `staff-applications`.
  harness.log.name = '⌈📋⌋-applications-submissions';
  const result = await harness.manager.startApplication(harness.guild, APPLICANT);
  assert.equal(result.ok, true);
  assert.equal(harness.guild.channels.created.length, 1);
  assert.equal(harness.guild.channels.created[0].name, 'staff-app-lost-in-her');
});

test('open applications persist across manager restarts', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eh-applications-'));
  try {
    const first = makeHarness({ dataDir });
    const { channel } = await first.manager.startApplication(first.guild, APPLICANT);
    await sendAnswer(first.manager, channel, '42', TEXT_ANSWERS[0]);
    await sendAnswer(first.manager, channel, '42', TEXT_ANSWERS[1]);

    // Second manager sharing the data directory loads the saved progress.
    const second = makeHarness({ dataDir });
    const entry = second.manager.getOpenForUser('111', '42');
    assert.ok(entry);
    assert.equal(entry.channelId, channel.id);
    assert.equal(entry.questionIndex, 2);
    assert.deepEqual(entry.answers, TEXT_ANSWERS);

    // Channel deleted while offline is cleaned up by handleChannelDelete.
    assert.equal(second.manager.handleChannelDelete(channel.id), true);
    assert.equal(second.manager.getOpenForUser('111', '42'), null);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('handleChannelDelete removes the abandoned application', async () => {
  const { manager, guild } = makeHarness();
  const { channel } = await manager.startApplication(guild, APPLICANT);
  assert.equal(manager.handleChannelDelete(channel.id), true);
  assert.equal(manager.getOpenForUser('111', '42'), null);
  assert.equal(manager.handleChannelDelete(channel.id), false);
});

// ---------------------------------------------------------------------------
// Ownership review: Accept / Deny
// ---------------------------------------------------------------------------

test('review buttons, custom ids and deny modal round-trip', () => {
  const components = buildReviewComponents('42');
  assert.equal(components.length, 1);
  const [accept, deny] = components[0].components;
  assert.equal(accept.label, 'Accept');
  assert.equal(accept.style, 3);
  assert.equal(accept.custom_id, `${REVIEW_ACCEPT_PREFIX}42`);
  assert.equal(deny.label, 'Deny');
  assert.equal(deny.style, 4);
  assert.equal(deny.custom_id, `${REVIEW_DENY_PREFIX}42`);

  assert.deepEqual(parseReviewCustomId(accept.custom_id), { action: 'accept', userId: '42' });
  assert.deepEqual(parseReviewCustomId(deny.custom_id), { action: 'deny', userId: '42' });

  const modal = buildReviewModal('42', '777');
  assert.equal(modal.custom_id, `${REVIEW_DENY_MODAL_PREFIX}42:777`);
  assert.equal(modal.components[0].components[0].type, 4);
  assert.equal(modal.components[0].components[0].required, false);
  assert.deepEqual(parseReviewCustomId(modal.custom_id), {
    action: 'deny_modal',
    userId: '42',
    messageId: '777',
  });

  assert.equal(parseReviewCustomId(PANEL_BUTTON_ID), null);
  assert.equal(parseReviewCustomId(HOURS_SELECT_ID), null);
  assert.equal(parseReviewCustomId('apply:review:accept:not-a-snowflake'), null);
  assert.equal(parseReviewCustomId('apply:review:deny-modal:42'), null);
  assert.equal(parseReviewCustomId(''), null);
});

test('submitApplication adds Accept/Deny buttons and tracks a pending review', async () => {
  const harness = makeHarness();
  const { manager } = harness;
  const { message } = await submitFullApplication(harness);

  assert.ok(message);
  assert.deepEqual(message.components, buildReviewComponents('42'));
  const review = manager.getReview(message.id);
  assert.ok(review);
  assert.equal(review.status, 'pending');
  assert.equal(review.userId, '42');
  assert.equal(review.channelId, '500');
  assert.equal(review.guildId, '111');
  assert.equal(review.userTag, 'lostinher#0001');
});

test('accept gives Staff Team, Support Team, Trial Moderator and Moderation Division, updates the post and does not DM', async () => {
  const harness = makeHarness();
  const { manager, guild, dmUsers, applicantMember, roleAddCalls } = harness;
  const { message } = await submitFullApplication(harness);

  const result = await manager.decideReview({
    guild,
    messageId: message.id,
    decision: 'accepted',
    reviewerId: '900',
  });
  assert.equal(result.ok, true);
  assert.equal(result.edited, true);
  assert.equal(result.dmSent, null);
  assert.equal(result.review.status, 'accepted');
  assert.equal(result.review.decidedBy, '900');
  assert.equal(result.review.decidedAt, harness.clock.now);

  // Staff Team🛡️ (203), Support Team (204), Trial Moderator 🛡️ (201), Moderation Division (202).
  assert.equal(result.addedRoles, 4);
  assert.deepEqual(
    result.grantedRoles.map((role) => role.id).sort(),
    ['201', '202', '203', '204'],
  );
  assert.equal(roleAddCalls.length, 1);
  assert.equal(roleAddCalls[0].memberId, '42');
  assert.deepEqual(roleAddCalls[0].ids.slice().sort(), ['201', '202', '203', '204']);
  assert.match(roleAddCalls[0].reason, /Staff application accepted/);
  for (const roleId of ['201', '202', '203', '204']) {
    assert.equal(applicantMember.roleSet.has(roleId), true);
  }

  assert.equal(message.edits.length, 1);
  const edit = message.edits[0];
  assert.deepEqual(edit.components, []);
  assert.deepEqual(edit.allowedMentions, { parse: [] });
  const text = JSON.stringify(edit.embeds);
  assert.match(text, /Accepted/);
  assert.match(text, /<@900>/);
  assert.equal(edit.embeds[edit.embeds.length - 1].fields.slice(-1)[0].name, 'Review');
  assert.equal(dmUsers.has('42'), false);

  const again = await manager.decideReview({
    guild,
    messageId: message.id,
    decision: 'denied',
    reviewerId: '901',
  });
  assert.equal(again.ok, false);
  assert.match(again.error, /already accepted by <@900>/);
});

test('deny updates the post and DMs the applicant with the optional reason', async () => {
  const harness = makeHarness();
  const { manager, guild, dmUsers, applicantMember } = harness;
  const { message } = await submitFullApplication(harness);

  const result = await manager.decideReview({
    guild,
    messageId: message.id,
    decision: 'denied',
    reviewerId: '900',
    reason: 'Not enough detail in your answers',
  });
  assert.equal(result.ok, true);
  assert.equal(result.edited, true);
  assert.equal(result.dmSent, true);
  assert.equal(result.review.status, 'denied');
  assert.equal(result.review.reason, 'Not enough detail in your answers');
  assert.deepEqual(message.components, []);
  // Denying never gives staff roles.
  assert.equal(applicantMember.roles.addCalls.length, 0);
  assert.equal(applicantMember.roleSet.size, 0);
  assert.deepEqual(result.grantedRoles, []);

  const text = JSON.stringify(message.edits[0].embeds);
  assert.match(text, /Denied/);
  assert.match(text, /<@900>/);
  assert.match(text, /Not enough detail in your answers/);

  assert.equal(dmUsers.has('42'), true);
  const dms = dmUsers.get('42').dms;
  assert.equal(dms.length, 1);
  const dmText = dms[0].embeds[0].description;
  assert.equal(dms[0].embeds[0].title, '📋 Staff Application Update');
  assert.match(dmText, /was \*\*denied\*\*/);
  assert.match(dmText, /Test Guild/);
  assert.match(dmText, /Not enough detail in your answers/);
  assert.deepEqual(dms[0].allowedMentions, { parse: [] });

  const again = await manager.decideReview({
    guild,
    messageId: message.id,
    decision: 'accepted',
    reviewerId: '901',
  });
  assert.equal(again.ok, false);
  assert.match(again.error, /already denied by <@900>/);
  assert.equal(dmUsers.get('42').dms.length, 1);
});

test('deny still records the decision when the applicant has DMs closed', async () => {
  const harness = makeHarness();
  const { manager, guild, client } = harness;
  const { message } = await submitFullApplication(harness);
  client.dmFail = true;

  const result = await manager.decideReview({
    guild,
    messageId: message.id,
    decision: 'denied',
    reviewerId: '900',
  });
  assert.equal(result.ok, true);
  assert.equal(result.dmSent, false);
  assert.match(result.dmError, /Cannot send messages/);
  assert.equal(result.review.status, 'denied');
  assert.deepEqual(message.components, []);
  assert.match(JSON.stringify(message.edits[0].embeds), /Denied/);
});

test('decideReview rejects untracked applications and unknown decisions', async () => {
  const { manager, guild } = makeHarness();
  const missing = await manager.decideReview({
    guild,
    messageId: '123456',
    decision: 'accepted',
    reviewerId: '900',
  });
  assert.equal(missing.ok, false);
  assert.match(missing.error, /not tracked anymore/);

  const bad = await manager.decideReview({
    guild,
    messageId: '123456',
    decision: 'maybe',
    reviewerId: '900',
  });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /Unknown review decision/);
});

test('buildReviewedEmbeds appends to a free field slot and never mutates the input', () => {
  const base = buildApplicationEmbeds(
    {
      userId: '42',
      userTag: 'lostinher#0001',
      answers: [TEXT_ANSWERS[0], TEXT_ANSWERS[1], SELECT_ANSWER, ...REST_ANSWERS],
    },
    new Date('2027-01-01T00:00:00Z'),
  );
  const before = JSON.stringify(base);
  const reviewed = buildReviewedEmbeds(base, {
    status: 'denied',
    decidedBy: '900',
    decidedAt: Date.parse('2027-01-01T01:00:00Z'),
    reason: 'x'.repeat(1200),
  });
  assert.equal(JSON.stringify(base), before);
  const field = reviewed[0].fields.slice(-1)[0];
  assert.equal(field.name, 'Review');
  assert.equal(field.value.length <= 1024, true);
  assert.match(field.value, /Denied/);

  const full = Array.from({ length: 25 }, (_, i) => ({ name: `f${i}`, value: 'v' }));
  const fallback = buildReviewedEmbeds([{ title: 'Full', fields: full }], {
    status: 'accepted',
    decidedBy: '900',
    decidedAt: 1,
  });
  assert.equal(fallback[0].fields.length, 25);
  assert.match(fallback[0].footer.text, /Accepted/);

  const empty = buildReviewedEmbeds([], {
    status: 'accepted',
    decidedBy: '900',
    decidedAt: 1,
  });
  assert.equal(empty[0].fields[0].name, 'Review');
});

test('buildDeniedDm includes the reason only when provided', () => {
  const withReason = buildDeniedDm({ guildName: 'TRP', reason: 'Spam answers' });
  assert.match(withReason.embeds[0].description, /\*\*TRP\*\* was \*\*denied\*\*/);
  assert.match(withReason.embeds[0].description, /\*\*Reason:\*\* Spam answers/);
  const noReason = buildDeniedDm({ guildName: 'TRP', reason: '   ' });
  assert.equal(/\*\*Reason:\*\*/.test(noReason.embeds[0].description), false);
  assert.deepEqual(noReason.allowedMentions, { parse: [] });
});

test('pending review state persists across manager restarts', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eh-reviews-'));
  try {
    const first = makeHarness({ dataDir });
    const { message } = await submitFullApplication(first);
    assert.ok(message);

    const second = makeHarness({ dataDir });
    const review = second.manager.getReview(message.id);
    assert.ok(review);
    assert.equal(review.status, 'pending');
    assert.equal(review.userId, '42');
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('isCooldownExempt matches lostinher / quinn.js by username, display name, tag or id', () => {
  assert.equal(isCooldownExempt(APPLICANT), true);
  assert.equal(isCooldownExempt({ id: '1', username: 'quinn.js' }), true);
  assert.equal(isCooldownExempt({ id: '1', username: 'QuinnJS' }), true);
  assert.equal(isCooldownExempt({ id: '1', username: 'other', displayName: 'quinn.js' }), true);
  assert.equal(isCooldownExempt({ id: '1', username: 'quinn' }), false);
  assert.equal(isCooldownExempt({ id: '1', username: 'lostinher' }), true);
  assert.equal(isCooldownExempt({ id: '1', username: 'LostInHer' }), true);
  assert.equal(isCooldownExempt({ id: '1', username: 'other', displayName: 'Lost In Her' }), true);
  assert.equal(isCooldownExempt({ id: '1', username: 'other', tag: 'lostinher' }), true);
  assert.equal(isCooldownExempt({ id: '1', username: 'other' }, ['1']), true);
  assert.equal(isCooldownExempt({ id: '2', username: 'someoneelse' }), false);
  assert.equal(isCooldownExempt(null), false);
  assert.equal(
    isCooldownExempt({ id: '3', username: 'extra' }, [...DEFAULT_COOLDOWN_BYPASS, 'extra']),
    true,
  );
});

test('cooldown is off by default so members can reapply immediately', async () => {
  const harness = makeHarness({ cooldownMs: 0 });
  const { manager, guild } = harness;

  await submitFullApplication(harness, APPLICANT);
  assert.equal(manager.getCooldownRemaining('111', '42'), 0);

  const again = await manager.startApplication(guild, APPLICANT);
  assert.equal(again.ok, true);

  const other = { id: '77', username: 'RegularUser', tag: 'regular#0001' };
  await submitFullApplication(harness, other);
  assert.equal(manager.getCooldownRemaining('111', '77'), 0);
  const otherAgain = await manager.startApplication(guild, other);
  assert.equal(otherAgain.ok, true);
});

test('saved cooldowns are ignored when cooldowns are disabled', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eh-app-'));
  try {
    const future = Date.parse('2027-01-01T00:00:00.000Z') + 24 * 60 * 60 * 1000;
    fs.writeFileSync(
      path.join(dataDir, 'applications.json'),
      JSON.stringify({ open: {}, cooldowns: { '111:42': future }, reviews: {} }),
    );
    const harness = makeHarness({ dataDir, cooldownMs: 0 });
    const { manager, guild } = harness;
    assert.equal(manager.getCooldownRemaining('111', '42'), 0);
    const result = await manager.startApplication(guild, APPLICANT);
    assert.equal(result.ok, true);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('lostinher can reapply immediately after submitting while others keep the cooldown', async () => {
  const harness = makeHarness({ cooldownBypass: DEFAULT_COOLDOWN_BYPASS });
  const { manager, guild } = harness;

  await submitFullApplication(harness, APPLICANT);
  assert.equal(manager.getCooldownRemaining('111', '42'), 24 * 60 * 60 * 1000);
  const again = await manager.startApplication(guild, APPLICANT);
  assert.equal(again.ok, true);
  assert.match(again.channel.name, /^staff-app-lost-in-her/);
  assert.equal(manager.getOpenForUser('111', '42').channelId, again.channel.id);

  const other = { id: '77', username: 'RegularUser', tag: 'regular#0001' };
  await submitFullApplication(harness, other);
  const blocked = await manager.startApplication(guild, other);
  assert.equal(blocked.ok, false);
  assert.match(blocked.error, /You can apply again in 1d 0h/);
});

test('custom cooldown bypass matches a user id', async () => {
  const harness = makeHarness({ cooldownBypass: ['42'] });
  const { manager, guild } = harness;
  await submitFullApplication(harness, APPLICANT);
  const again = await manager.startApplication(guild, APPLICANT);
  assert.equal(again.ok, true);
});

test('accept only adds the accept roles the applicant does not already have', async () => {
  const harness = makeHarness();
  const { manager, guild, roleAddCalls, applicantMember } = harness;
  const { message } = await submitFullApplication(harness);
  applicantMember.roleSet.add('201'); // already a Trial Moderator

  const result = await manager.decideReview({
    guild,
    messageId: message.id,
    decision: 'accepted',
    reviewerId: '900',
  });
  assert.equal(result.ok, true);
  assert.equal(result.addedRoles, 3);
  assert.deepEqual(roleAddCalls[0].ids.slice().sort(), ['202', '203', '204']);
  assert.equal(roleAddCalls[0].ids.includes('201'), false);
});

test('accept fails without recording when an accept role is missing, and works after it is restored', async () => {
  const harness = makeHarness();
  const { manager, guild, roleCache, roleAddCalls } = harness;
  const { message } = await submitFullApplication(harness);
  const staffRole = roleCache.get('203');
  roleCache.delete('203');

  const failed = await manager.decideReview({
    guild,
    messageId: message.id,
    decision: 'accepted',
    reviewerId: '900',
  });
  assert.equal(failed.ok, false);
  assert.match(failed.error, /Staff Team/);
  assert.equal(manager.getReview(message.id).status, 'pending');
  assert.equal(message.edits.length, 0);
  assert.equal(roleAddCalls.length, 0);

  roleCache.set('203', staffRole);
  const ok = await manager.decideReview({
    guild,
    messageId: message.id,
    decision: 'accepted',
    reviewerId: '900',
  });
  assert.equal(ok.ok, true);
  assert.equal(manager.getReview(message.id).status, 'accepted');
});

test('accept fails without recording when the applicant left or role assignment is rejected', async () => {
  const left = makeHarness();
  await submitFullApplication(left);
  left.memberCache.delete('42');
  const messageId = left.manager.getReview([...left.log.messageStore.keys()][0])?.messageId;
  const leftResult = await left.manager.decideReview({
    guild: left.guild,
    messageId,
    decision: 'accepted',
    reviewerId: '900',
  });
  assert.equal(leftResult.ok, false);
  assert.match(leftResult.error, /no longer in the server/);
  assert.equal(left.manager.getReview(messageId).status, 'pending');

  const rejected = makeHarness();
  await submitFullApplication(rejected);
  const rid = [...rejected.log.messageStore.keys()][0];
  rejected.applicantMember.roles.add = async () => {
    throw new Error('Missing Permissions');
  };
  const rejectedResult = await rejected.manager.decideReview({
    guild: rejected.guild,
    messageId: rid,
    decision: 'accepted',
    reviewerId: '900',
  });
  assert.equal(rejectedResult.ok, false);
  assert.match(rejectedResult.error, /Missing Permissions/);
  assert.equal(rejected.manager.getReview(rid).status, 'pending');
});
