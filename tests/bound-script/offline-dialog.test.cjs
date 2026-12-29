const vm = require('node:vm');
const test = require('node:test');
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {resolve} = require('node:path');

test('offline dialog opens blank or runs an isolated practice route in memory', async t => {
  const cwd = resolve(__dirname, '../..');
  const html = execFileSync('python3', ['-B', '-c', 'from tools.build_offline_preview import bundle; print(bundle())'],
                           {cwd, encoding:'utf8'});
  assert.doesNotMatch(html, /<iframe|google\.script|\bfetch\(|https?:\/\/|crypto\.|SpreadsheetApp|PropertiesService/i);
  assert.match(html, /TEST ONLY/);
  const source = html.match(/<script>([\s\S]*)<\/script>/)[1];
  const buttons = ['barista','driver','manager'].map(role=>({
    dataset:{role}, addEventListener(type,fn){ this[type]=fn; }, setAttribute(){}, removeAttribute(){}
  }));
  function load(hash='',instant) {
    const sample = {addEventListener(type,fn){this[type]=fn;}};
    const element = () => ({
      addEventListener(){}, querySelectorAll:()=>[],
      querySelector:buttons[0].disabled ? ()=>({addEventListener(){},setAttribute(){},classList:{toggle(){}}}) : undefined,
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
    if (instant) ctx.Date=class extends Date {
      constructor(...args) { super(...(args.length ? args : [instant])); }
    };
    ctx.window = ctx;
    vm.runInNewContext(source, ctx);
    return {ctx, elements, sample, setInstant(value){instant=value;}};
  }
  const {ctx,elements,sample}=load();
  buttons[0].click();
  assert.equal(ctx.Portal.startNewOrder,false);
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

  await t.test('the practice page retains a late basket across role changes until a morning submission',async()=>{
    const demo=load('','2026-03-08T23:00:00Z'); // 3 PM after the spring time change.
    buttons[0].click();
    const portal=demo.ctx.Portal;
    assert.equal((await portal.read()).orderingClosed,true);
    const items=[{id:'7',qty:3}];
    const saved=await portal.send('saveDraft',{requestId:portal.id(),draftVersion:null,items,notes:'Ice'});
    assert.equal(saved.draftSaved,true);
    assert.equal(saved.morningDraft.forDate,'2026-03-09');
    buttons[1].click();
    const driver=await demo.ctx.Portal.read();
    assert.equal('morningDraft' in driver,false);
    assert.equal(driver.orders.length,0);
    demo.setInstant('2026-03-09T14:00:00Z');
    buttons[0].click();
    const morning=await demo.ctx.Portal.read();
    assert.equal(morning.orderingClosed,false);
    assert.equal(morning.orders.length,0);
    assert.deepEqual(morning.morningDraft,saved.morningDraft);
    const order=await demo.ctx.Portal.send('create',{requestId:portal.id(),staff:'Shift Lead',
      items,notes:morning.morningDraft.notes,draftVersion:morning.morningDraft.version});
    assert.equal(order.date,'2026-03-09');
    assert.equal((await demo.ctx.Portal.read()).morningDraft,null);
    assert.equal((await demo.ctx.Portal.read()).orders.length,1);
  });

  await t.test('#new-items demonstrates two arrivals without changing the regular catalog',async()=>{
    const demo=load('#new-items','2026-03-10T05:00:00Z');
    await new Promise(setImmediate);
    const {products,orders}=await demo.ctx.Portal.read();
    assert.equal(orders.length,0);
    assert.deepEqual(Array.from(products.filter(p=>p.newSince),p=>[p.name,p.newSince]),[
      ['Egg Nog','2026-03-09'],['Apple Cobbler Muffin','2026-03-09']
    ]);
    assert.match(demo.elements.app.innerHTML,/New items[\s\S]*Egg Nog[\s\S]*Apple Cobbler Muffin[\s\S]*id="productSearch"/);
    assert.doesNotMatch(demo.elements.app.innerHTML,/Request again/);
    assert.equal((await ctx.Portal.read()).products.some(p=>p.newSince),false);
  });

  await t.test('#request-again opens a new barista draft against only the prior completed delivery',async()=>{
    // UTC is already March 10, but Anchorage is still on March 9 after the DST switch.
    const demo=load('#request-again','2026-03-10T05:00:00Z');
    await new Promise(setImmediate);
    const portal=demo.ctx.Portal;
    assert.equal(portal.startNewOrder,true);
    assert.match(demo.elements.app.innerHTML,/Request again[\s\S]*id="productSearch"/);
    assert.match(demo.elements.app.innerHTML,/Lemon syrup/);
    assert.equal(portal.day(),'2026-03-09');
    const {orders}=await portal.read();
    assert.equal(orders.length,1);
    const prior=orders[0];
    assert.equal(prior.shop,'Lake Otis');
    assert.equal(prior.date,'2026-03-08');
    assert.equal(prior.createdAt,'2026-03-08T14:00:00.000Z');
    assert.equal(prior.completedAt,prior.events.at(-1).at);
    assert.equal(prior.events.at(-1).type,'finish');
    assert.deepEqual(Array.from(prior.lines,l=>[l.id,l.name,l.qty,l.delivered,l.finalShort,l.reason]),[
      ['353','SHOTT: Lemon',1,0,1,'Out of stock'],
      ['195','Silver Sharpie',3,1,2,'Out of stock'],
      ['7','Ice',6,6,0,'']
    ]);
    buttons[1].click();
    buttons[0].click();
    await new Promise(setImmediate);
    assert.equal(demo.ctx.Portal.startNewOrder,false);
    assert.equal((await demo.ctx.Portal.read()).orders.length,1);
    assert.match(demo.elements.app.innerHTML,/id="newOrder"/);
    const blank=load();
    buttons[0].click();
    assert.equal((await blank.ctx.Portal.read()).orders.length,0);
  });
});
