# Sprout

Read [HOW_IT_WORKS.md](HOW_IT_WORKS.md) for the complete user and technical guide.

Sprout is a local-first time-awareness companion based on the research paper
*Effectiveness of a Termux-Based Time Management System in Enhancing
Time-Awareness Among Individuals with ADHD* and the stopwatch-device concept.

It keeps one clear focus task on screen, shows a stopwatch instead of a
countdown, and turns elapsed time into a growing visual. Sprout is designed for
a smartphone held horizontally. Every device uses the same landscape phone
interface, capped at a 960 x 480 app canvas on larger screens. Portrait shows a
rotate prompt without interrupting saved work; an open sheet returns when the
phone rotates back.

The navigation bar switches between full Focus, Tasks, Progress, and Settings
pages, with browser back/forward support and direct `#focus`, `#tasks`,
`#progress`, and `#settings` links. These pages do not use modals. The focus screen keeps
one task, its stopwatch, a quiet growth visual, and Pause / Check my time / Done
controls visible. The header shows the current local time, updated each minute,
separately from the task stopwatch. Task scheduling is optional, completed tasks have their own
**Finished tasks** button with a count and completion dates, and settings and
progress are grouped into small categories. Action sheets use
fixed headers and actions with an independently scrollable body. All controls
have at least 44px tap targets, and fields use the visible viewport to stay above
software keyboards. Close buttons and Escape are available; sheet headers also
support a downward swipe. The interface respects reduced-motion preferences.

**Save & start** starts a task deliberately; **Save for later** leaves it queued.
Completing or removing a task brings the next ready task into view with its
stopwatch stopped. Paused work is available to resume. Task cards use a single
details button; tapping the focus title also reveals its full text and actions.
Closing an edit or canceling removal returns to the previous sheet without
resetting the task-list position or leaving the underlying page. The new-task
preset never changes the task already in progress.

Time percentages represent actual elapsed time against the task estimate;
daily goal progress combines task and focus goals. Completed-task edits remain
consistent with history. Sensory controls use switches, and failed saves show
an error above sheets rather than a misleading success message.

Scheduled check-ins now show a **Check-in ready** cue with **Later** rather than
interrupting work or pausing the stopwatch automatically. Other pages show a
compact shortcut back to the selected task. Task and settings drafts survive
closing forms and reloading; settings still require **Save preferences** to apply.
Use **Task details → Review recorded time** to correct a timer after an
interruption. Corrections are logged separately and preserve original check-ins.
**Settings → Backup** downloads/restores validated local JSON backups with an
explicit replacement confirmation. Backups restore running work paused at its
saved time. **Comfort → Visual detail** offers a simple stopwatch view.

## Run locally

On Windows, double-click **start.bat**. It checks for Node.js 18+ and npm,
downloads and verifies an official Node.js LTS distribution into `.runtime/node`
if needed, installs declared project dependencies, and opens Sprout in your
browser. First-time installation needs internet; an already prepared app can
start offline. Keep the server window open and press Ctrl+C to stop it.
If Sprout is already running, the launcher opens that server.

Optional: `start.bat -NoBrowser`, `start.bat -Port 3001`, or
`start.bat -CheckOnly` to set up prerequisites without starting the server.

Sprout has no package dependencies. Install Node.js 18 or later, then run:

```sh
npm start
```

Open **http://localhost:3000** in your browser. For Android, install Node.js
in Termux, run the same command, and visit that address on the phone. After the
first visit, the app shell is cached for offline use.

## Features

- Stopwatch-based actual time for every task, kept across pauses and reloads.
- Add, edit, delete, schedule, prioritize, start, pause, and complete tasks.
- Gentle upcoming-task and inactivity reminders with adjustable frequency.
- Manual, periodic, and completion check-ins that hide the stopwatch until the
  user guesses, then compare planned, guessed, and actual working time. Periodic
  cues are dismissible and do not interrupt tracking.
- A growing tree or filling balloon, plus completion celebrations and points.
- Daily task and focus goals, streaks, dated milestone badges, and weekly focus history.
- Daily and seven-day summaries with per-task time, separate break time, and
  average time-estimation differences. Work crossing midnight is split by day.
- Persistent plant, points, and achievement history, including after removing a
  completed task from the task list.
- Focus, break, and custom task-estimate presets.
- Optional sound, vibration, and reduced-motion preferences.
- Device-local task and settings storage; no account or internet connection required.

The prototype supports time awareness and task organization. It does not
diagnose or treat ADHD. Reminders run while the app is open.

## Study flow

Add a task and estimate its duration → work with the stopwatch → select **Check
my time** or answer a periodic check-in → guess total working time before the
result is revealed → compare and continue → select **I'm done** → compare →
**Finish task** → continue working or optionally review **Your progress**.

Check-ins pause the stopwatch, so time answering does not count as work. Escape
or the **Close** button returns to the previous running or paused state. Reloading
during a check-in leaves the task paused. Focus modes set estimates for new
tasks; tasks created in Break mode count toward break time rather than focus goals.
In Settings, reminder frequency and time-awareness check-in frequency are
independent; select Manual only to disable periodic check-ins.

## Verification

With Node.js 22 or later and a Chromium browser installed, run `npm test` for the
dependency-free headless browser smoke checks. To use another Chromium browser,
set the `SPROUT_BROWSER` environment variable to its executable path. The test
uses a separate temporary browser profile and leaves your saved app data alone.
The checks cover the existing task/time/reward flows plus touch navigation and
all sheets at 844x390, 667x375, 568x320, 740x280, and 640x240; the same phone canvas
at 1920x1080; portrait rotation; asymmetric notch/navigation safe areas; swipe
dismissal; and focused-field visibility in a simulated 180px keyboard viewport. Set
`SPROUT_SCREENSHOTS=1` to save review images in `tests/artifacts`.
Interaction checks also cover deliberate starts, queued tasks, completion
without auto-start, paused-task recovery and future rescheduling, navigation
context, completed-task edits, accurate progress, required guesses, persistent
sensory switches, and storage-failure feedback.
Page checks verify that navbar links show exactly one content page without
opening a modal, preserve the running timer, support browser back/forward and
deep links, keep settings drafts during navigation, and show finished tasks
after reload.
