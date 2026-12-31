'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { MessageFlags } = require('discord.js');
const { MessagePayload } = require('discord.js');

const {
  isEmbedObject,
  basePayload,
  replyPrivate,
  replyEdit,
} = require('../interactions');

function fakeInteraction({ deferred = false, replied = false } = {}) {
  const interaction = {
    deferred,
    replied,
    calls: [],
    async reply(payload) {
      interaction.replied = true;
      interaction.calls.push({ method: 'reply', payload });
      return { ok: true };
    },
    async followUp(payload) {
      interaction.calls.push({ method: 'followUp', payload });
      return { ok: true };
    },
    async editReply(payload) {
      interaction.calls.push({ method: 'editReply', payload });
      return { ok: true };
    },
  };
  return interaction;
}

test('isEmbedObject detects bare embeds but not full message payloads', () => {
  assert.equal(isEmbedObject({ color: 0x16a34a, description: 'ok' }), true);
  assert.equal(isEmbedObject({ title: 'Title', fields: [] }), true);
  assert.equal(isEmbedObject({ embeds: [{ description: 'ok' }] }), false);
  assert.equal(isEmbedObject({ content: 'hi' }), false);
  assert.equal(isEmbedObject({ content: 'hi', color: 1 }), false);
  assert.equal(isEmbedObject('text'), false);
  assert.equal(isEmbedObject(null), false);
  assert.equal(isEmbedObject([]), false);
});

test('basePayload wraps bare embed objects in embeds[] and disables mentions', () => {
  const embed = { color: 0x16a34a, description: 'done' };
  const payload = basePayload(embed);
  assert.deepEqual(payload, { embeds: [embed], allowedMentions: { parse: [] } });

  const withFields = { color: 0xdc2626, description: 'err', fields: [{ name: 'a', value: 'b' }] };
  assert.deepEqual(basePayload(withFields).embeds, [withFields]);

  const full = { embeds: [embed], allowedMentions: { parse: ['users'] } };
  assert.deepEqual(basePayload(full), full);

  const content = basePayload({ content: 'hello', color: 1 });
  assert.equal(content.content, 'hello');
  assert.equal(content.embeds, undefined);

  const text = basePayload('plain text');
  assert.equal(text.embeds.length, 1);
  assert.equal(text.embeds[0].description, 'plain text');
});

test('basePayload output resolves to a valid Discord message body with embeds', () => {
  const target = {
    client: { options: { jsonTransformer: (value) => value, enforceNonce: false } },
  };
  const body = new MessagePayload(target, basePayload({ color: 0x16a34a, description: 'ok' }))
    .resolveBody().body;
  assert.equal(Array.isArray(body.embeds), true);
  assert.equal(body.embeds.length, 1);
  assert.equal(body.embeds[0].description, 'ok');
  assert.equal(body.content, undefined);
});

test('replyEdit edits a deferred reply with a bare embed wrapped in embeds[]', async () => {
  const interaction = fakeInteraction({ deferred: true });
  await replyEdit(interaction, { color: 0x16a34a, description: 'Panel posted' });

  assert.equal(interaction.calls.length, 1);
  const call = interaction.calls[0];
  assert.equal(call.method, 'editReply');
  assert.equal(call.payload.embeds.length, 1);
  assert.equal(call.payload.embeds[0].description, 'Panel posted');
  assert.deepEqual(call.payload.allowedMentions, { parse: [] });
});

test('replyPrivate handles strings, bare embeds and payloads for each interaction state', async () => {
  const fresh = fakeInteraction();
  await replyPrivate(fresh, { color: 0xdc2626, description: 'nope' });
  assert.equal(fresh.calls[0].method, 'reply');
  assert.equal(fresh.calls[0].payload.flags, MessageFlags.Ephemeral);
  assert.equal(fresh.calls[0].payload.embeds[0].description, 'nope');

  const deferred = fakeInteraction({ deferred: true });
  await replyPrivate(deferred, 'plain');
  assert.equal(deferred.calls[0].method, 'editReply');
  assert.equal(deferred.calls[0].payload.embeds[0].description, 'plain');

  const replied = fakeInteraction({ replied: true });
  await replyPrivate(replied, { embeds: [{ description: 'x' }] });
  assert.equal(replied.calls[0].method, 'followUp');
  assert.equal(replied.calls[0].payload.flags, MessageFlags.Ephemeral);
  assert.equal(replied.calls[0].payload.embeds[0].description, 'x');
});
