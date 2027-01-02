'use strict';

const path = require('path');
const { Client, GatewayIntentBits, Events, REST, Routes } = require('discord.js');

const config = require('./config');
const { buildPresencePayload, describePresence } = require('./presence');
const { createAutoReacter } = require('./autoreact');
const { startWebServer } = require('./web');

let client = null;
let webServer = null;
let autoReacter = null;
let rest = null;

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

// All slash commands were removed from the bot; clear any that still exist in
// Discord from earlier versions.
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

async function start() {
  if (!config.token) {
    throw new Error('DISCORD_TOKEN is missing. Add it to .env or Wispbyte Startup variables.');
  }

  rest = new REST({ version: '10' }).setToken(config.token);

  autoReacter = createAutoReacter({
    rules: config.autoReactions.rules,
    dataFile: path.join(config.dataDir, 'autoreactions.json'),
  });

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

    await clearSlashCommands(readyClient);
    await startWebPanel(readyClient);
  });

  // Auto-reaction pings: react when a configured member is pinged or a trigger
  // keyword is said in a server message.
  client.on(Events.MessageCreate, (message) => {
    if (!autoReacter || !config.autoReactions.enabled) return;
    autoReacter
      .handleMessage(message)
      .catch((error) => console.warn('Auto-reaction handler failed:', error.message || error));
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
