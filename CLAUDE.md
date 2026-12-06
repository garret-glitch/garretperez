# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

**Garret's World** — Premium dark RPG-themed personal site / interactive community. Garret Perez's professional profile + community blog where users earn XP for posting, cooking recipes, playing mini-games, and daily logins.

- **Live site:** garretperez.com (redirects to www.garretperez.com)
- **Repo:** github.com/garret-glitch/garretperez
- **Hosting:** Vercel (auto-deploys on push to `main` via GitHub integration)
- **Git email:** garret.p92@gmail.com

## Stack

- **Next.js 14** (App Router, TypeScript)
- **Tailwind CSS** + **Press Start 2P** (pixel headings) + **Inter** (body text via `.body-text` class)
- **NextAuth.js v5 beta** (`next-auth@beta`) — credentials provider, JWT strategy, `role` field in token/session
- **Prisma v5** ORM + **`@auth/prisma-adapter`**
- **Neon PostgreSQL** (paid plan at neon.tech — was free tier; upgraded after hitting the data-transfer quota) — DATABASE_URL in `.env.local`
- **bcryptjs** — password hashing
- **`gray-matter`** + **`next-mdx-remote/rsc`** — static MDX blog posts
- **`@dnd-kit/core` + `@dnd-kit/sortable` + `@dnd-kit/utilities`** — drag-and-drop (builder canvas + About Me bubble reorder)
- **`react-colorful`** — color picker in builder Styles panel
- **`@tiptap/react` + `@tiptap/starter-kit` + extensions** — rich text editor in Text blocks

## Environment variables (required locally)

Create `.env.local` in the project root:
```
DATABASE_URL="postgresql://..."        # from neon.tech
NEXTAUTH_SECRET="..."                  # 32-char hex random string
AUTH_SECRET="..."                      # same value as NEXTAUTH_SECRET (NextAuth v5 uses this name)
NEXTAUTH_URL="http://localhost:3000"
SETUP_ADMIN_USERNAME="..."             # admin account username (spaces allowed)
SETUP_ADMIN_PASSWORD="..."             # admin account password
```

In **Vercel dashboard → Project → Settings → Environment Variables** add these for production:
- `DATABASE_URL` — same Neon connection string
- `AUTH_SECRET` — same secret value
- `NEXTAUTH_URL` — `https://garretperez.com`
- `SETUP_ADMIN_USERNAME` / `SETUP_ADMIN_PASSWORD` — for one-time admin creation

Vercel auto-deploys from `main` via GitHub integration. Project: `garretperez` under team `garretperez`.

**Admin setup:** Visit `/api/setup` once after deploy to create the admin account from env vars. Returns 409 if already exists. Credentials must NEVER be hardcoded in source.

## Project structure

```
prisma/
  schema.prisma         # UserRole enum (USER | ADMIN | SUPERADMIN); User, UserSkill, Post/PostReply/PostUpvote,
                        #   Recipe, SiteSetting, PageBlock, Project, Quest, UserBadge, SkillVisit, Announcement,
                        #   GameBest + BossRun (leaderboards), XpEvent, Plant/GardenPlantType/GardenYardPlant,
                        #   Wine* (Identification/Favorite/Rating/Comment) + FeaturedWine, FishingSpot/FishingTackle,
                        #   CoolItem, BusinessCard, YoutubeChannel, TravelPin, CmsBlogPost, GameLike + NextAuth tables
public/
  resume.docx           # Garret's resume — served as static file
src/
  auth.ts               # NextAuth config — credentials provider, JWT. SUPERADMIN maps to role 'ADMIN' in the
                        #   session (so all admin gates work) + sets a separate session.user.superAdmin flag
  types/
    next-auth.d.ts      # Session type: user.id + user.role + user.superAdmin
    builder.ts          # All builder types: BlockType, AnyBlockConfig, AboutBubble, BlockStyles,
                        #   PageBlock, BlockLiveData, BuilderState, BuilderAction
  app/
    layout.tsx          # Root layout — SiteHeader + flex(SkillsPanel + main). No ContactHeader/Footer.
    page.tsx            # Home dashboard — hero + AccountShield + HomepageBlockRenderer
                        #   Auto-migrates PageBlock records on first visit if table is empty
    resume/page.tsx     # Resume page — experience, skills bars (no numbers/%), other skills tags, download .docx
    admin/page.tsx      # Admin dashboard (ADMIN role only) — settings, users, posts, announcements tabs
    admin/builder/      # Visual page builder (Canva/Notion-style)
      page.tsx          # Server component — fetches PageBlock[], live data, renders BuilderClient
      layout.tsx        # Full-width layout override (no sidebar padding)
      BuilderClient.tsx # 'use client' — owns useReducer(builderReducer), keyboard shortcuts (Ctrl+Z/Y/S)
      builderReducer.ts # All state mutations + undo/redo history stack (past/future PageBlock[][])
      BuilderToolbar.tsx  # Fixed top bar: Save, Undo, Redo, Add Block, Preview, Migrate
      BuilderCanvas.tsx   # DndContext + SortableContext grid canvas (3-col)
      SortableBlock.tsx   # useSortable wrapper + selection ring + action bar per block
      BlockLibraryDrawer.tsx # Left slide-in panel — 13 block types organised by category
      StylesPanel.tsx     # Right drawer — ColSpan, Dimensions, Padding, Background, Border,
                          #   Typography, Effects; react-colorful color picker
    admin/layout/page.tsx # Redirects to /admin/builder
    quest-board/page.tsx  # Quest board — all active quests
    privacy/page.tsx    # Privacy policy — data collected, retention, age requirement (13+), deletion contact
    (auth)/
      login/page.tsx    # Login form (client component)
      register/page.tsx # Registration form (client component) — links to /privacy
    skills/
      [skill]/page.tsx  # Dynamic skill page — posts + PostForm (health, projects, fishing, etc.)
      food/page.tsx     # Cooking skill — recipes + RecipeForm + food posts
      fun/page.tsx      # Fun skill — mini-game hub (admin can upload custom card images)
      fun/wine-trivia/page.tsx  # Wine Trivia quiz (client component)
      fun/matching/page.tsx     # Matching card game (client component)
      fun/whack-a-mole/page.tsx # Whack-a-Mole (synth audio + animation)
      fun/snake/page.tsx        # Snake
      fun/breakout/page.tsx     # Breakout
      fun/pong/page.tsx         # Pong vs CPU
      fun/ballgame/page.tsx     # Ball Game (keep-it-alive)
      fun/dragball/page.tsx     # Drag Ball (dodge enemies, collect coins)
      fun/wine-stocker/page.tsx # Wine Stocker Rush (canvas; 3 strikes = fired)
      fun/dress-empress/page.tsx# Dress-up sandbox (Castle Dress Up)
      fun/boss-hunter/page.tsx  # Boss Hunter — full canvas action-RPG boss-fight game (see "Boss Hunter" section)
      fun/pirate-carnage/page.tsx # Pirate Carnage — canvas action game + 4-boss gauntlet (see "Pirate Carnage" section)
      fun/sunset-drift/page.tsx   # Sunset Drift — top-down arcade street racer + garage (see "Sunset Drift" section)
    blog/page.tsx       # Static MDX blog index
    blog/[slug]/page.tsx  # Individual blog post (statically generated)
    api/
      auth/[...nextauth]/route.ts   # NextAuth handlers
      setup/route.ts                # One-time admin account creation from env vars (force-dynamic — DB route)
      register/route.ts             # Create user + init 9 UserSkill rows
      posts/route.ts                # Create post + award +50 XP to skill (skipped for super admins)
      recipes/route.ts              # Create recipe + award +50 Food XP (skipped for super admins)
      minigame/win/route.ts         # Award +25 Fun XP on game win (skipped for super admins)
      minigame/score/route.ts       # Upsert per-user best score → GameBest (skips super admins)
      minigame/leaderboard/[game]/route.ts # Top-10 scores for a game
      daily-login/route.ts          # Award +10 XP to random skill (once/day; skipped for super admins)
      admin/
        settings/route.ts           # GET/POST site settings (headshot, etc.) — ADMIN only
        users/route.ts              # List all users — ADMIN only
        posts/route.ts              # List all posts — ADMIN only
        announcements/route.ts      # List announcements — ADMIN only
        announcement/route.ts       # POST/DELETE announcements — ADMIN only
        ban-user/route.ts           # Ban/unban user — ADMIN only
        delete-post/route.ts        # Delete post — ADMIN only
        adjust-xp/route.ts          # Manually adjust user XP — ADMIN only
        builder/
          blocks/route.ts   # GET/POST/PUT/DELETE individual PageBlock records
          save/route.ts     # Bulk-save: deletes removed blocks, upserts all incoming blocks
          migrate/route.ts  # One-time POST: seeds PageBlock rows from legacy SiteSetting blobs
          reset/route.ts    # POST: deletes all home PageBlock rows then re-migrates — ADMIN only
  components/
    SiteHeader.tsx      # Ultra-slim sticky nav — "GP" logo, Quests, Resume links, Admin link (role-based), AuthButton
    AuthButton.tsx      # Login/Logout toggle (client component)
    SessionProvider.tsx # NextAuth SessionProvider wrapper (client component)
    SkillsPanel.tsx     # Guild channel sidebar (renders in root layout on EVERY page) — skill channels w/ post counts
    GameLeaderboard.tsx # Client — top-10 board for a game (fetches /api/minigame/leaderboard/[game])
    GodModeToggle.tsx   # Client — 🛡 God Mode switch (super admins only) + useGodMode() hook
    SkillCell.tsx       # Individual skill icon + level + link (client component)
    XpBar.tsx           # XP progress bar with level display
    OsrsPanel.tsx       # Reusable panel wrapper
    PostForm.tsx        # Create post form (client component, calls /api/posts)
    RecipeForm.tsx      # Create recipe form (client component, calls /api/recipes)
    PostCard.tsx        # Post preview card
    ProjectCard.tsx     # Project card
    HomepageBlockRenderer.tsx  # 'use client' — maps PageBlock[] → BlockRenderer (read-only public view)
    AdminFloatingBar.tsx       # Fixed bottom-right gear button (admin only) — quick links to builder + admin
    builder/
      BlockRenderer.tsx        # switch(block.type) dispatcher → renders correct block component
      blocks/
        AboutBlock.tsx         # Parchment scroll — bubbles[] mini-editor in edit mode (see About Me section)
        ProjectsListBlock.tsx  # Project cards with progress bars
        CommunityFeedBlock.tsx # Community posts feed
        AchievementsBlock.tsx  # Badge emoji showcase
        XpGuideBlock.tsx       # XP earning guide (static)
        HeadingBlock.tsx       # Editable heading (h1–h4); input in edit, heading tag in read
        TextBlock.tsx          # Tiptap rich-text editor in edit, dangerouslySetInnerHTML in read
        TiptapEditor.tsx       # Full Tiptap toolbar (bold/italic/underline/lists/align/link); lazy-loaded ssr:false
        ImageBlock.tsx         # File upload → base64 data URL stored in config.src
        ButtonBlock.tsx        # CTA with label/href/variant editable
        DividerBlock.tsx       # <hr> with configurable style/thickness/color/width
        QuestListBlock.tsx     # Active quests from liveData.quests
        SkillCardBlock.tsx     # Skill channel link card
        ContactCardBlock.tsx   # Phone/email/LinkedIn/resume from liveData
  lib/
    prisma.ts           # Singleton PrismaClient
    godmode.ts          # Super-admin God Mode flag (localStorage + 'sa-godmode-change' event)
    award-xp.ts         # awardXp() chokepoint for client XP events (skips SUPERADMIN); getXpAmount()
    admin-xp.ts         # mirrorXpToAdmin() — mirrors community XP onto the ADMIN account
    xp.ts               # XP/level calculation: xpToLevel(), xpProgress(), constants
    skills.ts           # SKILLS array — slug, dbEnum, icon, label, href for all 9 skills
    badges.ts           # BADGE_META — badge types, icons, labels
    posts.ts            # Reads content/posts/, parses MDX frontmatter
    trivia-questions.ts # Wine trivia questions (static data)
    block-defaults.ts   # BLOCK_META, getDefaultConfig(type), getDefaultStyles(type), applyStylesToElement(styles)
    builder-migration.ts  # migrateExistingSections() — maps old SiteSetting blobs → PageBlock rows
content/
  posts/                # Blog posts as .mdx files — add here to publish
```

## The 9 Skills

| Slug | DB Enum | Icon | Route |
|---|---|---|---|
| health | HEALTH | ❤️ | /skills/health |
| projects | PROJECTS | ⚒️ | /skills/projects |
| fishing | FISHING | 🎣 | /skills/fishing |
| business | BUSINESS | 💼 | /skills/business |
| food | FOOD | 🍳 | /skills/food |
| community | COMMUNITY | 👥 | /skills/community |
| gardening | GARDENING | 🌱 | /skills/gardening |
| fun | FUN | 🎮 | /skills/fun |
| travel | TRAVEL | 🗺️ | /skills/travel |

## XP system

| Action | XP | Skill |
|---|---|---|
| Create a post | +50 | that skill |
| Add a recipe | +50 | Food |
| Win Wine Trivia (≥7/10) | +25 | Fun |
| Complete Matching Game | +25 | Fun |
| Daily login | +10 | random skill |
| Minigame win (Boss Hunter, Pirate Carnage, etc.) | +25 | Fun (via `/api/minigame/win`) |

Level formula (in `src/lib/xp.ts`): `Math.min(99, Math.floor(Math.pow(xp / 100, 1/1.5)) + 1)`

**Super admins earn no XP** — every XP-award path (the `awardXp()` helper and the direct-increment routes: posts, recipes, minigame/win, daily-login, replies, upvote, skill-visit, wine-favorite, wine-identify, plants) checks `superAdmin` and skips the award while still performing the underlying action. Their game scores are also kept off the leaderboards (`/api/minigame/score` + boss-hunter run route skip super admins).

**Game leaderboards:** mini-games POST a score to `/api/minigame/score` (upserts per-user best into `GameBest`, keyed `userId+game`; `matching` is lower-is-better). `<GameLeaderboard game="..." />` renders the top 10. Boss Hunter uses a separate `BossRun` table (fastest-kill per boss).

## Auth & roles

- `UserRole` enum: `USER` (default), `ADMIN`, `SUPERADMIN`.
- Admin-gated API routes check `session.user.role !== 'ADMIN'` and return 403.
- Role flows: DB → `authorize()` return → JWT `token.role` → `session.user.role`.
- **SUPERADMIN is a tier above ADMIN, implemented without touching the ~50 existing `=== 'ADMIN'` gates:** in `auth.ts` the JWT callback maps a DB role of `SUPERADMIN` to **`session.user.role = 'ADMIN'`** AND sets **`session.user.superAdmin = true`**. So super admins pass every admin check, and the new powers key off the `superAdmin` flag (server) or `useGodMode()` (client). See the "Super Admin & God Mode" section.
- Use `(prisma as any).modelName` for models added after initial Prisma client generation (PostUpvote, UserBadge, SkillVisit, Announcement, SiteSetting, PageBlock, GameBest, BossRun, Plant, Wine*, etc.).

## Super Admin & God Mode

A `SUPERADMIN` is the owner/tester tier with three powers:

1. **Earns no XP anywhere** (see XP system above) and is excluded from leaderboards.
2. **Everything unlocked** — Boss Hunter / Pirate Carnage gate unlocks on `role === 'ADMIN'`, and super admins map to `ADMIN`, so they start fully unlocked automatically (no extra code).
3. **God Mode** — an in-game invincibility toggle, shown only to super admins.

**God Mode plumbing:**
- `src/lib/godmode.ts` — `isGodModeOn()` / `setGodMode()` backed by `localStorage` (key `sa-godmode`), broadcasts a `sa-godmode-change` event so live games react.
- `src/components/GodModeToggle.tsx` — the 🛡 toggle button (renders `null` unless `session.user.superAdmin`) **and** the `useGodMode()` hook returning `{ superAdmin, on }` (`on` is only true for super admins with the flag set).
- Each losable game imports `useGodMode()`, mirrors `on` into a ref read inside its loop, and renders `<GodModeToggle />`. Games covered: **Snake, Breakout, Pong, Ball Game, Drag Ball, Wine Stocker, Boss Hunter, Pirate Carnage.** Each gates its own death/lose path (e.g., skip the `lives--`, `if (g.god) return` in `hurtPlayer`/`dealDmgToPlayer`, never accrue strikes). Games with no lose state (Whack-a-Mole, Matching, Wine Trivia, Dress-Empress) have nothing to toggle.

**Promote/demote:** Admin → Users → "Super Admin" button (`PUT /api/admin/user` accepts role `SUPERADMIN`). The user must log out/in for the new session flag to take effect. Super-admin accounts can't be deleted from the users panel.

## Homepage rendering pipeline

The homepage no longer uses hardcoded sections. Content is stored as `PageBlock` DB records and rendered via `HomepageBlockRenderer`:

```
page.tsx (server) → prisma.pageBlock.findMany({pageSlug:'home'}) → HomepageBlockRenderer → BlockRenderer
```

- On first visit after deploy, if the `PageBlock` table is empty, `page.tsx` auto-calls `migrateExistingSections()` to seed from legacy `SiteSetting` blobs.
- The hero panel and `AccountShield` at the top of `page.tsx` are **not** part of the block system and stay hardcoded.
- To reset the homepage back to defaults: POST `/api/admin/builder/reset` (admin only).

## Visual page builder (`/admin/builder`)

The builder is a full-screen Canva/Notion-style editor accessible from the admin sidebar ("Builder") or the floating ⚙ gear button on the homepage (admin only).

### Block types (13 total)

| Type | Description | Default ColSpan |
|---|---|---|
| `about` | Bio with editable bubble array | 2 |
| `projects-list` | Project cards | 1 |
| `community-feed` | Recent posts | 1 |
| `achievements` | Badge showcase | 1 |
| `xp-guide` | How to earn XP | 1 |
| `heading` | H1–H4 heading | 2 |
| `text` | Tiptap rich text | 2 |
| `image` | Image with upload | 1 |
| `button` | CTA button | 1 |
| `divider` | Horizontal rule | 2 |
| `quest-list` | Active quests | 1 |
| `skill-card` | Skill channel link | 1 |
| `contact-card` | Phone/email/LinkedIn | 1 |

### Builder keyboard shortcuts
- `Ctrl+Z` — undo
- `Ctrl+Y` — redo
- `Ctrl+S` — save

### Block toolbar (per-block, shown when selected)
- `⠿ type` — drag handle (drag to reorder)
- `⧉` — duplicate
- `👁/🚫` — toggle visibility
- `💬+` — insert community-feed block below
- `💬✕` — delete block (only shown when block type is community-feed)
- `🖼+` — insert image block below
- `🖼✕` — delete block (only shown when block type is image)
- `🗑` — delete block

### About Me block — bubble editor
The About Me block stores content as an array of bubbles (not hardcoded bio1/bio2/bio3):

```typescript
// AboutBlockConfig
{
  headingText: string
  headingIcon: string
  bubbles: Array<{ id: string; content: string }>
}
```

In edit mode each bubble has: drag handle (dnd-kit, independent DndContext), textarea, ↑↓ move buttons, duplicate, delete. "+ Add Bubble" appends a new bubble and auto-focuses it. Cannot delete the last remaining bubble. Old `bio1/bio2/bio3` DB records are auto-normalised to `bubbles[]` at read time.

### Two render paths sharing one BlockRenderer
```
PUBLIC:  page.tsx → HomepageBlockRenderer → BlockRenderer (isEditing=false)
BUILDER: /admin/builder → BuilderClient → BuilderCanvas → SortableBlock → BlockRenderer (isEditing=true)
```

## Homepage hero layout

The hero (`src/app/page.tsx`) has two side-by-side **separate cards** with a 20px gap between them (flex row, `gap: 20`). They do not share a border or background — each has its own `.hero-panel` / AccountShield styling.

1. **Hero panel** (`.hero-panel`) — Profile photo + Name, Level badge, title, location, Members/Posts chips, XP bar + inline CTA ("Interacting with the website I gain XP — you can gain XP too!")
2. **AccountShield** (`src/components/AccountShield.tsx`) — Two states:
   - **Logged in:** avatar initials, username, Level + XP stats, XP progress bar, theme picker (✏ button), Sign Out
   - **Logged out:** "Your Character Awaits" banner + Create Account / Log In buttons only (no pitch text or perk bullets)

Contact info (phone, email, LinkedIn, Resume) is rendered inside the hero panel on the right side at desktop, as stacked rows at mobile.

**CSS:** `.hero-row` class was removed; the flex wrapper in `page.tsx` is now an unstyled div with `gap: 20`. `.shield-separator` class was removed. `.hero-panel` CSS in `globals.css` provides the card border/shadow.

## Visual conventions (current theme)

Premium dark RPG palette — all CSS custom properties in `src/app/globals.css`:

| Token | Value | Use |
|---|---|---|
| `--bg-page` | `#0d0d14` | Page background |
| `--bg-card` | `#13131c` | Card/panel background |
| `--bg-elevated` | `#1a1a28` | Raised surfaces |
| `--gold` | `#c89b3c` | Headings, accents, buttons |
| `--text-1` | `#e8e6e0` | Primary text |
| `--text-2` | `#a09880` | Secondary text |
| `--text-3` | `#605848` | Muted/label text |
| `--border` | `#2a2820` | Default border |
| `--border-dim` | `#1e1c18` | Subtle border |
| `--border-lit` | `#c89b3c` | Highlighted border |

Key CSS classes (all in `globals.css`):
- `.hero-panel` — gold top-border gradient panel for the homepage hero
- `.rp-card` — standard dark card
- `.osrs-panel` / `.osrs-panel-dark` — legacy panel wrappers
- `.osrs-btn` — gold gradient button
- `.osrs-input` — dark styled input
- `.skill-cell` — sidebar skill channel row
- `.xp-bar` / `.xp-bar-fill` — XP progress bar
- `.prog-bar` / `.prog-bar-fill` — generic progress bar
- `.quest-card` — quest list item
- `.badge-tile` — achievement badge
- `.post-card` — community post card
- `.body-text` — Inter font override (use on all body/paragraph text, NOT headings)
- `.guild-channel` — sidebar channel row with left-border hover
- `.scroll-roll` / `.scroll-parchment` — parchment scroll wrapper used by the About Me block
- `.content-grid` — homepage block grid; 1-col mobile (`minmax(0,1fr)`), 3-col desktop. Grid items must have `min-width:0` to prevent content stretching the track.
- `.mobile-block-{type}` — per-block wrapper class used to set mobile ordering (CSS `order` property)

Two fonts: **Press Start 2P** for all headings/labels (default), **Inter** for body text (apply `.body-text` class).

## Boss Hunter mini-game (`/skills/fun/boss-hunter`)

A self-contained **canvas action-RPG** in a single client component (`src/components/boss-hunter/BossHunterGame.tsx`, ~6,100 lines). No assets — all visuals are hand-drawn on a 2D canvas and all audio is synthesized via Web Audio. It is intentionally one big file; keep new work inside it.

**Shared with the Android app:** the game is a host-agnostic component (`BossHunterHost` props: `isAdmin`, `godOn`, `godToggle`, `online`, `apiBase`, `inApp`) — keep `next/*`, `next-auth` and `@/` imports OUT of it. The website page `src/app/skills/fun/boss-hunter/page.tsx` is a thin wrapper (session → isAdmin, God Mode toggle, `online` boards).
- **Standalone app:** `mobile/boss-hunter/`. `node build.mjs` (esbuild; React resolves from the site's node_modules) bundles `src/main.tsx` + `web/` (index.html, bundled Press Start 2P font) into `android/app/src/main/assets/www` (git-ignored). The Java WebView app (`com.garretperez.bosshunter`, no dependencies) serves it at `https://appassets.androidplatform.net/`, landscape + immersive; the hardware back button calls `window.__bhBack()` (menus step back, a fight ignores it, the main menu closes the app). Build: `node build.mjs`, then in `android/` `./gradlew assembleDebug` with `JAVA_HOME=C:/Users/gisow/AndroidBuild/jdk/jdk-17.0.21.1+2` and `ANDROID_HOME=C:/Users/gisow/AndroidBuild/sdk`. Debug builds enable WebView DevTools (`adb forward tcp:9333 localabstract:webview_devtools_remote_<pid>`).
- **Phone layout:** `CW` (arena view width) is a `let`, widened to the screen's aspect (`fitArenaWidth`, 960–1400) so wide phones aren't letterboxed; `CH` stays 600 — always read `CW` at draw time, never cache it. `TOUCH_HUD` (module flag, set each frame) moves the HP panel/minimap top-left and skips the canvas Q/W/E/R + dodge slots (the touch buttons show ability icons via `AbilityGlyph` + cooldowns). One ⏸ button opens the **pause menu** (Resume / Sound / Controls / Fullscreen on web / Quit); Esc/P and the phone back button toggle it, and hiding the tab/app auto-pauses (`pausedRef` freezes the loop; `gtime` only advances in `tick`, so kill times are unaffected). `shortScreen` (height < 560) gives hunt-select a compact layout with Back/Start pinned in a fixed bottom bar; that screen centres with `margin:auto`, not `alignItems:center` (which clipped the top).
- **Accounts / sign-in (app + site):** guests play fully offline; their times stay on the device and never go online. Signed-in players (site session, or app token) post runs to `BossRun` and sync gear to `BossHunterProgress` (gear is only ever added; guest gear merges in on sign-in). The app signs in with `POST /api/mobile/login` → an Auth.js-encrypted JWT (own salt, 180 days), stored in localStorage `bh-auth` and sent as `Authorization: Bearer`; it re-checks it on launch with `/api/mobile/me` (401 → signed out). `src/lib/mobile-auth.ts` → `getRequestUser(req)` (bearer first, else session) + CORS limited to `https://appassets.androidplatform.net`; every app-facing route exports `OPTIONS` (`preflight`). Routes: `/api/mobile/login`, `/api/mobile/me`, `/api/boss-hunter/progress` (GET/PUT), `/api/boss-hunter/run`, `/api/boss-hunter/leaderboard/[boss]`. App shell (`mobile/boss-hunter/src/main.tsx`) owns the sign-in panel (passed into the game as `accountSlot`); the phone back button asks `window.__bhHostBack` first. "Create account" opens the site via `BHNative.openUrl` (www.garretperez.com only). Test against a local server: `BH_API=http://localhost:3123 node build.mjs` + `adb reverse tcp:3123 tcp:3123` (debug builds allow cleartext localhost + mixed content); rebuild without `BH_API` afterwards.
- **App icon:** adaptive PNG layers (`ic_launcher_{foreground,background,monochrome}` in each `mipmap-*dpi`, wired by `mipmap-anydpi/ic_launcher{,_round}.xml`) generated by `mobile/boss-hunter/tools/icon.mjs` (`npm i --no-save @napi-rs/canvas`; modes `preview`, `export <resDir>`, `store <file>` → `store/icon-512.png` for Play). Edit the drawing there and re-export; don't hand-edit the PNGs.
- **Touch input rules:** the fight canvas and its wrapper are `touch-action:none` (otherwise the browser turns a long aim drag into a pan and fires `pointercancel`); a `pointercancel` while aiming casts at the last reticle spot. Aimed abilities on cooldown don't enter aim mode. Phone text says "SWAP" (the on-screen button), desktop says "TAB". Mute is remembered in localStorage `bh-sound`.
- **Testing on the emulator:** with DevTools forwarded, the live `GS` can be reached for test setup (e.g. set boss HP low to reach the victory screen) by walking the canvas's React fiber up to the ref whose `.current` has `player` + `boss`. Emulator frame rate is ~6 fps, so game time runs slow there — judge movement by game time, not wall time.
- **Progress** (unlocked gear + best kill times) saves to localStorage `bh-save` on both hosts (admins see everything unlocked, never saved; god-mode kills never count as a best). The app also keeps a synchronous native copy via `window.BHNative` (SharedPreferences), because a WebView killed right after a win can lose unflushed localStorage. In the app (`online={false}`) guest times stay on the device and never reach the online boards.

**Architecture (all module-scope, outside the React component):**
- `tick(g, dt, ...)` — pure-ish game-state update (movement, AI, attacks, collisions, phases). Mutates the `GS` game-state object.
- `render(ctx, g, ...)` — draws a frame; delegates to `renderArena`, `renderBoss`, `renderMinions`, `renderPlayer`, `renderTelegraph`, `renderHazards`, `renderProjectiles`, `renderSkyArrows`, `renderHUD`, etc.
- `GS` interface — the entire game state (player, boss, projectiles, zones, minions, phase flags, timers). `mkState(wpn, boss, gear)` builds a fresh one.
- The React component runs the `requestAnimationFrame` loop, owns screen state (`menu | hunt_select | playing | victory | defeat`), input handlers, and the cinematic menu canvas.

**Combat model:**
- 3 weapon paths (the prep screen has a **Weapon slot** + an **Armour slot**):
  - **Melee** (sword base): contact-based damage — a swing only hurts what's inside its reach + arc mid-swing (`g.meleeHit`). Per-weapon reach/arc. Highest durability. Loadouts: Starter Sword, Spider Fang Daggers, Drake Greatsword, Thunder Blade — each with its own animated swing.
  - **Bow** (bow base): balanced; can't fire at point-blank (`minRange`). Loadouts: Starter Bow, Venom Bow, Storm Bow — each with a draw/release animation + unique arrow render.
  - **Magic** (staff base): glass cannon — longest range (540), lowest HP/defense (`+20%` dmg taken), small move-speed bonus, weak basics but strong abilities. Loadouts: Starter Staff, Fire Staff (firebolt basic, fireball/meteor abilities, magic-circle cast).
- **Armour** drives the *entire character look* (4 looks: basic / ember / web / feather), independent of weapon. `LOADOUT_WEAPONS` maps weapon-select entries to a `(baseWeapon, gear)` pair; `selArmour` is the equipped armour gear.
- Player HP/defense vary by weapon path (`baseHp` in `mkState`, multipliers in `dealDmgToPlayer`).
- Admins (`session.user.role === 'ADMIN'`) start with all weapons/armour unlocked.

**Bosses & stages (7 hunts + the Hunter):** `BossId` 0 = Spider Queen (6,190 HP), 1 = Lava Drake (10,080), 2 = Storm Griffin (12,240), 4 = **Faultbreaker the Rock Golem** (14,400; harder than the Wyrm — see below), 5 = **The Hollow Warden** (9,000, but only hittable in ward-break windows — the strongest/longest fight), 3 = **Frost Wyrm** (8,400), 6 = **The Hollow King** (15,600; the story finale — see below), 7 = **The Hunter** (story-only twist boss, never pickable; `HUNT_COUNT = 7` is the number of pickable quarries). HP was raised 20% on 2026-12-05 because Garret wants longer fights — never lower it. Each has ~10 attacks and **three escalating stages** — normal → enraged (`bossEnraged`, at `enrageAt`) → desperate (`bossDesperate`, at `enrageAt * 0.45`). `selectBossAttack(bossId, enraged, desperate, d2p)` picks from phase-aware pools. Each boss has a phase-3 signature (spider summons spiderlings/`minions[]`, drake leaves a molten wake, griffin feather-storm, wyrm frenzy). The Griffin uses a flight state machine (`griffinState.mode`): dynamic orbit → telegraphed swoop dive (line locked on wind-up entry so it's dodgeable) → hovering lightning barrage. The Drake breathes fire from a **snout muzzle** (`muzzle`/`chargeAt` ≈ `b.angle * size*0.58`) so projectiles + breath cones emit from the mouth, not the body centre. The Griffin renders heavy storm lightning (the `bolt()` helper): wing-primary crackle, chest-core arcs, a wingtip-to-wingtip back arc, orbiting bolts, and periodic sky strikes.

**Frost Wyrm (boss 3) — the dual-weapon, stance-gated fight:** alternates a **grounded (melee-only)** stance and an **airborne (ranged-only)** stance, tracked by `g.dmgGate` (`'both' | 'melee' | 'ranged'`). `dealDmgToBoss(g, dmg, gear, src: 'melee'|'ranged')` early-returns via `bossImmune()` (shows "TOO HIGH!"/"IMMUNE") when the active weapon's `src` doesn't match the gate. The stance only flips once you've damaged it enough in the current stance (`g.wyrmStagger >= g.wyrmStaggerMax`, gated behind `g.wyrmPhaseTimer`); the gate **holds through the desperate phase** (it just swaps faster — magic never hurts the grounded Wyrm). So only the Wyrm hunt asks for **two weapons** on the prep screen (`selMelee` + `selRanged`, TAB/F swaps via `activeSlotRef`; fixed dual HP). Movement: it **roams** wide arcs around a drifting centre when airborne and keeps a loose distance / circles when grounded (you chase it), rather than charging straight in. `frost_bite` is a `CHANNELED` **smooth dash** (glides along a locked lane, `data.traveled`) — it never teleports. Visuals are a slender **segmented glowing ice-spine** (diamond vertebra plates, `segAt`/`segH`/`segL`), a straight slim neck that flares into the chest (front plates re-laid over the neck root to blend), four animated trotting legs, angry solid-triangle eyes (no eyeballs), a closed mouth (no teeth), and a tail whose base matches the body's rear taper so it flows in seamlessly. Ice hazard zones render as frozen-ground patches (fracture cracks + rim crystals) via the `'ice'` branch in `renderHazards`.

**Faultbreaker (boss 4) — Hunt 4, the Split Quarry (`arenaType: 'golem'`, element `'earth'`):** the second dual-weapon hunt (`isDualBoss(id)` = 3, 4 or 5 — use it, never `selBoss === 3`, for prep cards / swap button / fixed dual HP). The hunt card flags **RANGED WEAPON NEEDED**; the ranged slot defaults to the Starter Bow. State lives in `g.golem` (`GolemState`) + `g.boulders`; helpers `golem*` sit above `/* BOSS AI */`, and `golemWorld()` runs every tick (core timers, split, boulder + chasm collision).
- **Stone hide:** ranged/spell damage ×0.6 normally (melee is the efficient path); ×1.5 while the core is open.
- **Boulder Barrage:** landing circles lead the hunter's movement (`gm.pVel`); boulders persist (~24s, cap 8), block the hunter and *every* projectile, and the golem smashes any he walks into.
- **Exposed Core (60%, phase 2):** `golemOpenCore` sets `dmgGate = 'ranged'` for 15s; dealing 10% max HP cracks it (2.6s stun), else it reseals. After the split it reopens briefly every ~20s.
- **Split the Map (30%, phase 3 — custom threshold, not `enrageAt*0.45`):** a 2.6s widening crack (`split === 1`), then a permanent chasm (`split === 2`, axis + `at` chosen between boss and hunter) with **NO bridge** (Garret: leave the gap open). The hunter can never cross (`pSide` is always the far half; dodge/blink are clamped at the lip; a hunter caught in the crack or on his side is thrown clear). **The core is exposed for good** (`gm.weak`, `dmgGate = 'ranged'`, ranged/magic ×1.5), but he stands `GOLEM_STANDOFF` behind the lip (`golemHold`) so the hunter must come right to the edge — bow range 480 reaches only ~120px back from it, staff ~180 — through a heavy rockfall. The HUD says OUT OF RANGE / IN RANGE.
- **Rocks everywhere (Garret: more rocks, both halves, most after the split):** `g.rocks` (`FallRock`: warning ring, then `golemRockImpact`) and `g.rolls` (`RollRock`: boulders rolling a lane; they shatter on walls and on cover stones, so a stone shields you) are ticked in `golemWorld`. New attacks `rock_hail` (channelled Rockslide, ~20-27 ringed rocks aimed at where you're going/standing), `boulder_roll` (3-5 lanes 150px apart — stand in a gap or behind a stone), `lip_crush` (post-split: the strip of ground beside the chasm crumbles and burns, punishing lip-camping). Every old rock attack got more rocks (barrage 4/5/7, avalanche 8/10/12, spray 9/11/13 in fast+slow ranks, ground pound/fist slam/fissure/charge drop sky rocks).
- Attacks: `boulder_barrage`, `avalanche` (channelled drops), `ground_pound`, `fist_slam`, `rock_spray`, `fissure` (leaves `'quake'` ground zones), `golem_charge` (channelled lane charge), plus the three above. Reward: **Stoneheart Plate** (`stone_heart`, −45% damage, +40 HP, knockback immune; `'stone'` armour look). Music `battle_golem` / `battle_golem_rage`.

**The Hollow Warden (boss 5) — the Broken Gate (`arenaType: 'warden'`, element `'spirit'`):** the third dual-weapon hunt (hunt card flags **SWAP REQUIRED**). State in `g.warden` (`WardenState`); helpers `warden*` sit above `/* BOSS AI */`, `wardenWorld()` runs every tick.
- **Ward:** while `warden.shield` is up, `dealDmgToBoss` (and poison/whirlwind) can't touch him ("WARDED!"). **When he forms the ward he splits off an ECHO of himself (Garret's design) instead of minions** (`kind: 'clone'`, `Minion.c` = `CloneAi`): a ghost with his axe that stalks you at mid range and strikes with chop / whirl / leap / throw (the axe returns via `warden.echoes`) / lance, each with a cyan telegraph (`renderCloneTele`). **Only ranged/magic hurts it** (blades: "IT PASSES THROUGH"). One echo normally; `WARDEN_ECHOES` = `{ normal: 1, enraged: 1, desperate: 2 }` — raise these if the phase feels too easy. Killing every echo shatters the ward for a 12/10.5/9s window (stunned 1.8s; **blades deal ×1.4 while he's staggered**, which keeps the swap meaningful), then it reforms and he splits again. Iron Guards / Sky Sentries still exist for the Hollow King's court (`minionHurtBy`): Guard melee-only, Sentry ranged-only.
- **Minions reuse `g.minions`** with `kind: 'sentry' | 'guard' | 'clone'` (spiderlings have no kind; the Warden only spawns clones now). `dealDmgToMinion(g, m, dmg, src)` — every call site passes `'melee'`/`'ranged'`; `minionHurtBy()` gates it: **Sky Sentry = ranged only** ("OUT OF REACH"), hovers 200–320px away, hides behind guards, fires aimed 3-bolt volleys, and lobs a mortar when you hide behind a gate stone (`stoneBlocks`). **Iron Guard = melee only** (its shield eats projectiles, "SHIELD BLOCK"), steps into your line of fire toward the sentries, then a 0.85s telegraphed heavy swing leaves it OPEN (×1.6 damage) for 1.7s. Auto-target skips anything the active weapon can't hurt; the HUD swap prompt uses `wardenNeed()`.
- Four permanent gate stones (`g.boulders`, life 1e9) are cover: they block movement and all projectiles. Attacks: `soul_lance`, `grave_ring`, `soul_rain`, `warden_cleave` (longer gaps while warded). **Axe moves (Garret: the fight was boring):** 8 more attacks — `axe_chop`, `reap_sweep` (210° backhand + 2 soul-cuts), `axe_whirl` (full spin, knockback), `axe_leap` (vaults to where you stood), `axe_throw` (lane hit, the axe returns 0.9s later via `warden.echoes`), `axe_quake` (fan of spirit-force), `soul_pyre` (ring of burning `'soul'` zones), `warden_charge` (channelled lane charge, shares the golem/king charge branch). While the ward is down he chains them in `COMBOS[5]`; warded gaps are 1.6–2.4s. `warden.swing/swingK` drive the halberd swing animation + spirit crescent. Reward **Warden's Aegis** (`warden_aegis`, −50% damage, +50 HP, knockback + slow immune; `'aegis'` look). Music `battle_warden(_rage)`. API boss range 0–6.

**The Hollow King (boss 6) — the Sealed Gate (`arenaType: 'king'`, element `'royal'`):** single weapon, the hardest fight. State in `g.king` (`KingState`) + `g.kin` (the little hollow ones of his court, `Kin`); helpers `king*` sit above `/* BOSS AI */`, `kingWorld()` runs every tick. Six marble pillars (`g.boulders`, life 1e9) are cover; `rampart_break` smashes the one you hide behind ("COVER BROKEN") and `kingLaunch` throws you across the court (into a pillar = "SLAMMED!", `g.forceKnock` bypasses knockback immunity). He **musters** Iron Guards + Sky Sentries (`any: true` — any weapon hurts them); when he `kingFallBack`s, they run for the gate (`flee`) and every one that escapes gives him RESOLVE (+8% dmg each, cap 5) and heals 1.8%. Phase 3 turns on an HP floor (`KING_FLOOR` 8%, "UNBROKEN") and the **last stand**: a little one walks out (`stage: 'rush'`), he shields it (`'shield'`, 6.5s stunned, ×3 damage taken, floor off) — that's the opening. Attacks: `king_blow`, `rampart_break`, `crown_slam` (spawns rubble cover, cap 5), `royal_lance`, `scepter_rain`, `king_charge` (channelled, shares the golem_charge branch). Music `battle_king(_rage)`.
- **The twist:** killing him as the Hunter (never as the Hollowling) calls `startCutscene` → `g.phase = 'cutscene'`, `cutTick` (19s, `CUT_END`): HUNT COMPLETE + victory music, the camera drops to the little one's eye line, a dragon crosses beyond the gate, the King: "You know the way out. Get them there.", the Hunter pulls the weapon free: "I'm sorry. His army can't grow back.", then turns. **The Hunter is a hero to the end** (Garret, 2026-12-05): story cards are a hero's journey with no hints about the young, the Hunter's lines are duty and sorrow, never greed, and the ending must feel sad that the hero died. Enter/Space or the HTML SKIP button sets `g.cut.skip` (clicks never skip). `renderCutscene` draws the overlay.
- **The Hunter (boss 7):** `startMirror` rebuilds the state in place (`g.bid` 6 → 7, gtime restarts; the King's time is kept in `g.mirror.kingTime`). **The loop must use `g.bid`, never `selBoss`** for tick/render/music. The player is the **Hollowling** (`HOLLOW_WPN`, gear []); the Hunter is `MirrorState` — your own weapon/armour/abilities (`mirrorPick`: m_power, m_rain, m_slam, m_charge, m_whirl, m_bolt, m_surge, m_meteor, plus traps), HP `mirrorHp` (6000 × weapon × armour × gear tier). Courtyard walls (`MW`) of stones r26 with 30px gaps: little ones slip through, the Hunter (and a crowned Hollowling) only passes the breaches — `mirrorWall()` hard-clamps that. 10 kin spawn in the south and run for `MIRROR_EXIT`; the Hunter hunts them. The Hollowling falling = `mirrorRetry` (no losing ending; the Hunter heals 15%). The Hunter always dies: victory with `bid === 7` → the `'ending'` screen ("YOU DIED", SURVIVORS ESCAPED, `drawEndingScene` — the hero's grave marked by their weapon, dawn, white flag, dragon tease; music `lament` = the title theme slowed), unlocks the Hollowling, records the King time under boss 6. Music `battle_hunter(_rage)` (the title theme turned against you).
- **The Hollowling** (`WeaponId 'hollow'`): claws in reach, lantern-sling at range (no swapping), Q Lantern Toss (aimed), W Pile On! (5 biting buddies), E Burrow (aimed, untouchable, erupts for 140 + stun), R Little Big King (7s: bigger, ×1.8 dmg, ×0.5 taken). Free play: PLAY AS HUNTER / HOLLOWLING toggle on the prep screen once unlocked; its times never count for bests/boards.
- **Story mode:** menu ▶ STORY (primary) / ⚔ FREE HUNT. Screens `'story'` (chapter list) → `'story_card'` (`STORY[]` text, the Hunter's line) → prep (`storyMode`, target locked to the chapter) → victory "CHAPTER N COMPLETE" / NEXT CHAPTER. Save fields `story` (chapters done, 0–7), `minion`, `survivors` (device only). Free-play King is sealed until `story >= 6` (admins: everything open).
- Verified headlessly: bench `MIRROR=1 BOSS=6` (skips straight to the twist), `HOLLOW=1` (plays the Hollowling); on the emulator the live `GS` (`__G`) can be pushed to the cutscene by setting `king.floorOn = false; boss.hp = 1`.

**The Elder Dragon (boss 8) — the secret last fight, "How the Legend Was Made" (`arenaType: 'dragon'`, 60,000 HP, ~10-minute fight):** a flashback told to you — *"Did anyone ever tell you how you became a legend?"* — the tale of the legendary deed. **Not an origin story** (Garret, 2026-12-05): no "young hunter", "first hunt" or "before anyone knew the name" wording. It is a **secret**: until the King falls it is absent everywhere (Free Hunt carousel, Journal bestiary/armory, completion totals); the ending screen announces "SECRET UNLOCKED". In code the story slot is still the `PROLOGUE` const / `storyCh === 8`; its label is `THE LEGEND`. **Unlocks as soon as the Hollow King is defeated** (Garret, 2026-12-05) — in Story or Free Hunt: the King's death cutscene sets the saved flag `king` (`kingSlain`; `dragonUnlocked = isAdmin || kingSlain || storyProg >= 7`). That opens the secret chapter **right after Chapter VII (the Sealed Gate)** in the Story list (and a ✦ HEAR THE LEGEND button on the ending screen) and the Dragon in Free Hunt (`PICK` carousel = `[0..6, 8]`; boss 7 is never pickable). Winning the Prologue sets `storyProg = 8` (credits). It **dies for good** and dying **restarts the whole fight** (no checkpoints, by Garret's choice). The arena is **3600×2400** (`WW`/`WH` are now `let`, set at the top of `mkState`; always read them live), with ruined towers (`dragonTowers()`, boulder ids ≥ 900, drawn by `renderTower`). All Dragon code (`DragonState`, `dragon*` helpers, `drawElderDragon`, `renderDragon*`, `renderWhelp`) sits just above `/* BOSS AI */`; `dragonWorld()` runs every tick and owns its own attacks (the generic attack chain and phase thresholds skip `bossId === 8`).
- **The only tri-weapon hunt** (`isTriBoss`): a BLADE, BOW and STAFF slot (`selMelee` / `selRanged` (bows only) / `selMagic` (staves only)), fixed HP 175 + armour. `g.activeSlot` 0/1/2 = melee/ranged/magic. TAB/SWAP jumps straight to the weapon `dragonNeed(g)` asks for; keys 1/2/3 pick directly. Each hit's kind (`DKind`) comes from `HIT_KIND` (projectiles are tagged `proj.dk` with the slot that fired them; meteors count as magic), falling back to the active slot; `dragonGate()` applies the act's rules inside `dealDmgToBoss`. Each act ends at an HP floor (`D_FLOOR = [0, 51000, 36000, 21000, 0]`), so acts can't be skipped.
- **Act I — The Shadow:** it flies (strafing fire runs leave burning trails, volleys, bombs); only the BOW hurts its wings. Wings break → the crash set piece.
- **Act II — The Ground War:** it walks. BLADE on the legs builds stagger → it goes down; a STAFF breaks the rune ward on its head (1000); then the BLADE on the head (×3.0) while it's open.
- **Act III — The Burning Sky:** airborne again. STAFF breaks the heart runes, then BOW on the open heart; dives leave it pinned (`stuck`) for the BLADE; burning sectors and whelps (`Minion.drake`).
- **Act IV — The Last Stand:** stance rotation (`D_STANCES`, shown on the HUD) while the floor collapses into the abyss.
- **Dragon combat rework (Garret, 2026-12-05 — "the main challenge is staying alive"):**
  - **Hit anywhere:** `dragonCircles(g)` = its whole body (barrel, neck, skull/snout, six tail circles, spread wings, legs) as circles in drawn (lifted) space; `dragonSurf(g, pos)` = nearest-surface distance. Projectiles, melee swing, auto-aim, whirlwind, charge, sky arrows and abilities all test against it (never `b.pos` + size). `HIT_AT` carries the impact point to the damage number / wing selection. Rule: if a hit visibly touches it, it registers. Weapon rules (`dragonMult`) are now *bonuses*, not walls: anything that lands chips (×0.3–0.85), the right weapon bites hard; the only hard 0 is a blade vs a flying dragon ("TOO HIGH").
  - **Clear air/ground state:** `dr.air` (hysteresis on `alt` 0.2/0.4) → HUD pill ▲ AIRBORNE / ▼ ON THE GROUND (centre, under the weapon row), a short banner when it flips, and an off-screen arrow when it is out of view. Act IV's ranged stance hovers at alt 0.5 so it reads as flying.
  - **Smooth flight, outside the walls:** it has `spd` + `heading` and flies like a flyer. Free flight = `dragonCruise` (turn-rate-limited pursuit of a point ahead on an orbit; decel 1500 after a pass). Strafe / dive / crash / land ride `dragonPathMake` paths — a turn-limited (radius `R` 380–450) simulated pursuit, never a kink — with a speed ramp (`dr.path`, `dragonPathStep`) so nothing lurches or teleports. Strafe = the approach is a pursuit to where you stand and its last 520px (dead straight, locked) is the lane; flies up to ~650px past the walls to wheel round (`gp` clamp ±1700/1500). Bench check (`dz/dy`-style): max heading change ~4 rad/s, no frame > 1800px/s. **Never snap `dr.gp` or use exponential-approach movement on it again** — that was the corner teleport.
  - **Overhead = no shove:** the generic boss-body push is skipped for the Dragon; the strafe pass damages (lane only) with `knock=false`. Knockback exists only on telegraphed blows (claw/bite/tail/stomp/gust/dive/set-piece shocks). `dragonBody` still blocks you when it is grounded.
  - **Fire from the mouth:** `dragonPts().mouth` (lifted) / `mouthG`. Breath: head swings to the sweep start during the wind-up, then the jet leaves the mouth along `dr.heading` and the head sweeps — the cone damage uses the same origin/angle (half-angle 0.17, narrower than the drawn flame). `drawDragonFlame` = billowing puffs + white-hot core; `renderDragonFlame` draws it over the body (also a short jet during strafes). `dr.neck` is now shared by the pose and `dragonPts`.
  - **Massive damage (`D_DMG` knob via `dd()`):** claw 78, bite 92, tail 66, stomp 68, strafe 70/78, volley bomb 54/60, breath 40/tick, dive slam 105, gust 26, roar 24, crash/rise/land shocks 85/70/90, fire zones ~22–26 dps, burning sector 34/s. Dodge (i-frames) and Mana Shield are the answers.
  - **Hit-back pressure:** after every big attack it is OPEN (`dr.punish`, 1.7s: ×1.5 damage, green "! OPEN — HIT IT !" pill); attack gaps are shorter (≈0.6–1.7s) and act IV chains. To keep a 10-minute fight survivable with massive hits: `D_LEECH` (0.35 HP per landed hit) and `D_ACT_HEAL` (50% max HP at each act break — crash/rise/land). Tune those first if it feels too hard/easy.
- **Scale (Garret wants it grand / epic / legendary):** `DS = 1.55` multiplies the whole dragon — `dragonPts` (body, wings, head, legs, lift), the shadow, body collision, and every body-tied attack range + its telegraph (claw/tail/bite/stomp/dive/strafe; breath reach `D_BR`). Change size only via `DS`. The opening ~10s is a reveal: it circles in low (first attack at 9.6s), roars at 5.6s and a **THE ELDER DRAGON** title card slams in (`renderDragonHud`); wing downbeats shake the screen. Boss `size` 200.
- Camera: zooms out (0.44–0.55) and leans toward the dragon (hard lean in the opening); the hunter draws at `playerScale` 1.4. Death: a 5.5s crash (`bossDeathAnim`). Music `battle_dragon` / `_rage` / `_final`; Sfx `dragonRoar`, `stomp`. Free-play runs post to `BossRun` like the others (API boss range **0–6 and 8**).
- **Rewards (both on the first kill):** **Dragon Tooth Dagger** (`dragon_tooth`, melee/sword base, ×1.6 dmg, attack cooldown ×0.62, every 4th hit bursts in dragonfire for +120) and **Dragonscale Armour** (`dragon_armor`, ×0.70 damage taken, +25 HP, immune to fire zones; the `'dragon'` look: wing cape, horned skull helm, molten heart — Garret wanted it "really really cool", not the best defence).
- Bench: `BOSS=8 GOD=1 BEST=1 node bench.mjs` (god bot wins in ~450–610s); `dshot.mjs`-style renders can drive `dragonDown`/`startDragonSet` for screenshots.

**Balance anchor (Garret, 2026-12-06):** with the BEST gear the Spider Queen should die in ~40–45s (bench: `BOSS=0 GOD=1 ARM=none WEAP=<loadout id> node bench.mjs <runs>`; `HPX=` scales boss HP). Best melee (Dragon Tooth, Drake, Katana, Thunder) all land ≈40–42s, best ranged ≈50s, starter sword ≈62s. Weapon knobs: `gearDmgMult` (tooth 1.25 ×1.0 cd, drake 1.75, katana 1.4, mace 2.1 ×1.3 cd, thunder 1.0 + 150 proc, storm bow 2.0, fire staff ×2.4 bolt, warden staff ×2.3 + ×1.3 all dmg). God-bot best-gear times: Spider 42, Drake 52, Griffin 68, Wyrm ~65, Golem 79, Warden 116, King ~95, Dragon ~450+. Raised Spider (5,160→6,190) and Wyrm (6,240→8,400) HP to fit — never lower boss HP. `BEST_ERA` bumped to 3 (device best times reset, gear kept).

**New boss gear (Garret, 2026-12-06):** Faultbreaker drops `stone_heart` (now HEAVY: −50% dmg, +50 HP, no knockback, **−20% move speed**), `quarry_stalker` (light ranged armour: +30% ranged/spell dmg, −25% dmg taken, +10% speed) and `ninja_katana` (very long reach, ×1.5 dmg, ×0.8 cooldown). The Hollow Warden drops `warden_aegis`, `warden_staff` (staff base; spirit bolts ×1.55, splash, ×0.85 cooldown) and `warden_robes` (mage armour: abilities recharge ×1.35, +20% ranged dmg, −15% dmg taken, +20 HP). The Hollow King drops `king_mace` (×2.1 dmg, ×1.5 cooldown, 12% stagger) and `hollow_crown` — **both granted when the King's death cutscene starts**. The Crown makes you a ghost: `g.god = godRef.current || gear.includes('hollow_crown')`, so no damage, and every best-time/leaderboard/run-post check uses `g.god` (never `godRef`) so ghost kills never record. Crown flavour text: "I thought you and the king died." New looks reuse base armour branches (`armourId` picks the palette), weapons have `mace`/`katana`/`warden_staff` wid branches in `renderPlayer`.

**Completion, menus & settings (the game is complete — the Dragon is the final monster, per Garret 2026-12-05):**
- **Hunter's Journal** (`screen 'journal'`, main menu 📖 button): BESTIARY (bosses 0–8: lore, HP, best time; locked until reached in the story) + ARMORY (every `GEAR_DEFS` entry, locked ones say which boss drops them, plus the Hollowling). **Completion %** = story chapters (8, incl. the Prologue) + Free Hunt kills with a best time (`PICK`, 8) + gear owned + the Hollowling — `compParts` / `compPct`, shown on the menu button too.
- **Credits** (`screen 'credits'`): offered as ✦ ROLL CREDITS on the Prologue's story victory, and from the Journal once `storyProg >= 8`. A 75s CSS roll (SKIP button) → "THE HUNT IS COMPLETE" card with the completion %.
- **Settings** (main menu ⚙ modal + a ⚙ drawer in the pause menu): master / music / effects volume sliders + screen shake, saved in localStorage `bh-settings`. Audio: `Sfx` now routes SFX through `sfxBus` and music through `musicBus` under `master`; `Sfx.setVolumes(master, music, sfx)` (0–1). Screen shake is the module flag `SHAKE_ON`, read in `render`.
- **First-hunt tips**: story Chapter I only, until that first fight ends (save field `tut`). Driven from the RAF loop (`tutRef`: move → auto-attack → dodge on the first telegraph → abilities → low HP), shown as a small HTML card (bottom-centre on touch, top on desktop).
- Every full-screen root `<div>` carries `key={screen}` — otherwise React reuses the previous screen's scrolled container and fixed children (e.g. the credits' SKIP) end up off-screen.

**Telegraphs & fairness:** every boss attack has a wind-up (`telegraphs` map in `startBossAttack`, min ~0.95s so all attacks are dodgeable) rendered by `renderTelegraph` (ground rings, cones, lines, charge aura, a floating `!` for `BIG_ATTACKS`) plus a warning sound.

**Player feedback:** taking damage is layered and loud — a punchy full-screen flash + red vignette (`g.playerDmgFlash`), a brief hitstop on every hit, a flashing player HP bar (`g.hpBarFlash`), bigger red `-N ▼` damage numbers, and **status-effect auras** in `renderPlayer` (a themed glow + rising motes while standing in a damaging hazard zone; a cyan frost envelope + chill ring + orbiting crystals while `slowTimer > 0`).

**Death & defeat:** a cinematic player-death sequence (`player_dying` phase — slow-mo hitstop, death shockwave, slammed "YOU DIED" + "SLAIN BY THE <BOSS>") plays, then the **animated defeat screen** (`defeatCanvasRef` — a fallen memorial blade with an ember pool, drifting boss-element-coloured ash, a rising soul wisp, blood vignette) with staggered text + a "You lasted Xs" stat.

**Audio — the `Sfx` module (synthesized, no files):** an IIFE near the top of the file. `Sfx.x()` methods for SFX (swing/shot/cast/hit/crit/hurt/dodge/warn/roar/explosion/meteor/etc.), throttled and routed through a master gain. It also contains a **procedural music engine**: `TRACKS` (menu, per-boss battle themes, `battle_final`, victory, defeat) scheduled on the audio clock; `Sfx.playMusic(name)` / `Sfx.stopMusic()`. The in-game **SOUND ON/OFF** button toggles the master gain (covers music + SFX). Audio unlocks on first user interaction (browser autoplay policy).

**Adding to the game:** a new boss attack = add to a pool in `selectBossAttack`, a telegraph time + `data` in `startBossAttack`, a resolve branch in `resolveBossAttack`, and a `renderTelegraph` branch. A new weapon look = a `LOADOUT_WEAPONS` entry + a `wid` branch in `renderPlayer`. A new sound = a method on the `Sfx` return object. Always `npm run build` before pushing — the file is large and easy to typo.

## Pirate Carnage mini-game (`/skills/fun/pirate-carnage`)

A second self-contained **canvas action game** (Twisted Metal × Vampire Survivors on the ocean) in one client component. No assets; hand-drawn canvas + synthesized Web Audio (`Sfx` IIFE with a reverb send, SFX, and a procedural music engine — `TRACKS`: menu/battle/boss/final/victory/defeat). Solo or local 2-player co-op.

- **Module-scope `tick(g, dt, keys, edges)` + `render(ctx, g)`**, with a `GS` interface built by `mkState(builds)`. The React component owns the RAF loop and `screen` state (`menu | playing | victory | defeat`).
- **Ships:** 4 builds (Inferno/Tempest/Ironclad/Cutlass). Shared `drawShip()` (with `shadeHex()`) draws a galleon; enemy `variant` tweaks it (warship = 3 cannons, cult = eye-rune sail); suicide enemy is a powder barrel. Player auto-fires; **Space/`.` = torpedo** (the only secondary — the old "E" ultimate was removed; 8 starting torpedoes).
- **Boss gauntlet (in order):** Kraken → Leviathan → Flying Dutchman → **Poseidon** (final; has an enrage phase < 40% HP). The Siren/mermaid boss was removed. Each boss = a `tick<Boss>` + `draw<Boss>` + entries in `bossVulnerable` / `bossPointMult` / the `tickBoss` & `render` dispatchers / `handleBossDying` chain / `startBossDeath`. A guaranteed repair + 2 loot drops spawn between bosses.
- **God Mode / invincibility:** `g.god` is set from the component each frame; `hurtPlayer()` early-returns when true. Leaderboard score is submitted on win/sink via `/api/minigame/score`.
- **Touch devices:** an on-screen joystick + BOOST + 🚀 buttons (`TouchControls`) appear during play; auto-pauses on tab blur; HTML pause menu (Resume / Quit).
- Bosses, ship art, and SFX are verified by rendering to a PNG with `@napi-rs/canvas` (install `--no-save`, render in a temp script, inspect, then port the identical code in — `next build` cannot show canvas output).

## Sunset Drift mini-game (`/skills/fun/sunset-drift`)

A self-contained **top-down arcade street racer** (sunset coastal-highway theme) in one client component
(`src/app/skills/fun/sunset-drift/page.tsx`). No assets — hand-drawn 2D canvas + synthesized Web Audio.
Built on the same architecture as Boss Hunter / Pirate Carnage; keep new work inside the file. It is
**standalone** — no XP/leaderboard/God Mode wiring; progress is saved to **localStorage** (`sd-save` for
coins/career-stage/owned-parts/per-car garages/unlocked cars; `sd-sound` for mute).

**Architecture (module scope):** `Sfx` IIFE (synth SFX + procedural music `TRACKS`: menu/race/turbo/victory/
defeat, plus a **persistent engine drone** via `engineStart/engineSet/engineStop` whose pitch tracks rpm, and
a looping **tyre-screech** via `screechSet/screechStop`). `GS` interface; `mkState(trackIdx, car, garage,
rivalIdxs)`; module-scope `tick(g, dt, keys, edges)` + `render(ctx, g)`. The React component owns the RAF loop
and `screen` state (`menu | garage | select | taunt | playing | finish`), keyboard/touch input, pause-on-blur,
and persistence.

**Driving model:** arcade physics — velocity vector decomposed into forward/lateral relative to `heading`;
lateral velocity is damped by grip (much less while handbraking → drift). Drifting + near-misses + big air fill
the **nitrous** meter; nitrous adds forward force + raised top speed + camera shake/zoom/speed-blur + roar. Cars
have per-vehicle stat personalities (`CARS`), tuned further by performance parts (`statFor()`).

**Tracks (`TRACK_DEFS`):** closed-loop centerline point arrays + width, built by `buildTrack()` (precomputes
cumulative `along` distances). `progress()` projects a point onto the main path **and** the optional shortcut
(taking the sand shortcut yields faster `along` progress). Features: traffic cars, ramp **jumps** (`def.jumps`
segment indices → `z`/`vz` launch), a **shortcut** branch, static obstacles, checkpoints via `along`/lap-wrap
detection. Camera is **rotating** (player points up): `render` translates to player, rotates by `-PI/2 - heading`.

**Rivals (`RIVALS`):** 4 bosses (MIRAGE drift / BRUNO blocker / VOLT nitro / APEX tech), each with a catchphrase,
signature color/custom car, AI profile (`aiInput()` — look-ahead racing line, curvature-based braking/drifting,
rubber-banding, personality quirks like the blocker swerving at the player), and a pre-race taunt screen.

**Garage:** `GaragePanel` — buy/equip cosmetics (paint/finish/rims/kit/spoiler/hood/underglow/vinyl/tint/
headlights, all visible top-down via `drawCar()`) and performance parts (engine/tires/turbo/weight) with coins;
live preview canvas. Career ladder (`CAREER`) = events (track + rivals + guaranteed unlock); winning advances
the stage and grants the unlock. Every finish awards coins (place-scaled) so a race never feels empty.

**Verify before pushing:** `npm run build`; the car/track art can be sanity-rendered to PNG with `@napi-rs/canvas`
(`drawCar`/`drawRoad` are pure) since `next build` can't show canvas output. Watch for `react/no-unescaped-entities`
(use `&apos;`/`&ldquo;` etc. in JSX text — rival catchphrases use the `ʼ` modifier-letter apostrophe in data strings).

## Adventure page (`/skills/travel`)

Static content lives in code, only user quest state is in the DB (`AdventureQuest`, photo in its own column and never selected in list queries — Neon transfer quota).

- `src/lib/adventures.ts` — adventure pool (`ADVENTURES`). `mystery` adventures are **wheel-only**: `rollAdventure()` excludes them; the hint shows until the user accepts, then the title/desc reveal.
- `src/lib/adventure-roll.ts` (D20 → rarity, filters), `adventure-time.ts` (sun/moon timing + `.ics`), `sun.ts` (pure sun/moon math, Central-time helpers), `adventure-pack.ts` (**pack-for-me lists**: every adventure id MUST have an entry in `PACK`; `packFor()` adds season/time-of-day/kid/drive extras).
- `AdventureRoller.tsx` — roller + My Quests + postcards + offline mode. `AdventureWheel.tsx` — spin-the-wheel; the Mystery Destination sliver is exactly `MYSTERY_ODDS` (1%) of the wheel and announces accepted quests via the `adv-quest-added` window event. `PackList.tsx`, `PostcardModal.tsx` + `src/lib/postcard.ts` (pure canvas drawing — render in Node with `@napi-rs/canvas` to eyeball it; use the *real* Press Start 2P width, a fallback font hides overlaps).
- **Offline mode** is opt-in per signed-in user: `public/adv-sw.js` caches only `/skills/travel` (navigations) and `/_next/static/`, only after the user turns it on; `offline.ts` also keeps a localStorage quest snapshot. A **logged-out visit purges** the cache + unregisters the worker (shared-device privacy). Accept/complete/cancel need a connection; rolling, wheel, pack lists and calendar export work offline.
- Fishing page: `fishing/conditions/GearUp.tsx` (links + saved checklist) sits in the middle of the forecast card; its jump links target `#fishing-spots`, `#tackle-box`, `#catch-log` and hide themselves when a target section is hidden.

- **Member-submitted adventures:** `AdventureSubmission` table (PENDING → APPROVED/REJECTED, admin sets rarity). Approved rows become `community-<id>` adventures: `registerCommunityAdventures()` (in `adventures.ts`, idempotent) merges them into `ADVENTURES`/`ADVENTURE_BY_ID` on the server in `page.tsx` and on the client in `AdventureRoller`; the quest API routes resolve ids with `findAdventure()` (`adventure-community.ts`) so they work too. `SubmitAdventure.tsx` is the form + admin review queue; API under `/api/adventure/submission`.
- **`AdventureSecrets.tsx`:** the wandering pixel critter (catch → `POST /api/adventure/creature` → `ADVENTURE_CREATURE` XP, 3/day cap in `XP_COUNT_LIMITS`) and six easter eggs (Konami, typed words `smores`/`bigfoot`/`nat20`, night owl 12–5 AM Central, 5 critters caught) tracked in localStorage `adv-secrets`. Keyboard secrets ignore typing in inputs.

## Common tasks

**Run locally:**
```
npm run dev
```

**Push DB schema changes:**
```
npx prisma db push
```

**Edit homepage content:** Log in as admin → click the ⚙ gear button (bottom-right) → Edit Page. Or go directly to `/admin/builder`.

**Reset homepage to defaults:** POST `/api/admin/builder/reset` (admin only) — deletes all home `PageBlock` rows and re-migrates from `SiteSetting` data.

**Add a blog post:** Create `content/posts/your-slug.mdx`:
```
---
title: Post Title
date: YYYY-MM-DD
description: One-line summary shown in the post list.
---
Your content here.
```

**Add a project:** Use the Projects block in the builder, or directly edit the `project` DB table via admin.

**Add a quest:** Use the Quest List block in the builder, or go to `/admin/quests`.

**Add a trivia question:** Edit `src/lib/trivia-questions.ts` — follow the existing `TriviaQuestion` shape.

**Update profile photo:** Log in as admin → `/admin` → Settings tab → upload photo (max 2 MB, stored as base64 in `SiteSetting` DB table).

**Add a new block type:**
1. Add the type string to `BlockType` in `src/types/builder.ts`
2. Add a config interface and include it in `AnyBlockConfig`
3. Add metadata to `BLOCK_META` and defaults to `getDefaultConfig`/`getDefaultStyles` in `src/lib/block-defaults.ts`
4. Create `src/components/builder/blocks/YourBlock.tsx`
5. Add a `case` to `src/components/builder/BlockRenderer.tsx`

**Deploy:** `git push` — Vercel auto-deploys from `main` via GitHub. Build command: `prisma generate && next build` (set in Vercel project settings).

**Build check before pushing:**
```
npm run build
```

**Smoke-test runtime for layout / dynamically-rendered changes:** `next build` only *compiles* — it does NOT execute the homepage, the `SkillsPanel` sidebar, or other `force-dynamic` pages, so a runtime crash in them passes the build and then 500s in production. Because `SkillsPanel` renders in the root layout, a crash there takes down **every** page. For changes to the layout, sidebar, homepage data-loading, or anything dynamically rendered, run a real production server and curl pages before pushing:
```
npm run build && npm start    # then: curl -s -o /dev/null -w "%{http_code}" http://localhost:3000/ (and /privacy, /skills/fun)
```

**Make a super admin:** Admin → Users → "Super Admin" on the account, then log out/in. (Or set `role = 'SUPERADMIN'` in the DB.)

## DNS setup (garretperez.com)

Domain uses **Netlify DNS** (nameservers: dns1-4.p03.nsone.net) but the site is hosted on **Vercel**. DNS records in the Netlify dashboard:
- `garretperez.com` → A → `76.76.21.21` (Vercel IP)
- `www.garretperez.com` → A → `76.76.21.21` (Vercel IP)

Vercel is configured with both `garretperez.com` and `www.garretperez.com` as aliases (www is primary — garretperez.com redirects there). To manage DNS, log into app.netlify.com → Domains → garretperez.com → DNS settings.

## Known gotchas

- **Windows EPERM on `prisma generate`**: Dev server locks `query_engine-windows.dll.node`. Stop the dev server before running `npm run build` locally. Vercel builds are unaffected.
- **`(prisma as any)` casts**: Required for models added after the initial Prisma client snapshot (PostUpvote, UserBadge, SkillVisit, Announcement, SiteSetting, PageBlock). Run `npx prisma generate` after any schema change.
- **Admin credentials**: NEVER hardcode in source. Use `SETUP_ADMIN_USERNAME` / `SETUP_ADMIN_PASSWORD` env vars and visit `/api/setup` once to create the account.
- **netlify.toml exists** in the repo but is unused — the site deploys to Vercel, not Netlify. Do not add Netlify-specific build config.
- **Unescaped entities in JSX**: Apostrophes inside JSX text (e.g. `I'm`) must be escaped as `&apos;` or the ESLint `react/no-unescaped-entities` rule will fail the build. Always use `&apos;` for `'` and `&quot;` for `"` in JSX text nodes.
- **Tiptap SSR**: TiptapEditor must be loaded with `dynamic(() => import(...), { ssr: false })` — it is browser-only.
- **Nested DndContext**: The About Me bubble editor uses its own `DndContext` (independent of the builder canvas DndContext). This is intentional and supported by @dnd-kit.
- **AboutBlockConfig legacy format**: Old DB records may have `bio1/bio2/bio3` fields instead of `bubbles[]`. The `normalizeCfg()` function in `AboutBlock.tsx` handles this at read time — never strip the optional legacy fields from the type.
- **`@tiptap/extension-text-style`** exports `TextStyle` as a named export, not default. Import as `import { TextStyle } from '@tiptap/extension-text-style'`.
- **Mobile overflow — CSS grid**: Plain `1fr` track uses `minmax(auto, 1fr)` which lets content stretch columns. Always use `minmax(0, 1fr)` for mobile grid tracks, and add `min-width: 0` to grid items. Without this, parchment blocks (About, Projects, XP Guide, etc.) overflow the viewport.
- **Mobile overflow — inline styles**: `overflow: visible` on a grid item is not overrideable by a plain CSS rule — requires `!important` in the media query. The mobile CSS uses `overflow: hidden !important` on `.content-grid > div` to hard-constrain blocks regardless of inline styles.
- **iOS Safari overflow**: Requires BOTH `html { overflow-x: hidden }` AND `body { overflow-x: hidden }` — just `body` alone is insufficient.
- **Tiny font sizes**: Labels using inline `style={{ fontSize: X }}` cannot be targeted by mobile CSS bump rules. Convert to Tailwind `text-[Xpx]` classes so the `@media (max-width: 767px)` overrides apply.
- **Neon data-transfer quota = whole site looks wiped (but data is safe)**: if every feature suddenly shows empty (no users/posts, levels "reset", fishing/garden/wine all blank), the first suspect is the Neon **data-transfer quota**, not a code bug or data loss. Queries fail with `ERROR: ...exceeded the data transfer quota`; most pages catch DB errors and fall back to empty, so the entire site appears blank. A transfer quota blocks reads — it does **not** delete rows. Fix = upgrade the Neon plan (on the *same* project the connection points to, or via Vercel→Storage if Neon was added through the Vercel integration). Verify with a read-only `prisma.*.count()` script that loads `.env.local` manually.
- **`next build` passing ≠ production works** for dynamic pages — see "Smoke-test runtime" under Common tasks. A failed attempt to wrap `SkillsPanel`/homepage queries in `unstable_cache` compiled fine but 500'd every page at runtime; it was reverted. Re-attempt such caching only with a local `npm start` smoke test first.
- **DB-touching API routes must be dynamic**: a parameterless `GET` route handler that queries the DB (e.g. `/api/setup`) gets *executed at build time* and fails the build. Add `export const dynamic = 'force-dynamic'` to any route that reads/writes the DB without already depending on request data.
