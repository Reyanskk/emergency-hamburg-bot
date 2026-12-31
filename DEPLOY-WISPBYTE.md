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

1. The console should show `Logged in as <bot name>` and `Registered 9 slash commands in guild <GUILD_ID>`.
2. Run `/version` in the server — it should show **v1.1.1**.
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
- **`My role is not higher than ...` / `I cannot manage ... because my role is not above it`** — in **Server Settings → Roles**, drag the bot's **highest role** above every rank, division and infraction role. **Administrator does not bypass role hierarchy** — a bot can only add/remove roles below its highest role, even with Administrator. (Giving the bot a low role with Administrator is not enough; the bot's top role itself must be moved up.)
- **A command stays on “thinking…”** — the bot now stops any stalled Discord call after 15s and sends a timeout message at 30s instead of waiting forever. Check the Wispbyte console: it logs `[command] /name by user` and the exact error. If the console shows no `[command]` line at all, the bot is offline/not receiving interactions — restart it from the console.
- **`The role for ... was not found`** — create that rank/division role with the exact name from the README (emoji/punctuation ignored), or rename it in `config.js`, then run `/setup run` again. Infraction roles are created automatically by `/setup run` when the bot has Manage Roles.
- **Infraction role colour not red / not created** — make sure the bot's role is above the infraction roles and has **Manage Roles**, then run `/setup run` again.
- **`Could not post in #promotions` / `#infractions`** — create the channel with that name (or set `PROMOTIONS_CHANNEL_ID` / `INFRACTIONS_CHANNEL_ID`), and give the bot **View Channel**, **Send Messages** and **Embed Links** in it. The rank change itself still succeeds.
- **CPU high / slow restarts** — make sure the startup command only runs `npm ci` when `node_modules/discord.js` is missing (see step 5), not on every restart.
- **Two replies to a command** — an old copy of the bot is still running; stop/restart the server or kill the extra process.
- **Never commit `.env`** — `.gitignore` already excludes it; keep `DISCORD_TOKEN` in Wispbyte Startup variables only.
- **Wispbyte limits** — free servers are one per account; if the console is unreachable, open `https://wispbyte.com/client/servers/f2f89fd5/console` directly and use the **Restart** button.
