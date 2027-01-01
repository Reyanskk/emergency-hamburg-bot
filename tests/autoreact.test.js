'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  extractMentionedUserIds,
  textContainsKeyword,
  formatCustomEmoji,
  resolveRuleEmoji,
  resolveEmojiById,
  matchAutoReactions,
  createAutoReacter,
} = require('../autoreact');

const RULES = [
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
];

function fakeMessage(content, overrides = {}) {
  const reactions = [];
  return {
    content,
    author: { bot: false },
    guild: { emojis: { cache: new Map() } },
    async react(emoji) {
      reactions.push(emoji);
      return emoji;
    },
    reactions,
    ...overrides,
  };
}

test('extracts user mentions in both <@id> and <@!id> forms', () => {
  assert.deepEqual(extractMentionedUserIds('hey <@1412818956158242906>!'), ['1412818956158242906']);
  assert.deepEqual(extractMentionedUserIds('hey <@!1412818956158242906>!'), ['1412818956158242906']);
  assert.deepEqual(
    extractMentionedUserIds('<@1412818956158242906> and <@!1559498225973465102>'),
    ['1412818956158242906', '1559498225973465102'],
  );
  assert.deepEqual(extractMentionedUserIds('<@1412818956158242906> <@1412818956158242906>'), [
    '1412818956158242906',
  ]);
  assert.deepEqual(extractMentionedUserIds('plain 1412818956158242906 no brackets'), []);
  assert.deepEqual(extractMentionedUserIds('<@&1588507500834197617>'), []);
  assert.deepEqual(extractMentionedUserIds(''), []);
  assert.deepEqual(extractMentionedUserIds(null), []);
});

test('text keywords match whole words case-insensitively', () => {
  assert.equal(textContainsKeyword('hey Rey!', 'rey'), true);
  assert.equal(textContainsKeyword('KYRO', 'kyro'), true);
  assert.equal(textContainsKeyword('say ted', 'ted'), true);
  assert.equal(textContainsKeyword('(ted)', 'ted'), true);
  assert.equal(textContainsKeyword('hello🙂ted', 'ted'), true);
  assert.equal(textContainsKeyword('storey', 'rey'), false);
  assert.equal(textContainsKeyword('already', 'rey'), false);
  assert.equal(textContainsKeyword('teddy', 'ted'), false);
  assert.equal(textContainsKeyword('kyroo', 'kyro'), false);
  assert.equal(textContainsKeyword('', 'rey'), false);
  assert.equal(textContainsKeyword(null, 'rey'), false);
  assert.equal(textContainsKeyword('rey', ''), false);
});

test('formats custom emoji keys with and without animated flag', () => {
  assert.equal(
    formatCustomEmoji({ name: 'Kyro', id: '1588530179804897395', animated: false }),
    '<:Kyro:1588530179804897395>',
  );
  assert.equal(
    formatCustomEmoji({ name: 'Rey', id: '1588529775926841385' }),
    '<:Rey:1588529775926841385>',
  );
  assert.equal(
    formatCustomEmoji({ name: 'dance', id: '1581345777949876417', animated: true }),
    '<a:dance:1581345777949876417>',
  );
  assert.equal(formatCustomEmoji({ name: 'Kyro' }), null);
  assert.equal(formatCustomEmoji({ id: '1588530179804897395' }), null);
});

test('prefers the live guild emoji name and animation when cached', () => {
  const guild = {
    emojis: {
      cache: new Map([
        ['1588530179804897395', { id: '1588530179804897395', name: 'KyroRenamed', animated: true }],
      ]),
    },
  };
  assert.equal(resolveRuleEmoji(RULES[0], guild), '<a:KyroRenamed:1588530179804897395>');
  assert.equal(resolveRuleEmoji(RULES[1], guild), '<:Rey:1588529775926841385>');
});

test('matches all configured target members and dedupes emojis', () => {
  assert.deepEqual(
    matchAutoReactions(RULES, ['1412818956158242906']).map((r) => r.emojiId),
    ['1588530179804897395'],
  );
  assert.deepEqual(
    matchAutoReactions(RULES, ['1559498225973465102']).map((r) => r.emojiId),
    ['1588529775926841385'],
  );
  assert.deepEqual(
    matchAutoReactions(RULES, ['1576214254418137093']).map((r) => r.emojiId),
    ['1588538211918155819'],
  );
  assert.deepEqual(matchAutoReactions(RULES, ['999999999999999999']), []);
  assert.deepEqual(
    matchAutoReactions(
      [
        ...RULES,
        { userId: '1412818956158242906', emojiId: '1588530179804897395', emojiName: 'Kyro' },
      ],
      ['1412818956158242906'],
    ).length,
    1,
  );
});

test('reacts to messages pinging either user with the matching emoji', async () => {
  const reacter = createAutoReacter({ rules: RULES });

  const first = fakeMessage('yo <@1412818956158242906> check this');
  await reacter.handleMessage(first);
  assert.deepEqual(first.reactions, ['<:Kyro:1588530179804897395>']);

  const second = fakeMessage('yo <@!1559498225973465102> check this');
  await reacter.handleMessage(second);
  assert.deepEqual(second.reactions, ['<:Rey:1588529775926841385>']);

  const third = fakeMessage('yo <@1576214254418137093> check this');
  await reacter.handleMessage(third);
  assert.deepEqual(third.reactions, ['<:ted:1588538211918155819>']);

  const thirdBang = fakeMessage('yo <@!1576214254418137093> check this');
  await reacter.handleMessage(thirdBang);
  assert.deepEqual(thirdBang.reactions, ['<:ted:1588538211918155819>']);

  const both = fakeMessage('<@1412818956158242906> <@1559498225973465102> <@1576214254418137093>');
  await reacter.handleMessage(both);
  assert.deepEqual(both.reactions, [
    '<:Kyro:1588530179804897395>',
    '<:Rey:1588529775926841385>',
    '<:ted:1588538211918155819>',
  ]);
});

test('reacts when a message says rey, kyro or ted as a whole word', async () => {
  const reacter = createAutoReacter({ rules: RULES });

  const rey = fakeMessage('hey Rey!');
  await reacter.handleMessage(rey);
  assert.deepEqual(rey.reactions, ['<:Rey:1588529775926841385>']);

  const kyro = fakeMessage('KYRO is here');
  await reacter.handleMessage(kyro);
  assert.deepEqual(kyro.reactions, ['<:Kyro:1588530179804897395>']);

  const ted = fakeMessage('ask ted about it');
  await reacter.handleMessage(ted);
  assert.deepEqual(ted.reactions, ['<:ted:1588538211918155819>']);

  const all = fakeMessage('rey kyro and ted');
  await reacter.handleMessage(all);
  assert.deepEqual(all.reactions, [
    '<:Kyro:1588530179804897395>',
    '<:Rey:1588529775926841385>',
    '<:ted:1588538211918155819>',
  ]);

  const partial = fakeMessage('storey teddy kyroo');
  await reacter.handleMessage(partial);
  assert.deepEqual(partial.reactions, []);

  const pingAndWord = fakeMessage('<@1412818956158242906> kyro');
  await reacter.handleMessage(pingAndWord);
  assert.deepEqual(pingAndWord.reactions, ['<:Kyro:1588530179804897395>']);
});

test('ignores bots, DMs, unrelated mentions and messages without content', async () => {
  const reacter = createAutoReacter({ rules: RULES });

  const botMessage = fakeMessage('<@1412818956158242906>', { author: { bot: true } });
  await reacter.handleMessage(botMessage);
  assert.deepEqual(botMessage.reactions, []);

  const dm = fakeMessage('<@1412818956158242906>', { guild: null });
  await reacter.handleMessage(dm);
  assert.deepEqual(dm.reactions, []);

  const other = fakeMessage('<@999999999999999999>');
  await reacter.handleMessage(other);
  assert.deepEqual(other.reactions, []);

  const empty = fakeMessage('');
  await reacter.handleMessage(empty);
  assert.deepEqual(empty.reactions, []);

  const noMessage = fakeMessage('<@1412818956158242906>', { content: undefined });
  await reacter.handleMessage(noMessage);
  assert.deepEqual(noMessage.reactions, []);
});

test('a failed reaction is logged and does not stop the other reaction', async () => {
  const warnings = [];
  const reacter = createAutoReacter({
    rules: RULES,
    logger: { warn: (...args) => warnings.push(args.join(' ')) },
  });

  const attempted = [];
  const message = fakeMessage('<@1412818956158242906> <@1559498225973465102>', {
    async react(emoji) {
      attempted.push(emoji);
      if (emoji.includes('Kyro')) throw new Error('Missing Permissions');
      return emoji;
    },
  });

  await reacter.handleMessage(message);
  assert.deepEqual(attempted, ['<:Kyro:1588530179804897395>', '<:Rey:1588529775926841385>']);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /Auto-reaction failed for user 1412818956158242906/);
  assert.match(warnings[0], /Missing Permissions/);
});

test('config exposes the configured auto-reaction mappings', () => {
  const config = require('../config');
  assert.equal(config.autoReactions.enabled, true);
  assert.deepEqual(config.autoReactions.rules, RULES);
});

test('custom rules can be added, persisted and removed', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'autoreact-test-'));
  const dataFile = path.join(dir, 'autoreactions.json');
  try {
    const reacter = createAutoReacter({ rules: RULES, dataFile });
    const added = reacter.addRule({
      userId: '1500000000000000001',
      emojiId: '1500000000000000002',
      emojiName: 'custom',
      animated: false,
    });
    assert.equal(added.ok, true);
    assert.equal(added.added, true);
    assert.equal(added.rule.builtIn, false);

    const duplicate = reacter.addRule({
      userId: '1500000000000000001',
      emojiId: '1500000000000000002',
      emojiName: 'custom',
    });
    assert.equal(duplicate.added, false);

    const listed = reacter.listRules();
    assert.equal(listed.some((r) => r.userId === '1500000000000000001' && !r.builtIn), true);
    assert.equal(listed.some((r) => r.builtIn), true);

    const message = fakeMessage('hello <@1500000000000000001>');
    await reacter.handleMessage(message);
    assert.deepEqual(message.reactions, ['<:custom:1500000000000000002>']);

    const reloaded = createAutoReacter({ rules: RULES, dataFile });
    const fromDisk = fakeMessage('<@1500000000000000001>');
    await reloaded.handleMessage(fromDisk);
    assert.deepEqual(fromDisk.reactions, ['<:custom:1500000000000000002>']);

    assert.equal(reloaded.removeRule({ userId: '1500000000000000001', emojiId: '1500000000000000002' }), true);
    assert.equal(reloaded.removeRule({ userId: '1500000000000000001', emojiId: '1500000000000000002' }), false);
    const afterRemove = fakeMessage('<@1500000000000000001>');
    await reloaded.handleMessage(afterRemove);
    assert.deepEqual(afterRemove.reactions, []);

    assert.equal(
      reacter.removeRule({ userId: RULES[0].userId, emojiId: RULES[0].emojiId }),
      false,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('resolveEmojiById finds guild and application emojis', async () => {
  const appEmoji = { id: '1500000000000000003', name: 'appmoji', animated: true };
  const fetched = [];
  const client = {
    guilds: { cache: new Map() },
    application: {
      emojis: {
        cache: new Map(),
        fetch: async (id) => {
          fetched.push(id);
          if (id === appEmoji.id) return appEmoji;
          throw new Error('Unknown emoji');
        },
      },
    },
  };
  const resolved = await resolveEmojiById(client, appEmoji.id);
  assert.deepEqual(resolved, {
    emojiId: appEmoji.id,
    emojiName: 'appmoji',
    animated: true,
  });
  assert.deepEqual(fetched, [appEmoji.id]);

  const guildEmoji = { id: '1500000000000000004', name: 'guildmoji', animated: false };
  const guild = { emojis: { cache: new Map([[guildEmoji.id, guildEmoji]]) } };
  const guildClient = { guilds: { cache: new Map([['1', guild]]) } };
  assert.deepEqual(await resolveEmojiById(guildClient, guildEmoji.id), {
    emojiId: guildEmoji.id,
    emojiName: 'guildmoji',
    animated: false,
  });

  assert.equal(await resolveEmojiById(client, 'not-an-id'), null);
  assert.equal(await resolveEmojiById(client, '1500000000000000099'), null);
});

test('web-sent bot messages and embed text can trigger reactions', async () => {
  const reacter = createAutoReacter({ rules: RULES });

  const botMessage = fakeMessage('<@1412818956158242906>', { author: { bot: true } });
  await reacter.handleMessage(botMessage);
  assert.deepEqual(botMessage.reactions, []);

  const webMessage = fakeMessage('<@1412818956158242906>', { author: { bot: true } });
  await reacter.handleMessage(webMessage, { allowBot: true });
  assert.deepEqual(webMessage.reactions, ['<:Kyro:1588530179804897395>']);

  const embedMessage = fakeMessage('', {
    embeds: [{ title: 'Announcement', description: 'hey kyro!' }],
  });
  await reacter.handleMessage(embedMessage);
  assert.deepEqual(embedMessage.reactions, ['<:Kyro:1588530179804897395>']);
});
