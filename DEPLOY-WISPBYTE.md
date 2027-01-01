# Deploying the Emergency Hamburg Rank Bot on Wispbyte

> Free Wispbyte servers can only be started/restarted from the Wispbyte console UI. Open **Console** at `https://wispbyte.com/client/servers/f2f89fd5/console` and click **Restart** there after changing files, startup variables or the startup command. (The existing free server `f2f89fd5` is the one currently called “discord bot”; replacing what runs on it replaces whatever bot was there before. Free accounts can only have one server.)

## 1. Discord setup (once)

Follow **README.md → Discord Developer Portal setup**. Summary:

1. Create the application at <https://discord.com/developers/applications>.
2. **Bot → Reset Token** → copy it (this is `DISCORD_TOKEN`).
3. **Bot → Privileged Gateway Intents** → enable **Server Members Intent** and **Message Content Intent** (Message Content is required for staff application answers; without it the bot will not start).
4. Copy the **Application ID** (`CLIENT_ID`) and your server's ID (`GUILD_ID`, via Discord Developer Mode).
5. Invite the bot using this URL with your Client ID filled in:

   ```
   https://discord.com/oauth2/authorize?client_id=YOUR_CLIENT_ID&permissions=268520464&integration_type=0&scope=bot%20applications.commands
   ```

6. In **Server Settings → Roles**, drag the bot's role **above all rank, division and infraction roles**, and make sure it has **Manage Roles** and **Manage Channels** (needed to create/close staff application channels).

## 2. GitHub repository

The bot source lives at `https://github.com/Reyanskk/emergency-hamburg-bot` (branch `main`). It is public, so no GitHub token is needed on Wispbyte.

## 3. Wispbyte server setup

1. Open the server's **Console** at `https://wispbyte.com/client/servers/f2f89fd5/console`.
2. Go to **Startup / Server Configuration** and deploy from GitHub:
   - Repository: `https://github.com/Reyanskk/emergency-hamburg-bot.git`
   - Branch: `main`
   - Authentication: leave empty (public repo)
   - **Auto-update on startup:** ON
3. Click **Clone** (if the server already has old files, use the file manager / Git pull so the root contains `index.js`, `config.js`, `ranks.js`, `package.json`, `package-lock.json`).
4. Add these **Startup variables**:

   | Name | Value |
   | --- | --- |
   | `DISCORD_TOKEN` | the bot token from the Developer Portal (**secret** — never commit it) |
   | `CLIENT_ID` | your Application ID |
   | `GUILD_ID` | your Emergency Hamburg server ID |
   | `BOT_FETCH_ONLY` | optional — leave unset/`false` for normal operation; set `true` to disable all slash commands and bot features (commands are cleared on startup) |
   | `OWNERSHIP_ROLE_NAME` | optional — defaults to `Ownership` |
   | `HIGH_RANK_ROLE_NAME` | optional — defaults to `High Rank` |
   | `ADMIN_DIVISION_ROLE_NAME` | optional — defaults to `Administration Division` |
   | `MOD_DIVISION_ROLE_NAME` | optional — defaults to `Moderation Division` |
   | `MANAGER_ROLE_NAMES` | optional — comma-separated extra role names allowed to promote/demote/infract |
   | `PROMOTIONS_CHANNEL_ID` / `PROMOTIONS_CHANNEL_NAME` | optional — where `/promote` posts; defaults to the `#promotions` channel |
   | `INFRACTIONS_CHANNEL_ID` / `INFRACTIONS_CHANNEL_NAME` | optional — where `/demote` posts; defaults to the `#infractions` channel |
   | `BECOME_STAFF_CHANNEL_ID` / `BECOME_STAFF_CHANNEL_NAME` | optional — where `/apply setup` posts the Apply Now panel; defaults to `「📄」application` (`1581598511479128154`), with legacy `become-staff` / `staff-application` fallbacks |
   | `STAFF_APPLICATION_CHANNEL_ID` / `STAFF_APPLICATION_CHANNEL_NAME` | optional — where finished applications are posted; defaults to `⌈📋⌋-applications-submissions` (`1582010011134066768`), with legacy `staff-applications` / `application-submissions` fallbacks |
   | `STAFF_APPLICATION_CATEGORY_ID` | optional — category for private applicant channels; default is the panel channel's category |
   | `STAFF_TEAM_ROLE_ID` / `STAFF_TEAM_ROLE_NAME` | optional — staff role given on acceptance; default `Staff Team🛡️` (the live `Staff Team` role matches) |
   | `SUPPORT_TEAM_ROLE_ID` / `SUPPORT_TEAM_ROLE_NAME` | optional — support role given on acceptance; default `Support Team` (Trial Moderator + Moderation Division come from the rank chain) |
   | `STAFF_APPLICATION_TIMEOUT_MINUTES` | optional — inactivity timeout for abandoned applications; default `30` |
   | `BOT_STATUS` | optional — bot status: `online` (default), `idle`, `dnd`, `invisible` |
   | `BOT_ACTIVITY_TYPE` | optional — presence line type: `Watching` (default), `Playing`, `Listening`, `Competing`, `Streaming`, `Custom` |
   | `BOT_ACTIVITY_TEXT` | optional — presence line text; default `Emergency Hamburg \| /promote` |
   | `BOT_ACTIVITY_URL` | optional — Twitch/YouTube URL when `BOT_ACTIVITY_TYPE=Streaming` |
   | `RANK_PREFIX_ENABLED` | optional — set `false` to stop automatic `PREFIX | Name` nickname updates (default `true`); `/syncprefix` still works |
   | `SSU_POLL_CHANNEL_ID` / `SSU_POLL_CHANNEL_NAME` | optional — where `/ssu` posts Session Polls; defaults to `「📢」staff-sub-announcement` (`1581190046437081162`) |
   | `SSU_START_CHANNEL_ID` / `SSU_START_CHANNEL_NAME` | optional — where the start message posts when the poll fills; defaults to `「📈」server-start-up` (`1581699873588387901`) |
   | `SSU_PING_ROLE_ID` / `SSU_PING_ROLE_NAME` | optional — role pinged in the start message; defaults to `SSU Ping` (`1588507500834197617`) |
   | `SSU_HOST_ROLE_NAMES` | optional — comma-separated extra role names allowed to host `/ssu` |
   | `WEB_PORT` | optional — port for the web panel. Copy the number after `:` in the server's **Address** (e.g. `node.wispbyte.com:12345` → `12345`) |
   | `WEB_PASSWORD` | optional — a long secret password for the web panel (**secret**). The panel starts only when **both** `WEB_PORT` and `WEB_PASSWORD` are set |
   | `WEB_HOST` | optional — defaults to `0.0.0.0` (leave it alone on Wispbyte) |
   | `WEB_ENABLED` | optional — set `false` to turn the web panel off without removing the other two variables |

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

## 3b. Staff applications (one-time setup)

1. In the Discord Developer Portal → **Bot → Privileged Gateway Intents**, enable **Message Content Intent** and save. (Server Members Intent should already be on.)
2. **Restart** the Wispbyte server from **Console** so it pulls the latest `main`, and check the log shows `Logged in as …`.
3. In Discord, run **`/apply setup`** (you need **Manage Server** or be the server owner). The bot posts the **🚨 Staff Applications Are Open!** panel with a **🚀 Apply Now** button in `「📄」application`.
4. Test: click **Apply Now** → a private `staff-app-…` channel opens under **📋 Applications** → answer questions 1, 2, pick hours in question 3's dropdown, finish 4–10 → the application appears in `⌈📋⌋-applications-submissions` with **✅ Accept** / **❌ Deny** buttons, and the private channel closes after a few seconds.
5. As Ownership, click **✅ Accept** on a test application → the applicant is given **Staff Team**, **Support Team**, **Trial Moderator** and **Moderation Division**, the buttons disappear and the post gains a “✅ Accepted by …” Review field. Click **❌ Deny** on another test application → enter an optional reason in the pop-up → the post shows “❌ Denied by …” and the applicant receives a DM with the denial and reason.
6. Use **`/apply cancel`** in an open application to cancel it.

Notes:
- Applicant channels are private to the applicant and the bot, even if other roles can view the `🪖・Become-Staff!` category.
- The bot needs **Manage Channels** (it already has Administrator on this server), and must be able to send messages in `「📄」application` and post embeds in `⌈📋⌋-applications-submissions`.
- Open applications are stored in `data/applications.json`; abandoned applications expire after 30 minutes of inactivity. There is no application cooldown.

## 4. Web panel on Wispbyte (optional)

The bot can also serve a small **password-protected website** that lets you send messages or embeds as the bot to any channel in the server.

1. **Find the port:** on the server's main page, look at **Address** (for example `node.wispbyte.com:12345`). The number after `:` is the port Wispbyte exposes for your server.
2. **Set variables** under **Startup**:
   - `WEB_PORT` = that port number (e.g. `12345`)
   - `WEB_PASSWORD` = a long random password (treat it like a secret; anyone with it can post as the bot in every channel the bot can post in)
   - Leave `WEB_HOST` unset (defaults to `0.0.0.0`).
3. **Restart** the server from **Console**. The log should now also show:
   `Web panel listening on http://localhost:<WEB_PORT>`
   (it prints `localhost` in the log, but it is listening on all interfaces for the host proxy).
4. **Open the panel:**
   - Go to the Wispbyte **Subdomains** page (beta) and create a free subdomain for this server pointing at the server/port above, **or** open the server's **Address** directly.
   - Open the `https://…` URL in a browser, log in with `WEB_PASSWORD`, choose a channel, write the message, and click **Send message**. The result shows a link to the message in Discord.
5. **Optional:** if you do not want the panel, remove `WEB_PORT` and `WEB_PASSWORD` (or set `WEB_ENABLED=false`) and **Restart**; the bot behaves exactly as before.

**Notes:**

- The page is only reachable while the bot is running. On Wispbyte **free** servers, the server must be running through the Wispbyte console; if it stops, the panel goes down with it.
- The panel lists only **text/announcement** channels where the bot has **View Channel** and **Send Messages**. If a channel is missing from the dropdown, check the bot's permissions there (the bot has Administrator on this server, so all text channels should appear).
- Message limits: up to 2000 characters, embed title up to 256, about 1 message per second and 20 per minute per login. Mentions of users with an auto-reaction rule are allowed; all other mentions stay disabled.
- **Auto reactions section:** fill a user ID (numeric or `<@id>`) and an emoji (numeric ID, `<:name:id>`, or the emoji name), optionally a name/trigger word, and click **Add rule**. Pinging that user — or saying the trigger name in chat — makes the bot react. **Check a message** previews matching rules, and **Recent auto-reactions** shows the last attempts with any Discord error. Custom rules are saved in `data/autoreactions.json` and can be removed in the panel; built-in rules are listed but not removable.
- Use a long password; there is no username. Login is rate-limited after 8 wrong attempts per 10 minutes.

## 5. Verify

1. The console should show `Logged in as <bot name>`, `Bot presence: online — Watching Emergency Hamburg | /promote` (or your custom presence) and `Registered 12 slash commands in guild <GUILD_ID>`.
   If the web panel is configured, it should also show `Web panel listening on http://localhost:<WEB_PORT>`.
2. Run `/version` in the server — it should show **v1.16.1** (with `BOT_FETCH_ONLY` unset or `false`; in fetch-only mode slash commands are cleared).
3. Run `/setup run` (Manage Server). It should report:
   - rank roles linked (nothing created for ranks/divisions),
   - the six infraction roles **Warning 1, Warning 2, Warning 3, Strike 1, Strike 2, Strike 3** linked/created in red (`#DC2626`).
4. Run `/setup status` — every rank, division and infraction role should show ✅, both log channels (`/promote` → `#promotions`, `/demote` → `#infractions`) should show ✅, and there should be no warnings about **Manage Roles** or your bot role position.
5. Run `/setup sync` so existing rank holders get their matching division role.
6. Run `/ranks` to review the full chain and infraction ladder.
7. Test in a channel:
   - `/promote user:@someone reason:test` → one rank up, division role matches, and a **Promotion** embed is posted in **`#promotions`** (the private reply tells you if the channel is missing).
   - `/demote user:@someone reason:test` → one rank down, division role swaps/clears when crossing tiers, and a **Demotion** embed is posted in **`#infractions`**.
   - `/infract user:@someone reason:test` → `Warning 1`; repeat to step through `Warning 2 → Warning 3 → Strike 1 → Strike 2 → Strike 3`; check each role is red and the previous infraction role is removed. `/infract` only replies privately — it does **not** post in `#promotions` or `#infractions`.
   - `/rank user:@someone` → shows current rank, division role, next promotion/demotion and infraction.
8. Rank prefixes: run **`/syncprefix`** (Manage Server) → ranked members get `PREFIX | Name` nicknames (`HOS | Name`, `SSV | Name`, `SV | Name`, `MOD | Name`, `HADM | Name`, `TMOD | Name`, etc.), and stale prefixes are removed from members without a rank. `/promote`, `/demote` and accepting an application update the nickname automatically. If some members are skipped, the summary explains why (server owner, role above the bot, or missing **Manage Nicknames**).
9. Server Start Ups: as staff, run **`/ssu users:2`** → a **🟢 Session Poll** appears in `「📢」staff-sub-announcement` with you as **Session Host** and an **Attend** button. Click **Attend** (the counter shows `1 / 2`; click again to remove your vote), then have a second staff member click **Attend** to fill the poll → the button disables, the poll channel pings both attendees to join in-game, and `「📈」server-start-up` gets a message pinging **only the SSU Ping role** (no attendee pings or attendee count there). A second `/ssu` is refused while one poll is still open.
10. Auto reactions: sending a message that says **kyro** (or pings user `1412818956158242906`) → the bot reacts with the **Kyro** emoji; **rey** (or ping `1559498225973465102`) → **Rey** emoji; **ted** (or ping `1576214254418137093`) → **ted** emoji. Keywords are whole-word and case-insensitive (so `storey` and `teddy` do not trigger); both `<@id>` and `<@!id>` mentions work, and multiple matches in one message add each reaction once. Bot messages and DMs are ignored.
11. Web panel auto reactions: open the web panel → **Auto reactions** → fill a user ID (numeric or `<@id>`), pick one of the bot's app emojis from the searchable list, and optionally a trigger word → **Add rule**. Use **Check a message** with a sentence pinging that user (`<@USER_ID>`) or saying the trigger word; it should show the matching rule and emoji. Then send that message in Discord or from the panel → the user is pinged, the bot reacts, and **Recent auto-reactions** shows the attempt. Remove the rule in the panel and confirm it no longer reacts (persisted in `data/autoreactions.json` across restarts).

## Troubleshooting

- **`DISCORD_TOKEN is missing`** — add `DISCORD_TOKEN` under Startup variables, then **Restart** from the console.
- **`Used disallowed intents`** / **`enable "Message Content Intent"`** — enable **Server Members Intent** and **Message Content Intent** in the Developer Portal → Bot → Privileged Gateway Intents, then **Restart**.
- **`Staff applications channel was not found`** — make sure `⌈📋⌋-applications-submissions` (`1582010011134066768`) exists (legacy fallbacks: `staff-applications`, `application-submissions`), or set `STAFF_APPLICATION_CHANNEL_ID` to its channel ID, and make sure the bot can see it.
- **`I could not find #application`** — make sure `「📄」application` (`1581598511479128154`) exists (legacy fallbacks: `become-staff`, `staff-application`), or set `BECOME_STAFF_CHANNEL_ID`, and make sure the bot can send messages there.
- **Apply button does nothing / bot does not read answers** — **Message Content Intent** is off in the Developer Portal, or the bot was not restarted after enabling it. Check the console for `Used disallowed intents`.
- **`I could not DM <user>` after denying** — the applicant has DMs closed or shares no server with the bot. The denial is still recorded on the application post and saved; contact them manually.
- **Accept/Deny says “Only Ownership…”** — the reviewer needs to be the server owner, have **Manage Server**, hold an Ownership rank (`Owner`, `Co Owner`, `Owner’s Assistant`), or hold the **Ownership** role (run `/setup run` first so the bot knows those roles).
- **Old applications have no Accept/Deny buttons** — buttons were added in v1.4.0; applications posted before the update are not tracked and must be handled manually.
- **Nicknames not updating / `/syncprefix` says `I need Manage Nicknames`** — give the bot role **Manage Nicknames** (or Administrator) and move its role above the ranked members' highest roles. The server owner can never be renamed by a bot, and members whose top role is at or above the bot's role are skipped.
- **`/ssu` says a channel or the `SSU Ping` role was not found** — check that `「📢」staff-sub-announcement`, `「📈」server-start-up` and the `SSU Ping` role exist, or set `SSU_POLL_CHANNEL_ID`, `SSU_START_CHANNEL_ID` and `SSU_PING_ROLE_ID` under Startup variables. The bot also needs **Send Messages** and **Embed Links** in both channels, and permission to mention the `SSU Ping` role (**Mention Everyone** or make the role mentionable; the bot has Administrator).
- **`/ssu` says only staff can host** — hosts need a staff rank, the **Staff Team** role, or **Manage Server / Manage Messages / Manage Roles**; extra roles can be added in `SSU_HOST_ROLE_NAMES`.
- **`/ssu` says an SSU poll is already open** — finish or wait for the open poll in `staff-sub-announcement` to fill; only one open poll is allowed at a time.
- **`GUILD_ID ... is not one of the bot’s servers`** — invite the bot to the server first (step 1), or fix `GUILD_ID`.
- **Slash commands missing** — wait a few seconds and check the console for `Registered … slash commands`; guild commands register on startup.
- **`I need Manage Roles`** — give the bot role **Manage Roles** (re-open the invite link to update permissions).
- **`My role is not higher than ...`** — in **Server Settings → Roles**, drag the bot's role above every rank, division and infraction role.
- **`The role for ... was not found`** — create that rank/division role with the exact name from the README (emoji/punctuation ignored), or rename it in `config.js`, then run `/setup run` again. Infraction roles are created automatically by `/setup run` when the bot has Manage Roles.
- **Infraction role colour not red / not created** — make sure the bot's role is above the infraction roles and has **Manage Roles**, then run `/setup run` again.
- **`Could not post in #promotions` / `#infractions`** — create the channel with that name (or set `PROMOTIONS_CHANNEL_ID` / `INFRACTIONS_CHANNEL_ID`), and give the bot **View Channel**, **Send Messages** and **Embed Links** in it. The rank change itself still succeeds.
- **Web panel: log says `Web panel: WEB_PASSWORD is missing`** — add `WEB_PASSWORD` under Startup variables and **Restart** from the console. Without it the panel stays off on purpose.
- **Web panel: log says `Web panel: WEB_PORT is missing`** — add `WEB_PORT` (the port from the server's **Address**) and **Restart**.
- **Web panel: `Could not start web panel ... EADDRINUSE`** — another process (or an old copy of the bot) is using that port. Stop the old process / **Restart** the server, and make sure `WEB_PORT` matches the port from the **Address** exactly.
- **Web panel: page does not open** — the bot must be running and the console must show `Web panel listening on …`. Open the URL you created on the Wispbyte **Subdomains** page (or the server Address) with `http://`/`https://` as provided; if the server was just restarted, wait a few seconds. Free servers cannot be reached when they are offline.
- **Web panel: `Could not reach the bot` in the browser** — the server is stopped or restarting; check the console and click **Restart** if needed.
- **Web panel: channel missing from the dropdown** — the bot needs **View Channel** and **Send Messages** in that channel; run `/setup status` or check channel permissions. Threads, voice channels and categories are not listed.
- **Web panel: login works, then asks to log in again** — open the panel over the `https://` subdomain (not a mix of http/https); make sure cookies are allowed for that site.
- **CPU high / slow restarts** — make sure the startup command only runs `npm ci` when `node_modules/discord.js` is missing (see step 5), not on every restart.
- **Two replies to a command** — an old copy of the bot is still running; stop/restart the server or kill the extra process.
- **Never commit `.env`** — `.gitignore` already excludes it; keep `DISCORD_TOKEN` in Wispbyte Startup variables only.
- **Wispbyte limits** — free servers are one per account; if the console is unreachable, open `https://wispbyte.com/client/servers/f2f89fd5/console` directly and use the **Restart** button.
