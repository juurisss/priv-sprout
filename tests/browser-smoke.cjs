// Dependency-free browser smoke test. Requires Node 22+ and Edge/Chromium.
'use strict';
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
function findBrowser() {
  if (process.env.SPROUT_BROWSER) return process.env.SPROUT_BROWSER;
  const cached = path.join(os.homedir(), '.cache', 'puppeteer', 'chrome-headless-shell');
  if (fs.existsSync(cached)) {
    const versions = fs.readdirSync(cached).sort((a,b) => b.localeCompare(a, undefined, { numeric: true }));
    for (const version of versions) {
      const executable = path.join(cached, version, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe');
      if (fs.existsSync(executable)) return executable;
    }
  }
  return ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', '/usr/bin/chromium', '/usr/bin/google-chrome'].find(p => fs.existsSync(p));
}
const browserPath = findBrowser();
const port = 19371, debugPort = 19372;
const origin = `http://127.0.0.1:${port}`;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sprout-browser-'));
let browser, server, socket;
async function waitFor(url) {
  for (let i = 0; i < 100; i++) {
    try { const response = await fetch(url); if (response.ok) return await response.json(); } catch {}
    await delay(100);
  }
  throw Error(`Could not connect to ${url}`);
}
async function main() {
  assert.ok(browserPath && fs.existsSync(browserPath), 'Set SPROUT_BROWSER to your Edge/Chromium executable.');
  server = spawn(process.execPath, ['server.js'], { cwd: root, env: { ...process.env, PORT: String(port) }, windowsHide: true, stdio: 'ignore' });
  browser = spawn(browserPath, ['--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run', '--no-default-browser-check', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, 'about:blank'], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  let browserLog = '';
  browser.stderr.on('data', chunk => { browserLog += chunk; });
  browser.on('exit', code => { if (code) console.error(`Browser exited (${code}): ${browserLog}`); });
  const pages = await waitFor(`http://127.0.0.1:${debugPort}/json/list`).catch(error => { throw Error(`${error.message}\n${browserLog}`); });
  const page = pages.find(p => p.type === 'page');
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let serial = 0;
  const pending = new Map();
  const errors = [];
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails);
    if (!message.id) return;
    const entry = pending.get(message.id);
    if (!entry) return;
    pending.delete(message.id);
    if (message.error) entry.reject(Error(message.error.message)); else entry.resolve(message.result);
  };
  function cdp(method, params = {}) {
    const id = ++serial;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evaluate(expression) {
    const response = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (response.exceptionDetails) throw Error(JSON.stringify(response.exceptionDetails));
    return response.result.value;
  }
  async function until(expression) {
    for (let i = 0; i < 80; i++) { if (await evaluate(expression)) return; await delay(50); }
    throw Error(`Timed out: ${expression}\n${JSON.stringify(await evaluate(`({hidden:document.hidden,hash:location.hash,dialogs:[...document.querySelectorAll('dialog[open]')].map(d=>d.id),gate:document.getElementById('orientationGate').hidden,stored:JSON.parse(localStorage.getItem('sprout-device-v1'))})`))}\n${JSON.stringify(errors)}`);
  }
  const click = id => evaluate(`document.getElementById(${JSON.stringify(id)}).click()`);
  const data = () => evaluate(`JSON.parse(localStorage.getItem('sprout-device-v1'))`);
  const tick = async milliseconds => { await evaluate(`window.__now += ${milliseconds}`); await delay(350); };
  const reload = async ({keepRoute=false,ignoreCache=true}={}) => { if(!keepRoute) await evaluate(`history.replaceState(null,'','#focus')`); await cdp('Page.reload', { ignoreCache }); await delay(150); await until(`!!document.getElementById('startButton') && document.getElementById('todayLabel').textContent.length > 0`); };
  await cdp('Runtime.enable');
  await cdp('Page.enable');
  await cdp('Emulation.setFocusEmulationEnabled', { enabled: true });
  await cdp('Emulation.setDeviceMetricsOverride', { width: 844, height: 390, deviceScaleFactor: 1, mobile: true });
  await cdp('Emulation.setTouchEmulationEnabled', { enabled: true });
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `window.__now = new Date(2026, 9, 19, 12).getTime(); const NativeDate = Date; window.Date = class extends NativeDate { constructor(...args) { super(...(args.length ? args : [window.__now])); } static now() { return window.__now; } };` });
  await cdp('Page.navigate', { url: origin });
  await until(`!!document.getElementById('todayLabel') && document.getElementById('todayLabel').textContent.length > 0`);
  assert.equal(await evaluate(`document.querySelectorAll('dialog[open]').length`), 0);
  assert.equal(await evaluate(`document.getElementById('startButton').classList.contains('button-primary')`), true, 'The empty screen gives Add a task primary emphasis');
  assert.equal(await evaluate(`document.getElementById('wallClock').textContent === new Date().toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})`), true, 'Header shows current local time');
  await click('startButton');
  await evaluate(`document.getElementById('taskTitleInput').value = 'Biology <notes>'; document.getElementById('taskEstimateInput').value = '10'; document.getElementById('taskPriorityInput').value = 'high'; document.getElementById('taskForm').requestSubmit();`);
  const runningBeforeNavigation = (await data()).tasks[0];
  await tap('#tasksButton'); await checkPage('tasksPage');
  assert.equal(await evaluate(`[...document.querySelectorAll('.nav-button')].every(e=>e.tagName==='A'&&e.getAttribute('href')==='#'+e.dataset.pageLink&&!e.hasAttribute('aria-haspopup'))`), true, 'Navigation uses real page links');
  await tap('#progressButton'); await checkPage('progressPage');
  await tap('#settingsButton'); await checkPage('settingsPage');
  await evaluate(`history.back()`); await until(`location.hash==='#progress'&&!document.getElementById('progressPage').hidden`);
  await evaluate(`history.forward()`); await until(`location.hash==='#settings'&&!document.getElementById('settingsPage').hidden`);
  await evaluate(`document.getElementById('dailyTaskTarget').value='5';document.getElementById('dailyTaskTarget').dispatchEvent(new Event('input',{bubbles:true}))`);
  await tap('#tasksButton'); await tap('#settingsButton');
  assert.equal(await evaluate(`document.getElementById('dailyTaskTarget').value`), '5', 'Settings drafts survive page changes');
  await reload({keepRoute:true}); await checkPage('settingsPage');
  assert.equal(await evaluate(`document.getElementById('dailyTaskTarget').value`), '5', 'Reload restores a separate unsaved settings draft');
  assert.equal((await data()).settings.dailyTaskGoal, 3, 'Restoring a draft does not apply unsaved settings');
  await evaluate(`localStorage.removeItem('sprout-drafts-v1')`); await reload({keepRoute:true});
  await evaluate(`history.replaceState(null,'','#progress')`); await reload({keepRoute:true}); await checkPage('progressPage');
  await evaluate(`history.replaceState(null,'','#not-a-page')`); await reload({keepRoute:true});
  assert.equal(await evaluate(`location.hash`), '#focus', 'Unknown routes fall back to Focus');
  const runningAfterNavigation = (await data()).tasks[0];
  assert.equal(runningAfterNavigation.status, 'active');
  assert.equal(runningAfterNavigation.activeSince, runningBeforeNavigation.activeSince, 'Navigation and reload preserve the running stopwatch');
  console.log('PASS: real nonmodal pages, selected navbar, URL routes, browser back/forward, deep links, drafts, and uninterrupted timer');
  await tick(120000);
  assert.equal(await evaluate(`document.getElementById('wallClock').textContent === new Date().toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})`), true, 'Current clock updates as time passes');
  assert.equal((await data()).tasks[0].status, 'active');
  assert.equal(await evaluate(`document.getElementById('startButton').classList.contains('button-primary')`), false, 'Pause becomes secondary during work');
  await click('checkTimeButton');
  assert.equal(await evaluate(`document.getElementById('checkinDialog').open`), true);
  assert.equal(await evaluate(`getComputedStyle(document.getElementById('elapsedClock')).visibility`), 'hidden');
  assert.ok(!(await evaluate(`document.getElementById('checkinTaskName').textContent`)).includes('00:02:00'));
  await tick(60000);
  await evaluate(`document.getElementById('timeGuessInput').value = '1'; document.getElementById('checkinForm').requestSubmit();`);
  assert.ok((await evaluate(`document.getElementById('checkinResult').textContent`)).includes('Underestimated by 00:01:00'));
  assert.equal((await data()).checkins[0].actualSeconds, 120);
  await click('compareCheckinButton');
  assert.equal((await data()).tasks[0].status, 'active');
  await tick(60000);
  await click('doneButton');
  await click('skipCheckinButton');
  assert.ok((await evaluate(`document.getElementById('checkinResult').textContent`)).includes('00:03:00'));
  await click('compareCheckinButton');
  let saved = await data();
  assert.equal(saved.tasks[0].status, 'complete');
  assert.equal(saved.completionHistory[0].xpAwarded, 15);
  assert.equal(saved.sessions.reduce((sum,s) => sum + s.seconds, 0), 180);
  assert.ok(saved.achievements.some(a => a.id === 'time-explorer'));
  await tap('#tasksButton'); await checkPage('tasksPage');
  assert.equal(await evaluate(`document.getElementById('finishedTaskCount').textContent`), '1');
  await tap('#completedTab');
  assert.equal(await evaluate(`document.getElementById('completedTab').getAttribute('aria-selected')`), 'true');
  assert.equal(await evaluate(`document.querySelectorAll('#fullTaskList .is-complete').length`), 1, 'Finished tasks button reveals completed work');
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('#fullTaskList .task-card-main')).opacity`), '1', 'Finished task titles remain readable');
  assert.ok((await evaluate(`document.getElementById('tasksListHint').textContent`)).includes('Review finished work'));
  assert.ok((await evaluate(`document.querySelector('#fullTaskList .task-card-meta').textContent`)).includes('Finished Oct 19'));
  assert.equal(await evaluate(`document.querySelector('#fullTaskList .task-card-time').textContent`), '00:03:00');
  await screenshot('finished-tasks-page');
  await reload({keepRoute:true}); await checkPage('tasksPage'); await tap('#completedTab');
  assert.equal(await evaluate(`document.querySelectorAll('#fullTaskList .is-complete').length`), 1, 'Previously finished tasks survive reloads');
  await click('progressButton');
  await evaluate(`document.getElementById('summaryRange').value = 'week'; document.getElementById('summaryRange').dispatchEvent(new Event('change'));`);
  assert.ok((await evaluate(`document.getElementById('progressContent').textContent`)).includes('Last seven days:'));
  assert.ok((await evaluate(`document.getElementById('progressContent').textContent`)).includes('Biology <notes>'));
  assert.equal(await evaluate(`document.querySelectorAll('#progressContent notes').length`), 0, 'Task titles must be escaped');
  await evaluate(`document.getElementById('focusNavButton').click(); document.getElementById('tasksButton').click(); document.getElementById('completedTab').click(); document.querySelector('[data-action="options"]').click(); document.getElementById('deleteCurrentButton').click(); document.getElementById('confirmDeleteButton').click();`);
  await reload();
  saved = await data();
  assert.equal(saved.tasks.length, 0);
  assert.equal(saved.completionHistory.length, 1);
  assert.ok(saved.achievements.some(a => a.id === 'first-leaf'));
  console.log('PASS: task CRUD, blind check-in, comparison, pause exclusion, completion XP, history persistence, weekly summary, escaping');

  // Seed a session crossing local midnight and enable automatic check-ins.
  await evaluate(`localStorage.setItem('sprout-device-v1', JSON.stringify({tasks:[{id:'midnight', title:'Night study', estimateMinutes:60, priority:'medium', mode:'focus', status:'active', elapsedSeconds:0, activeSince:new Date(2026,9,18,23,50).getTime(), createdAt:new Date().toISOString()}], activeTaskId:'midnight', settings:{reminderInterval:0, checkinInterval:0}}));`);
  await reload();
  await click('startButton');
  saved = await data();
  assert.equal(saved.sessions.length, 2);
  assert.equal(saved.sessions.find(s => s.date === '2026-10-18').seconds, 600);
  assert.equal(saved.sessions.find(s => s.date === '2026-10-19').seconds, 43200);
  await evaluate(`const s=JSON.parse(localStorage.getItem('sprout-device-v1')); s.tasks[0].elapsedSeconds=0; s.tasks[0].lastCheckinElapsed=0; s.tasks[0].activeSince=Date.now(); s.tasks[0].status='active'; s.sessions=[]; s.settings.checkinInterval=300; localStorage.setItem('sprout-device-v1',JSON.stringify(s));`);
  await reload();
  await tick(300000);
  await until(`document.getElementById('checkTimeButton').textContent==='Check-in ready'`);
  assert.equal(await evaluate(`document.getElementById('checkinDialog').open`), false, 'Scheduled check-ins do not interrupt concentration');
  assert.equal((await data()).tasks[0].status, 'active', 'A due check-in leaves the stopwatch running');
  for (const [width,height] of [[844,390],[667,375],[568,320],[740,280],[640,240]]) {
    await cdp('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:true});
    await delay(80);
    assert.equal(await evaluate(`(()=>{const f=document.getElementById('appShell').getBoundingClientRect();return [...document.querySelectorAll('.focus-actions button')].filter(e=>e.checkVisibility()).every(e=>{const r=e.getBoundingClientRect();return r.width>=44&&r.height>=44&&r.left>=f.left&&r.right<=f.right+1&&r.bottom<=f.bottom+1})})()`),true,`Due check-in controls fit ${width}x${height}`);
  }
  await cdp('Emulation.setDeviceMetricsOverride',{width:844,height:390,deviceScaleFactor:1,mobile:true});
  await click('deferCheckinButton');
  assert.equal(await evaluate(`document.getElementById('deferCheckinButton').hidden`), true);
  await tick(300000);
  await click('checkTimeButton');
  assert.equal((await data()).tasks[0].status, 'paused');
  await reload();
  assert.equal((await data()).tasks[0].status, 'paused');
  assert.equal(await evaluate(`document.getElementById('checkinDialog').open`), false);
  console.log('PASS: midnight allocation, periodic check-in, safe reload during check-in');

  await evaluate(`const s=JSON.parse(localStorage.getItem('sprout-device-v1')); s.tasks=[{id:'break', title:'Stretch break', estimateMinutes:5, priority:'low', mode:'break', status:'active', elapsedSeconds:0, activeSince:Date.now()-120000, createdAt:new Date().toISOString()}]; s.activeTaskId='break'; s.sessions=[]; s.settings.checkinInterval=0; localStorage.setItem('sprout-device-v1',JSON.stringify(s));`);
  await reload();
  assert.ok((await evaluate(`document.getElementById('dailyGoalText').textContent`)).includes('0 of 60 focus minutes'));
  await click('progressButton');
  assert.ok((await evaluate(`document.getElementById('progressContent').textContent`)).includes('00:02:00 break time'));
  await evaluate(`document.getElementById('focusNavButton').click()`);
  await cdp('Emulation.setDeviceMetricsOverride', { width: 844, height: 390, deviceScaleFactor: 1, mobile: true });
  assert.equal(await evaluate(`document.documentElement.scrollWidth <= innerWidth`), true, 'Landscape layout should not overflow');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  assert.equal(await evaluate(`document.documentElement.scrollWidth <= innerWidth`), true, 'Portrait layout should not overflow');
  await until(`!document.getElementById('orientationGate').hidden`);
  assert.equal(await evaluate(`document.getElementById('appShell').inert`), true, 'Portrait must show only the rotate prompt');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 844, height: 390, deviceScaleFactor: 1, mobile: true });
  await until(`document.getElementById('orientationGate').hidden`);
  await evaluate(`const s=JSON.parse(localStorage.getItem('sprout-device-v1')); s.tasks=[{id:'scheduled', title:'Scheduled review', estimateMinutes:5, priority:'medium', mode:'focus', status:'queued', elapsedSeconds:0, scheduledAt:new Date(Date.now()+240000).toISOString(), createdAt:new Date().toISOString()}]; s.activeTaskId=null; s.settings.reminderInterval=300; s.settings.checkinInterval=0; localStorage.setItem('sprout-device-v1',JSON.stringify(s));`);
  await reload();
  await until(`JSON.parse(localStorage.getItem('sprout-device-v1')).tasks[0].upcomingReminderSent === true`);
  assert.ok((await evaluate(`document.getElementById('toast').textContent`)).includes('Coming up in'));
  await tick(240000);
  await until(`JSON.parse(localStorage.getItem('sprout-device-v1')).tasks[0].scheduleReminderSent === true`);
  assert.ok((await evaluate(`document.getElementById('toast').textContent`)).includes('It’s time'));
  await click('tasksButton');
  await evaluate(`document.querySelector('[data-action="options"]').click(); document.getElementById('editCurrentButton').click(); document.getElementById('taskTitleInput').value='Edited review'; document.getElementById('taskPriorityInput').value='low'; document.getElementById('taskScheduleInput').value='2026-10-20T12:00'; document.getElementById('taskForm').requestSubmit();`);
  saved = await data();
  assert.equal(saved.tasks[0].title, 'Edited review');
  assert.equal(saved.tasks[0].priority, 'low');
  assert.equal(saved.tasks[0].scheduleReminderSent, false);
  await evaluate(`document.getElementById('focusNavButton').click(); const s=JSON.parse(localStorage.getItem('sprout-device-v1')); s.tasks[0].status='active'; s.tasks[0].activeSince=new Date(2026,9,19,12).getTime(); s.tasks[0].scheduledAt=null; s.activeTaskId='scheduled'; s.lastActivityAt=new Date(2026,9,19,12).getTime(); s.lastReminderAt=0; localStorage.setItem('sprout-device-v1',JSON.stringify(s));`);
  await reload();
  await tick(300000);
  await until(`document.getElementById('reminderDialog').open`);
  await click('reminderPauseButton');
  assert.equal((await data()).tasks[0].status, 'paused');
  await tick(300000);
  assert.ok((await evaluate(`document.getElementById('toast').textContent`)).includes('paused and saved'));
  console.log('PASS: upcoming/due reminders, task editing, rescheduling resets reminder, unfinished and inactivity reminders');
  // Interaction audit: saving, stopping, and navigating must not start work unexpectedly.
  await evaluate(`localStorage.setItem('sprout-device-v1',JSON.stringify({tasks:[{id:'first',title:'Review the first page',estimateMinutes:10,priority:'high',status:'paused',elapsedSeconds:120,createdAt:new Date().toISOString()},{id:'paused',title:'Return to these notes',estimateMinutes:10,priority:'medium',status:'paused',elapsedSeconds:0,createdAt:new Date().toISOString()}],activeTaskId:'first',settings:{reminderInterval:0,checkinInterval:0,dailyTaskGoal:1,dailyFocusGoal:60}}));`);
  await reload();
  assert.equal(await evaluate(`document.getElementById('growthPercent').textContent`), '20% of estimate', 'Time percentage uses actual task time');
  await tap('#tasksButton');
  assert.equal(await evaluate(`document.querySelectorAll('#fullTaskList .card-actions').length`), 0, 'Task list reveals actions only when requested');
  await tap('[data-task="first"] [data-action="options"]');
  assert.equal(await evaluate(`document.getElementById('tasksButton').getAttribute('aria-current')`), 'page', 'Child sheets retain Tasks navigation context');
  await tap('#editCurrentButton');
  await tap('#taskDialog [data-close]');
  await until(`document.getElementById('taskOptionsDialog').open`);
  await tap('#taskOptionsDialog [data-close]');
  await until(`!document.getElementById('tasksPage').hidden`);
  await tap('#listAddButton');
  await evaluate(`document.getElementById('taskTitleInput').value='A task for later';document.getElementById('taskPriorityInput').value='low'`);
  await tap('#saveLaterButton');
  await until(`!document.getElementById('tasksPage').hidden`);
  saved = await data();
  assert.equal(saved.tasks.find(t=>t.title==='A task for later').status, 'queued');
  assert.equal(saved.tasks.find(t=>t.id==='first').status, 'paused');
  assert.equal(saved.tasks.some(t=>t.status==='active'), false, 'Saving for later never starts or resumes a stopwatch');
  await tap('[data-task="first"] [data-action="options"]');
  await tap('#finishOptionButton');
  await evaluate(`document.getElementById('checkinForm').requestSubmit()`);
  assert.equal(await evaluate(`document.getElementById('checkinResult').hidden`), true, 'Comparing requires a guess; skipping is an explicit action');
  await tap('#skipCheckinButton');
  await tap('#compareCheckinButton');
  await delay(100);
  saved = await data();
  assert.equal(saved.tasks.find(t=>t.id==='first').status, 'complete');
  assert.equal(saved.activeTaskId, 'paused', 'A paused task can be the next ready task');
  assert.equal(saved.tasks.some(t=>t.status==='active'), false, 'Completion never auto-starts another task');
  assert.equal(await evaluate(`document.querySelector('dialog[open]')===null`), true, 'Completion returns to Focus');
  assert.equal(await evaluate(`document.getElementById('startButton').textContent`), 'Resume');
  assert.equal(await evaluate(`document.getElementById('startButton').classList.contains('button-primary')`), true, 'Resume receives primary emphasis while paused');
  assert.equal(await evaluate(`document.getElementById('growthPercent').textContent`), '0% of estimate', 'Past completions do not inflate the current time percentage');
  assert.equal(await evaluate(`document.getElementById('dailyGoalProgress').getAttribute('aria-valuenow')`), '50', 'One reached goal does not claim both goals are complete');
  await tick(60000);
  assert.equal((await data()).tasks.find(t=>t.id==='paused').elapsedSeconds, 0);
  await tap('#tasksButton');
  const laterId = (await data()).tasks.find(t=>t.title==='A task for later').id;
  await tap(`[data-task="${laterId}"] [data-action="options"]`);
  await tap('#finishOptionButton'); await tap('#skipCheckinButton'); await tap('#compareCheckinButton');
  assert.equal((await data()).activeTaskId, 'paused', 'Finishing another task keeps the current paused selection');
  await tap('#startButton');
  assert.equal((await data()).tasks.find(t=>t.id==='paused').status, 'active', 'Resume requires an explicit tap');
  await tap('#startButton');
  await tap('#tasksButton'); await tap('#completedTab');
  await tap('[data-task="first"] [data-action="options"]');
  assert.equal(await evaluate(`document.getElementById('finishOptionButton').hidden`), true, 'Completed tasks cannot be completed twice');
  await tap('#editCurrentButton');
  await evaluate(`document.getElementById('taskTitleInput').value='Updated completed task';document.getElementById('taskEstimateInput').value='15'`);
  await tap('#saveTaskButton');
  await until(`document.getElementById('taskOptionsDialog').open`);
  saved = await data();
  assert.equal(saved.completionHistory.find(t=>t.id==='first').title, 'Updated completed task');
  assert.equal(saved.completionHistory.find(t=>t.id==='first').estimateMinutes, 15, 'Edited history agrees with the task list');
  await evaluate(`document.getElementById('focusNavButton').click()`);
  await tap('#settingsButton'); await tap('[data-settings-tab="comfort"]');
  await tap('#motionSetting');
  // A storage failure must be visible even when a success message follows it.
  await evaluate(`window.originalSetItem=Storage.prototype.setItem;Storage.prototype.setItem=function(){throw new DOMException('Storage full','QuotaExceededError')}`);
  await tap('#saveSettingsButton');
  assert.equal(await evaluate(`document.getElementById('toast').classList.contains('error') && document.getElementById('toast').textContent.includes('could not save')`), true);
  assert.equal(await evaluate(`document.getElementById('toast').matches(':popover-open')`), true, 'Feedback appears above modal layers');
  await evaluate(`Storage.prototype.setItem=window.originalSetItem`);
  await tap('#settingsButton');
  await tap('#saveSettingsButton');
  assert.equal((await data()).settings.reducedMotion, true, 'Switch changes are saved once storage is available');
  await reload();
  assert.equal(await evaluate(`document.body.classList.contains('reduced-motion')`), true, 'Sensory preferences persist across reloads');
  await tap('#taskOptionsButton'); await tap('#editCurrentButton');
  await evaluate(`document.getElementById('taskScheduleDetails').open=true;document.getElementById('taskScheduleInput').value='2026-10-20T12:00'`);
  await tap('#saveTaskButton');
  saved = await data();
  assert.equal(saved.tasks.find(t=>t.id==='paused').status, 'queued', 'Moving paused work into the future queues it');
  assert.equal(saved.activeTaskId, null, 'Future work no longer occupies the current focus slot');
  console.log('PASS: explicit save/start, no automatic next timer, paused-task recovery, contextual sheet navigation, honest progress, editable history, validation, persistent switches, visible save failures');
  // Real touch input and geometry checks for every sheet on short landscape phones.
  async function tap(selector) {
    // Device-metrics changes deliver visualViewport resize on a later frame.
    await evaluate(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
    const position = await evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) throw Error('Missing target'); e.scrollIntoView({block:'nearest'}); const r=e.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
    await cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [position] });
    await cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await delay(60);
  }
  async function checkSheet(id) {
    await delay(180);
    const geometry = await evaluate(`(() => { const d=document.getElementById(${JSON.stringify(id)}),r=d.getBoundingClientRect(),b=d.querySelector('.sheet-body'),a=d.querySelector('.dialog-actions'),h=d.querySelector('.dialog-top'); return {open:d.open, x:r.x,y:r.y,right:r.right,bottom:r.bottom,w:innerWidth,h:innerHeight,bodyHeight:b.clientHeight,overflow:b.scrollWidth>b.clientWidth+1,header:h.getBoundingClientRect().top,footer:a?a.getBoundingClientRect().bottom:null}; })()`);
    assert.ok(geometry.open, `${id} must be open`);
    assert.ok(geometry.x >= -1 && geometry.y >= -1 && geometry.right <= geometry.w + 1 && geometry.bottom <= geometry.h + 1, `${id} fits viewport: ${JSON.stringify(geometry)}`);
    assert.ok(geometry.bodyHeight >= 20 && !geometry.overflow, `${id} has a usable scroll body: ${JSON.stringify(geometry)}`);
    assert.ok(geometry.footer === null || geometry.footer <= geometry.bottom + 1, `${id} footer remains pinned`);
    const targets = await evaluate(`(() => { const d=document.getElementById(${JSON.stringify(id)}); return [...d.querySelectorAll('button,input,select,summary')].filter(e=>e.checkVisibility()&&e.type!=='hidden').map(e=>({id:e.id||e.textContent.slice(0,30),w:e.getBoundingClientRect().width,h:e.getBoundingClientRect().height})); })()`);
    assert.deepEqual(targets.filter(t => t.w < 43.5 || t.h < 43.5), [], `${id}: tap targets are at least 44px`);
  }
  async function checkPage(id) {
    await delay(100);
    const page = await evaluate(`(() => {const e=document.getElementById(${JSON.stringify(id)}),r=e.getBoundingClientRect(),f=document.getElementById('appShell').getBoundingClientRect(),b=e.querySelector('.sheet-body'),a=e.querySelector('.dialog-actions');return {tag:e.tagName,visible:!e.hidden,modal:!!document.querySelector('dialog[open]'),count:[...document.querySelectorAll('.app-page')].filter(p=>!p.hidden).length,fits:r.left>=f.left&&r.right<=f.right+1&&r.top>=f.top&&r.bottom<=f.bottom+1,body:b.clientHeight,overflow:b.scrollWidth>b.clientWidth+1,footer:a?a.getBoundingClientRect().bottom<=r.bottom+1:true,active:document.querySelector('.nav-button[aria-current="page"]')?.dataset.pageLink,route:location.hash};})()`);
    assert.equal(page.tag, 'SECTION', `${id} is a page, not a dialog`);
    assert.ok(page.visible && !page.modal && page.count===1 && page.fits && page.body>=20 && !page.overflow && page.footer, `${id} fills the app content area: ${JSON.stringify(page)}`);
    assert.equal(page.route, `#${page.active}`, 'URL and navigation state agree');
    const targets = await evaluate(`(() => {return [...document.getElementById(${JSON.stringify(id)}).querySelectorAll('button,input,select,summary')].filter(e=>e.checkVisibility()&&e.type!=='hidden').map(e=>({id:e.id||e.textContent.slice(0,20),w:e.getBoundingClientRect().width,h:e.getBoundingClientRect().height}));})()`);
    assert.deepEqual(targets.filter(t=>t.w<43.5||t.h<43.5), [], `${id} retains touch-sized controls`);
  }
  async function screenshot(name) {
    if (!process.env.SPROUT_SCREENSHOTS) return;
    const directory = path.join(root, 'tests', 'artifacts'); fs.mkdirSync(directory, { recursive: true });
    const shot = await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    fs.writeFileSync(path.join(directory, name + '.png'), Buffer.from(shot.data, 'base64'));
  }
  await evaluate(`const s=JSON.parse(localStorage.getItem('sprout-device-v1')); s.settings.reminderInterval=0;s.settings.checkinInterval=0; s.activeTaskId='paused';const task=s.tasks.find(t=>t.id===s.activeTaskId);task.status='paused';task.scheduledAt=null;task.title='Read two pages of biology notes, then write three things I remember before the next lesson';localStorage.setItem('sprout-device-v1',JSON.stringify(s));`);
  await reload();
  for (const [width, height] of [[844,390],[667,375],[568,320],[740,280],[640,240],[1920,1080]]) {
    await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
    await delay(180);
    const main = await evaluate(`(() => { const s=document.getElementById('appShell').getBoundingClientRect(); return {x:s.x,y:s.y,right:s.right,bottom:s.bottom,width:s.width,height:s.height,overflow:document.documentElement.scrollWidth>innerWidth}; })()`);
    assert.ok(!main.overflow && main.x >= -1 && main.y >= -1 && main.right <= width + 1 && main.bottom <= height + 1, `Main app fits ${width}x${height}: ${JSON.stringify(main)}`);
    assert.ok(main.width <= 960 && main.height <= 480, 'Desktop still uses the phone canvas');
    const wallClock = await evaluate(`(() => { const e=document.getElementById('wallClock'),r=e.getBoundingClientRect(),h=document.querySelector('.screen-topline').getBoundingClientRect(),m=document.getElementById('focusModeButton').getBoundingClientRect();return {visible:e.checkVisibility(),fits:r.left>=h.left&&r.right<=h.right&&r.top>=h.top&&r.bottom<=h.bottom,separate:r.right<=m.left}; })()`);
    assert.ok(wallClock.visible && wallClock.fits && wallClock.separate, `Current time stays visible without overlap at ${width}x${height}`);
    const dock = await evaluate(`(() => { const s=document.getElementById('appShell').getBoundingClientRect(); return [...document.querySelectorAll('.app-nav .nav-button,.app-nav button,.focus-actions button')].filter(e=>!e.disabled&&e.checkVisibility()).map(e=>{const r=e.getBoundingClientRect();return {id:e.id,w:r.width,h:r.height,fits:r.top>=s.top-1&&r.bottom<=s.bottom+1&&r.left>=s.left-1&&r.right<=s.right+1}}); })()`);
    assert.deepEqual(dock.filter(t => !t.fits || t.w < 43.5 || t.h < 43.5), [], `Visible navigation and dock fit ${width}x${height}`);
    const overlaps = await evaluate(`(() => {const elements=[...document.querySelectorAll('#taskTitleButton,#taskOptionsButton,#currentTaskSubtitle,.clock-row,.estimate-note')].filter(e=>e.checkVisibility());const result=[];for(let i=0;i<elements.length;i++)for(let j=i+1;j<elements.length;j++){const a=elements[i].getBoundingClientRect(),b=elements[j].getBoundingClientRect();if(Math.min(a.right,b.right)-Math.max(a.left,b.left)>1&&Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1)result.push([elements[i].id||elements[i].className,elements[j].id||elements[j].className]);}return result;})()`);
    assert.deepEqual(overlaps, [], `Task title, options, metadata and timer do not overlap at ${width}x${height}`);
    await screenshot(`focus-${width}x${height}`);
    await tap('#tasksButton'); await checkPage('tasksPage');
    if (width === 844) await screenshot('task-list-review');
    await tap('#focusNavButton');
    await tap('#addHardware'); await checkSheet('taskDialog');
    await evaluate(`document.getElementById('taskScheduleDetails').open=true`); await checkSheet('taskDialog');
    await screenshot(`task-sheet-${width}x${height}`);
    await tap('#taskDialog [data-close]');
    await tap('#settingsButton'); await checkPage('settingsPage');
    for (const tab of ['reminders','comfort','data','focus']) {
      await tap('[data-settings-tab="' + tab + '"]'); await checkPage('settingsPage');
      if (width === 844 && tab === 'comfort') {
        assert.equal(await evaluate(`(() => { const b=document.querySelector('#settingsPage .sheet-body').getBoundingClientRect();return [...document.querySelectorAll('.setting-toggles label')].every(e=>{const r=e.getBoundingClientRect();return r.top>=b.top&&r.bottom<=b.bottom;});})()`), true, 'Comfort switches and descriptions fit together at normal phone height');
        await screenshot('comfort-settings-review');
      }
    }
    await screenshot(`settings-${width}x${height}`);
    await tap('#focusNavButton');
    await tap('#progressButton'); await checkPage('progressPage');
    for (const tab of ['time','garden','overview']) { await tap('[data-progress-tab="' + tab + '"]'); await checkPage('progressPage'); }
    await screenshot(`progress-${width}x${height}`);
    await tap('#focusNavButton');
    await tap('#focusModeButton'); await checkSheet('modeDialog'); await tap('#modeDialog [data-close]');
    await tap('#taskTitleButton'); await checkSheet('taskOptionsDialog');
    if (width === 844) await screenshot('task-details-review');
    saved = await data();
    assert.equal(await evaluate(`document.getElementById('taskDetailName').textContent`), saved.tasks.find(t=>t.id===saved.activeTaskId).title, 'Task details reveal the entire title');
    await tap('#deleteCurrentButton'); await checkSheet('deleteDialog'); await tap('#deleteDialog [data-close]');
    await until(`document.getElementById('taskOptionsDialog').open`); await tap('#taskOptionsDialog [data-close]');
    await tap('#checkTimeButton'); await checkSheet('checkinDialog');
    if (width === 844) await screenshot('checkin-guess-review');
    await tap('#skipCheckinButton'); await checkSheet('checkinDialog');
    if (width === 844) await screenshot('checkin-result-review');
    await tap('#cancelCheckinButton');
  }
  // Simulate a landscape keyboard leaving only 180px of usable height.
  await cdp('Emulation.setDeviceMetricsOverride', { width:844, height:390, deviceScaleFactor:1, mobile:true });
  await tap('#settingsButton'); await tap('[data-settings-tab="focus"]');
  await evaluate(`document.getElementById('dailyTaskTarget').focus()`);
  // iOS-style keyboard: visual viewport shrinks while layout stays landscape-sized.
  await evaluate(`window.originalViewport=window.visualViewport;Object.defineProperty(window,'visualViewport',{configurable:true,value:{width:844,height:180,offsetTop:0,offsetLeft:0}});window.dispatchEvent(new Event('resize'))`);
  await checkPage('settingsPage');
  assert.equal(await evaluate(`[...document.querySelectorAll('.nav-button')].every(e=>{const r=e.getBoundingClientRect();return r.top>=0&&r.bottom<=180;})`), true, 'Navigation fits a visual-only keyboard viewport');
  await screenshot('keyboard-visual-viewport-settings');
  await evaluate(`Object.defineProperty(window,'visualViewport',{configurable:true,value:window.originalViewport});window.dispatchEvent(new Event('resize'))`);
  await cdp('Emulation.setDeviceMetricsOverride', { width:844, height:180, deviceScaleFactor:1, mobile:true });
  await checkPage('settingsPage');
  const settingsField = await evaluate(`(() => {const r=document.getElementById('dailyTaskTarget').getBoundingClientRect(),b=document.querySelector('#settingsPage .sheet-body').getBoundingClientRect();return r.top>=b.top-1&&r.bottom<=b.bottom+1;})()`);
  assert.equal(settingsField, true, 'Settings fields stay above the keyboard and Save preferences');
  assert.equal(await evaluate(`[...document.querySelectorAll('.nav-button')].every(e=>{const r=e.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight;})`), true, 'All four page links remain accessible with the keyboard open');
  await screenshot('keyboard-settings-page');
  await cdp('Emulation.setDeviceMetricsOverride', { width:844, height:390, deviceScaleFactor:1, mobile:true });
  await tap('#focusNavButton');
  await tap('#addHardware');
  await evaluate(`document.getElementById('taskTitleInput').focus()`);
  await cdp('Emulation.setDeviceMetricsOverride', { width:844, height:180, deviceScaleFactor:1, mobile:true });
  await checkSheet('taskDialog');
  const keyboardField = await evaluate(`(() => { const f=document.getElementById('taskTitleInput').getBoundingClientRect(), b=document.querySelector('#taskDialog .sheet-body').getBoundingClientRect(); return {top:f.top,bottom:f.bottom,bodyTop:b.top,bodyBottom:b.bottom}; })()`);
  assert.ok(keyboardField.top >= keyboardField.bodyTop - 1 && keyboardField.bottom <= keyboardField.bodyBottom + 1, `Focused input stays above keyboard and action row: ${JSON.stringify(keyboardField)}`);
  await screenshot('keyboard-task-sheet');
  await tap('#taskDialog [data-close]');
  await cdp('Emulation.setDeviceMetricsOverride', { width:844, height:390, deviceScaleFactor:1, mobile:true });
  await tap('#checkTimeButton');
  await cdp('Emulation.setDeviceMetricsOverride', { width:844, height:180, deviceScaleFactor:1, mobile:true });
  await checkSheet('checkinDialog');
  const guessField = await evaluate(`(() => { const f=document.getElementById('timeGuessInput').getBoundingClientRect(),b=document.querySelector('#checkinDialog .sheet-body').getBoundingClientRect();return {top:f.top,bottom:f.bottom,bodyTop:b.top,bodyBottom:b.bottom}; })()`);
  assert.ok(guessField.top >= guessField.bodyTop - 1 && guessField.bottom <= guessField.bodyBottom + 1, `Guess input stays visible above keyboard and actions: ${JSON.stringify(guessField)}`);
  await screenshot('keyboard-checkin-sheet');
  await tap('#cancelCheckinButton');
  // Rotating while a check-in is open preserves it and keeps work paused.
  await cdp('Emulation.setDeviceMetricsOverride', { width:844, height:390, deviceScaleFactor:1, mobile:true });
  await tap('#checkTimeButton');
  await cdp('Emulation.setDeviceMetricsOverride', { width:390, height:844, deviceScaleFactor:1, mobile:true });
  await until(`!document.getElementById('orientationGate').hidden && !document.querySelector('dialog[open]')`);
  await screenshot('portrait-rotate-prompt');
  await cdp('Emulation.setDeviceMetricsOverride', { width:844, height:390, deviceScaleFactor:1, mobile:true });
  await until(`document.getElementById('checkinDialog').open`);
  await tap('#cancelCheckinButton');
  // Exercise an asymmetric notch and bottom system navigation inset.
  await cdp('Emulation.setSafeAreaInsetsOverride', { insets: { top: 0, left: 44, right: 0, bottom: 16 } });
  await delay(100);
  const safeMain = await evaluate(`(() => { const r=document.getElementById('appShell').getBoundingClientRect(); return {left:r.left,bottom:r.bottom}; })()`);
  assert.ok(safeMain.left >= 44 && safeMain.bottom <= 374, 'App avoids notch and navigation areas');
  await tap('#settingsButton'); await checkPage('settingsPage');
  const safeSheet = await evaluate(`(() => { const r=document.getElementById('settingsPage').getBoundingClientRect(); return {left:r.left,bottom:r.bottom}; })()`);
  assert.ok(safeSheet.left >= 44 && safeSheet.bottom <= 374, 'Sheets avoid asymmetric safe areas');
  await tap('#focusNavButton');
  await screenshot('safe-area-focus');
  await cdp('Emulation.setSafeAreaInsetsOverride', { insets: { top: 0, left: 0, right: 0, bottom: 0 } });
  // A swipe is an optional dismissal shortcut; close buttons remain available.
  await tap('#focusModeButton');
  const headerPoint = await evaluate(`(() => { const r=document.querySelector('#modeDialog .dialog-top').getBoundingClientRect(); return {x:r.x+60,y:r.y+r.height/2}; })()`);
  await cdp('Input.dispatchTouchEvent', { type:'touchStart', touchPoints:[headerPoint] });
  await cdp('Input.dispatchTouchEvent', { type:'touchMove', touchPoints:[{x:headerPoint.x,y:headerPoint.y+80}] });
  await cdp('Input.dispatchTouchEvent', { type:'touchEnd', touchPoints:[] });
  await until(`!document.getElementById('modeDialog').open`);
  console.log('PASS: nonmodal navigation pages, finished-task history, action sheets, 44px targets, 5 phone sizes, desktop phone canvas, keyboard height, rotate/resume');
  console.log('PASS: focused input visibility, asymmetric notch/system safe areas, optional swipe dismissal');
  // Interruption recovery and explicit corrections retain research observations.
  await evaluate(`localStorage.removeItem('sprout-drafts-v1');localStorage.setItem('sprout-device-v1',JSON.stringify({tasks:[{id:'recover',title:'Return to biology',estimateMinutes:10,priority:'medium',mode:'focus',status:'active',elapsedSeconds:60,activeSince:Date.now()-120000,createdAt:new Date().toISOString()}],activeTaskId:'recover',sessions:[{id:'old',taskId:'recover',title:'Return to biology',mode:'focus',seconds:60,date:'2026-10-19',timestamp:new Date().toISOString()}],checkins:[{id:'observation',taskId:'recover',title:'Return to biology',date:new Date().toISOString(),guessSeconds:80,actualSeconds:90,kind:'ongoing'}],completionHistory:[],achievements:[],settings:{reminderInterval:0,checkinInterval:0}}));`);
  await reload();
  assert.equal(await evaluate(`document.getElementById('recoveryButton').hidden`), false);
  assert.equal((await data()).tasks[0].status, 'active', 'Recovery does not silently pause or subtract time');
  for (const [width,height] of [[844,390],[667,375],[568,320],[740,280],[640,240]]) {
    await cdp('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:true});await delay(80);
    assert.equal(await evaluate(`(()=>{const b=document.getElementById('recoveryButton').getBoundingClientRect(),p=document.querySelector('.garden-panel').getBoundingClientRect();return b.width>=44&&b.height>=44&&b.top>=p.top-1&&b.bottom<=p.bottom+1})()`),true,`Recovery action fits ${width}x${height}`);
  }
  await cdp('Emulation.setDeviceMetricsOverride',{width:844,height:390,deviceScaleFactor:1,mobile:true});
  await tap('#tasksButton');
  assert.ok((await evaluate(`document.querySelector('#tasksPage .return-focus').textContent`)).includes('Return to biology'));
  await tap('#tasksPage .return-focus');
  await tap('#recoveryButton'); await checkSheet('timeReviewDialog');
  await screenshot('recorded-time-review');
  assert.equal((await data()).tasks[0].status, 'paused', 'Opening explicit review pauses the stopwatch');
  assert.equal((await data()).tasks[0].elapsedSeconds, 180);
  await evaluate(`document.getElementById('correctedMinutesInput').value='2';document.getElementById('correctionReasonInput').value='Lunch <break>';document.getElementById('timeReviewForm').requestSubmit()`);
  saved = await data();
  assert.equal(saved.tasks[0].elapsedSeconds,120);
  assert.equal(saved.sessions.reduce((n,s)=>n+s.seconds,0),120);
  assert.equal(saved.checkins[0].actualSeconds,90, 'Original research observation is unchanged');
  assert.deepEqual([saved.corrections[0].beforeSeconds,saved.corrections[0].afterSeconds],[180,120]);
  await tap('#taskOptionsButton'); await tap('#reviewTimeButton');
  await evaluate(`document.getElementById('correctedMinutesInput').value='4';document.getElementById('timeReviewForm').requestSubmit()`);
  await until(`document.getElementById('taskOptionsDialog').open`); await tap('#taskOptionsDialog [data-close]');
  saved = await data(); assert.equal(saved.tasks[0].elapsedSeconds,240); assert.equal(saved.sessions.reduce((n,s)=>n+s.seconds,0),240);
  await tap('#progressButton'); await tap('[data-progress-tab="time"]');
  assert.ok((await evaluate(`document.getElementById('timeProgressPanel').textContent`)).includes('Lunch <break>'));
  assert.equal(await evaluate(`document.querySelector('#timeProgressPanel break')`), null, 'Correction notes are escaped');
  await tap('#focusNavButton');
  // Drafts remain separate from saved task data, even after closing and reload.
  await tap('#addHardware');
  await evaluate(`document.getElementById('taskTitleInput').value='One paragraph draft';document.getElementById('taskTitleInput').dispatchEvent(new Event('input',{bubbles:true}))`);
  await tap('#taskDialog [data-close]'); await reload(); await tap('#addHardware');
  assert.equal(await evaluate(`document.getElementById('taskTitleInput').value`),'One paragraph draft');
  assert.equal((await data()).tasks.length,1, 'A recovered draft has not created a task');
  await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await cdp('Emulation.setDeviceMetricsOverride',{width:844,height:390,deviceScaleFactor:1,mobile:true});
  await until(`document.getElementById('taskDialog').open`);
  assert.equal(await evaluate(`document.getElementById('taskTitleInput').value`),'One paragraph draft');
  await tap('#taskDialog [data-close]');
  console.log('PASS: nonblocking interruption recovery, explicit time corrections, immutable check-ins, correction history, durable form drafts');
  // Capture actual exported Blob; prevent the test from downloading into a user folder.
  await tap('#startButton'); await tick(60000);
  await tap('#settingsButton'); await tap('[data-settings-tab="data"]');
  await evaluate(`window.__originalURL=URL.createObjectURL;window.__originalClick=HTMLAnchorElement.prototype.click;URL.createObjectURL=blob=>{window.__exportedBlob=blob;return window.__originalURL(blob)};HTMLAnchorElement.prototype.click=function(){if(!this.download)return window.__originalClick.call(this)}`);
  await tap('#exportBackupButton');
  await evaluate(`(async()=>{window.__backup=JSON.parse(await window.__exportedBlob.text());URL.createObjectURL=window.__originalURL;HTMLAnchorElement.prototype.click=window.__originalClick})()`);
  assert.equal((await data()).tasks[0].status,'active','Export does not pause the live task');
  assert.deepEqual(await evaluate(`[window.__backup.app,window.__backup.version,window.__backup.state.tasks[0].status,window.__backup.state.tasks[0].elapsedSeconds]`),['Sprout',1,'paused',300]);
  async function chooseBackup(expression) {
    await evaluate(`(() => {const transfer=new DataTransfer();transfer.items.add(new File([JSON.stringify(${expression})],'backup.json',{type:'application/json'}));const input=document.getElementById('backupFileInput');input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await delay(150);
  }
  const beforeInvalid=await data();
  await chooseBackup(`{app:'Other',version:1,state:{}}`);
  assert.equal(await evaluate(`document.getElementById('restoreDialog').open`),false);
  assert.deepEqual(await data(),beforeInvalid,'Invalid backup does not alter stored data');
  await chooseBackup(`({...window.__backup,state:{...window.__backup.state,settings:{...window.__backup.state.settings,dailyTaskGoal:-1}}})`);
  assert.equal(await evaluate(`document.getElementById('restoreDialog').open`),false,'Invalid settings are rejected');
  await chooseBackup(`window.__backup`); await checkSheet('restoreDialog');
  await screenshot('backup-restore-review');
  await tap('#restoreDialog [data-close]');
  assert.equal((await data()).tasks[0].status,'active','Canceling restore keeps original timer');
  await chooseBackup(`window.__backup`);
  await evaluate(`window.__originalStorage=Storage.prototype.setItem;Storage.prototype.setItem=function(key,value){if(key==='sprout-device-v1')throw Error('Quota');return window.__originalStorage.call(this,key,value)}`);
  await tap('#confirmRestoreButton');
  assert.equal((await data()).tasks[0].status,'active','Failed restore keeps current data');
  assert.equal(await evaluate(`document.getElementById('restoreDialog').open`),true);
  await evaluate(`Storage.prototype.setItem=window.__originalStorage`);
  await tick(86400000); await tap('#confirmRestoreButton');
  saved=await data();assert.equal(saved.tasks[0].status,'paused');assert.equal(saved.tasks[0].elapsedSeconds,300,'Restoring never counts the day since export');
  assert.equal(saved.corrections.length,2);assert.equal(saved.checkins[0].actualSeconds,90);
  assert.equal(await evaluate(`JSON.parse(localStorage.getItem('sprout-drafts-v1')).tasks`),undefined,'Restore clears stale task drafts');
  console.log('PASS: versioned backup round trip, export during work, validated restore, cancel, storage failure, saved-time restoration');
  // All new controls/dialogs remain usable at short heights and with a keyboard.
  for(const [width,height] of [[844,390],[667,375],[568,320],[740,280],[640,240]]) {
    await cdp('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:true});
    await checkPage('settingsPage');
    await chooseBackup(`window.__backup`); await checkSheet('restoreDialog'); await tap('#restoreDialog [data-close]');
    await tap('#focusNavButton'); await tap('#taskOptionsButton'); await tap('#reviewTimeButton'); await checkSheet('timeReviewDialog');
    await tap('#timeReviewDialog [data-close]'); await until(`document.getElementById('taskOptionsDialog').open`); await tap('#taskOptionsDialog [data-close]');
    await tap('#settingsButton');
  }
  await tap('#focusNavButton');await tap('#taskOptionsButton');await tap('#reviewTimeButton');
  await evaluate(`document.getElementById('correctedMinutesInput').focus()`);
  await cdp('Emulation.setDeviceMetricsOverride',{width:844,height:180,deviceScaleFactor:1,mobile:true});
  await checkSheet('timeReviewDialog');
  assert.equal(await evaluate(`(()=>{const r=document.getElementById('correctedMinutesInput').getBoundingClientRect(),b=document.querySelector('#timeReviewDialog .sheet-body').getBoundingClientRect();return r.top>=b.top-1&&r.bottom<=b.bottom+1})()`),true);
  await tap('#timeReviewDialog [data-close]');await until(`document.getElementById('taskOptionsDialog').open`);await tap('#taskOptionsDialog [data-close]');
  await cdp('Emulation.setDeviceMetricsOverride',{width:844,height:390,deviceScaleFactor:1,mobile:true});
  await tap('#settingsButton');await tap('[data-settings-tab="comfort"]');
  await evaluate(`document.getElementById('visualSetting').value='quiet';document.getElementById('visualSetting').dispatchEvent(new Event('change',{bubbles:true}))`);
  await tap('#saveSettingsButton');await tap('#focusNavButton');await reload();
  assert.equal(await evaluate(`document.querySelector('.garden-panel').checkVisibility()`),false,'Simple stopwatch preference persists and removes the decorative visual');
  assert.equal(await evaluate(`document.getElementById('elapsedClock').checkVisibility()`),true);
  await screenshot('simple-stopwatch-review');
  // Installed shell and icon resources survive an actual network-offline reload.
  await evaluate(`navigator.serviceWorker.ready`);
  // A hard reload intentionally bypasses service workers; use normal reloads
  // for the offline scenario, matching an ordinary installed-app launch.
  await reload({ignoreCache:false});
  await until(`!!navigator.serviceWorker.controller`);
  await evaluate(`Promise.all(['/','/app.js','/mobile.css','/assets/icons/icon-192.png','/assets/icons/icon-512.png'].map(async url=>{if(!await caches.match(url))throw Error('Missing cached '+url)}))`);
  await cdp('Network.enable');
  await cdp('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
  await reload({ignoreCache:false});
  assert.equal((await data()).tasks[0].elapsedSeconds,300);
  assert.equal(await evaluate(`document.getElementById('currentTaskTitle').textContent`),'Return to biology');
  await cdp('Network.emulateNetworkConditions',{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
  console.log('PASS: new dialogs across 5 landscape sizes, correction keyboard visibility, cached installation icons, actual offline reload');
  assert.deepEqual(errors, [], 'No uncaught browser exceptions');
  console.log('PASS: separate break accounting, portrait/landscape layout, no browser exceptions');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  if (socket) socket.close();
  if (browser) { browser.kill(); browser.stderr.destroy(); }
  if (server) server.kill();
  // Only remove this test's own freshly created temporary browser profile.
  await delay(600);
  const resolvedProfile = path.resolve(profile);
  const resolvedTemp = path.resolve(os.tmpdir()) + path.sep;
  if (resolvedProfile.startsWith(resolvedTemp) && path.basename(resolvedProfile).startsWith('sprout-browser-')) {
    try { fs.rmSync(resolvedProfile, { recursive: true, force: true }); } catch {}
  }
});
