'use strict';

require('dotenv').config();

const path = require('path');
const { DEFAULT_MODEL, normalizeModelName } = require('./gemini');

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

// Web panel port: WEB_PORT wins, then PORT / SERVER_PORT (many hosts set these automatically).
const webPortText = envText('WEB_PORT') || envText('PORT') || envText('SERVER_PORT');
const webPort = /^\d+$/.test(webPortText) && Number(webPortText) > 0 ? Number(webPortText) : 0;

// Password-protected web panel for sending messages/embeds and managing auto reactions.
// Starts only when a port AND a password are configured.
const web = {
  enabled: envBool('WEB_ENABLED', Boolean(webPort)),
  port: webPort,
  host: envText('WEB_HOST', '0.0.0.0'),
  password: envText('WEB_PASSWORD'),
};

const config = {
  token: envText('DISCORD_TOKEN'),
  guildId: envId('GUILD_ID'),
  dataDir: envText('DATA_DIR') ? path.resolve(envText('DATA_DIR')) : path.join(__dirname, 'data'),

  // Bot presence: the status and activity line.
  presence: {
    status: envText('BOT_STATUS', 'online'),
    activityType: envText('BOT_ACTIVITY_TYPE', 'Watching'),
    activityText: envText(
      'BOT_ACTIVITY_TEXT',
      envText('BOT_ACTIVITY_NAME', 'TRP | Texas Roleplay'),
    ),
    activityUrl: envText('BOT_ACTIVITY_URL'),
  },

  // Auto-reaction pings: when one of these members is pinged or a message says
  // one of the keywords (whole word, case-insensitive), the bot reacts with the
  // matching bot application emoji. The emoji names are needed in the reaction
  // key alongside the ID. More rules can be added from the web panel.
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

  // Gemini API for the /ai slash command. Commands are only registered when
  // GEMINI_API_KEY (or GOOGLE_API_KEY) is set.
  gemini: {
    apiKey: envText('GEMINI_API_KEY') || envText('GOOGLE_API_KEY'),
    model: normalizeModelName(envText('GEMINI_MODEL', DEFAULT_MODEL)),
  },

  // Staff infractions (/infract): Warning 1 → Strike 3. Roles are found by
  // name automatically (case/spaces/punctuation/emoji ignored, plus short
  // forms like "Warn 1" or "W1"). INFRACTION_ROLE_IDS can pin role IDs in
  // ladder order (Warning 1, Warning 2, Warning 3, Strike 1, Strike 2, Strike 3)
  // for renamed or custom roles. INFRACT_MANAGER_ROLES adds extra role names
  // allowed to run /infract besides Manage Roles / Ownership / High Rank.
  infractions: {
    roleIds: envList('INFRACTION_ROLE_IDS'),
    managerRoleNames: [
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
      ...envList('INFRACT_MANAGER_ROLES'),
    ],
  },

  web,
};

module.exports = config;
