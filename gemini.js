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
  const trimmed = String(model ?? '').trim();
  if (!trimmed) return DEFAULT_MODEL;
  return LEGACY_MODEL_ALIASES[trimmed] || trimmed;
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
  const resolvedModel = normalizeModelName(model);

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
        `${baseUrl}/models/${encodeURIComponent(resolvedModel)}:generateContent`,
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
      throw new GeminiError(friendlyErrorMessage(response.status, data, resolvedModel), {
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
  };
}

module.exports = {
  DEFAULT_MODEL,
  LEGACY_MODEL_ALIASES,
  normalizeModelName,
  API_BASE,
  MAX_PROMPT_LENGTH,
  GeminiError,
  buildTextPayload,
  parseGenerateResponse,
  friendlyErrorMessage,
  createGeminiClient,
};
