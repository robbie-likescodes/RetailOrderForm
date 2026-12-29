const vm = require('node:vm');
const assert = require('node:assert/strict');
const test = require('node:test');
const {readFileSync} = require('node:fs');
const {execFileSync} = require('node:child_process');
const {resolve} = require('node:path');

const cwd = resolve(__dirname, '../..');
const html = execFileSync('python3', ['-B', '-c', 'from tools.build_pilot_dialog import build; print(build())'],
                         {cwd, encoding: 'utf8'});
const script = text => text.match(/<script>([\s\S]*)<\/script>/)[1];
const roles = ['barista','driver','manager'];

for (const denied of [false, true]) {
  test('dialog isolates roles, protects in-flight writes and retains retries, storage blocked = ' + denied, async () => {
    const buttons = roles.map(role => ({
      dataset: {role},
      addEventListener(_, f) { this.click = f; },
      setAttribute() {}, removeAttribute() {}
    }));
    const storage = new Map(), warning = {hidden: true}, events = [];
    let frame, success, failure;
    const run = {
      withSuccessHandler(f) { success = f; return this; },
      withFailureHandler(f) { failure = f; return this; },
      retailPilot(...args) { events.push(args); }
    };
    const context = {
      document: {
        querySelector: () => ({querySelectorAll: () => buttons}),
        querySelectorAll: () => buttons,
        getElementById: id => id === 'storage' ? warning : {textContent: ''},
        createElement: () => ({dataset: {}, remove() { this.removed = true; }, contentWindow: {}}),
        body: {append(f) { frame = f; }}
      },
      google: {script: {run}},
      localStorage: {
        setItem(k,v) { if (denied) throw Error(); storage.set(k,v); },
        getItem: k => storage.get(k),
        removeItem: k => storage.delete(k)
      },
      setTimeout, clearTimeout
    };
    context.window = context;
    vm.runInNewContext(script(html), context);
    assert.equal(warning.hidden, !denied);
    context.pilotDrafts.setItem('test', 'ID');
    for (const i of [0,1,2,0]) {
      const former = frame;
      buttons[i].click();
      if (former) assert.equal(former.removed, true);
      const inner = script(frame.srcdoc);
      new vm.Script(inner);
      assert(inner.includes(readFileSync(resolve(cwd, roles[i], 'app.js'), 'utf8')));
      assert.equal(context.pilotDrafts.getItem('test'), 'ID');
      const read = context.pilotCall(frame.contentWindow);
      success({ok:true, data:'loaded'});
      assert.equal(await read, 'loaded');
      assert.equal(events.at(-1)[0], roles[i]);
      assert.equal(events.at(-1)[1], 'read');
      if (former) await assert.rejects(context.pilotCall(former.contentWindow));
      if (roles[i] !== 'barista') continue;
      const req = {requestId:'same-request', items:[{id:'7',qty:6}]};
      const prev = frame;
      const save = context.pilotCall(frame.contentWindow, 'create', req);
      assert(buttons.every(b => b.disabled));
      buttons[1].click();
      assert.equal(frame, prev);
      failure(Error('Simulated connection loss'));
      await assert.rejects(save, /Google could not confirm/);
      const retry = context.pilotCall(frame.contentWindow, 'create', req);
      success({ok:false, status:409, error:'Stale'});
      await assert.rejects(retry, e => e.status === 409);
      assert.deepEqual(events.at(-2), events.at(-1));
      assert.equal(buttons.filter(b => b.disabled).length, 1);
    }
  });
}
