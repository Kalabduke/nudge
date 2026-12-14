# Nudge

Made by Kaleab Abduke.

A calm to-do app over a full-bleed landscape: a white sidebar with search,
Smart Lists (Inbox, Today, Upcoming, Starred, Completed) and your own lists
with icons and colours, and a main column with a frosted add bar, a date
filter, a tag filter, tasks grouped by due date and a detail drawer.

Tasks have subtasks (a progress ring on the row), priority flags, coloured
tags, repeats (daily, weekly, monthly or every N days/weeks/months), notes
and a due date. Drag rows to reorder them, or drop one on a sidebar list.
⌘K / Ctrl K opens a command palette for every action and list. The footer
switches between four illustrated backgrounds (Dusk, Day, Night, Snow) with
a crossfade, and Settings has tags, JSON import/export and shortcuts. It
runs entirely in the browser; everything is saved to `localStorage`, so there
is no sign-in or database.

## Windows, Linux and Android builds

```sh
bun run windows    # release/Nudge-Setup-0.1.0.exe
bun run appimage   # release/Nudge-0.1.0-x86_64.AppImage
bun run apk        # release/Nudge-0.1.0-android.apk (also the debug APK in android/)
```

**Windows.** `bun run windows` builds an NSIS installer. On Linux it is built
without Wine, so `signAndEditExecutable` is off: the app runs fine but the
`.exe` keeps the default Electron icon and file details. Build it on Windows
for the Nudge icon, or install Wine and remove that option.

**Linux AppImage.** `electron/main.cjs` is a small Electron shell: it serves
`dist/client` from a private `tasky://` origin (so `localStorage` survives
restarts) and opens in its own window. `electron-builder` packs it into one
file. Make it executable and run it:

```sh
chmod +x release/Nudge-0.1.0-x86_64.AppImage
./release/Nudge-0.1.0-x86_64.AppImage
```

**Android app.** `capacitor.config.ts` wraps the same `dist/client` build;
`android/` is the native project. The Capacitor CLI needs **Node 24 or newer**
(the app itself does not). The build needs the Android SDK and JDK 21.

```sh
npx cap sync android
cd android && ./gradlew assembleDebug
adb install -r ../release/Nudge-0.1.0-android.apk
```

Reminders: in the Android app open Settings → Reminders, turn them on and pick
a time. The app gives each open task with a due date one notification at that
time on its due day, through `@capacitor/local-notifications` and Android's
alarm clock, so the app does not need to stay open. Android 13 and newer ask
for the notification permission the first time. The browser and the AppImage
version show the setting but send no notifications.

## Background from the gallery

The background picker (sidebar footer or Settings → Background) has four
illustrated scenes and **From this device**. The picture is shrank to at most
3200 px wide, saved as a high-quality JPEG in IndexedDB, and shown whole
(`object-contain`, with a blurred copy behind it) so nothing is cropped. A
10 MB limit keeps picker input sane. The Android app opens the system photo
picker. Larger pictures are re-encoded at a lower quality only when the data
URL would pass 1.5 MB, which keeps account sync under the server's row limit.

## Export and import

Settings → Data exports JSON. The file holds tasks, lists, tags, settings and
the custom background picture, so importing it on another device restores the
app as it was: same task ids, original created dates and completed dates. On
Android the export goes through the share sheet; import opens the file picker.

## Accounts and sync

Nudge has its own sign-in and sync on Freebuff Sites (Worker + D1):
`site.json` holds the site id and URLs. Sign in from Settings → Account with
Telegram or Google; the server returns a bearer token that the device keeps in
`localStorage`, and each account has one JSON document in D1.

Setup for the live site (Sites → Secrets, never in the repo):

- `TELEGRAM_BOT_TOKEN` — from @BotFather (`/newbot`).
- `TELEGRAM_BOT_USERNAME` — the bot name without @ (public; the login widget
  needs it). In BotFather run `/setdomain` and give the site domain.
- `GOOGLE_CLIENT_ID` — an OAuth **Web application** client from Google Cloud.
  Add `https://tasky-ovgbgk.freebuff.site` to Authorized JavaScript origins.

Endpoints: `GET /api/config`, `POST /api/auth/telegram`, `POST
/api/auth/google`, `POST /api/auth/logout`, `GET /api/me`, `GET|PUT
/api/data`. Tables are created on first use. Sync is last-write-wins: the
latest save wins, and a device pulls the account's data when it starts or
regains focus.

Accounts work in the browser and the installed PWA (Android Chrome included).
The APK, AppImage and Windows app load bundled files and use the live site for
API calls; Google blocks its sign-in inside app web views, so use the web app
for sign-in on a phone.

## App images and install

`public/manifest.webmanifest` and `public/sw.js` make Nudge a real installable
app with offline support. The icons live in `public/icons/` and come from
two source SVGs:

- `app-icon.svg` — the rounded icon used in the browser, the web app and
  desktop shortcuts.
- `app-icon-maskable.svg` — full-bleed artwork for Android's adaptive icons
  (the check mark stays inside the safe circle).

Bump `CACHE` in `public/sw.js` after changing shell files, or installed copies
keep the old shell.

Install it from the app (Settings → App → Install Nudge), or with the browser
menu:

- **Windows / Linux / macOS:** Chrome or Edge, address-bar install icon (or
  menu → Install Nudge). It opens in its own window and gets a Start menu or
  desktop shortcut.
- **Android:** Chrome → menu → Add to Home screen. It opens full screen.
- **iPhone / iPad:** Safari → Share → Add to Home Screen.

## Run it

```sh
bun install
bun run dev        # http://localhost:5173 (Vite + the Worker in workerd)
bun run build      # dist/client (assets) + dist/tasks/index.js (Worker)
```

Keyboard: `⌘K`/`Ctrl K` opens the command palette, `n` adds a task, `/`
searches, `[` shows or hides the sidebar, Space on a focused row completes it,
Enter opens it, Alt ↑/↓ moves it, Escape closes things. In the add bar,
`#tag` tags the task and `!high` / `!med` / `!low` (or `!!!`) sets priority.

## Edit it

- `src/data.ts` holds the app name, every string, the Smart List definitions
  and their empty-state copy, list icons, scenes, priorities, the date filters
  and the three starter tasks. Start there.
- **Background**: the landscape is an illustrated SVG
  (`src/components/Landscape.tsx`, generated from a seed so it never changes)
  with four palettes; `Scenery.tsx` crossfades between them. To use real
  photography, put a wide image in `public/images/` and set `BACKGROUND_PHOTO`
  in `src/data.ts` to its path, e.g. `'/images/valley.jpg'`.
- `src/app/store.ts` is the data layer: task, list, tag and prefs types, the
  reducer (repeating tasks spawn their next occurrence on completion), the
  `localStorage` key (`tasky:v2`, migrating `tasky:v1`) and which tasks each
  view shows. `normalizeState` validates saved data and imports. To sync
  across devices, replace `load`/the save effect with calls to an API route in
  `src/worker/index.ts`.
- `src/app/*` are the screens: `Sidebar`, `AddTaskBar`, `TaskView`,
  `CompletedView`, `TaskRow`, `TaskDrawer` (with `Subtasks`, `RepeatPicker`,
  `TagPicker`), `TagFilter`, `CommandPalette`, `SettingsSheet`,
  `BackgroundPicker`, `ListAppearance` and `dnd.tsx` (pointer drag and drop: mouse
  drags after 6px, touch after a long-press). `src/App.tsx` wires them
  together.
- `src/lib/` has dates, motion tokens, quick-add parsing and JSON import/export.
- `src/styles.css` holds the design tokens.

### Fonts, colours and calendar

Settings → Style picks one of three fonts (Nunito, Inter, Lora) and one of six
accent colours. `src/lib/theme.ts` holds the options and writes CSS variables
on `<html>`; `src/app/prefs.tsx` gives components the current preferences.

Settings → Calendar switches date display to the Ethiopian calendar. The
conversion, month names and grids come from [Kenat](https://kenat.et)
(`src/lib/ethiopian.ts`); task dates are still stored as Gregorian keys. The
date picker, task badges and the drawer follow the choice. Amharic glyphs use
Noto Sans Ethiopic.

### Tokens

| Token | Use |
| --- | --- |
| `--color-ink`, `ink-2`, `muted`, `faint` | Text, strongest to quietest (muted passes AA) |
| `--color-line`, `line-strong`, `hover`, `active` | Borders and sidebar item states |
| `--color-inbox` / `today` / `upcoming` / `starred` (+ `-2`) | Smart List hues; the `-2` is the top of each chip gradient |
| `--color-*-ink` | Text-safe (AA on white) hues for coloured labels |
| `--color-teal`, `rose`, `green`, `slate` | Extra list and tag tones |
| `--radius-field`, `radius-item`, `radius-panel` | Inputs, sidebar items, popovers |
| `--duration-*`, `--ease-*` | Motion tokens (mirrored in `src/lib/motion.ts`) |
| `--shadow-row`, `shadow-pop`, `shadow-panel` | Task rows, popovers, the drawer |
| `glass`, `frost` utilities | Liquid glass for task rows, the add bar and small controls over the photo |
| `glass-panel`, `glass-sheet` utilities | Sidebar and menus (lighter frost); the drawer, dialogs and popovers (more white so text stays readable) |
| `text-photo` utility | White text with a soft shadow for labels on the photo |
| `hit-40` utility | Grows a small control's pointer target to 40×40 |

### Components (`src/components/`)

`IconChip` (round gradient icon), `IconButton`, `Button` (five variants, two
sizes, loading), `Checkbox` (the tick draws itself), `StarButton` (springs
on), `SearchField`, `TextInput`/`TextArea`, `SegmentedControl` (frost or
solid; sliding thumb), `Popover` (viewport-aware), `Menu` items,
`DatePicker`, `TonePicker`, `Stepper`, `DueBadge`, `TagChip`, `PriorityFlag`,
`ProgressRing`, `Kbd`, `Spinner`, `EmptyState`, `SectionLabel`, `Toast`,
`Modal`, `Drawer`, `Landscape` and `Scenery`. `useOverlay` gives every
overlay the same behaviour: focus moves in and is trapped, Escape closes only
the top one, focus returns to the trigger. Tone gradients live in `tones.ts`.


Motion uses `motion`: rows enter with a stagger, completing a task ticks and
strikes it, then the row collapses into Completed with an Undo toast; the
sidebar animates its width; popovers, the palette and the drawer spring in;
the drag ghost tilts and shrinks over a sidebar list; backgrounds crossfade.
Everything respects `prefers-reduced-motion`.

The Worker serves `GET /api/health` (200), answers other methods there with
405 and any other `/api/*` path with a JSON 404.

## Deploy with Freebuff Sites

`deploy.json` already points at the build output. After `bun run build`, deploy
it with the `sites_deploy` tool (or the Sites API) from this directory.
