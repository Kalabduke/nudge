# Nudge Tasks

**Nudge Tasks is a free, calm to-do list and task manager.** It works in the browser, as an installable web app, and as Windows, Linux and Android apps. Smart lists, due dates, reminders that fire when the app is closed, tags, checklists, team spaces and AI help. No ads. No card.

Live app: https://tasky-ovgbgk.freebuff.site
GitHub: https://github.com/Kalabduke/nudge-tasks

## Why Nudge Tasks

- **Free and calm.** Every feature is free. No ads, no streak guilt, no red badges.
- **Everywhere.** One set of tasks on the web, Windows, Linux and Android, with offline copies.
- **Reminders that arrive.** Android alarms, a desktop tray process, and web push. Times show AM/PM.
- **Made for real work.** Team spaces with roles, file sharing, checklists, board and timeline views, automations.
- **Open.** MIT license. JSON import and export. Your data is yours.

## What it does

- **Smart lists:** Inbox, Today, Tomorrow, Next 7 Days, No Date, Starred, Completed, Archived and **My Work**.
- **Tasks:** title, notes, due date, reminders, priority, tags, subtasks with a progress ring, repeating tasks, custom fields, assignees and votes.
- **Views:** list, board with drag-and-drop between date columns, and a timeline.
- **Reminders:** system notifications, Android alarms that work with the app closed, closed-window reminders on desktop, and web push for installed web apps.
- **Team spaces:** share one set of tasks. Roles are owner, editor, uploader and viewer. Invite with a code, and share files up to 30 MB of any type.
- **Accounts:** Telegram, Google or OpenID Connect single sign-on. Sync between devices. A local-first copy always stays on the device.
- **AI help:** write a summary, suggest subtasks or rewrite a title. The API key stays on the server.
- **Automations:** rules that react to a task being added, completed or moved, and set a tag, priority, list or due date.
- **MCP:** connect AI apps to your tasks with the remote MCP server at `/api/mcp`. Create a token in Settings → AI access.
- **Google Drive:** import a public Drive link as a task attachment.
- **Extras:** command palette, keyboard shortcuts, tags, custom backgrounds, Ethiopian calendar, PIN lock, session control, audit log and JSON export/import.
- **Offline:** the web app and installed apps keep working offline and sync later.

## Download

- Windows: `Nudge-Setup-<version>.exe`
- Linux: `Nudge-<version>-x86_64.AppImage`
- Android: `Nudge-<version>-android.apk`

Get them from the releases page: https://github.com/Kalabduke/nudge-tasks/releases/latest
The desktop apps update themselves from the latest GitHub release and from `/api/update/latest*.yml`.

## Reminders, in plain words

- **Android:** reminders use the system alarm clock, so they arrive with the app closed. Allow notifications once.
- **Windows and Linux:** Nudge stays in the tray when you close the window, and starts with the computer. That background process shows each reminder on time. Use the tray menu to quit.
- **Web app:** open the task, set a reminder time with AM or PM, and press **Allow notifications**. Installed web apps get reminders from the server push timer, so they can arrive while the app is closed. Browsers must allow notifications for the site.

Reminder times show **AM/PM** on every device.

## Develop

Needs Node 24 or newer.

```sh
npm install
npm run dev        # http://localhost:5173
npm run build      # dist/client + dist/tasks
npm run typecheck
npm test
```

Build the installers (Linux host for AppImage and exe with Wine, JDK 21 and the Android SDK for the APK):

```sh
npm run appimage
npm run windows
npm run apk
```

## How it is built

- **Front end:** React 19, TypeScript, Vite 8, Tailwind CSS 4, `motion` for animation, `lucide-react` icons.
- **Server:** Cloudflare Worker (Hono) with D1 for sync data, team spaces, files, push state, MCP tokens and rate limits.
- **Desktop:** Electron with `electron-updater`. The app is served from a private `tasky://` origin.
- **Android:** Capacitor, with `@capacitor/local-notifications` for alarms.
- **AI proxy:** `POST /api/ai` calls the provider. Rate limit: 30 calls per hour and 200 per day for each signed-in user. Secrets stay in Worker secrets.
- **Security:** strict content security policy, HSTS, no-sniff and referrer headers, server-side keys, hashed session and MCP tokens, and owner/member checks on files and spaces.

## Main API routes

`GET /api/config`, `GET /api/health`, `POST /api/auth/*`, `GET|PUT /api/data`, `GET|POST /api/spaces`, `POST /api/files`, `POST /api/ai`, `POST /api/push/subscribe`, `POST /api/mcp-token`, `POST /api/mcp`, `POST /api/drive/import`, `POST /api/share`, update feeds at `/api/update/*`.

## Project map

- `src/App.tsx` — screens, views, reminders and sync wiring.
- `src/app/store.ts` — task, list, rule and preference data, reducer and views.
- `src/app/` — Sidebar, AddTaskBar, TaskView, TaskRow, TaskDrawer, BoardView, TimelineView, SettingsSheet, AccountPanel, CommandPalette and other UI.
- `src/lib/` — dates, reminders, push, account API, attachments, quick add, import/export.
- `src/worker/` — Worker routes, auth, spaces, files, push, MCP, rate limits.
- `electron/` — desktop shell, tray reminders and auto update.
- `public/` — icons, manifest, service worker, robots.txt, sitemap.xml and share image.

Made by Kaleab Abduke.
