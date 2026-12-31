'use strict';

const path = require('path');
const { readJson, writeJson, isRecord } = require('./store');
const config = require('./config');
const ranks = require('./ranks');

const PREFIX_SEPARATOR = ' | ';
const MAX_NICKNAME_LENGTH = 32;

// Short nickname prefixes for every rank in the hierarchy. Keys match the
// rank chain keys in config.js.
const RANK_PREFIXES = {
  owner: 'OWN',
  coOwner: 'CO',
  ownersAssistant: 'OA',
  executiveDirector: 'ED',
  director: 'DIR',
  deputyDirector: 'DDIR',
  coo: 'COO',
  operationsManager: 'OM',
  communityManager: 'CM',
  generalManager: 'GM',
  manager: 'MGR',
  assistantManager: 'AM',
  supervisor: 'SV',
  assistantSupervisor: 'ASV',
  headAdministrator: 'HADM',
  leadAdministrator: 'LADM',
  administrator: 'ADM',
  juniorAdministrator: 'JADM',
  headModerator: 'HMOD',
  leadModerator: 'LMOD',
  seniorModerator: 'SMOD',
  juniorModerator: 'JMOD',
  trialModerator: 'TMOD',
};

// Founder / Co-Founder sit above Owner in the server but are not part of the
// /promote chain, so they are matched by role name only.
const EXTRA_PREFIX_RANKS = [
  { key: 'founder', name: 'Founder', prefix: 'FND' },
  { key: 'coFounder', name: 'Co-Founder', prefix: 'CFD' },
];

const ORDERED_PREFIXES = [
  ...EXTRA_PREFIX_RANKS.map((entry) => entry.prefix),
  ...config.rankChain.map((rank) => RANK_PREFIXES[rank.key]).filter(Boolean),
];

function allKnownPrefixes() {
  return [...new Set(ORDERED_PREFIXES)];
}

function prefixLabel(prefix) {
  return `${prefix}${PREFIX_SEPARATOR}`;
}

// Resolves every hierarchy role that has a prefix, highest first.
function resolvePrefixRanks(guild) {
  const entries = [];
  for (const extra of EXTRA_PREFIX_RANKS) {
    const role = ranks.findRoleByName(guild, extra.name);
    if (role) entries.push({ key: extra.key, role, prefix: extra.prefix });
  }

  const state = ranks.resolveGuildState(guild);
  const byKey = new Map(state.chain.map((entry) => [entry.key, entry.role]));
  for (const rank of config.rankChain) {
    const role = byKey.get(rank.key) || null;
    const prefix = RANK_PREFIXES[rank.key];
    if (role && prefix) entries.push({ key: rank.key, role, prefix });
  }
  return entries;
}

function memberRoleIds(member) {
  const cache = member?.roles?.cache;
  if (!cache) return [];
  if (typeof cache.keys === 'function') return [...cache.keys()].map(String);
  if (typeof cache.values === 'function') {
    return [...cache.values()].map((role) => String(role?.id ?? role));
  }
  return [];
}

// Picks the highest held rank role that has a prefix.
function prefixForMember(roleIds, entries) {
  const held = new Set([...roleIds].map(String));
  return entries.find((entry) => held.has(String(entry.role.id))) || null;
}

// Splits "HADM | John" into { prefix: 'HADM', baseName: 'John' }. Names whose
// left side is not a known prefix are treated as the base name unchanged.
function splitPrefixedNickname(nickname, prefixes = allKnownPrefixes()) {
  const value = String(nickname ?? '').trim();
  const known = new Set([...prefixes].map((prefix) => String(prefix).toUpperCase()));
  const match = /^([A-Za-z0-9]+)\s*\|\s*(.+)$/.exec(value);
  if (!match) return { prefix: null, baseName: value };
  const prefix = match[1].toUpperCase();
  if (!known.has(prefix)) return { prefix: null, baseName: value };
  const baseName = match[2].trim();
  if (!baseName) return { prefix: null, baseName: value };
  return { prefix, baseName };
}

function buildPrefixedNickname(prefix, baseName, maxLength = MAX_NICKNAME_LENGTH) {
  const cleanBase = String(baseName ?? '').trim();
  const cleanPrefix = String(prefix ?? '').trim().toUpperCase();
  if (!cleanPrefix) return cleanBase.slice(0, maxLength);
  const head = `${cleanPrefix}${PREFIX_SEPARATOR}`;
  const room = maxLength - head.length;
  if (room <= 0) return head.slice(0, maxLength);
  const trimmedBase = cleanBase.length > room ? cleanBase.slice(0, room) : cleanBase;
  return `${head}${trimmedBase}`;
}

class PrefixManager {
  constructor({ client, dataDir = '', quiet = false, now = () => Date.now() } = {}) {
    this.client = client;
    this.filePath = dataDir ? path.join(dataDir, 'names.json') : null;
    this.quiet = quiet;
    this.now = now;
    this.state = this.load();
  }

  load() {
    const state = { guilds: {} };
    const raw = this.filePath ? readJson(this.filePath, null) : null;
    if (!isRecord(raw) || !isRecord(raw.guilds)) return state;

    for (const [guildId, users] of Object.entries(raw.guilds)) {
      if (!isRecord(users)) continue;
      const clean = {};
      for (const [userId, record] of Object.entries(users)) {
        if (!isRecord(record) || typeof record.baseName !== 'string') continue;
        clean[String(userId)] = {
          baseName: record.baseName,
          appliedNickname: String(record.appliedNickname || ''),
          prefix: String(record.prefix || ''),
          updatedAt: Number.isFinite(record.updatedAt) ? record.updatedAt : 0,
        };
      }
      if (Object.keys(clean).length) state.guilds[String(guildId)] = clean;
    }
    return state;
  }

  save() {
    if (this.filePath) writeJson(this.filePath, this.state);
  }

  getRecord(guildId, userId) {
    return this.state.guilds[String(guildId)]?.[String(userId)] || null;
  }

  setRecord(guildId, userId, record) {
    const id = String(guildId);
    if (!isRecord(this.state.guilds[id])) this.state.guilds[id] = {};
    this.state.guilds[id][String(userId)] = record;
  }

  resolveBaseName(guild, member, prefixes = allKnownPrefixes()) {
    const nickname = String(member.nickname ?? '').trim();
    const record = this.getRecord(guild.id, member.id);

    if (nickname) {
      const split = splitPrefixedNickname(nickname, prefixes);
      if (split.prefix) return split.baseName;
      if (record && record.baseName && nickname === record.appliedNickname) {
        return record.baseName;
      }
      // Member renamed themselves — treat the new name as the base.
      return nickname;
    }

    if (record?.baseName) return record.baseName;
    return String(member.user?.username || member.id);
  }

  canManageMember(guild, member) {
    if (!member) return { ok: false, reason: 'Member not found' };
    if (member.user?.bot) return { ok: false, reason: 'Bot' };
    if (String(member.id) === String(guild.ownerId)) {
      return { ok: false, reason: 'Server owner cannot be renamed by the bot' };
    }
    if (member.manageable === false) {
      return { ok: false, reason: 'My role is not above theirs' };
    }
    const me = guild.members?.me;
    const myTop = me?.roles?.highest?.position;
    const theirTop = member.roles?.highest?.position;
    if (Number.isFinite(myTop) && Number.isFinite(theirTop) && theirTop >= myTop) {
      return { ok: false, reason: 'My role is not above theirs' };
    }
    return { ok: true };
  }

  async syncMember(guild, member, options = {}) {
    if (!guild || !member) return { status: 'skipped', reason: 'Member not found' };

    const manageable = this.canManageMember(guild, member);
    if (!manageable.ok) return { status: 'skipped', reason: manageable.reason };

    const entries = options.entries || resolvePrefixRanks(guild);
    const match = prefixForMember(memberRoleIds(member), entries);
    const prefix = match ? match.prefix : '';
    const baseName = this.resolveBaseName(guild, member, options.prefixes);
    const safeBase = baseName || String(member.user?.username || member.id);
    const desired = buildPrefixedNickname(prefix, safeBase);
    const current = String(member.nickname ?? '');

    // No rank and no nickname set — nothing to strip or add.
    if (!prefix && !current) {
      return { status: 'unchanged', nickname: null, prefix: '' };
    }
    if (desired === current) {
      return { status: 'unchanged', nickname: desired, prefix };
    }

    try {
      await member.setNickname(desired, options.reason || 'Rank prefix sync');
    } catch (error) {
      const message = String(error?.message || error || 'unknown error').slice(0, 200);
      if (!this.quiet) console.warn(`Could not set nickname for ${member.user?.tag || member.id}:`, message);
      return { status: 'failed', error: message };
    }

    this.setRecord(guild.id, member.id, {
      baseName: safeBase,
      appliedNickname: desired,
      prefix,
      updatedAt: this.now(),
    });
    if (!options.deferSave) this.save();

    return { status: 'updated', from: current || null, to: desired, prefix };
  }

  async syncUser(guild, userId, options = {}) {
    let member = null;
    if (typeof guild.members?.fetch === 'function') {
      try {
        member = await guild.members.fetch(String(userId));
      } catch {
        member = guild.members?.cache?.get?.(String(userId)) || null;
      }
    } else {
      member = guild.members?.cache?.get?.(String(userId)) || null;
    }
    if (!member) return { status: 'skipped', reason: 'Member not found' };
    return this.syncMember(guild, member, options);
  }

  async syncGuild(guild, { reason = 'Rank prefix sync', fetchMembers = true } = {}) {
    const entries = resolvePrefixRanks(guild);
    let members;
    if (fetchMembers && typeof guild.members?.fetch === 'function') {
      try {
        members = await guild.members.fetch();
      } catch {
        members = guild.members?.cache || new Map();
      }
    } else {
      members = guild.members?.cache || new Map();
    }

    const summary = {
      total: 0,
      updated: 0,
      unchanged: 0,
      skipped: 0,
      failed: 0,
      failures: [],
      prefixRoles: entries.length,
    };

    const before = JSON.stringify(this.state);
    for (const member of members.values()) {
      if (!member || member.user?.bot) continue;
      summary.total += 1;
      const result = await this.syncMember(guild, member, {
        entries,
        reason,
        deferSave: true,
      });
      if (result.status === 'updated') {
        summary.updated += 1;
      } else if (result.status === 'unchanged') {
        summary.unchanged += 1;
      } else if (result.status === 'skipped') {
        summary.skipped += 1;
        if (summary.failures.length < 10) {
          summary.failures.push(`${member.user?.tag || member.id} — ${result.reason}`);
        }
      } else {
        summary.failed += 1;
        if (summary.failures.length < 10) {
          summary.failures.push(`${member.user?.tag || member.id} — ${result.error}`);
        }
      }
    }

    if (JSON.stringify(this.state) !== before) this.save();
    return summary;
  }
}

function createPrefixManager(options) {
  return new PrefixManager(options);
}

module.exports = {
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
};
