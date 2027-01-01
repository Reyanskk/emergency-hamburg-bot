# 🚨 Emergency Hamburg — Rank Chain Bot

> **Fetch-only mode is optional now (off by default).** Set `BOT_FETCH_ONLY=true` to temporarily disable all slash commands and bot features (promote/demote/infract, setup, applications, SSU, prefixes, auto reactions, web panel) and clear existing slash commands; keep it `false` for normal operation.

A Discord bot for the **Emergency Hamburg** server that runs the staff rank chain:

- `/promote` and `/demote` move a member one step along the chain and automatically give the matching **division role**. `/promote` posts a public log in **`#promotions`**; `/demote` posts in **`#infractions`**.
- `/infract` applies the red infraction roles: **Warning 1 → Warning 2 → Warning 3 → Strike 1 → Strike 2 → Strike 3**. It replies privately and does **not** post in any channel.
- `/setup run` links the **existing** rank and division roles (nothing is created for them) and creates or recolours any missing infraction roles in the same red.
- `/rank`, `/ranks`, `/help`, `/ping`, `/version`.
- **Staff applications** — `/apply setup` posts an **Apply Now** panel in `#application` (`「📄」application`). Clicking it opens a private channel under the **📋 Applications** category where the bot asks 10 questions one at a time; the finished application is posted to `⌈📋⌋-applications-submissions` for Ownership. `/apply cancel` cancels an open application.
- **Auto reactions** — saying **kyro** (or pinging user `1412818956158242906`) makes the bot react with the **Kyro** emoji (`1588530179804897395`); saying **rey** (or pinging user `1559498225973465102`) reacts with the **Rey** emoji (`1588529775926841385`); saying **ted** (or pinging user `1576214254418137093`) reacts with the **ted** emoji (`1588538211918155819`). Keywords are whole-word and case-insensitive (so `storey` and `teddy` do not trigger); both `<@id>` and `<@!id>` mentions work, and every matching reaction is added once per message. More rules can be added from the web panel using a user ID or trigger name plus an emoji (ID, mention or name) — see *Web panel* below.
- **Optional web panel** — a small password-protected page hosted by the bot process (e.g. on your free Wispbyte subdomain) to send messages or embeds as the bot to **any** channel in the server. It only starts when `WEB_PORT` and `WEB_PASSWORD` are set.

The rank roles and division roles are already in the server — the bot only links to them. If you are deploying fresh, see **[DEPLOY-WISPBYTE.md](DEPLOY-WISPBYTE.md)**.

---

## Rank chain

Listed from **highest to lowest** (defined in `config.js`):

| Tier | Ranks | Division role |
| --- | --- | --- |
| 👑 Ownership Team | `Owner` → `Co Owner` → `Owner’s Assistant` | **Ownership** |
| 🏆 High Rank Team | `Head Of Staff` → `Manager` → `Senior Supervisor` → `Supervisor` | **High Rank** |
| ⚜️ Administration Division | `Head Administrator` → `Lead Administrator` → `Administrator` → `Junior Administrator` | **Administration Division** |
| 🛡️ Moderation Division | `Head Moderator` → `Lead Moderator` → `Moderator` → `Junior Moderator` → `Trial Moderator` | **Moderation Division** |

Every member keeps exactly **one** rank role and the matching team/division role:

- `/promote` moves one rank **up** (toward Owner). A member with no rank starts at the lowest rank, `Trial Moderator`.
- `/demote` moves one rank **down**. Demoting below `Trial Moderator` removes the rank and division role.
- Crossing tiers swaps the team/division role automatically (e.g. `Head Moderator` → `Junior Administrator` swaps **Moderation Division** for **Administration Division**).
- Ownership Team ranks carry the **Ownership** role; moving in or out of Ownership adds/removes it.
- Stale extra rank roles on a member are cleaned up on the next promote/demote.

**Role matching:** case, spaces, punctuation and emoji are ignored, so the server's actual roles (`Founder`, `Co Founder`, `Owner`, `Co Owner`, `Owner’s Assistant`, `Head Of Staff`, `Senior Supervisor`, `Moderator`, …) are matched even if their casing or emoji changes. Exact-name matches are preferred. Role names are defined in `config.js`; the four team/division role names can be overridden with environment variables (`OWNERSHIP_ROLE_NAME`, `HIGH_RANK_ROLE_NAME`, `ADMIN_DIVISION_ROLE_NAME`, `MOD_DIVISION_ROLE_NAME`).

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
- The public post pings the promoted/demoted member: the mention is in the message text (Discord does not notify mentions placed only inside an embed), while all other user, role and `@everyone` mentions stay disabled.

---

## Staff applications

1. A staff/admin runs **`/apply setup`** (needs **Manage Server** or server owner). The bot posts the **🚨 Staff Applications Are Open!** panel with a **🚀 Apply Now** button in `#application` (`「📄」application`).
2. A member clicks **Apply Now**. The bot opens a **private channel** under the **📋 Applications** category — only the applicant and the bot can see it — and asks the questions **one at a time**.
3. Questions (answers by message, except question 3 which uses a dropdown):

   | # | Question |
   | --- | --- |
   | 1 | How old are you? / What's your Roblox username? / What's your Discord username/display? |
   | 2 | What do FRP, VDM, and RDM mean to you? |
   | 3 | How many hours a week can you be active? *(dropdown: Less than 5 hours a week · 5-8 Hours a week · 9-12 Hours a week · 13+ Hours a week)* |
   | 4 | What would you do if two people were arguing? |
   | 5 | What is your timezone? |
   | 6 | Why do you want to become a Staff member? |
   | 7 | What makes you suitable for this position? |
   | 8 | Do you have any previous staff experience? |
   | 9 | What would you do if you made a mistake as a staff member? |
   | 10 | How would you describe your leadership skills? |

4. When question 10 is answered, the bot posts the full application (applicant mention, tag, user ID, timestamp, all 10 answers) in **`⌈📋⌋-applications-submissions`** (`#applications-submissions`) for Ownership, confirms in the private channel, and deletes the channel a few seconds later.
5. Each application post has **✅ Accept** and **❌ Deny** buttons for Ownership:
   - Only the server owner, members with **Manage Server**, or members holding an **Ownership** rank or role can use them.
   - **Accept** gives the applicant the **Staff Team** role, the **Support Team** role, the lowest rank **Trial Moderator**, and the **Moderation Division** role (roles they already have are skipped), then removes the buttons and adds a `Review` field (“✅ Accepted by @reviewer”) to the post. No DM is sent on accept. If one of those roles is missing, the applicant left the server, or Discord rejects the role update, the acceptance is **not** recorded and the reviewer sees why — fix it and click Accept again.
   - **Deny** opens a pop-up asking for an optional reason (up to 500 characters), then removes the buttons, adds “❌ Denied by @reviewer — Reason” to the post, and **DMs the applicant** with the denial and reason. If the applicant has DMs closed, the denial is still recorded and the reviewer is told the DM failed.
   - A decision is final and saved in `data/applications.json`; a second click says it was already accepted/denied.

Rules:

- Only the applicant's own messages in their private channel are accepted as answers. Each text answer must be non-empty and ≤ 1000 characters.
- **One open application at a time** per member. Clicking Apply while one is open points to the existing channel.
- **No cooldown** — members can apply again right away after submitting.
- **30 minutes of inactivity** expires an abandoned application and closes its channel (change with `STAFF_APPLICATION_TIMEOUT_MINUTES`). Expired/cancelled applications do **not** count as submitted.
- **`/apply cancel`** cancels your own open application and deletes its channel.
- Review decisions are stored for 30 days in `data/applications.json` (pending applications are kept until reviewed).
- If the applications-submissions channel is missing or posting fails, the answers stay saved and the applicant is told to send any message in the channel to retry.
- The bot needs **Manage Channels** to create/delete applicant channels and **View Channel / Send Messages / Embed Links** in `#applications-submissions`. `#application` must allow the bot to send messages; `@everyone` does not need Send Messages there (the panel is bot-posted).

**Required intent:** the bot reads answer messages, so **Message Content Intent** must be enabled in the Discord Developer Portal (Bot → Privileged Gateway Intents). Without it the bot fails to start with a message telling you to enable it.

**Channels:** `「📄」application` (panel, default ID `1581598511479128154`; legacy names `become-staff` / `staff-application` still work as fallbacks), `⌈📋⌋-applications-submissions` (final posts, default ID `1582010011134066768`; legacy `staff-applications` / `application-submissions` still work), and the parent category for applicant channels (default: the category of the panel channel, **📋 Applications**). Override with `BECOME_STAFF_CHANNEL_ID`, `STAFF_APPLICATION_CHANNEL_ID` and `STAFF_APPLICATION_CATEGORY_ID`. Open applications are saved in `data/applications.json`, prefixes in `data/names.json`, and SSU polls in `data/ssu.json`.

---

## Rank prefixes (`PREFIX | Name`)

Every rank in the hierarchy gets a short nickname prefix:

| Rank role | Prefix | Rank role | Prefix |
| --- | --- | --- | --- |
| `Founder` | `FND` | `Manager` | `MGR` |
| `Co Founder` | `CFD` | `Senior Supervisor` | `SSV` |
| `Owner` | `OWN` | `Supervisor` | `SV` |
| `Co Owner` | `CO` | `Head Administrator` | `HADM` |
| `Owner’s Assistant` | `OA` | `Lead Administrator` | `LADM` |
| `Head Of Staff` | `HOS` | `Administrator` | `ADM` |
| | | `Junior Administrator` | `JADM` |
| | | `Head Moderator` | `HMOD` |
| | | `Lead Moderator` | `LMOD` |
| | | `Moderator` | `MOD` |
| | | `Junior Moderator` | `JMOD` |
| | | `Trial Moderator` | `TMOD` |

- Nicknames become `PREFIX | BaseName` (e.g. `HADM | John`, `SV | Alice`). The prefix comes from the member's **highest** rank role; division roles, `Staff Team`, `Support Team` and infractions add no prefix.
- No rank → any prefix is removed and the member's base name is restored. `Founder` / `Co Founder` are recognized for prefixes even though they are not part of the `/promote` chain.
- Base names are stored in `data/names.json`, so promoting/demoting never stacks prefixes. If a member renames themselves, the new name becomes the base; if they use an existing `PREFIX | Name`, the part after `|` is used.
- Updated automatically on **Accept**, every **`/promote`** / **`/demote`**, manual rank-role changes and self renames. **`/syncprefix`** backfills everyone (or one member with the optional `user` option).
- Skips bots, the server owner, and members whose top role is at/above the bot's role; those are listed in the `/syncprefix` summary. Discord nicknames max out at 32 characters, so long base names are truncated. Needs **Manage Nicknames** (already covered by Administrator).
- Turn automatic updates off with `RANK_PREFIX_ENABLED=false`; `/syncprefix` still works manually.

---

## Server Start Ups (`/ssu`)

- **`/ssu users:<1-50>`** opens a **🟢 Session Poll** in `「📢」staff-sub-announcement` and makes the member who ran it the **Session Host**. Only one open poll is allowed at a time.
- The poll shows the host, an attendee counter (`0 / N`), status and an **✅ Attend** button. Staff click it to vote; clicking again removes their vote while the poll is still open.
- When the required number of attendees is reached:
  - the poll is marked **Full**, the button is disabled, and a message in `staff-sub-announcement` **pings everyone who voted** telling them to join Emergency Hamburg in-game;
  - a start message is posted in `「📈」server-start-up` that **pings only the `SSU Ping` role** and prompts everyone to join in-game (attendees are not pinged again there, and the start message shows only the host and status — no attendee count).
- **Who can host:** any rank in the hierarchy, members with the **Staff Team** role, members with **Manage Server / Manage Messages / Manage Roles**, or roles listed in `SSU_HOST_ROLE_NAMES`.
- Polls are saved in `data/ssu.json`, so open polls keep working after a restart; full polls are kept for 30 days. `/ssu` refuses to start if the poll channel, start channel or ping role is missing.
- Channels and role are found by name (emoji/punctuation ignored) or by ID: `SSU_POLL_CHANNEL_ID` / `SSU_POLL_CHANNEL_NAME`, `SSU_START_CHANNEL_ID` / `SSU_START_CHANNEL_NAME`, `SSU_PING_ROLE_ID` / `SSU_PING_ROLE_NAME`.

---

## Web panel (send messages from a browser)

An **optional** mini website served by the same bot process. Open it in a browser, log in with the panel password, pick any text/announcement channel in the server and send a plain message or an embed as the bot.

- **Optional:** it starts only when **both** `WEB_PORT` and `WEB_PASSWORD` are set. Without them the bot runs exactly as before.
- **Password-protected:** login with `WEB_PASSWORD`; the session is an `HttpOnly`, `SameSite=Strict` cookie (plus `Secure` behind HTTPS proxies). Wrong passwords are rate-limited (8 failures per 10 minutes per IP).
- **Channel list:** only **text/announcement** channels in `GUILD_ID` (or every server the bot is in if `GUILD_ID` is not set) where the bot has **View Channel** and **Send Messages** are offered. Channels it cannot post in are hidden; sending to any other channel is rejected server-side.
- **Message rules:** plain text up to 2000 characters, or an embed with optional title (≤256), color (hex) and the message as description. Mentions stay disabled (`allowedMentions: { parse: [] }`) except for users who have an auto-reaction rule, so configured pings notify and trigger their reaction while `@everyone` and roles stay blocked.
- **Auto-reaction rules:** the panel has an **Auto reactions** section. Fill **User ID** (numeric or a pasted `<@id>` mention), pick an **Emoji** from the searchable list of the bot's application emojis (Kyro, Rey, ted, hamburg, … — the list is fetched live from Discord when the panel loads, so a newly added app emoji appears after a refresh) and optionally **Name / trigger word** (up to 5 comma-separated words; leave the user ID empty for a word-only rule). The bot reacts when that user is pinged (or their raw ID appears in the message) or a trigger word is said in chat — including messages sent from the panel. Custom rules are saved in `data/autoreactions.json`; built-in rules are shown but cannot be removed. **Check a message** previews which rules match, and **Recent auto-reactions** lists the latest attempts with any Discord error so you can see why a rule did or did not fire.
- **Rate limits:** about one message per second and at most 20 messages per minute per login session.
- **Security headers:** strict CSP (`default-src 'self'`), no inline scripts, no framing, no caching of API responses. No new dependencies — built with Node's `http`, `fs` and `crypto`.
- **Result:** after sending, the panel shows a link to the message in Discord.
- **Hosting:** on Wispbyte, set `WEB_PORT` to the port from the server's **Address** and `WEB_PASSWORD` to a secret, then map the server/port on the Wispbyte **Subdomains** page. See [DEPLOY-WISPBYTE.md](DEPLOY-WISPBYTE.md).
- **Keep the bot online:** the page is served while the bot process is running; if the bot stops, the page is unreachable. Anyone with the password can post as the bot in any channel it can see, so use a long password and do not share the URL.

### Web panel API (used by the browser)

| Route | Purpose |
| --- | --- |
| `GET /` | The panel page (login + composer) |
| `GET /api/health` | `{ ok, online, bot }` |
| `GET /api/session` | Whether the current cookie is logged in |
| `POST /api/login` | `{ password }` → sets session cookie |
| `POST /api/logout` | Ends the session |
| `GET /api/channels` | List of sendable channels (login required) |
| `POST /api/send` | `{ channelId, content, embed?, embedTitle?, embedColor? }` (login required) |
| `GET /api/emojis` | List the bot's application emojis for the emoji picker (login required) |
| `GET /api/autoreact` | List built-in and custom auto-reaction rules plus recent attempts (login required) |
| `POST /api/autoreact` | `{ userId?, emojiId, keyword? }` — resolve the emoji (ID, mention or name) and add a custom rule (login required) |
| `POST /api/autoreact/test` | `{ text }` — show which rules would match a message without sending it (login required) |
| `POST /api/autoreact/remove` | `{ userId, emojiId }` — remove a custom rule (login required) |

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
| `/apply setup` | Post the **Apply Now** staff application panel in `#application` | **Manage Server** or server owner |
| `/apply cancel` | Cancel your own open staff application | Everyone |
| `/syncprefix [user]` | Update `PREFIX | Name` nicknames for all ranked members (or one member) | **Manage Server** or server owner |
| `/ssu users:<1-50>` | Post a Server Start Up **Session Poll** in `staff-sub-announcement`; you become the host | Staff ranks, **Staff Team**, or **Manage Server / Manage Messages / Manage Roles** |
| `/help`, `/ping`, `/version` | Help, latency, version/uptime | Everyone |

### Access rules for `/promote`, `/demote`, `/infract`

- Server owner, members with **Manage Roles**, members with an **Ownership** rank or the **Ownership** role, members with the **High Rank** role, and any role listed in `MANAGER_ROLE_NAMES`.
- You must outrank the target (your highest role must be higher than theirs) and you cannot grant a role at or above your own highest role.
- **Ownership Team** rank changes are reserved for the server owner.
- You cannot promote/demote/infract yourself, the bot, or the server owner.
- The bot itself needs **Manage Roles**, and its role must sit **above every rank, division and infraction role** it has to add or remove.

---

## 1. Discord Developer Portal setup (once)

1. Open <https://discord.com/developers/applications> → **New Application** → name it `Emergency Hamburg`.
2. **Bot** tab:
   - Click **Reset Token** → copy the token. That is your `DISCORD_TOKEN`. Keep it secret; resetting it invalidates the old one.
   - Under **Privileged Gateway Intents**, enable **Server Members Intent** and **Message Content Intent**. (Message Content is required to read staff application answers; without it the bot will not start.)
3. **OAuth2 → General**:
   - Copy the **Client ID** → this is `CLIENT_ID`.
   - Copy the **Application ID** too if asked; it is the same value.
4. Get your **Server ID** (for `GUILD_ID`): in Discord, **Settings → Advanced → Developer Mode** ON, then right-click the Emergency Hamburg server → **Copy Server ID**.
5. Invite the bot with this URL (replace `YOUR_CLIENT_ID`):

   ```
   https://discord.com/oauth2/authorize?client_id=YOUR_CLIENT_ID&permissions=268520464&integration_type=0&scope=bot%20applications.commands
   ```

   `268520464` grants: View Channels, Send Messages, Embed Links, Read Message History, **Manage Channels** (for staff application channels) and **Manage Roles**.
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
| `BOT_FETCH_ONLY` | optional | `false` by default (commands and features enabled). Set `true` to disable all slash commands and bot features and clear existing slash commands; only channel/role fetching with the token remains |
| `OWNERSHIP_ROLE_NAME` | optional | Team role for Ownership ranks (default `Ownership`) |
| `HIGH_RANK_ROLE_NAME` | optional | Team role for High Rank ranks (default `High Rank`) |
| `ADMIN_DIVISION_ROLE_NAME` | optional | Division role for Administration ranks (default `Administration Division`) |
| `MOD_DIVISION_ROLE_NAME` | optional | Division role for Moderation ranks (default `Moderation Division`) |
| `MANAGER_ROLE_NAMES` | optional | Comma-separated extra role names allowed to use `/promote`, `/demote`, `/infract` |
| `PROMOTIONS_CHANNEL_ID` | optional | Channel ID for `/promote` logs (wins over the name); defaults to `「📈」promotions` (`1581209360569208832`) |
| `PROMOTIONS_CHANNEL_NAME` | optional | Name for the `/promote` log channel; default `promotions` |
| `INFRACTIONS_CHANNEL_ID` | optional | Channel ID for `/demote` logs (wins over the name); defaults to `「📉」infractions` (`1581207782491955230`) |
| `INFRACTIONS_CHANNEL_NAME` | optional | Name for the `/demote` log channel; default `infractions` |
| `BECOME_STAFF_CHANNEL_ID` / `BECOME_STAFF_CHANNEL_NAME` | optional | Where `/apply setup` posts the panel; defaults to `「📄」application` (ID `1581598511479128154` / name `application`), with legacy `become-staff` / `staff-application` fallbacks |
| `STAFF_APPLICATION_CHANNEL_ID` / `STAFF_APPLICATION_CHANNEL_NAME` | optional | Where finished applications are posted; defaults to `⌈📋⌋-applications-submissions` (ID `1582010011134066768` / name `applications-submissions`), with legacy `staff-applications` / `application-submissions` fallbacks |
| `STAFF_APPLICATION_CATEGORY_ID` | optional | Category for applicant channels; default is the category of the panel channel (**📋 Applications**) |
| `STAFF_TEAM_ROLE_ID` / `STAFF_TEAM_ROLE_NAME` | optional | Staff role given on acceptance; default name `Staff Team🛡️` (emoji/punctuation ignored when matching, so the live `Staff Team` role also matches). Trial Moderator and Moderation Division come from the rank chain |
| `SUPPORT_TEAM_ROLE_ID` / `SUPPORT_TEAM_ROLE_NAME` | optional | Support role given on acceptance; default name `Support Team` |
| `STAFF_APPLICATION_TIMEOUT_MINUTES` | optional | Inactivity minutes before an abandoned application expires; default `30` |
| `BOT_STATUS` | optional | Bot status: `online` (default), `idle`, `dnd`, `invisible` |
| `BOT_ACTIVITY_TYPE` | optional | Presence line type: `Watching` (default), `Playing`, `Listening`, `Competing`, `Streaming` (needs `BOT_ACTIVITY_URL`), `Custom` |
| `BOT_ACTIVITY_TEXT` | optional | Text shown in the presence line; default `Emergency Hamburg \| /promote` (also accepts `BOT_ACTIVITY_NAME`) |
| `BOT_ACTIVITY_URL` | optional | Twitch/YouTube URL used when `BOT_ACTIVITY_TYPE=Streaming`; without it Streaming falls back to Playing |
| `AUTO_REACT_ENABLED` | optional | Set `false` to turn off the automatic reactions for the configured ping targets and keywords (default `true`) |
| `RANK_PREFIX_ENABLED` | optional | Set `false` to stop automatic nickname updates on accept/promote/demote/role changes (default `true`); `/syncprefix` still works |
| `SSU_POLL_CHANNEL_ID` / `SSU_POLL_CHANNEL_NAME` | optional | Where `/ssu` posts Session Polls; defaults to `「📢」staff-sub-announcement` (ID `1581190046437081162` / name `staff-sub-announcement`) |
| `SSU_START_CHANNEL_ID` / `SSU_START_CHANNEL_NAME` | optional | Where the start message is posted when the poll fills; defaults to `「📈」server-start-up` (ID `1581699873588387901` / name `server-start-up`) |
| `SSU_PING_ROLE_ID` / `SSU_PING_ROLE_NAME` | optional | Role pinged in the start message; defaults to `SSU Ping` (ID `1588507500834197617`) |
| `SSU_HOST_ROLE_NAMES` | optional | Comma-separated extra role names allowed to host `/ssu` (in addition to staff ranks, Staff Team and Manage permissions) |
| `DATA_DIR` | optional | Folder for `data/roles.json`, `data/applications.json`, `data/names.json`, `data/ssu.json` and `data/autoreactions.json`; defaults to `./data` |
| `WEB_PORT` | optional | Port for the web panel (e.g. the port from Wispbyte's server Address). Falls back to `PORT` / `SERVER_PORT`. Panel starts only if a port **and** password are set |
| `WEB_PASSWORD` | optional | Password to log in to the web panel. Required for the panel to start |
| `WEB_HOST` | optional | Bind address for the web panel; default `0.0.0.0` |
| `WEB_ENABLED` | optional | Set `false` to turn the web panel off even when port and password are set (default: on when a port is set) |

Copy `.env.example` to `.env` for local use.

## Run locally

```bash
npm install
cp .env.example .env   # fill in DISCORD_TOKEN, CLIENT_ID, GUILD_ID
npm start
```

To try the web panel locally, also set `WEB_PORT=3000` and `WEB_PASSWORD=some-secret` in `.env`, then open <http://localhost:3000> while the bot is running.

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
| `channels.js` | Channel lookup by ID or name (`#promotions`, `#infractions`, `#application`, `#applications-submissions`) |
| `interactions.js` | Interaction reply helpers: wrap bare embeds into `embeds: [...]` so deferred replies never stay on “thinking…” |
| `applications.js` | Staff application questions, panel, validation, channel permissions and `ApplicationManager` |
| `prefixes.js` | Rank prefix table (`FND`, `HADM`, `SV`, `SSV`, `HOS`, `MOD`, …), nickname building/parsing and `PrefixManager` (`data/names.json`) |
| `ssu.js` | Server Start Up poll embed/buttons, attendee tracking, full-poll pings and `SsuManager` (`data/ssu.json`) |
| `presence.js` | Builds the bot status/activity line from `BOT_STATUS`, `BOT_ACTIVITY_TYPE`, `BOT_ACTIVITY_TEXT` and `BOT_ACTIVITY_URL` |
| `web.js` | Web panel HTTP server, login sessions, rate limits, channel listing and message sending |
| `public/` | Web panel front end (`index.html`, `app.js`, `styles.css`, `favicon.svg`) |
| `store.js` | JSON persistence for `data/roles.json`, `data/applications.json`, `data/names.json` and `data/ssu.json` |
| `tests/ranks.test.js`, `tests/channels.test.js` | Rank/division/infraction and log-channel unit tests (`node --test`) |
| `tests/applications.test.js` | Staff application flow, validation, embed and permission tests (`node --test`) |
| `tests/prefixes.test.js` | Rank prefix mapping, nickname parsing/building and sync tests (`node --test`) |
| `tests/ssu.test.js` | SSU poll embed/button, attendee filling, pings, persistence and failure tests (`node --test`) |
| `tests/presence.test.js` | Bot status/activity env parsing and presence payload tests (`node --test`) |
| `tests/interactions.test.js` | Interaction reply payload tests (`node --test`) |
| `tests/web.test.js` | Web panel helper and HTTP integration tests (`node --test`) |
| `DEPLOY-WISPBYTE.md` | Hosting on the free Wispbyte server |
