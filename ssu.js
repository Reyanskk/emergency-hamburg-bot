'use strict';

const path = require('path');
const { randomBytes } = require('crypto');
const config = require('./config');
const ranks = require('./ranks');
const { readJson, writeJson, isRecord } = require('./store');
const { findLogChannel, logChannelLabel } = require('./channels');

const SSU_ATTEND_PREFIX = 'ssu:attend:';
const MIN_ATTENDEES = 1;
const MAX_ATTENDEES = 50;
const POLL_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

function truncateText(text, max) {
  const value = String(text ?? '');
  if (value.length <= max) return value;
  if (max <= 1) return value.slice(0, max);
  return `${value.slice(0, max - 1)}…`;
}

function copyPoll(poll) {
  return { ...poll, attendees: [...poll.attendees] };
}

function attendeeCount(poll) {
  return poll.attendees.length;
}

// Plain JSON components (same shape used by the staff application panel).
function buildPollComponents(pollId, { disabled = false } = {}) {
  return [
    {
      type: 1,
      components: [
        {
          type: 2,
          style: 3,
          label: 'Attend',
          emoji: { name: '✅' },
          custom_id: `${SSU_ATTEND_PREFIX}${String(pollId)}`,
          disabled: Boolean(disabled),
        },
      ],
    },
  ];
}

function parseSsuCustomId(customId) {
  if (typeof customId !== 'string' || !customId.startsWith(SSU_ATTEND_PREFIX)) return null;
  const pollId = customId.slice(SSU_ATTEND_PREFIX.length);
  if (!/^[a-z0-9]{4,40}$/i.test(pollId)) return null;
  return { action: 'attend', pollId };
}

function buildPollEmbed(poll) {
  const full = poll.status === 'full';
  const count = attendeeCount(poll);
  const remaining = Math.max(0, poll.required - count);
  return {
    color: full ? config.colors.success : config.colors.accent,
    title: '🟢 Session Poll',
    description: [
      'A **Server Start Up** will be held once enough votes are in. Press **Attend** below if you plan on joining the session. Please only press it if you will actually be there — voting and then not showing up may result in a strike.',
      '',
      '**Make sure you only vote if you will attend the session. Voting and then not attending may result in a strike.**',
    ].join('\n'),
    fields: [
      { name: 'Session Host', value: `<@${poll.hostId}>`, inline: true },
      { name: 'Attendees', value: `**${count} / ${poll.required}**`, inline: true },
      {
        name: 'Status',
        value: full
          ? '🟢 Full — session is starting!'
          : `⏳ Waiting for ${remaining} more attendee${remaining === 1 ? '' : 's'}`,
        inline: true,
      },
    ],
    footer: { text: 'Only vote if you can attend the session.' },
  };
}

function buildPollPayload(poll) {
  return {
    embeds: [buildPollEmbed(poll)],
    components: buildPollComponents(poll.id, { disabled: poll.status !== 'open' }),
    allowedMentions: { parse: [] },
  };
}

// Pinged in the poll channel once the poll fills.
function buildFullPingPayload(poll) {
  const mentions = poll.attendees.map((id) => `<@${id}>`).join(' ');
  return {
    content: `${mentions}\n🎉 **The session poll is full!** Join Emergency Hamburg in-game now — the Server Start Up is starting.`,
    allowedMentions: { parse: [], users: [...poll.attendees] },
  };
}

// Posted in the server-start-up channel once the poll fills. The role ping
// and attendee mentions are in `content` because Discord does not notify
// mentions that only appear inside embeds.
function buildStartupPayload(poll, role = null) {
  const roleMention = role ? `<@&${role.id}> ` : '';
  const attendeeMentions = poll.attendees.map((id) => `<@${id}>`).join(' ');
  return {
    content: `${roleMention}${attendeeMentions}\n🚀 **Server Start Up is live!** Join Emergency Hamburg in-game now — the session is starting.`,
    embeds: [
      {
        color: config.colors.success,
        title: '🎉 Server Start Up',
        description: `**${poll.required}** attendee${poll.required === 1 ? '' : 's'} are ready — join Emergency Hamburg in-game now!`,
        fields: [
          { name: 'Session Host', value: `<@${poll.hostId}>`, inline: true },
          {
            name: 'Attendees',
            value: `${attendeeCount(poll)} / ${poll.required}`,
            inline: true,
          },
          { name: 'Status', value: '🟢 Starting now', inline: true },
        ],
        footer: { text: 'Server Start Up has started — see you in-game!' },
      },
    ],
    allowedMentions: {
      parse: [],
      roles: role ? [String(role.id)] : [],
      users: [...poll.attendees],
    },
  };
}

// ---------------------------------------------------------------------------
// SSU manager (persists polls in data/ssu.json)
// ---------------------------------------------------------------------------

class SsuManager {
  constructor({
    client,
    dataDir = '',
    pollChannel = {},
    startChannel = {},
    pingRoleId = '',
    pingRoleName = 'SSU Ping',
    now = () => Date.now(),
    quiet = false,
  } = {}) {
    this.client = client;
    this.filePath = dataDir ? path.join(dataDir, 'ssu.json') : null;
    this.pollChannel = pollChannel || {};
    this.startChannel = startChannel || {};
    this.pingRoleId = pingRoleId || '';
    this.pingRoleName = pingRoleName || 'SSU Ping';
    this.now = now;
    this.quiet = quiet;
    this.state = this.load();
  }

  load() {
    const state = { polls: {} };
    const raw = this.filePath ? readJson(this.filePath, null) : null;
    if (!isRecord(raw) || !isRecord(raw.polls)) return state;

    const nowMs = this.now();
    for (const [pollId, entry] of Object.entries(raw.polls)) {
      if (!isRecord(entry)) continue;
      const required = Number(entry.required);
      if (
        !entry.id ||
        !entry.guildId ||
        !entry.channelId ||
        !entry.messageId ||
        !entry.hostId ||
        !Number.isInteger(required) ||
        required < MIN_ATTENDEES ||
        required > MAX_ATTENDEES
      ) {
        continue;
      }
      const status = entry.status === 'full' ? 'full' : 'open';
      const createdAt = Number.isFinite(entry.createdAt) ? entry.createdAt : nowMs;
      const fullAt = Number.isFinite(entry.fullAt) ? entry.fullAt : 0;
      // Closed polls are only kept for a while; open ones are never dropped.
      if (status === 'full' && nowMs - (fullAt || createdAt) > POLL_RETENTION_MS) continue;
      const attendees = Array.isArray(entry.attendees)
        ? [...new Set(entry.attendees.map((id) => String(id)).filter(Boolean))]
        : [];
      state.polls[String(entry.id || pollId)] = {
        id: String(entry.id || pollId),
        guildId: String(entry.guildId),
        channelId: String(entry.channelId),
        messageId: String(entry.messageId),
        hostId: String(entry.hostId),
        hostTag: String(entry.hostTag || ''),
        required,
        attendees,
        status,
        createdAt,
        fullAt,
        announcementMessageId: entry.announcementMessageId
          ? String(entry.announcementMessageId)
          : '',
        startMessageId: entry.startMessageId ? String(entry.startMessageId) : '',
      };
    }
    return state;
  }

  save() {
    if (!this.filePath) return;
    const nowMs = this.now();
    for (const [pollId, poll] of Object.entries(this.state.polls)) {
      if (poll.status === 'full' && nowMs - (poll.fullAt || poll.createdAt) > POLL_RETENTION_MS) {
        delete this.state.polls[pollId];
      }
    }
    writeJson(this.filePath, this.state);
  }

  getPoll(pollId) {
    return this.state.polls?.[String(pollId)] || null;
  }

  getOpenPoll(guildId) {
    const guild = String(guildId);
    return (
      Object.values(this.state.polls).find(
        (poll) => poll.guildId === guild && poll.status === 'open',
      ) || null
    );
  }

  resolvePingRole(guild) {
    const cache = guild?.roles?.cache;
    if (this.pingRoleId && cache?.get) {
      const byId = cache.get(String(this.pingRoleId));
      if (byId) return byId;
    }
    return ranks.findRoleByName(guild, this.pingRoleName);
  }

  async resolveChannelById(guild, channelId) {
    const id = String(channelId || '');
    if (!id) return null;
    const fromGuild = guild?.channels?.cache?.get?.(id);
    if (fromGuild) return fromGuild;
    const fromClient = this.client?.channels?.cache?.get?.(id);
    if (fromClient) return fromClient;
    if (typeof this.client?.channels?.fetch === 'function') {
      try {
        return await this.client.channels.fetch(id);
      } catch {
        return null;
      }
    }
    return null;
  }

  async createPoll(guild, host, required) {
    if (!guild || !host?.id) {
      return { ok: false, error: 'This command only works inside a server.' };
    }
    if (
      !Number.isInteger(required) ||
      required < MIN_ATTENDEES ||
      required > MAX_ATTENDEES
    ) {
      return {
        ok: false,
        error: `Choose a number of attendees between ${MIN_ATTENDEES} and ${MAX_ATTENDEES}.`,
      };
    }

    const existing = this.getOpenPoll(guild.id);
    if (existing) {
      return {
        ok: false,
        error: `An SSU poll is already open in <#${existing.channelId}>. Wait for it to fill before starting another one.`,
        poll: copyPoll(existing),
      };
    }

    const pollChannel = findLogChannel(guild, this.pollChannel);
    if (!pollChannel) {
      return {
        ok: false,
        error: `The ${logChannelLabel(this.pollChannel)} channel was not found. Check the channel name or set \`SSU_POLL_CHANNEL_ID\`.`,
      };
    }
    const startChannel = findLogChannel(guild, this.startChannel);
    if (!startChannel) {
      return {
        ok: false,
        error: `The ${logChannelLabel(this.startChannel)} channel was not found. Check the channel name or set \`SSU_START_CHANNEL_ID\`.`,
      };
    }
    const pingRole = this.resolvePingRole(guild);
    if (!pingRole) {
      return {
        ok: false,
        error: `The \`${this.pingRoleName}\` role was not found. Create it or set \`SSU_PING_ROLE_NAME\` / \`SSU_PING_ROLE_ID\`.`,
      };
    }

    const poll = {
      id: randomBytes(6).toString('hex'),
      guildId: String(guild.id),
      channelId: String(pollChannel.id),
      messageId: '',
      hostId: String(host.id),
      hostTag: String(host.tag || host.username || ''),
      required,
      attendees: [],
      status: 'open',
      createdAt: this.now(),
      fullAt: 0,
      announcementMessageId: '',
      startMessageId: '',
    };

    let message;
    try {
      message = await pollChannel.send(buildPollPayload(poll));
    } catch (error) {
      return {
        ok: false,
        error: `Could not post the session poll in ${logChannelLabel(this.pollChannel)}: ${truncateText(
          error?.message || 'unknown error',
          200,
        )}`,
      };
    }
    poll.messageId = String(message?.id || '');
    if (!poll.messageId) {
      return { ok: false, error: 'Discord did not return a message ID for the session poll.' };
    }

    this.state.polls[poll.id] = poll;
    this.save();
    return {
      ok: true,
      poll: copyPoll(poll),
      channel: pollChannel,
      message,
      startChannel,
      pingRole,
    };
  }

  async updatePollMessage(guild, poll, fallbackMessage = null) {
    const payload = buildPollPayload(poll);
    if (
      fallbackMessage &&
      String(fallbackMessage.id) === String(poll.messageId) &&
      typeof fallbackMessage.edit === 'function'
    ) {
      try {
        await fallbackMessage.edit(payload);
        return true;
      } catch (error) {
        if (!this.quiet) {
          console.warn(`Could not edit SSU poll via interaction: ${error.message || error}`);
        }
      }
    }
    try {
      const channel = await this.resolveChannelById(guild, poll.channelId);
      const message = await channel?.messages?.fetch?.(poll.messageId);
      if (!message) return false;
      await message.edit(payload);
      return true;
    } catch (error) {
      if (!this.quiet) {
        console.warn(`Could not edit SSU poll message: ${error.message || error}`);
      }
      return false;
    }
  }

  // Once the poll is full: ping attendees in the poll channel, then post the
  // start message in server-start-up pinging the SSU Ping role and attendees.
  async announceFull(guild, poll) {
    const warnings = [];

    const pollChannel =
      (await this.resolveChannelById(guild, poll.channelId)) ||
      findLogChannel(guild, this.pollChannel);
    if (!pollChannel) {
      warnings.push(`The poll channel <#${poll.channelId}> was not found, so attendees were not pinged there.`);
    } else {
      try {
        const message = await pollChannel.send(buildFullPingPayload(poll));
        poll.announcementMessageId = String(message?.id || '');
      } catch (error) {
        warnings.push(
          `Could not ping attendees in the poll channel: ${truncateText(
            error?.message || 'unknown error',
            200,
          )}`,
        );
      }
    }

    const startChannel = findLogChannel(guild, this.startChannel);
    if (!startChannel) {
      warnings.push(
        `The ${logChannelLabel(this.startChannel)} channel was not found, so the start message was not posted.`,
      );
      return warnings;
    }

    const role = this.resolvePingRole(guild);
    if (!role) {
      warnings.push(
        `The \`${this.pingRoleName}\` role was not found, so it was not pinged in ${logChannelLabel(
          this.startChannel,
        )}.`,
      );
    }

    try {
      const message = await startChannel.send(buildStartupPayload(poll, role));
      poll.startMessageId = String(message?.id || '');
    } catch (error) {
      warnings.push(
        `Could not post in ${logChannelLabel(this.startChannel)}: ${truncateText(
          error?.message || 'unknown error',
          200,
        )}`,
      );
    }

    return warnings;
  }

  async handleAttend({ guild, pollId, userId, message = null } = {}) {
    if (!guild || !userId) {
      return { ok: false, error: 'This button only works inside the server.' };
    }
    const poll = this.getPoll(pollId);
    if (!poll) {
      return { ok: false, error: 'This session poll is no longer available.' };
    }
    if (poll.status !== 'open') {
      return { ok: false, error: 'This session poll is already full.' };
    }

    const id = String(userId);
    const index = poll.attendees.indexOf(id);
    let attending;
    if (index >= 0) {
      poll.attendees.splice(index, 1);
      attending = false;
    } else {
      poll.attendees.push(id);
      attending = true;
    }

    let full = false;
    if (attending && poll.attendees.length >= poll.required) {
      poll.status = 'full';
      poll.fullAt = this.now();
      full = true;
    }
    // Save before announcing so a second click / restart sees the final state.
    this.save();

    const warnings = [];
    const edited = await this.updatePollMessage(guild, poll, message);
    if (!edited) {
      warnings.push('I could not update the poll message — it may have been deleted.');
    }

    if (full) {
      warnings.push(...(await this.announceFull(guild, poll)));
      this.save();
    }

    return {
      ok: true,
      poll: copyPoll(poll),
      attending,
      removed: !attending,
      full,
      edited,
      warnings,
    };
  }
}

function createSsuManager(options) {
  return new SsuManager(options);
}

module.exports = {
  SSU_ATTEND_PREFIX,
  MIN_ATTENDEES,
  MAX_ATTENDEES,
  POLL_RETENTION_MS,
  buildPollComponents,
  parseSsuCustomId,
  buildPollEmbed,
  buildPollPayload,
  buildFullPingPayload,
  buildStartupPayload,
  SsuManager,
  createSsuManager,
};
