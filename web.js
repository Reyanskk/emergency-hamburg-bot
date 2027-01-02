'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { ChannelType, PermissionFlagsBits } = require('discord.js');
const {
  extractMentionedUserIds,
  resolveEmojiById,
  resolveEmojiByName,
  listApplicationEmojis,
} = require('./autoreact');

const PUBLIC_DIR = path.join(__dirname, 'public');
const COOKIE_NAME = 'eh_panel';
const MAX_BODY_BYTES = 16 * 1024;
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 10 * 60 * 1000;
const MAX_LOGIN_FAILURES = 8;
const SEND_WINDOW_MS = 60 * 1000;
const MAX_SENDS_PER_WINDOW = 20;
const MIN_SEND_GAP_MS = 1000;

const STATIC_FILES = {
  '/': { file: 'index.html', type: 'text/html; charset=utf-8' },
  '/index.html': { file: 'index.html', type: 'text/html; charset=utf-8' },
  '/app.js': { file: 'app.js', type: 'text/javascript; charset=utf-8' },
  '/styles.css': { file: 'styles.css', type: 'text/css; charset=utf-8' },
  '/favicon.svg': { file: 'favicon.svg', type: 'image/svg+xml' },
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self' data: https://cdn.discordapp.com; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
};

// ---------------------------------------------------------------------------
// Pure helpers (unit-testable)
// ---------------------------------------------------------------------------

function parseCookies(header) {
  const cookies = {};
  for (const part of String(header || '').split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const key = part.slice(0, index).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(part.slice(index + 1).trim());
    } catch {
      cookies[key] = part.slice(index + 1).trim();
    }
  }
  return cookies;
}

// Accepts a raw numeric ID, or a pasted mention (<@123>, <@!123>) or custom
// emoji key (<:name:123>, <a:name:123>), and returns just the ID.
function extractNumericId(value) {
  const text = String(value ?? '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim();
  if (/^\d{15,25}$/.test(text)) return text;
  const mention = text.match(/^<@!?(\d{15,25})>$/);
  if (mention) return mention[1];
  const emoji = text.match(/^<?a?:?[^:<>]{1,64}:(\d{15,25})>?$/);
  if (emoji) return emoji[1];
  return '';
}

function safeEqualText(a, b) {
  const left = crypto.createHash('sha256').update(String(a ?? '')).digest();
  const right = crypto.createHash('sha256').update(String(b ?? '')).digest();
  return crypto.timingSafeEqual(left, right);
}

function parseColor(value, fallback = 0xdc2626) {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 0xffffff) {
    return value;
  }
  const text = String(value ?? '').trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(text)) return parseInt(text, 16);
  if (/^[0-9a-fA-F]{3}$/.test(text)) {
    return parseInt(
      text
        .split('')
        .map((ch) => ch + ch)
        .join(''),
      16,
    );
  }
  return fallback;
}

// Validates the form and returns the exact payload sent to Discord.
function buildDiscordPayload(body = {}) {
  const content = typeof body.content === 'string' ? body.content.trim() : '';
  const asEmbed = body.embed === true;
  const embedTitle = typeof body.embedTitle === 'string' ? body.embedTitle.trim() : '';

  if (!content && !(asEmbed && embedTitle)) {
    return { ok: false, error: 'Write a message first.' };
  }
  if (content.length > 2000) {
    return { ok: false, error: 'Message must be 2000 characters or fewer.' };
  }
  if (!asEmbed) {
    return { ok: true, payload: { content, allowedMentions: { parse: [] } } };
  }
  if (embedTitle.length > 256) {
    return { ok: false, error: 'Embed title must be 256 characters or fewer.' };
  }
  const embed = { color: parseColor(body.embedColor, 0xdc2626) };
  if (embedTitle) embed.title = embedTitle;
  if (content) embed.description = content;
  return { ok: true, payload: { embeds: [embed], allowedMentions: { parse: [] } } };
}

// Converts bare IDs of configured rule users into real Discord mentions so
// pasting a user ID in a panel message actually pings them.
function linkRuleUserIds(text, allowedIds) {
  if (typeof text !== 'string' || !text || !allowedIds.size) return text;
  return text.replace(/<@!?(\d+)>|(?<!\d)(\d{15,25})(?!\d)/g, (match, mentionId, bareId) => {
    if (mentionId) return match;
    if (allowedIds.has(bareId)) return `<@${bareId}>`;
    return match;
  });
}

// Web messages normally disable all mentions. Allow only user mentions for
// members who have an auto-reaction rule, so those pings notify and trigger
// their configured reaction (roles/@everyone stay disabled).
function addRuleMentionPermissions(payload, ruleUserIds = []) {
  if (!payload) return payload;
  const allowedIds = new Set((ruleUserIds || []).map((id) => String(id)).filter(Boolean));
  if (!allowedIds.size) return payload;

  let changed = false;
  let content = payload.content;
  if (typeof content === 'string') {
    const next = linkRuleUserIds(content, allowedIds);
    if (next !== content) {
      content = next;
      changed = true;
    }
  }

  let embeds = payload.embeds;
  if (Array.isArray(embeds)) {
    embeds = embeds.map((embed) => {
      if (!embed || typeof embed.description !== 'string') return embed;
      const next = linkRuleUserIds(embed.description, allowedIds);
      if (next === embed.description) return embed;
      changed = true;
      return { ...embed, description: next };
    });
  }

  const base = changed
    ? {
        ...payload,
        ...(payload.content !== undefined ? { content } : {}),
        ...(payload.embeds !== undefined ? { embeds } : {}),
      }
    : payload;

  const parts = [];
  if (base.content) parts.push(base.content);
  for (const embed of base.embeds || []) {
    if (embed?.description) parts.push(embed.description);
  }
  const users = extractMentionedUserIds(parts.join('\n')).filter((id) => allowedIds.has(id));
  if (!users.length) return base;

  return {
    ...base,
    allowedMentions: { parse: [], users },
  };
}

function listSendableChannels(client, guildId = '') {
  const guilds = client && client.guilds && client.guilds.cache ? [...client.guilds.cache.values()] : [];
  const allowedGuilds = guildId ? guilds.filter((guild) => String(guild.id) === String(guildId)) : guilds;
  const channels = [];

  for (const guild of allowedGuilds) {
    const me = guild.members && guild.members.me;
    const cache = guild.channels && guild.channels.cache;
    if (!cache) continue;

    for (const channel of cache.values()) {
      if (!channel) continue;
      if (channel.type !== ChannelType.GuildText && channel.type !== ChannelType.GuildAnnouncement) {
        continue;
      }
      if (typeof channel.send !== 'function') continue;
      if (me && typeof me.permissionsIn === 'function') {
        try {
          if (!me.permissionsIn(channel).has(PermissionFlagsBits.SendMessages)) continue;
        } catch {
          continue;
        }
      }
      channels.push({
        id: String(channel.id),
        name: String(channel.name || 'channel'),
        guildId: String(guild.id),
        guildName: String(guild.name || 'Server'),
        category: channel.parent && channel.parent.name ? String(channel.parent.name) : '',
        position: Number(channel.rawPosition ?? channel.position ?? 0),
      });
    }
  }

  channels.sort(
    (a, b) =>
      a.guildName.localeCompare(b.guildName) ||
      a.position - b.position ||
      a.name.localeCompare(b.name),
  );
  return channels;
}

function readJsonBody(req, limit = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;

    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        tooLarge = true;
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooLarge) {
        reject(Object.assign(new Error('Request body is too large.'), { statusCode: 413 }));
        return;
      }
      if (!chunks.length) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        resolve(parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {});
      } catch {
        reject(Object.assign(new Error('Invalid JSON body.'), { statusCode: 400 }));
      }
    });
    req.on('error', reject);
  });
}

// ---------------------------------------------------------------------------
// HTTP server
// ---------------------------------------------------------------------------

function createWebServer({
  client,
  password = '',
  guildId = '',
  autoReacter = null,
  getModel = null,
  setModel = null,
  listModels = null,
  defaultModel = '',
  sessionTtlMs = SESSION_TTL_MS,
  loginWindowMs = LOGIN_WINDOW_MS,
  maxLoginFailures = MAX_LOGIN_FAILURES,
  sendWindowMs = SEND_WINDOW_MS,
  maxSendsPerWindow = MAX_SENDS_PER_WINDOW,
  minSendGapMs = MIN_SEND_GAP_MS,
  quiet = false,
} = {}) {
  const sessions = new Map();
  const loginFailures = new Map();
  const sendHistory = new Map();

  function sendJson(res, status, body, headers = {}) {
    const data = Buffer.from(JSON.stringify(body));
    res.writeHead(status, {
      ...SECURITY_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': data.length,
      'Cache-Control': 'no-store',
      ...headers,
    });
    res.end(data);
  }

  function sendText(res, status, text) {
    const data = Buffer.from(String(text));
    res.writeHead(status, {
      ...SECURITY_HEADERS,
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Length': data.length,
      'Cache-Control': 'no-store',
    });
    res.end(data);
  }

  function serveStatic(res, entry) {
    fs.readFile(path.join(PUBLIC_DIR, entry.file), (error, data) => {
      if (error) {
        sendText(res, 404, 'Not found');
        return;
      }
      res.writeHead(200, {
        ...SECURITY_HEADERS,
        'Content-Type': entry.type,
        'Content-Length': data.length,
        'Cache-Control': 'no-store',
      });
      res.end(data);
    });
  }

  function sessionFromRequest(req) {
    const token = parseCookies(req.headers.cookie)[COOKIE_NAME];
    if (!token) return null;
    const session = sessions.get(token);
    if (!session) return null;
    if (session.expiresAt <= Date.now()) {
      sessions.delete(token);
      return null;
    }
    return { token, ...session };
  }

  function cookieHeader(req, token, maxAgeSeconds) {
    const secure =
      req.headers['x-forwarded-proto'] === 'https' || Boolean(req.socket && req.socket.encrypted);
    return `${COOKIE_NAME}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAgeSeconds}${
      secure ? '; Secure' : ''
    }`;
  }

  function clientIp(req) {
    const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    return forwarded || (req.socket && req.socket.remoteAddress) || 'unknown';
  }

  function loginBlockedFor(ip) {
    const entry = loginFailures.get(ip);
    if (!entry) return 0;
    if (entry.resetAt <= Date.now()) {
      loginFailures.delete(ip);
      return 0;
    }
    if (entry.count < maxLoginFailures) return 0;
    return Math.ceil((entry.resetAt - Date.now()) / 1000);
  }

  function recordLoginFailure(ip) {
    const now = Date.now();
    const entry = loginFailures.get(ip);
    if (!entry || entry.resetAt <= now) {
      loginFailures.set(ip, { count: 1, resetAt: now + loginWindowMs });
      return;
    }
    entry.count += 1;
  }

  async function handleApi(req, res, pathname) {
    const method = req.method || 'GET';

    if (pathname === '/api/health' && method === 'GET') {
      sendJson(res, 200, {
        ok: true,
        online: typeof client?.isReady === 'function' ? client.isReady() : true,
        bot: client?.user?.tag || null,
      });
      return;
    }

    if (pathname === '/api/session' && method === 'GET') {
      sendJson(res, 200, {
        authenticated: Boolean(sessionFromRequest(req)),
        bot: client?.user?.tag || null,
      });
      return;
    }

    if (pathname === '/api/login' && method === 'POST') {
      const ip = clientIp(req);
      const blockedFor = loginBlockedFor(ip);
      if (blockedFor > 0) {
        sendJson(res, 429, {
          error: `Too many attempts. Try again in ${blockedFor} seconds.`,
        });
        return;
      }
      const body = await readJsonBody(req);
      const candidate = typeof body.password === 'string' ? body.password : '';
      if (!password || !safeEqualText(candidate, password)) {
        recordLoginFailure(ip);
        sendJson(res, 401, { error: 'Incorrect password.' });
        return;
      }
      loginFailures.delete(ip);
      const token = crypto.randomBytes(32).toString('hex');
      sessions.set(token, { expiresAt: Date.now() + sessionTtlMs });
      sendJson(
        res,
        200,
        { ok: true, bot: client?.user?.tag || null },
        { 'Set-Cookie': cookieHeader(req, token, Math.floor(sessionTtlMs / 1000)) },
      );
      return;
    }

    if (pathname === '/api/logout' && method === 'POST') {
      const session = sessionFromRequest(req);
      if (session) {
        sessions.delete(session.token);
        sendHistory.delete(session.token);
      }
      sendJson(res, 200, { ok: true }, { 'Set-Cookie': cookieHeader(req, '', 0) });
      return;
    }

    const session = sessionFromRequest(req);
    if (!session) {
      sendJson(res, 401, { error: 'Log in first.' });
      return;
    }

    if (pathname === '/api/channels' && method === 'GET') {
      sendJson(res, 200, {
        channels: listSendableChannels(client, guildId),
        bot: client?.user?.tag || null,
      });
      return;
    }

    if (pathname === '/api/emojis' && method === 'GET') {
      const emojis = await listApplicationEmojis(client);
      sendJson(res, 200, { emojis });
      return;
    }

    if (pathname === '/api/settings' && method === 'GET') {
      const currentModel = typeof getModel === 'function' ? getModel() : null;
      let models = [];
      let modelsError = '';
      if (typeof listModels === 'function') {
        try {
          const fetched = await listModels();
          if (Array.isArray(fetched)) models = fetched;
        } catch (error) {
          modelsError = error?.message || 'Could not list Gemini models.';
        }
      }
      const known = new Set(models.map((entry) => entry && entry.id).filter(Boolean));
      if (currentModel && !known.has(currentModel)) {
        models = [{ id: currentModel, displayName: `${currentModel} (current)` }, ...models];
      }
      sendJson(res, 200, {
        ok: true,
        aiEnabled: Boolean(currentModel),
        model: currentModel,
        defaultModel: defaultModel || null,
        models,
        modelsError,
        canChangeModel: typeof setModel === 'function',
      });
      return;
    }

    if (pathname === '/api/settings/model' && method === 'POST') {
      if (typeof setModel !== 'function') {
        sendJson(res, 503, { error: 'Changing the AI model is not available on this bot.' });
        return;
      }
      const body = await readJsonBody(req);
      const model = typeof body.model === 'string' ? body.model.trim() : '';
      if (!model) {
        sendJson(res, 400, { error: 'Choose a model first.' });
        return;
      }
      try {
        const saved = await setModel(model);
        sendJson(res, 200, { ok: true, model: saved || model });
      } catch (error) {
        const status =
          error && Number.isInteger(error.statusCode) && error.statusCode >= 400 && error.statusCode < 600
            ? error.statusCode
            : 400;
        sendJson(res, status, { error: error?.message || 'Could not change the AI model.' });
      }
      return;
    }

    if (pathname === '/api/autoreact' && method === 'GET') {
      sendJson(res, 200, {
        rules: autoReacter ? autoReacter.listRules() : [],
        activity: autoReacter ? autoReacter.listActivity() : [],
      });
      return;
    }

    if (pathname === '/api/autoreact/test' && method === 'POST') {
      if (!autoReacter) {
        sendJson(res, 503, { error: 'Auto reactions are not available on this bot.' });
        return;
      }
      const body = await readJsonBody(req);
      const text = typeof body.text === 'string' ? body.text : '';
      if (!text.trim()) {
        sendJson(res, 400, { error: 'Type a message to check.' });
        return;
      }
      if (text.length > 2000) {
        sendJson(res, 400, { error: 'Message must be 2000 characters or fewer.' });
        return;
      }
      sendJson(res, 200, { ok: true, matches: autoReacter.preview(text) });
      return;
    }

    if (pathname === '/api/autoreact' && method === 'POST') {
      if (!autoReacter) {
        sendJson(res, 503, { error: 'Auto reactions are not available on this bot.' });
        return;
      }
      const body = await readJsonBody(req);
      const rawUserId = String(body.userId ?? '').trim();
      const userId = rawUserId ? extractNumericId(rawUserId) : '';
      const emojiInput = String(body.emojiId ?? body.emoji ?? '').trim();
      const emojiNumericId = extractNumericId(emojiInput);
      const keywordSource =
        typeof body.keyword === 'string'
          ? body.keyword
          : typeof body.name === 'string'
            ? body.name
            : '';
      const keywords = [
        ...new Set(
          keywordSource
            .split(',')
            .map((entry) => entry.trim())
            .filter(Boolean),
        ),
      ];
      if (keywords.length > 5 || keywords.some((entry) => entry.length > 64)) {
        sendJson(res, 400, {
          error: 'Use up to 5 trigger words, each 64 characters or fewer.',
        });
        return;
      }
      if (rawUserId && !userId) {
        sendJson(res, 400, { error: 'User ID must be a numeric Discord ID.' });
        return;
      }
      if (!emojiInput) {
        sendJson(res, 400, { error: 'Paste an emoji ID, emoji name, or emoji mention.' });
        return;
      }
      if (!userId && !keywords.length) {
        sendJson(res, 400, {
          error: 'Paste a numeric user ID, a trigger word, or both.',
        });
        return;
      }

      let resolved = null;
      try {
        resolved = emojiNumericId
          ? await resolveEmojiById(client, emojiNumericId)
          : await resolveEmojiByName(client, emojiInput);
      } catch {
        resolved = null;
      }
      if (!resolved) {
        sendJson(res, 400, {
          error: emojiNumericId
            ? 'Emoji ID not found. Add that emoji to the bot application or server first.'
            : 'Emoji not found. Use a numeric emoji ID, <:name:ID>, or the name of a server or bot application emoji.',
        });
        return;
      }

      const result = autoReacter.addRule({
        userId,
        emojiId: resolved.emojiId,
        emojiName: resolved.emojiName,
        animated: resolved.animated,
        keywords,
      });
      if (!result.ok) {
        sendJson(res, 400, { error: result.error || 'Could not add that rule.' });
        return;
      }
      sendJson(res, 200, {
        ok: true,
        added: result.added,
        rule: result.rule,
        rules: autoReacter.listRules(),
        activity: autoReacter.listActivity(),
      });
      return;
    }

    if (pathname === '/api/autoreact/remove' && method === 'POST') {
      if (!autoReacter) {
        sendJson(res, 503, { error: 'Auto reactions are not available on this bot.' });
        return;
      }
      const body = await readJsonBody(req);
      const userId = extractNumericId(body.userId);
      const emojiId = extractNumericId(body.emojiId);
      if (!emojiId || (body.userId !== undefined && String(body.userId).trim() && !userId)) {
        sendJson(res, 400, { error: 'Choose a rule to remove.' });
        return;
      }
      const removed = autoReacter.removeRule({ userId, emojiId });
      if (!removed) {
        sendJson(res, 404, { error: 'That rule was not found (built-in rules cannot be removed).' });
        return;
      }
      sendJson(res, 200, {
        ok: true,
        rules: autoReacter.listRules(),
        activity: autoReacter.listActivity(),
      });
      return;
    }

    if (pathname === '/api/send' && method === 'POST') {
      const now = Date.now();
      const history = (sendHistory.get(session.token) || []).filter(
        (stamp) => stamp > now - sendWindowMs,
      );
      if (history.length >= maxSendsPerWindow) {
        sendJson(res, 429, { error: 'Too many messages in the last minute — wait a moment.' });
        return;
      }
      if (history.length && now - history[history.length - 1] < minSendGapMs) {
        sendJson(res, 429, { error: 'Slow down — wait a second between messages.' });
        return;
      }

      const body = await readJsonBody(req);
      const channelId = typeof body.channelId === 'string' ? body.channelId.trim() : '';
      if (!/^\d+$/.test(channelId)) {
        sendJson(res, 400, { error: 'Choose a channel first.' });
        return;
      }
      const allowed = listSendableChannels(client, guildId).find(
        (entry) => entry.id === channelId,
      );
      if (!allowed) {
        sendJson(res, 400, { error: 'That channel is not available to the bot.' });
        return;
      }
      const built = buildDiscordPayload(body);
      if (!built.ok) {
        sendJson(res, 400, { error: built.error });
        return;
      }

      let channel = client?.channels?.cache?.get(channelId) || null;
      if (!channel && typeof client?.channels?.fetch === 'function') {
        channel = await client.channels.fetch(channelId).catch(() => null);
      }
      if (!channel || typeof channel.send !== 'function') {
        sendJson(res, 400, { error: 'I could not open that channel.' });
        return;
      }

      try {
        let payload = built.payload;
        if (autoReacter) {
          const ruleUserIds = autoReacter.listRules().map((rule) => rule.userId);
          payload = addRuleMentionPermissions(payload, ruleUserIds);
        }
        const sent = await channel.send(payload);
        history.push(now);
        sendHistory.set(session.token, history);
        let reacted = [];
        if (autoReacter && sent) {
          try {
            reacted = await autoReacter.handleMessage(sent, { allowBot: true });
          } catch (error) {
            if (!quiet) console.warn('Auto-reaction after web send failed:', error.message || error);
          }
        }
        const link = sent?.id
          ? `https://discord.com/channels/${allowed.guildId}/${allowed.id}/${sent.id}`
          : null;
        sendJson(res, 200, {
          ok: true,
          channel: { id: allowed.id, name: allowed.name },
          messageId: sent?.id || null,
          link,
          ...(autoReacter
            ? { reacted: reacted.length, activity: autoReacter.listActivity() }
            : {}),
        });
      } catch (error) {
        if (!quiet) console.warn(`Web panel: could not send to #${allowed.name}:`, error.message);
        sendJson(res, 502, {
          error: `Discord rejected the message: ${String(error.message || 'unknown error').slice(0, 200)}`,
        });
      }
      return;
    }

    sendJson(res, 404, { error: 'Not found.' });
  }

  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      const pathname = url.pathname;
      const method = req.method || 'GET';

      if (pathname.startsWith('/api/')) {
        await handleApi(req, res, pathname);
        return;
      }

      if (method === 'GET' || method === 'HEAD') {
        const entry = STATIC_FILES[pathname];
        if (entry) {
          serveStatic(res, entry);
          return;
        }
      }

      sendText(res, 404, 'Not found');
    } catch (error) {
      const status = error && error.statusCode ? error.statusCode : 500;
      if (status >= 500 && !quiet) console.error('Web server error:', error);
      if (!res.headersSent) {
        sendJson(res, status, { error: error?.message || 'Server error.' });
      } else {
        res.end();
      }
    }
  });
}

async function startWebServer(options = {}) {
  const { port, host = '0.0.0.0', quiet = false } = options;
  if (port === undefined || port === null || port === '' || Number.isNaN(Number(port))) {
    if (!quiet) console.warn('Web panel: no port configured — skipping web panel.');
    return null;
  }
  const server = createWebServer(options);
  const displayHost = host === '0.0.0.0' || host === '::' ? 'localhost' : host;

  const started = await new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    server.once('error', (error) => {
      if (!quiet) console.warn(`Could not start web panel on ${host}:${port}: ${error.message}`);
      finish(null);
    });
    server.listen(port, host, () => {
      const address = server.address();
      const actualPort = address && typeof address === 'object' ? address.port : port;
      if (!quiet) console.log(`Web panel listening on http://${displayHost}:${actualPort}`);
      finish(server);
    });
  });

  if (started) {
    started.on('error', (error) => {
      if (!quiet) console.warn('Web panel error:', error?.message || error);
    });
  }
  return started;
}

module.exports = {
  PUBLIC_DIR,
  COOKIE_NAME,
  parseCookies,
  extractNumericId,
  safeEqualText,
  parseColor,
  buildDiscordPayload,
  linkRuleUserIds,
  addRuleMentionPermissions,
  listSendableChannels,
  createWebServer,
  startWebServer,
};
