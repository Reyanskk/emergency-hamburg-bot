'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { PermissionFlagsBits, MessageFlags } = require('discord.js');

const {
  INFRACTION_LADDER,
  resolveInfractionRoles,
  computeInfractionChange,
  canManageInfractions,
  matchesInfractionEntry,
  buildInfractionCommands,
  handleInfractCommand,
} = require('../infractions');

function role(id, name, position, extra = {}) {
  return { id, name, position, managed: false, ...extra };
}

function makeGuild({ members = [], roles: extraRoles = [] } = {}) {
  const baseRoles = [
    role('r-everyone', '@everyone', 0),
    role('r-bot', 'TRP | Bots', 83),
    role('r-w1', 'Warning 1', 14),
    role('r-w2', 'Warning 2', 13),
    role('r-w3', 'Warning 3', 12),
    role('r-s1', 'Strike 1', 11),
    role('r-s2', 'Strike 2', 10),
    role('r-s3', 'Strike 3', 9),
    role('r-founder', 'Founder', 87),
    role('r-cofounder', 'Co Founder', 86),
    role('r-highrank', 'High Rank', 67),
    role('r-headstaff', 'Head Of Staff', 71),
    role('r-member', 'Verified Member', 44),
    role('r-low', 'Member', 5),
    ...extraRoles,
  ];
  const roleMap = new Map(baseRoles.map((entry) => [entry.id, entry]));
  const memberMap = new Map();
  const bot = makeMember('bot', ['r-bot'], {
    roleMap,
    permissions: [PermissionFlagsBits.ManageRoles],
  });
  memberMap.set('bot', bot);

  function makeMember(id, roleIds, opts = {}) {
    const cache = new Map(roleIds.map((rid) => [rid, roleMap.get(rid) || { id: rid, name: rid, position: 0 }]));
    const calls = { add: [], remove: [] };
    const permissions = new Set(opts.permissions || []);
    let highest = { position: Math.max(0, ...roleIds.map((rid) => roleMap.get(rid)?.position || 0)) };
    const member = {
      id,
      tag: opts.tag || `user-${id}#0001`,
      user: { id, tag: opts.tag || `user-${id}#0001` },
      calls,
      permissions: { has: (flag) => permissions.has(flag) },
      roles: {
        cache,
        get highest() {
          return highest;
        },
        async add(ids, reason) {
          calls.add.push({ ids: [...ids], reason });
          for (const rid of ids) cache.set(rid, roleMap.get(rid));
          highest = { position: Math.max(0, ...[...cache.keys()].map((rid) => roleMap.get(rid)?.position || 0)) };
        },
        async remove(ids, reason) {
          calls.remove.push({ ids: [...ids], reason });
          for (const rid of ids) cache.delete(rid);
          highest = { position: Math.max(0, ...[...cache.keys()].map((rid) => roleMap.get(rid)?.position || 0)) };
        },
      },
    };
    memberMap.set(id, member);
    return member;
  }

  for (const spec of members) {
    makeMember(spec.id, spec.roles || [], spec);
  }

  const guild = {
    id: 'guild-1',
    ownerId: 'owner',
    roles: { cache: roleMap },
    members: {
      cache: memberMap,
      me: null,
      fetch: async (id) => memberMap.get(id) || null,
    },
  };
  guild.members.me = bot;
  return { guild, makeMember, roleMap };
}

function makeInteraction(guild, { actorId = 'actor', target, chosenKey = null, reason = '', actor } = {}) {
  const calls = { defer: [], edits: [], replies: [] };
  return {
    commandName: 'infract',
    guild,
    user: { id: actorId, tag: `actor-${actorId}#0001`, username: `actor-${actorId}` },
    member: actor,
    options: {
      getUser: (name) => (name === 'user' ? target : null),
      getString: (name) => {
        if (name === 'type') return chosenKey;
        if (name === 'reason') return reason;
        return null;
      },
    },
    calls,
    async reply(payload) {
      calls.replies.push(payload);
    },
    async deferReply(options) {
      calls.defer.push(options || {});
    },
    async editReply(payload) {
      calls.edits.push(payload);
    },
  };
}

test('/infract command exposes user, type and reason options with the full ladder', () => {
  const commands = buildInfractionCommands();
  assert.equal(commands.length, 1);
  const command = commands[0];
  assert.equal(command.name, 'infract');
  const byName = Object.fromEntries(command.options.map((option) => [option.name, option]));
  assert.equal(byName.user.required, true);
  assert.equal(byName.reason.max_length, 300);
  assert.deepEqual(
    byName.type.choices.map((choice) => choice.value),
    ['warning1', 'warning2', 'warning3', 'strike1', 'strike2', 'strike3'],
  );
  assert.deepEqual(
    byName.type.choices.map((choice) => choice.name),
    ['Warning 1', 'Warning 2', 'Warning 3', 'Strike 1', 'Strike 2', 'Strike 3'],
  );
});

test('resolveInfractionRoles finds the existing server roles by name', () => {
  const { guild } = makeGuild();
  const resolved = resolveInfractionRoles(guild, []);
  assert.deepEqual(
    resolved.map((entry) => entry.roleId),
    ['r-w1', 'r-w2', 'r-w3', 'r-s1', 'r-s2', 'r-s3'],
  );
  assert.deepEqual(resolved.map((entry) => entry.source), Array(6).fill('name'));
});

test('resolveInfractionRoles understands renamed, emoji and short-form infraction roles', () => {
  const { guild } = makeGuild({
    roles: [
      role('n-w1', '🚩 Warning 1', 20),
      role('n-w2', 'Warn 2', 21),
      role('n-w3', 'W3', 22),
      role('n-s1', 'Strike - 1', 23),
      role('n-s2', 'Strike Two', 24),
      role('n-s3', 'S3', 25),
    ],
  });
  // Remove the default ladder roles so only the new names can match.
  for (const id of ['r-w1', 'r-w2', 'r-w3', 'r-s1', 'r-s2', 'r-s3']) {
    guild.roles.cache.delete(id);
  }
  const resolved = resolveInfractionRoles(guild, []);
  assert.deepEqual(
    resolved.map((entry) => entry.roleId),
    ['n-w1', 'n-w2', 'n-w3', 'n-s1', 'n-s2', 'n-s3'],
  );
});

test('resolveInfractionRoles prefers exact names, ignores managed roles, and accepts explicit role IDs', () => {
  const { guild } = makeGuild({
    roles: [
      role('m-w1', 'Warning 1', 99, { managed: true }),
      role('new-w1', '🆕 Warning 1', 30),
    ],
  });
  const byName = resolveInfractionRoles(guild, []);
  assert.equal(byName[0].roleId, 'r-w1');

  const renamed = resolveInfractionRoles(guild, [
    'new-w1',
    'r-w2',
    'r-w3',
    'r-s1',
    'r-s2',
    'r-s3',
  ]);
  assert.equal(renamed[0].roleId, 'new-w1');
  assert.equal(renamed[0].source, 'id');
});

test('resolveInfractionRoles reports missing roles', () => {
  const { guild } = makeGuild();
  guild.roles.cache.delete('r-w2');
  guild.roles.cache.delete('r-s3');
  const resolved = resolveInfractionRoles(guild, []);
  assert.equal(resolved[1].roleId, null);
  assert.equal(resolved[5].roleId, null);
  assert.equal(resolved[0].roleId, 'r-w1');
});

test('matchesInfractionEntry does not confuse levels or unrelated roles', () => {
  const w1 = INFRACTION_LADDER[0];
  const s2 = INFRACTION_LADDER[4];
  assert.equal(matchesInfractionEntry('Warning 1', w1), true);
  assert.equal(matchesInfractionEntry('Warning 10', w1), false);
  assert.equal(matchesInfractionEntry('Strike 2', s2), true);
  assert.equal(matchesInfractionEntry('Warning 2', s2), false);
  assert.equal(matchesInfractionEntry('Verified Member', w1), false);
});

test('computeInfractionChange gives the next role, swaps previous ones, and stops at Strike 3', () => {
  const { guild } = makeGuild();
  const resolved = resolveInfractionRoles(guild, []);

  const first = computeInfractionChange(resolved, [], null);
  assert.equal(first.ok, true);
  assert.equal(first.target.key, 'warning1');
  assert.deepEqual(first.addRoleIds, ['r-w1']);
  assert.deepEqual(first.removeRoleIds, []);

  const next = computeInfractionChange(resolved, ['r-w2'], null);
  assert.equal(next.target.key, 'warning3');
  assert.deepEqual(next.addRoleIds, ['r-w3']);
  assert.deepEqual(next.removeRoleIds, ['r-w2']);

  const max = computeInfractionChange(resolved, ['r-s3'], null);
  assert.equal(max.ok, false);
  assert.equal(max.code, 'max_infractions');
  assert.equal(max.current.key, 'strike3');

  const chosen = computeInfractionChange(resolved, ['r-w1', 'r-s3'], 'strike2');
  assert.equal(chosen.ok, true);
  assert.equal(chosen.target.key, 'strike2');
  assert.deepEqual(chosen.addRoleIds, ['r-s2']);
  assert.deepEqual(chosen.removeRoleIds, ['r-w1', 'r-s3']);

  const same = computeInfractionChange(resolved, ['r-w2'], 'warning2');
  assert.equal(same.ok, false);
  assert.equal(same.code, 'no_change');
});

test('canManageInfractions allows Manage Roles, Founder and High Rank, not regular members', () => {
  const { guild, makeMember } = makeGuild();
  const founder = makeMember('founder', ['r-founder']);
  const cofounder = makeMember('cofounder', ['r-cofounder']);
  const highRank = makeMember('highrank', ['r-highrank']);
  const headStaff = makeMember('headstaff', ['r-headstaff']);
  const managerPerm = makeMember('perm', ['r-member'], {
    permissions: [PermissionFlagsBits.ManageRoles],
  });
  const regular = makeMember('regular', ['r-member']);
  const owner = makeMember('owner', ['r-member']);

  assert.equal(canManageInfractions(founder, guild), true);
  assert.equal(canManageInfractions(cofounder, guild), true);
  assert.equal(canManageInfractions(highRank, guild), true);
  assert.equal(canManageInfractions(headStaff, guild), true);
  assert.equal(canManageInfractions(managerPerm, guild), true);
  assert.equal(canManageInfractions(owner, guild), true);
  assert.equal(canManageInfractions(regular, guild), false);
});

test('/infract gives the next infraction privately with an embed and audit reason', async () => {
  const { guild, makeMember } = makeGuild({
    members: [
      { id: 'actor', roles: ['r-highrank'] },
      { id: 'target', roles: ['r-member'] },
    ],
  });
  const actor = makeMember('actor', ['r-highrank']);
  const target = makeMember('target', ['r-member']);
  const interaction = makeInteraction(guild, {
    target: { id: 'target', tag: 'target#0001' },
    reason: 'Broke rule 4',
    actor,
  });

  await handleInfractCommand(interaction, { client: { user: { id: 'bot' } }, roleIds: [] });

  assert.deepEqual(interaction.calls.defer, [{ flags: MessageFlags.Ephemeral }]);
  assert.equal(interaction.calls.edits.length, 1);
  const embed = interaction.calls.edits[0].embeds[0];
  assert.equal(embed.title, '🚩 Infraction applied');
  assert.match(embed.description, /<@target> was given <@&r-w1>/);
  assert.equal(embed.fields[0].value, 'None');
  assert.equal(embed.fields[1].value, '<@&r-w1>');
  assert.equal(embed.fields[2].value, 'Broke rule 4');
  assert.match(embed.footer.text, /actor-actor#0001/);

  assert.deepEqual(target.calls.add.map((call) => call.ids), [['r-w1']]);
  assert.match(target.calls.add[0].reason, /^Broke rule 4 \(by actor-actor#0001\)$/);
  assert.deepEqual(target.calls.remove, []);
});

test('/infract advances Warning 1 -> Warning 2 and swaps the role', async () => {
  const { guild, makeMember } = makeGuild({
    members: [
      { id: 'actor', roles: ['r-founder'] },
      { id: 'target', roles: ['r-member', 'r-w1'] },
    ],
  });
  const actor = makeMember('actor', ['r-founder']);
  const target = makeMember('target', ['r-member', 'r-w1']);
  const interaction = makeInteraction(guild, {
    target: { id: 'target', tag: 'target#0001' },
    actor,
  });

  await handleInfractCommand(interaction, { client: { user: { id: 'bot' } }, roleIds: [] });

  const embed = interaction.calls.edits[0].embeds[0];
  assert.match(embed.description, /was given <@&r-w2>/);
  assert.equal(embed.fields[0].value, '<@&r-w1>');
  assert.equal(embed.fields[1].value, '<@&r-w2>');
  assert.deepEqual(target.calls.add.map((call) => call.ids), [['r-w2']]);
  assert.deepEqual(target.calls.remove.map((call) => call.ids), [['r-w1']]);
});

test('/infract can give a chosen type and removes every other infraction role', async () => {
  const { guild, makeMember } = makeGuild({
    members: [
      { id: 'actor', roles: ['r-founder'] },
      { id: 'target', roles: ['r-member', 'r-w1'] },
    ],
  });
  const actor = makeMember('actor', ['r-founder']);
  const target = makeMember('target', ['r-member', 'r-w1']);
  const interaction = makeInteraction(guild, {
    target: { id: 'target', tag: 'target#0001' },
    chosenKey: 'strike2',
    actor,
  });

  await handleInfractCommand(interaction, { client: { user: { id: 'bot' } }, roleIds: [] });

  assert.deepEqual(target.calls.add.map((call) => call.ids), [['r-s2']]);
  assert.deepEqual(target.calls.remove.map((call) => call.ids), [['r-w1']]);
});

test('/infract tells staff when the member already has Strike 3', async () => {
  const { guild, makeMember } = makeGuild({
    members: [
      { id: 'actor', roles: ['r-founder'] },
      { id: 'target', roles: ['r-member', 'r-s3'] },
    ],
  });
  const actor = makeMember('actor', ['r-founder']);
  const target = makeMember('target', ['r-member', 'r-s3']);
  const interaction = makeInteraction(guild, {
    target: { id: 'target', tag: 'target#0001' },
    actor,
  });

  await handleInfractCommand(interaction, { client: { user: { id: 'bot' } }, roleIds: [] });

  assert.match(interaction.calls.edits[0].embeds[0].description, /already has the highest infraction \(<@&r-s3>\)/i);
  assert.deepEqual(target.calls.add, []);
  assert.deepEqual(target.calls.remove, []);
});

test('/infract refuses staff without permission and does not change roles', async () => {
  const { guild, makeMember } = makeGuild({
    members: [
      { id: 'actor', roles: ['r-member'] },
      { id: 'target', roles: ['r-member'] },
    ],
  });
  const actor = makeMember('actor', ['r-member']);
  const target = makeMember('target', ['r-member']);
  const interaction = makeInteraction(guild, {
    target: { id: 'target', tag: 'target#0001' },
    actor,
  });

  await handleInfractCommand(interaction, { client: { user: { id: 'bot' } }, roleIds: [] });

  assert.match(interaction.calls.edits[0].embeds[0].description, /You cannot infract members/);
  assert.deepEqual(target.calls.add, []);
  assert.deepEqual(target.calls.remove, []);
});

test('/infract respects hierarchy, self, bot and server owner protections', async () => {
  const { guild, makeMember } = makeGuild({
    members: [
      { id: 'actor', roles: ['r-highrank'] },
      { id: 'target', roles: ['r-founder'] },
      { id: 'target2', roles: ['r-member'] },
      { id: 'owner', roles: ['r-member'] },
    ],
  });
  const actor = makeMember('actor', ['r-highrank']);

  const higher = makeInteraction(guild, {
    target: { id: 'target', tag: 'target#0001' },
    actor,
  });
  await handleInfractCommand(higher, { client: { user: { id: 'bot' } }, roleIds: [] });
  assert.match(higher.calls.edits[0].embeds[0].description, /equal or higher role/);

  const self = makeInteraction(guild, {
    target: { id: 'actor', tag: 'actor#0001' },
    actor,
  });
  await handleInfractCommand(self, { client: { user: { id: 'bot' } }, roleIds: [] });
  assert.match(self.calls.edits[0].embeds[0].description, /cannot infract yourself/);

  const bot = makeInteraction(guild, {
    target: { id: 'bot', tag: 'bot#0001' },
    actor,
  });
  await handleInfractCommand(bot, { client: { user: { id: 'bot' } }, roleIds: [] });
  assert.match(bot.calls.edits[0].embeds[0].description, /cannot infract myself/);

  const target2 = makeMember('target2', ['r-member']);
  const serverOwner = makeInteraction(guild, {
    actorId: 'owner',
    target: { id: 'target2', tag: 'target2#0001' },
  });
  await handleInfractCommand(serverOwner, { client: { user: { id: 'bot' } }, roleIds: [] });
  assert.match(serverOwner.calls.edits[0].embeds[0].description, /was given <@&r-w1>/);
  assert.deepEqual(target2.calls.add.map((call) => call.ids), [['r-w1']]);

  const ownerTarget = makeInteraction(guild, {
    actorId: 'actor',
    target: { id: 'owner', tag: 'owner#0001' },
    actor,
  });
  await handleInfractCommand(ownerTarget, { client: { user: { id: 'bot' } }, roleIds: [] });
  assert.match(ownerTarget.calls.edits[0].embeds[0].description, /server owner cannot be given an infraction/);
});

test('/infract explains when a required infraction role is missing', async () => {
  const { guild, makeMember } = makeGuild({
    members: [
      { id: 'actor', roles: ['r-founder'] },
      { id: 'target', roles: ['r-member', 'r-w1', 'r-w2'] },
    ],
  });
  const actor = makeMember('actor', ['r-founder']);
  const target = makeMember('target', ['r-member', 'r-w1', 'r-w2']);
  guild.roles.cache.delete('r-w3');
  const interaction = makeInteraction(guild, {
    target: { id: 'target', tag: 'target#0001' },
    actor,
  });

  await handleInfractCommand(interaction, { client: { user: { id: 'bot' } }, roleIds: [] });

  assert.match(interaction.calls.edits[0].embeds[0].description, /The role for \*\*Warning 3\*\* does not exist/);
  assert.deepEqual(target.calls.add, []);
});

test('/infract blocks when the bot is missing Manage Roles', async () => {
  const { guild, makeMember } = makeGuild({
    members: [
      { id: 'actor', roles: ['r-founder'] },
      { id: 'target', roles: ['r-member'] },
    ],
  });
  const actor = makeMember('actor', ['r-founder']);
  const target = makeMember('target', ['r-member']);
  guild.members.me.permissions = { has: () => false };
  const interaction = makeInteraction(guild, {
    target: { id: 'target', tag: 'target#0001' },
    actor,
  });

  await handleInfractCommand(interaction, { client: { user: { id: 'bot' } }, roleIds: [] });

  assert.match(interaction.calls.edits[0].embeds[0].description, /I need \*\*Manage Roles\*\*/);
  assert.deepEqual(target.calls.add, []);
});
