'use strict';

const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
// Old default model IDs (kept working if an older GEMINI_MODEL value is still set).
const LEGACY_MODEL_ALIASES = {
  'gemini-2.5-flash': 'gemini-3.5-flash-lite',
  'gemini-2.5-pro': 'gemini-3.8-flash',
};
const API_BASE = 'https://generativelanguage.googleapis.com/v1beta';
const DEFAULT_TIMEOUT_MS = 60000;
const MAX_PROMPT_LENGTH = 4000;

function normalizeModelName(model) {
  const trimmed = String(model ?? '').trim().replace(/^models\//, '');
  if (!trimmed) return DEFAULT_MODEL;
  return LEGACY_MODEL_ALIASES[trimmed] || trimmed;
}

// Accepts full Gemini model IDs such as "gemini-3.5-flash-lite".
function isValidModelName(model) {
  const trimmed = String(model ?? '').trim().replace(/^models\//, '');
  return /^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$/.test(trimmed);
}

// Fetches the models the API key can use for generateContent (for the web panel).
async function listGeminiModels({
  apiKey,
  baseUrl = API_BASE,
  fetchImpl = fetch,
  timeoutMs = 15000,
} = {}) {
  const key = String(apiKey ?? '').trim();
  if (!key) {
    throw new GeminiError('GEMINI_API_KEY is missing. Add it to your environment and restart.', {
      code: 'missing_api_key',
    });
  }
  const results = [];
  let pageToken = '';
  for (let page = 0; page < 5; page += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response;
    try {
      const url = new URL(`${baseUrl}/models`);
      url.searchParams.set('pageSize', '1000');
      if (pageToken) url.searchParams.set('pageToken', pageToken);
      response = await fetchImpl(url.toString(), {
        method: 'GET',
        headers: { 'x-goog-api-key': key },
        signal: controller.signal,
      });
    } catch (error) {
      if (error?.name === 'AbortError') {
        throw new GeminiError('Could not reach Gemini to list models (timed out).', { code: 'timeout' });
      }
      throw new GeminiError('Could not reach Gemini to list models.', { code: 'network_error' });
    } finally {
      clearTimeout(timer);
    }

    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }
    if (!response.ok) {
      throw new GeminiError(friendlyErrorMessage(response.status, data), {
        status: response.status,
        code: response.status === 429 ? 'rate_limited' : 'api_error',
      });
    }
    for (const entry of Array.isArray(data?.models) ? data.models : []) {
      const methods = Array.isArray(entry?.supportedGenerationMethods)
        ? entry.supportedGenerationMethods
        : [];
      if (methods.length && !methods.includes('generateContent')) continue;
      const id = String(entry?.name || '').replace(/^models\//, '').trim();
      if (!id) continue;
      results.push({
        id,
        displayName: String(entry?.displayName || id).trim(),
        description: String(entry?.description || '').trim(),
      });
    }
    pageToken = String(data?.nextPageToken || '');
    if (!pageToken) break;
  }
  results.sort((a, b) => a.id.localeCompare(b.id));
  return results;
}

class GeminiError extends Error {
  constructor(message, { status = 0, code = 'gemini_error' } = {}) {
    super(message);
    this.name = 'GeminiError';
    this.status = status;
    this.code = code;
  }
}

function normalizePrompt(prompt, maxLength = MAX_PROMPT_LENGTH) {
  const text = String(prompt ?? '').trim();
  if (!text) {
    throw new GeminiError('Please enter a prompt.', { code: 'empty_prompt' });
  }
  if (text.length > maxLength) {
    throw new GeminiError(`Prompt is too long (max ${maxLength} characters).`, {
      code: 'prompt_too_long',
    });
  }
  return text;
}

function buildTextPayload({ prompt, systemInstruction = '', history = [] }) {
  const text = normalizePrompt(prompt);
  const contents = [];
  for (const turn of Array.isArray(history) ? history : []) {
    if (!turn || typeof turn.text !== 'string' || !turn.text.trim()) continue;
    contents.push({
      role: turn.role === 'model' ? 'model' : 'user',
      parts: [{ text: turn.text }],
    });
  }
  contents.push({ role: 'user', parts: [{ text }] });

  const payload = { contents };
  const systemText = String(systemInstruction ?? '').trim();
  if (systemText) {
    payload.systemInstruction = { parts: [{ text: systemText }] };
  }
  return payload;
}

function parseGenerateResponse(data) {
  const candidate = data?.candidates?.[0];
  const parts = Array.isArray(candidate?.content?.parts) ? candidate.content.parts : [];
  const texts = [];

  for (const part of parts) {
    if (part?.thought) continue;
    if (typeof part?.text === 'string' && part.text.trim()) {
      texts.push(part.text.trim());
    }
  }

  const blockReason = data?.promptFeedback?.blockReason;
  const finishReason = candidate?.finishReason;
  const blocked =
    Boolean(blockReason) ||
    ['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII'].includes(finishReason);

  return {
    text: texts.join('\n\n').trim(),
    blocked,
    finishReason: finishReason || null,
  };
}

function friendlyErrorMessage(status, body, model = DEFAULT_MODEL) {
  const detail = String(body?.error?.message || '').trim();
  if (status === 400) {
    if (/api key/i.test(detail)) {
      return 'Gemini rejected the API key. Check GEMINI_API_KEY.';
    }
    return detail ? `Gemini rejected the request: ${detail.slice(0, 200)}` : 'Gemini rejected the request.';
  }
  if (status === 401 || status === 403) {
    return 'Gemini API key was rejected. Check GEMINI_API_KEY.';
  }
  if (status === 404) {
    return `Gemini model "${model}" was not found. Check GEMINI_MODEL (or unset it to use ${DEFAULT_MODEL}).`;
  }
  if (status === 429) {
    return 'Gemini rate limit or quota exceeded. Try again later.';
  }
  if (status >= 500) {
    return 'Gemini is temporarily unavailable. Try again shortly.';
  }
  return detail ? `Gemini request failed: ${detail.slice(0, 200)}` : 'Gemini request failed.';
}

function createGeminiClient({
  apiKey,
  model = DEFAULT_MODEL,
  baseUrl = API_BASE,
  fetchImpl = fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  const key = String(apiKey ?? '').trim();
  let currentModel = normalizeModelName(model);

  async function generate(payload) {
    if (!key) {
      throw new GeminiError('GEMINI_API_KEY is missing. Add it to your environment and restart.', {
        code: 'missing_api_key',
      });
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response;
    try {
      response = await fetchImpl(
        `${baseUrl}/models/${encodeURIComponent(currentModel)}:generateContent`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-goog-api-key': key,
          },
          body: JSON.stringify(payload),
          signal: controller.signal,
        },
      );
    } catch (error) {
      if (error?.name === 'AbortError') {
        throw new GeminiError('Gemini request timed out. Try again.', { code: 'timeout' });
      }
      throw new GeminiError('Could not reach Gemini. Check the connection and try again.', {
        code: 'network_error',
      });
    } finally {
      clearTimeout(timer);
    }

    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }

    if (!response.ok) {
      throw new GeminiError(friendlyErrorMessage(response.status, data, currentModel), {
        status: response.status,
        code: response.status === 429 ? 'rate_limited' : 'api_error',
      });
    }

    const parsed = parseGenerateResponse(data);
    if (!parsed.text) {
      if (parsed.blocked) {
        throw new GeminiError('Gemini blocked the response (safety filter). Try rephrasing.', {
          code: 'blocked',
        });
      }
      throw new GeminiError('Gemini returned an empty response. Try again.', { code: 'empty_response' });
    }
    return parsed;
  }

  return {
    ask({ prompt, history = [], systemInstruction = '' }) {
      return generate(buildTextPayload({ prompt, history, systemInstruction }));
    },
    getModel() {
      return currentModel;
    },
    setModel(nextModel) {
      const normalized = normalizeModelName(nextModel);
      if (!isValidModelName(normalized)) {
        throw new GeminiError(`Invalid model name "${String(nextModel ?? '')}".`, {
          code: 'invalid_model',
        });
      }
      currentModel = normalized;
      return currentModel;
    },
  };
}

module.exports = {
  DEFAULT_MODEL,
  LEGACY_MODEL_ALIASES,
  normalizeModelName,
  isValidModelName,
  listGeminiModels,
  API_BASE,
  MAX_PROMPT_LENGTH,
  GeminiError,
  buildTextPayload,
  parseGenerateResponse,
  friendlyErrorMessage,
  createGeminiClient,
};
