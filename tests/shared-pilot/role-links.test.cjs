const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {execFileSync} = require('node:child_process');
const {resolve} = require('node:path');
const {randomBytes,randomUUID,createHash} = require('node:crypto');
const {gzipSync,gunzipSync} = require('node:zlib');
const keys={barista:randomBytes(32).toString('base64url'),driver:randomBytes(32).toString('base64url')};
const files=JSON.parse(execFileSync('python3',['-B','-c',
  'import sys,json;sys.path.insert(0,"tools");from build_role_links import build_roles;print(json.dumps(build_roles("example.test","owner@example.test",json.load(sys.stdin))))'],
  {input:JSON.stringify(keys),cwd:resolve(__dirname,'../..'),encoding:'utf8',maxBuffer:3000000}));

function project(){
  const roster=[{email:'mgr@example.test',name:'Test Reviewer',roles:['manager']},
    {email:'shop@example.test',name:'Test Shop',roles:['barista']}];
  const store=new Map([['lake.staff.v1',JSON.stringify(roster)]]);
  const clock={now:'2026-12-29T15:15:00Z',email:'owner@example.test',held:false};
  const props={getProperty:k=>store.get(k)??null,getProperties:()=>Object.fromEntries(store),
    setProperty:(k,v)=>{assert(clock.held); store.set(k,v)},
    setProperties:o=>Object.entries(o).forEach(([k,v])=>props.setProperty(k,v))};
  const blob=b=>({getBytes:()=>Buffer.from(b),getDataAsString:()=>Buffer.from(b).toString()});
  const page=html=>({html,getContent(){return this.html},setContent(t){this.html=t;return this},
    addMetaTag(){return this},setTitle(){return this}});
  const script=name=>{
    const context=vm.createContext({
      Date:class extends Date {constructor(...args){super(...(args.length?args:[clock.now]))}},
      PropertiesService:{getScriptProperties:()=>props},
      LockService:{getScriptLock:()=>({tryLock(){assert(!clock.held);clock.held=true;return true},releaseLock(){clock.held=false}})},
      HtmlService:{createHtmlOutput:page,createHtmlOutputFromFile:f=>page(files[name][f+'.html'])},
      Utilities:{getUuid:randomUUID,newBlob:blob,gzip:b=>blob(gzipSync(b.getBytes())),
        ungzip:b=>blob(gunzipSync(b.getBytes())),base64Encode:b=>Buffer.from(b).toString('base64'),
        base64Decode:s=>Buffer.from(s,'base64'),base64EncodeWebSafe:b=>Buffer.from(b).toString('base64url'),
        computeDigest:(_,s)=>createHash('sha256').update(s).digest(),
        DigestAlgorithm:{SHA_256:'sha256'},Charset:{UTF_8:'UTF-8'}},
      Session:name==='office'?{getActiveUser:()=>({getEmail:()=>clock.email})}:undefined
    });
    vm.runInContext(files[name]['Code.gs'],context);
    return context;
  };
  const staff=script('staff'),office=script('office');
  const call=(r,a='read',p={},key=keys[r],shop=r==='barista'?'Lake Otis':'')=>
    JSON.parse(JSON.stringify(staff.staffLink(r,key,a,p,shop)));
  const at=(shop,a='read',p={})=>call('barista',a,p,keys.barista,shop);
  return {clock,staff,office,call,at,store};
}
test('build deploys only role-specific RPCs and pages, with no raw links or account data in the shell',()=>{
  const {staff,office,clock}=project();
  assert.equal(JSON.parse(files.office['appsscript.json']).webapp.access,'DOMAIN');
  assert.equal(JSON.parse(files.staff['appsscript.json']).webapp.access,'ANYONE_ANONYMOUS');
  for(const token of Object.values(keys))assert(!JSON.stringify(files).includes(token));
  assert.doesNotMatch(files.staff['Code.gs'],/Session\.|SpreadsheetApp|MailApp|UrlFetchApp|example\.test/);
  for(const method of ['managerOrders','sharedAdmin','sharedPilot','sharedSession'])assert.equal(staff[method],undefined);
  for(const method of ['staffLink','sharedPilot','sharedSession'])assert.equal(office[method],undefined);
  for(const [ctx,view] of [[staff,'driver'],[staff,'barista'],[office,'manager']]){
    const html=ctx.doGet({parameter:{view}}).html;
    assert(!html.includes('__PILOT_VIEW__'));
    assert(html.includes('const role="'+view+'"'));
    assert.doesNotMatch(html,/Switch role|Choose your role|data-role=|example\.test/);
    assert.doesNotThrow(()=>new vm.Script(html.match(/<script>([\s\S]*)<\/script>/)[1]));
  }
  for (const [ctx,view] of [[staff,'manager'],[staff,'admin'],[office,'barista'],[office,'driver'],[office,'']])
    assert.doesNotMatch(ctx.doGet({parameter:{view}}).html,/<script>/);
  clock.email='notapproved@example.test';
  assert.doesNotMatch(office.doGet({parameter:{view:'manager'}}).html,/<script>/);
});
test('only the right link can read or act on its own role, and only managers can read signatures',()=>{
  const {clock,call,office}=project();
  for (const [role,key] of [['barista',keys.driver],['driver',keys.barista],['manager',keys.driver],['admin',keys.barista],['barista',''],['driver','x'.repeat(43)]])
    assert.equal(call(role,'read',{},key).status,403);
  assert.equal(call('driver','create',{requestId:randomUUID()}).status,403);
  assert.equal(call('barista','pick',{requestId:randomUUID()}).status,403);
  assert.equal(call('driver','saveDraft',{requestId:randomUUID()}).status,403);
  assert.equal(call('barista','checkSubmission',{requestId:randomUUID()}).status,404);
  const add=office.sharedAdmin('add',{requestId:randomUUID(),name:'Sample Pear',unit:'bottle',category:'Syrups'});
  assert.equal(add.ok,true,add.error);
  const id=add.data.changedId;
  assert(call('barista').data.products.some(p=>p.id===id));
  const order={requestId:randomUUID(),firstName:'Example',lastName:'Opener',items:[{id,qty:3}]};
  assert.equal(call('barista','create',order).status,400);
  order.signature=[[[1,0],[90,34],[150,91]]];
  const result=call('barista','create',order);
  assert.equal(result.ok,true,result.error);
  assert.equal(call('driver').data.orders[0].id,result.data.id);
  assert.doesNotMatch(JSON.stringify(call('barista')),/signature|firstName|lastName/i);
  assert.doesNotMatch(JSON.stringify(call('driver')),/signature|firstName|lastName/i);
  for(const email of ['','shop@example.test','mgr@else.test','mgr@example.test.invalid']){
    clock.email=email;
    assert.equal(office.managerOrders().status,403);
  }
  for(const email of ['owner@example.test','mgr@example.test']){
    clock.email=email;
    const manager=office.managerOrders();
    assert.equal(manager.ok,true,manager.error);
    const signed=manager.data.orders[0].signatures[0];
    assert.equal(signed.lastName,'Opener');
    assert.equal(JSON.stringify(signed.signature),JSON.stringify(order.signature));
    assert(!('requestId' in signed));
  }
  clock.now='2026-12-30T00:00:00Z';
  const draft=call('barista','saveDraft',{requestId:randomUUID(),items:[{id,qty:4}],notes:'Check stock'});
  assert.equal(draft.data.draftSaved,true);
  assert.equal(office.managerOrders().data.orders.length,1);
  assert(!('morningDraft' in office.managerOrders().data));
});

const shops=['Boniface','Camelot','Huffman','Lake Otis','Muldoon'];
const signed=(qty=1)=>({requestId:randomUUID(),firstName:'Test',lastName:'Opener',
  signature:[[[0,0],[3,22],[48,65]]],items:[{id:'7',qty}]});

test('a store must be selected explicitly and a payload cannot substitute another store',()=>{
  const {staff,call,at,store}=project();
  const original=[...store];
  assert.equal(staff.staffLink('barista',keys.barista,'read',{}).status,403);
  for(const shop of ['',null,{},['Muldoon'],' Lake Otis','lake otis','Other','__proto__']){
    assert.equal(at(shop).status,403);
    assert.equal(at(shop,'create',{...signed(),shop:'Lake Otis'}).status,403);
  }
  assert.equal(at('Boniface','read',{shop:'Camelot'}).status,403);
  assert.equal(at('Huffman','create',{...signed(),shop:'Lake Otis'}).status,403);
  assert.equal(at('Huffman','saveDraft',{requestId:randomUUID(),shop:'Lake Otis',items:[]}).status,403);
  assert.equal(call('driver','read',{},keys.driver,'Camelot').status,403);
  assert.equal(staff.staffLink('driver',keys.driver,'read',{}).ok,true);
  assert.deepEqual([...store],original);
});

test('the five stores share catalog changes but never orders, corrections or receipts',()=>{
  const {clock,store,at,office,call}=project();
  const added=office.sharedAdmin('add',{requestId:randomUUID(),name:'Test Mango',category:'Syrups',unit:'bottle'});
  assert(added.ok,added.error);
  const requestId=randomUUID();
  const orders=shops.map((shop,i)=>{
    clock.now=new Date(Date.parse(clock.now)+1000).toISOString();
    const first=at(shop).data;
    assert.equal(first.shop,shop);
    assert.deepEqual(first.shops,[shop]);
    assert.deepEqual(first.orders,[]);
    assert(first.products.some(p=>p.id===added.data.changedId));
    assert.equal(at(shop,'checkSubmission',{requestId}).status,404);
    const p={...signed(i+1),requestId,lastName:shop};
    const saved=at(shop,'create',p);
    assert(saved.ok,saved.error);
    assert.equal(saved.data.shop,shop);
    assert.deepEqual(at(shop,'create',p).data,saved.data);
    return saved.data;
  });
  assert(store.has('lake.shared.v1.head'));
  assert.match(orders[3].id,/^LO-[0-9A-F]{8}-[0-9A-F]{4}$/);
  assert(orders.every(o=>!o.id.includes('TEST')));
  assert.deepEqual(Array.from(added.data.shops),shops);
  assert.equal(new Set(orders.map(o=>o.id)).size,5);
  for (const [i,shop] of shops.entries()){
    assert.deepEqual(at(shop).data.orders,[orders[i]]);
    assert.deepEqual(at(shop,'checkSubmission',{requestId}).data,orders[i]);
  }
  const correct={...signed(12),version:1,orderId:orders[0].id};
  assert.equal(at('Huffman','correct',correct).status,404);
  const revision=at('Boniface','correct',correct).data;
  assert.equal(revision.revision,2);
  assert.equal(at('Huffman','checkSubmission',{requestId:correct.requestId}).status,404);
  assert.deepEqual(at('Huffman').data.orders,[orders[2]]);
  const driver=call('driver').data;
  assert.deepEqual(driver.orders.map(o=>o.shop),[...shops].reverse());
  assert.doesNotMatch(JSON.stringify(driver),/signature|receipts|morningDraft/i);
  const manager=JSON.parse(JSON.stringify(office.managerOrders().data));
  assert.deepEqual(manager.shops,shops);
  assert(!manager.shop);
  assert.deepEqual(manager.orders.map(o=>o.id),driver.orders.map(o=>o.id));
  for(const o of manager.orders) {
    assert.equal(o.signatures[0].lastName,o.shop);
    assert.equal(o.signatures.length,o.shop==='Boniface'?2:1);
  }
});

test('driver updates follow the saved order across stores and reject conflicting destinations',()=>{
  const {call,at,office}=project();
  const a=at('Camelot','create',signed()).data;
  const b=at('Muldoon','create',signed()).data;
  const pick={orderId:b.id,version:1,productId:'7',qty:1,requestId:randomUUID()};
  assert.equal(call('driver','pick',{...pick,shop:'Camelot'}).status,400);
  assert.equal(call('driver','pick',{...pick,orderId:'missing'}).status,404);
  const result=call('driver','pick',pick);
  assert(result.ok,result.error);
  assert.deepEqual(call('driver','pick',pick),result);
  assert.equal(call('driver','pick',{...pick,requestId:randomUUID()}).status,409);
  for(const [action,version,fields] of [['depart',2,{}],['deliver',3,{productId:'7',qty:1}],['finish',4,{}]]){
    const saved=call('driver',action,{orderId:b.id,version,requestId:randomUUID(),...fields});
    assert(saved.ok,saved.error);
    assert.equal(saved.data.shop,'Muldoon');
  }
  assert(at('Muldoon').data.orders[0].completedAt);
  assert(office.managerOrders().data.orders.find(o=>o.id===b.id).completedAt);
  assert.deepEqual(at('Camelot').data.orders,[a]);
  assert.deepEqual(at('Lake Otis').data.orders,[]);
});

test('after-hours drafts and morning submission are independent at each store',()=>{
  const {clock,at,call,office}=project();
  clock.now='2026-12-30T00:01:00Z';
  const drafts=shops.map((shop,i)=>{
    const draft=at(shop,'saveDraft',{requestId:randomUUID(),items:[{id:'7',qty:i+2}],notes:shop});
    assert(draft.ok,draft.error);
    return draft.data.morningDraft;
  });
  assert.deepEqual(call('driver').data.orders,[]);
  assert.equal(office.managerOrders().data.orders.length,0);
  clock.now='2026-12-30T15:00:00Z';
  const p=signed(2);
  assert.equal(at(shops[0],'create',{...p,draftVersion:drafts[1].version}).status,409);
  assert(at(shops[0],'create',{...p,draftVersion:drafts[0].version}).ok);
  for(const [i,shop] of shops.entries())
    assert.deepEqual(at(shop).data.morningDraft,i?drafts[i]:null);
  assert.deepEqual(call('driver').data.orders.map(o=>o.shop),[shops[0]]);
});

test('storage pressure preserves the previous snapshots across all five stores',()=>{
  const {store,at}=project();
  const previous=at('Lake Otis','create',signed()).data;
  store.set('lake.shared.v1.other','a'.repeat(384000));
  const before=[...store];
  assert.equal(at('Boniface','create',signed()).status,507);
  assert.equal(at('Lake Otis','create',signed()).status,507);
  assert.deepEqual([...store],before);
  assert.deepEqual(at('Lake Otis').data.orders,[previous]);
  assert.deepEqual(at('Boniface').data.orders,[]);
});

test('Barista starts on a fresh picker, makes one request per choice and rejects a mismatched store',async()=>{
  const {staff,office}=project();
  const html=staff.doGet({parameter:{view:'barista'}}).html;
  assert.doesNotMatch(office.doGet({parameter:{view:'manager'}}).html,/showStores\(|\.staffLink\(/);
  const source=html.match(/<script>([\s\S]*)<\/script>/)[1];
  const list=[], calls=[], message={removeAttribute(){},setAttribute(){}};
  const app={querySelector:selector=>selector==='.store-list'?{append:b=>list.push(b)}:message,
             querySelectorAll:()=>list};
  const run={withFailureHandler(){return this},withSuccessHandler(done){this.done=done;return this},
    staffLink(...args){calls.push(args)}};
  const document={
    getElementById:id=>id==='app'?app:{},
    createElement:()=>({append(text){this.label=text},setAttribute(){},removeAttribute(){},focus(){}})
  };
  const context={window:{scrollTo(){}},document,clearTimeout,setTimeout,
    google:{script:{run,url:{getLocation:fn=>fn({hash:keys.barista})}}}};
  vm.runInNewContext(source,context);
  assert.match(app.innerHTML,/Select your store/);
  assert.deepEqual(list.map(b=>b.label),shops);
  assert(!context.window.Portal);
  assert.equal(calls.length,0);
  const loading=list[0].onclick();
  await list[1].onclick();
  assert.equal(calls.length,1);
  assert.equal(calls[0][4],'Boniface');
  run.done({ok:true,data:{shop:'Lake Otis'}});
  await loading;
  assert.match(message.textContent,/confirm this store/);
  assert(list.every(b=>!b.disabled));
  assert(!context.window.Portal);
  const retry=list[2].onclick();
  await Promise.resolve();
  assert.equal(calls[1][4],'Huffman');
  run.done({ok:false,error:'Try again'});
  await retry;
  assert.equal(message.textContent,'Try again');
  assert(list.every(b=>!b.disabled));
});

test('all four deployed headers omit trial labels and both shells format earlier order numbers',()=>{
  const {staff,office}=project();
  for (const [server,view] of [[staff,'driver'],[staff,'barista'],[office,'manager'],[office,'admin']]) {
    const html=server.doGet({parameter:{view}}).html;
    const header=html.match(/<header[\s\S]*?<\/header>/)[0];
    assert.doesNotMatch(header.replace(/<[^>]*>/g,' '),/\b(test|pilot|practice)\b|Lake Otis/i);
    assert.doesNotMatch(header,/<svg/i);
    assert.doesNotMatch(html.split('<body>')[1].split('<script>')[0],/Test only|retail pilot|Lake Otis|Opening Lake/i);
    if(view==='admin') continue;
    const label=vm.runInNewContext(html.match(/orderLabel:(id=>[^\n]+),/)[1]);
    assert.equal(label('LO-TEST-CA77518A-3F21'),'LO-CA77518A-3F21');
    assert.equal(label('MULDOON-62E220FF-ABE3'),'MULDOON-62E220FF-ABE3');
  }
});
test('Admin store assignments and Barista visibility agree through catalog changes and submissions',()=>{
  const {staff,office,at}=project();
  // Simulate a supplier product carried by only one location.
  for (const ctx of [staff,office])
    vm.runInContext("SHARED_TEST_PRODUCTS_.find(p=>p.id==='7').shops=['Camelot']",ctx);
  const admin=office.sharedAdmin('read',{}).data;
  assert.deepEqual(Array.from(admin.shops),shops);
  assert.deepEqual(Array.from(admin.products.find(p=>p.id==='7').shops),['Camelot']);
  const present=(shop,key)=>at(shop).data[key].some(p=>p.id==='7');
  assert(present('Camelot','products'));
  assert(!present('Huffman','products'));
  assert.equal(at('Huffman','create',signed()).ok,false);
  assert.equal(at('Camelot','create',signed()).ok,true);
  const pause=office.sharedAdmin('availability',{requestId:randomUUID(),id:'7',version:'base',active:false,reason:'Seasonal'});
  assert(pause.ok,pause.error);
  assert.deepEqual(Array.from(pause.data.products.find(p=>p.id==='7').shops),['Camelot']);
  assert(present('Camelot','unavailable'));
  assert(!present('Huffman','unavailable'));
  assert(!present('Camelot','products'));
});

test('Admin order desk is limited to order reviewers even when the catalog is accessible',()=>{
  const {staff,office,clock}=project();
  const ui=()=>office.doGet({parameter:{view:'admin'}}).html;
  assert.equal(staff.adminOrders,undefined);
  assert.doesNotMatch(files.staff['Code.gs'],/OFFICE_ITEM_HINTS_|adminOrders/);
  assert.doesNotMatch(files.office['Pilot.html'],/QuickLists|SalesFiles/);
  for(const email of ['owner@example.test','mgr@example.test']){
    clock.email=email;
    assert.match(ui(),/data-desk="on"/);
    assert.doesNotThrow(()=>new vm.Script(ui().match(/<script>([\s\S]*)<\/script>/)[1]));
    assert.equal(office.adminOrders().ok,true);
  }
  for (const email of ['shop@example.test','new@example.test','somebody@else.test','']){
    clock.email=email;
    if(email.endsWith('@example.test')){
      assert.equal(office.sharedAdmin('read',{}).ok,true);
      assert.match(ui(),/data-desk="off"/);
    }
    assert.equal(office.adminOrders().status,403);
  }
});

test('order desk projects the latest delivery, omits private fields and never writes storage',()=>{
  const {office,at,call,store}=project();
  const shop='Camelot';
  const a=at(shop,'create',{...signed(4),notes:'Not for export'}).data;
  assert.equal(office.adminOrders().data.orders[0].lines[0].delivered,null);
  const change=at(shop,'correct',{...signed(2),orderId:a.id,version:1});
  assert(change.ok,change.error);
  const l=change.data.lines[0];
  // A verified full path is only a hint for the identical product snapshot.
  vm.runInContext("OFFICE_ITEM_HINTS_['7']="+JSON.stringify([l.name,l.unit,l.pack,l.brand,'Office:Ice']),office);
  let version=2;
  for (const [action,fields] of [['ack',{}],['pick',{productId:'7',qty:0,reason:'Out of stock'}],
    ['depart',{}],['deliver',{productId:'7',qty:0}],['finish',{}]]) {
    const r=call('driver',action,{orderId:a.id,version:version++,requestId:randomUUID(),...fields});
    assert(r.ok,r.error);
  }
  const before=[...store];
  const result=office.adminOrders();
  assert(result.ok,result.error);
  const [o]=result.data.orders;
  assert.equal(o.id,a.id);
  assert.equal(o.revision,2);
  assert(o.completedAt);
  assert.equal(o.lines[0].qty,2);
  assert.equal(o.lines[0].delivered,0);
  assert.equal(o.lines[0].reason,'Out of stock');
  assert.equal(o.lines[0].itemHint,'Office:Ice');
  assert.doesNotMatch(JSON.stringify(result),/signature|staff|Opener|Not for export|requestId|events|email|receipt|notes|actor/i);
  vm.runInContext("OFFICE_ITEM_HINTS_['7'][1]='different unit'",office);
  assert.equal(office.adminOrders().data.orders[0].lines[0].itemHint,'');
  assert.deepEqual([...store],before);
});

test('QuickBooks export guide and single-item lookup are confined to Admin',()=>{
  const {office}=project();
  const page=office.doGet({parameter:{view:'admin'}}).html;
  assert.match(page,/id="nameGuide"/);
  assert.match(page,/Lists to IIF Files/);
  assert.match(page,/Item Name\/Number/);
  assert.match(page,/Bakery:Muffins:Blueberry/);
  assert.match(page,/data-guide="names"/);
  assert.match(page,/data-guide="item"/);
  const ids=Array.from(page.matchAll(/\sid="([\w-]+)"/g),m=>m[1]);
  assert.equal(ids.filter(id=>id==='nameGuide').length,1);
  for(const html of [files.office['Pilot.html'],files.staff['Pilot.html']])
    assert.doesNotMatch(html,/nameGuide|extendItems|addNames|lookupNames/);
});
