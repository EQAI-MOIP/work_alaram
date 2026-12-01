import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeTimer, reconcile } from '../core.js';
import { createChoreography, sceneStage, spritePose } from '../scene.js';
test('visual stages follow the chosen 55/58 minute deadline without early alarm',()=>{
  for (const minutes of [55,58]) {
    const t=makeTimer(minutes*60,1000);
    assert.equal(sceneStage({phase:'idle'}),'idle');
    assert.equal(sceneStage(t,t.deadline-120001),'work');
    assert.equal(sceneStage(t,t.deadline-120000),'alert');
    assert.equal(sceneStage(t,t.deadline-30001),'alert');
    assert.equal(sceneStage(t,t.deadline-30000),'urgent');
    assert.equal(reconcile(t,t.deadline-1).phase,'running');
    assert.equal(sceneStage(reconcile(t,t.deadline),t.deadline),'chaos');
  }
  const t=makeTimer(5,1000); assert.equal(sceneStage(t,1000),'urgent');
});
test('all 24 sprite cells are addressable; atlas is packaged and local',()=>{
  const atlas=readFileSync(new URL('../assets/office-atlas.webp',import.meta.url));
  assert.equal(atlas.subarray(0,4).toString(),'RIFF'); assert.equal(atlas.subarray(8,12).toString(),'WEBP');
  const poses = new Set();
  for(let i=0;i<6;i++) for(const stage of ['idle','work','alert','urgent','chaos']) for(let wave=0;wave<3;wave++) {
    const pose=spritePose(stage,i,wave); assert.ok(pose>=0&&pose<=3); poses.add(pose);
  }
  assert.deepEqual([...poses].sort(),[0,1,2,3]);
  assert.match(readFileSync(new URL('../styles.css',import.meta.url),'utf8'),/url\('assets\/office-atlas\.webp'\)/);
});

test('seeded work choreography staggers actions and bounds single-actor reactions', () => {
  const scene = createChoreography(17);
  const first = scene.update('work', 100);
  assert.ok(new Set(first.actions).size > 2);
  assert.equal(scene.react(1, 150), true);
  assert.equal(scene.react(1, 200), false);
  assert.equal(scene.update('work', 200).actions.filter(action => action === 'cheer').length, 1);
  assert.notEqual(scene.update('work', 1600).actions[1], 'cheer');
  assert.equal(scene.react(1, 3700), true);
  assert.equal(scene.update('urgent', 3701).actions.every(action => action === 'rush'), true);
  assert.equal(scene.react(1, 7400), false);
  assert.equal(scene.update('work', 7500, true).actions.every(action => action === 'rest'), true);
  assert.equal(scene.update('chaos', 7510, true).actions.every(action => action === 'bell'), true);
});

test('work events and encouragement are bounded and deterministic', () => {
  const first = createChoreography(42);
  const second = createChoreography(42);
  const sparkles = [];
  const bubbles = [];
  for (let time = 0; time < 249000; time += 250) {
    const snapshot = first.update('work', time);
    assert.deepEqual(snapshot, second.update('work', time));
    const party = snapshot.actions.filter(action => action === 'sparkle');
    assert.ok(party.length <= 1);
    if (party.length) sparkles.push(time);
    if (snapshot.line !== '각자의 자리에서 집중 중') bubbles.push(time);
  }
  assert.ok(sparkles[0] >= 20000 && sparkles[0] <= 45000);
  assert.ok(bubbles[0] >= 120000 && bubbles[0] <= 240000);
  assert.ok(bubbles.length >= 12 && bubbles.length <= 20);
});

test('all control and scene WebP references exist in the bundle', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const files = [...html.matchAll(/src="(assets\/[^"]+\.webp)"/g)].map(match => match[1]);
  for (const name of ['book-stack', 'coffee-mug', 'desk-lamp', 'heart', 'paper-stack', 'pencil', 'plant', 'sparkles']) {
    files.push(`assets/props/${name}.webp`);
  }
  assert.equal(new Set(files).size, 18);
  for (const path of new Set(files)) {
    const image = readFileSync(new URL(`../${path}`, import.meta.url));
    assert.equal(image.subarray(0, 4).toString(), 'RIFF', path);
    assert.equal(image.subarray(8, 12).toString(), 'WEBP', path);
  }
});
