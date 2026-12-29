const vm = require('node:vm');
const test = require('node:test');
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {resolve} = require('node:path');

test('offline dialog opens blank or creates one six-item sample and keeps edits in memory', async () => {
  const cwd = resolve(__dirname, '../..');
  const html = execFileSync('python3', ['-B', '-c', 'from tools.build_offline_preview import bundle; print(bundle())'],
                           {cwd, encoding:'utf8'});
  assert.doesNotMatch(html, /<iframe|google\.script|\bfetch\(|https?:\/\/|crypto\.|SpreadsheetApp|PropertiesService/i);
  assert.match(html, /TEST ONLY/);
  const source = html.match(/<script>([\s\S]*)<\/script>/)[1];
  const buttons = ['barista','driver','manager'].map(role=>({
    dataset:{role}, addEventListener(type,fn){ this[type]=fn; }, setAttribute(){}, removeAttribute(){}
  }));
  function load(hash='') {
    const sample = {addEventListener(type,fn){this[type]=fn;}};
    const element = () => ({
      addEventListener(){}, querySelectorAll:()=>[],
      replaceWith(el){elements.app=el;}
    });
    const elements = {sample, app:element(), notice:{}, 'role-style':{}};
    const ctx = {
      clearTimeout, setTimeout, AbortController, scrollTo(){}, location:{hash},
      document:{
        querySelector:()=>({querySelectorAll:()=>buttons}),querySelectorAll:()=>buttons,
        getElementById:key=>elements[key], createElement:element, addEventListener(){}
      }
    };
    ctx.window = ctx;
    vm.runInNewContext(source, ctx);
    return {ctx, elements, sample};
  }
  const {ctx,elements,sample}=load();
  buttons[0].click();
  assert.equal((await ctx.Portal.read()).orders.length,0);
  await new Promise(setImmediate);
  assert.match(elements.app.innerHTML, /id="newOrder"/);
  sample.click();
  await new Promise(setImmediate);
  assert.match(elements.app.innerHTML, /data-line="7"/);
  const first=(await ctx.Portal.read()).orders;
  assert.equal(first.length,1);
  assert.equal(new Set(first[0].lines.map(l=>l.id)).size,6);
  const pick={requestId:ctx.Portal.id(),productId:'7',qty:4,reason:'Out of stock',orderId:first[0].id,version:1};
  await ctx.Portal.send('pick',pick);
  await ctx.Portal.send('pick',pick);
  sample.click();
  await new Promise(setImmediate);
  const again=(await ctx.Portal.read()).orders;
  assert.equal(again.length,1);
  assert.equal(again[0].events.length,2);
  assert.equal(again[0].lines.find(l=>l.id==='7').stockShort,2);
  buttons[0].click();
  const changes = await ctx.Portal.send('correct',{requestId:ctx.Portal.id(),staff:'Shift Lead',
    orderId:first[0].id,version:2,items:[{id:'7',qty:4}]});
  assert.equal(changes.lines.find(l=>l.id==='7').stockShort,0);
  const fresh=load();
  buttons[0].click();
  assert.equal((await fresh.ctx.Portal.read()).orders.length,0);
  const direct=load('#driver');
  await new Promise(setImmediate);
  assert.match(direct.elements.app.innerHTML,/data-line="7"/);
  assert.equal((await direct.ctx.Portal.read()).orders[0].lines.length,6);
  const draftMap=direct.ctx.Portal.driverDrafts;
  assert.ok(draftMap);
  buttons[0].click();
  assert.equal(direct.ctx.Portal.driverDrafts,undefined);
  buttons[1].click();
  await new Promise(setImmediate);
  assert.equal(direct.ctx.Portal.driverDrafts,draftMap);
  assert.equal((await direct.ctx.Portal.read()).orders.length,1);
});
