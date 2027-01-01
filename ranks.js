'use strict';

const path = require('path');
const config = require('./config');
const { readJson, writeJson, isRecord } = require('./store');

const FILE = path.join(config.dataDir, 'roles.json');
const state = { guilds: {} };

// ---------------------------------------------------------------------------
// Saved role mappings (data/roles.json)
// ---------------------------------------------------------------------------

function loadRoleMap() {
  const raw = readJson(FILE, null);
  const guilds = raw && isRecord(raw.guilds) ? raw.guilds : {};
  state.guilds = {};
  for (const [guildId, map] of Object.entries(guilds)) {
    if (!isRecord(map)) continue;
    const clean = {};
    for (const [key, value] of Object.entries(map)) {
      if (typeof value === 'string' && /^\d+$/.test(value)) clean[key] = value;
    }
    state.guilds[guildId] = clean;
  }
}

function saveRoleMap() {
  writeJson(FILE, state);
}

function guildRoleMap(guildId) {
  const id = String(guildId);
  if (!isRecord(state.guilds[id])) state.guilds[id] = {};
  return state.guilds[id];
}

function setRoleId(guildId, key, roleId) {
  const map = guildRoleMap(guildId);
  if (roleId) map[key] = String(roleId);
  else delete map[key];
  saveRoleMap();
}

function getSavedRoleId(guildId, key) {
  const map = state.guilds[String(guildId)];
  return map && map[key] ? String(map[key]) : null;
}

// ---------------------------------------------------------------------------
// Role name matching
// ---------------------------------------------------------------------------

// "Co - Owner ♛", "Co-Owner", "co owner" and "CO-OWNER ♛" all become
// "coowner"; "Owner’s Assistant ♛ ♛" becomes "ownersassistant". This lets the
// bot match the roles that already exist even with emoji/punctuation variants.
function normalizeRoleName(name) {
  return String(name ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

function findRoleByName(guild, name) {
  const wantedExact = String(name ?? '').trim().toLowerCase();
  const wanted = normalizeRoleName(name);
  if (!wantedExact && !wanted) return null;

  const roles = [...guild.roles.cache.values()].filter((role) => role && role.id !== guild.id);

  // Prefer an exact (case-insensitive) name match.
  const exact = roles.find((role) => String(role.name ?? '').trim().toLowerCase() === wantedExact);
  if (exact) return exact;

  if (!wanted) return null;
  const matches = roles
    .filter((role) => normalizeRoleName(role.name) === wanted)
    .sort((a, b) => (Number(b.position) || 0) - (Number(a.position) || 0));
  return matches[0] || null;
}

function resolveRole(guild, key, name, roleMap) {
  // Prefer the role that currently has the configured name. Old saved IDs can
  // point at a role that was renamed/reused when the server reorganized ranks
  // (for example, a stale `supervisor` ID now belonging to Senior Supervisor).
  const byName = findRoleByName(guild, name);
  if (byName) return byName;
  // Fall back to the saved ID so manually renamed roles keep working.
  const savedId = roleMap && roleMap[key];
  if (savedId) {
    const saved = guild.roles.cache.get(String(savedId));
    if (saved) return saved;
  }
  return null;
}

// Resolves every rank and division role for a guild, using saved IDs first and
// existing role names as the fallback. No roles are created here.
function resolveGuildState(guild) {
  const roleMap = state.guilds[String(guild.id)] || {};

  const tiers = {};
  for (const tier of Object.values(config.tiers)) {
    const role = tier.roleName ? resolveRole(guild, tier.key, tier.roleName, roleMap) : null;
    tiers[tier.key] = { ...tier, role, roleId: role ? role.id : null };
  }

  const chain = config.rankChain.map((rank, index) => {
    const role = resolveRole(guild, rank.key, rank.name, roleMap);
    return {
      ...rank,
      index,
      role,
      roleId: role ? role.id : null,
      tierMeta: tiers[rank.tier],
    };
  });

  const groupRoleIds = Object.values(tiers)
    .map((tier) => tier.roleId)
    .filter(Boolean);

  const infractions = config.infractions.map((infraction, index) => {
    const role = resolveRole(guild, infraction.key, infraction.name, roleMap);
    return {
      ...infraction,
      index,
      role,
      roleId: role ? role.id : null,
    };
  });

  return { chain, tiers, groupRoleIds, infractions };
}

// Resolves all roles and saves the matched IDs so later renames keep working.
// Existing roles are reused — nothing is created. Returns what is missing.
function linkGuildRoles(guild) {
  const roleMap = guildRoleMap(guild.id);
  const resolved = resolveGuildState(guild);
  let changed = false;
  const missing = [];
  const missingInfractions = [];

  for (const tier of Object.values(resolved.tiers)) {
    if (!tier.roleName) continue;
    if (tier.role) {
      if (roleMap[tier.key] !== tier.role.id) {
        roleMap[tier.key] = tier.role.id;
        changed = true;
      }
    } else {
      missing.push({ key: tier.key, name: tier.roleName, kind: 'division', tier: tier.key });
      if (roleMap[tier.key]) {
        delete roleMap[tier.key];
        changed = true;
      }
    }
  }

  for (const rank of resolved.chain) {
    if (rank.role) {
      if (roleMap[rank.key] !== rank.role.id) {
        roleMap[rank.key] = rank.role.id;
        changed = true;
      }
    } else {
      missing.push({ key: rank.key, name: rank.name, kind: 'rank', tier: rank.tier });
      if (roleMap[rank.key]) {
        delete roleMap[rank.key];
        changed = true;
      }
    }
  }

  // Infraction roles are linked when they exist. /setup run creates any that
  // are still missing, so they are reported separately from manual-missing roles.
  for (const infraction of resolved.infractions) {
    if (infraction.role) {
      if (roleMap[infraction.key] !== infraction.role.id) {
        roleMap[infraction.key] = infraction.role.id;
        changed = true;
      }
    } else {
      missingInfractions.push({ key: infraction.key, name: infraction.name, kind: 'infraction' });
      if (roleMap[infraction.key]) {
        delete roleMap[infraction.key];
        changed = true;
      }
    }
  }

  if (changed) saveRoleMap();
  return { state: resolved, missing, missingInfractions, changed };
}

// ---------------------------------------------------------------------------
// Rank calculations (pure — safe to unit test)
// ---------------------------------------------------------------------------

function heldRoleIds(memberRoleIds) {
  const held = new Set();
  if (!memberRoleIds) return held;
  for (const id of memberRoleIds) held.add(String(id));
  return held;
}

// Index of the member's highest rank role in the chain (0 = highest), or -1.
function currentRankIndex(chain, memberRoleIds) {
  const held = heldRoleIds(memberRoleIds);
  return chain.findIndex((entry) => entry.roleId && held.has(String(entry.roleId)));
}

function missingGroupError(currentRank, targetRank, targetTier) {
  return {
    ok: false,
    code: 'missing_group_role',
    currentRank,
    targetRank,
    tier: targetTier,
  };
}

/**
 * Works out the role changes for one /promote or /demote.
 *
 * direction: 'promote' moves one step toward index 0; 'demote' moves one step
 * toward the end. Promoting a member with no rank gives the lowest rank;
 * demoting the lowest rank removes all ranks and division roles.
 */
function computeRankChange(guildState, memberRoleIds, direction) {
  const chain = guildState.chain;
  const held = heldRoleIds(memberRoleIds);

  if (direction !== 'promote' && direction !== 'demote') {
    return { ok: false, code: 'invalid_direction' };
  }
  if (!Array.isArray(chain) || !chain.length) {
    return { ok: false, code: 'empty_chain' };
  }

  const currentIndex = currentRankIndex(chain, held);
  const currentRank = currentIndex >= 0 ? chain[currentIndex] : null;

  let targetIndex;
  if (direction === 'promote') {
    if (currentIndex === 0) {
      return { ok: false, code: 'highest_rank', currentRank, targetRank: null };
    }
    targetIndex = currentIndex === -1 ? chain.length - 1 : currentIndex - 1;
  } else {
    if (currentIndex === -1) {
      return { ok: false, code: 'no_rank', currentRank: null, targetRank: null };
    }
    targetIndex = currentIndex === chain.length - 1 ? -1 : currentIndex + 1;
  }

  const targetRank = targetIndex >= 0 ? chain[targetIndex] : null;
  if (targetRank && !targetRank.roleId) {
    return { ok: false, code: 'missing_target_role', currentRank, targetRank };
  }

  const targetTier = targetRank ? guildState.tiers[targetRank.tier] : null;
  const targetGroupRoleId = targetTier && targetTier.roleId ? String(targetTier.roleId) : null;
  if (targetRank && targetTier && targetTier.roleName && !targetGroupRoleId) {
    return missingGroupError(currentRank, targetRank, targetTier);
  }

  const groupRoleIds = (guildState.groupRoleIds || []).map(String);

  // Keep exactly one rank role: the target rank (or none when demoted below
  // the lowest rank). Extra/stale rank roles are removed along the way.
  const removeRankRoleIds = chain
    .filter(
      (entry) =>
        entry.roleId &&
        held.has(String(entry.roleId)) &&
        (!targetRank || String(entry.roleId) !== String(targetRank.roleId)),
    )
    .map((entry) => String(entry.roleId));
  const addRankRoleIds =
    targetRank && !held.has(String(targetRank.roleId)) ? [String(targetRank.roleId)] : [];

  // Keep exactly the division/team role that matches the target rank. Ownership
  // ranks and "no rank" have no division role, so any old division role goes.
  const removeGroupRoleIds = groupRoleIds.filter(
    (roleId) => held.has(roleId) && roleId !== targetGroupRoleId,
  );
  const addGroupRoleIds =
    targetGroupRoleId && !held.has(targetGroupRoleId) ? [targetGroupRoleId] : [];

  const addRoleIds = [...addRankRoleIds, ...addGroupRoleIds];
  const removeRoleIds = [...removeRankRoleIds, ...removeGroupRoleIds];

  if (!addRoleIds.length && !removeRoleIds.length) {
    return {
      ok: false,
      code: 'no_change',
      direction,
      currentIndex,
      targetIndex,
      currentRank,
      targetRank,
      targetTier,
    };
  }

  return {
    ok: true,
    direction,
    currentIndex,
    targetIndex,
    currentRank,
    targetRank,
    targetTier,
    addRankRoleIds,
    removeRankRoleIds,
    addGroupRoleIds,
    removeGroupRoleIds,
    addRoleIds,
    removeRoleIds,
  };
}

/**
 * Division-only sync used by /setup sync: looks at the member's highest rank
 * role and returns the division role changes needed. Never touches rank roles.
 */
function divisionChangesForRoles(guildState, memberRoleIds) {
  const chain = guildState.chain;
  const held = heldRoleIds(memberRoleIds);
  const currentIndex = currentRankIndex(chain, held);
  const currentRank = currentIndex >= 0 ? chain[currentIndex] : null;
  const tier = currentRank ? guildState.tiers[currentRank.tier] : null;
  const targetGroupRoleId = tier && tier.roleId ? String(tier.roleId) : null;
  const groupRoleIds = (guildState.groupRoleIds || []).map(String);

  const removeRoleIds = groupRoleIds.filter(
    (roleId) => held.has(roleId) && roleId !== targetGroupRoleId,
  );
  const addRoleIds =
    targetGroupRoleId && !held.has(targetGroupRoleId) ? [targetGroupRoleId] : [];

  return {
    currentIndex,
    currentRank,
    tier,
    addRoleIds,
    removeRoleIds,
  };
}

/**
 * Works out the infraction role change for /infract.
 *
 * Infractions run Warning 1 → Warning 2 → Warning 3 → Strike 1 → Strike 2 →
 * Strike 3. Without chosenKey the next one in that order is applied. The
 * member keeps exactly one infraction role; stale/lower ones are removed.
 */
function computeInfractionChange(guildState, memberRoleIds, chosenKey = null) {
  const list = Array.isArray(guildState.infractions) ? guildState.infractions : [];
  const held = heldRoleIds(memberRoleIds);
  if (!list.length) return { ok: false, code: 'no_infractions' };

  // Index of the highest infraction the member currently holds, or -1.
  let currentIndex = -1;
  for (let i = 0; i < list.length; i += 1) {
    const roleId = list[i].roleId;
    if (roleId && held.has(String(roleId))) currentIndex = i;
  }
  const current = currentIndex >= 0 ? list[currentIndex] : null;

  let targetIndex;
  if (chosenKey) {
    targetIndex = list.findIndex((entry) => entry.key === chosenKey);
    if (targetIndex === -1) return { ok: false, code: 'unknown_infraction', current };
  } else {
    targetIndex = currentIndex + 1;
    if (targetIndex >= list.length) {
      return { ok: false, code: 'max_infractions', current };
    }
  }

  const target = list[targetIndex];
  if (!target.roleId) {
    return { ok: false, code: 'missing_infraction_role', current, target };
  }

  const targetRoleId = String(target.roleId);
  const removeRoleIds = list
    .filter((entry) => entry.roleId && held.has(String(entry.roleId)) && String(entry.roleId) !== targetRoleId)
    .map((entry) => String(entry.roleId));
  const addRoleIds = held.has(targetRoleId) ? [] : [targetRoleId];

  if (!addRoleIds.length && !removeRoleIds.length) {
    return {
      ok: false,
      code: 'no_change',
      current,
      target,
      currentIndex,
      targetIndex,
    };
  }

  return {
    ok: true,
    currentIndex,
    targetIndex,
    current,
    target,
    addRoleIds,
    removeRoleIds,
  };
}

module.exports = {
  loadRoleMap,
  saveRoleMap,
  guildRoleMap,
  setRoleId,
  getSavedRoleId,
  normalizeRoleName,
  findRoleByName,
  resolveRole,
  resolveGuildState,
  linkGuildRoles,
  currentRankIndex,
  computeRankChange,
  divisionChangesForRoles,
  computeInfractionChange,
};
