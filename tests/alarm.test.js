import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { makeTimer, remaining, reconcile, formatTime } from '../core.js';

const EXT_URL = 'chrome-extension://mock/';
const WARNING = EXT_URL + 'index.html?alarm=1';
const clone = value => structuredClone(value);
let workerNumber = 0;
function event() {
  const listeners = [];
  return { addListener(fn) { listeners.push(fn); }, emit(...args) { return listeners.map(fn => fn(...args)); }, clear() { listeners.length = 0; } };
}
function environment() {
  const state = { session: {}, local: {}, alarms: new Map(), windows: new Map([[1, {id: 1, type:'normal'}]]), audio: false, badge: '', nextId: 2, created: 0, notified: 0, notification: false, toolbarOpen: false, focused: 0, failSchedule: false };
  const ev = { message: event(), alarm: event(), clicked: event(), button: event(), removed: event(), startup: event(), installed: event() };
  const storage = name => ({ async get(key) { return { [key]: clone(state[name][key]) }; }, async set(value) { Object.assign(state[name], clone(value)); }, async remove(keys) { for (const key of [keys].flat()) delete state[name][key]; } });
  const chrome = {
    storage: { session: storage('session'), local: storage('local') },
    runtime: { id:'mock', getURL: path => EXT_URL+path, onMessage:ev.message, onStartup:ev.startup, onInstalled:ev.installed,
      async getContexts(filter) {
        const contexts = [...state.windows.values()].filter(w=>w.url).map(w=>({contextType:'TAB',documentUrl:w.url,windowId:w.id}));
        if (state.toolbarOpen) contexts.push({contextType:'POPUP',documentUrl:EXT_URL+'index.html',windowId:1});
        if (state.audio) contexts.push({contextType:'OFFSCREEN_DOCUMENT',documentUrl:EXT_URL+'offscreen.html',windowId:-1});
        return contexts.filter(c=>(!filter.contextTypes || filter.contextTypes.includes(c.contextType)) && (!filter.documentUrls || filter.documentUrls.includes(c.documentUrl)));
      }, async sendMessage(msg) { assert.equal(msg.target,'audio'); return {playing:true}; } },
    windows: { onRemoved:ev.removed,
      async getAll({windowTypes}) { return [...state.windows.values()].filter(w=>windowTypes.includes(w.type)).map(({id,type})=>({id,type})); },
      async create(info) { const id=state.nextId++; state.created++; state.windows.set(id,{id,...info}); return {id}; },
      async update(id) { assert.ok(state.windows.has(id)); state.focused++; },
      async remove(id) { if (state.windows.delete(id)) ev.removed.emit(id); } },
    alarms: { onAlarm:ev.alarm, async get(name) { return state.alarms.get(name); }, async create(name,info) { if(state.failSchedule && name==='deadline') throw new Error('schedule failed'); state.alarms.set(name,{name,...info}); }, async clear(name) { return state.alarms.delete(name); }, async clearAll() { state.alarms.clear(); return true; } },
    offscreen: { async createDocument() { assert.equal(state.audio,false); state.audio=true; }, async closeDocument() { state.audio=false; } },
    tts: { async getVoices() { return []; }, stop() {}, speak() {} },
    notifications: { onClicked:ev.clicked, onButtonClicked:ev.button, async create() { state.notified++; state.notification=true; return 'work-alarm'; }, async clear() { state.notification=false; } },
    action: { async setBadgeText({text}) { state.badge=text; }, async setBadgeBackgroundColor() {} }
  };
  async function command(command, extra={}) {
    return new Promise(resolve => { const values=ev.message.emit({target:'worker',command,...extra},{id:'mock'},resolve); assert.deepEqual(values,[true]); });
  }
  async function status() { const result=await command('status'); assert.equal(result.error,undefined); return result.state; }
  async function boot() { globalThis.chrome=chrome; Object.values(ev).forEach(e=>e.clear()); await import('../background.js?test='+(++workerNumber)); return await status(); }
  function expire() { state.session.timer.deadline=Date.now()-1000; ev.alarm.emit({name:'deadline'}); }
  function popups() { return [...state.windows.values()].filter(w=>w.type==='popup' && w.url===WARNING); }
  function clean() { assert.equal(state.session.timer.phase,'idle'); assert.equal(state.alarms.size,0); assert.equal(state.audio,false); assert.equal(state.badge,''); assert.equal(state.notification,false); assert.equal(popups().length,0); }
  return {state,ev,chrome,command,status,boot,expire,popups,clean};
}

test('core timer validation, countdown and elapsed transition', () => {
  for (const minutes of [55,58]) {
    const t=makeTimer(minutes*60,1000);
    assert.equal(remaining(t,1000),minutes*60);
    assert.equal(reconcile(t,t.deadline-1).phase,'running');
    assert.equal(reconcile(t,t.deadline).phase,'ringing');
    assert.equal(formatTime(minutes*60),`${minutes}:00`);
  }
  for (const invalid of [0,3601,1.2,NaN]) assert.throws(()=>makeTimer(invalid));
});
test('only two preset buttons, default 55 minutes, manual input retained', () => {
  const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  assert.deepEqual([...html.matchAll(/data-minutes="(\d+)"/g)].map(m=>m[1]),['55','58']);
  assert.match(html,/id="minutes"[^>]*value="55"/);
  assert.match(html,/id="digits"[^>]*>55:00</);
});
test('session lifecycle and warning window regression scenarios', async t => {
  await t.test('startup discards old v1.0 local timer and persisted alarm, closes old warning',async()=>{
    const e=environment();
    e.state.local.timer={phase:'ringing',deadline:Date.now()-86400000};
    e.state.local.calmScene=true; e.state.local.selectedMinutes=58;
    e.state.local.unrelated='preserve'; e.state.alarms.set('watchdog',{}); e.state.audio=true; e.state.notification=true;
    e.state.windows.set(50,{id:50,type:'popup',url:WARNING});
    e.state.windows.set(51,{id:51,type:'popup',url:'https://example.org/'});
    assert.equal((await e.boot()).phase,'idle'); e.clean();
    assert.equal(e.state.local.timer,undefined); assert.equal(e.state.local.calmScene,undefined);
    assert.equal(e.state.local.selectedMinutes,58); assert.equal(e.state.local.unrelated,'preserve'); assert.ok(e.state.windows.has(51)); assert.equal(e.state.created,0);
  });
  await t.test('55 and 58 minute start, duplicate start rejected, cancel and rollback',async()=>{
    const e=environment(); await e.boot();
    for(const seconds of [3300,3480]) {
      assert.equal((await e.command('start',{seconds})).state.duration,seconds);
      assert.equal(e.state.alarms.size,2); assert.equal(e.state.badge,'ON');
      assert.ok((await e.command('start',{seconds})).error);
      assert.equal((await e.command('cancel')).state.phase,'idle'); e.clean();
    }
    e.state.failSchedule=true; assert.match((await e.command('start',{seconds:3300})).error,/schedule failed/); e.clean();
  });
  await t.test('settings close does not cancel; service worker restart preserves timer and repairs missing schedule',async()=>{
    const e=environment(); await e.boot();
    const timer=(await e.command('start',{seconds:3300})).state;
    e.state.alarms.delete('deadline'); e.state.alarms.delete('watchdog');
    assert.deepEqual(await e.boot(),timer); assert.equal(e.state.alarms.size,2);
    // Another window can close, but at least one browser window is still open.
    e.state.windows.set(20,{id:20,type:'normal'}); await e.chrome.windows.remove(20);
    assert.equal((await e.status()).phase,'running');
    e.expire(); assert.equal((await e.status()).phase,'ringing');
    assert.equal(e.popups().length,1); assert.equal(e.state.audio,true);
  });
  await t.test('deadline, watchdog, audio pulse, status and worker restart do not duplicate visual alerts',async()=>{
    const e=environment(); await e.boot(); await e.command('start',{seconds:5}); e.expire();
    assert.equal((await e.status()).phase,'ringing');
    for(let i=0;i<10;i++){e.ev.alarm.emit({name:'watchdog'}); await e.command('audioPulse'); await e.status();}
    assert.equal(e.popups().length,1); assert.equal(e.state.created,1); assert.equal(e.state.notified,1); assert.equal(e.state.focused,0);
    assert.equal((await e.boot()).phase,'ringing'); assert.equal(e.state.created,1); assert.equal(e.state.notified,1);
    // Existing window is focused rather than another being created.
    await e.command('openAlarm'); assert.equal(e.state.created,1); assert.equal(e.state.focused,1);
    await e.chrome.windows.remove(e.popups()[0].id); await e.status();
    assert.equal(e.popups().length,0); assert.equal(e.state.audio,true); assert.equal(e.state.created,1);
    e.ev.alarm.emit({name:'watchdog'}); await e.status(); assert.equal(e.state.created,1);
    await e.command('openAlarm'); assert.equal(e.popups().length,1); assert.equal(e.state.created,2); assert.equal(e.state.notified,1);
    assert.equal((await e.command('acknowledge')).state.phase,'idle'); e.clean();
    e.ev.alarm.emit({name:'watchdog'}); assert.equal((await e.status()).phase,'idle'); e.clean();
  });
  await t.test('last normal window closes while counting or ringing, even if background remains alive',async()=>{
    for(const ringing of [false,true]) {
      const e=environment(); await e.boot(); await e.command('start',{seconds:5});
      if(ringing){e.expire(); await e.status(); assert.equal(e.popups().length,1);}
      const created=e.state.created;
      await e.chrome.windows.remove(1); assert.equal((await e.status()).phase,'idle'); e.clean();
      e.ev.alarm.emit({name:'deadline'}); await e.status(); assert.equal(e.state.created,created);
      e.state.windows.set(100,{id:100,type:'normal'}); assert.equal((await e.status()).phase,'idle'); e.clean();
    }
  });
  await t.test('full restart with old scheduled alarm, pending or ringing timer, never restores it',async()=>{
    for(const ringing of [false,true]) {
      const e=environment(); await e.boot(); await e.command('start',{seconds:5});
      if(ringing){e.expire();await e.status();}
      const created=e.state.created, notified=e.state.notified;
      // Chrome storage.session disappears but an old alarm may still be present.
      e.state.session={}; e.state.local.timer={phase:'running',deadline:Date.now()-86400000};
      assert.equal((await e.boot()).phase,'idle');
      e.ev.startup.emit(); e.ev.alarm.emit({name:'deadline'}); await e.status();
      e.clean(); assert.equal(e.state.created,created); assert.equal(e.state.notified,notified);
      assert.equal((await e.command('start',{seconds:3480})).state.phase,'running');
      await e.command('cancel'); e.clean();
    }
  });
  await t.test('legacy duplicate popup cleanup on explicit open and acknowledge',async()=>{
    const e=environment(); await e.boot(); await e.command('start',{seconds:5});e.expire();await e.status();
    e.state.windows.set(99,{id:99,type:'popup',url:WARNING});
    await e.command('openAlarm'); assert.equal(e.popups().length,1);
    assert.equal(e.state.created,1); await e.command('acknowledge'); e.clean();
  });
});

const OFFICE = EXT_URL + 'index.html?office=1';
const officePopups = e => [...e.state.windows.values()].filter(w => w.type === 'popup' && w.url === OFFICE);
test('living office window: one window, reuse for alarm, return to idle after acknowledgment', async () => {
  const e = environment(); await e.boot();
  await Promise.all([e.command('openOffice'),e.command('openOffice'),e.command('openOffice')]);
  assert.equal(officePopups(e).length,1); assert.equal(e.state.created,1);
  const id = officePopups(e)[0].id;
  assert.equal((await e.command('start',{seconds:3300})).state.phase,'running');
  assert.equal((await e.boot()).phase,'running');
  e.expire(); assert.equal((await e.status()).phase,'ringing');
  assert.equal(e.popups().length,0); assert.equal(e.state.created,1); assert.ok(e.state.audio);
  for(let i=0;i<5;i++) await e.status();
  await e.command('openAlarm'); assert.equal(e.state.created,1); assert.equal(officePopups(e)[0].id,id);
  await e.command('acknowledge'); e.clean(); assert.equal(officePopups(e)[0].id,id);
  await e.chrome.windows.remove(1); await e.status();
  assert.equal(officePopups(e).length,0); e.clean();
});
test('closing office alone leaves timer active; alarm falls back to one warning popup', async () => {
  const e = environment(); await e.boot(); await e.command('openOffice');
  await e.command('start',{seconds:3480});
  await e.chrome.windows.remove(officePopups(e)[0].id);
  assert.equal((await e.status()).phase,'running');
  e.expire(); assert.equal((await e.status()).phase,'ringing');
  assert.equal(officePopups(e).length,0); assert.equal(e.popups().length,1);
  await e.command('openOffice'); assert.equal(e.popups().length,1); assert.equal(officePopups(e).length,0);
  await e.command('acknowledge'); e.clean();
});
test('last normal browser window closes the independent office and cancels active and ringing timers', async () => {
  for (const ringing of [false,true]) {
    const e=environment(); await e.boot(); await e.command('openOffice'); await e.command('start',{seconds:5});
    if(ringing){e.expire(); await e.status();}
    await e.chrome.windows.remove(1); await e.status();
    e.clean(); assert.equal(officePopups(e).length,0); assert.equal(e.state.session.officeWindowId,undefined);
    e.state.windows.set(100,{id:100,type:'normal'}); await e.boot(); e.clean();
  }
});
test('office closed during ringing does not auto-respawn; manual notification open works', async () => {
  const e=environment(); await e.boot(); await e.command('openOffice'); await e.command('start',{seconds:5}); e.expire(); await e.status();
  await e.chrome.windows.remove(officePopups(e)[0].id); await e.status();
  assert.equal(e.popups().length,0); assert.equal(e.state.created,1); assert.ok(e.state.audio);
  await e.command('openAlarm'); assert.equal(e.popups().length,1); assert.equal(e.state.created,2);
  await e.command('acknowledge'); e.clean();
});

test('stale stop and acknowledgment cannot clear a different timer', async () => {
  const e = environment();
  await e.boot();
  const { state: timer } = await e.command('start', { seconds: 3300 });
  const previous = { startedAt: timer.startedAt - 1 };
  assert.equal((await e.command('cancel', previous)).state.phase, 'running');
  assert.equal((await e.command('acknowledge', { startedAt: timer.startedAt })).state.phase, 'running');
  e.expire();
  assert.equal((await e.status()).phase, 'ringing');
  assert.equal((await e.command('acknowledge', previous)).state.phase, 'ringing');
  assert.equal((await e.command('acknowledge', { startedAt: timer.startedAt })).state.phase, 'idle');
  e.clean();
});

test('toolbar popup displays ringing without losing focus, then allows one warning window', async () => {
  for (const withDesk of [false, true]) {
    const e = environment();
    await e.boot();
    if (withDesk) await e.command('openOffice');
    const { state: timer } = await e.command('start', { seconds: 5 });
    e.state.toolbarOpen = true;
    e.expire();
    assert.equal((await e.status()).phase, 'ringing');
    assert.equal((await e.boot()).phase, 'ringing');
    assert.equal(e.popups().length, 0);
    assert.equal(e.state.focused, 0);
    assert.equal(e.state.audio, true);
    assert.equal(e.state.notified, 1);
    e.state.toolbarOpen = false;
    await e.command('audioPulse');
    await e.status();
    assert.equal(e.state.created, 1);
    assert.equal(e.popups().length, withDesk ? 0 : 1);
    assert.equal(e.state.focused, withDesk ? 1 : 0);
    await e.command('acknowledge', { startedAt: timer.startedAt });
    e.clean();
  }
});

test('STOP in the toolbar clears the alarm before a warning window opens', async () => {
  const e = environment();
  await e.boot();
  const { state: timer } = await e.command('start', { seconds: 5 });
  e.state.toolbarOpen = true;
  e.state.session.timer.deadline = Date.now() - 1000;
  assert.equal((await e.status()).phase, 'ringing');
  await e.command('acknowledge', { startedAt: timer.startedAt });
  e.state.toolbarOpen = false;
  await e.command('audioPulse');
  assert.equal(e.state.created, 0);
  e.clean();
});
