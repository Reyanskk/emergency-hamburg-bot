# Deploying the Emergency Hamburg Rank Bot on Wispbyte

> Free Wispbyte servers can only be started/restarted from the Wispbyte console UI. Open **Console** at `https://wispbyte.com/client/servers/f2f89fd5/console` and click **Restart** there after changing files, startup variables or the startup command. (The existing free server `f2f89fd5` is the one currently called “discord bot”; replacing what runs on it replaces whatever bot was there before. Free accounts can only have one server.)

## 1. Discord setup (once)

Follow **README.md → Discord Developer Portal setup**. Summary:

1. Create the application at <https://discord.com/developers/applications>.
2. **Bot → Reset Token** → copy it (this is `DISCORD_TOKEN`).
3. **Bot → Privileged Gateway Intents** → enable **Server Members Intent** (Message Content is not needed).
4. Copy the **Application ID** (`CLIENT_ID`) and your server's ID (`GUILD_ID`, via Discord Developer Mode).
5. Invite the bot using this URL with your Client ID filled in:

   ```
   https://discord.com/oauth2/authorize?client_id=YOUR_CLIENT_ID&permissions=268520448&integration_type=0&scope=bot%20applications.commands
   ```

6. In **Server Settings → Roles**, drag the bot's role **above all rank, division and infraction roles**, and make sure it has **Manage Roles**.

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
   | `HIGH_RANK_ROLE_NAME` | optional — defaults to `High Rank Team` |
   | `ADMIN_DIVISION_ROLE_NAME` | optional — defaults to `Administration Division` |
   | `MOD_DIVISION_ROLE_NAME` | optional — defaults to `Moderation Division` |
   | `MANAGER_ROLE_NAMES` | optional — comma-separated extra role names allowed to promote/demote/infract |
   | `PROMOTIONS_CHANNEL_ID` / `PROMOTIONS_CHANNEL_NAME` | optional — where `/promote` posts; defaults to the `#promotions` channel |
   | `INFRACTIONS_CHANNEL_ID` / `INFRACTIONS_CHANNEL_NAME` | optional — where `/demote` posts; defaults to the `#infractions` channel |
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
- Message limits: up to 2000 characters, embed title up to 256, about 1 message per second and 20 per minute per login. Mentions are disabled.
- Use a long password; there is no username. Login is rate-limited after 8 wrong attempts per 10 minutes.

## 5. Verify

1. The console should show `Logged in as <bot name>` and `Registered 9 slash commands in guild <GUILD_ID>`.
   If the web panel is configured, it should also show `Web panel listening on http://localhost:<WEB_PORT>`.
2. Run `/version` in the server — it should show **v1.2.1**.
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

## Troubleshooting

- **`DISCORD_TOKEN is missing`** — add `DISCORD_TOKEN` under Startup variables, then **Restart** from the console.
- **`Used disallowed intents`** — enable **Server Members Intent** in the Developer Portal → Bot, then **Restart**.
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
