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
  const reactEmojiId = $('react-emoji-id');
  const reactKeyword = $('react-keyword');
  const autoreactAdd = $('autoreact-add');
  const autoreactError = $('autoreact-error');
  const autoreactSuccess = $('autoreact-success');
  const autoreactList = $('autoreact-list');

  let sending = false;
  let addingRule = false;
  let channelsLoaded = false;
  let autoRules = [];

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
      const emojiKey = `<${rule.animated ? 'a' : ''}:${rule.emojiName}:${rule.emojiId}>`;
      main.textContent = `User ${rule.userId} → ${emojiKey}`;
      info.append(main);

      const sub = document.createElement('div');
      sub.className = 'muted small';
      const parts = [`Emoji ID ${rule.emojiId}`];
      if (Array.isArray(rule.keywords) && rule.keywords.length) {
        parts.push(`words: ${rule.keywords.join(', ')}`);
      }
      if (rule.builtIn) parts.push('built-in');
      sub.textContent = parts.join(' · ');
      info.append(sub);
      item.append(info);

      if (!rule.builtIn) {
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'ghost small-button';
        remove.textContent = 'Remove';
        remove.addEventListener('click', () => removeAutoRule(rule, remove));
        item.append(remove);
      }
      autoreactList.append(item);
    }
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
    renderAutoRules(result.data.rules || []);
    setSuccess(autoreactSuccess, `Rule removed for user ${rule.userId}.`);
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
    if (result.data.bot) document.title = `Server Messenger · ${result.data.bot}`;
    populateChannels(result.data.channels || []);
  }

  async function openApp() {
    showView('app');
    setBusy(false);
    setStatus(null, 'Connecting…');
    const [health, channelsResult, autoResult] = await Promise.all([
      api('/api/health'),
      api('/api/channels'),
      api('/api/autoreact'),
    ]);

    if (channelsResult.status === 401 || autoResult.status === 401) {
      showView('login');
      return;
    }

    if (autoResult.ok) {
      renderAutoRules(autoResult.data.rules || []);
      setError(autoreactError, '');
    } else {
      renderAutoRules([]);
      setError(autoreactError, autoResult.data.error || 'Could not load auto-reaction rules.');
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
      document.title = `Server Messenger · ${channelsResult.data.bot}`;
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
    setError(autoreactError, '');
    setSuccess(autoreactSuccess, '');
    renderAutoRules([]);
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

    const userId = reactUserId.value.trim();
    const emojiId = reactEmojiId.value.trim();
    const keyword = reactKeyword.value.trim();
    if (!/^\d{15,25}$/.test(userId) || !/^\d{15,25}$/.test(emojiId)) {
      setError(autoreactError, 'Paste a numeric user ID and a numeric emoji ID.');
      (userId ? reactEmojiId : reactUserId).focus();
      return;
    }
    const keywordParts = keyword
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);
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
      body: { userId, emojiId, keyword },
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

    renderAutoRules(result.data.rules || []);
    reactUserId.value = '';
    reactEmojiId.value = '';
    reactKeyword.value = '';
    setSuccess(
      autoreactSuccess,
      result.data.added
        ? `Rule added for user ${userId}.`
        : 'That rule already exists.',
    );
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

    const sentChannel = result.data.channel ? `#${result.data.channel.name}` : 'the channel';
    setSuccess(sendSuccess, `Message sent to ${sentChannel}. `);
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
  renderAutoRules([]);
  setBusy(false);
  checkSession();
})();
