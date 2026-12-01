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

const ACTORS = [
  { name: '모찌', prop: 'paper-stack', actions: ['typing', 'typing', 'paper'] },
  { name: '초록이', prop: 'coffee-mug', actions: ['reading', 'reading', 'coffee'] },
  { name: '보라', prop: 'pencil', actions: ['writing', 'reading', 'writing'] },
  { name: '삐약', prop: 'paper-stack', actions: ['paper', 'typing', 'paper'] },
  { name: '말랑', prop: 'book-stack', actions: ['paper', 'stretch', 'reading'] },
  { name: '로보', prop: 'desk-lamp', actions: ['typing', 'typing', 'scan'] },
];
const LINES = {
  idle: '오늘도 함께 일해요!',
  work: '각자의 자리에서 집중 중',
  alert: '곧 근무 확인 시간이에요!',
  urgent: '동료들이 근무 확인을 준비하고 있어요!',
  chaos: '다 같이 근무 확인!',
  relief: '확인 완료! 수고했어요.',
};
const CHEERS = ['차근차근 해요!', '저도 같이 집중 중이에요!', '오늘도 잘하고 있어요.'];

function randomSequence(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function between(random, low, high) {
  return low + Math.floor(random() * (high - low));
}

export function createChoreography(seed = Date.now()) {
  const random = randomSequence(seed);
  const actors = ACTORS.map((actor, i) => ({
    ...actor,
    random: randomSequence((seed + Math.imul(i + 1, 2654435761)) >>> 0),
    action: actor.actions[0],
    nextAction: 0,
    reactUntil: 0,
    cooldownUntil: 0,
  }));
  let previousStage;
  let nextEvent;
  let nextBubble;
  let bubbleUntil;
  let bubble;
  let eventActor;
  let eventUntil;

  function react(index, now) {
    const actor = actors[index];
    if (!actor || !['idle', 'work'].includes(previousStage) || now < actor.cooldownUntil) return false;
    actor.reactUntil = now + 1400;
    actor.cooldownUntil = now + 3500;
    return true;
  }

  function update(stage, now, reduced = false) {
    if (stage !== previousStage) {
      previousStage = stage;
      nextEvent = now + between(random, 20000, 45001);
      nextBubble = now + between(random, 120000, 240001);
      bubbleUntil = eventUntil = 0;
      for (const actor of actors) {
        actor.reactUntil = 0;
        actor.nextAction = now + between(actor.random, 900, 6200);
      }
    }
    if (stage === 'work' && !reduced && now >= nextEvent) {
      eventActor = between(random, 0, actors.length);
      eventUntil = now + 2200;
      nextEvent = now + between(random, 20000, 45001);
    }
    if (stage === 'work' && !reduced && now >= nextBubble) {
      bubble = CHEERS[between(random, 0, CHEERS.length)];
      bubbleUntil = now + between(random, 3000, 5001);
      nextBubble = now + between(random, 120000, 240001);
    }
    const actions = actors.map((actor, index) => {
      if (stage === 'relief') return 'relief';
      if (stage === 'chaos') return 'bell';
      if (stage === 'urgent') return 'rush';
      if (stage === 'alert' && index % 2 === 0) return 'watch';
      if (now < actor.reactUntil) return 'cheer';
      if (reduced) return 'rest';
      if (index === eventActor && now < eventUntil) return 'sparkle';
      if (now >= actor.nextAction) {
        actor.action = actor.actions[between(actor.random, 0, actor.actions.length)];
        actor.nextAction = now + between(actor.random, 4000, 9501);
      }
      return actor.action;
    });
    return { actions, line: !reduced && now < bubbleUntil ? bubble : LINES[stage] };
  }

  return { react, update };
}

function image(name, className) {
  const element = document.createElement('img');
  element.src = `assets/props/${name}.webp`;
  element.alt = '';
  element.className = className;
  element.width = element.height = 48;
  element.decoding = 'async';
  return element;
}

export function createScene(room) {
  const cast = room.querySelector('#cast');
  const message = room.querySelector('#scene-message');
  const choreography = createChoreography();
  let lastTime = 0;
  let lastStage = '';
  let lastReduced;

  const actors = ACTORS.map(({ name, prop }, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'actor';
    button.setAttribute('aria-label', `${name}에게 인사하기`);
    button.style.setProperty('--delay', `${-index * 0.19}s`);
    const sprite = document.createElement('span');
    sprite.className = 'sprite';
    sprite.style.setProperty('--bx', `${index * 20}%`);
    sprite.style.setProperty('--by', '0%');
    const label = document.createElement('span');
    label.className = 'name-tag';
    label.textContent = name;
    button.append(sprite, image(prop, 'actor-prop'), image(index % 2 ? 'sparkles' : 'heart', 'actor-reaction'), label);
    button.addEventListener('click', () => {
      const now = Date.now();
      if (choreography.react(index, now)) button.dataset.action = 'cheer';
    });
    cast.append(button);
    return { button, sprite };
  });

  function update(timer, now, { reduced, relief }) {
    const stage = timer.phase === 'idle' && relief ? 'relief' : sceneStage(timer, now);
    if (stage === lastStage && reduced === lastReduced && now - lastTime < 240) return stage;
    lastTime = now;
    lastStage = stage;
    lastReduced = reduced;
    room.dataset.stage = stage;
    const { actions, line } = choreography.update(stage, now, reduced);
    if (message.textContent !== line) message.textContent = line;
    const interactive = stage === 'idle' || stage === 'work';
    const wave = stage === 'chaos' && !reduced ? Math.floor(Math.max(0, now - timer.deadline) / 650) : 0;
    actors.forEach(({ button, sprite }, index) => {
      const action = actions[index];
      const pose = stage === 'relief' ? 0 : spritePose(stage, index, wave);
      const row = `${pose * 100 / 3}%`;
      if (button.dataset.action !== action) button.dataset.action = action;
      if (button.disabled === interactive) button.disabled = !interactive;
      if (sprite.style.getPropertyValue('--by') !== row) sprite.style.setProperty('--by', row);
    });
    return stage;
  }

  return {
    update,
    pause() {
      lastTime = 0;
    },
  };
}
