'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  DEFAULT_MODEL,
  GeminiError,
  buildTextPayload,
  parseGenerateResponse,
  friendlyErrorMessage,
  normalizeModelName,
  isValidModelName,
  listGeminiModels,
  createGeminiClient,
} = require('../gemini');

test('buildTextPayload includes history, the prompt and optional system instruction', () => {
  const payload = buildTextPayload({
    prompt: '  Where do I apply?  ',
    systemInstruction: 'Channel list here',
    history: [
      { role: 'user', text: 'Hi' },
      { role: 'model', text: 'Hello!' },
      { role: 'user', text: '   ' },
      null,
    ],
  });
  assert.deepEqual(payload.systemInstruction, { parts: [{ text: 'Channel list here' }] });
  assert.equal(payload.contents.length, 3);
  assert.deepEqual(payload.contents[0], { role: 'user', parts: [{ text: 'Hi' }] });
  assert.deepEqual(payload.contents[1], { role: 'model', parts: [{ text: 'Hello!' }] });
  assert.deepEqual(payload.contents[2], {
    role: 'user',
    parts: [{ text: 'Where do I apply?' }],
  });

  const simple = buildTextPayload({ prompt: 'hello' });
  assert.equal('systemInstruction' in simple, false);
  assert.equal(simple.contents.length, 1);
});

test('buildTextPayload rejects empty or overly long prompts', () => {
  assert.throws(() => buildTextPayload({ prompt: '   ' }), (error) => {
    assert.equal(error.name, 'GeminiError');
    assert.equal(error.code, 'empty_prompt');
    return true;
  });
  assert.throws(() => buildTextPayload({ prompt: 'x'.repeat(4001) }), (error) => {
    assert.equal(error.code, 'prompt_too_long');
    return true;
  });
});

test('parseGenerateResponse collects text and ignores thoughts', () => {
  const parsed = parseGenerateResponse({
    candidates: [
      {
        content: {
          parts: [
            { text: 'internal thought', thought: true },
            { text: 'Visible answer' },
            { text: 'Second paragraph' },
          ],
        },
        finishReason: 'STOP',
      },
    ],
  });
  assert.equal(parsed.text, 'Visible answer\n\nSecond paragraph');
  assert.equal(parsed.blocked, false);
  assert.equal(parsed.finishReason, 'STOP');

  const blocked = parseGenerateResponse({
    promptFeedback: { blockReason: 'SAFETY' },
    candidates: [{ content: { parts: [] }, finishReason: 'SAFETY' }],
  });
  assert.equal(blocked.blocked, true);
  assert.equal(blocked.text, '');
});

test('friendlyErrorMessage maps common Gemini failures', () => {
  assert.match(friendlyErrorMessage(400, { error: { message: 'API key not valid' } }), /API key/);
  assert.match(friendlyErrorMessage(403, {}), /GEMINI_API_KEY/);
  assert.match(friendlyErrorMessage(404, {}, 'bad-model'), /"bad-model".*not found/i);
  assert.match(friendlyErrorMessage(429, {}), /rate limit|quota/i);
  assert.match(friendlyErrorMessage(503, {}), /temporarily unavailable/i);
});

function fakeJsonResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

test('createGeminiClient.ask calls generateContent with key header and returns text', async () => {
  const requests = [];
  const client = createGeminiClient({
    apiKey: 'test-key',
    fetchImpl: async (url, init) => {
      requests.push({ url, init });
      return fakeJsonResponse(200, {
        candidates: [{ content: { parts: [{ text: 'Use #support.' }] } }],
      });
    },
  });

  const result = await client.ask({
    prompt: 'Where do I get help?',
    systemInstruction: 'Channel list',
    history: [{ role: 'user', text: 'Hello' }, { role: 'model', text: 'Hi' }],
  });

  assert.equal(result.text, 'Use #support.');
  assert.equal(requests.length, 1);
  assert.equal(
    requests[0].url,
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent',
  );
  assert.equal(requests[0].init.method, 'POST');
  assert.equal(requests[0].init.headers['x-goog-api-key'], 'test-key');
  const body = JSON.parse(requests[0].init.body);
  assert.deepEqual(body.systemInstruction, { parts: [{ text: 'Channel list' }] });
  assert.equal(body.contents.length, 3);
});

test('createGeminiClient uses a custom model name', async () => {
  let seenUrl = '';
  const client = createGeminiClient({
    apiKey: 'test-key',
    model: 'custom-model',
    fetchImpl: async (url) => {
      seenUrl = url;
      return fakeJsonResponse(200, {
        candidates: [{ content: { parts: [{ text: 'ok' }] } }],
      });
    },
  });
  await client.ask({ prompt: 'hi' });
  assert.match(seenUrl, /models\/custom-model:generateContent$/);
});

test('normalizeModelName maps old 2.5 defaults to current models', () => {
  assert.equal(normalizeModelName(''), 'gemini-3.5-flash-lite');
  assert.equal(normalizeModelName('  gemini-2.5-flash  '), 'gemini-3.5-flash-lite');
  assert.equal(normalizeModelName('gemini-2.5-pro'), 'gemini-3.8-flash');
  assert.equal(normalizeModelName('gemini-3.8-flash'), 'gemini-3.8-flash');
});

test('createGeminiClient maps a legacy GEMINI_MODEL to the current model', async () => {
  let seenUrl = '';
  const client = createGeminiClient({
    apiKey: 'k',
    model: 'gemini-2.5-flash',
    fetchImpl: async (url) => {
      seenUrl = url;
      return fakeJsonResponse(200, {
        candidates: [{ content: { parts: [{ text: 'ok' }] } }],
      });
    },
  });
  await client.ask({ prompt: 'hi' });
  assert.match(seenUrl, /models\/gemini-3\.5-flash-lite:generateContent$/);
});

test('createGeminiClient surfaces missing key, API errors, blocked and empty responses', async () => {
  const noKey = createGeminiClient({ apiKey: '' });
  await assert.rejects(() => noKey.ask({ prompt: 'hi' }), (error) => {
    assert.equal(error.name, 'GeminiError');
    assert.equal(error.code, 'missing_api_key');
    return true;
  });

  const rateLimited = createGeminiClient({
    apiKey: 'k',
    fetchImpl: async () => fakeJsonResponse(429, { error: { message: 'quota' } }),
  });
  await assert.rejects(() => rateLimited.ask({ prompt: 'hi' }), (error) => {
    assert.equal(error.name, 'GeminiError');
    assert.equal(error.status, 429);
    assert.equal(error.code, 'rate_limited');
    assert.match(error.message, /rate limit|quota/i);
    return true;
  });

  const blocked = createGeminiClient({
    apiKey: 'k',
    fetchImpl: async () =>
      fakeJsonResponse(200, {
        candidates: [{ content: { parts: [] }, finishReason: 'SAFETY' }],
      }),
  });
  await assert.rejects(() => blocked.ask({ prompt: 'hi' }), (error) => {
    assert.equal(error.code, 'blocked');
    return true;
  });

  const empty = createGeminiClient({
    apiKey: 'k',
    fetchImpl: async () => fakeJsonResponse(200, { candidates: [{ content: { parts: [] } }] }),
  });
  await assert.rejects(() => empty.ask({ prompt: 'hi' }), (error) => {
    assert.equal(error.code, 'empty_response');
    return true;
  });

  const network = createGeminiClient({
    apiKey: 'k',
    fetchImpl: async () => {
      throw new TypeError('fetch failed');
    },
  });
  await assert.rejects(() => network.ask({ prompt: 'hi' }), (error) => {
    assert.equal(error instanceof GeminiError, true);
    assert.equal(error.code, 'network_error');
    return true;
  });
});


test('createGeminiClient can switch models at runtime and keeps using the new one', async () => {
  const urls = [];
  const client = createGeminiClient({
    apiKey: 'k',
    model: 'gemini-2.5-flash',
    fetchImpl: async (url) => {
      urls.push(url);
      return fakeJsonResponse(200, {
        candidates: [{ content: { parts: [{ text: 'ok' }] } }],
      });
    },
  });
  assert.equal(client.getModel(), 'gemini-3.5-flash-lite');
  await client.ask({ prompt: 'hi' });
  assert.equal(client.setModel('gemini-3.8-flash'), 'gemini-3.8-flash');
  assert.equal(client.getModel(), 'gemini-3.8-flash');
  await client.ask({ prompt: 'hi again' });
  assert.equal(client.setModel('models/gemini-3.5-flash-lite'), 'gemini-3.5-flash-lite');
  assert.match(urls[0], /models\/gemini-3\.5-flash-lite:generateContent$/);
  assert.match(urls[1], /models\/gemini-3\.8-flash:generateContent$/);
  assert.throws(() => client.setModel('bad model name!'), (error) => {
    assert.equal(error.name, 'GeminiError');
    assert.equal(error.code, 'invalid_model');
    return true;
  });
  assert.equal(client.getModel(), 'gemini-3.5-flash-lite');
});

test('isValidModelName accepts Gemini model IDs and rejects junk or path injection', () => {
  assert.equal(isValidModelName('gemini-3.5-flash-lite'), true);
  assert.equal(isValidModelName('models/gemini-3.8-flash'), true);
  assert.equal(isValidModelName('gemini-2.5-pro'), true);
  assert.equal(isValidModelName(''), false);
  assert.equal(isValidModelName('a'), false);
  assert.equal(isValidModelName('bad model'), false);
  assert.equal(isValidModelName('../models/x'), false);
  assert.equal(isValidModelName('gemini/../../x'), false);
  assert.equal(isValidModelName('x'.repeat(81)), false);
});

test('listGeminiModels returns generateContent models from the Gemini API', async () => {
  const requests = [];
  const models = await listGeminiModels({
    apiKey: 'test-key',
    fetchImpl: async (url, init) => {
      requests.push({ url, init });
      if (requests.length === 1) {
        return fakeJsonResponse(200, {
          models: [
            {
              name: 'models/gemini-3.8-flash',
              displayName: 'Gemini 3.8 Flash',
              description: 'Fast model',
              supportedGenerationMethods: ['generateContent', 'countTokens'],
            },
            {
              name: 'models/embedding-001',
              displayName: 'Embedding',
              supportedGenerationMethods: ['embedContent'],
            },
          ],
          nextPageToken: 'page-2',
        });
      }
      return fakeJsonResponse(200, {
        models: [
          {
            name: 'models/gemini-3.5-flash-lite',
            displayName: 'Gemini 3.5 Flash Lite',
            supportedGenerationMethods: ['generateContent'],
          },
        ],
      });
    },
  });
  assert.deepEqual(models.map((m) => m.id), ['gemini-3.5-flash-lite', 'gemini-3.8-flash']);
  assert.equal(models[1].displayName, 'Gemini 3.8 Flash');
  assert.equal(models[1].description, 'Fast model');
  assert.equal(requests[0].init.method, 'GET');
  assert.equal(requests[0].init.headers['x-goog-api-key'], 'test-key');
  assert.equal(new URL(requests[0].url).pathname, '/v1beta/models');
  assert.equal(new URL(requests[1].url).searchParams.get('pageToken'), 'page-2');

  await assert.rejects(() => listGeminiModels({ apiKey: '' }), (error) => {
    assert.equal(error.code, 'missing_api_key');
    return true;
  });
  await assert.rejects(
    () => listGeminiModels({ apiKey: 'k', fetchImpl: async () => fakeJsonResponse(403, {}) }),
    (error) => {
      assert.equal(error.status, 403);
      return true;
    },
  );
  await assert.rejects(
    () =>
      listGeminiModels({
        apiKey: 'k',
        fetchImpl: async () => {
          throw new Error('down');
        },
      }),
    (error) => {
      assert.equal(error.code, 'network_error');
      return true;
    },
  );
});
