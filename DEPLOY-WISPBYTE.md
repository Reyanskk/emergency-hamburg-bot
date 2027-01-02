# Deploying the TRP Auto-Reaction, AI & Web Panel Bot on Wispbyte

> Free Wispbyte servers can only be started/restarted from the Wispbyte console UI. Open **Console** at `https://wispbyte.com/client/servers/f2f89fd5/console` and click **Restart** there after changing files, startup variables or the startup command.

This bot runs **auto-reaction pings**, the **Gemini `/ai` + `!ai` assistant**, the **staff `/infract` command**, and the **web panel**. Old slash commands are cleared on startup and replaced with `/ai` and `/infract`.

## 1. Discord setup (once)

Follow **README.md → Discord Developer Portal setup**. Summary:

1. Create the application at <https://discord.com/developers/applications>.
2. **Bot → Reset Token** → copy it (this is `DISCORD_TOKEN`).
3. **Bot → Privileged Gateway Intents** → enable **Message Content Intent** (required for keyword auto-reactions; without it the bot will not start).
4. Copy the **Application ID** and your server's ID (`GUILD_ID`, via Discord Developer Mode).
5. Invite the bot using this URL with your Application ID filled in:

   ```
   https://discord.com/oauth2/authorize?client_id=YOUR_APPLICATION_ID&permissions=268520512&integration_type=0&scope=bot%20applications.commands
   ```

   `268520512` grants: View Channels, Send Messages, Embed Links, Read Message History, Add Reactions, and Manage Roles (needed for `/infract`). The `applications.commands` scope is needed for `/ai` and `/infract`. If you keep the old invite, make sure the bot's role has **Manage Roles** and sits above the `Warning 1 … Strike 3` roles.

No role hierarchy is needed for auto reactions, the AI command, or the web panel. Make sure the bot can view and react in the channels where pings happen, can read messages in channels where `!ai` is used, and can send messages/embeds in the channels you use from the web panel.

## 2. GitHub repository

The bot source lives at `https://github.com/Reyanskk/emergency-hamburg-bot` (branch `main`). It is public, so no GitHub token is needed on Wispbyte.

## 3. Wispbyte server setup

1. Open the server's **Console** at `https://wispbyte.com/client/servers/f2f89fd5/console`.
2. Go to **Startup / Server Configuration** and deploy from GitHub:
   - Repository: `https://github.com/Reyanskk/emergency-hamburg-bot.git`
   - Branch: `main`
   - Authentication: leave empty (public repo)
   - **Auto-update on startup:** ON
3. Click **Clone** (if the server already has old files, use the file manager / Git pull so the root contains `index.js`, `config.js`, `package.json`, `package-lock.json`).
4. Add these **Startup variables**:

   | Name | Value |
   | --- | --- |
   | `DISCORD_TOKEN` | the bot token from the Developer Portal (**secret** — never commit it) |
   | `GUILD_ID` | your server ID |
   | `DATA_DIR` | optional — folder for `autoreactions.json`; defaults to `./data` |
   | `GEMINI_API_KEY` | optional — Gemini API key from <https://aistudio.google.com/apikey> (**secret**). Enables `/ai` and `!ai`; without it `/ai` is not registered |
   | `GEMINI_MODEL` | optional — default Gemini model for `/ai` and `!ai`; default `gemini-3.5-flash-lite`. You can change the model live from the web panel (**AI model** section) — the saved choice in `data/settings.json` overrides this until changed again |
   | `INFRACTION_ROLE_IDS` | optional — six comma-separated role IDs (Warning 1, Warning 2, Warning 3, Strike 1, Strike 2, Strike 3). Roles are auto-detected by name if empty |
   | `INFRACT_MANAGER_ROLES` | optional — extra comma-separated role names allowed to run `/infract` |
   | `AUTO_REACT_ENABLED` | optional — set `false` to turn off automatic reactions (default `true`) |
   | `BOT_STATUS` | optional — bot status: `online` (default), `idle`, `dnd`, `invisible` |
   | `BOT_ACTIVITY_TYPE` | optional — presence line type: `Watching` (default), `Playing`, `Listening`, `Competing`, `Streaming`, `Custom` |
   | `BOT_ACTIVITY_TEXT` | optional — presence line text; default `TRP \| Texas Roleplay` |
   | `BOT_ACTIVITY_URL` | optional — Twitch/YouTube URL when `BOT_ACTIVITY_TYPE=Streaming` |
   | `WEB_PORT` | optional — port for the web panel. Copy the number after `:` in the server's **Address** (e.g. `node.wispbyte.com:12345` → `12345`) |
   | `WEB_PASSWORD` | optional — a long secret password for the web panel (**secret**). The panel starts only when **both** `WEB_PORT` and `WEB_PASSWORD` are set |
   | `WEB_HOST` | optional — defaults to `0.0.0.0` (leave it alone on Wispbyte) |
   | `WEB_ENABLED` | optional — set `false` to turn the web panel off without removing the other two variables |

   Old rank/staff variables (`OWNERSHIP_ROLE_NAME`, `PROMOTIONS_CHANNEL_ID`, `STAFF_APPLICATION_*`, `SSU_*`, `RANK_PREFIX_ENABLED`, `BOT_FETCH_ONLY`, etc.) are no longer used and can be removed.

   **Optional AI FAQ:** open the **File Manager** and create `data/server-faq.md` (copy the contents of `server-faq.example.md` from the repo and edit it). Add your real rules summary, application steps, appeal process, SSU info, staff LOA rules, etc., then **Restart**. The console shows `Server FAQ loaded for AI answers (data/server-faq.md).` when it is picked up. Leave it out and the AI still knows channel names/topics; use `<#channel-id>` mentions in the file (type `\#channel-name` in Discord to copy one).

5. Set the **Startup command**:

   ```bash
   [ -d node_modules/discord.js ] || npm ci --omit=dev; node index.js
   ```

   If you turn **Auto-update on startup** off, use:

   ```bash
   git pull --ff-only && ([ -d node_modules/discord.js ] || npm ci --omit=dev) && node index.js
   ```

   This only runs `npm ci` on the first start (or after a dependency change), not on every restart.

6. Go back to **Console** and click **Restart** (free servers cannot be restarted from anywhere else).

## 4. Verify

1. The console should show `Logged in as <bot name>`, `Bot presence: …`, `AI command /ai enabled (model: …)` (when `GEMINI_API_KEY` is set), `Server FAQ loaded for AI answers` (when `data/server-faq.md` exists), `Registered 1 slash command(s) in guild …` and (if configured) `Web panel listening on http://localhost:<WEB_PORT>`.
2. In Discord, run `/ai prompt:where is the rules channel?` and type `!ai where is the rules channel?` in a channel the bot can read. Both should be visible to everyone, point to the right channel with a clickable `<#…>` mention, remember follow-up questions (per user and channel, for 2 hours), and tailor answers to the member's roles (a staff member and a regular member should get different directions for staff-related questions). Reply to any message with just `!ai` and the bot should answer that message; reply `!ai` to the bot’s answer to continue the chat.
3. In Discord, saying **kyro** (or pinging `1412818956158242906`) makes the bot react with the **Kyro** emoji; **rey** / **ted** behave the same. Keywords are whole-word and case-insensitive; bot messages and DMs are ignored.
4. Web panel: open the subdomain/address, log in with `WEB_PASSWORD`, choose a channel, send a message/embed, and confirm it appears in Discord.
5. Web panel auto reactions: open **Auto reactions**, add a rule with a user ID (or trigger word) and a bot app emoji, use **Check a message**, send that message in Discord or from the panel, and confirm the reaction + **Recent auto-reactions** entry. Remove the rule and confirm it stops reacting.
6. Web panel AI model: open **AI model**, pick a model from the list (or type a model ID) and click **Save model**. The current model line updates immediately, `/ai` + `!ai` use it without a restart, and the choice is stored in `data/settings.json` so it stays after the next restart.
7. Slash commands from older versions should be gone from Discord after the restart; only `/ai` and `/infract` remain. Run `/infract user:@someone` on a test member: the bot should give the next red infraction role (`Warning 1` first) in a private reply, and the console should show `Infraction roles: Warning 1 (=Warning 1), …` at startup. Optional: set `INFRACTION_ROLE_IDS` if your infraction roles have custom names, and `INFRACT_MANAGER_ROLES` for extra roles allowed to infract.

## Troubleshooting

- **`DISCORD_TOKEN is missing`** — add `DISCORD_TOKEN` under Startup variables, then **Restart** from the console.
- **`Used disallowed intents`** / **`enable "Message Content Intent"`** — enable **Message Content Intent** in the Developer Portal → Bot → Privileged Gateway Intents, then **Restart**.
- **Auto reactions do nothing** — make sure `AUTO_REACT_ENABLED` is not `false`, the bot can **View Channel**, **Read Message History** and **Add Reactions** in that channel, and **Message Content Intent** is enabled.
- **`/ai` does not appear** — add `GEMINI_API_KEY` under Startup variables, **Restart**, and check the console for `AI command /ai enabled`. Also make sure the bot was invited with the `applications.commands` scope (re-invite with the URL in section 1 if needed).
- **Replying `!ai` to a message says it could not read the message** — the bot needs **Read Message History** in that channel to fetch the replied-to message.
- **AI mentions a channel a member cannot see** — the channel list is filtered per member using their Discord permissions; if a channel should be visible, check its View Channel permissions (or the member's roles) in Discord.
- **AI answers like the member is staff (or not staff)** — answers are tailored using the member's role names and whether they can view restricted staff channels. Make sure the member's staff role is actually assigned and that staff roles can view the staff channels; `!ai` looks up the member from the server if needed. No extra Discord intent is needed — the bot looks up the member from the server when not cached.
- **AI does not know a rule / application step / appeal process** — add it to `data/server-faq.md` (see `server-faq.example.md`), then **Restart** and check the console for `Server FAQ loaded for AI answers`.
- **`!ai` does nothing** — check `GEMINI_API_KEY`, **Message Content Intent**, and that the bot can **View Channel** + **Read Message History** in that channel. `!ai` must be at the start of the message (for example `!ai where do I apply?`).
- **AI errors like `Gemini API key was rejected` / `quota exceeded`** — check the key at <https://aistudio.google.com/apikey>, your Gemini quota/plan, or change the model in the web panel (**AI model**) / via `GEMINI_MODEL`.
- **Web panel: log says `Web panel: WEB_PASSWORD is missing`** — add `WEB_PASSWORD` under Startup variables and **Restart** from the console. Without it the panel stays off on purpose.
- **Web panel: log says `Web panel: WEB_PORT is missing`** — add `WEB_PORT` (the port from the server's **Address**) and **Restart**.
- **Web panel: `Could not start web panel ... EADDRINUSE`** — another process (or an old copy of the bot) is using that port. Stop the old process / **Restart** the server, and make sure `WEB_PORT` matches the port from the **Address** exactly.
- **Web panel: page does not open** — the bot must be running and the console must show `Web panel listening on …`. Open the URL you created on the Wispbyte **Subdomains** page (or the server Address) with `http://`/`https://` as provided; if the server was just restarted, wait a few seconds. Free servers cannot be reached when they are offline.
- **Web panel: channel missing from the dropdown** — the bot needs **View Channel** and **Send Messages** in that channel; threads, voice channels and categories are not listed.
- **Web panel: login works, then asks to log in again** — open the panel over the `https://` subdomain (not a mix of http/https); make sure cookies are allowed for that site.
- **Two replies/messages from the bot** — an old copy of the bot is still running; stop/restart the server or kill the extra process.
- **Never commit `.env`** — `.gitignore` already excludes it; keep `DISCORD_TOKEN`, `GEMINI_API_KEY` and `WEB_PASSWORD` in Wispbyte Startup variables only.
- **Wispbyte limits** — free servers are one per account; if the console is unreachable, open `https://wispbyte.com/client/servers/f2f89fd5/console` directly and use the **Restart** button.
