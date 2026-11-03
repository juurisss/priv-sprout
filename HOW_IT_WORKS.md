# How Sprout works

Sprout is a web application for noticing time and organizing tasks. It combines
a stopwatch, task estimates, time-awareness check-ins, and a growing plant. It
is designed to support the project's study of time awareness and task
management among individuals with ADHD.

The application runs locally. It does not require an account, a database
service, a framework, or a permanent internet connection.

## 1. Starting the application

### Windows

Double-click `start.bat` in the project folder.

The batch file runs `scripts/start.ps1`, which:

1. Finds a working Node.js installation, version 18 or later, and npm.
2. If either is missing, downloads a compatible Node.js LTS ZIP from
   `nodejs.org`, checks its SHA-256 hash against the published checksum, and
   installs it inside `.runtime/node` in this project. This local installation
   does not require administrator rights or change the system PATH.
3. Installs packages declared in `package.json`, if any. The current application
   has no package dependencies, so there is nothing to install in this step.
4. Checks whether this Sprout app is already running on the requested port.
5. Starts `server.js` when necessary and opens the application in the browser.

First-time Node.js installation needs an internet connection. Subsequent starts
can work offline when the required software is already available. Keep the
server terminal open while using the app; press Ctrl+C to stop its server.

Useful launcher options:

```bat
start.bat -NoBrowser
start.bat -Port 3001
start.bat -CheckOnly
```

`-NoBrowser` starts without opening a browser, `-Port` chooses another port, and
`-CheckOnly` prepares prerequisites without starting the server.

### Starting manually

With Node.js 18 or later installed, run this in the project folder:

```sh
npm start
```

Open **http://localhost:3000**. The server defaults to the local computer's
loopback interface, `127.0.0.1`, on port `3000`. `HOST` and `PORT` environment
variables can configure the server when starting it directly. On Android, the
same Node.js server can run locally through Termux.

## 2. The interface and navigation

Sprout always uses a landscape smartphone layout. Larger computer screens show
the same interface, capped at a 960 × 480 application canvas. A portrait window
shows a rotate prompt. Rotating back restores the current page and any open
task dialog.

The left navigation bar switches the main content between four pages:

| Page | What it contains | Browser address |
| --- | --- | --- |
| Focus | Current task, stopwatch, plant, local clock, and working controls | `#focus` |
| Tasks | To-do list and a Finished tasks button with a count | `#tasks` |
| Progress | Overview, time-awareness history, and garden achievements | `#progress` |
| Settings | Focus goals, reminders, and sensory preferences | `#settings` |

These are application pages, not modal navigation panels. The navigation bar
stays available when changing pages. The selected navigation item is
highlighted, and the URL hash identifies the page so browser back/forward and
refresh can return to it. Switching pages does not stop a running stopwatch.

Short actions still use dialogs: adding/editing a task, viewing task details,
answering a check-in, choosing a preset, and confirming removal. These have
touch-sized controls, fixed headers/actions, and a scrollable content area.
Close buttons and Escape dismiss them; a downward swipe on a dialog header is
an optional shortcut.

The **•••** button means **task details and actions**. It shows the full task
name and relevant options such as Start/Resume/Pause, Finish, Edit, and Remove.
Tapping the task title on Focus opens the same details. Long names are shortened
on the focus screen but are available in full inside details.

## 3. Creating and managing tasks

Use **Add task** in the navigation bar or on the Tasks page. Enter:

- A task name, up to 90 characters.
- An estimated working time, from 1 to 600 minutes.
- High, Medium, or Low priority.
- An optional scheduled start under **Schedule a start**.

**Save & start** starts work deliberately. If another task is running, its
elapsed time is saved and it becomes paused. **Save for later** queues the new
task without starting a stopwatch. A future start date changes the primary
action to **Schedule task**; scheduling never starts work automatically.

Tasks have four states:

| State | Meaning |
| --- | --- |
| Queued | Saved and waiting to start, possibly at a future date |
| Active | Its stopwatch is running |
| Paused | Working time is saved and can be resumed |
| Complete | Finished, with a completion date and awarded points |

Only one task runs at a time. Queued and paused tasks can be chosen next, with
priority and creation time determining their order. Future scheduled tasks are
not automatically chosen before their scheduled time.

On Tasks, tap a task to start working, or use its **•••** control for details.
The **Finished tasks** button shows retained completed tasks, newest first,
with their completion dates, actual working time, and estimates. **To do**
returns to unfinished tasks. Completed tasks cannot earn completion points
again; their title and estimate can still be edited.

Editing or canceling an action returns to the previous task dialog or the Tasks
page. Removing a task asks for confirmation. Its logged time, check-ins, and
earned progress stay in history; a removed completed task leaves the Finished
tasks list but its archived completion still contributes to Progress.

## 4. The stopwatch and current clock

The large **time spent** display is a stopwatch, not a countdown. Its value is:

```text
saved elapsed seconds + seconds since the most recent start/resume
```

The app calculates the running portion from timestamps rather than counting
timer callbacks. Pausing saves that portion as a session. Starting another task
also saves and pauses the previous one. Answering a check-in pauses tracking,
so time spent answering does not count as working time.

A running task survives reloads: its start timestamp remains saved and elapsed
time is recalculated when the app returns. This also means time continues to
accumulate while the browser is closed or the tab is in the background. Pause
the task when you want tracking to stop. Reloading during a check-in leaves the
task paused.

The smaller clock in the Focus header is the device's **current local time**.
It updates each minute and is separate from the stopwatch. Dates and daily
totals use the device's local timezone.

## 5. Time-awareness check-ins

Use **Check my time** during work, respond to a check-in cue, or select
**I'm done** to begin finishing a task.

1. Sprout saves the current working segment and pauses the stopwatch.
2. The stopwatch and time-percentage display are hidden while you guess.
3. Enter your guess for the task's total working time, excluding pauses.
4. Choose **Compare time**, or explicitly choose **Skip estimate**.
5. Compare the original task estimate, your guess, and actual working time.
6. Choose **Continue task** for a working check-in or **Finish task** when
   finishing. Closing the check-in returns to the prior running/paused state.

Differences within 30 seconds are described as close. If actual time is longer
than the guess, it was underestimated; if actual time is shorter, it was
overestimated. A submitted guess is saved in check-in history when compared.
Skipping the guess still allows completion and a planned-versus-actual result.

Completing a task does **not** start another timer. The next ready task is
presented with **Start task** or **Resume**, waiting for a deliberate tap.
Completing another task from the list does not replace an existing paused
selection unnecessarily.

## 6. Reminders and presets

Reminder frequency and time-awareness check-in frequency are separate settings.
Both offer 5, 10, 15, and 20 minute intervals. Reminders can be turned off, and
check-ins can be set to Manual only.

- An active-task reminder checks whether you are still working after inactivity.
- A paused-task reminder gently points out saved work.
- A scheduled-task reminder can appear within five minutes of its start and
  again when it becomes due. It does not start the task.
- Periodic time-awareness cues are based on accumulated working time. The
  **Check my time** button becomes **Check-in ready**, with **Later** to defer
  another configured interval. The cue does not open a dialog, play a sound,
  or pause the stopwatch. Manual only disables these periodic cues.

Automatic reminders/check-ins wait while another page or task dialog is open;
they are considered on the visible Focus page. They run in the browser while
Sprout is open, not as background operating-system notifications.

The **New task preset** selector sets the initial estimate for future tasks:
Focus is 25 minutes, Break is 5, and Custom uses the configured duration
(default 30). Changing a preset does not alter the current task. Tasks created
in Break mode are counted as break time rather than focus time.

## 7. Progress, goals, and rewards

The Progress page has three categories:

- **Overview:** completed task count, today's focus time, total points, daily
  goals, and the last seven days of focus time.
- **Time awareness:** Today / Last seven days summaries, time by task, separate
  focus and break totals, average absolute guess difference, planned-versus-
  actual task results, and check-in history.
- **My garden:** plant level, current streak, badges with earned dates, and
  growth milestones.

Default daily goals are 3 tasks and 60 focus minutes. Settings allow 1–20 tasks
and 5–720 focus minutes. The combined daily progress indicator gives equal
weight to each goal, so reaching just one does not fill the whole indicator.
Work sessions crossing local midnight are split between the appropriate days.

Completing a task earns **10 points**, plus **5 extra** for High priority.
Garden levels advance with completed task counts: Seedling, Sprout at 2,
Sapling at 5, Young tree at 10, and Mature tree at 20. The live plant also grows
with progress through the current estimate. Its displayed **% of estimate** is
actual task time divided by estimated time, independent of past completions.

Streaks count consecutive local dates with completed tasks. A streak can carry
over from yesterday until today's first completion. Badges recognize the first,
fifth, and tenth completed tasks; a three-day streak; a first check-in; and
30 focus minutes in a day. Once earned, badges retain their earned dates.

## 8. Personal preferences

Settings groups controls into Focus, Reminders, Comfort, and Backup. Comfort includes
the tree/balloon time visual, a simple-stopwatch option, sound, vibration, and reduced motion. Sound and
vibration are off by default; browser/device support controls their availability.
The app also respects the operating system's reduced-motion preference.

**Save preferences** commits settings and stays on the Settings page. Moving
between pages or reloading restores unsaved edits from a separate draft; these
edits do not take effect until saved. Task add/edit drafts also survive closing
and reopening the form, navigation, rotation, and reload, keyed by task ID (or
the new-task draft). Saving clears the corresponding draft. A storage failure produces a visible error rather
than claiming the changes were saved.

## 9. Where data lives

`public/app.js` saves application state in the browser's `localStorage`, under
the key **`sprout-device-v1`**:

| State field | Contents |
| --- | --- |
| `tasks` | Task names, estimates, priorities, schedules, statuses, timestamps, and elapsed seconds |
| `sessions` | Logged working segments, task references, modes, dates, and seconds |
| `checkins` | Guesses, actual times, planned times, titles, and check-in dates |
| `corrections` | Explicit before/after time changes, notes, task references, and dates |
| `completionHistory` | Archived completed tasks used for long-term progress |
| `achievements` | Earned badge IDs, names, and dates |
| `settings` | Goals, reminder/check-in frequencies, presets, visuals, and sensory choices |
| `activeTaskId` | Currently selected task, which may be queued, active, or paused |
| Activity/reminder timestamps | Used to space reminders and detect inactivity |

The server does not receive these records. Different browsers, profiles,
devices, or origins have separate data. For example, `localhost:3000`,
`127.0.0.1:3000`, and `localhost:3001` do not share localStorage. Clearing site
data removes saved records. There is no account sync. **Settings → Backup**
downloads a versioned JSON backup or restores one. Files are read locally,
validated before confirmation, and limited to 10 MB. Restore replaces the
browser's records only after **Replace with backup**; cancellation and invalid
files leave existing records untouched. A download-current-backup action is
available before replacement. Export does not change the live stopwatch.
Running tasks are captured as paused at export time and restored paused, so
time between backup and restoration is not added. Drafts use a separate
`sprout-drafts-v1` localStorage entry and are cleared on restore; backups contain
saved application state, not uncommitted form drafts.

### Recovering after interruptions

Task names and running/saved time remain accessible from a compact **Return to
current task** button on Tasks, Progress, and Settings. Returning to Focus does
not reset the timer. Reloading a timer that has been running for at least one
minute, or returning after at least a minute away, offers **Review time**.
This is a suggestion, not a claim that the time is wrong; no automatic
subtraction occurs.

Use **Task details → Review recorded time** for any retained task, including a
finished task. Review explicitly pauses a running task and shows its recorded
total. Enter the correct total working minutes and an optional note, then
**Save correction**. Saving and canceling both leave a working task paused.
Corrections update task totals and summaries and retain the original check-in
observations for research. Each correction appears in **Progress → Time
awareness → Recorded-time corrections** with before/after totals and its note.
Reductions remove time from the task's newest logged segments first; additions
are allocated at the correction time. This does not relocate time to a chosen
historical date. Completed task XP and achievements are not revoked.

The current server does not use Express or read `data/database.json`. Existing
legacy folders or installed packages are not the live task database; browser
localStorage is the source of saved task/progress data.

## 10. Offline behavior and application files

The service worker caches the app shell and installation icons after a successful visit. It prefers
fresh files when the server is reachable, and falls back to cached resources
offline. Task state remains in localStorage, separate from cached application
files. An already cached app can open offline; reminders still require the app
to be open.

```text
Browser UI ── app.js ── localStorage (tasks, time, settings, history)
     │
     ├── server.js serves public files over localhost
     └── sw.js caches app files for later offline use
```

| File | Responsibility |
| --- | --- |
| `start.bat` | Windows entry point and visible startup errors |
| `scripts/start.ps1` | Prerequisite checks, optional local Node installation, dependencies, server launch |
| `server.js` | Dependency-free static HTTP server; no task-data API |
| `public/index.html` | Four application pages, navigation, forms, and action dialogs |
| `public/mobile.css` | Landscape layout, touch targets, safe areas, keyboards, and motion preferences |
| `public/app.js` | Navigation, task state, timing, check-ins, reminders, rewards, rendering, and persistence |
| `public/sw.js` | Application-file caching and offline fallback |
| `public/manifest.json` | Installable web-app metadata, icons, standalone display, and landscape preference |
| `public/assets/icons/` | Application icons |
| `tests/browser-smoke.cjs` | Browser-based functional, navigation, and layout checks |

## 11. Checking changes

With Node.js 22 or later and a supported Chromium browser, run:

```sh
npm test
```

The tests use a separate temporary browser profile and a separate local test
server, leaving normal app data alone. `SPROUT_BROWSER` can select a Chromium
executable. Set `SPROUT_SCREENSHOTS=1` to save review images under
`tests/artifacts`.

Checks cover task management, explicit starts, actual-time tracking, check-ins,
history, rewards, settings, storage errors, page navigation, and touch targets.
Landscape sizes include 844×390, 667×375, 568×320, 740×280, and 640×240, plus the
same phone interface on a desktop-sized viewport. Rotation, notches/system safe
areas, and keyboard-sized viewports are also exercised. Physical Android/iOS
testing remains useful for device-specific keyboards, audio, and haptics.
