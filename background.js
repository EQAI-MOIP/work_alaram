import { makeTimer, reconcile } from './core.js';

const IDLE = { phase: 'idle' };
const NOTICE = 'work-alarm';
const DEADLINE = 'deadline';
const WATCHDOG = 'watchdog';
const POPUP_URL = chrome.runtime.getURL('index.html');
const WARNING_URL = chrome.runtime.getURL('index.html?alarm=1');
const OFFICE_URL = chrome.runtime.getURL('index.html?office=1');
let queue = Promise.resolve();
let speechBusy = false;
let lastSpeech = 0;
let speechGeneration = 0;
let creatingAudio;

function serial(task) {
  const result = queue.then(task);
  queue = result.catch(console.error);
  return result;
}
// The timer lives only in this browser session, not on disk. A service-worker
// suspension is NOT a browser shutdown, so session storage survives it.
async function read() { return (await chrome.storage.session.get('timer')).timer || IDLE; }
async function write(timer) { await chrome.storage.session.set({ timer }); }
async function hasBrowserWindow() {
  return (await chrome.windows.getAll({ windowTypes: ['normal'] })).length > 0;
}
async function audioExists() {
  return (await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [chrome.runtime.getURL('offscreen.html')] })).length > 0;
}
async function audioStart() {
  if (!(await audioExists())) {
    creatingAudio ||= chrome.offscreen.createDocument({ url: 'offscreen.html', reasons: ['AUDIO_PLAYBACK'], justification: '확인할 때까지 오프라인 경고음을 반복 재생합니다.' }).finally(() => { creatingAudio = null; });
    await creatingAudio;
  }
  await chrome.runtime.sendMessage({ target: 'audio', command: 'play' });
}
async function audioStop() {
  if (await audioExists()) await chrome.offscreen.closeDocument();
}
async function speak() {
  if (speechBusy && Date.now() - lastSpeech < 12000) return;
  if (Date.now() - lastSpeech < 6500) return;
  const voices = await chrome.tts.getVoices();
  const voice = voices.find(v => !v.remote && /^ko(?:-|$)/i.test(v.lang || ''));
  if (!voice) return;
  chrome.tts.stop();
  speechBusy = true;
  lastSpeech = Date.now();
  const generation = ++speechGeneration;
  chrome.tts.speak('얼릉 근무 확인해', {
    voiceName: voice.voiceName, lang: voice.lang, rate: 0.95, volume: 1,
    onEvent(event) {
      if (generation === speechGeneration && ['end', 'error', 'cancelled', 'interrupted'].includes(event.type)) speechBusy = false;
    }
  });
}
// getContexts can identify our own pages without requesting access to browsing
// history or the URLs of unrelated tabs. The session ID covers a loading popup.
async function warningWindows(timer = IDLE) {
  const [windows, contexts] = await Promise.all([
    chrome.windows.getAll({ windowTypes: ['popup'] }),
    chrome.runtime.getContexts({ contextTypes: ['TAB'], documentUrls: [WARNING_URL] })
  ]);
  const ids = new Set(contexts.map(context => context.windowId));
  if (Number.isInteger(timer.warningWindowId)) ids.add(timer.warningWindowId);
  return windows.filter(win => ids.has(win.id));
}
async function closeWarningWindows(timer) {
  const windows = await warningWindows(timer);
  await Promise.allSettled(windows.map(win => chrome.windows.remove(win.id)));
}
// Keep one independent office window per browser session. Unlike an automatic
// warning window, it remains open after acknowledgment and returns to idle.
async function officeWindows() {
  const [windows, contexts, stored] = await Promise.all([
    chrome.windows.getAll({ windowTypes: ['popup'] }),
    chrome.runtime.getContexts({ contextTypes: ['TAB'], documentUrls: [OFFICE_URL] }),
    chrome.storage.session.get('officeWindowId')
  ]);
  const ids = new Set(contexts.map(context => context.windowId));
  if (Number.isInteger(stored.officeWindowId)) ids.add(stored.officeWindowId);
  return windows.filter(win => ids.has(win.id));
}
async function closeOfficeWindows() {
  const windows = await officeWindows();
  await chrome.storage.session.remove('officeWindowId');
  await Promise.allSettled(windows.map(win => chrome.windows.remove(win.id)));
}
async function focusOffice({ maximize = false } = {}) {
  const windows = await officeWindows();
  const existing = windows[0];
  if (!existing) return null;
  await Promise.allSettled(windows.slice(1).map(win => chrome.windows.remove(win.id)));
  await chrome.storage.session.set({ officeWindowId: existing.id });
  const info = { focused: true };
  if (maximize) info.state = 'maximized';
  else if (existing.state === 'minimized') info.state = 'normal';
  await chrome.windows.update(existing.id, info);
  return existing.id;
}
async function openOffice() {
  if (!(await hasBrowserWindow())) throw new Error('일반 Chrome 창을 먼저 열어 주세요.');
  const timer = await read();
  // Do not stack another office above an already ringing alarm.
  if (timer.phase === 'ringing') return await sync({ focus: true });
  if (Number.isInteger(await focusOffice())) return timer;
  if (!(await hasBrowserWindow())) return timer;
  const win = await chrome.windows.create({ url: OFFICE_URL, type: 'popup', width: 1040, height: 740, focused: true });
  await chrome.storage.session.set({ officeWindowId: win.id });
  if (!(await hasBrowserWindow())) await closeOfficeWindows();
  return await sync();
}
async function showWindow(timer, requested) {
  // Do not open or refocus a warning during shutdown. Reuse the office if it
  // already exists, so the same characters become the alarm rather than
  // opening a second window.
  if (!(await hasBrowserWindow())) return null;
  const windows = await warningWindows(timer);
  // A focused window would dismiss Chrome's toolbar popup. While it can
  // display STOP, defer the automatic window until the next alarm check.
  if (!requested && (await chrome.runtime.getContexts({
    contextTypes: ['POPUP'], documentUrls: [POPUP_URL]
  })).length) return null;
  const existing = windows.find(win => win.id === timer.warningWindowId) || windows[0];
  if (existing) {
    await Promise.allSettled(windows.filter(win => win.id !== existing.id).map(win => chrome.windows.remove(win.id)));
    await chrome.windows.update(existing.id, { focused: true, state: 'maximized' });
    return { id: existing.id, office: false };
  }
  const officeId = await focusOffice({ maximize: true });
  if (Number.isInteger(officeId)) return { id: officeId, office: true };
  if (!(await hasBrowserWindow())) return null;
  const win = await chrome.windows.create({ url: WARNING_URL, type: 'popup', state: 'maximized', focused: true });
  return { id: win.id, office: false };
}
async function notify() {
  await chrome.notifications.create(NOTICE, {
    type: 'basic', iconUrl: 'icons/alarm128.png', title: '시간 종료 · 근무 확인 필요',
    message: '얼릉 근무 확인해! 알람 화면 가운데의 STOP을 눌러 주세요.',
    priority: 2, requireInteraction: true, buttons: [{ title: '경고 창 열기' }]
  });
}
async function ring(timer, { focus = false } = {}) {
  const tasks = [audioStart(), speak()];
  // Mark each visual channel once, so periodic alarms and worker restarts
  // do not recreate notifications or focus/stack new windows.
  const show = focus || !timer.windowShown;
  const notification = !timer.notificationShown;
  if (show) tasks.push(showWindow(timer, focus));
  if (notification) tasks.push(notify());
  const results = await Promise.allSettled(tasks);
  results.forEach(r => { if (r.status === 'rejected') console.error('Alarm channel failed:', r.reason); });
  const next = { ...timer };
  if (show && results[2].status === 'fulfilled' && Number.isInteger(results[2].value?.id)) {
    next.windowShown = true;
    if (results[2].value.office) delete next.warningWindowId;
    else next.warningWindowId = results[2].value.id;
  }
  if (notification && results[show ? 3 : 2].status === 'fulfilled') next.notificationShown = true;
  if (next.windowShown !== timer.windowShown || next.warningWindowId !== timer.warningWindowId || next.notificationShown !== timer.notificationShown) await write(next);
  if (!(await hasBrowserWindow())) { await reset(next); return IDLE; }
  return next;
}
async function sync(options = {}) {
  const before = await read();
  if (before.phase === 'idle') return before;
  if (!(await hasBrowserWindow())) { await reset(before); return IDLE; }
  const state = reconcile(before);
  if (state !== before) await write(state);
  if (state.phase === 'ringing') {
    await chrome.alarms.clear(DEADLINE).catch(console.error);
    return await ring(state, options);
  }
  return state;
}
async function reset(timer = IDLE) {
  // Invalidate the timer FIRST. Queued events can no longer start an alarm.
  await write(IDLE);
  ++speechGeneration;
  speechBusy = false;
  lastSpeech = 0;
  chrome.tts.stop();
  const results = await Promise.allSettled([
    chrome.alarms.clearAll(), audioStop(), chrome.notifications.clear(NOTICE),
    chrome.action.setBadgeText({ text: '' }), closeWarningWindows(timer)
  ]);
  results.forEach(r => { if (r.status === 'rejected') console.error('Alarm cleanup failed:', r.reason); });
}
async function ensureSchedules(timer) {
  if (!(await chrome.alarms.get(WATCHDOG))) await chrome.alarms.create(WATCHDOG, { delayInMinutes: 0.5, periodInMinutes: 0.5 });
  if (timer.phase === 'running' && !(await chrome.alarms.get(DEADLINE))) await chrome.alarms.create(DEADLINE, { when: timer.deadline });
  await chrome.action.setBadgeBackgroundColor({ color: '#0d9488' });
  await chrome.action.setBadgeText({ text: 'ON' });
}
async function handle(message) {
  switch (message.command) {
    case 'status':
    case 'audioPulse': return await sync();
    case 'start': {
      const state = await sync();
      if (state.phase !== 'idle') throw new Error('진행 중인 알람을 먼저 취소하거나 확인해 주세요.');
      if (!(await hasBrowserWindow())) throw new Error('크롬 브라우저 창을 연 뒤 알람을 시작해 주세요.');
      const timer = makeTimer(message.seconds);
      // Clear any legacy schedules, then roll back if a registration fails.
      try {
        await chrome.alarms.clearAll();
        await ensureSchedules(timer);
        await write(timer);
        if (!(await hasBrowserWindow())) { await reset(timer); return IDLE; }
      } catch (error) { await reset(timer); throw error; }
      return timer;
    }
    case 'cancel': {
      const state = await sync();
      if (message.startedAt !== undefined && state.startedAt !== message.startedAt) return state;
      if (state.phase === 'ringing') throw new Error('울리는 알람은 STOP 버튼으로 꺼 주세요.');
      await reset(state); return IDLE;
    }
    case 'acknowledge': {
      const state = await read();
      if (state.phase !== 'ringing' || (message.startedAt !== undefined && state.startedAt !== message.startedAt)) return state;
      await reset(state);
      return IDLE;
    }
    case 'openAlarm': return await sync({ focus: true });
    case 'openOffice': return await openOffice();
    default: throw new Error('지원하지 않는 명령입니다.');
  }
}
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message.target !== 'worker' || sender.id !== chrome.runtime.id) return;
  serial(() => handle(message)).then(state => respond({ state }), error => respond({ error: error.message }));
  return true;
});
chrome.alarms.onAlarm.addListener(alarm => {
  if ([DEADLINE, WATCHDOG].includes(alarm.name)) serial(() => sync());
});
chrome.notifications.onClicked.addListener(id => { if (id === NOTICE) serial(() => sync({ focus: true })); });
chrome.notifications.onButtonClicked.addListener(id => { if (id === NOTICE) serial(() => sync({ focus: true })); });
chrome.windows.onRemoved.addListener(windowId => {
  // Chrome can remain running in the background after the last normal window
  // closes. Treat that as browser exit too, and never respawn a removed popup.
  serial(async () => {
    const timer = await read();
    const stored = await chrome.storage.session.get('officeWindowId');
    if (stored.officeWindowId === windowId) await chrome.storage.session.remove('officeWindowId');
    if (!(await hasBrowserWindow())) {
      if (timer.phase !== 'idle') await reset(timer);
      await closeOfficeWindows();
    }
  });
});
async function restore() {
  // Remove obsolete local data while preserving the selected duration.
  await chrome.storage.local.remove(['timer', 'calmScene']);
  const timer = await sync();
  if (timer.phase === 'idle') await reset(timer);
  else await ensureSchedules(timer);
  if (!(await hasBrowserWindow())) await closeOfficeWindows();
}
chrome.runtime.onStartup.addListener(() => serial(restore));
chrome.runtime.onInstalled.addListener(() => serial(restore));
serial(restore);
