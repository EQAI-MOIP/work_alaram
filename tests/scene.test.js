import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeTimer, reconcile } from '../core.js';
import { sceneStage, spritePose } from '../scene.js';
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
