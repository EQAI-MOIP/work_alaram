import { remaining, formatTime } from './core.js';
import { createScene } from './scene.js';

const $ = id => document.getElementById(id);
const presets = [...document.querySelectorAll('[data-minutes]')];
const params = new URLSearchParams(location.search);
const alarmWindow = params.has('alarm');
const deskWindow = params.has('office');
document.body.dataset.view = alarmWindow ? 'alarm' : deskWindow ? 'desk' : 'popup';
$('desk-clock').hidden = !deskWindow;
if (deskWindow) $('title').textContent = '큐리 탁상시계';

const motion = matchMedia('(prefers-reduced-motion: reduce)');
const scene = createScene($('office'));
const dayFormat = new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric', weekday: 'long' });
const clockFormat = new Intl.DateTimeFormat('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
const deadlineFormat = new Intl.DateTimeFormat('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
let state = { phase: 'idle' };
let ready = false;
let busy = false;
let fetching = false;
let revision = 0;
let calm = false;
let reliefUntil = 0;
let tickId;
let stopTarget;
let selectedMinutes = 55;

function text(id, value) {
  const el = $(id);
  if (el.textContent !== value) el.textContent = value;
}

function showError(message) {
  text('error', message);
  $('error').hidden = !message;
}

function selectMinutes() {
  for (const button of presets) {
    button.setAttribute('aria-pressed', String(button.dataset.minutes === $('minutes').value));
  }
}

function updateState(next) {
  if (deskWindow && state.phase === 'ringing' && next.phase === 'idle') reliefUntil = Date.now() + 2200;
  if ($('stop-dialog').open && next.startedAt !== stopTarget) $('stop-dialog').close();
  state = next;
  ready = true;
  render();
}

async function command(name, extra = {}) {
  const before = revision;
  const result = await chrome.runtime.sendMessage({ target: 'worker', command: name, ...extra });
  if (result?.error) throw new Error(result.error);
  if (!result?.state) throw new Error('알람 상태를 확인할 수 없습니다. 확장 프로그램을 다시 열어 주세요.');
  if (before === revision) updateState(result.state);
}

function render() {
  if (ready && alarmWindow && state.phase !== 'ringing') {
    window.close();
    return;
  }
  if (document.hidden) return;
  const running = state.phase === 'running';
  const ringing = state.phase === 'ringing';
  const wasRinging = document.body.dataset.phase === 'ringing';
  document.body.dataset.phase = state.phase;
  $('normal').hidden = ringing;
  $('warning').hidden = !ringing;
  $('tools').hidden = ringing;
  $('open-office').hidden = deskWindow || alarmWindow;
  $('timer-form').hidden = running;
  // A hidden form-associated required input can otherwise block a preset start.
  $('minutes').disabled = running || ringing;
  $('manual').hidden = running;
  $('cancel').hidden = !running;
  $('test').disabled = busy || running || !ready;
  for (const id of ['start', 'cancel', 'acknowledge', 'open-office']) $(id).disabled = busy || !ready;
  $('calm').setAttribute('aria-pressed', String(calm));
  if (ringing && !wasRinging) {
    $('stop-dialog').close();
    requestAnimationFrame(() => $('acknowledge').focus());
  }
  tick();
}

function tick() {
  if (document.hidden || (ready && alarmWindow && state.phase !== 'ringing')) return;
  const now = Date.now();
  const running = state.phase === 'running';
  const ringing = state.phase === 'ringing';
  const reduced = calm || motion.matches;
  document.body.classList.toggle('reduced', reduced);
  const stage = scene.update(state, now, { reduced, relief: now < reliefUntil });
  text('status', ringing ? '확인 필요' : stage === 'urgent' ? '30초 이내' : stage === 'alert' ? '2분 이내' : running ? '집중 중' : '준비');

  if (deskWindow && !ringing) {
    const date = new Date(now);
    text('today', dayFormat.format(date));
    text('wall-time', clockFormat.format(date));
  }
  const seconds = running ? remaining(state, now) : Number($('minutes').value) * 60;
  const formatted = formatTime(Number.isFinite(seconds) && seconds > 0 && seconds <= 3600 ? seconds : 0);
  text('digits', formatted);
  text('clock-label', running ? '근무 확인까지 남은 시간' : '알람 시간');
  $('progress').hidden = !running;
  const progress = running ? seconds / state.duration * 100 : 100;
  if ($('progress').value !== progress) $('progress').value = progress;
  $('deadline').hidden = !running;
  if (running) text('deadline', `${deadlineFormat.format(state.deadline)}에 알람`);
  const title = ringing ? '근무 확인 필요 · QURI' : deskWindow ? '큐리 탁상시계' : '근무확인 대소동 · QURI';
  if (document.title !== title) document.title = title;
  if (running && seconds === 0) refresh();
}

async function act(name, extra) {
  if (busy || !ready) return;
  busy = true;
  showError('');
  render();
  try { await command(name, extra); }
  catch (error) { showError(error.message); }
  finally { busy = false; render(); }
}

async function refresh() {
  if (busy || fetching || document.hidden) return;
  fetching = true;
  try { await command('status'); }
  catch (error) { showError(error.message); }
  finally { fetching = false; }
}

function savePreference(change) {
  chrome.storage.local.set(change).catch(error => showError(error.message));
}

function applyPreferences(preferences) {
  if (Number.isInteger(preferences.selectedMinutes) && preferences.selectedMinutes >= 1 && preferences.selectedMinutes <= 60) {
    selectedMinutes = preferences.selectedMinutes;
    $('minutes').value = selectedMinutes;
    selectMinutes();
  }
  if (typeof preferences.calmScene === 'boolean') calm = preferences.calmScene;
  render();
}

for (const button of presets) {
  button.addEventListener('click', () => {
    selectedMinutes = Number(button.dataset.minutes);
    $('minutes').value = selectedMinutes;
    selectMinutes();
    savePreference({ selectedMinutes });
    render();
  });
}
$('minutes').addEventListener('input', () => { selectMinutes(); tick(); });
$('minutes').addEventListener('change', () => {
  if ($('minutes').validity.valid) {
    selectedMinutes = Number($('minutes').value);
    savePreference({ selectedMinutes });
  }
});
$('timer-form').addEventListener('submit', event => {
  event.preventDefault();
  const minutes = Number($('minutes').value);
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 60 || state.phase !== 'idle') return;
  $('settings').hidden = true;
  $('settings-toggle').setAttribute('aria-expanded', 'false');
  act('start', { seconds: minutes * 60 });
});
$('open-office').addEventListener('click', () => act('openOffice'));
$('settings-toggle').addEventListener('click', () => {
  $('settings').hidden = !$('settings').hidden;
  if ($('settings').hidden && !$('minutes').validity.valid) {
    applyPreferences({ selectedMinutes: selectedMinutes });
  }
  $('settings-toggle').setAttribute('aria-expanded', String(!$('settings').hidden));
});
$('calm').addEventListener('click', () => {
  calm = !calm;
  savePreference({ calmScene: calm });
  render();
});
$('cancel').addEventListener('click', () => {
  stopTarget = state.startedAt;
  $('stop-dialog').returnValue = '';
  $('stop-dialog').showModal();
});
$('stop-dialog').addEventListener('close', () => {
  if ($('stop-dialog').returnValue === 'stop') act('cancel', { startedAt: stopTarget });
});
$('test').addEventListener('click', () => act('start', { seconds: 5 }));
$('acknowledge').addEventListener('click', () => act('acknowledge', { startedAt: state.startedAt }));

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'session' && changes.timer) {
    revision++;
    updateState(changes.timer.newValue || { phase: 'idle' });
  }
  if (area === 'local') {
    applyPreferences({ selectedMinutes: changes.selectedMinutes?.newValue, calmScene: changes.calmScene?.newValue });
  }
});

function syncVisibility() {
  clearInterval(tickId);
  document.body.classList.toggle('paused', document.hidden);
  if (document.hidden) {
    scene.pause();
  } else {
    render();
    refresh();
    tickId = setInterval(tick, 250);
  }
}
document.addEventListener('visibilitychange', syncVisibility);
motion.addEventListener('change', render);
window.addEventListener('focus', refresh);
chrome.storage.local.get(['selectedMinutes', 'calmScene']).then(applyPreferences).catch(error => showError(error.message));
syncVisibility();
