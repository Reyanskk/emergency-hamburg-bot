'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const config = require('../config');
const {
  PREFIX_SEPARATOR,
  MAX_NICKNAME_LENGTH,
  RANK_PREFIXES,
  EXTRA_PREFIX_RANKS,
  ORDERED_PREFIXES,
  allKnownPrefixes,
  prefixLabel,
  resolvePrefixRanks,
  memberRoleIds,
  prefixForMember,
  splitPrefixedNickname,
  buildPrefixedNickname,
  PrefixManager,
  createPrefixManager,
} = require('../prefixes');

function makeFakeGuild({ roles = [], botTop = 100 } = {}) {
  const roleCache = new Map();
  for (const [id, name, position] of roles) {
    roleCache.set(id, { id, name, position });
  }
  const everyone = { id: '1', name: '@everyone', position: 0 };
  roleCache.set('1', everyone);
  const members = new Map();
  const guild = {
    id: '111',
    ownerId: 'owner',
    roles: { everyone, cache: roleCache },
    members: {
      cache: members,
      me: { id: 'bot', roles: { highest: { position: botTop } } },
      fetch: async (id) => {
        if (!id) return members;
        const member = members.get(String(id));
        if (!member) throw new Error('Unknown Member');
        return member;
      },
    },
  };
  guild.addMember = ({ id, username = 'user', nickname = null, roles: held = [], bot = false, topPosition = 10, manageable = true, failSet = false }) => {
    const owned = new Map(held.map((roleId) => [String(roleId), true]));
    const member = {
      id: String(id),
      nickname,
      guild,
      manageable,
      setCalls: [],
      user: { id: String(id), username, tag: `${username}#0001`, bot },
      roles: {
        cache: {
          get size() {
            return owned.size;
          },
          has: (roleId) => owned.has(String(roleId)),
          keys: () => owned.keys(),
          values: () => owned.values(),
        },
        highest: { position: topPosition },
      },
      async setNickname(nick) {
        if (failSet) throw new Error('Missing Permissions');
        member.setCalls.push(nick);
        member.nickname = nick;
        return member;
      },
    };
    members.set(member.id, member);
    return member;
  };
  return guild;
}

const CHAIN_IDS = Object.fromEntries(
  config.rankChain.map((rank, index) => [rank.key, String(200 + index)]),
);

function fullHierarchyRoles() {
  const roles = [
    ['101', 'Founder👑', 73],
    ['102', '♛Co-Founder', 71],
  ];
  for (const [index, rank] of config.rankChain.entries()) {
    roles.push([CHAIN_IDS[rank.key], rank.name, 70 - index]);
  }
  return roles;
}

test('every rank in the hierarchy has a short prefix; HOS, SSV, SV and MOD are used', () => {
  for (const rank of config.rankChain) {
    assert.ok(RANK_PREFIXES[rank.key], `missing prefix for ${rank.key}`);
  }
  assert.equal(RANK_PREFIXES.headOfStaff, 'HOS');
  assert.equal(RANK_PREFIXES.manager, 'MGR');
  assert.equal(RANK_PREFIXES.seniorSupervisor, 'SSV');
  assert.equal(RANK_PREFIXES.supervisor, 'SV');
  assert.equal(RANK_PREFIXES.headAdministrator, 'HADM');
  assert.equal(RANK_PREFIXES.moderator, 'MOD');
  assert.equal(RANK_PREFIXES.juniorModerator, 'JMOD');
  assert.equal(RANK_PREFIXES.trialModerator, 'TMOD');
  assert.equal(EXTRA_PREFIX_RANKS.find((e) => e.key === 'founder').prefix, 'FND');
  assert.equal(EXTRA_PREFIX_RANKS.find((e) => e.key === 'coFounder').prefix, 'CFD');
  assert.deepEqual(
    EXTRA_PREFIX_RANKS.map((entry) => entry.prefix),
    ['FND', 'CFD'],
  );
  assert.equal(ORDERED_PREFIXES.length, config.rankChain.length + 2);
  assert.equal(new Set(ORDERED_PREFIXES).size, ORDERED_PREFIXES.length);
  assert.equal(allKnownPrefixes().includes('SV'), true);
  assert.equal(allKnownPrefixes().includes('SSV'), true);
  assert.equal(allKnownPrefixes().includes('HOS'), true);
  assert.equal(prefixLabel('SV'), `SV${PREFIX_SEPARATOR}`);
});

test('splitPrefixedNickname reads known prefixes and leaves other names alone', () => {
  assert.deepEqual(splitPrefixedNickname('HADM | John'), {
    prefix: 'HADM',
    baseName: 'John',
  });
  assert.deepEqual(splitPrefixedNickname('sv| Alice'), {
    prefix: 'SV',
    baseName: 'Alice',
  });
  assert.deepEqual(splitPrefixedNickname('SSV | Bob | Jr'), {
    prefix: 'SSV',
    baseName: 'Bob | Jr',
  });
  assert.deepEqual(splitPrefixedNickname('John | Doe'), {
    prefix: null,
    baseName: 'John | Doe',
  });
  assert.deepEqual(splitPrefixedNickname('John'), { prefix: null, baseName: 'John' });
  assert.deepEqual(splitPrefixedNickname(''), { prefix: null, baseName: '' });
  assert.deepEqual(splitPrefixedNickname('FND | Quinn'), {
    prefix: 'FND',
    baseName: 'Quinn',
  });
});

test('buildPrefixedNickname respects the 32 character Discord limit', () => {
  assert.equal(buildPrefixedNickname('TMOD', 'John'), 'TMOD | John');
  assert.equal(buildPrefixedNickname('sv', ' Alice '), 'SV | Alice');
  assert.equal(buildPrefixedNickname('', 'JustName'), 'JustName');
  const long = buildPrefixedNickname('HADM', 'a'.repeat(60));
  assert.equal(long.length, MAX_NICKNAME_LENGTH);
  assert.equal(long, `HADM | ${'a'.repeat(MAX_NICKNAME_LENGTH - 7)}`);
  assert.equal(buildPrefixedNickname('LONGPREFIX', 'x'.repeat(40)).length <= 32, true);
});

test('resolvePrefixRanks finds the whole hierarchy including Founder and Co-Founder', () => {
  const guild = makeFakeGuild({ roles: fullHierarchyRoles() });
  const entries = resolvePrefixRanks(guild);
  assert.equal(entries.length, config.rankChain.length + 2);
  assert.equal(entries[0].prefix, 'FND');
  assert.equal(entries[0].role.name, 'Founder👑');
  assert.equal(entries[1].prefix, 'CFD');
  assert.equal(entries[1].role.name, '♛Co-Founder');
  assert.equal(entries[2].prefix, 'OWN');
  const sv = entries.find((entry) => entry.key === 'supervisor');
  assert.equal(sv.prefix, 'SV');
  const ssv = entries.find((entry) => entry.key === 'seniorSupervisor');
  assert.equal(ssv.prefix, 'SSV');
  const hos = entries.find((entry) => entry.key === 'headOfStaff');
  assert.equal(hos.prefix, 'HOS');
  const mod = entries.find((entry) => entry.key === 'moderator');
  assert.equal(mod.prefix, 'MOD');
  const memberIds = memberRoleIds({
    roles: { cache: new Map([[CHAIN_IDS.owner, {}], [CHAIN_IDS.coOwner, {}]]) },
  });
  assert.deepEqual(memberIds, [CHAIN_IDS.owner, CHAIN_IDS.coOwner]);
  const held = prefixForMember([CHAIN_IDS.owner], entries);
  assert.equal(held.prefix, 'OWN'); // Owner id 200
  const none = prefixForMember(['999'], entries);
  assert.equal(none, null);
});

test('syncMember applies the highest rank prefix and stores the base name', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eh-prefix-'));
  try {
    const guild = makeFakeGuild({ roles: fullHierarchyRoles() });
    const manager = createPrefixManager({ dataDir, quiet: true });
    const member = guild.addMember({ id: '42', username: 'john', nickname: null, roles: [CHAIN_IDS.trialModerator] }); // Trial Moderator
    const result = await manager.syncMember(guild, member);
    assert.equal(result.status, 'updated');
    assert.equal(result.to, 'TMOD | john');
    assert.equal(member.nickname, 'TMOD | john');
    assert.equal(manager.getRecord('111', '42').baseName, 'john');

    // Second run is a no-op.
    const again = await manager.syncMember(guild, member);
    assert.equal(again.status, 'unchanged');
    assert.equal(member.setCalls.length, 1);

    // Reloaded manager reads data/names.json.
    const reloaded = createPrefixManager({ dataDir, quiet: true });
    assert.equal(reloaded.getRecord('111', '42').baseName, 'john');
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('rank changes replace the prefix, strip it below the chain, and keep manual renames', async () => {
  const guild = makeFakeGuild({ roles: fullHierarchyRoles() });
  const manager = new PrefixManager({ quiet: true });
  const member = guild.addMember({ id: '42', username: 'john', nickname: null, roles: [] });

  // Start as Head Administrator (HADM), then move to Supervisor (SV).
  member.roles.cache = {
    has: (id) => [CHAIN_IDS.headAdministrator].includes(String(id)),
    keys: () => [CHAIN_IDS.headAdministrator].values(),
    get size() {
      return 1;
    },
  };
  await manager.syncMember(guild, member);
  assert.equal(member.nickname, 'HADM | john');

  // Self rename: bot keeps the new base and puts the prefix back.
  member.nickname = 'Johnny';
  await manager.syncMember(guild, member);
  assert.equal(member.nickname, 'HADM | Johnny');
  assert.equal(manager.getRecord('111', '42').baseName, 'Johnny');

  // Manual prefixed name (e.g. copied from another member).
  member.nickname = 'SV | Johnny';
  await manager.syncMember(guild, member);
  assert.equal(member.nickname, 'HADM | Johnny');

  // Demoted below the chain: prefix removed, base name restored.
  member.roles.cache = {
    has: () => false,
    keys: () => [][Symbol.iterator](),
    get size() {
      return 0;
    },
  };
  const stripped = await manager.syncMember(guild, member);
  assert.equal(stripped.status, 'updated');
  assert.equal(member.nickname, 'Johnny');
});

test('unmanageable members are skipped and failed renames reported', async () => {
  const guild = makeFakeGuild({ roles: fullHierarchyRoles(), botTop: 50 });
  const manager = new PrefixManager({ quiet: true });
  const bot = guild.addMember({ id: '1', username: 'bot', roles: [CHAIN_IDS.trialModerator], bot: true });
  assert.equal((await manager.syncMember(guild, bot)).status, 'skipped');

  const owner = guild.addMember({ id: 'owner', username: 'owner', roles: [CHAIN_IDS.trialModerator] });
  const ownerResult = await manager.syncMember(guild, owner);
  assert.equal(ownerResult.status, 'skipped');
  assert.match(ownerResult.reason, /owner/i);

  const higher = guild.addMember({ id: '43', username: 'high', roles: [CHAIN_IDS.trialModerator], topPosition: 60 });
  const higherResult = await manager.syncMember(guild, higher);
  assert.equal(higherResult.status, 'skipped');
  assert.match(higherResult.reason, /above/i);

  const failing = guild.addMember({ id: '44', username: 'fail', roles: [CHAIN_IDS.trialModerator], failSet: true });
  const failed = await manager.syncMember(guild, failing);
  assert.equal(failed.status, 'failed');
  assert.match(failed.error, /Missing Permissions/);
});

test('syncGuild updates ranked members, strips stale prefixes and skips bots', async () => {
  const guild = makeFakeGuild({ roles: fullHierarchyRoles() });
  const manager = new PrefixManager({ quiet: true });
  const mod = guild.addMember({ id: '42', username: 'mod', nickname: null, roles: [CHAIN_IDS.trialModerator] });
  const sup = guild.addMember({ id: '43', username: 'sup', nickname: 'OldName', roles: [CHAIN_IDS.supervisor] });
  const former = guild.addMember({ id: '44', username: 'former', nickname: 'TMOD | former', roles: [] });
  guild.addMember({ id: '1', username: 'bot', roles: [CHAIN_IDS.trialModerator], bot: true });

  const summary = await manager.syncGuild(guild, { reason: 'test' });
  assert.equal(summary.total, 3);
  assert.equal(summary.updated, 3);
  assert.equal(summary.failed, 0);
  assert.equal(mod.nickname, 'TMOD | mod');
  assert.equal(sup.nickname, 'SV | OldName');
  assert.equal(former.nickname, 'former');
  assert.equal(manager.getRecord('111', '44').prefix, '');
});

test('missing hierarchy roles are ignored gracefully', () => {
  const guild = makeFakeGuild({ roles: [['224', 'Trial Moderator 🛡️', 40]] });
  const entries = resolvePrefixRanks(guild);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].prefix, 'TMOD');
});
