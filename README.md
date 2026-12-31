# 🚨 Emergency Hamburg — Rank Chain Bot

A Discord bot for the **Emergency Hamburg** server that runs the staff rank chain:

- `/promote` and `/demote` move a member one step along the chain and automatically give the matching **division role**. `/promote` posts a public log in **`#promotions`**; `/demote` posts in **`#infractions`**.
- `/infract` applies the red infraction roles: **Warning 1 → Warning 2 → Warning 3 → Strike 1 → Strike 2 → Strike 3**. It replies privately and does **not** post in any channel.
- `/setup run` links the **existing** rank and division roles (nothing is created for them) and creates or recolours any missing infraction roles in the same red.
- `/rank`, `/ranks`, `/help`, `/ping`, `/version`.

The rank roles and division roles are already in the server — the bot only links to them. If you are deploying fresh, see **[DEPLOY-WISPBYTE.md](DEPLOY-WISPBYTE.md)**.

---

## Rank chain

Listed from **highest to lowest** (defined in `config.js`):

| Tier | Ranks | Division role |
| --- | --- | --- |
| 👑 Ownership Team | `Owner ♛ ♛` → `Co - Owner ♛` → `Owner’s Assistant ♛ ♛` | none |
| 🏆 High Rank Team | `Executive Director 🛡️` → `Director 🛡️` → `Deputy Director 🛡️` → `Chief Operating Officer 🛡️` → `Operations Manager 🛡️` → `Community Manager 🛡️` → `General Manager 🛡️` → `Manager 🛡️` → `Assistant Manager 🛡️` → `Supervisor 🛡️` → `Assistant Supervisor 🛡️` | **High Rank Team** |
| ⚜️ Administration Division | `Head Administrator 🛡️` → `Lead Administrator 🛡️` → `Administrator 🛡️` → `Junior Administrator 🛡️` | **Administration Division** |
| 🛡️ Moderation Division | `Head Moderator 🛡️` → `Lead Moderator 🛡️` → `Senior Moderator 🛡️` → `Junior Moderator 🛡️` → `Trial Moderator 🛡️` | **Moderation Division** |

Every member keeps exactly **one** rank role and the matching team/division role:

- `/promote` moves one rank **up** (toward Owner). A member with no rank starts at the lowest rank, `Trial Moderator 🛡️`.
- `/demote` moves one rank **down**. Demoting below `Trial Moderator 🛡️` removes the rank and division role.
- Crossing tiers swaps the division role automatically (e.g. `Head Moderator 🛡️` → `Junior Administrator 🛡️` swaps **Moderation Division** for **Administration Division**).
- Ownership Team ranks have no division role; moving in or out of Ownership adds/removes the division role.
- Stale extra rank roles on a member are cleaned up on the next promote/demote.

**Role matching:** case, spaces, punctuation and emoji are ignored, so `Co - Owner ♛` matches an existing `Co-Owner ♛`, `Owner’s Assistant ♛ ♛` matches `Owner's Assistant`, and `Executive Director 🛡️` matches `Executive Director`. Exact-name matches are preferred. Role names can be overridden in `config.js`, and the three division role names can be changed with environment variables.

---

## Infractions

| # | Role | Colour |
| --- | --- | --- |
| 1 | Warning 1 | `#DC2626` (red) |
| 2 | Warning 2 | `#DC2626` (red) |
| 3 | Warning 3 | `#DC2626` (red) |
| 4 | Strike 1 | `#DC2626` (red) |
| 5 | Strike 2 | `#DC2626` (red) |
| 6 | Strike 3 | `#DC2626` (red) |

- `/infract user [type] [reason]` gives the **next** infraction in the ladder by default, or the chosen `type` (e.g. `Strike 2`).
- A member keeps exactly **one** infraction role; the previous one is swapped for the next. Strike 3 is the highest — the bot tells you when a member is already there.
- Infractions are **separate** from the promotion chain: they never change a rank or division role.
- `/setup run` **creates** any missing `Warning 1 … Strike 3` roles in red and recolours existing ones to the same red. The bot's role must be above the infraction roles.
- `/setup status` shows which infraction roles are ready and whether each is red.
- `/rank user` shows the member's current infraction.
- `/infract` does **not** post to `#infractions` or `#promotions` — the reply is private to the staff member who ran it.

---

## Log channels

| Command | Public post | Channel |
| --- | --- | --- |
| `/promote` | Promotion embed (previous rank, new rank, division, reason, who promoted) | `#promotions` |
| `/demote` | Demotion / rank-removed embed (previous rank, new rank, division, reason, who demoted) | `#infractions` |
| `/infract` | none — private reply only | — |

- Channels are found by name with `#`, case, emoji and punctuation ignored, so `#promotions` and `#infractions` work out of the box.
- Override with `PROMOTIONS_CHANNEL_ID` / `INFRACTIONS_CHANNEL_ID` (IDs win), or `PROMOTIONS_CHANNEL_NAME` / `INFRACTIONS_CHANNEL_NAME`.
- The bot needs **View Channel**, **Send Messages** and **Embed Links** in both channels. If a channel is missing, the command still works and the private reply tells you the log could not be posted; `/setup status` also lists both log channels.
- The public post pings only the promoted/demoted member.

---

## Commands

| Command | What it does | Who can use it |
| --- | --- | --- |
| `/promote user [reason]` | Move a member one rank up + sync division role; posts in `#promotions` | See *Access* below |
| `/demote user [reason]` | Move a member one rank down + sync division role; posts in `#infractions` | See *Access* below |
| `/infract user [type] [reason]` | Give the next (or chosen) infraction role; private reply only | See *Access* below |
| `/rank [user]` | Show a member's rank, division role, next steps and infraction | Everyone |
| `/ranks` | Show the full rank chain and infraction ladder | Everyone |
| `/setup run` | Link existing rank/division roles; create/recolour infraction roles | **Manage Server** or server owner |
| `/setup status` | Check every role, bot permission and role position | **Manage Server** or server owner |
| `/setup sync` | Give all existing rank holders their matching division role (does not change rank roles) | **Manage Server** or server owner |
| `/help`, `/ping`, `/version` | Help, latency, version/uptime | Everyone |

### Access rules for `/promote`, `/demote`, `/infract`

- Server owner, members with **Manage Roles**, members with an **Ownership Team** rank, members with the **High Rank Team** role, and any role listed in `MANAGER_ROLE_NAMES`.
- You must outrank the target (your highest role must be higher than theirs) and you cannot grant a role at or above your own highest role.
- **Ownership Team** rank changes are reserved for the server owner.
- You cannot promote/demote/infract yourself, the bot, or the server owner.
- The bot itself needs **Manage Roles**, and its **highest role** must sit **above every rank, division and infraction role** it has to add or remove. **Administrator does not bypass role hierarchy** — a low role with Administrator still cannot manage higher roles; drag the bot's highest role above `Owner ♛` (top of the staff list).

---

## 1. Discord Developer Portal setup (once)

1. Open <https://discord.com/developers/applications> → **New Application** → name it `Emergency Hamburg`.
2. **Bot** tab:
   - Click **Reset Token** → copy the token. That is your `DISCORD_TOKEN`. Keep it secret; resetting it invalidates the old one.
   - Under **Privileged Gateway Intents**, enable **Server Members Intent**. (`Message Content Intent` is **not** needed.)
3. **OAuth2 → General**:
   - Copy the **Client ID** → this is `CLIENT_ID`.
   - Copy the **Application ID** too if asked; it is the same value.
4. Get your **Server ID** (for `GUILD_ID`): in Discord, **Settings → Advanced → Developer Mode** ON, then right-click the Emergency Hamburg server → **Copy Server ID**.
5. Invite the bot with this URL (replace `YOUR_CLIENT_ID`):

   ```
   https://discord.com/oauth2/authorize?client_id=YOUR_CLIENT_ID&permissions=268520448&integration_type=0&scope=bot%20applications.commands
   ```

   `268520448` grants: View Channels, Send Messages, Embed Links, Read Message History and **Manage Roles**.
6. In the server: **Server Settings → Roles** → drag the bot's role **above** every rank role, division role and infraction role. Keep **Manage Roles** checked for the bot role.
7. Put the `DISCORD_TOKEN`, `CLIENT_ID` and `GUILD_ID` values into the bot's environment (`.env` locally, or **Startup** variables on Wispbyte), then start/restart the bot.

When the bot starts it registers its slash commands in `GUILD_ID` (or in every server it is in if `GUILD_ID` is not set).

---

## 2. First run in the server

1. Run `/setup run` — links existing rank and division roles, creates any missing infraction roles in red, recolours existing infraction roles red. Nothing is created for rank or division roles.
2. Run `/setup status` — confirm every rank, division and infraction role shows ready and there are no warnings about permission or role position.
3. Run `/setup sync` — gives current rank holders their matching division role (rank roles are untouched).
4. Run `/ranks` to review the chain and infraction ladder.
5. Test `/promote user:@someone`, `/demote user:@someone` and `/infract user:@someone reason:test`.

If a rank or division role is missing, `/setup run` lists it. Create it in **Server Settings → Roles** with the name from the rank chain above (emoji punctuation ignored), then run `/setup run` again. If a role is intentionally named differently, change its name in `config.js`.

---

## Configuration

| Variable | Required | Description |
| --- | --- | --- |
| `DISCORD_TOKEN` | ✅ | Bot token from the Developer Portal |
| `CLIENT_ID` | recommended | Application ID (warns if it does not match the logged-in bot) |
| `GUILD_ID` | recommended | Server where slash commands are registered (instant); otherwise every server the bot is in |
| `HIGH_RANK_ROLE_NAME` | optional | Division role name for High Rank Team (default `High Rank Team`) |
| `ADMIN_DIVISION_ROLE_NAME` | optional | Division role name for Administration (default `Administration Division`) |
| `MOD_DIVISION_ROLE_NAME` | optional | Division role name for Moderation (default `Moderation Division`) |
| `MANAGER_ROLE_NAMES` | optional | Comma-separated extra role names allowed to use `/promote`, `/demote`, `/infract` |
| `PROMOTIONS_CHANNEL_ID` | optional | Channel ID for `/promote` logs (wins over the name) |
| `PROMOTIONS_CHANNEL_NAME` | optional | Name for the `/promote` log channel; default `promotions` (`#promotions`) |
| `INFRACTIONS_CHANNEL_ID` | optional | Channel ID for `/demote` logs (wins over the name) |
| `INFRACTIONS_CHANNEL_NAME` | optional | Name for the `/demote` log channel; default `infractions` (`#infractions`) |
| `DATA_DIR` | optional | Folder for `data/roles.json` (linked role IDs); defaults to `./data` |

Copy `.env.example` to `.env` for local use.

## Run locally

```bash
npm install
cp .env.example .env   # fill in DISCORD_TOKEN, CLIENT_ID, GUILD_ID
npm start
```

Tests:

```bash
npm test
```

## Files

| File | Purpose |
| --- | --- |
| `index.js` | Discord client, slash commands, `/promote`, `/demote`, `/infract`, `/setup`, log posts, embeds |
| `config.js` | Rank chain, tiers/division roles, infraction ladder, log channels, colour palette |
| `ranks.js` | Role matching, `resolveGuildState`, `computeRankChange`, `computeInfractionChange`, division sync |
| `channels.js` | Log channel lookup by ID or name (`#promotions`, `#infractions`) |
| `store.js` | JSON persistence for `data/roles.json` |
| `tests/ranks.test.js`, `tests/channels.test.js` | Rank/division/infraction and log-channel unit tests (`node --test`) |
| `DEPLOY-WISPBYTE.md` | Hosting on the free Wispbyte server |
