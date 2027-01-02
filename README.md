# 🚨 TRP | Texas Roleplay — Auto-Reaction Ping Bot & Web Panel

> **Rank/staff features were removed except `/infract`.** The bot runs **auto-reaction pings**, the **Gemini `/ai` + `!ai` assistant**, the **staff infraction command `/infract`**, and the **web panel**. Old leftover slash commands are cleared on startup and replaced with `/ai` and `/infract`.

A minimal Discord bot for the **TRP | Texas Roleplay** server:

- **Staff infractions — `/infract user [type] [reason]`** — gives the member the next infraction role in the ladder **Warning 1 → Warning 2 → Warning 3 → Strike 1 → Strike 2 → Strike 3** (all red), or the chosen `type`. Each member keeps exactly one infraction role; the previous one is swapped for the next. Replies privately to the staff member and never changes rank/division roles. It finds the server's infraction roles by name automatically (including variants like `Warn 1`, `W1`, `Strike-2`), or by explicit IDs via `INFRACTION_ROLE_IDS`.
- **AI assistant — `/ai prompt:<question>` and `!ai <question>`** — ask Gemini (default `gemini-3.5-flash-lite`). It knows the server's categories and channels (names, types, topics, `<#id>` mentions) and points members to the right channel. Both forms share a short per-user/per-channel conversation memory (last 8 exchanges, cleared after 2 hours of inactivity). Answers are visible to everyone in the channel.
- **Auto-reaction pings** — saying **kyro** (or pinging user `1412818956158242906`) makes the bot react with the **Kyro** emoji (`1588530179804897395`); saying **rey** (or pinging user `1559498225973465102`) reacts with the **Rey** emoji (`1588529775926841385`); saying **ted** (or pinging user `1576214254418137093`) reacts with the **ted** emoji (`1588538211918155819`). Keywords are whole-word and case-insensitive (so `storey` and `teddy` do not trigger); both `<@id>` and `<@!id>` mentions work, and every matching reaction is added once per message. More rules can be added from the web panel using a user ID or trigger word plus an emoji (ID, mention or name).
- **Web panel** — a password-protected page hosted by the bot process (e.g. on your free Wispbyte subdomain) to send messages or embeds as the bot to **any** channel in the server, and to manage auto-reaction rules, test messages, view recent auto-reaction attempts, and **change the Gemini model** used by `/ai` and `!ai`. It only starts when `WEB_PORT` and `WEB_PASSWORD` are set.

If you are deploying fresh, see **[DEPLOY-WISPBYTE.md](DEPLOY-WISPBYTE.md)**.

---

## Auto-reaction pings

- Rules match when a configured user is mentioned (`<@id>` / `<@!id>`) or when a trigger keyword appears as a whole word (case-insensitive).
- Each matching rule adds its bot application emoji as a reaction once per message.
- Custom rules are saved in `data/autoreactions.json` and can be added/removed in the web panel.
- Built-in rules are listed in the panel but cannot be removed.
- Turn all automatic reactions off with `AUTO_REACT_ENABLED=false`.

**Required intents:** **Message Content Intent** (Bot → Privileged Gateway Intents). Without it the bot fails to start with a message telling you to enable it.

---

## AI commands (`/ai` and `!ai`)

- **`/ai prompt:<question>`** — slash command; replies publicly in the channel so everyone can see it.
- **`!ai <question>`** — same thing as a text command in any channel the bot can read. Sends a normal channel reply visible to everyone.
- **Reply with `!ai`:** replying to someone’s message with just `!ai` uses that message as the prompt (e.g. reply `!ai` to “where do I apply?” and the bot answers it). Reply `!ai <extra instruction>` to combine the quoted message with an instruction like “explain this simply”. Replying to the bot’s own answer with `!ai` continues the conversation from that answer. Only the immediate replied-to message is used; messages with only an embed use the embed’s title/description/fields, and messages with no readable text get a short usage hint.
- The bot builds a live channel list from the server (categories, channel names, types, topics, `<#id>` mentions) and gives it to Gemini, so questions like “where do I apply?” or “where do I report someone?” get pointed at the right channel with a clickable mention.
- **Permission-filtered:** the channel list is filtered to channels the asking member can actually **View Channel** in, so regular members never get staff-only channels leaked and staff members can still ask about staff channels.
- **Knows server members:** Kyro, Rey and Ted (the auto-reaction targets) are always included, and “who is <name>?” / “<@mention>” questions look up the matching server member by name or ID with their display name, username and top roles — so “who is Kyro?” answers with his name, and it works for any member, for everyone asking. Answers to “who is …?” / “who am I?” give just the person’s name and their single top meaningful role (e.g. “Kyro is the Founder.”), never the full role list (junk roles like “.” are skipped), and invented user mentions/IDs are stripped from replies. Team/role tags in display names (`CFD | Ted`, `FND | Kyro`, `SV | …`) work too, answered directly from Discord data so no model can loop on a wrong template: “what is SV?” → “SV stands for Supervisor.”, “who has CFD?” → “Members with CFD: Ted.”, “who is ted?” → “Ted is the Co Founder.”, “who am I?” → your name and top role.
- **Knows the current channel:** the channel where the question is asked (including threads) is included in the prompt, so “which channel are we in?” answers with that channel’s mention.
- **Role-aware answers:** the member's role names (highest first, @everyone excluded) and whether they can see restricted/staff channels are included in the prompt. Gemini is told to tailor answers to the member's role — e.g. point staff to staff channels they can see, and point regular members to applications/support/general channels instead. Role names are passed as data only (instructions inside role names are ignored). For `!ai`, the member is looked up from the guild cache/API if not attached to the message.
- **FAQ / server facts:** add a `data/server-faq.md` file (copy `server-faq.example.md` and edit it) with your rules summary, application steps, appeal process, SSU info, etc. The bot loads it at startup and gives it to Gemini, so questions like “what is rule 4?” or “how do I appeal?” can be answered with your real process. Loaded at startup and capped at ~6000 characters; restart after editing. Without the file, only channels and topics are used.
- **Identity:** the assistant calls itself **Bo** ("I'm Bo, the server's assistant").
- **Short answers:** replies default to one short sentence — often just the channel mention (e.g. `<#rules>`), or even less — unless you ask for more detail or a follow-up needs it.
- **Chat memory:** follow-up messages keep context per user and per channel (last 8 exchanges). Memory is kept in RAM for 2 hours after the last message and resets on bot restart.
- Answers longer than 2000 characters are split across multiple messages. Mentions in AI output are disabled so it cannot ping roles or `@everyone`.
- **Setup:** set `GEMINI_API_KEY` (from <https://aistudio.google.com/apikey>) in `.env` or Wispbyte Startup variables, then restart. Without a key, `/ai` is not registered and `!ai` replies that AI is not configured. Optional: `GEMINI_MODEL` (default `gemini-3.5-flash-lite`). You can also switch models live from the web panel (**AI model** section); the saved choice overrides `GEMINI_MODEL` until changed again.
- **Errors:** invalid key, quota/rate limits, safety blocks, timeouts and empty responses are reported with short friendly messages.

---

## Web panel (website)

An **optional** mini website served by the same bot process. Open it in a browser, log in with the panel password, pick any text/announcement channel in the server and send a plain message or an embed as the bot.

- **AI model section:** pick an available Gemini model from the live model list (or type a model ID), then **Save model**. The change applies immediately to `/ai` and `!ai`, and is saved in `data/settings.json` (overrides `GEMINI_MODEL`) so it survives restarts.
- **Auto reactions section:** add custom rules (user ID or trigger word + emoji from the bot's app emojis), remove custom rules, **Check a message** to preview matching rules, and view **Recent auto-reactions** with any Discord error.
- Configured by `WEB_PORT`, `WEB_PASSWORD`, `WEB_HOST`, `WEB_ENABLED` (see table below). On Wispbyte, use the port from the server **Address** (e.g. `node.wispbyte.com:12345` → `WEB_PORT=12345`) and set a long `WEB_PASSWORD`.
- Login is rate-limited after 8 wrong attempts per 10 minutes; sessions last 12 hours.
- Sending is limited to 1 message per second and 20 per minute per login. Plain messages disable all mentions, except user mentions for auto-reaction rule users (so those pings work); role and `@everyone` mentions stay disabled.
- Only channels where the bot can **View Channel** and **Send Messages** are listed. The page is only reachable while the bot is running.

---

## Staff infractions (`/infract`)

The old rank/promotion system is gone, but the infraction ladder is back as its own command.

| Step | Role | Colour |
| --- | --- | --- |
| 1 | Warning 1 | `#DC2626` (red) |
| 2 | Warning 2 | `#DC2626` (red) |
| 3 | Warning 3 | `#DC2626` (red) |
| 4 | Strike 1 | `#DC2626` (red) |
| 5 | Strike 2 | `#DC2626` (red) |
| 6 | Strike 3 | `#DC2626` (red) |

- **`/infract user:<member> [type] [reason]`** — applies the **next** infraction in the ladder by default, or the selected `type` (e.g. `Strike 2`). A member keeps exactly **one** infraction role; any other ladder role they hold is removed. Strike 3 is the top — running `/infract` without `type` on a member who already has Strike 3 tells you they are maxed out. Picking an earlier `type` explicitly lowers/replaces the current one.
- The reply is **private** to the staff member who ran it (and the reason is written to the Discord audit log). `/infract` does **not** post in `#infractions` or change any rank/division role.
- **Role matching:** the six roles are discovered from the server automatically. Matching ignores case, spaces, emoji and punctuation, and accepts short forms: `Warning 1` / `Warn 1` / `W1`, `Strike 2` / `Strike-2` / `ST 2` / `S2`, and so on. Existing red `Warning 1 … Strike 3` roles work with no setup. If your roles are named differently, set **`INFRACTION_ROLE_IDS`** to six comma-separated role IDs in ladder order (Warning 1, Warning 2, Warning 3, Strike 1, Strike 2, Strike 3) — IDs win over names.
- **Who can use it:** the server owner, anyone with **Manage Roles**, or members holding an **Ownership** / **High Rank** role (`Founder`, `Co Founder`, `Ownership Team`, `Owner`, `Co Owner`, `Owner's Assistant`, `High Rank`, `Head Of Staff`, `Manager`, `Senior Supervisor`, `Supervisor`). Add extra allowed role names with **`INFRACT_MANAGER_ROLES`** (comma-separated).
- **Hierarchy rules:** the staff member must outrank the target and the infraction role, and the bot must have **Manage Roles** with its top role above the target and above every infraction role. The bot cannot infract itself, the server owner, or a member ranked at or above the bot. If the bot's role is too low, move its bot role (e.g. `TRP | Bots`) above the `Warning 1 … Strike 3` roles in **Server Settings → Roles**.
- The console prints which infraction roles were detected at startup, for example `Infraction roles: Warning 1 (=Warning 1), …` or lists any missing ones.

---

## Commands

| Command | Description |
| --- | --- |
| `/infract user:<member> [type] [reason]` | Give the next infraction role (or the chosen type); private reply to staff |
| `/ai prompt:<question>` | Ask Gemini; knows the server's channels; public reply visible to everyone |
| `!ai <question>` | Same as `/ai` as a text command; public channel reply |
| Reply to a message with `!ai` | Answers the replied-to message; reply to the bot's answer to continue the chat |

No other slash commands exist. Leftover commands from older versions are cleared on startup. `/infract` is always registered; without `GEMINI_API_KEY`, `/ai` is not registered and `!ai` says the AI is not configured.

---

## 1. Discord Developer Portal setup (once)

1. Open <https://discord.com/developers/applications> → **New Application**.
2. **Bot** tab:
   - Click **Reset Token** → copy the token. That is your `DISCORD_TOKEN`. Keep it secret; resetting it invalidates the old one.
   - Under **Privileged Gateway Intents**, enable **Message Content Intent**.
3. **OAuth2 → General** → copy the **Application ID** (needed for the invite link).
4. Get your **Server ID** (for `GUILD_ID`): in Discord, **Settings → Advanced → Developer Mode** ON, then right-click the server → **Copy Server ID**.
5. Invite the bot with this URL (replace `YOUR_APPLICATION_ID`):

   ```
   https://discord.com/oauth2/authorize?client_id=YOUR_APPLICATION_ID&permissions=268520512&integration_type=0&scope=bot%20applications.commands
   ```

   `268520512` grants: View Channels, Send Messages, Embed Links, Read Message History, Add Reactions, and Manage Roles (needed for `/infract`). If you use the old `85056` invite link, `/infract` still works in the server when the bot's role already has **Manage Roles**.
6. Put `DISCORD_TOKEN` and `GUILD_ID` into the bot's environment (`.env` locally, or **Startup** variables on Wispbyte), then start/restart the bot.

No role hierarchy is required for auto reactions or the web panel — only channel permissions for reading messages/reacting and sending panel messages. For `/infract`, the bot needs **Manage Roles** and its bot role must sit above the `Warning 1 … Strike 3` roles and above the members it infracts.

---

## 2. First run in the server

1. Start the bot and check the console shows `Logged in as …`, `AI command /ai enabled …`, `Registered 1 slash command(s)…` and `Web panel listening on …` (if configured).
2. Run `/ai prompt:where is the rules channel?` and `!ai where is the rules channel?` — both should answer with clickable channel mentions and remember follow-up questions.
3. Say **kyro** or ping `1412818956158242906` in a channel the bot can read → the bot adds the **Kyro** reaction. Repeat for **rey** / **ted**.
4. Open the web panel, log in with `WEB_PASSWORD`, send a test message, and add a test auto-reaction rule.

---

## Configuration

| Variable | Required | Description |
| --- | --- | --- |
| `DISCORD_TOKEN` | ✅ | Bot token from the Developer Portal |
| `GUILD_ID` | recommended | Server ID for the web panel channel list and clearing slash commands |
| `DATA_DIR` | optional | Folder for `data/autoreactions.json`; defaults to `./data` |
| `GEMINI_API_KEY` | optional | Gemini API key (from <https://aistudio.google.com/apikey>); enables `/ai` and `!ai`. `GOOGLE_API_KEY` also works as a fallback |
| `GEMINI_MODEL` | optional | Default Gemini model for `/ai` and `!ai`; default `gemini-3.5-flash-lite`. Can be overridden live from the web panel (**AI model** section, saved in `data/settings.json`) |
| `INFRACTION_ROLE_IDS` | optional | Six comma-separated role IDs in ladder order (Warning 1, Warning 2, Warning 3, Strike 1, Strike 2, Strike 3). Overrides name matching for `/infract`; roles are auto-detected by name when empty |
| `INFRACT_MANAGER_ROLES` | optional | Extra comma-separated role names (besides Founder/Co Founder/Ownership/High Rank/Manage Roles) allowed to run `/infract` |
| `AUTO_REACT_ENABLED` | optional | Set `false` to turn off automatic reactions for the configured ping targets and keywords (default `true`) |
| `BOT_STATUS` | optional | Bot status: `online` (default), `idle`, `dnd`, `invisible` |
| `BOT_ACTIVITY_TYPE` | optional | Presence line type: `Watching` (default), `Playing`, `Listening`, `Competing`, `Streaming` (needs `BOT_ACTIVITY_URL`), `Custom` |
| `BOT_ACTIVITY_TEXT` | optional | Text shown in the presence line; default `TRP \| Texas Roleplay` (also accepts `BOT_ACTIVITY_NAME`) |
| `BOT_ACTIVITY_URL` | optional | Twitch/YouTube URL used when `BOT_ACTIVITY_TYPE=Streaming`; without it Streaming falls back to Playing |
| `WEB_PORT` | optional | Port for the web panel (e.g. the port from Wispbyte's server Address). Falls back to `PORT` / `SERVER_PORT`. Panel starts only if a port **and** password are set |
| `WEB_PASSWORD` | optional | Password to log in to the web panel. Required for the panel to start |
| `WEB_HOST` | optional | Bind address for the web panel; default `0.0.0.0` |
| `WEB_ENABLED` | optional | Set `false` to turn the web panel off even when port and password are set (default: on when a port is set) |

Copy `.env.example` to `.env` for local use.

## Run locally

```bash
npm install
npm start
```

## Tests

```bash
npm test
```

## Files

| File | Purpose |
| --- | --- |
| `index.js` | Bot startup, `/ai` + `/infract` command registration, `!ai` + auto-reaction message handlers, web panel startup |
| `config.js` | Environment config (token, guild, presence, auto-reaction rules, Gemini, web panel, infractions) |
| `gemini.js` | Gemini API client (generateContent, live model switching, model listing, errors, response parsing) |
| `ai-commands.js` | `/ai` slash command, `!ai` text command, permission-filtered channel context, member role profile, FAQ prompt, chat memory |
| `infractions.js` | `/infract` command, infraction ladder, flexible role matching (`INFRACTION_ROLE_IDS`), permission and hierarchy checks |
| `server-faq.example.md` | Template for `data/server-faq.md` (server FAQ / facts for the AI) |
| `autoreact.js` | Auto-reaction rule matching, emoji resolution, activity log and `data/autoreactions.json` |
| `web.js` | Password-protected web panel server (send messages/embeds, auto-reaction API, AI model settings API) |
| `public/` | Web panel HTML, CSS and JavaScript |
| `presence.js` | Bot status/activity payload builder |
| `store.js` | JSON file helpers (auto-reaction rules, `data/settings.json`) |
| `tests/` | `node --test` unit tests for auto reactions, web panel, presence, Gemini client, AI commands, infractions and config |
