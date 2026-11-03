# Sprout UI/UX review

The design remains a landscape smartphone app on every device. Improvements
prioritize deliberate actions, reduced clutter, clear time information, and
recoverable navigation while retaining tasks, schedules, tracking, check-ins,
goals, rewards, history, settings, offline support, and the local launcher.

| Finding | Resulting behavior | Verification |
| --- | --- | --- |
| Navigation looked like page navigation but opened modal panels. | Focus, Tasks, Progress, and Settings are full content pages with persistent navigation and hash routes. | Page geometry, absence of modals, selected links, browser back/forward, deep-link reloads, and timer preservation. |
| Previously completed work was hard to discover. | Tasks exposes a Finished tasks button with a count, completion dates, and actual time. | Finish a task, open its history, reload, and verify the task is still available. |
| Saving and completing tasks could start stopwatches implicitly. | Separate Save & start / Save for later actions. Completing a task presents the next task with its timer stopped. | Browser interaction checks inspect statuses, timestamps, and elapsed time before and after these actions. |
| Paused tasks were excluded from the next-task queue. | Paused tasks remain eligible to resume, with explicit Resume. | Complete a task, recover paused work, advance time, then explicitly resume. |
| Editing or canceling removal lost navigation context. | Child sheets return to the previous sheet; Tasks stays selected through its detail/edit flow. | Real touch tests follow Tasks → Details → Edit → Close → Details → Close → Tasks. |
| Task cards repeated multiple competing actions. | Compact cards expose a single details control with labeled actions inside. | DOM and touch checks, plus generated landscape screenshots. |
| Long titles created a tiny scroll area on the focus screen. | A two-line heading opens the full, wrapping task text in details. | Long-title touch tests, full-text equality checks, and overlap checks at every tested size. |
| Garden growth was incorrectly labeled as percentage of estimated time. | Time percentage uses task elapsed time divided by its estimate. | Past completions do not inflate a new task's time percentage. |
| Reaching one goal could fill the daily progress indicator. | Task and focus goals contribute equally, with descriptive progressbar semantics. | One reached goal and one unstarted goal report 50%, not 100%. |
| Editing completed tasks left archived progress out of sync. | Task and archive updates agree. | Edit the completed task's title and estimate and compare saved history. |
| Rescheduling paused work left it in the current focus slot. | Moving work into the future queues it and releases the current slot. | Schedule paused work for tomorrow and inspect selection/status. |
| Submitting an empty guess silently skipped the check-in. | Compare requires a guess; Skip estimate remains an explicit choice. | Empty submission does not reveal results; explicit Skip does. |
| Sensory checkboxes appeared oversized and platform-dependent. | Consistent switches retain 44px hit areas and checkbox semantics. | Touch switch, save preferences, reload, and verify reduced-motion state. |
| Save errors could be hidden under a sheet or replaced by success feedback. | Errors appear in the top layer and suppress misleading success text. | Simulate a storage quota failure and verify error visibility and subsequent recovery. |
| Navigation icon rendering varied across platforms. | Small inline SVGs use one consistent stroke style. | Rendered screenshots and the existing tap-target checks. |
| The stopped screen emphasized Done over Start or Resume. | The primary action follows the task state; Pause is secondary during work. | Empty, active, and paused-state emphasis checks plus rendered screenshots. |
| Comfort and check-in screens used too much vertical space. | Landscape columns show sensory switches together and put the time guess beside its prompt. | Full switch/description visibility at 844×390, sheet checks at five sizes, and both forms tested with a keyboard-sized viewport. |

Run `npm test` for the dependency-free browser checks. The matrix covers
844×390, 667×375, 568×320, 740×280, 640×240, the same phone canvas at 1920×1080,
portrait rotation, an asymmetric notch and bottom system inset, and a simulated
180px keyboard viewport. Headers/actions remain fixed while sheet bodies scroll.

Browser emulation verifies layout and interaction behavior; it does not replace
physical Android/iOS checks of software keyboards, haptics, and browser chrome,
or usability testing with the intended users.

## Attention, recovery, and reliability follow-up

- Periodic check-ins offer a quiet **Check-in ready / Later** cue without opening
  a dialog or stopping work. Frequency and manual-only controls remain available.
- Tasks, Progress, and Settings keep a compact route back to the selected task.
  Task and settings drafts are stored separately from committed data, including
  across reloads. Task-list scroll position is retained during rerenders.
- Returning to a long-running timer offers review. Corrections explicitly pause
  tracking, adjust summaries, and log before/after totals and optional notes.
  Original check-in observations remain unchanged.
- Local JSON backup and restore include saved research data and preferences.
  Invalid files and canceled/failed replacements leave data intact. Restoration
  pauses running work at the saved time rather than adding the intervening gap.
- Simple stopwatch mode removes the growing visual. Rewards remain passive and
  finishing uses **Finish task**, without requiring a reward interaction.
- The offline shell precaches installation icons along with code and styles.

The browser suite additionally exercises correction reductions/additions,
escaped audit notes, durable drafts, real backup Blob export and file import,
schema rejection, restore cancellation and quota failure, running-timer backup
round trips, the new dialogs at five phone sizes, correction keyboard visibility,
and network-offline reload with the service worker.
