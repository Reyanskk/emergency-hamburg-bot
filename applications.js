'use strict';

const path = require('path');
const { ChannelType, PermissionFlagsBits, MessageFlags } = require('discord.js');

const { readJson, writeJson, isRecord } = require('./store');
const { findLogChannel } = require('./channels');

const PANEL_BUTTON_ID = 'apply:start';
const HOURS_SELECT_ID = 'apply:hours';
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

// Option 5 — Community / hype panel posted in #become-staff.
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
    cooldownMs = 24 * 60 * 60 * 1000,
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
    this.timeoutMs = timeoutMs;
    this.deleteDelayMs = deleteDelayMs;
    this.now = now;
    this.quiet = quiet;
    this.state = this.load();
  }

  load() {
    const state = { open: {}, cooldowns: {} };
    const raw = this.filePath ? readJson(this.filePath, null) : null;
    if (!isRecord(raw)) return state;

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

    if (isRecord(raw.cooldowns)) {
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
    writeJson(this.filePath, this.state);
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

    const cooldown = this.getCooldownRemaining(guild.id, user.id);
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
      await logChannel.send({
        embeds: buildApplicationEmbeds(entry, submittedAt),
        allowedMentions: { parse: [] },
      });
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
    this.state.cooldowns[userKey(entry.guildId, entry.userId)] =
      this.now() + this.cooldownMs;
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
  MAX_ANSWER_LENGTH,
  HOURS_OPTIONS,
  APPLICATION_QUESTIONS,
  applicationChannelName,
  pickChannelName,
  cleanAnswer,
  formatDuration,
  formatQuestion,
  buildPanelPayload,
  buildIntroMessage,
  buildQuestionMessage,
  buildApplicationEmbeds,
  applicationPermissionOverwrites,
  ApplicationManager,
  createApplicationManager,
};
