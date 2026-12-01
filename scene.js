// The attached QURI atlas contains six characters and four rows of poses.
const NAMES = ['모찌', '초록이', '보라', '삐약', '말랑', '로보'];
const STAGES = {
  idle: { label: '출근 준비', mood: '평화로운 사무실', line: '오늘도 함께 열심히 일해요!', count: 6 },
  work: { label: '집중 근무 중', mood: '열일하는 사무실', line: '토닥토닥… 모두 집중하고 있어요.', count: 6 },
  alert: { label: '곧 확인 시간', mood: '수상한 움직임', line: '앗! 곧 근무 확인 시간이에요!', count: 6 },
  urgent: { label: '30초 이내', mood: '우당탕! 준비 중', line: '다들 일어나! 시간이 얼마 없어요!', count: 6 },
  chaos: { label: '근무 확인!', mood: '사무실 대소동', line: '제발 근무 확인을 눌러 주세요!', count: 12 },
};
export function sceneStage(timer, now = Date.now()) {
  if (timer.phase === 'ringing') return 'chaos';
  if (timer.phase !== 'running') return 'idle';
  const left = timer.deadline - now;
  if (left <= 30000) return 'urgent';
  if (left <= 120000) return 'alert';
  return 'work';
}
export function spritePose(stage, i, wave = 0) {
  if (stage === 'chaos') return (i + wave) % 3 === 0 ? 2 : 3;
  if (stage === 'urgent') return i % 2 === 0 ? 2 : 1;
  if (stage === 'alert') return i % 2 === 0 ? 1 : 0;
  return 0;
}
let rendered = '';
export function renderScene(timer, now = Date.now(), { large = false } = {}) {
  const stage = sceneStage(timer, now);
  const info = STAGES[stage];
  const wave = stage === 'chaos' ? Math.floor(Math.max(0, now - timer.deadline) / 4500) % 3 : 0;
  const count = stage === 'chaos' && large ? 18 : info.count;
  const key = `${stage}:${count}`;
  const room = document.getElementById('office');
  if (key !== rendered) {
    rendered = key;
    room.dataset.stage = stage;
    document.body.dataset.stage = stage;
    document.getElementById('scene-label').textContent = info.mood;
    document.getElementById('scene-count').textContent = `${count}명 · ${info.label}`;
    document.getElementById('scene-message').textContent = info.line;
    const cast = document.getElementById('cast');
    cast.style.setProperty('--columns', stage === 'chaos' ? (large ? 6 : 4) : 3);
    const fragment = document.createDocumentFragment();
    for (let i = 0; i < count; i++) {
      const actor = document.createElement('div');
      actor.className = 'actor';
      actor.style.setProperty('--delay', `${-(i * 0.21 % 2.1)}s`);
      actor.style.setProperty('--duration', `${1.7 + (i % 4) * 0.25}s`);
      const sprite = document.createElement('div');
      sprite.className = 'sprite';
      sprite.style.setProperty('--bx', `${(i % 6) * 20}%`);
      sprite.style.setProperty('--by', `${spritePose(stage, i, wave) * 100 / 3}%`);
      actor.append(sprite);
      if (stage !== 'chaos') {
        const name = document.createElement('span');
        name.className = 'name-tag'; name.textContent = NAMES[i % 6]; actor.append(name);
      }
      fragment.append(actor);
    }
    cast.replaceChildren(fragment);
    const fx = document.getElementById('effects');
    fx.replaceChildren();
    if (stage === 'urgent' || stage === 'chaos') {
      for (let i = 0; i < (stage === 'chaos' ? 12 : 4); i++) {
        const p = document.createElement('span');
        p.className = 'paper'; p.textContent = ['✦', '📄', '✧', '！'][i % 4];
        p.style.setProperty('--x', `${5 + (i * 31 % 89)}%`);
        p.style.setProperty('--delay', `${-(i * 0.43)}s`);
        p.style.setProperty('--duration', `${3.1 + (i % 3) * 0.6}s`);
        fx.append(p);
      }
    }
  }
  // Change poses without rebuilding or restarting animation loops every tick.
  if (stage === 'chaos') {
    document.querySelectorAll('#cast .sprite').forEach((sprite, i) => {
      const pose = `${spritePose(stage, i, wave) * 100 / 3}%`;
      if (sprite.style.getPropertyValue('--by') !== pose) sprite.style.setProperty('--by', pose);
    });
  }
  return stage;
}
