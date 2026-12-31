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

  let sending = false;
  let channelsLoaded = false;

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
    const [health, channelsResult] = await Promise.all([
      api('/api/health'),
      api('/api/channels'),
    ]);

    if (channelsResult.status === 401) {
      showView('login');
      return;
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
    updateCounter();
    updateEmbedVisibility();
    setBusy(false);
    setStatus(null, '');
    showView('login');
    passwordInput.focus();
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
  setBusy(false);
  checkSession();
})();
