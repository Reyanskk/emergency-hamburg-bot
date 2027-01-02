'use strict';

const {
  SlashCommandBuilder,
  PermissionFlagsBits,
  MessageFlags,
} = require('discord.js');

const config = require('./config');

const ERROR_COLOR = 0xdc2626;
const SUCCESS_COLOR = 0x16a34a;

// Staff infractions, from first (lowest) to last (highest). /infract gives the
// next role in this order by default. Role matching ignores case, spaces,
// punctuation and emoji, and also understands common short forms like
// "Warn 1", "W1" or "Strike-2".
const INFRACTION_LADDER = [
  { key: 'warning1', name: 'Warning 1', aliases: ['warn 1', 'w1', 'warning one', '1st warning', 'first warning'] },
  { key: 'warning2', name: 'Warning 2', aliases: ['warn 2', 'w2', 'warning two', '2nd warning', 'second warning'] },
  { key: 'warning3', name: 'Warning 3', aliases: ['warn 3', 'w3', 'warning three', '3rd warning', 'third warning'] },
  { key: 'strike1', name: 'Strike 1', aliases: ['st 1', 's1', 'strike one', '1st strike', 'first strike'] },
  { key: 'strike2', name: 'Strike 2', aliases: ['st 2', 's2', 'strike two', '2nd strike', 'second strike'] },
  { key: 'strike3', name: 'Strike 3', aliases: ['st 3', 's3', 'strike three', '3rd strike', 'third strike'] },
];

const DEFAULT_MANAGER_ROLES = [
  'Founder',
  'Co Founder',
  'Ownership Team',
  'Owner',
  'Co Owner',
  "Owner's Assistant",
  'High Rank',
  'Head Of Staff',
  'Manager',
  'Senior Supervisor',
  'Supervisor',
];

// "Co - Owner ♛", "Co-Owner", "co owner" and "CO-OWNER ♛" all become
// "coowner"; "🚩 Warning 1" becomes "warning1".
function normalizeRoleName(name) {
  return String(name ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

function cleanRoleName(name) {
  return String(name ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function ladderEntry(key) {
  return INFRACTION_LADDER.find((entry) => entry.key === key) || null;
}

function matchesInfractionEntry(roleName, entry) {
  if (!entry) return false;
  const cleaned = cleanRoleName(roleName);
  const normalized = normalizeRoleName(roleName);
  if (!normalized) return false;

  if (cleaned === cleanRoleName(entry.name)) return true;
  if (entry.aliases.some((alias) => normalizeRoleName(alias) === normalized)) return true;

  const level = entry.name.match(/([123])$/)?.[1];
  if (!level) return false;
  if (entry.key.startsWith('warning')) {
    return new RegExp(`(?:^|\\s)(?:warning|warn|w)\\s*#?\\s*${level}(?:\\s|$)`).test(cleaned);
  }
  return new RegExp(`(?:^|\\s)(?:strike|st)\\s*#?\\s*${level}(?:\\s|$)`).test(cleaned);
}

function scoreRoleMatch(roleName, entry) {
  const exact = String(roleName ?? '').trim().toLowerCase();
  if (exact === entry.name.toLowerCase()) return 3;
  const normalized = normalizeRoleName(roleName);
  if (normalized === normalizeRoleName(entry.name)) return 2;
  if (entry.aliases.some((alias) => normalizeRoleName(alias) === normalized)) return 2;
  return 1;
}

// Finds the guild role for every ladder step. Explicit IDs in
// INFRACTION_ROLE_IDS (comma separated, in ladder order) win over name
// matching, so renamed roles keep working. Only roles the bot can assign
// (not managed, not @everyone) are considered.
function resolveInfractionRoles(guild, explicitRoleIds = config.infractions.roleIds) {
  const roles = guild?.roles?.cache
    ? [...guild.roles.cache.values()]
    : Array.isArray(guild?.roles)
      ? guild.roles
      : [];
  const usable = roles.filter(
    (role) => role && role.id && !role.managed && String(role.id) !== String(guild?.id ?? ''),
  );

  return INFRACTION_LADDER.map((entry, index) => {
    const explicitId = Array.isArray(explicitRoleIds) ? explicitRoleIds[index] : null;

    let role = explicitId ? usable.find((candidate) => String(candidate.id) === String(explicitId)) : null;
    let source = role ? 'id' : null;

    if (!role) {
      const candidates = usable
        .filter((candidate) => matchesInfractionEntry(candidate.name, entry))
        .map((candidate) => ({
          role: candidate,
          score: scoreRoleMatch(candidate.name, entry),
          position: Number(candidate.position) || 0,
        }))
        .sort((a, b) => b.score - a.score || b.position - a.position);
      role = candidates[0]?.role || null;
      if (role) source = 'name';
    }

    return {
      key: entry.key,
      name: entry.name,
      aliases: entry.aliases,
      role: role || null,
      roleId: role ? String(role.id) : null,
      source,
    };
  });
}

// Works out the infraction role change for /infract. A member keeps exactly
// one infraction role; any other ladder roles they hold are removed. Choosing
// a type explicitly can raise, lower or repeat the current infraction.
function computeInfractionChange(resolvedRoles, memberRoleIds, chosenKey = null) {
  const list = Array.isArray(resolvedRoles) ? resolvedRoles : [];
  const held = new Set([...memberRoleIds || []].map((id) => String(id)));
  if (!list.length) return { ok: false, code: 'no_infractions' };

  let currentIndex = -1;
  for (let i = 0; i < list.length; i += 1) {
    if (list[i].roleId && held.has(String(list[i].roleId))) currentIndex = i;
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
    .filter(
      (entry) =>
        entry.roleId &&
        held.has(String(entry.roleId)) &&
        String(entry.roleId) !== targetRoleId,
    )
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

function memberRoleIds(member) {
  const roles = member?.roles;
  if (!roles) return new Set();
  if (roles.cache && typeof roles.cache.keys === 'function') {
    return new Set([...roles.cache.keys()].map((id) => String(id)));
  }
  if (Array.isArray(roles)) return new Set(roles.map((id) => String(id)));
  if (roles instanceof Set) return new Set([...roles].map((id) => String(id)));
  return new Set();
}

function hasPermission(member, flag) {
  const permissions = member?.permissions;
  if (!permissions) return false;
  if (typeof permissions.has === 'function') return permissions.has(flag);
  const bit = typeof flag === 'bigint' ? flag : BigInt(flag);
  return (BigInt(permissions.bitfield ?? permissions) & bit) === bit;
}

function highestRolePosition(member, guild) {
  if (typeof member?.roles?.highest?.position === 'number') return member.roles.highest.position;
  let top = 0;
  for (const roleId of memberRoleIds(member)) {
    const role = guild?.roles?.cache?.get?.(roleId);
    const position = Number(role?.position) || 0;
    if (position > top) top = position;
  }
  return top;
}

function canManageInfractions(member, guild, managerRoleNames = config.infractions.managerRoleNames) {
  if (!member || !guild) return false;
  if (String(member.id) === String(guild.ownerId)) return true;
  if (hasPermission(member, PermissionFlagsBits.ManageRoles)) return true;

  const held = memberRoleIds(member);
  const wanted = new Set(
    (Array.isArray(managerRoleNames) ? managerRoleNames : []).map(normalizeRoleName).filter(Boolean),
  );
  const roles = guild?.roles?.cache ? [...guild.roles.cache.values()] : [];
  return roles.some(
    (role) =>
      role &&
      role.id &&
      held.has(String(role.id)) &&
      wanted.has(normalizeRoleName(role.name)),
  );
}

function buildInfractionCommands() {
  return [
    new SlashCommandBuilder()
      .setName('infract')
      .setDescription('Give a member an infraction role (Warning 1 → Strike 3)')
      .addUserOption((option) =>
        option.setName('user').setDescription('Member to infract').setRequired(true),
      )
      .addStringOption((option) =>
        option
          .setName('type')
          .setDescription('Infraction to apply (default: the next one in the ladder)')
          .addChoices(
            ...INFRACTION_LADDER.map((entry) => ({ name: entry.name, value: entry.key })),
          ),
      )
      .addStringOption((option) =>
        option
          .setName('reason')
          .setDescription('Optional reason (shown in the reply and audit log)')
          .setMaxLength(300),
      )
      .toJSON(),
  ];
}

function truncate(text, max) {
  const value = String(text ?? '');
  if (value.length <= max) return value;
  return `${value.slice(0, Math.max(0, max - 1))}…`;
}

function roleMention(roleId) {
  return `<@&${roleId}>`;
}

function errorEmbed(description) {
  return { color: ERROR_COLOR, description: `❌ ${description}` };
}

function successEmbed(description, extra = {}) {
  return { color: SUCCESS_COLOR, description, ...extra };
}

async function findMember(guild, userId) {
  const cached = guild?.members?.cache?.get?.(userId);
  if (cached) return cached;
  if (guild?.members?.fetch) {
    try {
      return await guild.members.fetch(userId);
    } catch {
      return null;
    }
  }
  return null;
}

async function handleInfractCommand(interaction, options = {}) {
  const guild = interaction?.guild;
  if (!guild) {
    await interaction.reply({
      embeds: [errorEmbed('This command only works inside a server.')],
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const replyError = (message) => interaction.editReply({ embeds: [errorEmbed(message)] });

  const targetUser = interaction.options.getUser('user', true);
  const chosenKey = interaction.options.getString('type') || null;
  const reason = (interaction.options.getString('reason') || '').trim();

  const target = await findMember(guild, targetUser.id);
  if (!target) {
    await replyError(`**${targetUser.tag || targetUser.username || `<@${targetUser.id}>`}** is not in this server.`);
    return;
  }

  const actor =
    (guild.members?.cache?.get?.(interaction.user.id)) ||
    (interaction.member && memberRoleIds(interaction.member).size ? interaction.member : null) ||
    (await findMember(guild, interaction.user.id)) ||
    interaction.member;
  if (!actor) {
    await replyError('I could not find your member in this server.');
    return;
  }

  const managerRoleNames = options.managerRoleNames || config.infractions.managerRoleNames;
  if (!canManageInfractions(actor, guild, managerRoleNames)) {
    await replyError(
      'You cannot infract members. You need **Manage Roles** or an **Ownership** / **High Rank** role.',
    );
    return;
  }

  const botId = options.client?.user?.id || guild.members?.me?.id || interaction.client?.user?.id;
  if (botId && String(target.id) === String(botId)) {
    await replyError('I cannot infract myself.');
    return;
  }
  if (String(target.id) === String(actor.id)) {
    await replyError('You cannot infract yourself.');
    return;
  }
  if (String(target.id) === String(guild.ownerId)) {
    await replyError('The server owner cannot be given an infraction.');
    return;
  }

  const explicitIds = options.roleIds || config.infractions.roleIds;
  const resolved = resolveInfractionRoles(guild, explicitIds);
  const change = computeInfractionChange(resolved, memberRoleIds(target), chosenKey);
  if (!change.ok) {
    const missing = resolved.filter((entry) => !entry.roleId);
    let message;
    switch (change.code) {
      case 'max_infractions':
        message = `<@${target.id}> already has the highest infraction (${roleMention(change.current.roleId)}). Use the \`type\` option to pick a different infraction.`;
        break;
      case 'missing_infraction_role':
        message = `The role for **${change.target.name}** does not exist yet. Create it in the server (or set \`INFRACTION_ROLE_IDS\`), then try again.`;
        break;
      case 'no_change':
        message = `<@${target.id}> already has ${roleMention(change.target.roleId)}.`;
        break;
      case 'unknown_infraction':
        message = 'That infraction type is not on the ladder. Pick one of the `type` choices.';
        break;
      default:
        message = missing.length
          ? `I could not find the infraction roles: ${missing.map((entry) => `\`${entry.name}\``).join(', ')}. Create them in the server (or set \`INFRACTION_ROLE_IDS\`).`
          : 'I could not work out the infraction. Check that the Warning 1 … Strike 3 roles exist.';
    }
    await replyError(message);
    return;
  }

  const actorIsOwner = String(actor.id) === String(guild.ownerId);
  const actorTop = highestRolePosition(actor, guild);
  const targetTop = highestRolePosition(target, guild);

  // The actor must outrank the target and every infraction role being changed.
  if (!actorIsOwner) {
    if (actorTop <= targetTop) {
      await replyError(
        `<@${target.id}> has an equal or higher role than you, so you cannot infract them.`,
      );
      return;
    }
    for (const roleId of [...change.addRoleIds, ...change.removeRoleIds]) {
      const role = guild.roles?.cache?.get?.(roleId);
      if (role && Number(role.position) >= actorTop) {
        await replyError(
          `You cannot change ${roleMention(roleId)} for <@${target.id}> because it is at or above your own highest role.`,
        );
        return;
      }
    }
  }

  const me = guild.members?.me || (botId ? await findMember(guild, botId) : null);
  if (!me) {
    await replyError('I could not find my own member in this server.');
    return;
  }
  if (!hasPermission(me, PermissionFlagsBits.ManageRoles)) {
    await replyError(
      'I need **Manage Roles** to apply infractions. Grant the bot **Manage Roles**, then try again.',
    );
    return;
  }
  const myTop = highestRolePosition(me, guild);
  if (myTop <= targetTop) {
    await replyError(
      `My role is not higher than <@${target.id}>’s highest role. Move my bot role above theirs and try again.`,
    );
    return;
  }
  const blocked = [...change.addRoleIds, ...change.removeRoleIds]
    .map((roleId) => ({ roleId, role: guild.roles?.cache?.get?.(roleId) }))
    .filter(({ role }) => role && Number(role.position) >= myTop);
  if (blocked.length) {
    await replyError(
      `I cannot manage ${blocked.map(({ roleId }) => roleMention(roleId)).join(', ')} because my role is not above ${blocked.length > 1 ? 'them' : 'it'}. Move my bot role higher (above every infraction role) and try again.`,
    );
    return;
  }

  const actorTag = interaction.user.tag || interaction.user.username || `<@${interaction.user.id}>`;
  const auditReason = `${reason || `Infraction: ${change.target.name}`} (by ${actorTag})`.slice(0, 500);

  try {
    if (change.addRoleIds.length) await target.roles.add(change.addRoleIds, auditReason);
    if (change.removeRoleIds.length) await target.roles.remove(change.removeRoleIds, auditReason);
  } catch (error) {
    console.error(`Failed to infract ${target.user?.tag || target.id}:`, error);
    await replyError(`Discord rejected the role update: ${truncate(error.message || 'unknown error', 300)}`);
    return;
  }

  const previous = change.current ? roleMention(change.current.roleId) : 'None';
  const applied = roleMention(change.target.roleId);
  await interaction.editReply({
    embeds: [
      successEmbed(
        `<@${target.id}> was given ${applied}.`,
        {
          title: '🚩 Infraction applied',
          fields: [
            { name: 'Previous infraction', value: previous, inline: true },
            { name: 'New infraction', value: applied, inline: true },
            { name: 'Reason', value: truncate(reason || 'No reason provided', 1024), inline: false },
          ],
          footer: { text: `Infraction given by ${actorTag}` },
        },
      ),
    ],
  });
}

module.exports = {
  INFRACTION_LADDER,
  DEFAULT_MANAGER_ROLES,
  normalizeRoleName,
  cleanRoleName,
  ladderEntry,
  matchesInfractionEntry,
  resolveInfractionRoles,
  computeInfractionChange,
  memberRoleIds,
  highestRolePosition,
  canManageInfractions,
  buildInfractionCommands,
  handleInfractCommand,
};
