(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);

  const views = {
    loading: $('loading-view'),
    login: $('login-view'),
    app: $('app-view'),
  };

  const loginForm = $('login-form');
  const passwordInput = $('password');
  const loginButton = $('login-button');
  const loginError = $('login-error');

  const sendForm = $('send-form');
  const channelSelect = $('channel');
  const messageInput = $('message');
  const counter = $('counter');
  const embedCheckbox = $('embed');
  const embedOptions = $('embed-options');
  const embedTitle = $('embed-title');
  const embedColor = $('embed-color');
  const embedHint = $('embed-hint');
  const sendButton = $('send-button');
  const clearButton = $('clear-button');
  const sendError = $('send-error');
  const sendSuccess = $('send-success');
  const logoutButton = $('logout-button');
  const statusDot = $('status-dot');
  const statusText = $('status-text');

  const autoreactForm = $('autoreact-form');
  const reactUserId = $('react-user-id');
  const reactEmojiSearch = $('react-emoji-search');
  const reactEmojiList = $('react-emoji-list');
  const reactEmojiId = $('react-emoji-id');
  const reactKeyword = $('react-keyword');
  const autoreactAdd = $('autoreact-add');
  const autoreactError = $('autoreact-error');
  const autoreactSuccess = $('autoreact-success');
  const autoreactList = $('autoreact-list');
  const autoreactTestForm = $('autoreact-test-form');
  const autoreactTestText = $('autoreact-test-text');
  const autoreactTestButton = $('autoreact-test-button');
  const autoreactTestResult = $('autoreact-test-result');
  const autoreactActivity = $('autoreact-activity');
  const autoreactActivityDetails = $('autoreact-activity-details');
  const autoreactActivityRefresh = $('autoreact-activity-refresh');

  const aiModelForm = $('ai-model-form');
  const aiModelSelect = $('ai-model-select');
  const aiModelCustom = $('ai-model-custom');
  const aiModelCurrent = $('ai-model-current');
  const aiModelError = $('ai-model-error');
  const aiModelSuccess = $('ai-model-success');
  const aiModelSave = $('ai-model-save');
  const aiModelRefresh = $('ai-model-refresh');

  let sending = false;
  let savingModel = false;
  let addingRule = false;
  let refreshingRules = false;
  let channelsLoaded = false;
  let autoRules = [];
  let appEmojis = [];
  let selectedEmojiId = '';

  function showView(name) {
    for (const [key, node] of Object.entries(views)) {
      node.hidden = key !== name;
    }
  }

  function setStatus(online, label) {
    statusDot.classList.toggle('online', Boolean(online));
    statusDot.classList.toggle('offline', online === false);
    statusText.textContent = label;
  }

  function setError(node, message) {
    if (!message) {
      node.hidden = true;
      node.textContent = '';
      return;
    }
    node.textContent = message;
    node.hidden = false;
  }

  function setSuccess(node, message) {
    node.textContent = '';
    if (!message) {
      node.hidden = true;
      return;
    }
    node.textContent = message;
    node.hidden = false;
  }

  async function api(path, options = {}) {
    const init = {
      method: options.method || 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    };
    if (options.body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(options.body);
    }
    let response;
    try {
      response = await fetch(path, init);
    } catch {
      return { ok: false, status: 0, data: { error: 'Could not reach the bot. Is it online?' } };
    }
    let data = {};
    try {
      data = await response.json();
    } catch {
      data = {};
    }
    return { ok: response.ok, status: response.status, data };
  }

  function extractNumericId(value) {
    const text = String(value || '')
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .trim();
    if (/^\d{15,25}$/.test(text)) return text;
    const mention = text.match(/^<@!?(\d{15,25})>$/);
    if (mention) return mention[1];
    const emoji = text.match(/^<?a?:?[^:<>]{1,64}:(\d{15,25})>?$/);
    if (emoji) return emoji[1];
    return '';
  }

  function emojiImageUrl(emoji) {
    return `https://cdn.discordapp.com/emojis/${emoji.emojiId}.${emoji.animated ? 'gif' : 'png'}?size=64`;
  }

  function renderEmojiOptions() {
    const term = reactEmojiSearch.value.trim().toLowerCase();
    const visible = appEmojis.filter(
      (emoji) => !term || emoji.emojiName.toLowerCase().includes(term),
    );
    reactEmojiList.textContent = '';

    if (!appEmojis.length) {
      const empty = document.createElement('p');
      empty.className = 'muted small emoji-empty';
      empty.textContent = 'No bot application emojis found.';
      reactEmojiList.append(empty);
      return;
    }
    if (!visible.length) {
      const empty = document.createElement('p');
      empty.className = 'muted small emoji-empty';
      empty.textContent = 'No bot emojis match that search.';
      reactEmojiList.append(empty);
      return;
    }

    for (const emoji of visible) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'emoji-option';
      button.setAttribute('role', 'option');
      button.setAttribute('aria-selected', String(emoji.emojiId === selectedEmojiId));
      button.title = emoji.emojiName;

      const img = document.createElement('img');
      img.src = emojiImageUrl(emoji);
      img.alt = '';
      img.width = 24;
      img.height = 24;
      img.loading = 'lazy';
      img.addEventListener('error', () => {
        img.remove();
        button.classList.add('emoji-no-image');
      });
      button.append(img);

      const label = document.createElement('span');
      label.textContent = emoji.emojiName;
      button.append(label);

      button.addEventListener('click', () => {
        selectedEmojiId = emoji.emojiId;
        reactEmojiId.value = emoji.emojiId;
        renderEmojiOptions();
      });
      reactEmojiList.append(button);
    }
  }

  function populateEmojiPicker(emojis) {
    appEmojis = Array.isArray(emojis)
      ? emojis.filter((emoji) => emoji && emoji.emojiId && emoji.emojiName)
      : [];
    selectedEmojiId = '';
    reactEmojiId.value = '';
    reactEmojiSearch.value = '';
    reactEmojiSearch.disabled = !appEmojis.length;
    renderEmojiOptions();
  }

  function updateCounter() {
    const length = messageInput.value.length;
    counter.textContent = `${length} / 2000`;
    counter.classList.toggle('over', length > 2000);
  }

  function updateEmbedVisibility() {
    const enabled = embedCheckbox.checked;
    embedOptions.hidden = !enabled;
    embedHint.hidden = !enabled;
    messageInput.placeholder = enabled
      ? 'Text for the embed description (optional if you set a title)…'
      : 'Type the message the bot should send…';
  }

  function setBusy(busy) {
    sending = busy;
    sendButton.disabled = busy || !channelsLoaded || !channelSelect.value;
    sendButton.textContent = busy ? 'Sending…' : 'Send message';
    clearButton.disabled = busy;
  }

  function groupLabel(channel) {
    const parts = [channel.guildName];
    if (channel.category) parts.push(channel.category);
    return parts.filter(Boolean).join(' › ');
  }

  function populateChannels(channels) {
    channelSelect.textContent = '';
    if (!channels.length) {
      const option = document.createElement('option');
      option.value = '';
      option.textContent = 'No sendable text channels found';
      channelSelect.append(option);
      channelSelect.disabled = true;
      channelsLoaded = false;
      setBusy(false);
      return;
    }

    const groups = new Map();
    for (const channel of channels) {
      const label = groupLabel(channel);
      if (!groups.has(label)) groups.set(label, []);
      groups.get(label).push(channel);
    }

    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = 'Choose a channel…';
    channelSelect.append(placeholder);

    for (const [label, entries] of groups) {
      const group = document.createElement('optgroup');
      group.label = label;
      for (const channel of entries) {
        const option = document.createElement('option');
        option.value = channel.id;
        option.textContent = `# ${channel.name}`;
        group.append(option);
      }
      channelSelect.append(group);
    }

    channelSelect.disabled = false;
    channelsLoaded = true;
    setBusy(false);
  }

  function emojiLabel(rule) {
    const name = rule.emojiName || 'custom emoji';
    return rule.emojiId ? `${name} (${rule.emojiId})` : name;
  }

  function renderAutoRules(rules) {
    autoRules = Array.isArray(rules) ? rules : [];
    autoreactList.textContent = '';
    if (!autoRules.length) {
      const empty = document.createElement('li');
      empty.className = 'rule-empty muted small';
      empty.textContent = 'No auto-reaction rules yet.';
      autoreactList.append(empty);
      return;
    }

    for (const rule of autoRules) {
      const item = document.createElement('li');
      item.className = 'rule-item';

      const info = document.createElement('div');
      info.className = 'rule-info';
      const main = document.createElement('div');
      main.className = 'rule-title';
      const words = Array.isArray(rule.keywords) && rule.keywords.length
        ? rule.keywords.map((word) => `"${word}"`).join(', ')
        : '';
      const wordLabel = rule.keywords && rule.keywords.length > 1 ? 'words' : 'word';
      if (rule.userId && words) {
        main.textContent = `User ${rule.userId} · ${wordLabel} ${words}`;
      } else if (rule.userId) {
        main.textContent = `User ${rule.userId}`;
      } else if (words) {
        main.textContent = `${rule.keywords.length > 1 ? 'Words' : 'Word'} ${words}`;
      } else {
        main.textContent = 'Auto-reaction rule';
      }
      info.append(main);

      const sub = document.createElement('div');
      sub.className = 'muted small';
      const parts = [`Reacts with ${emojiLabel(rule)}`];
      if (rule.builtIn) parts.push('built-in');
      sub.textContent = parts.join(' · ');
      info.append(sub);
      item.append(info);

      if (!rule.builtIn) {
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'ghost small-button';
        remove.textContent = 'Remove';
        remove.setAttribute(
          'aria-label',
          `Remove rule for ${rule.userId ? `user ${rule.userId}` : words || 'trigger word'}`,
        );
        remove.addEventListener('click', () => removeAutoRule(rule, remove));
        item.append(remove);
      }
      autoreactList.append(item);
    }
  }

  function renderActivity(activity) {
    autoreactActivity.textContent = '';
    const entries = Array.isArray(activity) ? activity : [];
    if (!entries.length) {
      const empty = document.createElement('li');
      empty.className = 'rule-empty muted small';
      empty.textContent = 'No auto-reaction attempts yet.';
      autoreactActivity.append(empty);
      return;
    }

    for (const entry of entries) {
      const item = document.createElement('li');
      item.className = 'activity-item';
      const when = entry.at ? new Date(entry.at).toLocaleString() : '';
      const head = document.createElement('div');
      head.textContent = `${when} · ${entry.source === 'web' ? 'web panel' : 'Discord'}${
        entry.author ? ` · ${entry.author}` : ''
      }`;
      item.append(head);

      if (entry.text) {
        const msg = document.createElement('div');
        msg.className = 'muted';
        msg.textContent = `“${entry.text}”`;
        item.append(msg);
      }

      for (const match of entry.matched || []) {
        const line = document.createElement('div');
        line.className = match.ok ? 'activity-ok' : 'activity-fail';
        const target = match.userId ? `user ${match.userId}` : 'trigger word';
        const emoji = match.emojiId
          ? `${match.emojiName || 'emoji'} (${match.emojiId})`
          : match.emoji || match.emojiName || '';
        if (match.ok) {
          line.textContent = `✓ ${target} → ${emoji}`;
        } else {
          line.textContent = `✗ ${target} → ${emoji}: ${match.error || 'failed'}`;
        }
        item.append(line);
      }
      autoreactActivity.append(item);
    }
  }

  function applyAutoPayload(data) {
    renderAutoRules(data?.rules || []);
    renderActivity(data?.activity || []);
  }

  function populateModelSelect(models, currentModel) {
    aiModelSelect.textContent = '';
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = models.length
      ? 'Choose a model…'
      : 'No models listed — type a model ID below';
    aiModelSelect.append(placeholder);
    for (const model of models) {
      if (!model || !model.id) continue;
      const option = document.createElement('option');
      option.value = model.id;
      const label =
        model.displayName && model.displayName !== model.id
          ? `${model.id} — ${model.displayName}`
          : model.id;
      option.textContent = label;
      aiModelSelect.append(option);
    }
    if (currentModel && models.some((model) => model && model.id === currentModel)) {
      aiModelSelect.value = currentModel;
    } else {
      aiModelSelect.value = '';
    }
  }

  function applySettingsResult(result) {
    if (!result || !result.ok) {
      setError(aiModelError, result?.data?.error || 'Could not load AI model settings.');
      aiModelCurrent.textContent = '';
      aiModelSave.disabled = true;
      return;
    }
    const data = result.data || {};
    const models = Array.isArray(data.models) ? data.models : [];
    populateModelSelect(models, data.model);
    if (data.model) {
      aiModelCurrent.textContent = `Current model: ${data.model}`;
    } else {
      aiModelCurrent.textContent = 'AI assistant is disabled — add GEMINI_API_KEY to the server environment.';
    }
    if (data.defaultModel) {
      aiModelCustom.placeholder = `e.g. ${data.defaultModel}`;
    }
    const canSave = Boolean(data.canChangeModel && data.aiEnabled) && !savingModel;
    aiModelSave.disabled = !canSave;
    if (data.modelsError) {
      setError(
        aiModelError,
        `Could not load the Gemini model list (${data.modelsError}). You can still enter a model ID.`,
      );
    } else if (!data.aiEnabled && !data.canChangeModel) {
      setError(aiModelError, '');
    } else if (!data.aiEnabled) {
      setError(aiModelError, 'The AI assistant is disabled until GEMINI_API_KEY is configured.');
    } else {
      setError(aiModelError, '');
    }
  }

  async function loadSettings() {
    const result = await api('/api/settings');
    if (result.status === 401) {
      showView('login');
      return;
    }
    applySettingsResult(result);
  }

  function setTestResult(message, isError = false) {
    autoreactTestResult.textContent = message || '';
    autoreactTestResult.hidden = !message;
    autoreactTestResult.classList.toggle('activity-fail', Boolean(isError && message));
  }

  async function refreshAutoRules(button) {
    if (refreshingRules) return;
    refreshingRules = true;
    if (button) {
      button.disabled = true;
      button.textContent = 'Refreshing…';
    }
    const result = await api('/api/autoreact');
    refreshingRules = false;
    if (button) {
      button.disabled = false;
      button.textContent = 'Refresh';
    }
    if (result.status === 401) {
      setError(loginError, 'Your session expired. Log in again.');
      showView('login');
      passwordInput.focus();
      return;
    }
    if (!result.ok) {
      setError(autoreactError, result.data.error || 'Could not refresh auto-reaction rules.');
      return;
    }
    setError(autoreactError, '');
    applyAutoPayload(result.data);
  }

  async function removeAutoRule(rule, button) {
    button.disabled = true;
    setError(autoreactError, '');
    setSuccess(autoreactSuccess, '');
    const result = await api('/api/autoreact/remove', {
      method: 'POST',
      body: { userId: rule.userId, emojiId: rule.emojiId },
    });
    if (result.status === 401) {
      setError(loginError, 'Your session expired. Log in again.');
      showView('login');
      passwordInput.focus();
      return;
    }
    if (!result.ok) {
      button.disabled = false;
      setError(autoreactError, result.data.error || 'Could not remove the rule.');
      return;
    }
    applyAutoPayload(result.data);
    const target = rule.userId
      ? `user ${rule.userId}`
      : `word ${(rule.keywords || []).map((word) => `"${word}"`).join(', ')}`;
    setSuccess(autoreactSuccess, `Rule removed for ${target}.`);
  }

  async function loadChannels() {
    channelSelect.disabled = true;
    const result = await api('/api/channels');
    if (result.status === 401) {
      showView('login');
      return;
    }
    if (!result.ok) {
      channelsLoaded = false;
      populateChannels([]);
      setError(sendError, result.data.error || 'Could not load channels.');
      return;
    }
    setError(sendError, '');
    if (result.data.bot) document.title = `Reaction Roles · ${result.data.bot}`;
    populateChannels(result.data.channels || []);
  }

  async function openApp() {
    showView('app');
    setBusy(false);
    setStatus(null, 'Connecting…');
    const [health, channelsResult, autoResult, emojiResult, settingsResult] = await Promise.all([
      api('/api/health'),
      api('/api/channels'),
      api('/api/autoreact'),
      api('/api/emojis'),
      api('/api/settings'),
    ]);

    if (
      channelsResult.status === 401 ||
      autoResult.status === 401 ||
      emojiResult.status === 401 ||
      settingsResult.status === 401
    ) {
      showView('login');
      return;
    }

    applySettingsResult(settingsResult);

    if (autoResult.ok) {
      applyAutoPayload(autoResult.data);
      setError(autoreactError, '');
    } else {
      applyAutoPayload(null);
      setError(autoreactError, autoResult.data.error || 'Could not load auto-reaction rules.');
    }

    if (emojiResult.ok) {
      populateEmojiPicker(emojiResult.data.emojis || []);
    } else {
      populateEmojiPicker([]);
      setError(autoreactError, emojiResult.data.error || 'Could not load bot emojis.');
    }

    if (health.ok) {
      const bot = health.data.bot ? ` as ${health.data.bot}` : '';
      if (health.data.online) setStatus(true, `Bot online${bot}`);
      else setStatus(false, `Bot offline${bot}`);
    } else {
      setStatus(false, 'Bot status unavailable');
    }

    if (!channelsResult.ok) {
      channelsLoaded = false;
      populateChannels([]);
      setError(sendError, channelsResult.data.error || 'Could not load channels.');
      return;
    }
    setError(sendError, '');
    if (channelsResult.data.bot) {
      document.title = `Reaction Roles · ${channelsResult.data.bot}`;
    }
    populateChannels(channelsResult.data.channels || []);
  }

  async function checkSession() {
    const result = await api('/api/session');
    if (result.ok && result.data.authenticated) {
      await openApp();
      return;
    }
    showView('login');
    passwordInput.focus();
  }

  loginForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    setError(loginError, '');
    const password = passwordInput.value;
    if (!password) {
      setError(loginError, 'Enter the panel password.');
      passwordInput.focus();
      return;
    }
    loginButton.disabled = true;
    loginButton.textContent = 'Logging in…';
    const result = await api('/api/login', { method: 'POST', body: { password } });
    loginButton.disabled = false;
    loginButton.textContent = 'Log in';

    if (!result.ok) {
      setError(loginError, result.data.error || 'Could not log in.');
      passwordInput.select();
      return;
    }
    passwordInput.value = '';
    await openApp();
  });

  logoutButton.addEventListener('click', async () => {
    logoutButton.disabled = true;
    await api('/api/logout', { method: 'POST' });
    logoutButton.disabled = false;
    channelsLoaded = false;
    channelSelect.textContent = '';
    sendForm.reset();
    setError(sendError, '');
    setSuccess(sendSuccess, '');
    autoreactForm.reset();
    autoreactTestForm.reset();
    setError(autoreactError, '');
    setSuccess(autoreactSuccess, '');
    setTestResult('');
    autoreactActivityDetails.open = false;
    populateEmojiPicker([]);
    applyAutoPayload(null);
    aiModelForm.reset();
    populateModelSelect([], null);
    aiModelCurrent.textContent = '';
    setError(aiModelError, '');
    setSuccess(aiModelSuccess, '');
    aiModelSave.disabled = true;
    updateCounter();
    updateEmbedVisibility();
    setBusy(false);
    setStatus(null, '');
    showView('login');
    passwordInput.focus();
  });

  autoreactForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (addingRule) return;
    setError(autoreactError, '');
    setSuccess(autoreactSuccess, '');

    const rawUserId = reactUserId.value.trim();
    const userId = rawUserId ? extractNumericId(rawUserId) : '';
    const emojiInput = reactEmojiId.value.trim();
    const keyword = reactKeyword.value.trim();
    if (!emojiInput) {
      setError(autoreactError, 'Choose a bot emoji from the list.');
      reactEmojiSearch.focus();
      return;
    }
    if (rawUserId && !userId) {
      setError(autoreactError, 'User ID must be numeric (or a mention like <@123456789012345678>).');
      reactUserId.focus();
      return;
    }
    const keywordParts = keyword
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);
    if (!userId && !keywordParts.length) {
      setError(autoreactError, 'Paste a user ID, a trigger word, or both.');
      reactUserId.focus();
      return;
    }
    if (keywordParts.length > 5 || keywordParts.some((entry) => entry.length > 64)) {
      setError(autoreactError, 'Use up to 5 trigger words, each 64 characters or fewer.');
      reactKeyword.focus();
      return;
    }

    addingRule = true;
    autoreactAdd.disabled = true;
    autoreactAdd.textContent = 'Adding…';
    const result = await api('/api/autoreact', {
      method: 'POST',
      body: { userId, emojiId: emojiInput, keyword },
    });
    addingRule = false;
    autoreactAdd.disabled = false;
    autoreactAdd.textContent = 'Add rule';

    if (result.status === 401) {
      setError(loginError, 'Your session expired. Log in again.');
      showView('login');
      passwordInput.focus();
      return;
    }
    if (!result.ok) {
      setError(autoreactError, result.data.error || 'Could not add the rule.');
      return;
    }

    applyAutoPayload(result.data);
    reactUserId.value = '';
    selectedEmojiId = '';
    reactEmojiId.value = '';
    reactEmojiSearch.value = '';
    renderEmojiOptions();
    reactKeyword.value = '';
    const targetLabel = userId
      ? `user ${userId}`
      : `word ${keywordParts.map((w) => `"${w}"`).join(', ')}`;
    setSuccess(
      autoreactSuccess,
      result.data.added
        ? `Rule added for ${targetLabel}.`
        : `Rule updated for ${targetLabel}.`,
    );
  });

  autoreactTestForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const text = autoreactTestText.value.trim();
    setTestResult('');
    if (!text) {
      setTestResult('Type a message to check.', true);
      autoreactTestText.focus();
      return;
    }
    autoreactTestButton.disabled = true;
    const result = await api('/api/autoreact/test', { method: 'POST', body: { text } });
    autoreactTestButton.disabled = false;
    if (result.status === 401) {
      setError(loginError, 'Your session expired. Log in again.');
      showView('login');
      passwordInput.focus();
      return;
    }
    if (!result.ok) {
      setTestResult(result.data.error || 'Could not check that message.', true);
      return;
    }
    const matches = result.data.matches || [];
    if (!matches.length) {
      setTestResult('No rules match that text. Pings, raw user IDs and whole trigger words are checked.');
      return;
    }
    const lines = matches.map((match) => {
      const target = match.userId ? `user ${match.userId}` : 'trigger word';
      return `• ${target} → ${emojiLabel(match)}`;
    });
    setTestResult(`Matches:\n${lines.join('\n')}`);
  });

  reactEmojiSearch.addEventListener('input', renderEmojiOptions);

  autoreactActivityDetails.addEventListener('toggle', () => {
    if (autoreactActivityDetails.open) refreshAutoRules(autoreactActivityRefresh);
  });

  autoreactActivityRefresh.addEventListener('click', () => {
    refreshAutoRules(autoreactActivityRefresh);
  });

  aiModelForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (savingModel) return;
    setError(aiModelError, '');
    setSuccess(aiModelSuccess, '');
    const custom = aiModelCustom.value.trim();
    const model = custom || aiModelSelect.value;
    if (!model) {
      setError(aiModelError, 'Choose a model or type a model ID first.');
      aiModelCustom.focus();
      return;
    }
    savingModel = true;
    aiModelSave.disabled = true;
    aiModelSave.textContent = 'Saving…';
    const result = await api('/api/settings/model', {
      method: 'POST',
      body: { model },
    });
    savingModel = false;
    aiModelSave.textContent = 'Save model';
    if (result.status === 401) {
      showView('login');
      passwordInput.focus();
      return;
    }
    if (!result.ok) {
      setError(aiModelError, result.data.error || 'Could not change the AI model.');
      aiModelSave.disabled = false;
      return;
    }
    aiModelCustom.value = '';
    setSuccess(aiModelSuccess, `AI model set to ${result.data.model}.`);
    await loadSettings();
  });

  aiModelRefresh.addEventListener('click', async () => {
    aiModelRefresh.disabled = true;
    aiModelRefresh.textContent = 'Refreshing…';
    setError(aiModelError, '');
    await loadSettings();
    aiModelRefresh.disabled = false;
    aiModelRefresh.textContent = 'Refresh list';
  });

  messageInput.addEventListener('input', updateCounter);
  embedCheckbox.addEventListener('change', () => {
    updateEmbedVisibility();
    setError(sendError, '');
    setSuccess(sendSuccess, '');
  });

  channelSelect.addEventListener('change', () => {
    setBusy(sending);
    setError(sendError, '');
    setSuccess(sendSuccess, '');
  });

  clearButton.addEventListener('click', () => {
    messageInput.value = '';
    embedTitle.value = '';
    updateCounter();
    setError(sendError, '');
    setSuccess(sendSuccess, '');
    messageInput.focus();
  });

  sendForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (sending) return;
    setError(sendError, '');
    setSuccess(sendSuccess, '');

    const channelId = channelSelect.value;
    const content = messageInput.value.trim();
    const embed = embedCheckbox.checked;
    const title = embedTitle.value.trim();

    if (!channelId) {
      setError(sendError, 'Choose a channel first.');
      channelSelect.focus();
      return;
    }
    if (content.length > 2000) {
      setError(sendError, 'Message must be 2000 characters or fewer.');
      messageInput.focus();
      return;
    }
    if (!content && !(embed && title)) {
      setError(sendError, embed ? 'Write a message or an embed title.' : 'Write a message first.');
      messageInput.focus();
      return;
    }
    if (embed && title.length > 256) {
      setError(sendError, 'Embed title must be 256 characters or fewer.');
      embedTitle.focus();
      return;
    }

    setBusy(true);
    const result = await api('/api/send', {
      method: 'POST',
      body: {
        channelId,
        content,
        embed,
        embedTitle: embed ? title : '',
        embedColor: embed ? embedColor.value : '',
      },
    });
    setBusy(false);

    if (result.status === 401) {
      setError(loginError, 'Your session expired. Log in again.');
      showView('login');
      passwordInput.focus();
      return;
    }
    if (!result.ok) {
      setError(sendError, result.data.error || 'Could not send the message.');
      return;
    }

    if (result.data.activity) renderActivity(result.data.activity);
    const sentChannel = result.data.channel ? `#${result.data.channel.name}` : 'the channel';
    const reactedCount = Number(result.data.reacted) || 0;
    const reactedNote =
      reactedCount > 0
        ? ` Bot added ${reactedCount === 1 ? 'a reaction' : `${reactedCount} reactions`}.`
        : '';
    setSuccess(sendSuccess, `Message sent to ${sentChannel}.${reactedNote} `);
    if (result.data.link) {
      const link = document.createElement('a');
      link.href = result.data.link;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = 'Open in Discord';
      sendSuccess.append(link);
    }
    messageInput.value = '';
    embedTitle.value = '';
    updateCounter();
  });

  updateCounter();
  updateEmbedVisibility();
  populateEmojiPicker([]);
  applyAutoPayload(null);
  populateModelSelect([], null);
  aiModelSave.disabled = true;
  setBusy(false);
  checkSession();
})();
