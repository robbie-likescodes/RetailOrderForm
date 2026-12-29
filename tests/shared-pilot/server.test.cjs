const test = require('node:test');
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {resolve} = require('node:path');
const vm = require('node:vm');
const {randomUUID,createHash} = require('node:crypto');
const {gzipSync,gunzipSync} = require('node:zlib');
const cwd = resolve(__dirname,'../..');
const files = JSON.parse(execFileSync('python3',['-B','-c',
  'import sys,json;sys.path.insert(0,"tools");from build_shared_pilot import build;print(json.dumps(build()))'],
  {cwd,encoding:'utf8'}));
const roster = [
  {email:'barista@example.test',name:'Test Barista',roles:['barista']},
  {email:'driver@example.test',name:'Test Driver',roles:['driver']},
  {email:'manager@example.test',name:'Test Manager',roles:['manager']},
  {email:'self@example.test',name:'Self Tester',roles:['barista','driver','manager']}
];
function fixture(){
  const privateState = new Map([['lake.staff.v1',JSON.stringify(roster)],['unrelated','keep']]);
  const flags = {account:roster[0].email,lock:true,held:false,read:0,writes:0,fail:false,afterLock:null};
  flags.now='2026-12-28T15:00:00Z';
  const props = {
    getProperty(k){if(k.startsWith('lake.shared.'))flags.read++;return privateState.get(k)??null},
    getProperties(){flags.read++;return Object.fromEntries(privateState)},
    setProperty(k,v){assert(flags.held);assert(k.startsWith('lake.shared.'));flags.writes++;privateState.set(k,v)},
    setProperties(obj,clear){assert(flags.held);assert.equal(clear,false);for(const [k,v] of Object.entries(obj)){
      assert(k.startsWith('lake.shared.'));flags.writes++;assert(v.length<=8000);privateState.set(k,v);
      if(flags.fail)throw Error('private');
    }}
  };
  const blob=b=>({getBytes:()=>Buffer.from(b),getDataAsString:()=>Buffer.from(b).toString()});
  const ctx=vm.createContext({
    Date:class extends Date {
      constructor(...args) { super(...(args.length ? args : [flags.now])); }
      static now() { return Date.parse(flags.now); }
    },
    Session:{getActiveUser:()=>({getEmail:()=>flags.account})},
    PropertiesService:{getScriptProperties:()=>props},
    LockService:{getScriptLock:()=>({tryLock(){if(!flags.lock)return false;assert(!flags.held);flags.held=true;
      flags.afterLock?.();return true},releaseLock(){assert(flags.held);flags.held=false}})},
    Utilities:{getUuid:randomUUID,newBlob:blob,gzip:b=>blob(gzipSync(b.getBytes())),ungzip:b=>blob(gunzipSync(b.getBytes())),
      base64Encode:b=>Buffer.from(b).toString('base64'),base64Decode:s=>Buffer.from(s,'base64'),
      base64EncodeWebSafe:b=>Buffer.from(b).toString('base64url'),computeDigest:(_,s)=>createHash('sha256').update(s).digest(),
      DigestAlgorithm:{SHA_256:'sha256'},Charset:{UTF_8:'UTF-8'}}
  });
  vm.runInContext(files['Code.gs'],ctx);
  function call(person,role,action='read',payload={}){
    flags.account=person;return JSON.parse(JSON.stringify(ctx.sharedPilot(role,action,payload)));
  }
  const as=(i,role,action,payload)=>call(roster[i].email,role,action,payload);
  return {privateState,flags,ctx,call,as};
}
const create=(staff='Test Barista')=>({requestId:randomUUID(),staff,date:'2026-12-28',
  items:['18','140','295','7','8','425'].map(id=>({id,qty:id==='7'?6:2}))});
test('Anchorage new orders stay open through 2:59:59 PM, then save for the next calendar day',()=>{
  for(const [day,offset,nextDay] of [
    ['2026-12-31','-09:00','2027-01-01'],['2026-06-28','-08:00','2026-06-29'],
    ['2026-03-07','-09:00','2026-03-08'],['2026-10-31','-08:00','2026-11-01']
  ]){
    const {flags,as}=fixture();
    let draftVersion=null;
    for(const time of ['06:59:59','07:00:00','09:00:00','14:59:59','15:00:00','23:59:59']){
      flags.now=day+'T'+time+offset;
      const view=as(0,'barista').data;
      assert.equal(view.orderDate,day);
      assert.equal(view.orderingClosed,time>='15:00:00');
      const payload={...create(),date:day,draftVersion};
      const result=as(0,'barista','create',payload);
      assert.equal(result.ok,true,flags.now);
      if(time<'15:00:00'){
        assert.equal(result.data.date,day);
        assert.equal(result.data.createdAt,new Date(flags.now).toISOString());
      } else {
        assert.equal(result.data.draftSaved,true);
        assert.equal(result.data.morningDraft.forDate,nextDay);
        draftVersion=payload.requestId;
        assert.equal(result.data.morningDraft.version,draftVersion);
      }
    }
    assert.equal(as(2,'manager').data.orders.length,4);
    flags.now=nextDay+'T00:00:00'+offset;
    const morning=as(0,'barista').data;
    assert.equal(morning.orderingClosed,false);
    assert.equal(morning.orderDate,nextDay);
    assert.equal(morning.morningDraft.version,draftVersion);
    assert.equal(morning.orders.length,4);
  }
});
test('waiting for the lock cannot bypass the cutoff, but retries and corrections remain available',()=>{
  const {flags,as}=fixture();
  const request=create();
  flags.now='2026-12-28T23:59:59Z';
  const saved=as(0,'barista','create',request).data;
  const late=create();
  flags.afterLock=()=>{flags.now='2026-12-29T00:00:00Z'};
  const draft=as(0,'barista','create',late).data;
  assert.equal(draft.draftSaved,true);
  const writes=flags.writes;
  assert.deepEqual(as(0,'barista','create',late).data,draft);
  assert.equal(as(0,'barista','create',request).data.id,saved.id);
  assert.equal(as(0,'barista','create',{...request,notes:'different'}).status,409);
  assert.equal(flags.writes,writes);
  const updated=as(0,'barista','correct',{requestId:randomUUID(),orderId:saved.id,version:saved.version,
    staff:request.staff,items:[{id:'7',qty:3}]});
  assert.equal(updated.data.date,saved.date);
  assert.equal(updated.data.lines.find(l=>l.id==='7').qty,3);
  assert.equal(as(1,'driver').data.orders.length,1);
  assert.deepEqual(as(0,'barista').data.morningDraft,draft.morningDraft);
});
test('a different barista can review and submit the draft once, with no access for other roles',()=>{
  const {flags,as}=fixture();
  flags.now='2026-12-29T03:30:00Z';
  const {date,...late}=create();
  late.notes='Keep ice frozen';
  const saved=as(0,'barista','create',late).data;
  const draft=saved.morningDraft;
  assert.equal(draft.version,late.requestId);
  assert.equal(draft.notes,late.notes);
  assert.equal(draft.items.find(p=>p.id==='7').name,'Ice');
  assert.deepEqual(draft.items.map(({id,qty})=>({id,qty})),late.items);
  assert.deepEqual(Object.keys(draft).sort(),['forDate','items','notes','version']);
  for (const [i,role] of [[1,'driver'],[2,'manager'],[3,'driver'],[3,'manager']]) {
    const data=as(i,role).data;
    assert.equal('morningDraft' in data,false);
    assert.deepEqual(data.orders,[]);
    assert.equal(as(i,role,'saveDraft',late).status,403);
  }
  flags.now='2026-12-29T15:00:00Z';
  assert.deepEqual(as(0,'barista','create',late).data,saved);
  assert.equal(as(3,'barista','create',{...late,staff:'Self Tester'}).status,409);
  const start=as(3,'barista').data;
  assert.deepEqual(start.morningDraft,draft);
  assert.deepEqual(start.orders,[]);
  const update={requestId:randomUUID(),draftVersion:draft.version,notes:'Recounted',items:[{id:'7',qty:4}]};
  assert.equal(as(3,'barista','saveDraft',update).data.morningDraft.forDate,'2026-12-29');
  assert.equal(as(0,'barista','saveDraft',update).status,409);
  assert.equal(as(0,'barista','saveDraft',{...update,requestId:randomUUID(),items:[]}).status,409);
  assert.equal(as(0,'barista','create',late).status,409);
  const submit={...update,requestId:randomUUID(),staff:'Self Tester'};
  assert.equal(as(3,'barista','create',submit).status,409);
  submit.draftVersion=update.requestId;
  assert.equal(as(3,'barista','create',{...submit,draftVersion:null}).status,409);
  assert.equal(as(3,'barista','create',{...submit,staff:'Test Barista'}).status,403);
  flags.fail=true;
  assert.equal(as(3,'barista','create',submit).status,500);
  assert.equal(as(0,'barista').data.morningDraft.version,update.requestId);
  assert.equal(as(1,'driver').data.orders.length,0);
  flags.fail=false;
  const order=as(3,'barista','create',submit).data;
  assert.equal(order.staff,'Self Tester');
  assert.equal(order.date,'2026-12-29');
  assert.equal(order.lines[0].qty,4);
  assert.equal(as(3,'barista','create',submit).data.id,order.id);
  assert.equal(as(0,'barista').data.morningDraft,null);
  assert.equal(as(0,'barista','create',late).status,409);
  assert.equal(as(3,'barista','saveDraft',update).status,409);
  assert.equal(as(3,'barista','create',{...submit,requestId:randomUUID()}).status,409);
  assert.equal(as(1,'driver').data.orders.length,1);
});
test('standalone project has only basic Google identity scope and excludes spreadsheet/email connections',()=>{
  const manifest=JSON.parse(files['appsscript.json']);
  assert.deepEqual(manifest.oauthScopes,['https://www.googleapis.com/auth/userinfo.email']);
  assert.deepEqual(manifest.webapp,{executeAs:'USER_ACCESSING',access:'ANYONE'});
  assert.doesNotMatch(files['Code.gs'],/SpreadsheetApp|DriveApp|UrlFetchApp|GmailApp|MailApp|function doPost/);
  assert.doesNotMatch(files['Pilot.html'],/https?:\/\/|<script src=|\bfetch\(/i);
  assert.match(files['Pilot.html'],/TEST ONLY/);
});
test('unknown, blank, revoked, wrong-role and malformed account configuration fail closed',()=>{
  const {ctx,call,as,flags,privateState}=fixture();
  for(const email of ['','unapproved@example.test']){
    flags.account=email;assert.equal(ctx.sharedSession().status,403);assert.equal(call(email,'barista','create',create()).status,403);
  }
  for(const [i,role] of [[0,'driver'],[1,'barista'],[2,'driver'],[0,'__proto__']])
    assert.equal(as(i,role).status,403);
  assert.equal(flags.read,0);assert.equal(flags.writes,0);
  flags.account=roster[0].email;
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.sharedSession().data.roles)),['barista']);
  assert.equal(ctx.sharedSession().data.key.length,43);
  assert(!JSON.stringify(ctx.sharedSession()).includes('@'));
  const key=ctx.sharedSession().data.key;
  flags.account=roster[3].email;
  assert.notEqual(ctx.sharedSession().data.key,key);
  assert.equal(ctx.sharedSession().data.roles.length,3);
  privateState.set('lake.staff.v1',JSON.stringify([...roster,roster[0]]));
  assert.equal(ctx.sharedSession().status,403);
  privateState.set('lake.staff.v1','not json');
  assert.equal(ctx.sharedSession().status,500);
  privateState.set('lake.staff.v1','[]');
  assert.equal(as(0,'barista','create',create()).status,403);
});
test('identity revocation while waiting for global lock cannot access or change test orders',()=>{
  const {as,flags,privateState}=fixture();
  flags.afterLock=()=>privateState.set('lake.staff.v1','[]');
  assert.equal(as(0,'barista','create',create()).status,403);
  assert.equal(flags.held,false);assert.equal(flags.read,0);assert.equal(flags.writes,0);
});
test('three independent roles see the same order, shop access, checks, retry and verified audit actors',()=>{
  const {as,flags,privateState}=fixture();
  assert.equal(as(0,'barista','create',{...create(),staff:'Other user'}).status,403);
  assert.equal(as(0,'barista','create',{...create(),shop:'Other shop'}).status,403);
  assert.equal(as(0,'barista','create',{...create(),items:[{id:'outside-catalog',qty:1}]}).status,409);
  assert.deepEqual(as(0,'barista').data.shops,['Lake Otis']);
  assert.equal(as(0,'barista').data.products.length,7);
  assert.deepEqual(as(0,'barista').data.staff,['Test Barista']);
  assert.deepEqual(as(1,'driver').data.staff,[]);
  const payload=create();
  const r=as(0,'barista','create',payload);assert(r.ok,JSON.stringify(r));
  let order=r.data;assert.equal(order.lines.length,6);
  assert.equal(as(0,'barista','create',payload).data.id,order.id);
  assert.equal(as(3,'barista','create',{...payload,staff:'Self Tester'}).status,409);
  assert.equal(as(1,'driver').data.orders[0].id,order.id);
  assert.equal(as(2,'manager').data.orders.length,1);
  const transition=(i,role,action,fields={})=>{
    const result=as(i,role,action,{requestId:randomUUID(),orderId:order.id,version:order.version,...fields});
    assert(result.ok,JSON.stringify(result));order=result.data;return order;
  };
  const pick={requestId:randomUUID(),orderId:order.id,version:order.version,productId:'7',qty:4,reason:'Out of stock'};
  flags.fail=true;assert.equal(as(1,'driver','pick',pick).status,500);
  assert.equal(as(2,'manager').data.orders[0].version,order.version);
  flags.fail=false;order=as(1,'driver','pick',pick).data;
  assert.equal(as(1,'driver','pick',pick).data.version,order.version);
  assert.equal(as(1,'driver','pick',{...pick,requestId:randomUUID()}).status,409);
  assert.equal(order.lines.find(l=>l.id==='7').stockShort,2);
  transition(0,'barista','correct',{staff:'Test Barista',items:[{id:'7',qty:4}]});
  assert.equal(order.lines.find(l=>l.id==='7').stockShort,0);
  transition(1,'driver','ack');
  for(const l of order.lines.filter(l=>l.id!=='7'))transition(1,'driver','pick',{productId:l.id,qty:l.qty});
  transition(1,'driver','depart');
  assert.equal(as(0,'barista','correct',{requestId:randomUUID(),orderId:order.id,version:order.version,
    staff:'Test Barista',items:[{id:'406',qty:1}]}).status,409);
  transition(0,'barista','correct',{staff:'Test Barista',items:[{id:'406',qty:1}],lateConfirmed:true});
  assert.equal(order.lines.find(l=>l.id==='406').lateQty,1);
  transition(1,'driver','ack');
  for(const l of order.lines)transition(1,'driver','deliver',{productId:l.id,qty:l.picked||0});
  transition(1,'driver','finish');
  const reviewed=as(2,'manager').data.orders[0];
  assert(reviewed.completedAt);
  assert.equal(reviewed.lines.find(l=>l.id==='406').stockShort,0);
  assert.equal(reviewed.lines.find(l=>l.id==='406').finalShort,1);
  assert.equal(reviewed.lines.find(l=>l.id==='7').finalShort,0);
  assert(reviewed.events.every(e=>e.actor===e.verifiedActor));
  assert(reviewed.events.some(e=>e.actor==='Test Driver'));
  assert(reviewed.events.some(e=>e.actor==='Test Barista'));
  assert.equal(as(2,'manager','finish',{requestId:randomUUID(),orderId:order.id,version:order.version}).status,403);
  assert.equal(privateState.get('unrelated'),'keep');
  assert(!JSON.stringify(reviewed).includes('@'));
  assert.equal(flags.held,false);
});
