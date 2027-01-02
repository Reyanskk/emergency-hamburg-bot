'use strict';

const fs = require('fs');
const path = require('path');
const { Client, GatewayIntentBits, Events, REST, Routes } = require('discord.js');

const config = require('./config');
const { buildPresencePayload, describePresence } = require('./presence');
const { createAutoReacter } = require('./autoreact');
const { startWebServer } = require('./web');
const { readJson, writeJson, isRecord } = require('./store');
const {
  createGeminiClient,
  listGeminiModels,
  normalizeModelName,
  isValidModelName,
} = require('./gemini');
const { buildAiCommands, handleAiCommand, handleAiPrefixMessage } = require('./ai-commands');
const {
  buildInfractionCommands,
  handleInfractCommand,
  resolveInfractionRoles,
} = require('./infractions');

let client = null;
let webServer = null;
let autoReacter = null;
let gemini = null;
let serverFaq = '';
let rest = null;
let settings = {};
// Key server people (Kyro, Rey, Ted) the AI can identify when asked "who is ...?".
const knownUserIds = config.autoReactions.rules.map((rule) => rule.userId).filter(Boolean);

// Optional FAQ / server facts shown to Gemini. Create data/server-faq.md with
// your rules summary, application steps, appeal process, etc.
function loadServerFaq() {
  try {
    return fs.readFileSync(path.join(config.dataDir, 'server-faq.md'), 'utf8').trim();
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.warn('Could not read server-faq.md:', error.message || error);
    }
    return '';
  }
}

function settingsFile() {
  return path.join(config.dataDir, 'settings.json');
}

function loadSettings() {
  const data = readJson(settingsFile(), {});
  return isRecord(data) ? data : {};
}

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
      getModel: () => (gemini ? gemini.getModel() : null),
      defaultModel: config.gemini.model,
      listModels: config.gemini.apiKey
        ? () => listGeminiModels({ apiKey: config.gemini.apiKey })
        : null,
      setModel: async (model) => {
        if (!gemini) {
          throw Object.assign(
            new Error('GEMINI_API_KEY is missing — the AI assistant is disabled.'),
            { statusCode: 503 },
          );
        }
        const normalized = normalizeModelName(model);
        if (!isValidModelName(normalized)) {
          throw Object.assign(new Error('Enter a valid Gemini model ID.'), { statusCode: 400 });
        }
        gemini.setModel(normalized);
        settings = { ...settings, geminiModel: normalized };
        writeJson(settingsFile(), settings);
        console.log(`AI model changed from the web panel: ${normalized}`);
        return normalized;
      },
    });
  } catch (error) {
    console.warn('Web panel failed to start:', error.message || error);
  }
}

// Registers /ai (only when a Gemini key is configured) and /infract in every
// server the bot is in (instant). Old leftover slash commands are replaced.
function buildSlashCommands() {
  return [...(gemini ? buildAiCommands() : []), ...buildInfractionCommands()];
}

async function registerSlashCommands(readyClient) {
  const appId = readyClient.user.id;
  const body = buildSlashCommands();
  const guildIds = new Set();
  if (config.guildId) guildIds.add(config.guildId);
  for (const id of readyClient.guilds.cache.keys()) guildIds.add(id);

  for (const guildId of guildIds) {
    try {
      await rest.put(Routes.applicationGuildCommands(appId, guildId), { body });
      console.log(`Registered ${body.length} slash command(s) in guild ${guildId}.`);
    } catch (error) {
      console.warn(`Could not update slash commands in guild ${guildId}:`, error.message || error);
    }
  }

  try {
    await rest.put(Routes.applicationCommands(appId), { body: [] });
    console.log('Cleared global slash commands.');
  } catch (error) {
    console.warn('Could not clear global slash commands:', error.message || error);
  }
}

function logInfractionRoles(readyClient) {
  const guild = readyClient.guilds.cache.get(config.guildId);
  if (!guild) return;
  const resolved = resolveInfractionRoles(guild, config.infractions.roleIds);
  const found = resolved.filter((entry) => entry.roleId);
  const missing = resolved.filter((entry) => !entry.roleId);
  console.log(
    `Infraction roles: ${found.map((entry) => `${entry.name} (=${entry.role.name})`).join(', ') || 'none found'}` +
      (missing.length ? ` · missing: ${missing.map((entry) => entry.name).join(', ')}` : ''),
  );
}

async function start() {
  if (!config.token) {
    throw new Error('DISCORD_TOKEN is missing. Add it to .env or Wispbyte Startup variables.');
  }

  rest = new REST({ version: '10' }).setToken(config.token);

  autoReacter = createAutoReacter({
    rules: config.autoReactions.rules,
    dataFile: path.join(config.dataDir, 'autoreactions.json'),
  });

  serverFaq = loadServerFaq();
  if (serverFaq) console.log('Server FAQ loaded for AI answers (data/server-faq.md).');

  settings = loadSettings();
  const savedModel = typeof settings.geminiModel === 'string'
    ? normalizeModelName(settings.geminiModel)
    : '';
  const initialModel = savedModel && isValidModelName(savedModel)
    ? savedModel
    : config.gemini.model;

  if (config.gemini.apiKey) {
    gemini = createGeminiClient({
      apiKey: config.gemini.apiKey,
      model: initialModel,
    });
    console.log(`AI command /ai enabled (model: ${initialModel}).`);
  } else {
    console.warn('GEMINI_API_KEY is missing — /ai command is disabled.');
  }

  client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
  });

  client.once(Events.ClientReady, async (readyClient) => {
    console.log(`Logged in as ${readyClient.user.tag} (${readyClient.user.id})`);
    const presence = buildPresencePayload(config.presence);
    console.log(`Bot presence: ${describePresence(presence)}`);
    Promise.resolve(readyClient.user.setPresence(presence)).catch((error) =>
      console.warn('Could not set presence:', error.message),
    );

    logInfractionRoles(readyClient);
    await registerSlashCommands(readyClient);
    await startWebPanel(readyClient);
  });

  // /ai question slash command and /infract staff infraction command.
  client.on(Events.InteractionCreate, (interaction) => {
    if (!interaction.isChatInputCommand()) return;
    if (interaction.commandName === 'ai') {
      handleAiCommand(interaction, gemini, { faq: serverFaq, knownUserIds }).catch((error) =>
        console.warn('AI command handler failed:', error.message || error),
      );
      return;
    }
    if (interaction.commandName === 'infract') {
      handleInfractCommand(interaction, { client }).catch((error) =>
        console.warn('Infraction command handler failed:', error.message || error),
      );
    }
  });

  // Auto-reaction pings: react when a configured member is pinged or a trigger
  // keyword is said in a server message. Also handles the "!ai <prompt>" text
  // command (same behaviour as /ai).
  client.on(Events.MessageCreate, (message) => {
    if (autoReacter && config.autoReactions.enabled) {
      autoReacter
        .handleMessage(message)
        .catch((error) => console.warn('Auto-reaction handler failed:', error.message || error));
    }
    handleAiPrefixMessage(message, gemini, { faq: serverFaq, knownUserIds }).catch((error) =>
      console.warn('AI prefix handler failed:', error.message || error),
    );
  });

  client.on(Events.Error, (error) => console.error('Client error:', error));
  client.on(Events.Warn, (message) => console.warn('Client warning:', message));

  await client.login(config.token);
}

async function shutdown(signal) {
  console.log(`\nReceived ${signal}, shutting down...`);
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
