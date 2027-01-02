'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const config = require('../config');

test('config only exposes auto reactions, presence, Gemini and web panel settings', () => {
  for (const key of ['token', 'guildId', 'dataDir', 'presence', 'autoReactions', 'gemini', 'web']) {
    assert.ok(key in config, `missing config.${key}`);
  }
  for (const key of [
    'tiers',
    'rankChain',
    'infractions',
    'channels',
    'applications',
    'ssu',
    'prefixes',
    'fetchOnly',
    'colors',
    'managerRoleNames',
  ]) {
    assert.equal(key in config, false, `config.${key} should be removed`);
  }
  assert.equal(config.autoReactions.enabled, true);
  assert.equal(config.autoReactions.rules.length, 3);
  assert.deepEqual(
    config.autoReactions.rules.map((rule) => rule.keywords[0]),
    ['kyro', 'rey', 'ted'],
  );
  assert.equal(typeof config.presence.status, 'string');
  assert.equal(typeof config.web.port, 'number');
  assert.equal(typeof config.gemini.apiKey, 'string');
  assert.equal(typeof config.gemini.model, 'string');
  if (!process.env.GEMINI_MODEL) {
    assert.equal(config.gemini.model, 'gemini-3.5-flash-lite');
  }
});
