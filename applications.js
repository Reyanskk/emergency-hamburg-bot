'use strict';

const path = require('path');
const { ChannelType, PermissionFlagsBits, MessageFlags } = require('discord.js');

const config = require('./config');
const ranks = require('./ranks');
const { readJson, writeJson, isRecord } = require('./store');
const { findLogChannel } = require('./channels');

const PANEL_BUTTON_ID = 'apply:start';
const HOURS_SELECT_ID = 'apply:hours';
const REVIEW_ACCEPT_PREFIX = 'apply:review:accept:';
const REVIEW_DENY_PREFIX = 'apply:review:deny:';
const REVIEW_DENY_MODAL_PREFIX = 'apply:review:deny-modal:';
const REVIEW_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_ANSWER_LENGTH = 1000;
const PANEL_COLOR = 0x2563eb;

const HOURS_OPTIONS = [
  'Less than 5 hours a week',
  '5-8 Hours a week',
  '9-12 Hours a week',
  '13+ Hours a week',
];

const APPLICATION_QUESTIONS = [
  {
    key: 'about',
    text: 'How old are you? / What’s your Roblox username? / What’s your Discord username/display?',
  },
  {
    key: 'rules',
    text: 'What do FRP, VDM, and RDM mean to you?',
  },
  {
    key: 'hours',
    text: 'How many hours a week can you be active?',
    type: 'select',
    options: HOURS_OPTIONS,
  },
  {
    key: 'arguing',
    text: 'What would you do if two people were arguing?',
  },
  {
    key: 'timezone',
    text: 'What is your timezone?',
  },
  {
    key: 'why',
    text: 'Why do you want to become a Staff member?',
  },
  {
    key: 'suitable',
    text: 'What makes you suitable for this position?',
  },
  {
    key: 'experience',
    text: 'Do you have any previous staff experience?',
  },
  {
    key: 'mistake',
    text: 'What would you do if you made a mistake as a staff member?',
  },
  {
    key: 'leadership',
    text: 'How would you describe your leadership skills?',
  },
];

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

function truncateText(text, max) {
  const value = String(text ?? '');
  if (value.length <= max) return value;
  if (max <= 1) return value.slice(0, max);
  return `${value.slice(0, max - 1)}…`;
}

function userKey(guildId, userId) {
  return `${guildId}:${userId}`;
}

function applicationChannelName(user) {
  const base = String(user?.username || 'applicant')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return `staff-app-${base || 'applicant'}`;
}

function pickChannelName(user, existingNames = []) {
  const base = applicationChannelName(user);
  const taken = new Set([...existingNames].map((name) => String(name).toLowerCase()));
  if (!taken.has(base)) return base;

  const suffix = String(user?.id || '').slice(-4);
  if (suffix) {
    const withId = `${base}-${suffix}`.slice(0, 100);
    if (!taken.has(withId)) return withId;
  }
  for (let i = 2; i < 100; i += 1) {
    const candidate = `${base}-${i}`.slice(0, 100);
    if (!taken.has(candidate)) return candidate;
  }
  return `${base}-${Date.now()}`.slice(0, 100);
}

function cleanAnswer(raw) {
  const value = String(raw ?? '')
    .replace(/\r\n/g, '\n')
    .trim();
  if (!value) return { ok: false, error: 'Please send a text answer.' };
  if (value.length > MAX_ANSWER_LENGTH) {
    return {
      ok: false,
      error: `Please keep your answer under ${MAX_ANSWER_LENGTH} characters (yours is ${value.length}).`,
    };
  }
  return { ok: true, value };
}

function formatDuration(ms) {
  const totalMinutes = Math.max(1, Math.ceil(ms / 60000));
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

function formatQuestion(question, index, total = APPLICATION_QUESTIONS.length) {
  return `**${index + 1}/${total}.** ${question.text}`;
}

const DEFAULT_COOLDOWN_BYPASS = ['quinn.js', 'lostinher'];

function normalizeIdentity(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

// True when the member is exempt from the post-submission cooldown. Matches
// user IDs, usernames, display names and tags ignoring case, spaces and
// punctuation (so "quinn.js", "QuinnJS" and "Quinn JS" all match).
function isCooldownExempt(user, bypassList = DEFAULT_COOLDOWN_BYPASS) {
  if (!user) return false;
  const candidates = [
    user.id,
    user.username,
    user.globalName,
    user.displayName,
    user.tag,
    user.nickname,
  ]
    .map(normalizeIdentity)
    .filter(Boolean);
  if (!candidates.length) return false;
  const bypass = new Set((bypassList || []).map(normalizeIdentity).filter(Boolean));
  return candidates.some((candidate) => bypass.has(candidate));
}

// Option 5 — Community / hype panel posted in the application channel.
function buildPanelPayload() {
  return {
    embeds: [
      {
        color: PANEL_COLOR,
        title: '🚨 Staff Applications Are Open!',
        description: [
          'Ready to step up? The TRP staff team is looking for new members who are mature, active, and fair.',
          '',
          '**What you need:** good rule knowledge, patience, and time to be online each week.',
          '',
          '**What happens when you click Apply:** the bot opens a private channel for you and asks 10 short questions. Once you finish, Ownership receives your application.',
          '',
          'Think you’ve got what it takes?',
        ].join('\n'),
      },
    ],
    components: [
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 1,
            label: 'Apply Now',
            emoji: { name: '🚀' },
            custom_id: PANEL_BUTTON_ID,
          },
        ],
      },
    ],
    allowedMentions: { parse: [] },
  };
}

function buildIntroMessage(user) {
  return {
    content: `<@${user.id}>`,
    embeds: [
      {
        color: PANEL_COLOR,
        title: '📋 Staff Application',
        description: [
          `Welcome ${user} — you’re applying to join the TRP Staff Team.`,
          '',
          `I’ll ask you **${APPLICATION_QUESTIONS.length} questions** one at a time. Answer each question by sending a message in this channel (question 3 uses a dropdown). Take your time and answer honestly.`,
          '',
          'Your completed application will be posted to the staff applications channel for Ownership to review.',
        ].join('\n'),
        footer: { text: 'Use /apply cancel to cancel your application.' },
      },
    ],
    allowedMentions: { parse: [], users: [String(user.id)] },
  };
}

function buildQuestionMessage(question, index) {
  if (question.type === 'select') {
    return {
      content: `**Staff Application**\n${formatQuestion(question, index)}`,
      components: [
        {
          type: 1,
          components: [
            {
              type: 3,
              custom_id: HOURS_SELECT_ID,
              placeholder: 'Choose your weekly availability',
              min_values: 1,
              max_values: 1,
              options: question.options.map((label) => ({
                label,
                value: label.slice(0, 100),
              })),
            },
          ],
        },
      ],
      allowedMentions: { parse: [] },
    };
  }

  return {
    embeds: [
      {
        color: PANEL_COLOR,
        title: '📋 Staff Application',
        description: formatQuestion(question, index),
        footer: { text: 'Send your answer as a message in this channel.' },
      },
    ],
    allowedMentions: { parse: [] },
  };
}

function buildApplicationEmbeds(application, submittedAt = new Date()) {
  const date = submittedAt instanceof Date ? submittedAt : new Date(submittedAt);
  const name = application.userTag || application.userId;
  const headerFields = [
    { name: 'Applicant', value: `<@${application.userId}> (${name})`, inline: true },
    { name: 'User ID', value: `\`${application.userId}\``, inline: true },
    { name: 'Submitted', value: `<t:${Math.floor(date.getTime() / 1000)}:F>`, inline: true },
  ];

  const chunks = [];
  let current = [];
  let chars = 0;

  APPLICATION_QUESTIONS.forEach((question, index) => {
    const answer = String(application.answers?.[index] ?? '').trim() || '—';
    const field = {
      name: truncateText(`${index + 1}. ${question.text}`, 256),
      value: truncateText(answer, 1024),
      inline: false,
    };
    const fieldChars = field.name.length + field.value.length;
    if (current.length && chars + fieldChars > 5000) {
      chunks.push(current);
      current = [];
      chars = 0;
    }
    current.push(field);
    chars += fieldChars;
  });
  if (current.length) chunks.push(current);

  return chunks.map((fields, index) => {
    const embed = {
      color: PANEL_COLOR,
      title:
        index === 0
          ? `📋 Staff Application — ${truncateText(name, 200)}`
          : '📋 Staff Application (continued)',
      fields: index === 0 ? [...headerFields, ...fields] : fields,
    };
    if (index === chunks.length - 1) {
      embed.timestamp = date.toISOString();
      embed.footer = { text: 'TRP | Texas Roleplay • Staff Applications' };
    }
    return embed;
  });
}

// ---------------------------------------------------------------------------
// Ownership review (Accept / Deny buttons on the final application post)
// ---------------------------------------------------------------------------

function buildReviewComponents(userId) {
  const id = String(userId);
  return [
    {
      type: 1,
      components: [
        {
          type: 2,
          style: 3,
          label: 'Accept',
          emoji: { name: '✅' },
          custom_id: `${REVIEW_ACCEPT_PREFIX}${id}`,
        },
        {
          type: 2,
          style: 4,
          label: 'Deny',
          emoji: { name: '❌' },
          custom_id: `${REVIEW_DENY_PREFIX}${id}`,
        },
      ],
    },
  ];
}

function parseReviewCustomId(customId) {
  const value = String(customId || '');
  if (value.startsWith(REVIEW_DENY_MODAL_PREFIX)) {
    const [userId, messageId] = value.slice(REVIEW_DENY_MODAL_PREFIX.length).split(':');
    if (/^\d+$/.test(userId || '') && /^\d+$/.test(messageId || '')) {
      return { action: 'deny_modal', userId, messageId };
    }
    return null;
  }
  const match = (prefix, action) => {
    if (!value.startsWith(prefix)) return null;
    const userId = value.slice(prefix.length);
    if (!/^\d+$/.test(userId)) return null;
    return { action, userId };
  };
  return match(REVIEW_ACCEPT_PREFIX, 'accept') || match(REVIEW_DENY_PREFIX, 'deny');
}

function buildReviewModal(userId, messageId) {
  return {
    custom_id: `${REVIEW_DENY_MODAL_PREFIX}${String(userId)}:${String(messageId)}`,
    title: 'Deny Staff Application',
    components: [
      {
        type: 1,
        components: [
          {
            type: 4,
            custom_id: 'reason',
            label: 'Reason (optional)',
            style: 2,
            required: false,
            max_length: 500,
            placeholder: 'Included in the DM sent to the applicant',
          },
        ],
      },
    ],
  };
}

// Copies the application embeds and appends the Ownership decision to the last
// embed that still has a free field slot.
function buildReviewedEmbeds(embeds, review) {
  const list = (Array.isArray(embeds) ? embeds : []).map((embed) => {
    if (embed && typeof embed.toJSON === 'function') return embed.toJSON();
    return JSON.parse(JSON.stringify(embed ?? {}));
  });
  const time = Math.floor((review.decidedAt || Date.now()) / 1000);
  const statusLine =
    review.status === 'accepted'
      ? `✅ **Accepted** by <@${review.decidedBy}> • <t:${time}:f>`
      : `❌ **Denied** by <@${review.decidedBy}> • <t:${time}:f>`;
  const reason = String(review.reason || '').trim();
  const field = {
    name: 'Review',
    value: truncateText(reason ? `${statusLine}\n**Reason:** ${reason}` : statusLine, 1024),
    inline: false,
  };

  if (!list.length) {
    return [
      {
        color: review.status === 'accepted' ? 0x16a34a : 0xdc2626,
        title: 'Staff Application Review',
        fields: [field],
      },
    ];
  }

  const target =
    [...list].reverse().find((embed) => (Array.isArray(embed.fields) ? embed.fields.length : 0) < 25) ||
    list[0];
  if ((Array.isArray(target.fields) ? target.fields.length : 0) < 25) {
    target.fields = [...(target.fields || []), field];
  } else {
    target.footer = { text: truncateText(`${target.footer?.text ? `${target.footer.text} • ` : ''}Review: ${statusLine.replace(/<t:\d+:f>/g, 'at review time')}`, 2048) };
  }
  return list;
}

function buildDeniedDm({ guildName = 'the server', reason = '' } = {}) {
  const trimmed = String(reason || '').trim();
  return {
    embeds: [
      {
        color: 0xdc2626,
        title: '📋 Staff Application Update',
        description: [
          `Your staff application for **${guildName}** was **denied**.`,
          trimmed ? `\n**Reason:** ${trimmed}` : '',
          '\nThank you for applying. You can apply again whenever applications are open.',
        ].join('\n'),
      },
    ],
    allowedMentions: { parse: [] },
  };
}

function overwriteAllows(overwrite, flag) {
  const allow = overwrite?.allow;
  if (!allow) return false;
  if (typeof allow.has === 'function') return allow.has(flag);
  if (allow instanceof Set) return allow.has(flag);
  if (Array.isArray(allow)) return allow.includes(flag);
  return false;
}

// Only the applicant and the bot can see the application channel. Any role
// allowed to view the parent category is explicitly denied on the channel.
function applicationPermissionOverwrites({ guild, applicantId, botId, category }) {
  const overwrites = [
    { id: String(guild.id), deny: [PermissionFlagsBits.ViewChannel] },
    {
      id: String(applicantId),
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory,
      ],
    },
    {
      id: String(botId),
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.EmbedLinks,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.ManageChannels,
      ],
    },
  ];

  const handled = new Set(overwrites.map((entry) => entry.id));
  const categoryOverwrites = category?.permissionOverwrites?.cache?.values?.() || [];
  for (const overwrite of categoryOverwrites) {
    const id = String(overwrite.id ?? '');
    if (!id || handled.has(id)) continue;
    if (overwriteAllows(overwrite, PermissionFlagsBits.ViewChannel)) {
      overwrites.push({ id, deny: [PermissionFlagsBits.ViewChannel] });
      handled.add(id);
    }
  }
  return overwrites;
}

async function replyEphemeral(interaction, payload) {
  try {
    const body = { ...payload, flags: MessageFlags.Ephemeral };
    if (interaction.deferred || interaction.replied) return await interaction.followUp(body);
    return await interaction.reply(body);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Application manager
// ---------------------------------------------------------------------------

class ApplicationManager {
  constructor({
    client,
    dataDir = '',
    logChannel = {},
    panelChannel = {},
    categoryId = '',
    cooldownMs = 0,
    cooldownBypass = DEFAULT_COOLDOWN_BYPASS,
    timeoutMs = 30 * 60 * 1000,
    deleteDelayMs = 5000,
    now = () => Date.now(),
    quiet = false,
  } = {}) {
    this.client = client;
    this.filePath = dataDir ? path.join(dataDir, 'applications.json') : null;
    this.logChannel = logChannel || {};
    this.panelChannel = panelChannel || {};
    this.categoryId = categoryId || '';
    this.cooldownMs = cooldownMs;
    this.cooldownBypass = cooldownBypass;
    this.timeoutMs = timeoutMs;
    this.deleteDelayMs = deleteDelayMs;
    this.now = now;
    this.quiet = quiet;
    this.state = this.load();
  }

  load() {
    const state = { open: {}, cooldowns: {}, reviews: {} };
    const raw = this.filePath ? readJson(this.filePath, null) : null;
    if (!isRecord(raw)) return state;

    if (isRecord(raw.reviews)) {
      for (const [messageId, entry] of Object.entries(raw.reviews)) {
        if (!isRecord(entry) || !entry.userId || !entry.channelId || !entry.guildId) continue;
        const status = ['pending', 'accepted', 'denied'].includes(entry.status)
          ? entry.status
          : 'pending';
        state.reviews[String(messageId)] = {
          messageId: String(entry.messageId || messageId),
          channelId: String(entry.channelId),
          guildId: String(entry.guildId),
          userId: String(entry.userId),
          userTag: String(entry.userTag || ''),
          status,
          submittedAt: String(entry.submittedAt || new Date(this.now()).toISOString()),
          decidedBy: entry.decidedBy ? String(entry.decidedBy) : '',
          decidedAt: Number.isFinite(entry.decidedAt) ? entry.decidedAt : 0,
          reason: String(entry.reason || ''),
        };
      }
    }

    if (isRecord(raw.open)) {
      for (const [channelId, entry] of Object.entries(raw.open)) {
        if (!isRecord(entry) || !entry.channelId || !entry.guildId || !entry.userId) continue;
        if (!Array.isArray(entry.answers)) continue;
        const questionIndex = Number(entry.questionIndex);
        state.open[String(channelId)] = {
          channelId: String(entry.channelId),
          guildId: String(entry.guildId),
          userId: String(entry.userId),
          userTag: String(entry.userTag || ''),
          questionIndex: Number.isFinite(questionIndex)
            ? Math.min(Math.max(0, questionIndex), APPLICATION_QUESTIONS.length)
            : 0,
          answers: entry.answers.map((answer) => String(answer ?? '')),
          startedAt: String(entry.startedAt || new Date(this.now()).toISOString()),
          lastActivityAt: Number.isFinite(entry.lastActivityAt) ? entry.lastActivityAt : this.now(),
          status: entry.status === 'post_failed' ? 'post_failed' : 'active',
        };
      }
    }

    if (this.cooldownMs > 0 && isRecord(raw.cooldowns)) {
      for (const [key, until] of Object.entries(raw.cooldowns)) {
        if (Number.isFinite(until) && until > this.now()) state.cooldowns[key] = until;
      }
    }
    return state;
  }

  save() {
    if (!this.filePath) return;
    const nowMs = this.now();
    for (const [key, until] of Object.entries(this.state.cooldowns)) {
      if (until <= nowMs) delete this.state.cooldowns[key];
    }
    for (const [messageId, review] of Object.entries(this.state.reviews || {})) {
      if (review.status === 'pending') continue;
      if (review.decidedAt && nowMs - review.decidedAt > REVIEW_RETENTION_MS) {
        delete this.state.reviews[messageId];
      }
    }
    writeJson(this.filePath, this.state);
  }

  getReview(messageId) {
    return this.state.reviews?.[String(messageId)] || null;
  }

  getOpenForUser(guildId, userId) {
    const id = String(guildId);
    const user = String(userId);
    return (
      Object.values(this.state.open).find(
        (entry) => entry.guildId === id && entry.userId === user,
      ) || null
    );
  }

  getCooldownRemaining(guildId, userId) {
    const until = this.state.cooldowns[userKey(guildId, userId)] || 0;
    return Math.max(0, until - this.now());
  }

  async resolveChannel(channelId) {
    const cached = this.client?.channels?.cache?.get?.(channelId);
    if (cached) return cached;
    if (typeof this.client?.channels?.fetch === 'function') {
      try {
        return await this.client.channels.fetch(channelId);
      } catch {
        return null;
      }
    }
    return null;
  }

  async startApplication(guild, user) {
    if (!guild || !user) return { ok: false, error: 'This can only be started inside the server.' };

    const existing = this.getOpenForUser(guild.id, user.id);
    if (existing) {
      const existingChannel = guild.channels?.cache?.get?.(existing.channelId);
      if (existingChannel) {
        return {
          ok: false,
          error: 'You already have an open staff application.',
          channelId: existing.channelId,
        };
      }
      delete this.state.open[existing.channelId];
      this.save();
    }

    const cooldown =
      this.cooldownMs > 0 && !isCooldownExempt(user, this.cooldownBypass)
        ? this.getCooldownRemaining(guild.id, user.id)
        : 0;
    if (cooldown > 0) {
      return { ok: false, error: `You can apply again in ${formatDuration(cooldown)}.` };
    }

    const logChannel = findLogChannel(guild, this.logChannel);
    if (!logChannel) {
      return {
        ok: false,
        error:
          'The staff applications channel was not found. Ask an admin to check the channel or `STAFF_APPLICATION_CHANNEL_ID`.',
      };
    }

    const me = guild.members?.me;
    if (me && me.permissions && typeof me.permissions.has === 'function') {
      if (!me.permissions.has(PermissionFlagsBits.ManageChannels)) {
        return { ok: false, error: 'I need **Manage Channels** to create your application channel.' };
      }
    }

    const panel = findLogChannel(guild, this.panelChannel);
    const desiredParent = this.categoryId || panel?.parentId || null;
    let category = desiredParent ? guild.channels?.cache?.get?.(desiredParent) || null : null;
    if (category && category.type !== ChannelType.GuildCategory) category = null;
    const parentId = category ? category.id : null;
    const existingNames = [...(guild.channels?.cache?.values?.() || [])]
      .map((channel) => channel?.name)
      .filter(Boolean);
    const name = pickChannelName(user, existingNames);

    let channel;
    try {
      channel = await guild.channels.create({
        name,
        type: ChannelType.GuildText,
        parent: parentId || undefined,
        topic: `Staff application — ${user.tag || user.username || user.id} (${user.id})`.slice(
          0,
          1024,
        ),
        permissionOverwrites: applicationPermissionOverwrites({
          guild,
          applicantId: user.id,
          botId: this.client.user?.id || '',
          category,
        }),
        reason: `Staff application started by ${user.tag || user.username || user.id}`,
      });
    } catch (error) {
      if (!this.quiet) console.warn('Could not create staff application channel:', error.message);
      return {
        ok: false,
        error: `I could not create your application channel: ${truncateText(
          error.message || 'unknown error',
          200,
        )}`,
      };
    }

    const nowMs = this.now();
    const entry = {
      channelId: String(channel.id),
      guildId: String(guild.id),
      userId: String(user.id),
      userTag: user.tag || user.username || String(user.id),
      questionIndex: 0,
      answers: [],
      startedAt: new Date(nowMs).toISOString(),
      lastActivityAt: nowMs,
      status: 'active',
    };
    this.state.open[entry.channelId] = entry;
    this.save();

    try {
      await channel.send(buildIntroMessage(user));
      await channel.send(buildQuestionMessage(APPLICATION_QUESTIONS[0], 0));
    } catch (error) {
      delete this.state.open[entry.channelId];
      this.save();
      try {
        await channel.delete('Could not start staff application');
      } catch {
        // Nothing else to do.
      }
      if (!this.quiet) console.warn('Could not start staff application in channel:', error.message);
      return { ok: false, error: 'I could not start the application in your channel. Please try again.' };
    }

    return { ok: true, channel };
  }

  async sendQuestion(channel, entry) {
    const question = APPLICATION_QUESTIONS[entry.questionIndex];
    if (!question) return;
    await channel.send(buildQuestionMessage(question, entry.questionIndex));
  }

  async handleMessage(message) {
    if (!message || message.author?.bot || !message.channelId) return false;
    const entry = this.state.open[String(message.channelId)];
    if (!entry) return false;
    if (String(message.author?.id) !== entry.userId) return false;
    if (message.guildId && String(message.guildId) !== entry.guildId) return false;

    entry.lastActivityAt = this.now();
    const question = APPLICATION_QUESTIONS[entry.questionIndex];

    if (entry.status === 'post_failed' || !question) {
      this.save();
      await this.submitApplication(entry, message.channel, message.author);
      return true;
    }

    if (question.type === 'select') {
      this.save();
      await message
        .reply({
          content: 'Please answer this question using the dropdown above.',
          allowedMentions: { parse: [] },
        })
        .catch(() => {});
      return true;
    }

    const cleaned = cleanAnswer(message.content);
    if (!cleaned.ok) {
      this.save();
      await message
        .reply({
          embeds: [{ color: 0xdc2626, description: `❌ ${cleaned.error}` }],
          allowedMentions: { parse: [] },
        })
        .catch(() => {});
      return true;
    }

    entry.answers[entry.questionIndex] = cleaned.value;
    entry.questionIndex += 1;
    this.save();

    if (entry.questionIndex >= APPLICATION_QUESTIONS.length) {
      await this.submitApplication(entry, message.channel, message.author);
    } else {
      try {
        await this.sendQuestion(message.channel, entry);
      } catch (error) {
        if (!this.quiet) console.warn('Could not send next application question:', error.message);
      }
    }
    return true;
  }

  async handleHoursSelect(interaction) {
    if (!interaction || !interaction.channelId) return false;
    const entry = this.state.open[String(interaction.channelId)];
    if (!entry || entry.userId !== String(interaction.user?.id)) {
      await replyEphemeral(interaction, {
        embeds: [{ color: 0xdc2626, description: 'This is not your application.' }],
      });
      return false;
    }

    const question = APPLICATION_QUESTIONS[entry.questionIndex];
    if (!question || question.type !== 'select' || entry.status !== 'active') {
      await replyEphemeral(interaction, {
        embeds: [{ color: 0x64748b, description: 'This question has already been answered.' }],
      });
      return true;
    }

    const value = Array.isArray(interaction.values) ? interaction.values[0] : '';
    if (!question.options.includes(value)) {
      await replyEphemeral(interaction, {
        embeds: [{ color: 0xdc2626, description: 'Please choose one of the options.' }],
      });
      return true;
    }

    try {
      await interaction.update({
        content: `✅ **Question answered** — you chose **${value}**`,
        embeds: [],
        components: [],
      });
    } catch (error) {
      if (!this.quiet) console.warn('Could not update hours select message:', error.message);
    }

    entry.answers[entry.questionIndex] = value;
    entry.questionIndex += 1;
    entry.lastActivityAt = this.now();
    this.save();

    const channel = interaction.channel || (await this.resolveChannel(entry.channelId));
    if (entry.questionIndex >= APPLICATION_QUESTIONS.length) {
      await this.submitApplication(entry, channel, interaction.user);
    } else if (channel) {
      try {
        await this.sendQuestion(channel, entry);
      } catch (error) {
        if (!this.quiet) console.warn('Could not send next application question:', error.message);
      }
    }
    return true;
  }

  async submitApplication(entry, channel, user) {
    const guild =
      channel?.guild || this.client?.guilds?.cache?.get?.(entry.guildId) || null;
    const logChannel = guild ? findLogChannel(guild, this.logChannel) : null;

    if (!logChannel) {
      entry.status = 'post_failed';
      entry.lastActivityAt = this.now();
      this.save();
      if (channel) {
        await channel
          .send({
            embeds: [
              {
                color: 0xdc2626,
                description:
                  '❌ I could not submit your application because the staff applications channel is unavailable. Your answers are saved — send any message here to try again.',
              },
            ],
            allowedMentions: { parse: [] },
          })
          .catch(() => {});
      }
      return false;
    }

    const submittedAt = new Date(this.now());
    try {
      const postedMessage = await logChannel.send({
        embeds: buildApplicationEmbeds(entry, submittedAt),
        components: buildReviewComponents(entry.userId),
        allowedMentions: { parse: [] },
      });
      if (postedMessage?.id) {
        const messageId = String(postedMessage.id);
        this.state.reviews[messageId] = {
          messageId,
          channelId: String(logChannel.id || postedMessage.channelId || ''),
          guildId: String(entry.guildId),
          userId: String(entry.userId),
          userTag: entry.userTag || '',
          status: 'pending',
          submittedAt: submittedAt.toISOString(),
          decidedBy: '',
          decidedAt: 0,
          reason: '',
        };
      }
    } catch (error) {
      if (!this.quiet) console.warn('Could not submit staff application:', error.message);
      entry.status = 'post_failed';
      entry.lastActivityAt = this.now();
      this.save();
      if (channel) {
        await channel
          .send({
            embeds: [
              {
                color: 0xdc2626,
                description:
                  '❌ I could not submit your application right now. Your answers are saved — send any message here to try again.',
              },
            ],
            allowedMentions: { parse: [] },
          })
          .catch(() => {});
      }
      return false;
    }

    delete this.state.open[entry.channelId];
    const key = userKey(entry.guildId, entry.userId);
    if (this.cooldownMs > 0) {
      this.state.cooldowns[key] = this.now() + this.cooldownMs;
    } else {
      delete this.state.cooldowns[key];
    }
    this.save();

    if (channel) {
      await channel
        .send({
          embeds: [
            {
              color: 0x16a34a,
              title: '✅ Application submitted',
              description:
                'Your application has been submitted to Ownership for review. Thank you for applying — this channel will now be closed.',
            },
          ],
          allowedMentions: { parse: [] },
        })
        .catch(() => {});
      await this.closeChannel(channel, entry, this.deleteDelayMs);
    }
    return true;
  }

  async decideReview({ guild, messageId, decision, reviewerId, reason = '' } = {}) {
    if (!guild) return { ok: false, error: 'This only works inside the server.' };
    if (!['accepted', 'denied'].includes(decision)) {
      return { ok: false, error: 'Unknown review decision.' };
    }
    const id = String(messageId || '');
    const review = this.state.reviews?.[id];
    if (!review) {
      return {
        ok: false,
        error: 'This application is not tracked anymore. It may have been posted before the review buttons existed.',
      };
    }
    if (review.status !== 'pending') {
      return {
        ok: false,
        error: `This application was already ${review.status}${
          review.decidedBy ? ` by <@${review.decidedBy}>` : ''
        }.`,
      };
    }

    // Accepting an application gives the Staff Team, Support Team, Trial
    // Moderator and Moderation Division roles. Do this before recording the
    // decision so a
    // missing role / failed role update can be fixed and Accept clicked again.
    let grantedRoles = [];
    let addedRoles = 0;
    if (decision === 'accepted') {
      const grant = await this.grantAcceptRoles(guild, review.userId);
      if (!grant.ok) return { ok: false, error: grant.error };
      grantedRoles = grant.roles;
      addedRoles = grant.added;
    }

    review.status = decision;
    review.decidedBy = String(reviewerId || '');
    review.decidedAt = this.now();
    review.reason = decision === 'denied' ? String(reason || '').trim().slice(0, 500) : '';
    this.save();

    let edited = false;
    const logChannel =
      findLogChannel(guild, this.logChannel) || (await this.resolveChannel(review.channelId));
    if (logChannel?.messages?.fetch) {
      try {
        const message = await logChannel.messages.fetch(id);
        await message.edit({
          embeds: buildReviewedEmbeds(message.embeds, review),
          components: [],
          allowedMentions: { parse: [] },
        });
        edited = true;
      } catch (error) {
        if (!this.quiet) {
          console.warn('Could not update reviewed staff application:', error.message);
        }
      }
    }

    let dmSent = null;
    let dmError = '';
    if (decision === 'denied') {
      try {
        const user = await this.client.users.fetch(review.userId);
        if (!user || typeof user.send !== 'function') throw new Error('Applicant not found');
        await user.send(
          buildDeniedDm({ guildName: guild.name || 'the server', reason: review.reason }),
        );
        dmSent = true;
      } catch (error) {
        dmSent = false;
        dmError = truncateText(error?.message || error || 'unknown error', 200);
        if (!this.quiet) console.warn('Could not DM denied applicant:', dmError);
      }
    }

    return {
      ok: true,
      review: { ...review },
      edited,
      dmSent,
      dmError,
      grantedRoles,
      addedRoles,
    };
  }

  // Staff Team and Support Team (names matched ignoring emoji, e.g.
  // "Staff Team🛡️") plus the lowest rank (Trial Moderator) and Moderation
  // Division from the rank chain.
  async grantAcceptRoles(guild, userId) {
    const state = ranks.resolveGuildState(guild);
    const trial = state.chain.find((entry) => entry.key === 'trialModerator');
    const moderation = state.tiers?.moderation;
    const resolveExtra = (id, name) =>
      id
        ? guild.roles?.cache?.get?.(id) || null
        : ranks.findRoleByName(guild, name);
    const staffTeam = resolveExtra(
      config.applications.staffTeamRoleId,
      config.applications.staffTeamRoleName,
    );
    const supportTeam = resolveExtra(
      config.applications.supportTeamRoleId,
      config.applications.supportTeamRoleName,
    );

    const missing = [];
    if (!staffTeam) missing.push(`\`${config.applications.staffTeamRoleName}\``);
    if (!supportTeam) missing.push(`\`${config.applications.supportTeamRoleName}\``);
    if (!trial?.role) missing.push(`\`${config.rankChain.find((r) => r.key === 'trialModerator')?.name || 'Trial Moderator'}\``);
    if (!moderation?.role) missing.push(`\`${config.tiers.moderation.roleName}\``);
    if (missing.length) {
      return {
        ok: false,
        error: `I could not find these roles: ${missing.join(
          ', ',
        )}. Create them or run \`/setup run\`, then click Accept again.`,
      };
    }

    const id = String(userId);
    const member =
      guild.members?.cache?.get?.(id) ||
      (typeof guild.members?.fetch === 'function'
        ? await guild.members.fetch(id).catch(() => null)
        : null);
    if (!member) {
      return {
        ok: false,
        error: 'The applicant is no longer in the server, so I could not give them the staff roles.',
      };
    }

    const roles = [staffTeam, supportTeam, trial.role, moderation.role];
    const seen = new Set();
    const uniqueRoles = roles.filter((role) => {
      const roleId = String(role.id);
      if (seen.has(roleId)) return false;
      seen.add(roleId);
      return true;
    });
    const toAdd = uniqueRoles
      .map((role) => String(role.id))
      .filter((roleId) => !member.roles?.cache?.has?.(roleId));

    try {
      if (toAdd.length) {
        await member.roles.add(toAdd, `Staff application accepted (${id})`);
      }
    } catch (error) {
      return {
        ok: false,
        error: `I could not give the staff roles: ${truncateText(
          error?.message || 'unknown error',
          200,
        )}`,
      };
    }

    return {
      ok: true,
      roles: uniqueRoles.map((role) => ({ id: String(role.id), name: role.name })),
      added: toAdd.length,
    };
  }

  async closeChannel(channel, entry, delayMs) {
    if (!channel || typeof channel.delete !== 'function') return;
    const run = async () => {
      try {
        await channel.delete(`Staff application closed (${entry.userTag || entry.userId})`);
      } catch (error) {
        if (!this.quiet) console.warn('Could not delete staff application channel:', error.message);
      }
    };
    if (delayMs < 0) return;
    if (delayMs === 0) {
      await run();
      return;
    }
    const timer = setTimeout(run, delayMs);
    if (typeof timer.unref === 'function') timer.unref();
  }

  async cancelApplication(guild, userId) {
    if (!guild || !userId) return { ok: false, error: 'You do not have an open staff application.' };
    const entry = this.getOpenForUser(guild.id, userId);
    if (!entry) return { ok: false, error: 'You do not have an open staff application.' };

    const channel =
      guild.channels?.cache?.get?.(entry.channelId) || (await this.resolveChannel(entry.channelId));
    delete this.state.open[entry.channelId];
    this.save();

    if (channel) {
      await channel
        .send({
          embeds: [
            {
              color: 0xdc2626,
              title: '❌ Application cancelled',
              description: 'Your staff application was cancelled.',
            },
          ],
          allowedMentions: { parse: [] },
        })
        .catch(() => {});
      await this.closeChannel(channel, entry, 0);
    }
    return { ok: true, channelId: entry.channelId };
  }

  handleChannelDelete(channelId) {
    const id = String(channelId);
    if (!this.state.open[id]) return false;
    delete this.state.open[id];
    this.save();
    return true;
  }

  async expireInactive() {
    const nowMs = this.now();
    let expired = 0;
    for (const entry of Object.values(this.state.open)) {
      if (entry.status !== 'active') continue;
      if (nowMs - entry.lastActivityAt <= this.timeoutMs) continue;

      const channel = await this.resolveChannel(entry.channelId);
      delete this.state.open[entry.channelId];
      expired += 1;
      this.save();

      if (channel) {
        await channel
          .send({
            embeds: [
              {
                color: 0xf59e0b,
                title: '⏰ Application expired',
                description:
                  'Your staff application expired after inactivity. You can apply again from the Become Staff channel.',
              },
            ],
            allowedMentions: { parse: [] },
          })
          .catch(() => {});
        await this.closeChannel(channel, entry, 0);
      }
    }
    return expired;
  }
}

function createApplicationManager(options) {
  return new ApplicationManager(options);
}

module.exports = {
  PANEL_BUTTON_ID,
  HOURS_SELECT_ID,
  REVIEW_ACCEPT_PREFIX,
  REVIEW_DENY_PREFIX,
  REVIEW_DENY_MODAL_PREFIX,
  MAX_ANSWER_LENGTH,
  HOURS_OPTIONS,
  APPLICATION_QUESTIONS,
  applicationChannelName,
  pickChannelName,
  cleanAnswer,
  formatDuration,
  formatQuestion,
  DEFAULT_COOLDOWN_BYPASS,
  normalizeIdentity,
  isCooldownExempt,
  buildPanelPayload,
  buildIntroMessage,
  buildQuestionMessage,
  buildApplicationEmbeds,
  buildReviewComponents,
  parseReviewCustomId,
  buildReviewModal,
  buildReviewedEmbeds,
  buildDeniedDm,
  applicationPermissionOverwrites,
  ApplicationManager,
  createApplicationManager,
};
