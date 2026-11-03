// Sprout is local-first: tasks and progress live in this browser, and the
// stopwatch is derived from timestamps so it keeps honest time between ticks.
(() => {
  'use strict';
  const STORAGE_KEY = 'sprout-device-v1';
  const DEFAULT_SETTINGS = {
    metaphor: 'tree', reminderInterval: 600, sound: false, vibration: false,
    reducedMotion: false, dailyTaskGoal: 3, dailyFocusGoal: 60,
    focusMode: 'focus', customFocusMinutes: 30, checkinInterval: 600, visualDetail: 'full'
  };
  const emptyState = () => ({
    tasks: [], sessions: [], checkins: [], completionHistory: [], achievements: [], settings: { ...DEFAULT_SETTINGS },
    corrections: [], activeTaskId: null, lastActivityAt: Date.now(), lastReminderAt: 0
  });
  let state = loadState();
  let toastHandle;
  let pendingFinish = null;
  let lastSecond = -1;
  let lastProgressMinute = -1;
  let taskFilter = 'todo';
  let progressTab = 'overview';
  let pendingDeleteId = null;
  let suspendedDialog = null;
  let lastActivitySavedAt = 0;
  let lastWallMinute = null;
  let optionsTaskId = null;
  let storageError = false;
  let activePage = 'focus';
  let settingsLoaded = false;
  const DRAFT_KEY = 'sprout-drafts-v1';
  let drafts = readDrafts();
  let reviewTaskId = null;
  let pendingRestore = null;
  let awaySince = 0;
  const initialRunning = state.tasks.find(task => task.id === state.activeTaskId && task.status === 'active');
  let recoveryTaskId = initialRunning?.activeSince && Date.now() - initialRunning.activeSince >= 60000 ? state.activeTaskId : null;
  document.querySelector('#settingsPage .segment-bar').insertAdjacentHTML('beforeend', '<button type="button" role="tab" id="dataSettingsTab" data-settings-tab="data" aria-selected="false" aria-controls="dataSettingsPanel" tabindex="-1">Backup</button>');
  document.getElementById('editCurrentButton').insertAdjacentHTML('beforebegin', '<button class="option-button" id="reviewTimeButton" type="button">Review recorded time</button>');
  document.querySelectorAll('.page-header').forEach(header => header.insertAdjacentHTML('beforeend', '<button class="return-focus" type="button" hidden aria-label="Return to current task"><span></span><strong></strong></button>'));
  document.querySelector('.garden-panel').append(document.getElementById('recoveryButton'));

  function readDrafts() {
    try {
      const value = JSON.parse(localStorage.getItem(DRAFT_KEY) || '{}');
      if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
      if (value.tasks && (typeof value.tasks !== 'object' || Array.isArray(value.tasks))) delete value.tasks;
      return value;
    } catch { return {}; }
  }
  function persistDrafts() {
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify(drafts)); }
    catch { toast('This browser could not save your draft. Keep this page open.', 'error'); }
  }
  function captureForm(form) {
    return Object.fromEntries([...form.querySelectorAll('input[id]:not([type="file"]), select[id]')].map(input => [input.id, input.type === 'checkbox' ? input.checked : input.value]));
  }
  function applyDraft(form, draft) {
    if (!draft || typeof draft !== 'object') return;
    form.querySelectorAll('input[id]:not([type="file"]), select[id]').forEach(input => {
      if (!Object.hasOwn(draft, input.id)) return;
      if (input.type === 'checkbox') input.checked = !!draft[input.id]; else input.value = draft[input.id];
    });
  }

  function navigate(page, { replace = false, focus = true } = {}) {
    if (!['focus', 'tasks', 'progress', 'settings'].includes(page)) page = 'focus';
    if (pendingFinish) resumeCheckin();
    document.querySelectorAll('dialog').forEach(dialog => { delete dialog.dataset.returnTo; if (dialog.open) dialog.close(); });
    suspendedDialog = null;
    activePage = page;
    document.querySelectorAll('[data-page]').forEach(view => { view.hidden = view.dataset.page !== page; });
    if (page === 'tasks') renderTasks();
    if (page === 'progress') renderProgress();
    if (page === 'settings' && !settingsLoaded) loadSettingsForm();
    if (location.hash !== `#${page}`) history[replace ? 'replaceState' : 'pushState'](null, '', `#${page}`);
    updateNavigation();
    if (focus && document.getElementById('orientationGate').hidden) document.querySelector(`[data-page="${page}"] .page-heading, [data-page="${page}"] .header-title strong`)?.focus({ preventScroll: true });
  }

  function renderWallClock() {
    const now = new Date();
    const minute = Math.floor(now.getTime() / 60000);
    if (minute === lastWallMinute) return;
    lastWallMinute = minute;
    const time = now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const clock = document.getElementById('wallClock');
    clock.textContent = time;
    clock.dateTime = now.toISOString();
    clock.setAttribute('aria-label', `Current time: ${time}`);
    document.getElementById('todayLabel').textContent = now.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
  }

  function updateNavigation() {
    document.querySelectorAll('.nav-button').forEach(button => {
      if (button.dataset.pageLink === activePage) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    });
  }
  function showSheet(id) {
    const current = document.querySelector('dialog[open]');
    const dialog = document.getElementById(id);
    if (current && current.id !== id && ['taskDialog', 'taskOptionsDialog', 'checkinDialog', 'deleteDialog', 'timeReviewDialog'].includes(id)) dialog.dataset.returnTo = current.id;
    document.querySelectorAll('dialog[open]').forEach(dialog => { if (dialog.id !== id) dialog.close(); });
    if (!document.getElementById('orientationGate').hidden) { suspendedDialog = id; return; }
    if (!dialog.open) dialog.showModal();
    updateNavigation();
  }
  function returnToFocus() {
    document.querySelectorAll('dialog').forEach(dialog => { delete dialog.dataset.returnTo; });
    if (activePage !== 'focus') navigate('focus');
  }
  function openTaskOptions(task) {
    if (!task) return;
    optionsTaskId = task.id;
    renderTaskOptions(); showSheet('taskOptionsDialog');
  }
  function renderTaskOptions() {
    const task = state.tasks.find(t => t.id === optionsTaskId);
    if (!task) return;
    document.getElementById('taskDetailName').textContent = task.title;
    document.getElementById('taskDetailMeta').textContent = `${task.status === 'complete' ? `Finished ${new Date(task.completedAt).toLocaleString()} · ` : ''}${task.estimateMinutes} min planned · ${fmt(elapsed(task))} spent · ${task.priority} priority`;
    const start = document.getElementById('startOptionButton');
    start.hidden = task.status === 'complete';
    start.textContent = task.status === 'active' ? 'Pause task' : task.status === 'paused' ? 'Resume task' : 'Start task';
    document.getElementById('finishOptionButton').hidden = task.status === 'complete';
    document.getElementById('nextButton').hidden = task.id !== state.activeTaskId || !nextReadyTask();
  }
  function setSettingsTab(tab) {
    document.querySelectorAll('[data-settings-tab]').forEach(button => {
      button.setAttribute('aria-selected', String(button.dataset.settingsTab === tab));
      button.tabIndex = button.dataset.settingsTab === tab ? 0 : -1;
    });
    document.querySelectorAll('[data-settings-panel]').forEach(panel => { panel.hidden = panel.dataset.settingsPanel !== tab; });
  }
  function setProgressTab(tab) {
    progressTab = tab;
    document.querySelectorAll('[data-progress-tab]').forEach(button => {
      button.setAttribute('aria-selected', String(button.dataset.progressTab === tab));
      button.tabIndex = button.dataset.progressTab === tab ? 0 : -1;
    });
    document.querySelectorAll('[data-progress-panel]').forEach(panel => { panel.hidden = panel.dataset.progressPanel !== tab; });
    document.getElementById('summaryRangeField').hidden = tab !== 'time';
    document.getElementById('progressScroll').scrollTop = 0;
  }
  function updateViewport() {
    const viewport = window.visualViewport;
    const root = document.documentElement;
    root.style.setProperty('--viewport-width', `${viewport?.width || innerWidth}px`);
    root.style.setProperty('--viewport-height', `${viewport?.height || innerHeight}px`);
    root.style.setProperty('--viewport-top', `${viewport?.offsetTop || 0}px`);
    root.style.setProperty('--viewport-left', `${viewport?.offsetLeft || 0}px`);
    const editing = document.activeElement?.matches('input:not([type="checkbox"]), select');
    document.body.classList.toggle('keyboard-open', !!editing && ((!!viewport && viewport.height < innerHeight - 80) || (viewport?.height || innerHeight) < 260));
    // Use the layout orientation; a software keyboard must not turn a landscape
    // editing session into an orientation prompt.
    const portrait = innerHeight > innerWidth;
    const gate = document.getElementById('orientationGate');
    gate.hidden = !portrait;
    document.getElementById('appShell').inert = portrait;
    if (portrait) {
      const open = document.querySelector('dialog[open]');
      if (open) { suspendedDialog = open.id; open.close(); }
    } else if (suspendedDialog) {
      const id = suspendedDialog; suspendedDialog = null; showSheet(id);
    }
    requestAnimationFrame(() => revealField(document.activeElement));
  }
  function revealField(field) {
    if (!field?.matches('input, select')) return;
    const body = field.closest('.sheet-body');
    if (!body) return;
    const bounds = body.getBoundingClientRect();
    const rect = field.getBoundingClientRect();
    if (rect.bottom > bounds.bottom) body.scrollTop += rect.bottom - bounds.bottom;
    else if (rect.top < bounds.top) body.scrollTop -= bounds.top - rect.top;
  }

  function loadState() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      if (!saved || typeof saved !== 'object') return emptyState();
      return {
        ...emptyState(), ...saved, tasks: Array.isArray(saved.tasks) ? saved.tasks : [],
        sessions: Array.isArray(saved.sessions) ? saved.sessions : [],
        checkins: Array.isArray(saved.checkins) ? saved.checkins : [],
        corrections: Array.isArray(saved.corrections) ? saved.corrections : [],
        completionHistory: Array.isArray(saved.completionHistory) ? saved.completionHistory : [],
        achievements: Array.isArray(saved.achievements) ? saved.achievements : [],
        settings: { ...DEFAULT_SETTINGS, ...(saved.settings || {}) }
      };
    } catch { return emptyState(); }
  }
  function save() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); storageError = false; return true; }
    catch { storageError = true; toast('This browser could not save changes. Keep Sprout open to avoid losing them.', 'error'); return false; }
  }
  const activeTask = () => state.tasks.find(t => t.id === state.activeTaskId && t.status === 'active') || null;
  const selectedTask = () => state.tasks.find(t => t.id === state.activeTaskId && t.status !== 'complete') || null;
  const pad = n => String(n).padStart(2, '0');
  const fmt = seconds => {
    const s = Math.max(0, Math.floor(Number(seconds) || 0));
    return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
  };
  const elapsed = task => (Number(task.elapsedSeconds) || 0) + (task.status === 'active' && task.activeSince ? Math.max(0, (Date.now() - task.activeSince) / 1000) : 0);
  const dayKey = value => {
    const d = new Date(value);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };
  const todayKey = () => dayKey(Date.now());
  const completed = () => [...new Map([...state.tasks.filter(t => t.status === 'complete'), ...state.completionHistory].map(t => [t.id, t])).values()];
  const rank = { high: 0, medium: 1, low: 2 };
  const byPriority = (a, b) => (rank[a.priority] ?? 1) - (rank[b.priority] ?? 1) || new Date(a.createdAt) - new Date(b.createdAt);
  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function toast(message, tone = '') {
    const el = document.getElementById('toast');
    el.textContent = storageError ? 'This browser could not save changes. Keep Sprout open to avoid losing them.' : message;
    if (storageError) tone = 'error';
    el.className = `toast show ${tone}`;
    if (el.showPopover && !el.matches(':popover-open')) el.showPopover();
    clearTimeout(toastHandle);
    toastHandle = setTimeout(() => { el.className = 'toast'; if (el.hidePopover && el.matches(':popover-open')) el.hidePopover(); }, tone === 'error' ? 10000 : 4500);
  }
  function signal(kind) {
    if (state.settings.vibration && navigator.vibrate) navigator.vibrate(kind === 'complete' ? [90, 45, 100] : [45]);
    if (!state.settings.sound || !window.AudioContext) return;
    try {
      const ctx = new AudioContext();
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.value = kind === 'complete' ? 740 : 480;
      gain.gain.value = .035;
      oscillator.connect(gain); gain.connect(ctx.destination);
      oscillator.start(); oscillator.stop(ctx.currentTime + (kind === 'complete' ? .22 : .12));
      oscillator.onended = () => ctx.close();
    } catch { /* Sound is optional on browsers without audio support. */ }
  }
  function recordSegment(task, seconds, at = Date.now(), target = state) {
    const duration = Math.max(0, Number(seconds) || 0);
    if (!duration) return;
    // Split at local midnight so daily summaries include only that day's work.
    let cursor = at - duration * 1000;
    while (cursor < at) {
      const midnight = new Date(cursor); midnight.setHours(24, 0, 0, 0);
      const end = Math.min(at, midnight.getTime());
      target.sessions.push({ id: crypto.randomUUID ? crypto.randomUUID() : `s-${cursor}-${Math.random()}`, taskId: task.id, title: task.title, mode: task.mode || 'focus', seconds: (end - cursor) / 1000, date: dayKey(cursor), timestamp: new Date(end).toISOString() });
      cursor = end;
    }
  }
  function stopSegment(task) {
    if (!task || !task.activeSince) return 0;
    const now = Date.now();
    const seconds = Math.max(0, (now - task.activeSince) / 1000);
    task.elapsedSeconds = (Number(task.elapsedSeconds) || 0) + seconds;
    task.activeSince = null;
    task.lastTrackedAt = now;
    recordSegment(task, seconds, now);
    return seconds;
  }
  function beginTask(task) {
    if (!task || task.status === 'complete') return;
    if (task.id === state.activeTaskId && task.status === 'active' && task.activeSince) return;
    const old = activeTask();
    if (old && old.id !== task.id) {
      stopSegment(old); old.status = 'paused'; old.pausedAt = Date.now();
    }
    task.status = 'active';
    task.pausedAt = null;
    task.activeSince = Date.now();
    task.startedAt ||= new Date().toISOString();
    state.activeTaskId = task.id;
    state.lastActivityAt = Date.now();
    save(); render();
  }
  function pauseActive() {
    const task = activeTask();
    if (!task) return;
    stopSegment(task);
    task.status = 'paused'; task.pausedAt = Date.now();
    task.inactiveReminderSent = false;
    save(); render();
    toast('Your time is saved. Come back whenever you’re ready.');
  }
  function nextReadyTask() {
    return state.tasks.filter(t => t.id !== state.activeTaskId && ['queued', 'paused'].includes(t.status) && (!t.scheduledAt || new Date(t.scheduledAt).getTime() <= Date.now())).sort(byPriority)[0] || null;
  }
  function startNext() {
    const next = nextReadyTask();
    state.activeTaskId = next?.id || null;
    save(); render();
  }
  function addTask(data) {
    const scheduledAt = data.scheduledAt || null;
    const task = {
      id: crypto.randomUUID ? crypto.randomUUID() : `task-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      title: data.title.trim(), estimateMinutes: data.estimateMinutes,
      mode: state.settings.focusMode,
      priority: data.priority, scheduledAt, createdAt: new Date().toISOString(),
      status: 'queued', elapsedSeconds: 0, activeSince: null,
      completedAt: null, pausedAt: null, xpAwarded: 0
    };
    state.tasks.push(task);
    const isScheduledForLater = scheduledAt && new Date(scheduledAt).getTime() > Date.now();
    if (data.startNow !== false && !isScheduledForLater) beginTask(task);
    else {
      if (!selectedTask() && !isScheduledForLater) state.activeTaskId = task.id;
      save(); render();
    }
    toast(isScheduledForLater ? 'Task scheduled. We’ll give you a gentle nudge when it’s time.' : activeTask()?.id === task.id ? 'Your stopwatch is running. Let the time unfold.' : 'Task added to your list.');
  }
  function updateTask(id, data) {
    const task = state.tasks.find(t => t.id === id);
    if (!task) return;
    task.title = data.title.trim();
    task.estimateMinutes = data.estimateMinutes;
    task.priority = data.priority;
    task.scheduledAt = data.scheduledAt || null;
    task.scheduleReminderSent = false;
    task.upcomingReminderSent = false;
    if (task.status === 'complete') state.completionHistory = state.completionHistory.map(t => t.id === task.id ? { ...task } : t);
    if (task.status !== 'complete' && task.scheduledAt && new Date(task.scheduledAt).getTime() > Date.now()) {
      if (task.status === 'active') stopSegment(task);
      task.status = 'queued'; task.pausedAt = null;
      if (state.activeTaskId === task.id) { state.activeTaskId = null; startNext(); }
      else { save(); render(); }
    } else { save(); render(); }
  }
  function deleteTask(id, confirmed = false) {
    const task = state.tasks.find(t => t.id === id);
    if (!task) return;
    if (!confirmed) {
      pendingDeleteId = id;
      document.getElementById('deleteTaskName').textContent = `“${task.title}” will leave your task list.`;
      showSheet('deleteDialog'); return;
    }
    const wasSelected = state.activeTaskId === id;
    if (task.status === 'active') stopSegment(task);
    if (task.status === 'complete' && !state.completionHistory.some(t => t.id === id)) state.completionHistory.push({ ...task });
    state.tasks = state.tasks.filter(t => t.id !== id);
    if (wasSelected) state.activeTaskId = null;
    save();
    if (wasSelected) startNext();
    else render();
    toast('Task removed. Your progress is saved.');
  }
  function startCheckin(task, kind = 'complete') {
    if (!task || task.status === 'complete' || pendingFinish) return;
    const wasRunning = task.status === 'active' && !!task.activeSince;
    const seconds = elapsed(task);
    if (wasRunning) stopSegment(task);
    task.status = task.status === 'queued' ? 'queued' : 'paused';
    if (task.status === 'paused') task.pausedAt = Date.now();
    task.lastCheckinElapsed = seconds;
    pendingFinish = { taskId: task.id, actualSeconds: seconds, wasRunning, kind, phase: 'guess' };
    state.lastReminderAt = Date.now();
    document.getElementById('checkinTitle').textContent = 'How long did that feel?';
    document.getElementById('checkinTaskName').textContent = `“${task.title}” — guess total working time, excluding breaks. Paused while you answer.`;
    document.getElementById('checkinDialog').dataset.phase = 'guess';
    document.getElementById('timeGuessInput').value = '';
    document.getElementById('timeGuessInput').required = true;
    document.getElementById('guessField').hidden = false;
    document.getElementById('checkinResult').hidden = true;
    document.getElementById('skipCheckinButton').hidden = false;
    document.getElementById('compareCheckinButton').textContent = 'Compare time';
    document.getElementById('cancelCheckinButton').hidden = false;
    document.getElementById('cancelCheckinButton').textContent = '×';
    document.body.classList.add('guessing-time');
    showSheet('checkinDialog');
    document.getElementById('timeGuessInput').focus();
    save();
  }
  function compareCheckin(guessMinutes) {
    if (!pendingFinish) return;
    const task = state.tasks.find(t => t.id === pendingFinish.taskId);
    if (!task) return resumeCheckin();
    const actual = pendingFinish.actualSeconds;
    if (guessMinutes !== null) {
      const guessSeconds = guessMinutes * 60;
      state.checkins.push({ id: `check-${Date.now()}-${Math.random().toString(36).slice(2)}`, taskId: task.id, title: task.title, date: new Date().toISOString(), guessSeconds, actualSeconds: actual, plannedSeconds: task.estimateMinutes * 60, kind: pendingFinish.kind });
      pendingFinish.guessMinutes = guessMinutes;
    }
    pendingFinish.phase = 'result';
    document.getElementById('checkinDialog').dataset.phase = 'result';
    document.getElementById('checkinTaskName').textContent = task.title;
    document.body.classList.remove('guessing-time');
    document.getElementById('checkinTitle').textContent = 'Here’s how time felt';
    document.getElementById('guessField').hidden = true;
    document.getElementById('timeGuessInput').required = false;
    document.getElementById('skipCheckinButton').hidden = true;
    const result = document.getElementById('checkinResult');
    result.hidden = false;
    result.innerHTML = `<div class="comparison-grid"><span>Planned<strong>${task.estimateMinutes} min</strong></span><span>Your guess<strong>${guessMinutes === null ? 'Skipped' : `${guessMinutes} min`}</strong></span><span>Actual<strong>${fmt(actual)}</strong></span></div><p>${guessMinutes === null ? 'You can try a time guess at your next check-in.' : comparisonText(actual, guessMinutes * 60)}</p><p class="muted-copy">Compared with your plan: ${comparisonText(actual, task.estimateMinutes * 60)}</p>`;
    document.getElementById('compareCheckinButton').textContent = pendingFinish.kind === 'complete' ? 'Finish task' : 'Continue task';
    document.getElementById('cancelCheckinButton').textContent = '×';
    document.getElementById('timeGuessInput').blur();
    updateAchievements(); save(); render();
  }
  function comparisonText(actual, estimate) {
    const difference = actual - estimate;
    return Math.abs(difference) <= 30 ? 'Within 30 seconds of your estimate.' : `${difference > 0 ? 'Underestimated' : 'Overestimated'} by ${fmt(Math.abs(difference))}.`;
  }
  function finishTask(guessMinutes) {
    const pending = pendingFinish;
    if (!pending) return;
    const task = state.tasks.find(t => t.id === pending.taskId);
    if (!task) { pendingFinish = null; return; }
    task.elapsedSeconds = pending.actualSeconds;
    task.activeSince = null;
    task.status = 'complete';
    task.completedAt = new Date().toISOString();
    task.xpAwarded = 10 + (task.priority === 'high' ? 5 : 0);
    if (guessMinutes !== null && guessMinutes !== undefined) task.guessSeconds = guessMinutes * 60;
    state.completionHistory.push({ ...task });
    if (state.activeTaskId === task.id) state.activeTaskId = null;
    pendingFinish = null;
    returnToFocus();
    document.body.classList.remove('guessing-time');
    const checkin = document.getElementById('checkinDialog');
    if (checkin.open) checkin.close();
    updateAchievements(); save(); signal('complete'); celebrate(task.xpAwarded);
    if (!selectedTask()) startNext();
    render();
  }
  function resumeCheckin() {
    const task = pendingFinish && state.tasks.find(t => t.id === pendingFinish.taskId);
    const wasRunning = pendingFinish?.wasRunning;
    const dialog = document.getElementById('checkinDialog');
    if (dialog.open) dialog.close();
    document.body.classList.remove('guessing-time');
    pendingFinish = null;
    if (task && wasRunning) beginTask(task);
    state.lastActivityAt = Date.now(); save(); render();
  }
  function celebrate(xp) {
    const overlay = document.createElement('div');
    overlay.className = 'celebration';
    overlay.setAttribute('aria-live', 'polite');
    overlay.innerHTML = `<div class="celebration-card"><span aria-hidden="true">🌳</span><strong>Beautifully done</strong><small>+${xp} garden points</small></div>`;
    document.body.append(overlay);
    requestAnimationFrame(() => overlay.classList.add('show'));
    setTimeout(() => { overlay.classList.remove('show'); setTimeout(() => overlay.remove(), 320); }, 1450);
  }
  function openTaskDialog(task = null) {
    document.getElementById('editingTaskId').value = task?.id || '';
    document.getElementById('taskDialogTitle').textContent = task ? 'Shape your task' : 'Add a task';
    document.getElementById('taskTitleInput').value = task?.title || '';
    document.getElementById('taskEstimateInput').value = task?.estimateMinutes || modeMinutes();
    document.getElementById('taskPriorityInput').value = task?.priority || 'medium';
    document.getElementById('taskScheduleInput').value = task?.scheduledAt ? toLocalInput(task.scheduledAt) : '';
    document.getElementById('taskScheduleDetails').open = !!task?.scheduledAt;
    applyDraft(document.getElementById('taskForm'), drafts.tasks?.[task?.id || 'new']);
    document.getElementById('taskScheduleDetails').open = !!document.getElementById('taskScheduleInput').value;
    updateTaskFormActions();
    showSheet('taskDialog');
    document.querySelector('#taskDialog .sheet-body').scrollTop = 0;
  }
  function updateTaskFormActions() {
    const editing = !!document.getElementById('editingTaskId').value;
    const schedule = document.getElementById('taskScheduleInput').value;
    const future = schedule && new Date(schedule).getTime() > Date.now();
    document.getElementById('saveTaskButton').textContent = editing ? 'Save changes' : future ? 'Schedule task' : 'Save & start';
    document.getElementById('saveLaterButton').hidden = editing || !!future;
  }
  function toLocalInput(value) {
    const d = new Date(value);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  function modeMinutes() {
    return state.settings.focusMode === 'break' ? 5 : state.settings.focusMode === 'custom' ? Number(state.settings.customFocusMinutes) || 30 : 25;
  }
  function modeLabel() {
    const mode = state.settings.focusMode;
    return mode === 'break' ? 'Break · 5 min' : mode === 'custom' ? `Custom · ${modeMinutes()} min` : 'Focus · 25 min';
  }
  function setActivity() {
    state.lastActivityAt = Date.now();
    if (Date.now() - lastActivitySavedAt > 5000) { lastActivitySavedAt = Date.now(); save(); }
  }
  function showReminder(task, reason) {
    const dialog = document.getElementById('reminderDialog');
    if (dialog.open || document.getElementById('checkinDialog').open) return;
    if (reason === 'inactive') {
      document.getElementById('reminderTitle').textContent = 'A task is waiting when you are.';
      document.getElementById('reminderTaskName').textContent = `“${task.title}” is paused. Your time is saved, and there’s no rush.`;
    } else {
      document.getElementById('reminderTitle').textContent = 'Still working on this?';
      document.getElementById('reminderTaskName').textContent = `Just checking in with “${task.title}”. Are you still here?`;
    }
    dialog.dataset.taskId = task.id;
    dialog.dataset.reason = reason;
    state.lastReminderAt = Date.now();
    signal('reminder');
    save();
    dialog.showModal();
  }
  function checkReminders() {
    if (document.hidden || activePage !== 'focus' || document.querySelector('dialog[open]') || !document.getElementById('orientationGate').hidden) return;
    const running = activeTask();
    const checkinEvery = Number(state.settings.checkinInterval) || 0;
    if (running && checkinEvery && elapsed(running) - (running.lastCheckinElapsed || 0) >= checkinEvery) {
      document.getElementById('checkTimeButton').textContent = 'Check-in ready';
      document.getElementById('deferCheckinButton').hidden = false;
      return;
    }
    document.getElementById('checkTimeButton').textContent = 'Check my time';
    document.getElementById('deferCheckinButton').hidden = true;
    const frequency = Number(state.settings.reminderInterval) || 0;
    if (!frequency) return;
    const active = activeTask();
    if (active && Date.now() - (state.lastActivityAt || Date.now()) >= frequency * 1000 && Date.now() - state.lastReminderAt >= frequency * 1000) {
      showReminder(active, 'active');
      return;
    }
    const now = Date.now();
    const upcoming = state.tasks.find(t => t.status === 'queued' && t.scheduledAt && new Date(t.scheduledAt).getTime() > now && new Date(t.scheduledAt).getTime() - now <= 300000 && !t.upcomingReminderSent);
    if (upcoming) {
      upcoming.upcomingReminderSent = true; save(); signal('reminder');
      toast(`Coming up in ${Math.ceil((new Date(upcoming.scheduledAt).getTime() - now) / 60000)} min: “${upcoming.title}”.`);
      return;
    }
    const due = state.tasks.find(t => t.status === 'queued' && t.scheduledAt && new Date(t.scheduledAt).getTime() <= now && !t.scheduleReminderSent);
    if (due) {
      due.scheduleReminderSent = true; save(); signal('reminder');
      toast(`It’s time for “${due.title}” whenever you’re ready.`);
    }
    const paused = state.tasks.find(t => t.status === 'paused' && t.pausedAt && now - t.pausedAt >= frequency * 1000 && !t.inactiveReminderSent);
    if (paused) { paused.inactiveReminderSent = true; save(); toast(`“${paused.title}” is paused and saved for you.`); }
  }
  function todayFocusSeconds() {
    return sessionsForDay(todayKey()).filter(s => s.mode !== 'break').reduce((n, s) => n + s.seconds, 0);
  }
  function sessionsForDay(key) {
    const rows = state.sessions.filter(s => s.date === key).map(s => ({ ...s, seconds: Number(s.seconds) || 0 }));
    const task = activeTask();
    if (task?.activeSince) {
      const [year, month, date] = key.split('-').map(Number);
      const start = new Date(year, month - 1, date);
      const end = new Date(year, month - 1, date + 1);
      const seconds = Math.max(0, (Math.min(Date.now(), end.getTime()) - Math.max(task.activeSince, start.getTime())) / 1000);
      if (seconds) rows.push({ taskId: task.id, title: task.title, mode: task.mode || 'focus', seconds });
    }
    return rows;
  }
  function completedToday() {
    return completed().filter(t => t.completedAt && dayKey(t.completedAt) === todayKey());
  }
  function currentStreak() {
    const days = new Set(completed().map(t => dayKey(t.completedAt)).filter(Boolean));
    const cursor = new Date();
    if (!days.has(dayKey(cursor))) cursor.setDate(cursor.getDate() - 1);
    let count = 0;
    while (days.has(dayKey(cursor))) { count++; cursor.setDate(cursor.getDate() - 1); }
    return count;
  }
  function plantName(n) { return n >= 20 ? 'a shady old tree' : n >= 10 ? 'a young tree' : n >= 5 ? 'a sapling' : n >= 2 ? 'a little sprout' : 'a seedling'; }
  function badgeDefinitions() {
    return [
      ['first-leaf', 'First leaf', completed().length >= 1],
      ['five-tasks', 'Growing together', completed().length >= 5],
      ['ten-tasks', 'A little forest', completed().length >= 10],
      ['three-days', 'Three day rhythm', currentStreak() >= 3],
      ['time-explorer', 'Time explorer', state.checkins.length >= 1],
      ['half-hour', 'Half-hour garden', todayFocusSeconds() >= 1800]
    ];
  }
  function updateAchievements() {
    let changed = false;
    badgeDefinitions().forEach(([id, name, earned]) => {
      if (earned && !state.achievements.some(a => a.id === id)) {
        state.achievements.push({ id, name, earnedAt: new Date().toISOString() }); changed = true;
      }
    });
    if (changed) save();
  }
  function focusGrowth(task) {
    const base = Math.min(.72, completed().length * .045);
    const session = Math.min(1, elapsed(task) / Math.max(1, task.estimateMinutes * 60));
    return base + session * (1 - base);
  }
  function setTreeProgress(progress) {
    const p = Math.max(0, Math.min(1, progress));
    const stage = p >= .72 ? 'tree' : p >= .4 ? 'sapling' : p >= .16 ? 'sprout' : 'seed';
    const scene = document.getElementById('plantStage');
    scene.dataset.metaphor = state.settings.metaphor;
    scene.dataset.stage = stage;
    scene.style.setProperty('--tree-scale', (.12 + p * .88).toFixed(2));
    scene.style.setProperty('--tree-opacity', (.18 + p * .82).toFixed(2));
    scene.style.setProperty('--sprout-scale', Math.max(.42, 1.05 - p * .65).toFixed(2));
    scene.style.setProperty('--sprout-opacity', Math.max(.08, 1 - p * 1.5).toFixed(2));
    scene.style.setProperty('--balloon-y', `${Math.max(0, 132 - p * 132)}px`);
    document.getElementById('growthStage').textContent = state.settings.metaphor === 'balloon' ? (p >= .8 ? 'full' : p >= .4 ? 'filling' : 'empty') : stage;
    const task = selectedTask();
    document.getElementById('growthPercent').textContent = task ? `${Math.round(elapsed(task) / Math.max(1, task.estimateMinutes * 60) * 100)}% of estimate` : 'Ready to grow';
    document.getElementById('plantLevel').textContent = `Your garden · ${plantName(completed().length)}`;
  }
  function renderTaskCard(task) {
    const live = task.status === 'active';
    const scheduled = task.scheduledAt ? new Date(task.scheduledAt).getTime() : 0;
    const status = task.status === 'complete' ? `Finished ${new Date(task.completedAt).toLocaleDateString([], { month: 'short', day: 'numeric' })}` : live ? 'Growing now' : task.status === 'paused' ? 'Paused' : scheduled > Date.now() ? `At ${new Date(scheduled).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : scheduled ? 'Ready to begin' : 'Ready when you are';
    return `<article class="task-card ${live ? 'is-active' : ''} ${task.status === 'complete' ? 'is-complete' : ''}" data-task="${escapeHtml(task.id)}">
      <span class="task-dot ${task.priority}" title="${escapeHtml(task.priority)} priority"></span>
      <button class="task-card-main" data-action="activate" type="button" aria-label="${task.status === 'complete' ? 'Completed' : 'Work on'} ${escapeHtml(task.title)}" ${task.status === 'complete' ? 'disabled' : ''}>
        <span class="task-card-title">${escapeHtml(task.title)}</span>
        <span class="task-card-meta">${status} · ${task.estimateMinutes} min estimate · ${escapeHtml(task.priority)} priority${task.mode === 'break' ? ' · Break' : ''}${task.status === 'complete' ? `<br>${comparisonText(task.elapsedSeconds, task.estimateMinutes * 60)}` : ''}</span>
      </button>
      <span class="task-card-time">${fmt(task.status === 'complete' ? task.elapsedSeconds : elapsed(task))}</span>
      <button class="icon-button task-more" data-action="options" type="button" aria-label="Details and actions for ${escapeHtml(task.title)}" aria-haspopup="dialog">•••</button>
    </article>`;
  }
  function renderTasks() {
    const scrollTop = document.getElementById('fullTaskList').scrollTop;
    const unfinished = state.tasks.filter(t => t.status !== 'complete').sort((a,b) => a.status === 'active' ? -1 : b.status === 'active' ? 1 : byPriority(a,b));
    document.getElementById('taskCount').textContent = String(unfinished.length);
    document.getElementById('taskCount').hidden = !unfinished.length;
    document.getElementById('finishedTaskCount').textContent = String(state.tasks.filter(t => t.status === 'complete').length);
    document.getElementById('tasksListHint').textContent = taskFilter === 'complete' ? 'Review finished work. Use ••• for details.' : 'Tap a task to start. Use ••• for details.';
    const visible = taskFilter === 'complete' ? state.tasks.filter(t => t.status === 'complete').sort((a,b) => new Date(b.completedAt) - new Date(a.completedAt)) : unfinished;
    document.getElementById('fullTaskList').innerHTML = visible.length ? visible.map(renderTaskCard).join('') : `<div class="task-card-empty">${taskFilter === 'complete' ? 'No finished tasks yet. Complete a task and it will appear here.' : 'A clear list. Add one small task to begin.'}</div>`;
    document.getElementById('fullTaskList').scrollTop = scrollTop;
  }
  function renderFocus() {
    const task = selectedTask();
    const title = document.getElementById('currentTaskTitle');
    const subtitle = document.getElementById('currentTaskSubtitle');
    const start = document.getElementById('startButton');
    const done = document.getElementById('doneButton');
    const options = document.getElementById('taskOptionsButton');
    start.classList.toggle('button-primary', !task?.activeSince);
    start.classList.toggle('button-soft', !!task?.activeSince);
    done.classList.toggle('button-soft', !task?.activeSince);
    if (task) {
      title.textContent = task.title;
      const schedule = task.scheduledAt ? new Date(task.scheduledAt).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : 'Ready now';
      const status = task.activeSince ? 'Stopwatch running' : task.status === 'queued' ? 'Ready when you are' : 'Paused · time saved';
      subtitle.textContent = `${status} · ${task.estimateMinutes} min estimate · ${task.priority} priority`;
      start.textContent = task.activeSince ? 'Pause' : task.status === 'queued' ? 'Start task' : 'Resume';
      done.disabled = false; options.disabled = false;
      document.getElementById('modeIndicator').dataset.mode = task.activeSince ? 'focused' : task.status === 'queued' ? 'ready' : 'paused';
      document.querySelector('#modeIndicator span').textContent = task.activeSince ? 'focused' : task.status === 'queued' ? 'ready' : 'paused';
      setTreeProgress(focusGrowth(task));
      document.getElementById('estimateNote').textContent = `${schedule} · about ${task.estimateMinutes} minutes planned`;
      document.getElementById('nextButton').hidden = !nextReadyTask();
    } else {
      title.textContent = 'What would you like to grow?';
      subtitle.textContent = 'Choose one small thing to begin.';
      start.textContent = 'Add a task';
      done.disabled = true; options.disabled = true;
      document.getElementById('modeIndicator').dataset.mode = 'ready';
      document.querySelector('#modeIndicator span').textContent = 'ready';
      setTreeProgress(Math.min(.72, completed().length * .045));
      document.getElementById('estimateNote').textContent = 'No countdown. Just time you can see.';
      document.getElementById('nextButton').hidden = !nextReadyTask();
    }
    document.getElementById('taskTitleButton').setAttribute('aria-label', task ? `View full task: ${task.title}` : 'Add a task');
  }
  function renderDaily() {
    const done = completedToday().length;
    const taskGoal = Math.max(1, Number(state.settings.dailyTaskGoal) || 3);
    const focusMin = Math.floor(todayFocusSeconds() / 60);
    const focusGoal = Math.max(1, Number(state.settings.dailyFocusGoal) || 60);
    const taskP = Math.min(100, done / taskGoal * 100);
    const focusP = Math.min(100, focusMin / focusGoal * 100);
    document.getElementById('dailyGoalText').textContent = `${done} of ${taskGoal} tasks · ${focusMin} of ${focusGoal} focus minutes`;
    document.getElementById('dailyGoalSubtext').textContent = done >= taskGoal && focusMin >= focusGoal ? 'You reached your goals. Lovely work.' : 'Little steps count, too.';
    const progress = Math.round((taskP + focusP) / 2);
    document.getElementById('dailyProgressBar').style.width = `${progress}%`;
    document.getElementById('dailyGoalProgress').setAttribute('aria-valuenow', String(progress));
    document.getElementById('dailyGoalProgress').setAttribute('aria-valuetext', `${done} of ${taskGoal} tasks and ${focusMin} of ${focusGoal} focus minutes`);
  }
  function render() {
    updateAchievements();
    document.documentElement.style.setProperty('--motion', state.settings.reducedMotion ? '0' : '1');
    document.body.classList.toggle('reduced-motion', !!state.settings.reducedMotion);
    document.body.classList.toggle('quiet-visual', state.settings.visualDetail === 'quiet');
    renderWallClock();
    document.getElementById('focusModeLabel').textContent = `New: ${modeLabel()}`;
    renderFocus(); renderTasks(); renderDaily();
    if (document.getElementById('taskOptionsDialog').open) renderTaskOptions();
    document.getElementById('checkTimeButton').disabled = !selectedTask();
    document.getElementById('elapsedClock').textContent = fmt(selectedTask() ? elapsed(selectedTask()) : 0);
    if (activePage === 'progress') renderProgress();
    renderContinuity();
  }
  function renderContinuity() {
    const task = selectedTask();
    document.querySelectorAll('.return-focus').forEach(button => {
      button.hidden = !task;
      button.querySelector('span').textContent = task?.title || '';
      button.querySelector('strong').textContent = task ? `${task.status === 'active' ? 'Running' : 'Saved'} · ${fmt(elapsed(task))}` : '';
    });
    document.getElementById('recoveryButton').hidden = !task || recoveryTaskId !== task.id;
  }
  function updateClock() {
    renderWallClock();
    const task = selectedTask();
    const second = task ? Math.floor(elapsed(task)) : 0;
    checkReminders();
    const tickKey = `${dayKey(Date.now())}-${Math.floor(Date.now() / 1000)}`;
    if (tickKey === lastSecond) return;
    lastSecond = tickKey;
    document.getElementById('elapsedClock').textContent = fmt(second);
    renderContinuity();
    if (task) document.querySelectorAll('.task-card[data-task]').forEach(card => {
      if (card.dataset.task === task.id) card.querySelector('.task-card-time').textContent = fmt(elapsed(task));
    });
    if (task) setTreeProgress(focusGrowth(task));
    renderDaily();
    updateAchievements();
    if (activePage === 'progress' && Math.floor(Date.now() / 60000) !== lastProgressMinute) {
      lastProgressMinute = Math.floor(Date.now() / 60000); renderProgress();
    }
    if (document.getElementById('taskOptionsDialog').open) renderTaskOptions();
  }
  function loadSettingsForm() {
    const s = state.settings;
    document.getElementById('metaphorSetting').value = s.metaphor;
    document.getElementById('visualSetting').value = s.visualDetail;
    document.getElementById('reminderSetting').value = String(s.reminderInterval);
    document.getElementById('checkinSetting').value = String(s.checkinInterval);
    document.getElementById('soundSetting').checked = !!s.sound;
    document.getElementById('vibrationSetting').checked = !!s.vibration;
    document.getElementById('motionSetting').checked = !!s.reducedMotion;
    document.getElementById('dailyTaskTarget').value = s.dailyTaskGoal;
    document.getElementById('dailyFocusTarget').value = s.dailyFocusGoal;
    document.getElementById('customFocusInput').value = s.customFocusMinutes;
    applyDraft(document.getElementById('settingsForm'), drafts.settings);
    settingsLoaded = true;
  }
  function renderProgress() {
    updateAchievements();
    const done = completed();
    const tasksToday = completedToday().length;
    const minutesToday = Math.floor(todayFocusSeconds() / 60);
    const xp = done.reduce((n,t) => n + (Number(t.xpAwarded) || 10), 0);
    const streak = currentStreak();
    const plant = done.length >= 20 ? 'Mature tree' : done.length >= 10 ? 'Young tree' : done.length >= 5 ? 'Sapling' : done.length >= 2 ? 'Sprout' : 'Seedling';
    const dayRows = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(); d.setDate(d.getDate() - 6 + i); const key = dayKey(d);
      const seconds = sessionsForDay(key).filter(s => s.mode !== 'break').reduce((n,s) => n + s.seconds, 0);
      return { key, day: d.toLocaleDateString([], { weekday: 'short' }), minutes: seconds / 60 };
    });
    const max = Math.max(15, ...dayRows.map(x => x.minutes));
    const badges = badgeDefinitions().map(([id, name]) => [name, state.achievements.find(a => a.id === id)]);
    const weekly = document.getElementById('summaryRange').value === 'week';
    const keys = new Set(weekly ? dayRows.map(d => d.key) : [todayKey()]);
    const summarySessions = [...keys].flatMap(sessionsForDay);
    const summaryTasks = done.filter(t => keys.has(dayKey(t.completedAt)));
    const breakdown = new Map();
    summarySessions.forEach(s => {
      const item = breakdown.get(s.taskId) || { title: s.title || state.tasks.find(t => t.id === s.taskId)?.title || done.find(t => t.id === s.taskId)?.title || 'Previous task', seconds: 0, mode: s.mode };
      item.seconds += s.seconds; breakdown.set(s.taskId, item);
    });
    const totalSeconds = summarySessions.reduce((n,s) => n + s.seconds, 0);
    const focusSeconds = summarySessions.filter(s => s.mode !== 'break').reduce((n,s) => n + s.seconds, 0);
    const summaryChecks = state.checkins.filter(h => keys.has(dayKey(h.date)));
    const meanError = summaryChecks.length ? summaryChecks.reduce((n,h) => n + Math.abs(h.actualSeconds - h.guessSeconds), 0) / summaryChecks.length : null;
    const summary = `<section class="summary-panel" aria-label="Time summary"><p><strong>${weekly ? 'Last seven days' : 'Today'}:</strong> ${summaryTasks.length} tasks completed · ${fmt(focusSeconds)} focus · ${fmt(totalSeconds - focusSeconds)} break time.</p><p>${meanError === null ? 'Try a time check-in to see your average estimation difference.' : `${summaryChecks.length} check-ins · average difference between guessed and actual time: ${fmt(meanError)}.`}</p><div class="summary-breakdown">${[...breakdown.values()].sort((a,b) => b.seconds - a.seconds).map(row => `<div class="history-row"><span><strong>${escapeHtml(row.title)}</strong><small>${row.mode === 'break' ? 'Break' : 'Focus'}</small></span><span>${fmt(row.seconds)}<small>${totalSeconds ? Math.round(row.seconds / totalSeconds * 100) : 0}% of tracked time</small></span></div>`).join('') || '<p class="muted-copy">Start a task to see where your time goes.</p>'}</div></section>`;
    const finishedInOrder = done.slice().sort((a,b) => new Date(a.completedAt) - new Date(b.completedAt));
    const growthSteps = [[1,'First leaf'],[2,'Sprout'],[5,'Sapling'],[10,'Young tree'],[20,'Mature tree']]
      .filter(([count]) => finishedInOrder.length >= count)
      .map(([count,name]) => `<div class="growth-history-row"><span class="growth-history-dot">✦</span><span><strong>${name}</strong><small>After task ${count} · ${new Date(finishedInOrder[count - 1].completedAt).toLocaleDateString()}</small></span></div>`).join('');
    const history = [...state.checkins].reverse().map(h => {
      const planned = h.plannedSeconds ? h.actualSeconds - h.plannedSeconds : 0;
      const comparison = comparisonText(h.actualSeconds, h.guessSeconds);
      const plannedText = h.plannedSeconds ? (planned > 30 ? ` · ${Math.round(planned / 60)} min over plan` : planned < -30 ? ` · ${Math.round(-planned / 60)} min under plan` : ' · near planned time') : '';
      return `<div class="history-row"><span><strong>${escapeHtml(h.title)}</strong><small>${new Date(h.date).toLocaleString()} · ${h.kind === 'ongoing' ? 'During work' : 'Completion'}</small></span><span>${fmt(h.guessSeconds)} guessed · ${fmt(h.actualSeconds)} actual<small>${comparison}${plannedText}</small></span></div>`;
    }).join('');
    const scrollTop = document.getElementById('progressScroll').scrollTop;
    document.getElementById('progressContent').innerHTML = `
      <section id="gardenProgressPanel" role="tabpanel" aria-labelledby="gardenProgressTab" data-progress-panel="garden">
      <div class="progress-hero"><div class="progress-plant" aria-hidden="true">${done.length >= 10 ? '🌳' : done.length >= 5 ? '🌿' : done.length >= 2 ? '🌱' : '🌰'}</div><div><span class="eyebrow">YOUR PLANT</span><h3>${plant}</h3><p>${done.length} finished · ${xp} garden points</p></div><span class="streak-chip">✦ ${streak} day streak</span></div>
      <h3 class="dash-heading">Little milestones</h3><div class="badge-grid">${badges.map(([name,earned]) => `<span class="badge ${earned?'earned':''}">${earned?'✦':'○'} ${name}${earned ? `<small>Earned ${new Date(earned.earnedAt).toLocaleDateString()}</small>` : ''}</span>`).join('')}</div>
      <h3 class="dash-heading">How your plant grew</h3><div class="growth-history">${growthSteps || '<p class="muted-copy">Your first task will plant the first leaf.</p>'}</div></section>
      <section id="overviewProgressPanel" role="tabpanel" aria-labelledby="overviewProgressTab" data-progress-panel="overview">
      <div class="progress-stats"><article><strong>${done.length}</strong><span>tasks finished</span></article><article><strong>${minutesToday}m</strong><span>focus time today</span></article><article><strong>${xp}</strong><span>garden points</span></article></div>
      <section class="goal-progress"><div><span>Today’s task goal</span><strong>${tasksToday} / ${state.settings.dailyTaskGoal}</strong></div><div class="progress-track"><i style="width:${Math.min(100,tasksToday / Math.max(1,state.settings.dailyTaskGoal)*100)}%"></i></div><div><span>Today’s focus goal</span><strong>${minutesToday} / ${state.settings.dailyFocusGoal} min</strong></div><div class="progress-track"><i style="width:${Math.min(100,minutesToday / Math.max(1,state.settings.dailyFocusGoal)*100)}%"></i></div></section>
      <h3 class="dash-heading">Your last seven days</h3><div class="week-chart" role="list" aria-label="Daily focus minutes">${dayRows.map(x => `<div class="week-col" role="listitem" aria-label="${x.day}: ${Math.round(x.minutes)} minutes"><span>${Math.round(x.minutes)}m</span><i aria-hidden="true" style="height:${Math.max(3,x.minutes / max * 100)}%"></i><small>${x.day}</small></div>`).join('')}</div></section>
      <section id="timeProgressPanel" role="tabpanel" aria-labelledby="timeProgressTab" data-progress-panel="time">
      <h3 class="dash-heading">Your time summary</h3>${summary}
      <h3 class="dash-heading">Planned vs. actual task time</h3><div class="history-list">${done.slice().sort((a,b) => new Date(b.completedAt) - new Date(a.completedAt)).map(t => `<div class="history-row"><span><strong>${escapeHtml(t.title)}</strong><small>${new Date(t.completedAt).toLocaleDateString()}</small></span><span>${t.estimateMinutes}m planned · ${fmt(t.elapsedSeconds)} actual<small>${comparisonText(t.elapsedSeconds, t.estimateMinutes * 60)}</small></span></div>`).join('') || '<p class="muted-copy">Complete a task to compare your plan with actual time.</p>'}</div>
      <h3 class="dash-heading">Time-awareness check-ins</h3><div class="history-list">${history || '<p class="muted-copy">Use Check my time during work, or add a guess when finishing.</p>'}</div></section>`;
    setProgressTab(progressTab);
    document.getElementById('timeProgressPanel').insertAdjacentHTML('beforeend', `<h3 class="dash-heading">Recorded-time corrections</h3><p class="field-hint">Corrections update task totals and daily summaries. Check-ins keep their original observed times.</p><div class="history-list">${[...state.corrections].reverse().map(row => `<div class="history-row"><span><strong>${escapeHtml(row.title)}</strong><small>${new Date(row.date).toLocaleString()}${row.reason ? ` · ${escapeHtml(row.reason)}` : ''}</small></span><span>${fmt(row.beforeSeconds)} → ${fmt(row.afterSeconds)}<small>Changed by you</small></span></div>`).join('') || '<p class="muted-copy">No time corrections yet.</p>'}</div>`);
    document.getElementById('progressScroll').scrollTop = scrollTop;
  }
  function openTimeReview(id) {
    const task = state.tasks.find(t => t.id === id);
    if (!task) return;
    if (task.status === 'active') { stopSegment(task); task.status = 'paused'; task.pausedAt = Date.now(); save(); render(); }
    reviewTaskId = id;
    document.getElementById('timeReviewContext').textContent = `${task.title} · ${fmt(elapsed(task))} recorded. ${task.status === 'complete' ? 'Finished task.' : 'Stopwatch paused for review.'}`;
    document.getElementById('correctedMinutesInput').value = String(Math.round(elapsed(task) / 60 * 1000000) / 1000000);
    document.getElementById('correctionReasonInput').value = '';
    showSheet('timeReviewDialog');
  }
  function exportBackup() {
    const snapshot = JSON.parse(JSON.stringify(state));
    const at = Date.now();
    snapshot.tasks.forEach(task => {
      if (task.status !== 'active') return;
      const seconds = task.activeSince ? Math.max(0, (at - task.activeSince) / 1000) : 0;
      recordSegment(task, seconds, at, snapshot);
      task.elapsedSeconds = (Number(task.elapsedSeconds) || 0) + seconds;
      task.activeSince = null; task.status = 'paused'; task.pausedAt = at;
    });
    delete snapshot.awaySince;
    const blob = new Blob([JSON.stringify({ app: 'Sprout', version: 1, exportedAt: new Date(at).toISOString(), state: snapshot }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a'); link.href = url; link.download = `sprout-backup-${dayKey(at)}.json`;
    link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    document.getElementById('backupStatus').textContent = 'Backup download requested. Your current stopwatch keeps its state.';
  }
  function validateBackup(value) {
    const fail = () => { throw Error('Choose a valid Sprout version 1 backup. Your current data has not changed.'); };
    const object = x => x && typeof x === 'object' && !Array.isArray(x);
    const text = (x, limit = 200) => typeof x === 'string' && x.length > 0 && x.length <= limit;
    const number = (x, max = 31536000) => typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= max;
    const date = x => typeof x === 'string' && Number.isFinite(Date.parse(x));
    if (!object(value) || value.app !== 'Sprout' || value.version !== 1 || !date(value.exportedAt) || !object(value.state)) fail();
    const s = value.state;
    if (!object(s.settings)) fail();
    for (const key of ['tasks', 'sessions', 'checkins', 'completionHistory', 'achievements']) if (!Array.isArray(s[key]) || s[key].length > 100000) fail();
    if (s.corrections !== undefined && (!Array.isArray(s.corrections) || s.corrections.length > 100000)) fail();
    const taskValid = t => object(t) && text(t.id) && text(t.title, 90) && ['queued','active','paused','complete'].includes(t.status) && ['high','medium','low'].includes(t.priority) && number(t.estimateMinutes,600) && t.estimateMinutes >= 1 && number(t.elapsedSeconds) && date(t.createdAt) && (!t.scheduledAt || date(t.scheduledAt)) && (t.status !== 'complete' || date(t.completedAt)) && (t.status !== 'active' || (number(t.activeSince, 8640000000000000) && t.activeSince > 0));
    if (![...s.tasks, ...s.completionHistory].every(taskValid) || new Set(s.tasks.map(t => t.id)).size !== s.tasks.length) fail();
    if (s.tasks.filter(t => t.status === 'active').length > 1 || s.tasks.some(t => t.status === 'active' && t.id !== s.activeTaskId)) fail();
    if (s.activeTaskId !== null && !s.tasks.some(t => t.id === s.activeTaskId && t.status !== 'complete')) fail();
    if (!s.sessions.every(r => object(r) && text(r.taskId) && number(r.seconds) && /^\d{4}-\d{2}-\d{2}$/.test(r.date) && date(r.timestamp))) fail();
    if (!s.checkins.every(r => object(r) && text(r.taskId) && text(r.title,90) && date(r.date) && number(r.actualSeconds) && number(r.guessSeconds))) fail();
    if (!s.achievements.every(r => object(r) && text(r.id) && text(r.name) && date(r.earnedAt))) fail();
    if (!(s.corrections || []).every(r => object(r) && text(r.taskId) && text(r.title,90) && date(r.date) && number(r.beforeSeconds) && number(r.afterSeconds) && typeof r.reason === 'string' && r.reason.length <= 160)) fail();
    const settings = { ...DEFAULT_SETTINGS };
    const enums = { metaphor:['tree','balloon'], focusMode:['focus','break','custom'], visualDetail:['full','quiet'] };
    for (const [key, options] of Object.entries(enums)) { if (s.settings[key] !== undefined && !options.includes(s.settings[key])) fail(); settings[key] = s.settings[key] ?? settings[key]; }
    for (const key of ['sound','vibration','reducedMotion']) { if (s.settings[key] !== undefined && typeof s.settings[key] !== 'boolean') fail(); settings[key] = s.settings[key] ?? settings[key]; }
    for (const [key, min, max] of [['dailyTaskGoal',1,20],['dailyFocusGoal',5,720],['customFocusMinutes',1,240],['reminderInterval',0,1200],['checkinInterval',0,1200]]) {
      if (s.settings[key] !== undefined && (!number(s.settings[key],max) || s.settings[key] < min)) fail();
      settings[key] = s.settings[key] ?? settings[key];
    }
    for (const key of ['reminderInterval','checkinInterval']) if (![0,300,600,900,1200].includes(settings[key])) fail();
    const restored = { ...emptyState(), tasks:s.tasks, sessions:s.sessions, checkins:s.checkins, completionHistory:s.completionHistory, achievements:s.achievements, corrections:s.corrections || [], activeTaskId:s.activeTaskId, settings };
    // Even backups from other versions never resume a timer across the gap.
    for (const task of restored.tasks) if (task.status === 'active') {
      const end = Date.parse(value.exportedAt);
      const seconds = Math.max(0, (end - task.activeSince) / 1000);
      if (!number(seconds)) fail();
      recordSegment(task, seconds, end, restored); task.elapsedSeconds += seconds;
      if (!number(task.elapsedSeconds)) fail();
      task.activeSince = null; task.status = 'paused'; task.pausedAt = Date.now();
    }
    return restored;
  }
  document.getElementById('timeReviewForm').addEventListener('submit', event => {
    event.preventDefault();
    const task = state.tasks.find(t => t.id === reviewTaskId);
    const input = document.getElementById('correctedMinutesInput');
    if (!task || !input.reportValidity()) return;
    const before = elapsed(task), after = Math.round(Number(input.value) * 60);
    if (Math.abs(after - before) >= 0.5) {
      let remove = Math.max(0, before - after);
      for (let i = state.sessions.length - 1; i >= 0 && remove > 0; i--) {
        const segment = state.sessions[i];
        if (segment.taskId !== task.id) continue;
        const amount = Math.min(segment.seconds, remove); segment.seconds -= amount; remove -= amount;
      }
      state.sessions = state.sessions.filter(segment => segment.seconds > 0);
      if (after > before) recordSegment(task, after - before);
      state.corrections.push({ taskId:task.id, title:task.title, date:new Date().toISOString(), beforeSeconds:before, afterSeconds:after, reason:document.getElementById('correctionReasonInput').value.trim() });
      task.elapsedSeconds = after; task.lastCheckinElapsed = Math.min(task.lastCheckinElapsed || 0, after);
      state.completionHistory = state.completionHistory.map(t => t.id === task.id ? {...task} : t);
    }
    recoveryTaskId = null; save(); render(); document.getElementById('timeReviewDialog').close(); toast('Recorded time reviewed. Your task is saved.');
  });
  document.getElementById('reviewTimeButton').addEventListener('click', () => openTimeReview(optionsTaskId));
  document.getElementById('recoveryButton').addEventListener('click', () => openTimeReview(state.activeTaskId));
  document.getElementById('deferCheckinButton').addEventListener('click', () => {
    const task = activeTask(); if (task) { task.lastCheckinElapsed = elapsed(task); save(); }
    document.getElementById('checkTimeButton').textContent = 'Check my time'; document.getElementById('deferCheckinButton').hidden = true;
  });
  document.querySelectorAll('.return-focus').forEach(button => button.addEventListener('click', () => navigate('focus')));
  for (const id of ['exportBackupButton','exportBeforeRestoreButton']) document.getElementById(id).addEventListener('click', exportBackup);
  document.getElementById('importBackupButton').addEventListener('click', () => document.getElementById('backupFileInput').click());
  document.getElementById('backupFileInput').addEventListener('change', async event => {
    const file = event.target.files[0]; if (!file) return;
    pendingRestore = null;
    try {
      if (file.size > 10 * 1024 * 1024) throw Error('Choose a backup smaller than 10 MB. Your current data has not changed.');
      pendingRestore = validateBackup(JSON.parse(await file.text()));
      document.getElementById('restoreSummary').textContent = `This backup contains ${pendingRestore.tasks.length} tasks and ${pendingRestore.checkins.length} check-ins.`;
      showSheet('restoreDialog');
    } catch (error) { document.getElementById('backupStatus').textContent = error instanceof SyntaxError ? 'This file is not valid JSON. Your current data has not changed.' : error.message; }
    event.target.value = '';
  });
  document.getElementById('confirmRestoreButton').addEventListener('click', () => {
    if (!pendingRestore) return;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(pendingRestore)); }
    catch { toast('Restore could not be saved. Your current data has not changed.', 'error'); return; }
    state = pendingRestore; pendingRestore = null; pendingFinish = null; recoveryTaskId = null; storageError = false;
    drafts = {}; persistDrafts(); settingsLoaded = false;
    document.getElementById('restoreDialog').close(); loadSettingsForm(); render();
    document.getElementById('backupStatus').textContent = 'Backup restored. Any running task was restored paused at its saved time.';
  });
  for (const id of ['taskForm','settingsForm']) for (const type of ['input','change']) document.getElementById(id).addEventListener(type, event => {
    if (event.target.type === 'file') return;
    const draft = captureForm(event.currentTarget);
    if (id === 'settingsForm') drafts.settings = draft;
    else { drafts.tasks ||= {}; drafts.tasks[draft.editingTaskId || 'new'] = draft; }
    persistDrafts();
  });
  function rememberAway() { if (activeTask()) awaySince = Date.now(); }
  window.addEventListener('pagehide', rememberAway);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) rememberAway();
    else {
      if (activeTask() && awaySince && Date.now() - awaySince >= 60000) recoveryTaskId = state.activeTaskId;
      awaySince = 0; render();
    }
  });

  function handleCardAction(event) {
    const button = event.target.closest('[data-action]');
    const card = event.target.closest('[data-task]');
    if (!button || !card) return;
    const task = state.tasks.find(t => t.id === card.dataset.task);
    if (!task) return;
    if (button.dataset.action === 'activate') {
      if (task.status === 'complete') return;
      const returning = task.status === 'paused';
      beginTask(task); returnToFocus(); toast(returning ? 'Welcome back. Your time is saved.' : 'One thing, right here.');
    }
    if (button.dataset.action === 'options') openTaskOptions(task);
  }

  document.getElementById('taskForm').addEventListener('submit', event => {
    event.preventDefault();
    const title = document.getElementById('taskTitleInput').value.trim();
    const estimate = Math.max(1, Math.min(600, Number(document.getElementById('taskEstimateInput').value) || modeMinutes()));
    const priority = document.getElementById('taskPriorityInput').value;
    const scheduleValue = document.getElementById('taskScheduleInput').value;
    const scheduledAt = scheduleValue ? new Date(scheduleValue).toISOString() : null;
    const id = document.getElementById('editingTaskId').value;
    const startNow = event.submitter?.id !== 'saveLaterButton';
    if (!title) { document.getElementById('taskTitleInput').focus(); return; }
    if (!id && startNow && (!scheduledAt || new Date(scheduledAt).getTime() <= Date.now())) returnToFocus();
    if (id) updateTask(id, { title, estimateMinutes: estimate, priority, scheduledAt });
    else addTask({ title, estimateMinutes: estimate, priority, scheduledAt, startNow });
    if (!storageError && drafts.tasks) delete drafts.tasks[id || 'new'];
    persistDrafts();
    document.getElementById('taskDialog').close(); document.getElementById('taskForm').reset();
    document.getElementById('taskEstimateInput').value = modeMinutes();
    document.getElementById('editingTaskId').value = '';
  });
  document.getElementById('taskScheduleInput').addEventListener('input', updateTaskFormActions);
  document.getElementById('taskForm').addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.defaultPrevented && event.target.tagName === 'INPUT') {
      event.preventDefault(); document.getElementById('taskForm').requestSubmit(document.getElementById('saveTaskButton'));
    }
  });
  document.getElementById('checkinForm').addEventListener('submit', event => {
    event.preventDefault();
    const raw = document.getElementById('timeGuessInput').value;
    if (!pendingFinish) return;
    if (pendingFinish.phase === 'result') {
      if (pendingFinish.kind === 'complete') finishTask(pendingFinish.guessMinutes ?? null);
      else resumeCheckin();
    } else compareCheckin(raw === '' ? null : Number(raw));
  });
  document.getElementById('skipCheckinButton').addEventListener('click', () => compareCheckin(null));
  document.getElementById('cancelCheckinButton').addEventListener('click', resumeCheckin);
  document.getElementById('checkTimeButton').addEventListener('click', () => startCheckin(selectedTask(), 'ongoing'));
  document.getElementById('checkinDialog').addEventListener('cancel', event => { event.preventDefault(); resumeCheckin(); });
  document.getElementById('startButton').addEventListener('click', () => {
    const task = selectedTask();
    if (!task) openTaskDialog();
    else if (task.activeSince) pauseActive();
    else beginTask(task);
  });
  document.getElementById('doneButton').addEventListener('click', () => startCheckin(selectedTask()));
  document.getElementById('addHardware').addEventListener('click', () => openTaskDialog());
  document.getElementById('listAddButton').addEventListener('click', () => openTaskDialog());
  document.getElementById('fullTaskList').addEventListener('click', handleCardAction);
  document.getElementById('nextButton').addEventListener('click', () => { const next = nextReadyTask(); if (next) beginTask(next); returnToFocus(); document.getElementById('taskOptionsDialog').close(); });
  document.getElementById('taskOptionsButton').addEventListener('click', () => openTaskOptions(selectedTask()));
  document.getElementById('taskTitleButton').addEventListener('click', () => { const task = selectedTask(); if (task) openTaskOptions(task); else openTaskDialog(); });
  document.getElementById('editCurrentButton').addEventListener('click', () => { const task = state.tasks.find(t => t.id === optionsTaskId); if (task) openTaskDialog(task); });
  document.getElementById('deleteCurrentButton').addEventListener('click', () => { if (optionsTaskId) deleteTask(optionsTaskId); });
  document.getElementById('finishOptionButton').addEventListener('click', () => startCheckin(state.tasks.find(t => t.id === optionsTaskId)));
  document.getElementById('startOptionButton').addEventListener('click', () => {
    const task = state.tasks.find(t => t.id === optionsTaskId);
    if (!task) return;
    if (task.status === 'active') pauseActive(); else beginTask(task);
    returnToFocus(); document.getElementById('taskOptionsDialog').close();
  });
  document.getElementById('confirmDeleteButton').addEventListener('click', () => {
    const id = pendingDeleteId; pendingDeleteId = null;
    const dialog = document.getElementById('deleteDialog');
    delete dialog.dataset.returnTo;
    delete document.getElementById('taskOptionsDialog').dataset.returnTo;
    document.getElementById('deleteDialog').close();
    if (id) deleteTask(id, true);
  });
  document.getElementById('focusModeButton').addEventListener('click', () => {
    document.getElementById('customModeHint').textContent = `${state.settings.customFocusMinutes} min`;
    document.querySelectorAll('[data-mode]').forEach(button => { if (button.tagName === 'BUTTON') button.setAttribute('aria-pressed', String(button.dataset.mode === state.settings.focusMode)); });
    showSheet('modeDialog');
  });
  document.querySelectorAll('button[data-mode]').forEach(button => button.addEventListener('click', () => {
    state.settings.focusMode = button.dataset.mode; save(); render();
    document.getElementById('modeDialog').close(); toast(`${modeLabel()} selected for new tasks.`);
  }));
  document.querySelectorAll('[data-page-link]').forEach(link => link.addEventListener('click', event => {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault(); navigate(link.dataset.pageLink);
  }));
  window.addEventListener('hashchange', () => navigate(location.hash.slice(1), { replace: true }));
  document.querySelectorAll('[data-task-filter]').forEach(button => button.addEventListener('click', () => {
    taskFilter = button.dataset.taskFilter;
    document.querySelectorAll('[data-task-filter]').forEach(tab => { tab.setAttribute('aria-selected', String(tab === button)); tab.tabIndex = tab === button ? 0 : -1; });
    document.getElementById('fullTaskList').setAttribute('aria-labelledby', button.id);
    renderTasks(); document.getElementById('fullTaskList').scrollTop = 0;
  }));
  document.querySelectorAll('[data-settings-tab]').forEach(button => button.addEventListener('click', () => setSettingsTab(button.dataset.settingsTab)));
  document.querySelectorAll('[data-progress-tab]').forEach(button => button.addEventListener('click', () => setProgressTab(button.dataset.progressTab)));
  document.querySelectorAll('[role="tablist"]').forEach(list => list.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    const tabs = [...list.querySelectorAll('[role="tab"]')];
    let index = tabs.indexOf(document.activeElement);
    index = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
    event.preventDefault(); tabs[index].click(); tabs[index].focus();
  }));
  document.querySelectorAll('dialog').forEach(dialog => {
    dialog.addEventListener('close', () => {
      if (!document.querySelector('dialog[open]') && !suspendedDialog) {
        const parent = dialog.dataset.returnTo;
        delete dialog.dataset.returnTo;
        if (parent && document.getElementById('orientationGate').hidden) {
          if (parent === 'taskOptionsDialog') renderTaskOptions();
          showSheet(parent);
        }
      }
      updateNavigation();
    });
    // Swipe from the header to dismiss, with the close button always available.
    let startY = null;
    dialog.querySelector('.dialog-top')?.addEventListener('pointerdown', event => {
      if (event.pointerType === 'touch' && !event.target.closest('button')) {
        startY = event.clientY; event.currentTarget.setPointerCapture(event.pointerId);
      }
    });
    dialog.querySelector('.dialog-top')?.addEventListener('pointerup', event => {
      if (startY !== null && event.clientY - startY > 64) {
        if (dialog.id === 'checkinDialog') resumeCheckin(); else dialog.close();
      }
      startY = null;
    });
  });
  document.getElementById('settingsForm').addEventListener('submit', event => { event.preventDefault(); document.getElementById('saveSettingsButton').click(); });
  document.getElementById('summaryRange').addEventListener('change', renderProgress);
  document.getElementById('saveSettingsButton').addEventListener('click', () => {
    const invalid = [...document.querySelectorAll('#settingsForm input')].find(input => !input.validity.valid);
    if (invalid) { setSettingsTab(invalid.closest('[data-settings-panel]').dataset.settingsPanel); invalid.reportValidity(); return; }
    state.settings = {
      ...state.settings,
      metaphor: document.getElementById('metaphorSetting').value,
      visualDetail: document.getElementById('visualSetting').value,
      reminderInterval: Number(document.getElementById('reminderSetting').value),
      checkinInterval: Number(document.getElementById('checkinSetting').value),
      sound: document.getElementById('soundSetting').checked,
      vibration: document.getElementById('vibrationSetting').checked,
      reducedMotion: document.getElementById('motionSetting').checked,
      dailyTaskGoal: Math.min(20, Math.max(1, Number(document.getElementById('dailyTaskTarget').value) || 3)),
      dailyFocusGoal: Math.min(720, Math.max(5, Number(document.getElementById('dailyFocusTarget').value) || 60)),
      customFocusMinutes: Math.min(240, Math.max(1, Number(document.getElementById('customFocusInput').value) || 30))
    };
    if (save()) { delete drafts.settings; persistDrafts(); }
    render(); toast('Your preferences are saved.');
  });
  document.querySelectorAll('[data-close]').forEach(button => button.addEventListener('click', () => document.getElementById(button.dataset.close).close()));
  document.getElementById('reminderContinueButton').addEventListener('click', () => {
    document.getElementById('reminderDialog').close(); state.lastActivityAt = Date.now(); save();
  });
  document.getElementById('reminderPauseButton').addEventListener('click', () => {
    document.getElementById('reminderDialog').close(); const id = document.getElementById('reminderDialog').dataset.taskId;
    if (activeTask()?.id === id) pauseActive();
    else { const task = state.tasks.find(t => t.id === id); if (task) { task.inactiveReminderSent = true; save(); toast('That task is saved for whenever you’re ready.'); } }
  });
  document.getElementById('reminderDoneButton').addEventListener('click', () => {
    const id = document.getElementById('reminderDialog').dataset.taskId;
    const task = state.tasks.find(t => t.id === id);
    document.getElementById('reminderDialog').close();
    if (task) startCheckin(task);
  });
  document.addEventListener('pointerdown', setActivity, { passive: true });
  document.addEventListener('keydown', event => {
    setActivity();
    if (event.key === 'Enter' && document.getElementById('timeGuessInput') === document.activeElement) {
      event.preventDefault(); document.getElementById('checkinForm').requestSubmit();
    }
  });
  document.getElementById('taskTitleInput').addEventListener('keydown', event => {
    if (event.key === 'Enter') { event.preventDefault(); document.getElementById('taskEstimateInput').focus(); document.getElementById('taskEstimateInput').select(); }
  });
  document.addEventListener('focusin', event => {
    updateViewport();
    if (!event.target.matches('input, select')) return;
    setTimeout(() => revealField(event.target), 180);
  });
  document.addEventListener('focusout', () => requestAnimationFrame(updateViewport));
  window.visualViewport?.addEventListener('resize', updateViewport);
  window.visualViewport?.addEventListener('scroll', updateViewport);
  window.addEventListener('resize', updateViewport);
  window.addEventListener('storage', event => {
    if (event.key !== STORAGE_KEY) return;
    // Another tab owns the latest state; discard any older pending completion.
    pendingFinish = null;
    document.getElementById('checkinDialog').close();
    reviewTaskId = null;
    document.getElementById('timeReviewDialog').close();
    document.body.classList.remove('guessing-time');
    state = loadState(); settingsLoaded = false;
    if (activePage === 'settings') loadSettingsForm();
    render();
  });

  updateViewport(); render(); navigate(location.hash.slice(1) || 'focus', { replace: true, focus: false });
  setInterval(updateClock, 250);
  if ('serviceWorker' in navigator) addEventListener('online', () => toast('Sprout is ready to grow offline, too.'));
})();
