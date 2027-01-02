'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { ChannelType } = require('discord.js');

const {
  parseCookies,
  safeEqualText,
  parseColor,
  buildDiscordPayload,
  addRuleMentionPermissions,
  listSendableChannels,
  createWebServer,
  startWebServer,
} = require('../web');
const { createAutoReacter } = require('../autoreact');

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

test('parseCookies reads multiple cookies and tolerates malformed values', () => {
  assert.deepEqual(parseCookies('eh_panel=abc123; theme=dark; broken; x=%E0%A4%A'), {
    eh_panel: 'abc123',
    theme: 'dark',
    x: '%E0%A4%A',
  });
  assert.deepEqual(parseCookies(''), {});
  assert.deepEqual(parseCookies(undefined), {});
});

test('safeEqualText compares passwords without leaking length', () => {
  assert.equal(safeEqualText('hunter2', 'hunter2'), true);
  assert.equal(safeEqualText('hunter2', 'hunter3'), false);
  assert.equal(safeEqualText('short', 'much longer password'), false);
  assert.equal(safeEqualText('', ''), true);
});

test('parseColor accepts hex strings, numbers and falls back safely', () => {
  assert.equal(parseColor('#dc2626'), 0xdc2626);
  assert.equal(parseColor('2563eb'), 0x2563eb);
  assert.equal(parseColor('#fff'), 0xffffff);
  assert.equal(parseColor(0x123456), 0x123456);
  assert.equal(parseColor('#zzzzzz', 0x000000), 0x000000);
  assert.equal(parseColor('', 0xabcdef), 0xabcdef);
  assert.equal(parseColor(null), 0xdc2626);
  assert.equal(parseColor(-1, 0x010203), 0x010203);
});

test('buildDiscordPayload builds plain messages and disables mentions', () => {
  const result = buildDiscordPayload({ content: '  Hello @everyone  ' });
  assert.deepEqual(result, {
    ok: true,
    payload: { content: 'Hello @everyone', allowedMentions: { parse: [] } },
  });
});

test('buildDiscordPayload validates empty, too long and non-string input', () => {
  assert.equal(buildDiscordPayload({}).ok, false);
  assert.equal(buildDiscordPayload({ content: '   ' }).ok, false);
  assert.equal(buildDiscordPayload({ content: 123 }).ok, false);
  assert.equal(buildDiscordPayload({ content: 'a'.repeat(2001) }).ok, false);
  assert.equal(buildDiscordPayload({ content: 'a'.repeat(2000) }).ok, true);
});

test('buildDiscordPayload builds embeds with title, color and description', () => {
  const result = buildDiscordPayload({
    content: 'Body text',
    embed: true,
    embedTitle: '  Maintenance  ',
    embedColor: '#16a34a',
  });
  assert.deepEqual(result, {
    ok: true,
    payload: {
      embeds: [{ color: 0x16a34a, title: 'Maintenance', description: 'Body text' }],
      allowedMentions: { parse: [] },
    },
  });
});

test('buildDiscordPayload allows title-only embeds and rejects invalid embed input', () => {
  const titleOnly = buildDiscordPayload({ embed: true, embedTitle: 'Notice' });
  assert.equal(titleOnly.ok, true);
  assert.deepEqual(titleOnly.payload.embeds, [{ color: 0xdc2626, title: 'Notice' }]);

  assert.equal(buildDiscordPayload({ embed: true, embedTitle: '' }).ok, false);
  assert.equal(buildDiscordPayload({ embed: true, embedTitle: 'x'.repeat(257) }).ok, false);
  assert.equal(
    buildDiscordPayload({ embed: true, embedTitle: 'x'.repeat(256) }).ok,
    true,
  );
  assert.equal(buildDiscordPayload({ content: 'x'.repeat(2001), embed: true, embedTitle: 'T' }).ok, false);
});

test('addRuleMentionPermissions allows only configured rule user mentions', () => {
  const payload = { content: 'hey <@1412818956158242906> and <@999999999999999999>', allowedMentions: { parse: [] } };
  const updated = addRuleMentionPermissions(payload, ['1412818956158242906']);
  assert.deepEqual(updated.allowedMentions, { parse: [], users: ['1412818956158242906'] });
  assert.equal(payload.allowedMentions.users, undefined);

  const embedPayload = {
    embeds: [{ description: 'ping <@!1412818956158242906>', title: 'Hi' }],
    allowedMentions: { parse: [] },
  };
  const updatedEmbed = addRuleMentionPermissions(embedPayload, ['1412818956158242906']);
  assert.deepEqual(updatedEmbed.allowedMentions, { parse: [], users: ['1412818956158242906'] });

  const unchanged = addRuleMentionPermissions(payload, ['1559498225973465102']);
  assert.deepEqual(unchanged.allowedMentions, { parse: [] });

  const bare = addRuleMentionPermissions(
    { content: 'ping 1412818956158242906 now', allowedMentions: { parse: [] } },
    ['1412818956158242906'],
  );
  assert.equal(bare.content, 'ping <@1412818956158242906> now');
  assert.deepEqual(bare.allowedMentions, { parse: [], users: ['1412818956158242906'] });

  const alreadyMentioned = addRuleMentionPermissions(
    { content: 'ping <@!1412818956158242906> now', allowedMentions: { parse: [] } },
    ['1412818956158242906'],
  );
  assert.equal(alreadyMentioned.content, 'ping <@!1412818956158242906> now');
  assert.deepEqual(alreadyMentioned.allowedMentions, { parse: [], users: ['1412818956158242906'] });

  const everyone = addRuleMentionPermissions(
    { content: '@everyone <@&123456789012345678>', allowedMentions: { parse: [] } },
    ['1412818956158242906'],
  );
  assert.deepEqual(everyone.allowedMentions, { parse: [] });
});

// ---------------------------------------------------------------------------
// Channel listing
// ---------------------------------------------------------------------------

function makeFakeClient() {
  const sent = [];
  const category = { name: 'Information' };

  const general = {
    id: '555',
    name: 'general',
    type: ChannelType.GuildText,
    parent: category,
    rawPosition: 2,
    send: async (payload) => {
      sent.push({ channelId: '555', payload });
      return { id: '999' };
    },
  };
  const announcements = {
    id: '444',
    name: 'announcements',
    type: ChannelType.GuildAnnouncement,
    parent: category,
    rawPosition: 1,
    send: async (payload) => {
      sent.push({ channelId: '444', payload });
      return { id: '888' };
    },
  };
  const hidden = {
    id: '666',
    name: 'staff-only',
    type: ChannelType.GuildText,
    parent: null,
    rawPosition: 3,
    botCanSend: false,
    send: async () => ({ id: '777' }),
  };
  const voice = {
    id: '333',
    name: 'Voice',
    type: ChannelType.GuildVoice,
    parent: null,
    rawPosition: 4,
  };
  const otherGuildChannel = {
    id: '222',
    name: 'other-guild',
    type: ChannelType.GuildText,
    parent: null,
    rawPosition: 0,
    send: async () => ({ id: '111' }),
  };

  const guild = {
    id: '111',
    name: 'Test Guild',
    members: {
      me: {
        permissionsIn: (channel) => ({
          has: (bit) => {
            assert.equal(bit, 1n << 11n); // SendMessages
            return channel.botCanSend !== false;
          },
        }),
      },
    },
    channels: { cache: new Map([general, announcements, hidden, voice].map((c) => [c.id, c])) },
  };
  const otherGuild = {
    id: '222',
    name: 'Other Guild',
    members: {
      me: {
        permissionsIn: () => ({ has: () => true }),
      },
    },
    channels: { cache: new Map([[otherGuildChannel.id, otherGuildChannel]]) },
  };

  const allChannels = new Map([general, announcements, hidden, voice, otherGuildChannel].map((c) => [c.id, c]));

  return {
    sent,
    client: {
      isReady: () => true,
      user: { tag: 'TestBot#0001' },
      guilds: { cache: new Map([[guild.id, guild], [otherGuild.id, otherGuild]]) },
      channels: { cache: allChannels, fetch: async () => null },
    },
  };
}

test('listSendableChannels filters by type, permission and guild, then sorts', () => {
  const { client } = makeFakeClient();
  const channels = listSendableChannels(client, '111');
  assert.deepEqual(
    channels.map((c) => c.id),
    ['444', '555'],
  );
  assert.deepEqual(channels[0], {
    id: '444',
    name: 'announcements',
    guildId: '111',
    guildName: 'Test Guild',
    category: 'Information',
    position: 1,
  });
});

test('listSendableChannels without guildId includes other guilds', () => {
  const { client } = makeFakeClient();
  assert.deepEqual(
    listSendableChannels(client).map((c) => c.id),
    ['222', '444', '555'],
  );
  assert.deepEqual(listSendableChannels(null), []);
});

// ---------------------------------------------------------------------------
// HTTP integration
// ---------------------------------------------------------------------------

async function withServer(fn, options = {}) {
  const fake = makeFakeClient();
  const server = createWebServer({
    client: fake.client,
    password: 'secret-password',
    guildId: '111',
    quiet: true,
    ...options,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  try {
    await fn({ base, fake });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function login(base, password = 'secret-password', headers = {}) {
  const res = await fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ password }),
  });
  const setCookie = res.headers.get('set-cookie') || '';
  return { res, setCookie, cookie: setCookie.split(';')[0] };
}

async function postJson(base, path, cookie, body) {
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  return { res, data };
}

test('health and session endpoints work without logging in', async () => {
  await withServer(async ({ base }) => {
    const health = await fetch(`${base}/api/health`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { ok: true, online: true, bot: 'TestBot#0001' });

    const session = await fetch(`${base}/api/session`);
    assert.equal(session.status, 200);
    assert.deepEqual(await session.json(), { authenticated: false, bot: 'TestBot#0001' });

    const channels = await fetch(`${base}/api/channels`);
    assert.equal(channels.status, 401);

    const send = await postJson(base, '/api/send', '', { channelId: '555', content: 'nope' });
    assert.equal(send.res.status, 401);
  });
});

test('login rejects wrong passwords and accepts the configured password with a hardened cookie', async () => {
  await withServer(async ({ base }) => {
    const wrong = await login(base, 'wrong');
    assert.equal(wrong.res.status, 401);
    assert.equal(wrong.setCookie, '');

    const ok = await login(base);
    assert.equal(ok.res.status, 200);
    assert.equal(ok.res.headers.get('set-cookie').includes('HttpOnly'), true);
    assert.equal(ok.res.headers.get('set-cookie').includes('SameSite=Strict'), true);
    assert.equal(ok.res.headers.get('set-cookie').includes('Secure'), false);
    assert.match(ok.cookie, /^eh_panel=[0-9a-f]{64}$/);

    const session = await fetch(`${base}/api/session`, { headers: { Cookie: ok.cookie } });
    assert.deepEqual(await session.json(), { authenticated: true, bot: 'TestBot#0001' });
  });
});

test('login cookie gets the Secure flag behind an https proxy', async () => {
  await withServer(async ({ base }) => {
    const ok = await login(base, 'secret-password', { 'x-forwarded-proto': 'https' });
    assert.equal(ok.res.status, 200);
    assert.equal(ok.res.headers.get('set-cookie').includes('Secure'), true);
  });
});

test('login is locked out after repeated failures from the same client', async () => {
  await withServer(async ({ base }) => {
    for (let i = 0; i < 8; i += 1) {
      const attempt = await login(base, `wrong-${i}`);
      assert.equal(attempt.res.status, 401);
    }
    const blocked = await login(base, 'wrong-again');
    assert.equal(blocked.res.status, 429);
    assert.match((await blocked.res.json()).error, /Too many attempts/);

    const lockedOutCorrect = await login(base);
    assert.equal(lockedOutCorrect.res.status, 429);
  });
});

test('channels endpoint lists only sendable channels after login', async () => {
  await withServer(async ({ base }) => {
    const { cookie } = await login(base);
    const res = await fetch(`${base}/api/channels`, { headers: { Cookie: cookie } });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.bot, 'TestBot#0001');
    assert.deepEqual(
      data.channels.map((c) => c.id),
      ['444', '555'],
    );
  });
});

test('sending a plain message calls the channel and returns a Discord link', async () => {
  await withServer(async ({ base, fake }) => {
    const { cookie } = await login(base);
    const { res, data } = await postJson(base, '/api/send', cookie, {
      channelId: '555',
      content: '  Server restart in 5 minutes  ',
    });

    assert.equal(res.status, 200);
    assert.deepEqual(fake.sent, [
      {
        channelId: '555',
        payload: { content: 'Server restart in 5 minutes', allowedMentions: { parse: [] } },
      },
    ]);
    assert.deepEqual(data, {
      ok: true,
      channel: { id: '555', name: 'general' },
      messageId: '999',
      link: 'https://discord.com/channels/111/555/999',
    });
  });
});

test('sending an embed uses the embed payload', async () => {
  await withServer(async ({ base, fake }) => {
    const { cookie } = await login(base);
    const { res } = await postJson(base, '/api/send', cookie, {
      channelId: '444',
      content: 'Line one\nLine two',
      embed: true,
      embedTitle: 'Announcement',
      embedColor: '#2563eb',
    });

    assert.equal(res.status, 200);
    assert.deepEqual(fake.sent[0], {
      channelId: '444',
      payload: {
        embeds: [
          {
            color: 0x2563eb,
            title: 'Announcement',
            description: 'Line one\nLine two',
          },
        ],
        allowedMentions: { parse: [] },
      },
    });
  });
});

test('send endpoint rejects invalid input and unavailable channels', async () => {
  await withServer(async ({ base, fake }) => {
    const { cookie } = await login(base);

    const noChannel = await postJson(base, '/api/send', cookie, { channelId: '', content: 'hi' });
    assert.equal(noChannel.res.status, 400);
    assert.match(noChannel.data.error, /Choose a channel/);

    const badChannelId = await postJson(base, '/api/send', cookie, { channelId: 'abc', content: 'hi' });
    assert.equal(badChannelId.res.status, 400);

    const notAllowed = await postJson(base, '/api/send', cookie, { channelId: '666', content: 'hi' });
    assert.equal(notAllowed.res.status, 400);
    assert.match(notAllowed.data.error, /not available/);

    const otherGuild = await postJson(base, '/api/send', cookie, { channelId: '222', content: 'hi' });
    assert.equal(otherGuild.res.status, 400);

    const voice = await postJson(base, '/api/send', cookie, { channelId: '333', content: 'hi' });
    assert.equal(voice.res.status, 400);

    const empty = await postJson(base, '/api/send', cookie, { channelId: '555', content: '   ' });
    assert.equal(empty.res.status, 400);

    const tooLong = await postJson(base, '/api/send', cookie, {
      channelId: '555',
      content: 'a'.repeat(2001),
    });
    assert.equal(tooLong.res.status, 400);
    assert.match(tooLong.data.error, /2000/);

    assert.deepEqual(fake.sent, []);
  });
});

test('send endpoint throttles rapid and excessive messages per session', async () => {
  await withServer(async ({ base, fake }) => {
    const { cookie } = await login(base);

    const first = await postJson(base, '/api/send', cookie, { channelId: '555', content: 'one' });
    assert.equal(first.res.status, 200);

    const rapid = await postJson(base, '/api/send', cookie, { channelId: '555', content: 'two' });
    assert.equal(rapid.res.status, 429);
    assert.match(rapid.data.error, /wait a second/);
    assert.equal(fake.sent.length, 1);
  });

  await withServer(
    async ({ base, fake }) => {
      const { cookie } = await login(base);
      const first = await postJson(base, '/api/send', cookie, { channelId: '555', content: 'one' });
      assert.equal(first.res.status, 200);
      const second = await postJson(base, '/api/send', cookie, { channelId: '555', content: 'two' });
      assert.equal(second.res.status, 200);
      const third = await postJson(base, '/api/send', cookie, { channelId: '555', content: 'three' });
      assert.equal(third.res.status, 429);
      assert.match(third.data.error, /Too many messages/);
      assert.equal(fake.sent.length, 2);
    },
    { minSendGapMs: 0, maxSendsPerWindow: 2, sendWindowMs: 60 * 1000 },
  );
});

test('send endpoint handles Discord failures without crashing', async () => {
  await withServer(
    async ({ base, fake }) => {
      const { cookie } = await login(base);
      fake.client.channels.cache.get('555').send = async () => {
        throw new Error('Missing Permissions');
      };
      const { res, data } = await postJson(base, '/api/send', cookie, {
        channelId: '555',
        content: 'hello',
      });
      assert.equal(res.status, 502);
      assert.match(data.error, /Missing Permissions/);
    },
    { quiet: true },
  );
});

test('json body limit and malformed json are rejected', async () => {
  await withServer(async ({ base }) => {
    const { cookie } = await login(base);

    const broken = await postJson(base, '/api/send', cookie, '{"channelId":');
    assert.equal(broken.res.status, 400);

    const huge = await postJson(base, '/api/send', cookie, {
      channelId: '555',
      content: 'x',
      padding: 'y'.repeat(20 * 1024),
    });
    assert.equal(huge.res.status, 413);
  });
});

test('logout invalidates the session cookie', async () => {
  await withServer(async ({ base }) => {
    const { cookie } = await login(base);
    const send = await postJson(base, '/api/send', cookie, { channelId: '555', content: 'before logout' });
    assert.equal(send.res.status, 200);

    const logout = await postJson(base, '/api/logout', cookie, {});
    assert.equal(logout.res.status, 200);
    assert.match(logout.res.headers.get('set-cookie'), /Max-Age=0/);

    const after = await postJson(base, '/api/send', cookie, { channelId: '555', content: 'after logout' });
    assert.equal(after.res.status, 401);

    const channels = await fetch(`${base}/api/channels`, { headers: { Cookie: cookie } });
    assert.equal(channels.status, 401);
  });
});

test('expired sessions are rejected', async () => {
  await withServer(
    async ({ base }) => {
      const { cookie } = await login(base);
      await new Promise((resolve) => setTimeout(resolve, 25));
      const res = await fetch(`${base}/api/channels`, { headers: { Cookie: cookie } });
      assert.equal(res.status, 401);
    },
    { sessionTtlMs: 10 },
  );
});

test('static assets are served with security headers and CSP', async () => {
  await withServer(async ({ base }) => {
    for (const [route, type] of [
      ['/', 'text/html'],
      ['/index.html', 'text/html'],
      ['/app.js', 'text/javascript'],
      ['/styles.css', 'text/css'],
      ['/favicon.svg', 'image/svg+xml'],
    ]) {
      const res = await fetch(`${base}${route}`);
      assert.equal(res.status, 200, route);
      assert.equal(res.headers.get('content-type').startsWith(type), true, route);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(res.headers.get('x-frame-options'), 'DENY');
      const csp = res.headers.get('content-security-policy');
      assert.match(csp, /default-src 'self'/);
      assert.match(csp, /script-src 'self'/);
      assert.match(csp, /frame-ancestors 'none'/);
      const body = await res.text();
      assert.equal(body.includes('secret-password'), false);
    }

    const index = await (await fetch(`${base}/`)).text();
    assert.equal(index.includes('Reaction Roles'), true);

    const missing = await fetch(`${base}/does-not-exist`);
    assert.equal(missing.status, 404);

    const apiMissing = await fetch(`${base}/api/does-not-exist`);
    assert.equal(apiMissing.status, 401);

    const { cookie } = await login(base);
    const apiMissingAuthed = await fetch(`${base}/api/does-not-exist`, {
      headers: { Cookie: cookie },
    });
    assert.equal(apiMissingAuthed.status, 404);

    const wrongMethod = await fetch(`${base}/api/health`, { method: 'POST' });
    assert.equal(wrongMethod.status, 401);
    const wrongMethodAuthed = await fetch(`${base}/api/health`, {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    assert.equal(wrongMethodAuthed.status, 404);
  });
});

test('autoreact endpoints list, add with keyword, and remove custom rules', async () => {
  const reacter = createAutoReacter({ rules: [] });
  await withServer(
    async ({ base, fake }) => {
      const kyroEmoji = { id: '1588530179804897395', name: 'Kyro', animated: false };
      fake.client.application = {
        emojis: {
          cache: new Map(),
          fetch: async (id) => {
            if (!id) return new Map([[kyroEmoji.id, kyroEmoji]]);
            if (id === kyroEmoji.id) return kyroEmoji;
            throw new Error('Unknown Emoji');
          },
        },
      };

      const unauth = await fetch(`${base}/api/autoreact`);
      assert.equal(unauth.status, 401);

      const unauthEmojis = await fetch(`${base}/api/emojis`);
      assert.equal(unauthEmojis.status, 401);

      const { cookie } = await login(base);
      const emojiRes = await fetch(`${base}/api/emojis`, { headers: { Cookie: cookie } });
      assert.equal(emojiRes.status, 200);
      assert.deepEqual((await emojiRes.json()).emojis, [
        { emojiId: '1588530179804897395', emojiName: 'Kyro', animated: false },
      ]);

      const initial = await fetch(`${base}/api/autoreact`, { headers: { Cookie: cookie } });
      assert.equal(initial.status, 200);
      assert.deepEqual((await initial.json()).rules, []);

      const badIds = await postJson(base, '/api/autoreact', cookie, {
        userId: 'abc',
        emojiId: '1588530179804897395',
      });
      assert.equal(badIds.res.status, 400);

      const nothingToMatch = await postJson(base, '/api/autoreact', cookie, {
        userId: '',
        emojiId: '1588530179804897395',
      });
      assert.equal(nothingToMatch.res.status, 400);
      assert.match(nothingToMatch.data.error, /user ID, a trigger word, or both/);

      const keywordOnly = await postJson(base, '/api/autoreact', cookie, {
        userId: '',
        emojiId: '1588530179804897395',
        keyword: 'kyro',
      });
      assert.equal(keywordOnly.res.status, 200);
      assert.equal(keywordOnly.data.rule.userId, '');
      assert.deepEqual(keywordOnly.data.rule.keywords, ['kyro']);
      const removedKeywordOnly = await postJson(base, '/api/autoreact/remove', cookie, {
        userId: '',
        emojiId: '1588530179804897395',
      });
      assert.equal(removedKeywordOnly.res.status, 200);
      assert.deepEqual(removedKeywordOnly.data.rules, []);

      const missingEmoji = await postJson(base, '/api/autoreact', cookie, {
        userId: '1412818956158242906',
        emojiId: '1500000000000000099',
      });
      assert.equal(missingEmoji.res.status, 400);
      assert.match(missingEmoji.data.error, /Emoji ID not found/);

      const tooManyKeywords = await postJson(base, '/api/autoreact', cookie, {
        userId: '1412818956158242906',
        emojiId: '1588530179804897395',
        keyword: 'a,b,c,d,e,f',
      });
      assert.equal(tooManyKeywords.res.status, 400);

      const wrappedIds = await postJson(base, '/api/autoreact', cookie, {
        userId: '<@!1412818956158242906>',
        emojiId: '<:Kyro:1588530179804897395>',
        keyword: 'Kyro, ky',
      });
      assert.equal(wrappedIds.res.status, 200);
      assert.equal(wrappedIds.data.added, true);
      assert.equal(wrappedIds.data.rule.builtIn, false);
      assert.equal(wrappedIds.data.rule.emojiName, 'Kyro');
      assert.deepEqual(wrappedIds.data.rule.keywords, ['Kyro', 'ky']);
      assert.equal(wrappedIds.data.rules.length, 1);

      await postJson(base, '/api/autoreact/remove', cookie, {
        userId: '1412818956158242906',
        emojiId: '1588530179804897395',
      });

      const nameEmoji = await postJson(base, '/api/autoreact', cookie, {
        userId: '842767917854359594',
        emojiId: 'kyro',
        keyword: 'hamza',
      });
      assert.equal(nameEmoji.res.status, 200);
      assert.equal(nameEmoji.data.rule.emojiId, '1588530179804897395');
      assert.equal(nameEmoji.data.rule.userId, '842767917854359594');
      assert.deepEqual(nameEmoji.data.rule.keywords, ['hamza']);
      assert.equal(Array.isArray(nameEmoji.data.activity), true);

      const check = await postJson(base, '/api/autoreact/test', cookie, {
        text: 'hey <@842767917854359594> and hamza',
      });
      assert.equal(check.res.status, 200);
      assert.deepEqual(
        check.data.matches.map((match) => match.emojiId),
        ['1588530179804897395'],
      );
      await postJson(base, '/api/autoreact/remove', cookie, {
        userId: '842767917854359594',
        emojiId: '1588530179804897395',
      });

      const added = await postJson(base, '/api/autoreact', cookie, {
        userId: '1412818956158242906',
        emojiId: '1588530179804897395',
        keyword: 'Kyro, ky',
      });
      assert.equal(added.res.status, 200);
      assert.equal(added.data.added, true);
      assert.equal(added.data.rule.builtIn, false);
      assert.equal(added.data.rule.emojiName, 'Kyro');
      assert.deepEqual(added.data.rule.keywords, ['Kyro', 'ky']);
      assert.equal(added.data.rules.length, 1);

      const duplicate = await postJson(base, '/api/autoreact', cookie, {
        userId: '1412818956158242906',
        emojiId: '1588530179804897395',
        keyword: 'Kyro',
      });
      assert.equal(duplicate.res.status, 200);
      assert.equal(duplicate.data.added, false);
      assert.equal(duplicate.data.rules.length, 1);

      const removed = await postJson(base, '/api/autoreact/remove', cookie, {
        userId: '1412818956158242906',
        emojiId: '1588530179804897395',
      });
      assert.equal(removed.res.status, 200);
      assert.deepEqual(removed.data.rules, []);

      const removeAgain = await postJson(base, '/api/autoreact/remove', cookie, {
        userId: '1412818956158242906',
        emojiId: '1588530179804897395',
      });
      assert.equal(removeAgain.res.status, 404);
    },
    { autoReacter: reacter },
  );
});

test('web send allows configured user pings and triggers the matching reaction', async () => {
  const rules = [
    {
      userId: '1412818956158242906',
      emojiId: '1588530179804897395',
      emojiName: 'Kyro',
      animated: false,
      keywords: ['kyro'],
    },
  ];
  const reacter = createAutoReacter({ rules });

  await withServer(
    async ({ base, fake }) => {
      const reacted = [];
      const guild = fake.client.guilds.cache.get('111');
      const channel = fake.client.channels.cache.get('555');
      channel.send = async (payload) => {
        fake.sent.push({ channelId: '555', payload });
        return {
          id: '999',
          content: payload.content || '',
          embeds: payload.embeds || [],
          author: { bot: true },
          guild,
          async react(emoji) {
            reacted.push(emoji);
            return emoji;
          },
        };
      };

      const { cookie } = await login(base);
      const ping = await postJson(base, '/api/send', cookie, {
        channelId: '555',
        content: 'hey <@1412818956158242906> and @everyone',
      });
      assert.equal(ping.res.status, 200);
      assert.equal(ping.data.reacted, 1);
      assert.deepEqual(fake.sent[0].payload.allowedMentions, {
        parse: [],
        users: ['1412818956158242906'],
      });
      assert.deepEqual(reacted, ['<:Kyro:1588530179804897395>']);
      assert.equal(ping.data.activity[0].source, 'web');
      assert.equal(ping.data.activity[0].matched[0].ok, true);

      const keyword = await postJson(base, '/api/send', cookie, {
        channelId: '555',
        content: 'hello Kyro!',
      });
      assert.equal(keyword.res.status, 200);
      assert.equal(keyword.data.reacted, 1);
      assert.deepEqual(fake.sent[1].payload.allowedMentions, { parse: [] });
      assert.deepEqual(reacted, [
        '<:Kyro:1588530179804897395>',
        '<:Kyro:1588530179804897395>',
      ]);
    },
    { autoReacter: reacter, minSendGapMs: 0 },
  );
});

test('startWebServer skips when no port is given and starts/listens when a port is given', async () => {
  assert.equal(await startWebServer({ port: undefined, quiet: true }), null);
  assert.equal(await startWebServer({ port: '', quiet: true }), null);

  const fake = makeFakeClient();
  const server = await startWebServer({
    client: fake.client,
    password: 'secret-password',
    guildId: '111',
    port: 0,
    host: '127.0.0.1',
    quiet: true,
  });
  assert.ok(server);
  try {
    const { port } = server.address();
    const health = await fetch(`http://127.0.0.1:${port}/api/health`);
    assert.equal(health.status, 200);
    assert.equal((await health.json()).online, true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('startWebServer returns null instead of crashing when the port is already in use', async () => {
  const blocker = await startWebServer({
    client: makeFakeClient().client,
    password: 'secret-password',
    port: 0,
    host: '127.0.0.1',
    quiet: true,
  });
  assert.ok(blocker);
  const { port } = blocker.address();
  try {
    const second = await startWebServer({
      client: makeFakeClient().client,
      password: 'secret-password',
      port,
      host: '127.0.0.1',
      quiet: true,
    });
    assert.equal(second, null);
  } finally {
    await new Promise((resolve) => blocker.close(resolve));
  }
});

test('server error responses do not expose stack traces', async () => {
  await withServer(async ({ base }) => {
    const { cookie } = await login(base);
    const { res, data } = await postJson(base, '/api/send', cookie, 'not json');
    assert.equal(res.status, 400);
    assert.equal(data.error, 'Invalid JSON body.');
  });
});


test('AI model settings require login and expose the current model and available models', async () => {
  await withServer(
    async ({ base }) => {
      const unauth = await fetch(`${base}/api/settings`);
      assert.equal(unauth.status, 401);

      const { cookie } = await login(base);
      const res = await fetch(`${base}/api/settings`, { headers: { Cookie: cookie } });
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.ok, true);
      assert.equal(data.aiEnabled, true);
      assert.equal(data.model, 'gemini-3.5-flash-lite');
      assert.equal(data.defaultModel, 'gemini-3.5-flash-lite');
      assert.equal(data.canChangeModel, true);
      assert.deepEqual(data.models.map((m) => m.id), [
        'gemini-3.8-flash',
        'gemini-3.5-flash-lite',
      ]);
      assert.equal(data.modelsError, '');
    },
    {
      getModel: () => 'gemini-3.5-flash-lite',
      setModel: async (model) => model,
      defaultModel: 'gemini-3.5-flash-lite',
      listModels: async () => [
        { id: 'gemini-3.8-flash', displayName: 'Gemini 3.8 Flash' },
        { id: 'gemini-3.5-flash-lite', displayName: 'Gemini 3.5 Flash Lite' },
      ],
    },
  );
});

test('POST /api/settings/model changes the model and reports errors', async () => {
  const calls = [];
  await withServer(
    async ({ base }) => {
      const { cookie } = await login(base);
      const ok = await postJson(base, '/api/settings/model', cookie, { model: 'gemini-3.8-flash' });
      assert.equal(ok.res.status, 200);
      assert.deepEqual(ok.data, { ok: true, model: 'gemini-3.8-flash' });
      assert.deepEqual(calls, ['gemini-3.8-flash']);

      const empty = await postJson(base, '/api/settings/model', cookie, { model: '   ' });
      assert.equal(empty.res.status, 400);
      assert.match(empty.data.error, /Choose a model/);

      const rejected = await postJson(base, '/api/settings/model', cookie, { model: 'bad model' });
      assert.equal(rejected.res.status, 400);
      assert.match(rejected.data.error, /valid .*model/i);

      const thrown = await postJson(base, '/api/settings/model', cookie, { model: 'nope' });
      assert.equal(thrown.res.status, 503);
      assert.match(thrown.data.error, /disabled/i);
    },
    {
      getModel: () => 'gemini-3.5-flash-lite',
      setModel: async (model) => {
        calls.push(model);
        if (model === 'bad model') {
          const error = new Error('Enter a valid Gemini model ID.');
          error.statusCode = 400;
          throw error;
        }
        if (model === 'nope') {
          const error = new Error('The AI assistant is disabled.');
          error.statusCode = 503;
          throw error;
        }
        return model;
      },
    },
  );
});

test('settings still shows the current model when listing models fails or no AI is configured', async () => {
  await withServer(
    async ({ base }) => {
      const { cookie } = await login(base);
      const res = await fetch(`${base}/api/settings`, { headers: { Cookie: cookie } });
      const data = await res.json();
      assert.equal(data.model, 'gemini-3.8-flash');
      assert.equal(data.modelsError, 'Gemini API key was rejected.');
      assert.equal(data.models.some((m) => m.id === 'gemini-3.8-flash'), true);
      assert.equal(data.canChangeModel, false);

      const change = await postJson(base, '/api/settings/model', cookie, { model: 'x-model' });
      assert.equal(change.res.status, 503);
    },
    {
      getModel: () => 'gemini-3.8-flash',
      listModels: async () => {
        throw new Error('Gemini API key was rejected.');
      },
    },
  );

  await withServer(async ({ base }) => {
    const { cookie } = await login(base);
    const res = await fetch(`${base}/api/settings`, { headers: { Cookie: cookie } });
    const data = await res.json();
    assert.equal(data.aiEnabled, false);
    assert.equal(data.model, null);
    assert.equal(data.canChangeModel, false);
    assert.deepEqual(data.models, []);
  });
});
