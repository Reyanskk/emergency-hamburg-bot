'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const config = require('../config');
const ranks = require('../ranks');

const ROLE_NAMES = [
  ...config.rankChain.map((rank) => rank.name),
  config.tiers.ownership.roleName,
  config.tiers.highRank.roleName,
  config.tiers.administration.roleName,
  config.tiers.moderation.roleName,
  ...config.infractions.map((entry) => entry.name),
];

function makeGuild(names = ROLE_NAMES) {
  const list = names.map((name, index) => ({
    id: String(1000 + index),
    name,
    position: names.length - index,
  }));
  const cache = new Map(list.map((role) => [role.id, role]));
  return { id: 'guild-1', roles: { cache } };
}

function roleIdOf(state, name) {
  const wanted = ranks.normalizeRoleName(name);
  const found = state.chain.find((entry) => ranks.normalizeRoleName(entry.name) === wanted);
  return found ? found.roleId : null;
}

function tierRoleId(state, key) {
  return state.tiers[key].roleId;
}

function infractionId(state, key) {
  return state.infractions.find((entry) => entry.key === key).roleId;
}

test('role matching ignores emoji, spacing and punctuation', () => {
  assert.equal(ranks.normalizeRoleName('Co - Owner ♛'), 'coowner');
  assert.equal(ranks.normalizeRoleName('Co-Owner'), 'coowner');
  assert.equal(ranks.normalizeRoleName('Owner’s Assistant ♛ ♛'), 'ownersassistant');
  assert.equal(ranks.normalizeRoleName("Owner's Assistant"), 'ownersassistant');
  assert.equal(ranks.normalizeRoleName('Executive Director 🛡️'), 'executivedirector');
  assert.equal(ranks.normalizeRoleName('Warning 1'), 'warning1');

  const guild = makeGuild(['Co-Owner ♛', 'Owner’s Assistant', 'Executive Director 🛡️', 'Warning 1']);
  assert.equal(ranks.findRoleByName(guild, 'Co - Owner ♛').name, 'Co-Owner ♛');
  assert.equal(ranks.findRoleByName(guild, 'Owner’s Assistant ♛ ♛').name, 'Owner’s Assistant');
  assert.equal(ranks.findRoleByName(guild, 'Executive Director 🛡️').name, 'Executive Director 🛡️');
  assert.equal(ranks.findRoleByName(guild, 'Warning 1').name, 'Warning 1');
  assert.equal(ranks.findRoleByName(guild, 'Strike 3'), null);
});

test('resolveRole prefers the live configured name over a stale saved role ID', () => {
  const guild = makeGuild(['Senior Supervisor', 'Supervisor', 'Moderator']);
  const byName = (g, name) => [...g.roles.cache.values()].find((role) => role.name === name);
  const senior = byName(guild, 'Senior Supervisor');
  const supervisor = byName(guild, 'Supervisor');
  const moderator = byName(guild, 'Moderator');

  // A saved mapping from before the rank reorg can point at the wrong role.
  const staleMap = { supervisor: senior.id, seniorSupervisor: moderator.id };
  assert.equal(ranks.resolveRole(guild, 'supervisor', 'Supervisor', staleMap).id, supervisor.id);
  assert.equal(ranks.resolveRole(guild, 'seniorSupervisor', 'Senior Supervisor', staleMap).id, senior.id);

  // If the role was manually renamed (no live role matches the configured name),
  // the saved ID is still used.
  const renamed = makeGuild(['Senior Supervisor', 'Supreme Supervisor']);
  const supreme = [...renamed.roles.cache.values()].find((role) => role.name === 'Supreme Supervisor');
  assert.equal(
    ranks.resolveRole(renamed, 'supervisor', 'Supervisor', { supervisor: supreme.id }).id,
    supreme.id,
  );
});

test('live TRP roles resolve to the configured rank, team and acceptance roles', () => {
  const guild = makeGuild([
    'Founder',
    'Co Founder',
    'Owner',
    'Co Owner',
    'Owner’s Assistant',
    'Ownership',
    'Head Of Staff',
    'Manager',
    'Senior Supervisor',
    'Supervisor',
    'High Rank',
    'Head Administrator',
    'Lead Administrator',
    'Administrator',
    'Junior Administrator',
    'Administration Division',
    'Head Moderator',
    'Lead Moderator',
    'Moderator',
    'Junior Moderator',
    'Trial Moderator',
    'Moderation Division',
    'Support Team',
    'Staff Team',
    'SSU Ping',
    'Warning 1',
    'Warning 2',
    'Warning 3',
    'Strike 1',
    'Strike 2',
    'Strike 3',
  ]);

  const state = ranks.resolveGuildState(guild);
  assert.equal(state.chain.every((entry) => entry.roleId !== null), true);
  assert.equal(state.tiers.ownership.roleId !== null, true);
  assert.equal(state.tiers.highRank.roleId !== null, true);
  assert.equal(state.tiers.administration.roleId !== null, true);
  assert.equal(state.tiers.moderation.roleId !== null, true);
  assert.equal(state.infractions.every((entry) => entry.roleId !== null), true);

  assert.equal(ranks.findRoleByName(guild, config.applications.staffTeamRoleName).name, 'Staff Team');
  assert.equal(ranks.findRoleByName(guild, config.applications.supportTeamRoleName).name, 'Support Team');
  assert.equal(ranks.findRoleByName(guild, config.ssu.pingRoleName).name, 'SSU Ping');
  assert.equal(ranks.findRoleByName(guild, 'Trial Moderator 🛡️').name, 'Trial Moderator');
});

test('rank chain and infraction ladder follow the requested order', () => {
  assert.equal(config.rankChain.length, 16);
  assert.equal(config.rankChain[0].name, 'Owner');
  assert.equal(config.rankChain[config.rankChain.length - 1].name, 'Trial Moderator');
  assert.deepEqual(
    config.rankChain.slice(3, 7).map((entry) => entry.name),
    ['Head Of Staff', 'Manager', 'Senior Supervisor', 'Supervisor'],
  );
  assert.equal(config.tiers.ownership.roleName, 'Ownership');
  assert.equal(config.tiers.highRank.roleName, 'High Rank');
  assert.deepEqual(
    config.infractions.map((entry) => entry.name),
    ['Warning 1', 'Warning 2', 'Warning 3', 'Strike 1', 'Strike 2', 'Strike 3'],
  );
});

test('resolveGuildState links existing rank, division and infraction roles', () => {
  const guild = makeGuild();
  const state = ranks.resolveGuildState(guild);

  assert.equal(state.chain.every((entry) => entry.roleId), true);
  assert.equal(state.tiers.ownership.roleId !== null, true);
  assert.equal(state.tiers.highRank.roleId !== null, true);
  assert.equal(state.tiers.administration.roleId !== null, true);
  assert.equal(state.tiers.moderation.roleId !== null, true);
  assert.equal(state.infractions.every((entry) => entry.roleId), true);
});

test('promote from no rank starts at the lowest rank with the Moderation Division', () => {
  const state = ranks.resolveGuildState(makeGuild());
  const result = ranks.computeRankChange(state, [], 'promote');

  assert.equal(result.ok, true);
  assert.equal(result.currentRank, null);
  assert.equal(result.targetRank.name, 'Trial Moderator');
  assert.deepEqual(result.addRankRoleIds, [roleIdOf(state, 'Trial Moderator 🛡️')]);
  assert.deepEqual(result.addGroupRoleIds, [tierRoleId(state, 'moderation')]);
  assert.equal(result.removeRoleIds.length, 0);
});

test('promote moves one step up and keeps the matching division role', () => {
  const state = ranks.resolveGuildState(makeGuild());

  const trialToJunior = ranks.computeRankChange(
    state,
    [roleIdOf(state, 'Trial Moderator 🛡️'), tierRoleId(state, 'moderation')],
    'promote',
  );
  assert.equal(trialToJunior.ok, true);
  assert.equal(trialToJunior.targetRank.name, 'Junior Moderator');
  assert.deepEqual(trialToJunior.addRoleIds, [roleIdOf(state, 'Junior Moderator 🛡️')]);
  assert.deepEqual(trialToJunior.removeRoleIds, [roleIdOf(state, 'Trial Moderator 🛡️')]);

  const headModToJuniorAdmin = ranks.computeRankChange(
    state,
    [roleIdOf(state, 'Head Moderator 🛡️'), tierRoleId(state, 'moderation')],
    'promote',
  );
  assert.equal(headModToJuniorAdmin.ok, true);
  assert.equal(headModToJuniorAdmin.targetRank.name, 'Junior Administrator');
  assert.deepEqual(headModToJuniorAdmin.addGroupRoleIds, [tierRoleId(state, 'administration')]);
  assert.deepEqual(headModToJuniorAdmin.removeGroupRoleIds, [tierRoleId(state, 'moderation')]);

  const headAdminToHighRank = ranks.computeRankChange(
    state,
    [roleIdOf(state, 'Head Administrator 🛡️'), tierRoleId(state, 'administration')],
    'promote',
  );
  assert.equal(headAdminToHighRank.targetRank.name, 'Supervisor');
  assert.deepEqual(headAdminToHighRank.addGroupRoleIds, [tierRoleId(state, 'highRank')]);
  assert.deepEqual(headAdminToHighRank.removeGroupRoleIds, [tierRoleId(state, 'administration')]);
});

test('demoting from Ownership Team to High Rank Team swaps Ownership for High Rank', () => {
  const state = ranks.resolveGuildState(makeGuild());
  const result = ranks.computeRankChange(
    state,
    [roleIdOf(state, 'Owner’s Assistant'), tierRoleId(state, 'ownership')],
    'demote',
  );

  assert.equal(result.ok, true);
  assert.equal(result.targetRank.name, 'Head Of Staff');
  assert.deepEqual(result.addGroupRoleIds, [tierRoleId(state, 'highRank')]);
  assert.deepEqual(result.removeGroupRoleIds, [tierRoleId(state, 'ownership')]);
});

test('promoting through High Rank adds the High Rank role and keeps it', () => {
  const state = ranks.resolveGuildState(makeGuild());
  for (const [from, to] of [
    ['Supervisor 🛡️', 'Senior Supervisor'],
    ['Senior Supervisor', 'Manager'],
    ['Manager', 'Head Of Staff'],
  ]) {
    const step = ranks.computeRankChange(
      state,
      [roleIdOf(state, from), tierRoleId(state, 'highRank')],
      'promote',
    );
    assert.equal(step.ok, true);
    assert.equal(step.targetRank.name, to);
    assert.deepEqual(step.addGroupRoleIds, []);
    assert.deepEqual(step.removeGroupRoleIds, []);
  }

  const adminToHighRank = ranks.computeRankChange(
    state,
    [roleIdOf(state, 'Head Administrator 🛡️'), tierRoleId(state, 'administration')],
    'promote',
  );
  assert.equal(adminToHighRank.targetRank.name, 'Supervisor');
  assert.deepEqual(adminToHighRank.addGroupRoleIds, [tierRoleId(state, 'highRank')]);
  assert.deepEqual(adminToHighRank.removeGroupRoleIds, [tierRoleId(state, 'administration')]);

  const highRankToOwnership = ranks.computeRankChange(
    state,
    [roleIdOf(state, 'Head Of Staff'), tierRoleId(state, 'highRank')],
    'promote',
  );
  // Head Of Staff is the top High Rank role; promoting moves into Ownership.
  assert.equal(highRankToOwnership.ok, true);
  assert.equal(highRankToOwnership.targetRank.name, 'Owner’s Assistant');
  assert.deepEqual(highRankToOwnership.addGroupRoleIds, [tierRoleId(state, 'ownership')]);
  assert.deepEqual(highRankToOwnership.removeGroupRoleIds, [tierRoleId(state, 'highRank')]);
});

test('promoting the highest rank is rejected', () => {
  const state = ranks.resolveGuildState(makeGuild());
  const result = ranks.computeRankChange(state, [roleIdOf(state, 'Owner')], 'promote');

  assert.equal(result.ok, false);
  assert.equal(result.code, 'highest_rank');
});

test('demote from the lowest rank removes the rank and the division role', () => {
  const state = ranks.resolveGuildState(makeGuild());
  const result = ranks.computeRankChange(
    state,
    [roleIdOf(state, 'Trial Moderator 🛡️'), tierRoleId(state, 'moderation')],
    'demote',
  );

  assert.equal(result.ok, true);
  assert.equal(result.targetRank, null);
  assert.deepEqual(result.removeRankRoleIds, [roleIdOf(state, 'Trial Moderator 🛡️')]);
  assert.deepEqual(result.removeGroupRoleIds, [tierRoleId(state, 'moderation')]);
  assert.deepEqual(result.addRoleIds, []);
});

test('demoting a member with no rank is rejected', () => {
  const state = ranks.resolveGuildState(makeGuild());
  const result = ranks.computeRankChange(state, [], 'demote');

  assert.equal(result.ok, false);
  assert.equal(result.code, 'no_rank');
});

test('demote crosses from High Rank into Administration Division', () => {
  const state = ranks.resolveGuildState(makeGuild());
  const result = ranks.computeRankChange(
    state,
    [roleIdOf(state, 'Supervisor 🛡️'), tierRoleId(state, 'highRank')],
    'demote',
  );

  assert.equal(result.ok, true);
  assert.equal(result.targetRank.name, 'Head Administrator');
  assert.deepEqual(result.addGroupRoleIds, [tierRoleId(state, 'administration')]);
  assert.deepEqual(result.removeGroupRoleIds, [tierRoleId(state, 'highRank')]);
});

test('stale extra rank roles are removed and the highest held rank is used', () => {
  const state = ranks.resolveGuildState(makeGuild());
  const held = [
    roleIdOf(state, 'Manager 🛡️'),
    roleIdOf(state, 'Administrator 🛡️'),
    roleIdOf(state, 'Junior Moderator 🛡️'),
    tierRoleId(state, 'administration'),
  ];
  const result = ranks.computeRankChange(state, held, 'promote');

  assert.equal(result.ok, true);
  assert.equal(result.currentRank.name, 'Manager');
  assert.equal(result.targetRank.name, 'Head Of Staff');
  assert.equal(result.removeRankRoleIds.includes(roleIdOf(state, 'Administrator 🛡️')), true);
  assert.equal(result.removeRankRoleIds.includes(roleIdOf(state, 'Junior Moderator 🛡️')), true);
  assert.deepEqual(result.addGroupRoleIds, [tierRoleId(state, 'highRank')]);
  assert.deepEqual(result.removeGroupRoleIds, [tierRoleId(state, 'administration')]);
});

test('missing target role or division role is reported instead of guessed', () => {
  const state = ranks.resolveGuildState(
    makeGuild(ROLE_NAMES.filter((name) => name !== 'Supervisor')),
  );
  const missingRank = ranks.computeRankChange(
    state,
    [roleIdOf(state, 'Head Administrator'), tierRoleId(state, 'administration')],
    'promote',
  );
  assert.equal(missingRank.ok, false);
  assert.equal(missingRank.code, 'missing_target_role');

  const noDivisionState = ranks.resolveGuildState(
    makeGuild(ROLE_NAMES.filter((name) => name !== config.tiers.administration.roleName)),
  );
  const sameDivision = ranks.computeRankChange(
    noDivisionState,
    [roleIdOf(noDivisionState, 'Trial Moderator 🛡️'), tierRoleId(noDivisionState, 'moderation')],
    'promote',
  );
  // Trial Moderator -> Junior Moderator stays in Moderation, so it works without Administration Division.
  assert.equal(sameDivision.ok, true);

  const missingGroup = ranks.computeRankChange(
    noDivisionState,
    [roleIdOf(noDivisionState, 'Head Moderator 🛡️'), tierRoleId(noDivisionState, 'moderation')],
    'promote',
  );
  assert.equal(missingGroup.ok, false);
  assert.equal(missingGroup.code, 'missing_group_role');
});

test('divisionChangesForRoles only touches division roles', () => {
  const state = ranks.resolveGuildState(makeGuild());
  const add = ranks.divisionChangesForRoles(state, [roleIdOf(state, 'Administrator 🛡️')]);
  assert.deepEqual(add.addRoleIds, [tierRoleId(state, 'administration')]);
  assert.deepEqual(add.removeRoleIds, []);

  const swap = ranks.divisionChangesForRoles(state, [
    roleIdOf(state, 'Administrator 🛡️'),
    tierRoleId(state, 'moderation'),
  ]);
  assert.deepEqual(swap.addRoleIds, [tierRoleId(state, 'administration')]);
  assert.deepEqual(swap.removeRoleIds, [tierRoleId(state, 'moderation')]);

  const none = ranks.divisionChangesForRoles(state, [roleIdOf(state, 'Manager')]);
  assert.deepEqual(none.addRoleIds, [tierRoleId(state, 'highRank')]);
});

test('infraction ladder goes Warning 1 -> Warning 2 -> Warning 3 -> Strike 1 -> Strike 2 -> Strike 3', () => {
  const state = ranks.resolveGuildState(makeGuild());

  const first = ranks.computeInfractionChange(state, []);
  assert.equal(first.ok, true);
  assert.equal(first.target.key, 'warning1');
  assert.deepEqual(first.addRoleIds, [infractionId(state, 'warning1')]);
  assert.deepEqual(first.removeRoleIds, []);

  const second = ranks.computeInfractionChange(state, [infractionId(state, 'warning1')]);
  assert.equal(second.target.key, 'warning2');
  assert.deepEqual(second.addRoleIds, [infractionId(state, 'warning2')]);
  assert.deepEqual(second.removeRoleIds, [infractionId(state, 'warning1')]);

  const fromWarning3 = ranks.computeInfractionChange(state, [infractionId(state, 'warning3')]);
  assert.equal(fromWarning3.target.key, 'strike1');

  const fromStrike2 = ranks.computeInfractionChange(state, [infractionId(state, 'strike2')]);
  assert.equal(fromStrike2.target.key, 'strike3');

  const maxed = ranks.computeInfractionChange(state, [infractionId(state, 'strike3')]);
  assert.equal(maxed.ok, false);
  assert.equal(maxed.code, 'max_infractions');
  assert.equal(maxed.current.key, 'strike3');
});

test('infract can apply a chosen type and cleans up stale infraction roles', () => {
  const state = ranks.resolveGuildState(makeGuild());
  const chosen = ranks.computeInfractionChange(
    state,
    [infractionId(state, 'warning1'), infractionId(state, 'warning3')],
    'strike2',
  );

  assert.equal(chosen.ok, true);
  assert.equal(chosen.current.key, 'warning3');
  assert.equal(chosen.target.key, 'strike2');
  assert.deepEqual(chosen.addRoleIds, [infractionId(state, 'strike2')]);
  assert.equal(chosen.removeRoleIds.includes(infractionId(state, 'warning1')), true);
  assert.equal(chosen.removeRoleIds.includes(infractionId(state, 'warning3')), true);

  const same = ranks.computeInfractionChange(state, [infractionId(state, 'strike2')], 'strike2');
  assert.equal(same.ok, false);
  assert.equal(same.code, 'no_change');
});

test('infract reports a missing infraction role', () => {
  const state = ranks.resolveGuildState(
    makeGuild(ROLE_NAMES.filter((name) => name !== 'Strike 2')),
  );
  const result = ranks.computeInfractionChange(state, [infractionId(state, 'strike1')]);

  assert.equal(result.ok, false);
  assert.equal(result.code, 'missing_infraction_role');
  assert.equal(result.target.key, 'strike2');
});
