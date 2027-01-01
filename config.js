'use strict';

require('dotenv').config();

const path = require('path');

function envText(name, fallback = '') {
  const value = String(process.env[name] ?? '').trim();
  return value || fallback;
}

function envId(name, fallback = '') {
  const value = envText(name, fallback);
  return /^\d+$/.test(value) ? value : '';
}

function envList(name) {
  return envText(name)
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function envBool(name, fallback = false) {
  const value = envText(name).toLowerCase();
  if (!value) return fallback;
  if (['1', 'true', 'yes', 'on'].includes(value)) return true;
  if (['0', 'false', 'no', 'off'].includes(value)) return false;
  return fallback;
}

function envNumber(name, fallback) {
  const value = envText(name);
  if (!value) return fallback;
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? num : fallback;
}

// Staff application cooldown is disabled: members can always apply again
// right away. (STAFF_APPLICATION_COOLDOWN_HOURS is intentionally ignored.)
const applicationCooldownHours = 0;
const applicationTimeoutMinutes = envNumber('STAFF_APPLICATION_TIMEOUT_MINUTES', 30);
// Kept for compatibility; not used while the cooldown is disabled.
const applicationCooldownBypass = [
  ...new Set([...envList('STAFF_APPLICATION_COOLDOWN_BYPASS'), 'quinn.js', 'lostinher']),
];

// Web panel port: WEB_PORT wins, then PORT / SERVER_PORT (many hosts set these automatically).
const webPortText = envText('WEB_PORT') || envText('PORT') || envText('SERVER_PORT');
const webPort = /^\d+$/.test(webPortText) && Number(webPortText) > 0 ? Number(webPortText) : 0;

// Optional web panel for sending messages to any channel in the server.
// Starts only when a port AND a password are configured.
const web = {
  enabled: envBool('WEB_ENABLED', Boolean(webPort)),
  port: webPort,
  host: envText('WEB_HOST', '0.0.0.0'),
  password: envText('WEB_PASSWORD'),
};

// Team / division tiers, in the order they appear in the rank chain.
// Ownership Team has no division role; the other three each have one role.
const tiers = {
  ownership: {
    key: 'ownership',
    label: 'Ownership Team',
    emoji: '👑',
    color: 0xf59e0b,
    roleName: null,
  },
  highRank: {
    key: 'highRank',
    label: 'High Rank Team',
    emoji: '🏆',
    color: 0x8b5cf6,
    roleName: envText('HIGH_RANK_ROLE_NAME', 'High Rank Team'),
  },
  administration: {
    key: 'administration',
    label: 'Administration Division',
    emoji: '⚜️',
    color: 0x3b82f6,
    roleName: envText('ADMIN_DIVISION_ROLE_NAME', 'Administration Division'),
  },
  moderation: {
    key: 'moderation',
    label: 'Moderation Division',
    emoji: '🛡️',
    color: 0x10b981,
    roleName: envText('MOD_DIVISION_ROLE_NAME', 'Moderation Division'),
  },
};

// Rank chain from HIGHEST to LOWEST.
// /promote moves one step up this list; /demote moves one step down.
// Members keep exactly one rank role; the matching tier role is assigned too.
//
// Role matching ignores case, spaces, punctuation and emoji, so the names
// below match existing roles such as "Co-Owner ♛" or "Executive Director".
const rankChain = [
  // 👑 Ownership Team
  { key: 'owner', name: 'Owner ♛ ♛', tier: 'ownership' },
  { key: 'coOwner', name: 'Co - Owner ♛', tier: 'ownership' },
  { key: 'ownersAssistant', name: 'Owner’s Assistant ♛ ♛', tier: 'ownership' },

  // 🏆 High Rank Team
  { key: 'executiveDirector', name: 'Executive Director 🛡️', tier: 'highRank' },
  { key: 'director', name: 'Director 🛡️', tier: 'highRank' },
  { key: 'deputyDirector', name: 'Deputy Director 🛡️', tier: 'highRank' },
  { key: 'coo', name: 'Chief Operating Officer 🛡️', tier: 'highRank' },
  { key: 'operationsManager', name: 'Operations Manager 🛡️', tier: 'highRank' },
  { key: 'communityManager', name: 'Community Manager 🛡️', tier: 'highRank' },
  { key: 'generalManager', name: 'General Manager 🛡️', tier: 'highRank' },
  { key: 'manager', name: 'Manager 🛡️', tier: 'highRank' },
  { key: 'assistantManager', name: 'Assistant Manager 🛡️', tier: 'highRank' },
  { key: 'supervisor', name: 'Supervisor 🛡️', tier: 'highRank' },
  { key: 'assistantSupervisor', name: 'Assistant Supervisor 🛡️', tier: 'highRank' },

  // ⚜️ Administration Division
  { key: 'headAdministrator', name: 'Head Administrator 🛡️', tier: 'administration' },
  { key: 'leadAdministrator', name: 'Lead Administrator 🛡️', tier: 'administration' },
  { key: 'administrator', name: 'Administrator 🛡️', tier: 'administration' },
  { key: 'juniorAdministrator', name: 'Junior Administrator 🛡️', tier: 'administration' },

  // 🛡️ Moderation Division
  { key: 'headModerator', name: 'Head Moderator 🛡️', tier: 'moderation' },
  { key: 'leadModerator', name: 'Lead Moderator 🛡️', tier: 'moderation' },
  { key: 'seniorModerator', name: 'Senior Moderator 🛡️', tier: 'moderation' },
  { key: 'juniorModerator', name: 'Junior Moderator 🛡️', tier: 'moderation' },
  { key: 'trialModerator', name: 'Trial Moderator 🛡️', tier: 'moderation' },
];

// Staff infractions, from first (lowest) to last (highest). /infract gives the
// next role in this order by default. /setup run creates any missing infraction
// roles and gives every one of them the same red colour (colors.error).
const infractions = [
  { key: 'warning1', name: 'Warning 1' },
  { key: 'warning2', name: 'Warning 2' },
  { key: 'warning3', name: 'Warning 3' },
  { key: 'strike1', name: 'Strike 1' },
  { key: 'strike2', name: 'Strike 2' },
  { key: 'strike3', name: 'Strike 3' },
];

const config = {
  token: envText('DISCORD_TOKEN'),
  clientId: envId('CLIENT_ID'),
  guildId: envId('GUILD_ID'),
  // Fetch-only mode disables all slash commands and bot features (promote,
  // demote, infract, applications, SSU, prefixes, auto reactions, panel).
  // On by default for now; set BOT_FETCH_ONLY=false to re-enable everything.
  fetchOnly: envBool('BOT_FETCH_ONLY', true),
  dataDir: envText('DATA_DIR') ? path.resolve(envText('DATA_DIR')) : path.join(__dirname, 'data'),

  colors: {
    accent: 0x2563eb,
    success: 0x16a34a,
    error: 0xdc2626,
    warning: 0xf59e0b,
    neutral: 0x64748b,
  },

  // Channels where the bot posts public logs. IDs take priority over names.
  // Name matching ignores #, case, spaces, emoji and punctuation.
  channels: {
    promotions: {
      id: envId('PROMOTIONS_CHANNEL_ID'),
      name: envText('PROMOTIONS_CHANNEL_NAME', 'promotions'),
    },
    infractions: {
      id: envId('INFRACTIONS_CHANNEL_ID'),
      name: envText('INFRACTIONS_CHANNEL_NAME', 'infractions'),
    },
    // Where completed staff applications are posted for Ownership to review.
    // Falls back to the common `applications-submissions` name when the
    // configured/default `staff-applications` channel does not exist.
    staffApplications: {
      id: envId('STAFF_APPLICATION_CHANNEL_ID'),
      name: envText('STAFF_APPLICATION_CHANNEL_NAME', 'staff-applications'),
      fallbackNames: ['staff-applications', 'applications-submissions', 'application-submissions'],
    },
    // Channel containing the public "Apply Now" panel message. Falls back to
    // the `staff-application` panel channel when `become-staff` is absent.
    becomeStaff: {
      id: envId('BECOME_STAFF_CHANNEL_ID'),
      name: envText('BECOME_STAFF_CHANNEL_NAME', 'become-staff'),
      fallbackNames: ['become-staff', 'staff-application', 'staff-applications'],
    },
  },

  // Staff application settings. Applicant channels are created under
  // STAFF_APPLICATION_CATEGORY_ID (defaults to the become-staff category).
  applications: {
    categoryId: envId('STAFF_APPLICATION_CATEGORY_ID'),
    cooldownHours: applicationCooldownHours,
    cooldownMs: applicationCooldownHours * 60 * 60 * 1000,
    timeoutMinutes: applicationTimeoutMinutes,
    timeoutMs: applicationTimeoutMinutes * 60 * 1000,
    cooldownBypass: applicationCooldownBypass,
    // Roles given when an application is accepted (in addition to the
    // Trial Moderator rank and Moderation Division roles from the chain).
    staffTeamRoleId: envId('STAFF_TEAM_ROLE_ID'),
    staffTeamRoleName: envText('STAFF_TEAM_ROLE_NAME', 'Staff Team🛡️'),
  },

  tiers,
  rankChain,
  infractions,

  // Extra roles (besides Ownership Team ranks and High Rank Team) that may
  // use /promote and /demote. Comma-separated role names in MANAGER_ROLE_NAMES.
  managerRoleNames: envList('MANAGER_ROLE_NAMES'),

  // Automatic "PREFIX | Name" nicknames for rank holders (accept/promote/
  // demote/manual role changes). /syncprefix still works when disabled.
  prefixes: {
    enabled: envBool('RANK_PREFIX_ENABLED', true),
  },

  // Bot presence: the status and "Watching ..." activity line.
  presence: {
    status: envText('BOT_STATUS', 'online'),
    activityType: envText('BOT_ACTIVITY_TYPE', 'Watching'),
    activityText: envText(
      'BOT_ACTIVITY_TEXT',
      envText('BOT_ACTIVITY_NAME', 'Emergency Hamburg | /promote'),
    ),
    activityUrl: envText('BOT_ACTIVITY_URL'),
  },

  // Automatic reactions when specific members are pinged, or when a message
  // says one of the rule keywords (whole word, case-insensitive).
  // The emojis are application emojis, so their names are needed in the
  // reaction key alongside the ID (resolved from Discord when added).
  autoReactions: {
    enabled: envBool('AUTO_REACT_ENABLED', true),
    rules: [
      {
        userId: '1412818956158242906',
        emojiId: '1588530179804897395',
        emojiName: 'Kyro',
        animated: false,
        keywords: ['kyro'],
      },
      {
        userId: '1559498225973465102',
        emojiId: '1588529775926841385',
        emojiName: 'Rey',
        animated: false,
        keywords: ['rey'],
      },
      {
        userId: '1576214254418137093',
        emojiId: '1588538211918155819',
        emojiName: 'ted',
        animated: false,
        keywords: ['ted'],
      },
    ],
  },

  // Server Start Up (/ssu) session polls.
  ssu: {
    pollChannel: {
      id: envId('SSU_POLL_CHANNEL_ID'),
      name: envText('SSU_POLL_CHANNEL_NAME', 'staff-sub-announcement'),
    },
    startChannel: {
      id: envId('SSU_START_CHANNEL_ID'),
      name: envText('SSU_START_CHANNEL_NAME', 'server-start-up'),
    },
    pingRoleId: envId('SSU_PING_ROLE_ID'),
    pingRoleName: envText('SSU_PING_ROLE_NAME', 'SSU Ping'),
    // Extra role names (besides staff ranks / Staff Team) allowed to host an SSU.
    hostRoleNames: envList('SSU_HOST_ROLE_NAMES'),
  },

  web,
};

module.exports = config;
