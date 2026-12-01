export const MAX_SECONDS = 3600;
export function makeTimer(seconds, now = Date.now()) {
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > MAX_SECONDS) {
    throw new Error('1초부터 60분까지 설정해 주세요.');
  }
  return { phase: 'running', startedAt: now, deadline: now + seconds * 1000, duration: seconds };
}
export function remaining(state, now = Date.now()) {
  return state.phase === 'running' ? Math.max(0, Math.ceil((state.deadline - now) / 1000)) : 0;
}
export function reconcile(state, now = Date.now()) {
  return state.phase === 'running' && state.deadline <= now
    ? { ...state, phase: 'ringing' } : state;
}
export function formatTime(seconds) {
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}
