'use strict';

const path = require('path');
const {
  Client,
  GatewayIntentBits,
  Events,
  REST,
  Routes,
  SlashCommandBuilder,
  PermissionFlagsBits,
  MessageFlags,
  version: discordJsVersion,
} = require('discord.js');

const config = require('./config');
const ranks = require('./ranks');
const { findLogChannel, logChannelLabel, buildLogMessage } = require('./channels');
const { textEmbed, basePayload, replyPrivate, replyEdit } = require('./interactions');
const {
  PANEL_BUTTON_ID,
  HOURS_SELECT_ID,
  buildPanelPayload,
  buildReviewModal,
  parseReviewCustomId,
  createApplicationManager,
} = require('./applications');
const { createPrefixManager, RANK_PREFIXES } = require('./prefixes');
const { parseSsuCustomId, createSsuManager } = require('./ssu');
const { buildPresencePayload, describePresence } = require('./presence');
const { createAutoReacter } = require('./autoreact');
const { startWebServer } = require('./web');
const { version: BOT_VERSION } = require('./package.json');

let client = null;
let webServer = null;
let applicationManager = null;
let prefixManager = null;
let ssuManager = null;
let autoReacter = null;
let applicationSweepTimer = null;

async function startWebPanel(readyClient) {
  if (!config.web.enabled) return;
  if (!config.web.password) {
    console.warn('Web panel: WEB_PASSWORD is missing — skipping web panel.');
    return;
  }
  if (!config.web.port) {
    console.warn('Web panel: WEB_PORT is missing — skipping web panel.');
    return;
  }
  try {
    webServer = await startWebServer({
      client: readyClient,
      port: config.web.port,
      host: config.web.host,
      password: config.web.password,
      guildId: config.guildId,
      autoReacter,
    });
  } catch (error) {
    console.warn('Web panel failed to start:', error.message || error);
  }
}

// ---------------------------------------------------------------------------
// Small shared helpers
// ---------------------------------------------------------------------------

function errorEmbed(description) {
  return { color: config.colors.error, description: `❌ ${description}` };
}

function successEmbed(description, extra = {}) {
  return { color: config.colors.success, description, ...extra };
}

function warningEmbed(description, extra = {}) {
  return { color: config.colors.warning, description, ...extra };
}

function truncate(text, max) {
  const value = String(text ?? '');
  if (value.length <= max) return value;
  if (max <= 1) return value.slice(0, max);
  return `${value.slice(0, max - 1)}…`;
}

async function handleInteractionError(interaction, error) {
  console.error('Command failed:', error);
  if (!interaction.isRepliable?.()) return;
  const payload = {
    embeds: [errorEmbed('Something went wrong while running that command. Please try again.')],
    allowedMentions: { parse: [] },
  };
  try {
    if (interaction.deferred) await interaction.editReply(payload);
    else if (interaction.replied) {
      await interaction.followUp({ ...payload, flags: MessageFlags.Ephemeral });
    } else {
      await interaction.reply({ ...payload, flags: MessageFlags.Ephemeral });
    }
  } catch {
    // Nothing else to do if Discord rejects the follow-up too.
  }
}

async function getMember(guild, userId) {
  const id = String(userId);
  return guild.members.cache.get(id) || (await guild.members.fetch(id).catch(() => null));
}

function memberTag(user) {
  return user?.tag || user?.username || 'unknown';
}

function roleMention(entry) {
  if (!entry) return 'No rank';
  return entry.roleId ? `<@&${entry.roleId}>` : `\`${entry.name}\` (role not linked)`;
}

function tierMention(tier) {
  if (!tier) return 'None';
  if (tier.roleId) return `<@&${tier.roleId}>`;
  return `${tier.emoji} ${tier.label} (no division role)`;
}

async function sendGuildLog(guild, kind, embed, targetUserId) {
  const target = config.channels[kind];
  const channel = findLogChannel(guild, target);
  if (!channel) {
    return { ok: false, reason: `${logChannelLabel(target)} was not found` };
  }
  try {
    await channel.send(buildLogMessage(embed, targetUserId));
    return { ok: true, channelId: channel.id };
  } catch (error) {
    console.warn(`Could not post in ${logChannelLabel(target)}:`, error.message);
    return { ok: false, reason: truncate(error.message || 'Discord rejected the message', 200) };
  }
}

// ---------------------------------------------------------------------------
// Permissions
// ---------------------------------------------------------------------------

function canUseSetup(member, guild) {
  if (!member || !guild) return false;
  if (member.id === guild.ownerId) return true;
  return Boolean(member.permissions?.has(PermissionFlagsBits.ManageGuild));
}

// Staff applications are reviewed by Ownership: the server owner, members with
// Manage Server, or members holding an Ownership rank or the Ownership role.
function canReviewApplications(member, guild) {
  if (!member || !guild) return false;
  if (canUseSetup(member, guild)) return true;
  const state = ranks.resolveGuildState(guild);
  const ownershipRoleId = state.tiers?.ownership?.roleId;
  if (ownershipRoleId && member.roles?.cache?.has(ownershipRoleId)) return true;
  return state.chain.some(
    (entry) =>
      entry.tier === 'ownership' && entry.roleId && member.roles?.cache?.has(entry.roleId),
  );
}

// SSU hosts: server owner / Manage Server / Manage Messages / Manage Roles,
// anyone holding a rank from the chain, Staff Team, or SSU_HOST_ROLE_NAMES.
function canHostSsu(member, guild) {
  if (!member || !guild) return false;
  if (canUseSetup(member, guild)) return true;
  if (member.permissions?.has?.(PermissionFlagsBits.ManageMessages)) return true;
  if (member.permissions?.has?.(PermissionFlagsBits.ManageRoles)) return true;

  const held = (roleId) => Boolean(roleId && member.roles?.cache?.has?.(roleId));
  const state = ranks.resolveGuildState(guild);
  if (state.chain.some((entry) => held(entry.roleId))) return true;

  const staffTeam = config.applications.staffTeamRoleId
    ? guild.roles?.cache?.get?.(config.applications.staffTeamRoleId) || null
    : ranks.findRoleByName(guild, config.applications.staffTeamRoleName);
  if (staffTeam && held(staffTeam.id)) return true;

  for (const name of config.ssu.hostRoleNames) {
    const role = ranks.findRoleByName(guild, name);
    if (role && held(role.id)) return true;
  }
  return false;
}

function canManageRanks(member, guild, state) {
  if (!member || !guild) return false;
  if (member.id === guild.ownerId) return true;
  if (member.permissions?.has(PermissionFlagsBits.ManageRoles)) return true;

  const held = (roleId) => Boolean(roleId && member.roles?.cache?.has(roleId));

  // Ownership ranks (or the Ownership role) are managers.
  if (held(state.tiers.ownership?.roleId)) return true;
  if (state.chain.some((entry) => entry.tier === 'ownership' && held(entry.roleId))) {
    return true;
  }
  // High Rank role (or any individual High Rank rank) is a manager.
  if (held(state.tiers.highRank?.roleId)) return true;
  if (state.chain.some((entry) => entry.tier === 'highRank' && held(entry.roleId))) {
    return true;
  }
  // Extra roles listed in MANAGER_ROLE_NAMES.
  for (const name of config.managerRoleNames) {
    const role = ranks.findRoleByName(guild, name);
    if (role && member.roles?.cache?.has(role.id)) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Embed builders
// ---------------------------------------------------------------------------

function buildHelpEmbed() {
  return {
    color: config.colors.accent,
    title: '🚨 Emergency Hamburg — Rank Chain Bot',
    description: 'Promote and demote staff through the server rank chain. Division roles are updated automatically.',
    fields: [
      {
        name: 'Rank & infraction commands',
        value: [
          '`/promote user [reason]` — move a member one rank **up**',
          '`/demote user [reason]` — move a member one rank **down**',
          '`/infract user [type] [reason]` — give the next infraction role (or a specific one)',
          '`/rank [user]` — show a member’s current rank and division',
          '`/ranks` — show the full rank chain and infraction ladder',
        ].join('\n'),
      },
      {
        name: 'Setup',
        value: [
          '`/setup run` — link existing rank/division roles and create any missing infraction roles in red *(Manage Server + Manage Roles)*',
          '`/setup status` — check every role is linked',
          '`/setup sync` — give all current rank holders their division role',
          '`/syncprefix [user]` — update `PREFIX | Name` nicknames for ranked members *(Manage Server)*',
          '`/ping` · `/version`',
        ].join('\n'),
      },
      {
        name: 'Who can promote / demote?',
        value: [
          '• The server owner and members with **Manage Roles**',
          '• Members holding an **Ownership** rank/role or the **High Rank** role',
          '• You can only manage members below your highest role, and you cannot grant a rank at or above your own highest role.',
          '• Ownership ranks can only be changed by the server owner.',
        ].join('\n'),
      },
      {
        name: 'Division & infraction roles',
        value: [
          '👑 Ownership ranks → **Ownership**',
          '🏆 High Rank ranks → **High Rank**',
          '⚜️ Administration ranks → **Administration Division**',
          '🛡️ Moderation ranks → **Moderation Division**',
          '🚩 Infractions: Warning 1 → Warning 2 → Warning 3 → Strike 1 → Strike 2 → Strike 3 (all red, one per member).',
          '📣 `/promote` posts in the **promotions** channel · `/demote` posts in the **infractions** channel · `/infract` replies privately only.',
        ].join('\n'),
      },
      {
        name: 'Staff applications',
        value: [
          '`/apply setup` — post the **Apply Now** panel in the **application** channel *(Manage Server)*',
          '`/apply cancel` — cancel your open staff application',
          'Click **Apply Now** to answer 10 questions in a private channel. Completed applications are posted in **applications-submissions**.',
          'Ownership reviews each post with ✅ **Accept** / ❌ **Deny**. Accept gives **Staff Team**, **Support Team**, **Trial Moderator** and **Moderation Division**; Deny asks for an optional reason and DMs the applicant.',
        ].join('\n'),
      },
      {
        name: 'Rank prefixes',
        value: [
          'Rank holders get a nickname like `TMOD | Name`, `ADM | Name`, `SV | Name`, `SSV | Name`, `HOS | Name`, `FND | Name`, `CFD | Name`.',
          'Updated automatically on Accept, `/promote`, `/demote` and manual rank-role changes. `/syncprefix` backfills everyone (or one member).',
        ].join('\n'),
      },
      {
        name: 'Server Start Ups (SSU)',
        value: [
          '`/ssu users:<1-50>` — post a **Session Poll** in staff-sub-announcement; you become the **Session Host**.',
          'Staff click **Attend** to vote. Once the poll fills, attendees are pinged in the poll channel to join in-game, and a start message pings the **SSU Ping** role in server-start-up.',
          'Hosts: staff ranks, Staff Team, or Manage Server / Manage Messages / Manage Roles.',
        ].join('\n'),
      },
      {
        name: 'Auto reactions',
        value: [
          'Saying **kyro**, **rey** or **ted** (or pinging <@1412818956158242906>, <@1559498225973465102> or <@1576214254418137093>) reacts with the matching Kyro, Rey or ted emoji.',
          'Keywords are whole-word and case-insensitive; `<@id>` and `<@!id>` mentions both work, and each matching reaction is added once per message.',
          'More rules can be added from the web panel (user ID or trigger name + an emoji).',
        ].join('\n'),
      },
    ],
    footer: { text: `Emergency Hamburg Rank Bot v${BOT_VERSION}` },
  };
}

function buildRankChainEmbed(state) {
  const fields = Object.values(config.tiers).map((tier) => {
    const tierState = state.tiers[tier.key];
    let heading = `${tier.emoji} ${tier.label}`;
    if (tier.roleName) {
      heading += tierState.roleId
        ? ` — <@&${tierState.roleId}>`
        : ` — ⚠️ role \`${tier.roleName}\` not found`;
    }
    const lines = state.chain
      .filter((entry) => entry.tier === tier.key)
      .map((entry) => {
        const badge = entry.roleId ? roleMention(entry) : `\`${entry.name}\` ⚠️ not found`;
        return `\`${String(entry.index + 1).padStart(2, ' ')}.\` ${badge}`;
      });
    return { name: heading.slice(0, 256), value: truncate(lines.join('\n'), 1024), inline: false };
  });

  const infractionLines = (state.infractions || []).map((entry) => {
    const badge = entry.roleId ? roleMention(entry) : `\`${entry.name}\` ⚠️ not found`;
    return `${entry.index + 1}. ${badge}`;
  });
  fields.push({
    name: '🚩 Infractions — not part of the promotion chain',
    value: truncate(infractionLines.join('\n'), 1024),
    inline: false,
  });

  return {
    color: config.colors.accent,
    title: '📋 Emergency Hamburg Rank Chain',
    description: [
      'Listed from **highest to lowest**.',
      '`/promote` moves a member one rank up · `/demote` moves one rank down.',
      'Every member keeps exactly one rank role and receives the matching team/division role.',
      '`/infract` applies the next infraction role (all red).',
    ].join('\n'),
    fields,
    footer: { text: `${state.chain.length} ranks • /rank [user] to check a member` },
  };
}

function promotionTarget(state, index) {
  if (index === 0) return null;
  if (index === -1) return state.chain[state.chain.length - 1] || null;
  return state.chain[index - 1] || null;
}

function demotionTarget(state, index) {
  if (index === -1) return null;
  if (index === state.chain.length - 1) return 'removed';
  return state.chain[index + 1] || null;
}

function buildMemberRankEmbed(member, state) {
  const index = ranks.currentRankIndex(state.chain, member.roles.cache.keys());
  const current = index >= 0 ? state.chain[index] : null;
  const tier = current ? state.tiers[current.tier] : null;

  let teamValue = 'None';
  if (tier) {
    if (tier.roleId) {
      const hasRole = member.roles.cache.has(tier.roleId);
      teamValue = hasRole
        ? `${tier.emoji} <@&${tier.roleId}>`
        : `${tier.emoji} <@&${tier.roleId}> ⚠️ not assigned — run \`/setup sync\``;
    } else {
      teamValue = `${tier.emoji} ${tier.label} (no division role)`;
    }
  }

  const up = promotionTarget(state, index);
  let upValue = 'None — already at the highest rank';
  if (index === -1 && up) {
    upValue = `Start at the lowest rank: ${roleMention(up)}`;
  } else if (up) {
    upValue = roleMention(up);
  }

  const down = demotionTarget(state, index);
  let downValue = 'None — no rank to remove';
  if (down === 'removed') downValue = 'No rank (removes the lowest rank and division role)';
  else if (down) downValue = roleMention(down);

  let infractionValue = 'None';
  for (const entry of state.infractions || []) {
    if (entry.roleId && member.roles.cache.has(entry.roleId)) {
      infractionValue = roleMention(entry);
    }
  }

  const embed = {
    color: current ? state.tiers[current.tier].color : config.colors.neutral,
    title: `🎖️ Rank — ${member.displayName || member.user?.username || 'Member'}`,
    description: current
      ? `${member} is currently **${roleMention(current)}**.`
      : `${member} has **no rank** right now.`,
    fields: [
      { name: 'Current rank', value: current ? roleMention(current) : 'No rank', inline: true },
      { name: 'Team / division role', value: teamValue, inline: true },
      {
        name: 'Chain position',
        value: current ? `#${current.index + 1} of ${state.chain.length} (highest → lowest)` : '—',
        inline: true,
      },
      { name: 'Next promotion', value: upValue, inline: true },
      { name: 'Next demotion', value: downValue, inline: true },
      { name: 'Infraction', value: infractionValue, inline: true },
    ],
    footer: { text: 'Emergency Hamburg Rank Chain' },
  };
  if (member.user?.displayAvatarURL) {
    embed.thumbnail = { url: member.user.displayAvatarURL({ size: 128 }) };
  }
  return embed;
}

// ---------------------------------------------------------------------------
// Slash command definitions
// ---------------------------------------------------------------------------

const commands = [
  new SlashCommandBuilder().setName('help').setDescription('Show the rank bot commands'),
  new SlashCommandBuilder().setName('ping').setDescription('Show bot latency'),
  new SlashCommandBuilder().setName('version').setDescription('Show bot version and uptime'),
  new SlashCommandBuilder()
    .setName('ranks')
    .setDescription('Show the full rank chain and division roles'),
  new SlashCommandBuilder()
    .setName('rank')
    .setDescription('Show a member’s rank and division role')
    .addUserOption((option) =>
      option.setName('user').setDescription('Member to check (default: yourself)'),
    ),

  new SlashCommandBuilder()
    .setName('promote')
    .setDescription('Promote a member one rank up the chain')
    .addUserOption((option) =>
      option.setName('user').setDescription('Member to promote').setRequired(true),
    )
    .addStringOption((option) =>
      option
        .setName('reason')
        .setDescription('Optional reason (shown in audit log and the reply)')
        .setMaxLength(300),
    ),

  new SlashCommandBuilder()
    .setName('demote')
    .setDescription('Demote a member one rank down the chain')
    .addUserOption((option) =>
      option.setName('user').setDescription('Member to demote').setRequired(true),
    )
    .addStringOption((option) =>
      option
        .setName('reason')
        .setDescription('Optional reason (shown in audit log and the reply)')
        .setMaxLength(300),
    ),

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
          ...config.infractions.map((entry) => ({ name: entry.name, value: entry.key })),
        ),
    )
    .addStringOption((option) =>
      option
        .setName('reason')
        .setDescription('Optional reason (shown in audit log and the reply)')
        .setMaxLength(300),
    ),

  new SlashCommandBuilder()
    .setName('setup')
    .setDescription('Link existing rank/division roles and prepare the red infraction roles')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      sub
        .setName('run')
        .setDescription('Link rank/division roles and create or recolour infraction roles'),
    )
    .addSubcommand((sub) =>
      sub.setName('status').setDescription('Check which rank, division and infraction roles are ready'),
    )
    .addSubcommand((sub) =>
      sub
        .setName('sync')
        .setDescription('Give current rank holders the matching division role'),
    ),

  new SlashCommandBuilder()
    .setName('apply')
    .setDescription('Staff applications: post the panel or cancel your application')
    .addSubcommand((sub) =>
      sub
        .setName('setup')
        .setDescription('Post the staff application panel in the application channel'),
    )
    .addSubcommand((sub) =>
      sub.setName('cancel').setDescription('Cancel your open staff application'),
    ),

  new SlashCommandBuilder()
    .setName('syncprefix')
    .setDescription('Update PREFIX | Name nicknames for ranked members')
    .addUserOption((option) =>
      option.setName('user').setDescription('Only sync this member (default: everyone)'),
    ),

  new SlashCommandBuilder()
    .setName('ssu')
    .setDescription('Start a Server Start Up session poll')
    .addIntegerOption((option) =>
      option
        .setName('users')
        .setDescription('How many attendees are needed to start (1-50)')
        .setRequired(true)
        .setMinValue(1)
        .setMaxValue(50),
    ),
].map((command) => command.toJSON());

// ---------------------------------------------------------------------------
// Command registration and startup
// ---------------------------------------------------------------------------

const rest = new REST().setToken(config.token);

async function registerCommands(readyClient) {
  const appId = readyClient.user.id;
  const body = commands;

  if (config.clientId && config.clientId !== appId) {
    console.warn(
      `CLIENT_ID (${config.clientId}) does not match the logged-in bot (${appId}) — using ${appId}.`,
    );
  }

  // Per-server commands appear instantly. If GUILD_ID is not set (or wrong),
  // register in every server the bot is in instead.
  let guildIds;
  if (config.guildId && readyClient.guilds.cache.has(config.guildId)) {
    guildIds = [config.guildId];
  } else {
    if (config.guildId) {
      console.warn(
        `GUILD_ID ${config.guildId} is not one of the bot’s servers — syncing every server it is in instead.`,
      );
    }
    guildIds = [...readyClient.guilds.cache.keys()];
  }

  if (!guildIds.length) {
    console.warn('The bot is not in any server yet — invite it, then restart.');
    return;
  }

  for (const guildId of guildIds) {
    try {
      await rest.put(Routes.applicationGuildCommands(appId, guildId), { body });
      console.log(`Registered ${body.length} slash commands in guild ${guildId}.`);
    } catch (error) {
      console.error(`Failed to register slash commands in guild ${guildId}:`, error.message || error);
    }
  }

  // Remove old global commands so they cannot linger or show duplicates.
  try {
    await rest.put(Routes.applicationCommands(appId), { body: [] });
  } catch (error) {
    console.warn('Could not clear global slash commands:', error.message || error);
  }
}

// Removes all slash commands (guild + global) when fetch-only mode is on.
async function clearSlashCommands(readyClient) {
  const appId = readyClient.user.id;
  const guildIds = new Set();
  if (config.guildId) guildIds.add(config.guildId);
  for (const id of readyClient.guilds.cache.keys()) guildIds.add(id);

  for (const guildId of guildIds) {
    try {
      await rest.put(Routes.applicationGuildCommands(appId, guildId), { body: [] });
      console.log(`Cleared slash commands in guild ${guildId}.`);
    } catch (error) {
      console.warn(`Could not clear slash commands in guild ${guildId}:`, error.message || error);
    }
  }

  try {
    await rest.put(Routes.applicationCommands(appId), { body: [] });
    console.log('Cleared global slash commands.');
  } catch (error) {
    console.warn('Could not clear global slash commands:', error.message || error);
  }
}

// ---------------------------------------------------------------------------
// /setup
// ---------------------------------------------------------------------------

function missingRoleLines(missing) {
  const lines = [];
  for (const tier of Object.values(config.tiers)) {
    const items = missing.filter((entry) => entry.tier === tier.key);
    if (!items.length) continue;
    lines.push(
      `${tier.emoji} **${tier.label}:** ${items
        .map((entry) => `\`${entry.name}\`${entry.kind === 'division' ? ' *(division role)*' : ''}`)
        .join(', ')}`,
    );
  }
  return lines.join('\n');
}

function botBlockedRoles(guild, state) {
  const me = guild.members.me;
  if (!me) return [];
  const myTop = me.roles?.highest?.position ?? 0;
  const roles = [];
  for (const tier of Object.values(state.tiers)) {
    if (tier.role && tier.role.position >= myTop) roles.push(tier.role);
  }
  for (const entry of state.chain) {
    if (entry.role && entry.role.position >= myTop) roles.push(entry.role);
  }
  for (const entry of state.infractions || []) {
    if (entry.role && entry.role.position >= myTop) roles.push(entry.role);
  }
  return roles;
}

async function ensureInfractionRoles(interaction, guild, linkedState) {
  const me = guild.members.me;
  const result = { created: [], recoloured: [], failed: [] };
  if (!me || !me.permissions.has(PermissionFlagsBits.ManageRoles)) return result;

  const reason = `Emergency Hamburg infraction setup by ${memberTag(interaction.user)}`;
  for (const entry of linkedState.infractions) {
    if (entry.role) continue;
    try {
      const role = await guild.roles.create({
        name: entry.name,
        color: config.colors.error,
        hoist: false,
        mentionable: false,
        reason,
      });
      ranks.setRoleId(guild.id, entry.key, role.id);
      result.created.push(role);
    } catch (error) {
      result.failed.push({ name: entry.name, error: error.message });
    }
  }

  // Make sure every existing infraction role has the same red colour.
  const fresh = ranks.resolveGuildState(guild);
  const myTop = me.roles?.highest?.position ?? 0;
  for (const entry of fresh.infractions) {
    if (!entry.role) continue;
    if (Number(entry.role.color) === config.colors.error) continue;
    if (entry.role.position >= myTop) {
      result.failed.push({
        name: entry.name,
        error: 'my role is not above it, so I cannot change its colour',
      });
      continue;
    }
    try {
      await entry.role.edit({ color: config.colors.error, reason });
      result.recoloured.push(entry.role);
    } catch (error) {
      result.failed.push({ name: entry.name, error: error.message });
    }
  }

  return result;
}

async function handleSetupRun(interaction, guild) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const { state: linkedState, missing } = ranks.linkGuildRoles(guild);
  const infractionResult = await ensureInfractionRoles(interaction, guild, linkedState);
  const state = ranks.resolveGuildState(guild);
  const me = guild.members.me;
  const linkedRanks = state.chain.filter((entry) => entry.roleId).length;
  const divisionTiers = Object.values(state.tiers).filter((tier) => tier.roleName);
  const linkedDivisions = divisionTiers.filter((tier) => tier.roleId).length;
  const infractions = state.infractions || [];
  const linkedInfractions = infractions.filter((entry) => entry.roleId);
  const missingInfractions = infractions.filter((entry) => !entry.roleId);
  const blocked = botBlockedRoles(guild, state);
  const warnings = [];

  if (!me) {
    warnings.push('I could not find my own member in this server.');
  } else if (!me.permissions.has(PermissionFlagsBits.ManageRoles)) {
    warnings.push(
      'I do not have **Manage Roles** yet, so I cannot assign ranks or create/recolour infraction roles. Re-invite me with the link in README.md (or grant Manage Roles to my role).',
    );
  }
  if (blocked.length) {
    warnings.push(
      `Move my bot role above these roles so I can manage them: ${blocked
        .map((role) => `<@&${role.id}>`)
        .join(', ')}`,
    );
  }

  const fields = [
    {
      name: 'Linked roles',
      value: [
        `**Rank roles:** ${linkedRanks}/${state.chain.length} linked`,
        `**Team / division roles:** ${linkedDivisions}/${divisionTiers.length} linked`,
        `**Infraction roles:** ${linkedInfractions.length}/${infractions.length} ready — ${infractionResult.created.length} created, ${infractionResult.recoloured.length} recoloured red`,
        'Rank and division roles are only linked (never created). Missing infraction roles are created in the same red colour.',
      ].join('\n'),
      inline: false,
    },
  ];

  if (missing.length) {
    fields.push({
      name: `Missing roles (${missing.length})`,
      value: truncate(missingRoleLines(missing), 1024),
      inline: false,
    });
  }

  if (missingInfractions.length || infractionResult.failed.length) {
    const lines = [];
    if (missingInfractions.length) {
      lines.push(
        `Not created yet: ${missingInfractions.map((entry) => `\`${entry.name}\``).join(', ')}`,
      );
    }
    for (const failure of infractionResult.failed) {
      lines.push(`\`${failure.name}\`: ${failure.error}`);
    }
    fields.push({
      name: '🚩 Infraction roles needing attention',
      value: truncate(lines.join('\n'), 1024),
      inline: false,
    });
  }

  if (warnings.length) {
    fields.push({
      name: '⚠️ Warnings',
      value: truncate(warnings.map((warning) => `• ${warning}`).join('\n'), 1024),
      inline: false,
    });
  }

  if (missing.length || missingInfractions.length) {
    const next = [];
    if (missing.length) {
      next.push(
        'Create the missing rank/division roles under **Server Settings → Roles** using those exact names (emoji and punctuation are ignored when matching), then run `/setup run` again.',
        'If a role exists under a different name, add that exact name to `config.js` and restart.',
      );
    }
    if (missingInfractions.length) {
      next.push(
        'Grant me **Manage Roles** (and make sure my role is high enough), then run `/setup run` again to create the missing infraction roles in red.',
      );
    }
    fields.push({
      name: 'What to do next',
      value: next.join('\n'),
      inline: false,
    });
  } else {
    fields.push({
      name: 'What to do next',
      value: [
        'All roles are ready. Run `/promote user:@someone`, `/demote user:@someone` or `/infract user:@someone` to test.',
        'Run `/setup sync` to give existing rank holders their matching division role.',
        'Run `/setup status` or `/ranks` to review everything.',
      ].join('\n'),
      inline: false,
    });
  }

  const clean = !missing.length && !missingInfractions.length && !infractionResult.failed.length && !warnings.length;
  const embed = {
    color: clean ? config.colors.success : config.colors.warning,
    title: clean ? '✅ Rank chain linked' : '⚠️ Rank chain linked with issues',
    fields,
    footer: { text: 'Saved to data/roles.json • /setup status to review' },
  };

  await interaction.editReply({ embeds: [embed], allowedMentions: { parse: [] } });
}

async function handleSetupStatus(interaction, guild) {
  const state = ranks.resolveGuildState(guild);
  const fields = [];

  for (const tier of Object.values(config.tiers)) {
    const tierState = state.tiers[tier.key];
    const lines = [];
    if (tier.roleName) {
      lines.push(
        tierState.roleId
          ? `**Division role:** <@&${tierState.roleId}>`
          : `**Division role:** ❌ \`${tier.roleName}\` not found`,
      );
    }
    for (const entry of state.chain.filter((item) => item.tier === tier.key)) {
      lines.push(
        entry.role
          ? `✅ ${roleMention(entry)}`
          : `❌ \`${entry.name}\` not found`,
      );
    }
    fields.push({
      name: `${tier.emoji} ${tier.label}`,
      value: truncate(lines.join('\n'), 1024),
      inline: false,
    });
  }

  const infractions = state.infractions || [];
  const infractionLines = infractions.map((entry) => {
    if (!entry.roleId) return `❌ \`${entry.name}\` not found — run \`/setup run\` to create it`;
    const colorOk = Number(entry.role.color) === config.colors.error;
    return `✅ ${roleMention(entry)}${colorOk ? '' : ' ⚠️ colour is not red'}`;
  });
  fields.push({
    name: '🚩 Infractions (all red)',
    value: truncate(infractionLines.join('\n'), 1024),
    inline: false,
  });

  const me = guild.members.me;
  const blocked = botBlockedRoles(guild, state);
  const myRole = me?.roles?.highest;
  const warnings = [];
  const linkedCount = state.chain.filter((entry) => entry.roleId).length;
  const infractionsReady = infractions.filter(
    (entry) => entry.roleId && Number(entry.role.color) === config.colors.error,
  ).length;
  if (!linkedCount) warnings.push('No rank roles are linked yet. Run `/setup run`.');
  if (infractionsReady < infractions.length) {
    warnings.push(
      `Only ${infractionsReady}/${infractions.length} infraction roles are ready. Run \`/setup run\` to create or recolour them.`,
    );
  }
  if (blocked.length) {
    warnings.push(
      `My role (${myRole ? `<@&${myRole.id}>` : 'unknown'}) is not above: ${blocked
        .map((role) => `<@&${role.id}>`)
        .join(', ')}`,
    );
  }
  if (me && !me.permissions.has(PermissionFlagsBits.ManageRoles)) {
    warnings.push('I do not have **Manage Roles**.');
  }

  const logChannels = Object.entries(config.channels).map(([kind, target]) => ({
    kind,
    target,
    channel: findLogChannel(guild, target),
  }));
  for (const item of logChannels) {
    if (!item.channel) {
      warnings.push(
        `Log channel ${logChannelLabel(item.target)} was not found — create it or set ${item.kind.toUpperCase()}_CHANNEL_ID.`,
      );
    }
  }

  fields.push({
    name: 'Log channels',
    value: truncate(
      logChannels
        .map((item) => {
          const command = item.kind === 'promotions' ? '`/promote`' : '`/demote`';
          return item.channel
            ? `${command} → <#${item.channel.id}>`
            : `${command} → ❌ ${logChannelLabel(item.target)} not found`;
        })
        .concat('`/infract` → no channel post (private reply only)')
        .join('\n'),
      1024,
    ),
    inline: false,
  });

  fields.push({
    name: 'Bot role & managers',
    value: truncate(
      [
        `**My highest role:** ${myRole ? `<@&${myRole.id}>` : 'unknown'} (position ${myRole?.position ?? '?'})`,
        `**Ranks linked:** ${linkedCount}/${state.chain.length}`,
        `**Infraction roles ready:** ${infractionsReady}/${infractions.length}`,
        '**Can promote/demote/infract:** server owner, Manage Roles, Ownership ranks/role, High Rank role, and any role in `MANAGER_ROLE_NAMES`' +
          (config.managerRoleNames.length ? ` (${config.managerRoleNames.join(', ')})` : ''),
        ...warnings.map((warning) => `⚠️ ${warning}`),
      ].join('\n'),
      1024,
    ),
    inline: false,
  });

  await replyPrivate(interaction, {
    embeds: [
      {
        color: warnings.length ? config.colors.warning : config.colors.success,
        title: '⚙️ Rank Chain Setup Status',
        fields,
        footer: { text: 'Run /setup run to link roles & prepare infraction roles • /setup sync for division roles' },
      },
    ],
  });
}

async function handleSetupSync(interaction, guild) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const me = guild.members.me;
  if (!me || !me.permissions.has(PermissionFlagsBits.ManageRoles)) {
    await interaction.editReply({
      embeds: [
        errorEmbed(
          'I need **Manage Roles** to sync division roles. Re-invite me with the link in README.md, then try again.',
        ),
      ],
    });
    return;
  }

  const { state, missing } = ranks.linkGuildRoles(guild);
  const missingDivisions = Object.values(state.tiers).filter(
    (tier) => tier.roleName && !tier.roleId,
  );
  if (missingDivisions.length) {
    await interaction.editReply({
      embeds: [
        errorEmbed(
          `These division roles were not found, so I cannot sync yet: ${missingDivisions
            .map((tier) => `\`${tier.roleName}\``)
            .join(', ')}. Create them and run \`/setup run\`.`,
        ),
      ],
      allowedMentions: { parse: [] },
    });
    return;
  }
  if (!state.chain.some((entry) => entry.roleId)) {
    await interaction.editReply({
      embeds: [errorEmbed('No rank roles were found. Run `/setup run` first.')],
    });
    return;
  }

  let members;
  let fetchNote = '';
  try {
    members = await guild.members.fetch();
  } catch (error) {
    members = guild.members.cache;
    fetchNote = `Could not fetch every member (${error.message}); only cached members were checked.`;
  }

  const myTop = me.roles?.highest?.position ?? 0;
  const actorTag = memberTag(interaction.user);
  const reason = `Rank division sync by ${actorTag}`;
  let checked = 0;
  let updated = 0;
  let alreadyCorrect = 0;
  let failed = 0;
  const failures = [];

  for (const member of members.values()) {
    if (member.user?.bot) continue;
    checked += 1;

    const changes = ranks.divisionChangesForRoles(state, member.roles.cache.keys());
    if (!changes.addRoleIds.length && !changes.removeRoleIds.length) {
      alreadyCorrect += 1;
      continue;
    }

    const touched = [...changes.addRoleIds, ...changes.removeRoleIds]
      .map((roleId) => guild.roles.cache.get(roleId))
      .filter(Boolean);
    const memberTop = member.roles?.highest?.position ?? 0;
    if (memberTop >= myTop || touched.some((role) => role.position >= myTop)) {
      failed += 1;
      if (failures.length < 5) failures.push(`${memberTag(member.user)} — my role is too low`);
      continue;
    }

    try {
      if (changes.addRoleIds.length) await member.roles.add(changes.addRoleIds, reason);
      if (changes.removeRoleIds.length) await member.roles.remove(changes.removeRoleIds, reason);
      updated += 1;
    } catch (error) {
      failed += 1;
      if (failures.length < 5) failures.push(`${memberTag(member.user)} — ${error.message}`);
    }
  }

  const fields = [
    {
      name: 'Summary',
      value: [
        `**Checked:** ${checked} member(s)`,
        `**Division roles updated:** ${updated}`,
        `**Already correct:** ${alreadyCorrect}`,
        `**Failed:** ${failed}`,
      ].join('\n'),
      inline: true,
    },
  ];
  if (missing.length) {
    fields.push({
      name: `Missing roles (${missing.length})`,
      value: truncate(missingRoleLines(missing), 1024),
      inline: false,
    });
  }
  if (fetchNote) fields.push({ name: 'Note', value: fetchNote, inline: false });
  if (failures.length) {
    fields.push({
      name: 'Failures (first 5)',
      value: truncate(failures.join('\n'), 1024),
      inline: false,
    });
  }

  const clean = failed === 0 && !missing.length;
  await interaction.editReply({
    embeds: [
      {
        color: clean ? config.colors.success : config.colors.warning,
        title: clean ? '✅ Division roles synced' : '⚠️ Division role sync finished with issues',
        description: 'Every member’s team/division role now matches their highest rank role.',
        fields,
        footer: { text: 'Rank roles themselves were not changed' },
      },
    ],
    allowedMentions: { parse: [] },
  });
}

async function handleSetupCommand(interaction) {
  const guild = interaction.guild;
  if (!guild) {
    await replyPrivate(interaction, errorEmbed('This command only works inside a server.'));
    return;
  }
  const actor = await getMember(guild, interaction.user.id);
  if (!canUseSetup(actor, guild)) {
    await replyPrivate(
      interaction,
      errorEmbed('You need **Manage Server** (or be the server owner) to use `/setup`.'),
    );
    return;
  }
  const sub = interaction.options.getSubcommand();
  if (sub === 'run') return handleSetupRun(interaction, guild);
  if (sub === 'status') return handleSetupStatus(interaction, guild);
  if (sub === 'sync') return handleSetupSync(interaction, guild);
}

// ---------------------------------------------------------------------------
// /syncprefix
// ---------------------------------------------------------------------------

async function handleSyncPrefix(interaction) {
  const guild = interaction.guild;
  if (!guild) {
    await replyPrivate(interaction, errorEmbed('This command only works inside a server.'));
    return;
  }
  const actor = await getMember(guild, interaction.user.id);
  if (!canUseSetup(actor, guild)) {
    await replyPrivate(
      interaction,
      errorEmbed('You need **Manage Server** (or be the server owner) to use `/syncprefix`.'),
    );
    return;
  }
  if (!prefixManager) {
    await replyPrivate(interaction, errorEmbed('The prefix manager is not ready yet. Try again in a moment.'));
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const me = guild.members.me;
  if (!me || !me.permissions.has(PermissionFlagsBits.ManageNicknames)) {
    await replyEdit(
      interaction,
      errorEmbed(
        'I need **Manage Nicknames** to update rank prefixes. Grant it to my role (or re-invite me with the link in README.md), then try again.',
      ),
    );
    return;
  }

  const targetUser = interaction.options.getUser('user');
  if (targetUser) {
    const result = await prefixManager.syncUser(guild, targetUser.id, {
      reason: `Rank prefix sync by ${memberTag(interaction.user)}`,
    });
    if (result.status === 'updated') {
      await replyEdit(
        interaction,
        successEmbed(
          `Updated ${targetUser}’s nickname to **${result.to}**${result.prefix ? ` (prefix \`${result.prefix}\`)` : ' (no rank prefix)'}.`,
        ),
      );
    } else if (result.status === 'unchanged') {
      await replyEdit(
        interaction,
        successEmbed(
          `${targetUser} already has the right nickname (${result.nickname ? `**${result.nickname}**` : 'none — no rank'}).`,
        ),
      );
    } else if (result.status === 'skipped') {
      await replyEdit(interaction, warningEmbed(`Skipped ${targetUser}: ${result.reason}.`));
    } else {
      await replyEdit(
        interaction,
        warningEmbed(`Could not rename ${targetUser}: ${result.error || 'unknown error'}`),
      );
    }
    return;
  }

  const summary = await prefixManager.syncGuild(guild, {
    reason: `Rank prefix sync by ${memberTag(interaction.user)}`,
  });
  const fields = [
    {
      name: 'Summary',
      value: [
        `**Checked:** ${summary.total} member(s)`,
        `**Updated:** ${summary.updated}`,
        `**Already correct:** ${summary.unchanged}`,
        `**Skipped:** ${summary.skipped}`,
        `**Failed:** ${summary.failed}`,
      ].join('\n'),
      inline: true,
    },
    {
      name: `Prefix roles found (${summary.prefixRoles})`,
      value: truncate(
        Object.entries(RANK_PREFIXES)
          .map(([, prefix]) => `\`${prefix}\``)
          .join(' · '),
        1024,
      ),
      inline: false,
    },
  ];
  if (summary.failures.length) {
    fields.push({
      name: 'Skipped / failed (first 10)',
      value: truncate(summary.failures.join('\n'), 1024),
      inline: false,
    });
  }
  if (!config.prefixes.enabled) {
    fields.push({
      name: 'Note',
      value: 'Automatic prefix updates are off (`RANK_PREFIX_ENABLED=false`); `/syncprefix` still works manually.',
      inline: false,
    });
  }
  const clean = summary.failed === 0;
  await replyEdit(interaction, {
    embeds: [
      {
        color: clean ? config.colors.success : config.colors.warning,
        title: clean ? '✅ Rank prefixes synced' : '⚠️ Rank prefix sync finished with issues',
        description: 'Ranked members now have `PREFIX | Name` nicknames; everyone else has any stale prefix removed.',
        fields,
        footer: { text: 'No rank roles were changed' },
      },
    ],
    allowedMentions: { parse: [] },
  });
}

async function syncMemberPrefix(guild, userId, reason) {
  if (!prefixManager || !config.prefixes.enabled) return null;
  try {
    return await prefixManager.syncUser(guild, userId, { reason });
  } catch (error) {
    console.warn('Rank prefix update failed:', error.message || error);
    return { status: 'failed', error: error.message || 'unknown error' };
  }
}

// ---------------------------------------------------------------------------
// /ssu — Server Start Up session polls
// ---------------------------------------------------------------------------

async function handleSsuCommand(interaction) {
  const guild = interaction.guild;
  if (!guild) {
    await replyPrivate(interaction, errorEmbed('This command only works inside a server.'));
    return;
  }
  const actor = await getMember(guild, interaction.user.id);
  if (!canHostSsu(actor, guild)) {
    await replyPrivate(
      interaction,
      errorEmbed(
        'Only staff can host an SSU. You need a staff rank, the **Staff Team** role, or **Manage Server / Manage Messages / Manage Roles**.',
      ),
    );
    return;
  }
  if (!ssuManager) {
    await replyPrivate(interaction, errorEmbed('The SSU manager is not ready yet. Try again in a moment.'));
    return;
  }

  const required = interaction.options.getInteger('users', true);
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const result = await ssuManager.createPoll(guild, interaction.user, required);
  if (!result.ok) {
    await replyEdit(interaction, errorEmbed(result.error));
    return;
  }

  const count = result.poll.required;
  await replyEdit(
    interaction,
    successEmbed(
      [
        `✅ Session poll posted in <#${result.channel.id}> for **${count}** attendee${count === 1 ? '' : 's'}.`,
        `You are the session host, <@${interaction.user.id}>.`,
        `Once it fills, attendees are pinged in the poll channel and the **${config.ssu.pingRoleName}** role is pinged in ${logChannelLabel(config.ssu.startChannel)}.`,
      ].join('\n'),
    ),
  );
}

async function handleSsuAttend(interaction, parsed) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  if (!ssuManager) {
    await replyEdit(interaction, errorEmbed('The SSU manager is not ready yet. Try again in a moment.'));
    return;
  }
  const result = await ssuManager.handleAttend({
    guild: interaction.guild,
    pollId: parsed.pollId,
    userId: interaction.user.id,
    message: interaction.message,
  });
  if (!result.ok) {
    await replyEdit(interaction, errorEmbed(result.error));
    return;
  }

  const count = result.poll.attendees.length;
  const total = result.poll.required;
  let line;
  if (result.full) {
    line = `✅ You’re in — the poll is now full (**${count}/${total}**)! Attendees were pinged to join Emergency Hamburg in-game.`;
  } else if (result.removed) {
    line = `↩️ You removed your attendance (**${count}/${total}**).`;
  } else {
    const remaining = Math.max(0, total - count);
    line = `✅ You’re attending (**${count}/${total}**). Waiting for ${remaining} more attendee${remaining === 1 ? '' : 's'}.`;
  }

  const warnings = result.warnings || [];
  const text = [line, ...warnings.map((warning) => `⚠️ ${warning}`)].join('\n');
  await replyEdit(interaction, (warnings.length ? warningEmbed : successEmbed)(text));
}

// ---------------------------------------------------------------------------
// /promote and /demote
// ---------------------------------------------------------------------------

async function handlePromoteDemote(interaction, direction) {
  const guild = interaction.guild;
  if (!guild) {
    await replyPrivate(interaction, errorEmbed('This command only works inside a server.'));
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const verb = direction === 'promote' ? 'promote' : 'demote';
  const pastVerb = direction === 'promote' ? 'promoted' : 'demoted';
  const targetUser = interaction.options.getUser('user', true);
  const reason = (interaction.options.getString('reason') || '').trim();

  const target = await getMember(guild, targetUser.id);
  if (!target) {
    await replyEdit(interaction, errorEmbed(`**${memberTag(targetUser)}** is not in this server.`));
    return;
  }

  const actor = await getMember(guild, interaction.user.id);
  if (!actor) {
    await replyEdit(interaction, errorEmbed('I could not find your member in this server.'));
    return;
  }

  const state = ranks.resolveGuildState(guild);

  if (!canManageRanks(actor, guild, state)) {
    await replyEdit(
      interaction,
      errorEmbed(
        `You cannot ${verb} members. You need **Manage Roles**, an **Ownership** rank/role, or the **High Rank** role.`,
      ),
    );
    return;
  }

  if (target.id === client.user?.id) {
    await replyEdit(interaction, errorEmbed('I cannot change my own rank.'));
    return;
  }
  if (target.id === actor.id) {
    await replyEdit(interaction, errorEmbed(`You cannot ${verb} yourself.`));
    return;
  }
  if (target.id === guild.ownerId) {
    await replyEdit(
      interaction,
      errorEmbed('The server owner’s rank cannot be changed with `/promote` or `/demote`.'),
    );
    return;
  }

  const change = ranks.computeRankChange(state, target.roles.cache.keys(), direction);
  if (!change.ok) {
    let message;
    switch (change.code) {
      case 'highest_rank':
        message = `${target} is already at the highest rank (${roleMention(change.currentRank)}).`;
        break;
      case 'no_rank':
        message = `${target} has no rank to demote.`;
        break;
      case 'missing_target_role':
        message = `The role for **${change.targetRank.name}** was not found in this server. Run \`/setup status\` to see missing roles.`;
        break;
      case 'missing_group_role':
        message = `The division role **${change.tier.roleName}** was not found in this server. Run \`/setup status\` to see missing roles.`;
        break;
      case 'no_change':
        message = `${target} already has the roles for that rank.`;
        break;
      default:
        message = 'I could not work out the rank change. Run `/setup status` to check the rank chain.';
    }
    await replyEdit(interaction, errorEmbed(message));
    return;
  }

  // Ownership rank changes are reserved for the actual server owner.
  const touchesOwnership =
    change.currentRank?.tier === 'ownership' || change.targetRank?.tier === 'ownership';
  if (touchesOwnership && actor.id !== guild.ownerId) {
    await replyEdit(
      interaction,
      errorEmbed('Only the server owner can change **Ownership** ranks.'),
    );
    return;
  }

  const actorIsOwner = actor.id === guild.ownerId;
  const actorTop = actor.roles?.highest?.position ?? 0;
  const targetTop = target.roles?.highest?.position ?? 0;

  // The actor must outrank the target and every role they are granting.
  if (!actorIsOwner) {
    if (actorTop <= targetTop) {
      await replyEdit(
        interaction,
        errorEmbed(`${target} has an equal or higher role than you, so you cannot ${verb} them.`),
      );
      return;
    }
    for (const roleId of change.addRoleIds) {
      const role = guild.roles.cache.get(roleId);
      if (role && role.position >= actorTop) {
        await replyEdit(
          interaction,
          errorEmbed(
            `You cannot ${verb} ${target} to a rank at or above your own highest role (${role}).`,
          ),
        );
        return;
      }
    }
  }

  // The bot must outrank the target and every role it has to add or remove.
  const me = guild.members.me;
  if (!me) {
    await replyEdit(interaction, errorEmbed('I could not find my own member in this server.'));
    return;
  }
  if (!me.permissions.has(PermissionFlagsBits.ManageRoles)) {
    await replyEdit(
      interaction,
      errorEmbed(
        'I need **Manage Roles** to change ranks. Re-invite me with the link in README.md, or grant Manage Roles to my role.',
      ),
    );
    return;
  }
  const myTop = me.roles?.highest?.position ?? 0;
  if (myTop <= targetTop) {
    await replyEdit(
      interaction,
      errorEmbed(
        `My role (${me.roles.highest}) is not higher than ${target}’s highest role. Move my bot role above theirs and try again.`,
      ),
    );
    return;
  }
  const blocked = [...change.addRoleIds, ...change.removeRoleIds]
    .map((roleId) => guild.roles.cache.get(roleId))
    .filter((role) => role && role.position >= myTop);
  if (blocked.length) {
    await replyEdit(
      interaction,
      errorEmbed(
        `I cannot manage ${blocked
          .map((role) => role.toString())
          .join(', ')} because my role is not above ${blocked.length > 1 ? 'them' : 'it'}. Move my bot role higher (above every rank and division role) and try again.`,
      ),
    );
    return;
  }

  const auditReason = `${reason || `Rank ${direction}`} (by ${memberTag(interaction.user)})`.slice(
    0,
    500,
  );

  try {
    if (change.addRoleIds.length) await target.roles.add(change.addRoleIds, auditReason);
    if (change.removeRoleIds.length) await target.roles.remove(change.removeRoleIds, auditReason);
  } catch (error) {
    console.error(`Failed to ${verb} ${target.user?.tag || target.id}:`, error);
    await replyEdit(
      interaction,
      errorEmbed(`Discord rejected the role update: ${truncate(error.message, 300)}`),
    );
    return;
  }

  const prefixResult = await syncMemberPrefix(
    guild,
    target.id,
    `Rank ${direction} by ${memberTag(interaction.user)}`,
  );

  const removedBelowLowest = direction === 'demote' && !change.targetRank;
  const title =
    direction === 'promote'
      ? '✅ Promoted'
      : removedBelowLowest
        ? '✅ Rank removed'
        : '✅ Demoted';

  const embed = {
    color: config.colors.success,
    title,
    description:
      direction === 'promote'
        ? `${target} was promoted from ${roleMention(change.currentRank)} to ${roleMention(change.targetRank)}.`
        : removedBelowLowest
          ? `${target} was demoted from ${roleMention(change.currentRank)} and now has **no rank**.`
          : `${target} was demoted from ${roleMention(change.currentRank)} to ${roleMention(change.targetRank)}.`,
    fields: [
      { name: 'Previous rank', value: roleMention(change.currentRank), inline: true },
      {
        name: 'New rank',
        value: change.targetRank ? roleMention(change.targetRank) : 'No rank',
        inline: true,
      },
      { name: 'Team / division', value: tierMention(change.targetTier), inline: true },
      { name: 'Reason', value: truncate(reason || 'No reason provided', 1024), inline: false },
      {
        name: 'Nickname',
        value:
          prefixResult?.status === 'updated'
            ? `\`${prefixResult.to}\``
            : prefixResult?.status === 'unchanged'
              ? prefixResult.nickname
                ? `\`${prefixResult.nickname}\` (already correct)`
                : 'No prefix (no rank)'
              : prefixResult?.status === 'failed'
                ? `⚠️ Could not update: ${truncate(prefixResult.error || 'unknown error', 200)}`
                : prefixResult
                  ? `⚠️ ${truncate(prefixResult.reason || 'Not updated', 200)}`
                  : 'Automatic prefix updates are disabled',
        inline: false,
      },
    ],
    footer: { text: `${direction === 'promote' ? 'Promoted' : 'Demoted'} by ${memberTag(interaction.user)}` },
  };

  // /promote posts in #promotions; /demote posts in #infractions.
  const isPromote = direction === 'promote';
  const logKind = isPromote ? 'promotions' : 'infractions';
  const logEmbed = {
    color: isPromote
      ? config.colors.success
      : removedBelowLowest
        ? config.colors.neutral
        : config.colors.warning,
    title: isPromote ? '✅ Promotion' : removedBelowLowest ? '⛔ Rank removed' : '🔻 Demotion',
    description: embed.description,
    fields: [
      ...embed.fields,
      {
        name: isPromote ? 'Promoted by' : 'Demoted by',
        value: `${interaction.user} (${memberTag(interaction.user)})`,
        inline: false,
      },
    ],
    timestamp: new Date().toISOString(),
  };
  const logResult = await sendGuildLog(guild, logKind, logEmbed, target.id);
  if (!logResult.ok) {
    embed.fields.push({
      name: '⚠️ Log channel',
      value: `Could not post in ${logChannelLabel(config.channels[logKind])}: ${logResult.reason}`,
      inline: false,
    });
  }

  await replyEdit(interaction, { embeds: [embed] });
}

// ---------------------------------------------------------------------------
// /infract
// ---------------------------------------------------------------------------

async function handleInfract(interaction) {
  const guild = interaction.guild;
  if (!guild) {
    await replyPrivate(interaction, errorEmbed('This command only works inside a server.'));
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const targetUser = interaction.options.getUser('user', true);
  const chosenKey = interaction.options.getString('type') || null;
  const reason = (interaction.options.getString('reason') || '').trim();

  const target = await getMember(guild, targetUser.id);
  if (!target) {
    await replyEdit(interaction, errorEmbed(`**${memberTag(targetUser)}** is not in this server.`));
    return;
  }

  const actor = await getMember(guild, interaction.user.id);
  if (!actor) {
    await replyEdit(interaction, errorEmbed('I could not find your member in this server.'));
    return;
  }

  const state = ranks.resolveGuildState(guild);

  if (!canManageRanks(actor, guild, state)) {
    await replyEdit(
      interaction,
      errorEmbed(
        'You cannot infract members. You need **Manage Roles**, an **Ownership** rank/role, or the **High Rank** role.',
      ),
    );
    return;
  }

  if (target.id === client.user?.id) {
    await replyEdit(interaction, errorEmbed('I cannot infract myself.'));
    return;
  }
  if (target.id === actor.id) {
    await replyEdit(interaction, errorEmbed('You cannot infract yourself.'));
    return;
  }
  if (target.id === guild.ownerId) {
    await replyEdit(interaction, errorEmbed('The server owner cannot be given an infraction.'));
    return;
  }

  const change = ranks.computeInfractionChange(state, target.roles.cache.keys(), chosenKey);
  if (!change.ok) {
    let message;
    switch (change.code) {
      case 'max_infractions':
        message = `${target} already has the highest infraction (${roleMention(change.current)}). Use the \`type\` option to pick a different infraction.`;
        break;
      case 'missing_infraction_role':
        message = `The role for **${change.target.name}** does not exist yet. Run \`/setup run\` to create the infraction roles.`;
        break;
      case 'no_change':
        message = `${target} already has ${roleMention(change.target)}.`;
        break;
      default:
        message = 'I could not work out the infraction. Run `/setup status` to check the infraction roles.';
    }
    await replyEdit(interaction, errorEmbed(message));
    return;
  }

  const actorIsOwner = actor.id === guild.ownerId;
  const actorTop = actor.roles?.highest?.position ?? 0;
  const targetTop = target.roles?.highest?.position ?? 0;

  // The actor must outrank the target and the infraction role being given.
  if (!actorIsOwner) {
    if (actorTop <= targetTop) {
      await replyEdit(
        interaction,
        errorEmbed(`${target} has an equal or higher role than you, so you cannot infract them.`),
      );
      return;
    }
    for (const roleId of change.addRoleIds) {
      const role = guild.roles.cache.get(roleId);
      if (role && role.position >= actorTop) {
        await replyEdit(
          interaction,
          errorEmbed(
            `You cannot give ${target} ${role} because it is at or above your own highest role.`,
          ),
        );
        return;
      }
    }
  }

  const me = guild.members.me;
  if (!me) {
    await replyEdit(interaction, errorEmbed('I could not find my own member in this server.'));
    return;
  }
  if (!me.permissions.has(PermissionFlagsBits.ManageRoles)) {
    await replyEdit(
      interaction,
      errorEmbed(
        'I need **Manage Roles** to apply infractions. Re-invite me with the link in README.md, or grant Manage Roles to my role.',
      ),
    );
    return;
  }
  const myTop = me.roles?.highest?.position ?? 0;
  if (myTop <= targetTop) {
    await replyEdit(
      interaction,
      errorEmbed(
        `My role (${me.roles.highest}) is not higher than ${target}’s highest role. Move my bot role above theirs and try again.`,
      ),
    );
    return;
  }
  const blocked = [...change.addRoleIds, ...change.removeRoleIds]
    .map((roleId) => guild.roles.cache.get(roleId))
    .filter((role) => role && role.position >= myTop);
  if (blocked.length) {
    await replyEdit(
      interaction,
      errorEmbed(
        `I cannot manage ${blocked
          .map((role) => role.toString())
          .join(', ')} because my role is not above ${blocked.length > 1 ? 'them' : 'it'}. Move my bot role higher (above every infraction and rank role) and try again.`,
      ),
    );
    return;
  }

  const auditReason = `${reason || `Infraction: ${change.target.name}`} (by ${memberTag(interaction.user)})`.slice(
    0,
    500,
  );

  try {
    if (change.addRoleIds.length) await target.roles.add(change.addRoleIds, auditReason);
    if (change.removeRoleIds.length) await target.roles.remove(change.removeRoleIds, auditReason);
  } catch (error) {
    console.error(`Failed to infract ${target.user?.tag || target.id}:`, error);
    await replyEdit(
      interaction,
      errorEmbed(`Discord rejected the role update: ${truncate(error.message, 300)}`),
    );
    return;
  }

  const embed = {
    color: config.colors.error,
    title: '🚩 Infraction applied',
    description: `${target} was given ${roleMention(change.target)}.`,
    fields: [
      {
        name: 'Previous infraction',
        value: change.current ? roleMention(change.current) : 'None',
        inline: true,
      },
      { name: 'New infraction', value: roleMention(change.target), inline: true },
      { name: 'Reason', value: truncate(reason || 'No reason provided', 1024), inline: false },
    ],
    footer: { text: `Infraction given by ${memberTag(interaction.user)}` },
  };

  await replyEdit(interaction, { embeds: [embed] });
}

// ---------------------------------------------------------------------------
// /apply and staff application panel
// ---------------------------------------------------------------------------

async function handleApplyCommand(interaction) {
  const guild = interaction.guild;
  if (!guild) {
    await replyPrivate(interaction, errorEmbed('This command only works inside a server.'));
    return;
  }
  if (!applicationManager) {
    await replyPrivate(interaction, errorEmbed('Staff applications are not ready yet. Try again in a moment.'));
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const sub = interaction.options.getSubcommand();

  if (sub === 'setup') {
    const actor = await getMember(guild, interaction.user.id);
    if (!canUseSetup(actor, guild)) {
      await replyEdit(
        interaction,
        errorEmbed('You need **Manage Server** (or be the server owner) to post the application panel.'),
      );
      return;
    }
    const channel = findLogChannel(guild, config.channels.becomeStaff);
    if (!channel) {
      await replyEdit(
        interaction,
        errorEmbed(
          `I could not find ${logChannelLabel(config.channels.becomeStaff)}. Create it or set \`BECOME_STAFF_CHANNEL_ID\`.`,
        ),
      );
      return;
    }
    try {
      const sent = await channel.send(buildPanelPayload());
      const link = `https://discord.com/channels/${guild.id}/${channel.id}/${sent.id}`;
      await replyEdit(
        interaction,
        successEmbed(`Staff application panel posted in <#${channel.id}>.\n[Open the message](${link})`),
      );
    } catch (error) {
      await replyEdit(
        interaction,
        errorEmbed(
          `Could not post the panel in <#${channel.id}>: ${truncate(error.message || 'unknown error', 200)}`,
        ),
      );
    }
    return;
  }

  if (sub === 'cancel') {
    const result = await applicationManager.cancelApplication(guild, interaction.user.id);
    if (!result.ok) {
      await replyEdit(interaction, errorEmbed(result.error));
      return;
    }
    await replyEdit(
      interaction,
      successEmbed('Your staff application was cancelled and the channel was closed.'),
    );
    return;
  }

  await replyEdit(interaction, errorEmbed('Unknown /apply subcommand.'));
}

async function handleApplyButton(interaction) {
  const guild = interaction.guild;
  if (!guild) {
    await replyPrivate(interaction, errorEmbed('Applications can only be started inside the server.'));
    return;
  }
  if (config.guildId && guild.id !== config.guildId) {
    await replyPrivate(interaction, errorEmbed('Staff applications are not enabled in this server.'));
    return;
  }
  if (!applicationManager) {
    await replyPrivate(interaction, errorEmbed('Staff applications are not ready yet. Try again in a moment.'));
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const result = await applicationManager.startApplication(guild, interaction.user);
  if (!result.ok) {
    const payload = errorEmbed(result.error);
    if (result.channelId) {
      payload.fields = [
        { name: 'Your application', value: `<#${result.channelId}>`, inline: false },
      ];
    }
    await replyEdit(interaction, payload);
    return;
  }

  await replyEdit(
    interaction,
    successEmbed(
      `Application started! Head to <#${result.channel.id}> to answer the questions.`,
    ),
  );
}

// ---------------------------------------------------------------------------
// Staff application review (Accept / Deny on the posted application)
// ---------------------------------------------------------------------------

async function loadReviewContext(interaction, { userId, messageId }) {
  const guild = interaction.guild;
  if (!guild) {
    await replyPrivate(interaction, errorEmbed('Applications can only be reviewed inside the server.'));
    return null;
  }
  if (!applicationManager) {
    await replyPrivate(interaction, errorEmbed('Staff applications are not ready yet. Try again in a moment.'));
    return null;
  }
  const actor = await getMember(guild, interaction.user.id);
  if (!canReviewApplications(actor, guild)) {
    await replyPrivate(
      interaction,
      errorEmbed(
        'Only Ownership (server owner, Manage Server, an Ownership rank, or the Ownership role) can review applications.',
      ),
    );
    return null;
  }
  const review = applicationManager.getReview(messageId);
  if (!review) {
    await replyPrivate(interaction, errorEmbed('This application is not tracked anymore.'));
    return null;
  }
  if (String(review.userId) !== String(userId)) {
    await replyPrivate(interaction, errorEmbed('These buttons do not match this application.'));
    return null;
  }
  if (review.status !== 'pending') {
    await replyPrivate(
      interaction,
      errorEmbed(`This application was already ${review.status}.`),
    );
    return null;
  }
  return review;
}

async function handleReviewAccept(interaction, parsed) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const review = await loadReviewContext(interaction, {
    userId: parsed.userId,
    messageId: interaction.message?.id,
  });
  if (!review) return;

  const result = await applicationManager.decideReview({
    guild: interaction.guild,
    messageId: interaction.message.id,
    decision: 'accepted',
    reviewerId: interaction.user.id,
  });
  if (!result.ok) {
    await replyEdit(interaction, errorEmbed(result.error));
    return;
  }
  const prefixResult = await syncMemberPrefix(
    interaction.guild,
    review.userId,
    `Staff application accepted by ${memberTag(interaction.user)}`,
  );
  const roleNames = (result.grantedRoles || []).map((role) => `<@&${role.id}>`).join(', ');
  const lines = [
    `✅ Application accepted. Gave ${roleNames || 'the staff roles'} to <@${review.userId}>${
      result.addedRoles === 0 ? ' (they already had them)' : ''
    }.`,
    'Contact them with the next steps.',
  ];
  if (prefixResult?.status === 'updated') {
    lines.push(`Nickname set to **${prefixResult.to}**.`);
  } else if (prefixResult?.status === 'failed') {
    lines.push(`⚠️ Could not update their nickname: ${truncate(prefixResult.error || 'unknown error', 200)}`);
  } else if (prefixResult?.status === 'skipped') {
    lines.push(`⚠️ Nickname not changed: ${prefixResult.reason}.`);
  }
  if (!result.edited) lines.push('⚠️ I could not update the application post.');
  await replyEdit(interaction, successEmbed(lines.join('\n')));
}

async function handleReviewDenyButton(interaction, parsed) {
  const review = await loadReviewContext(interaction, {
    userId: parsed.userId,
    messageId: interaction.message?.id,
  });
  if (!review) return;

  await interaction.showModal(buildReviewModal(parsed.userId, interaction.message.id));
}

async function handleReviewDenySubmit(interaction, parsed) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const messageId = parsed.messageId || interaction.message?.id;
  const review = await loadReviewContext(interaction, {
    userId: parsed.userId,
    messageId,
  });
  if (!review) return;

  let reason = '';
  try {
    reason = interaction.fields.getTextInputValue('reason') || '';
  } catch {
    reason = '';
  }

  const result = await applicationManager.decideReview({
    guild: interaction.guild,
    messageId,
    decision: 'denied',
    reviewerId: interaction.user.id,
    reason,
  });
  if (!result.ok) {
    await replyEdit(interaction, errorEmbed(result.error));
    return;
  }

  const lines = [`❌ Application denied${result.review.reason ? ' (reason included)' : ''}.`];
  if (result.dmSent) {
    lines.push(`<@${review.userId}> was notified by DM.`);
  } else {
    lines.push(
      `⚠️ I could not DM <@${review.userId}> (they may have DMs closed): ${result.dmError || 'unknown error'}`,
    );
  }
  if (!result.edited) lines.push('⚠️ I could not update the application post.');
  await replyEdit(interaction, (result.dmSent ? successEmbed : warningEmbed)(lines.join('\n')));
}

// ---------------------------------------------------------------------------
// Other commands
// ---------------------------------------------------------------------------

async function handleCommand(interaction) {
  switch (interaction.commandName) {
    case 'help':
      await interaction.reply({ embeds: [buildHelpEmbed()], allowedMentions: { parse: [] } });
      break;

    case 'ping': {
      const sent = await interaction.reply({
        embeds: [textEmbed('Pinging...')],
        fetchReply: true,
      });
      const roundtrip = sent.createdTimestamp - interaction.createdTimestamp;
      await interaction.editReply({
        embeds: [
          textEmbed(
            `🏓 **Pong!**\n**Roundtrip:** ${roundtrip}ms\n**WebSocket:** ${Math.round(client.ws.ping)}ms`,
          ),
        ],
      });
      break;
    }

    case 'version':
      await replyPrivate(interaction, {
        embeds: [
          {
            color: config.colors.accent,
            title: '🚨 Emergency Hamburg Rank Bot',
            fields: [
              { name: 'Version', value: `v${BOT_VERSION}`, inline: true },
              { name: 'Uptime', value: `${Math.floor((client.uptime || 0) / 1000)}s`, inline: true },
              { name: 'Servers', value: String(client.guilds.cache.size), inline: true },
              { name: 'discord.js', value: discordJsVersion, inline: true },
              { name: 'Node.js', value: process.version, inline: true },
            ],
            footer: { text: 'Emergency Hamburg Rank Chain Bot' },
          },
        ],
      });
      break;

    case 'ranks': {
      if (!interaction.guild) {
        await replyPrivate(interaction, errorEmbed('This command only works inside a server.'));
        break;
      }
      const state = ranks.resolveGuildState(interaction.guild);
      await interaction.reply({
        embeds: [buildRankChainEmbed(state)],
        allowedMentions: { parse: [] },
      });
      break;
    }

    case 'rank': {
      const guild = interaction.guild;
      if (!guild) {
        await replyPrivate(interaction, errorEmbed('This command only works inside a server.'));
        break;
      }
      const user = interaction.options.getUser('user') || interaction.user;
      const member = await getMember(guild, user.id);
      if (!member) {
        await replyPrivate(
          interaction,
          errorEmbed(`**${memberTag(user)}** is not in this server.`),
        );
        break;
      }
      const state = ranks.resolveGuildState(guild);
      await interaction.reply({
        embeds: [buildMemberRankEmbed(member, state)],
        allowedMentions: { parse: [] },
      });
      break;
    }

    case 'promote':
      await handlePromoteDemote(interaction, 'promote');
      break;

    case 'demote':
      await handlePromoteDemote(interaction, 'demote');
      break;

    case 'infract':
      await handleInfract(interaction);
      break;

    case 'setup':
      await handleSetupCommand(interaction);
      break;

    case 'apply':
      await handleApplyCommand(interaction);
      break;

    case 'syncprefix':
      await handleSyncPrefix(interaction);
      break;

    case 'ssu':
      await handleSsuCommand(interaction);
      break;

    default:
      await replyPrivate(interaction, errorEmbed('Unknown command.'));
  }
}

// ---------------------------------------------------------------------------
// Client startup
// ---------------------------------------------------------------------------

async function start() {
  if (!config.token) {
    throw new Error('DISCORD_TOKEN is missing. Add it to .env or Wispbyte Startup variables.');
  }

  ranks.loadRoleMap();

  client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMembers,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
  });

  // Fetch-only mode: log in, clear every slash command, and stay idle. No
  // commands, auto reactions, applications, SSU polls, prefixes or web panel.
  if (config.fetchOnly) {
    client.once(Events.ClientReady, async (readyClient) => {
      console.log(`Logged in as ${readyClient.user.tag} (${readyClient.user.id})`);
      console.log('Fetch-only mode: all bot commands and features are disabled.');
      await clearSlashCommands(readyClient);
    });
    client.on(Events.Error, (error) => console.error('Client error:', error));
    client.on(Events.Warn, (message) => console.warn('Client warning:', message));
    await client.login(config.token);
    return;
  }

  prefixManager = createPrefixManager({
    client,
    dataDir: config.dataDir,
  });

  ssuManager = createSsuManager({
    client,
    dataDir: config.dataDir,
    pollChannel: config.ssu.pollChannel,
    startChannel: config.ssu.startChannel,
    pingRoleId: config.ssu.pingRoleId,
    pingRoleName: config.ssu.pingRoleName,
  });

  autoReacter = createAutoReacter({
    rules: config.autoReactions.rules,
    dataFile: path.join(config.dataDir, 'autoreactions.json'),
  });

  applicationManager = createApplicationManager({
    client,
    dataDir: config.dataDir,
    logChannel: config.channels.staffApplications,
    panelChannel: config.channels.becomeStaff,
    categoryId: config.applications.categoryId,
    cooldownMs: config.applications.cooldownMs,
    cooldownBypass: config.applications.cooldownBypass,
    timeoutMs: config.applications.timeoutMs,
  });

  if (!applicationSweepTimer) {
    applicationSweepTimer = setInterval(() => {
      applicationManager
        .expireInactive()
        .catch((error) => console.warn('Application expiry sweep failed:', error.message || error));
    }, 5 * 60 * 1000);
    if (typeof applicationSweepTimer.unref === 'function') applicationSweepTimer.unref();
  }

  client.once(Events.ClientReady, async (readyClient) => {
    console.log(`Logged in as ${readyClient.user.tag} (${readyClient.user.id})`);
    const presence = buildPresencePayload(config.presence);
    console.log(`Bot presence: ${describePresence(presence)}`);
    Promise.resolve(readyClient.user.setPresence(presence)).catch((error) =>
      console.warn('Could not set presence:', error.message),
    );

    try {
      await registerCommands(readyClient);
    } catch (error) {
      console.error('Failed to register slash commands:', error);
    }

    await startWebPanel(readyClient);

    applicationManager
      .expireInactive()
      .catch((error) => console.warn('Application expiry check failed:', error.message || error));
  });

  client.on(Events.InteractionCreate, async (interaction) => {
    try {
      if (interaction.isChatInputCommand()) {
        await handleCommand(interaction);
      } else if (interaction.isButton()) {
        const parsed = parseReviewCustomId(interaction.customId);
        const ssuParsed = parseSsuCustomId(interaction.customId);
        if (interaction.customId === PANEL_BUTTON_ID) {
          await handleApplyButton(interaction);
        } else if (ssuParsed?.action === 'attend') {
          await handleSsuAttend(interaction, ssuParsed);
        } else if (parsed?.action === 'accept') {
          await handleReviewAccept(interaction, parsed);
        } else if (parsed?.action === 'deny') {
          await handleReviewDenyButton(interaction, parsed);
        }
      } else if (interaction.isModalSubmit()) {
        const parsed = parseReviewCustomId(interaction.customId);
        if (parsed?.action === 'deny_modal') {
          await handleReviewDenySubmit(interaction, parsed);
        }
      } else if (
        interaction.isStringSelectMenu() &&
        interaction.customId === HOURS_SELECT_ID &&
        applicationManager
      ) {
        await applicationManager.handleHoursSelect(interaction);
      }
    } catch (error) {
      await handleInteractionError(interaction, error);
    }
  });

  client.on(Events.MessageCreate, async (message) => {
    if (autoReacter && config.autoReactions.enabled) {
      autoReacter
        .handleMessage(message)
        .catch((error) => console.warn('Auto-reaction handler failed:', error.message || error));
    }
    if (!applicationManager || !message.guildId || message.author?.bot) return;
    try {
      await applicationManager.handleMessage(message);
    } catch (error) {
      console.error('Staff application message handler failed:', error);
    }
  });

  client.on(Events.ChannelDelete, (channel) => {
    if (applicationManager) applicationManager.handleChannelDelete(channel.id);
  });

  // Manual rank role changes (and self renames) keep `PREFIX | Name` in sync.
  client.on(Events.GuildMemberUpdate, async (oldMember, newMember) => {
    if (!prefixManager || !config.prefixes.enabled) return;
    if (!newMember?.guild || newMember.user?.bot) return;
    if (client.user?.id && newMember.id === client.user.id) return;

    const oldRoles = oldMember?.roles?.cache;
    const newRoles = newMember.roles?.cache;
    const rolesChanged = Boolean(
      oldRoles &&
        newRoles &&
        (oldRoles.size !== newRoles.size ||
          [...newRoles.keys()].some((roleId) => !oldRoles.has(roleId))),
    );
    const nicknameChanged = oldMember && oldMember.nickname !== newMember.nickname;
    if (!rolesChanged && !nicknameChanged) return;

    try {
      await prefixManager.syncMember(newMember.guild, newMember, {
        reason: rolesChanged ? 'Rank role changed' : 'Nickname changed',
      });
    } catch (error) {
      console.warn('Rank prefix update failed:', error.message || error);
    }
  });

  client.on(Events.Error, (error) => console.error('Client error:', error));
  client.on(Events.Warn, (message) => console.warn('Client warning:', message));

  await client.login(config.token);
}

async function shutdown(signal) {
  console.log(`\nReceived ${signal}, shutting down...`);
  if (applicationSweepTimer) {
    clearInterval(applicationSweepTimer);
    applicationSweepTimer = null;
  }
  if (webServer) {
    await new Promise((resolve) => {
      webServer.close(() => resolve());
      setTimeout(resolve, 1500);
    });
    webServer = null;
  }
  if (client) await Promise.resolve(client.destroy()).catch(() => {});
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

start().catch((error) => {
  const message = String(error?.message || error);
  if (/disallowed intents/i.test(message)) {
    console.error(
      'Failed to start: enable "Message Content Intent" in the Discord Developer Portal → your application → Bot → Privileged Gateway Intents, then restart the bot.',
    );
  } else {
    console.error('Failed to start:', message);
  }
  process.exit(1);
});
