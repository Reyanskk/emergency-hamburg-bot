'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

function readFlag(value) {
  const env = { ...process.env };
  delete env.BOT_FETCH_ONLY;
  if (value !== undefined) env.BOT_FETCH_ONLY = value;
  const output = execFileSync(
    process.execPath,
    ['-e', "process.stdout.write(JSON.stringify({ fetchOnly: require('./config').fetchOnly }))"],
    { cwd: ROOT, env, encoding: 'utf8' },
  );
  return JSON.parse(output.trim()).fetchOnly;
}

test('commands are enabled by default and fetch-only mode can be turned on with BOT_FETCH_ONLY=true', () => {
  assert.equal(readFlag(undefined), false);
  assert.equal(readFlag('true'), true);
  assert.equal(readFlag('false'), false);
  assert.equal(readFlag('0'), false);
});
