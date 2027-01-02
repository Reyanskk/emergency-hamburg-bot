# 🚨 TRP | Texas Roleplay — Auto-Reaction Ping Bot & Web Panel

> **All slash commands and rank/staff features were removed.** The bot only runs **auto-reaction pings** and the **web panel**. Any leftover slash commands are cleared from Discord on startup.

A minimal Discord bot for the **TRP | Texas Roleplay** server:

- **Auto-reaction pings** — saying **kyro** (or pinging user `1412818956158242906`) makes the bot react with the **Kyro** emoji (`1588530179804897395`); saying **rey** (or pinging user `1559498225973465102`) reacts with the **Rey** emoji (`1588529775926841385`); saying **ted** (or pinging user `1576214254418137093`) reacts with the **ted** emoji (`1588538211918155819`). Keywords are whole-word and case-insensitive (so `storey` and `teddy` do not trigger); both `<@id>` and `<@!id>` mentions work, and every matching reaction is added once per message. More rules can be added from the web panel using a user ID or trigger word plus an emoji (ID, mention or name).
- **Web panel** — a password-protected page hosted by the bot process (e.g. on your free Wispbyte subdomain) to send messages or embeds as the bot to **any** channel in the server, and to manage auto-reaction rules, test messages, and view recent auto-reaction attempts. It only starts when `WEB_PORT` and `WEB_PASSWORD` are set.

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

## Web panel (website)

An **optional** mini website served by the same bot process. Open it in a browser, log in with the panel password, pick any text/announcement channel in the server and send a plain message or an embed as the bot.

- **Auto reactions section:** add custom rules (user ID or trigger word + emoji from the bot's app emojis), remove custom rules, **Check a message** to preview matching rules, and view **Recent auto-reactions** with any Discord error.
- Configured by `WEB_PORT`, `WEB_PASSWORD`, `WEB_HOST`, `WEB_ENABLED` (see table below). On Wispbyte, use the port from the server **Address** (e.g. `node.wispbyte.com:12345` → `WEB_PORT=12345`) and set a long `WEB_PASSWORD`.
- Login is rate-limited after 8 wrong attempts per 10 minutes; sessions last 12 hours.
- Sending is limited to 1 message per second and 20 per minute per login. Plain messages disable all mentions, except user mentions for auto-reaction rule users (so those pings work); role and `@everyone` mentions stay disabled.
- Only channels where the bot can **View Channel** and **Send Messages** are listed. The page is only reachable while the bot is running.

---

## Commands

No slash commands. The bot only runs **auto-reaction pings** and the **web panel**; leftover slash commands from older versions are cleared on startup.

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
   https://discord.com/oauth2/authorize?client_id=YOUR_APPLICATION_ID&permissions=85056&integration_type=0&scope=bot
   ```

   `85056` grants: View Channels, Send Messages, Embed Links, Read Message History, Add Reactions.
6. Put `DISCORD_TOKEN` and `GUILD_ID` into the bot's environment (`.env` locally, or **Startup** variables on Wispbyte), then start/restart the bot.

No role hierarchy is required for auto reactions or the web panel — only channel permissions for reading messages/reacting and sending panel messages.

---

## 2. First run in the server

1. Start the bot and check the console shows `Logged in as …`, `Cleared slash commands…` and `Web panel listening on …` (if configured).
2. Say **kyro** or ping `1412818956158242906` in a channel the bot can read → the bot adds the **Kyro** reaction. Repeat for **rey** / **ted**.
3. Open the web panel, log in with `WEB_PASSWORD`, send a test message, and add a test auto-reaction rule.

---

## Configuration

| Variable | Required | Description |
| --- | --- | --- |
| `DISCORD_TOKEN` | ✅ | Bot token from the Developer Portal |
| `GUILD_ID` | recommended | Server ID for the web panel channel list and clearing slash commands |
| `DATA_DIR` | optional | Folder for `data/autoreactions.json`; defaults to `./data` |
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
| `index.js` | Bot startup, auto-reaction message handler, slash-command cleanup, web panel startup |
| `config.js` | Environment config (token, guild, presence, auto-reaction rules, web panel) |
| `autoreact.js` | Auto-reaction rule matching, emoji resolution, activity log and `data/autoreactions.json` |
| `web.js` | Password-protected web panel server (send messages/embeds, auto-reaction API) |
| `public/` | Web panel HTML, CSS and JavaScript |
| `presence.js` | Bot status/activity payload builder |
| `store.js` | JSON file helpers |
| `tests/` | `node --test` unit tests for auto reactions, web panel, presence and config |
