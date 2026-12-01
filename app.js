import { remaining, formatTime } from './core.js';
import { renderScene } from './scene.js';
const $ = id => document.getElementById(id);
let state = { phase: 'idle' };
let busy = false;
let fetching = false;
let stateReady = false;
const params = new URLSearchParams(location.search);
const isAlarmWindow = params.has('alarm');
const isOfficeWindow = params.has('office');
const large = isAlarmWindow || isOfficeWindow;
if (large) document.body.classList.add('large-view');
if (isAlarmWindow) document.body.classList.add('alarm-window');
$('open-office').hidden = large;
function showError(message) { $('error').textContent = message || ''; $('error').hidden = !message; }
async function command(command, extra = {}) {
  const result = await chrome.runtime.sendMessage({ target: 'worker', command, ...extra });
  if (result?.error) throw new Error(result.error);
  if (!result?.state) throw new Error('알람 상태를 확인할 수 없습니다. 확장 프로그램을 다시 열어 주세요.');
  state = result.state; stateReady = true; render();
}
function render() {
  if (stateReady && state.phase !== 'ringing' && document.body.classList.contains('alarm-window')) {
    window.close();
  }
  const running = state.phase === 'running';
  const ringing = state.phase === 'ringing';
  $('normal').hidden = ringing; $('warning').hidden = !ringing;
  const wasRinging = document.body.classList.contains('ringing');
  document.body.classList.toggle('ringing', ringing);
  if (ringing && !wasRinging) requestAnimationFrame(() => $('acknowledge').focus());
  const stage = renderScene(state, Date.now(), { large });
  $('status').textContent = ringing ? '확인 필요' : stage === 'urgent' ? '곧 종료!' : stage === 'alert' ? '2분 이내' : running ? '집중 중' : '준비';
  $('open-office').hidden = large || ringing;
  $('settings').hidden = running; $('start').hidden = running;
  $('cancel').hidden = !running; $('test').hidden = running || ringing;
  $('clock-label').textContent = running ? '근무 확인까지 남은 시간' : '얼마 뒤에 확인할까요?';
  const seconds = running ? remaining(state) : Number($('minutes').value) * 60;
  $('digits').textContent = formatTime(Number.isFinite(seconds) && seconds >= 0 ? seconds : 0);
  $('progress-fill').style.width = `${running ? seconds / state.duration * 100 : 100}%`;
  document.querySelector('.progress').setAttribute('aria-valuenow', String(running ? Math.round(seconds / state.duration * 100) : 100));
  $('deadline').textContent = running ? `${new Date(state.deadline).toLocaleTimeString('ko-KR')}에 알람 · 설정창을 닫아도 계속 진행` : '설정한 시간이 지나면 반복 알람이 울립니다.';
  document.querySelectorAll('button').forEach(button => { button.disabled = busy; });
  if (ringing) document.title = '근무 확인 필요! · QURI';
  else document.title = running ? `${formatTime(seconds)} · 근무 확인 알람` : '근무 확인 알람';
}
async function act(name, extra) {
  if (busy) return;
  busy = true; showError(''); render();
  try { await command(name, extra); }
  catch (error) { showError(error.message); }
  finally { busy = false; render(); }
}
$('timer-form').addEventListener('submit', event => {
  event.preventDefault();
  const minutes = Number($('minutes').value);
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 60) { showError('1분부터 60분까지 정수로 설정해 주세요.'); return; }
  act('start', { seconds: minutes * 60 });
});
for (const button of document.querySelectorAll('[data-minutes]')) {
  button.setAttribute('aria-pressed', String(button.classList.contains('selected')));
  button.addEventListener('click', () => { $('minutes').value = button.dataset.minutes; selectPreset(); render(); });
}
function selectPreset() {
  for (const button of document.querySelectorAll('[data-minutes]')) {
    const selected = Number(button.dataset.minutes) === Number($('minutes').value);
    button.classList.toggle('selected', selected); button.setAttribute('aria-pressed', String(selected));
  }
}
$('minutes').addEventListener('input', () => { selectPreset(); render(); });
$('open-office').addEventListener('click', () => act('openOffice'));
$('cancel').addEventListener('click', () => act('cancel'));
$('test').addEventListener('click', () => act('start', { seconds: 5 }));
$('acknowledge').addEventListener('click', async () => {
  await act('acknowledge');
  if (state.phase === 'idle' && document.body.classList.contains('alarm-window')) window.close();
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'session' && changes.timer) { state = changes.timer.newValue || { phase: 'idle' }; stateReady = true; render(); }
});
async function refresh() {
  if (busy || fetching) return;
  fetching = true;
  try { await command('status'); }
  catch (error) { showError(error.message); }
  finally { fetching = false; }
}
setInterval(() => { render(); if (state.phase === 'running' && remaining(state) === 0) refresh(); }, 250);
window.addEventListener('focus', refresh);
refresh();
