// Run the generated Google project with separate signed-in test identities.
const test = require('node:test');
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {resolve} = require('node:path');
const {randomUUID,createHash} = require('node:crypto');
const {gzipSync,gunzipSync} = require('node:zlib');
const vm = require('node:vm');

function build(options) {
  return JSON.parse(execFileSync('python3',['-B','-c',
    'import sys,json;sys.path.insert(0,"tools");from build_shared_pilot import build;print(json.dumps(build('+options+')))'],
    {cwd:resolve(__dirname,'../..'),encoding:'utf8',maxBuffer:2e6}));
}
const configured = build("admin_domain='example.test'");
const opener = {email:'opener@example.test',name:'Test Opener',roles:['barista']};
const administrator = 'new.user@EXAMPLE.TEST';
const syrup = () => ({requestId:randomUUID(),name:'Winter Pear',category:'Syrups',
  brand:'Test',pack:'750 ml',unit:'bottle'});
const toggle = (p,active) => ({requestId:randomUUID(),id:p.id,version:p.version,
  active,reason:active?'':'Seasonal'});

function fixture(files=configured) {
  const state = {account:'',now:'2026-12-28T15:00:00Z',held:false,afterLock:null,writes:0};
  const store = new Map([['lake.staff.v1',JSON.stringify([opener])]]);
  const props = {
    getProperty:key=>store.get(key) ?? null,
    getProperties:()=>Object.fromEntries(store),
    setProperty(key,value) {
      assert(state.held);
      assert.notEqual(key,'lake.staff.v1');
      state.writes++;
      store.set(key,value);
      return props;
    },
    setProperties(entries,clear) {
      assert(!clear);
      for (const [key,value] of Object.entries(entries)) props.setProperty(key,value);
      return props;
    }
  };
  const blob = b => ({getBytes:()=>Buffer.from(b),getDataAsString:()=>Buffer.from(b).toString()});
  const html = (file,body) => ({file,body,addMetaTag(){return this},setTitle(){return this}});
  const ctx = vm.createContext({
    Date:class extends Date {
      constructor(...args){super(...(args.length ? args : [state.now]));}
      static now(){return Date.parse(state.now);}
    },
    HtmlService:{createHtmlOutputFromFile:file=>html(file,files[file+'.html']),
      createHtmlOutput:body=>html(null,body)},
    Session:{getActiveUser:()=>({getEmail:()=>state.account})},
    PropertiesService:{getScriptProperties:()=>props},
    LockService:{getScriptLock:()=>({
      tryLock(){assert(!state.held);state.held=true;state.afterLock?.();return true},
      releaseLock(){assert(state.held);state.held=false}
    })},
    Utilities:{getUuid:randomUUID,newBlob:blob,gzip:b=>blob(gzipSync(b.getBytes())),
      ungzip:b=>blob(gunzipSync(b.getBytes())),base64Encode:b=>Buffer.from(b).toString('base64'),
      base64Decode:s=>Buffer.from(s,'base64'),base64EncodeWebSafe:b=>Buffer.from(b).toString('base64url'),
      computeDigest:(_,s)=>createHash('sha256').update(s).digest(),
      DigestAlgorithm:{SHA_256:'sha256'},Charset:{UTF_8:'UTF-8'},
      formatDate:(d,timeZone)=>new Intl.DateTimeFormat('sv-SE',{timeZone}).format(d)}
  });
  vm.runInContext(files['Code.gs'],ctx);
  function call(account,fn) {
    state.account=account;
    const result=fn();
    assert(!state.held);
    return JSON.parse(JSON.stringify(result));
  }
  const admin=(action='read',payload={},account=administrator)=>call(account,()=>ctx.sharedAdmin(action,payload));
  const barista=(action='read',payload={})=>call(opener.email,()=>ctx.sharedPilot('barista',action,payload));
  const page=account=>call(account,()=>ctx.doGet({parameter:{view:'admin'}}));
  return {state,ctx,admin,barista,page,call};
}

test('Google Admin has its own domain-restricted entry and no role switcher',()=>{
  const {page,admin,ctx,call}=fixture();
  const manifest=JSON.parse(configured['appsscript.json']);
  assert.deepEqual(manifest.webapp,{executeAs:'USER_ACCESSING',access:'DOMAIN'});
  assert.deepEqual(manifest.oauthScopes,['https://www.googleapis.com/auth/userinfo.email']);
  assert(configured['Admin.html']);
  assert.doesNotMatch(configured['Admin.html'],/data-role="(?:barista|driver|manager)"|id="roleMenu"/i);
  const client=configured['Admin.html'].match(/<script>([\s\S]*)<\/script>/)[1];
  assert.match(client,/sharedAdmin/);
  assert.doesNotThrow(()=>new vm.Script(client));
  assert.doesNotMatch(configured['Pilot.html'],/data-role="admin"/i);
  assert.equal(page(administrator).file,'Admin');
  assert.equal(page('another+admin@example.test').file,'Admin');
  const read=admin();
  assert.equal(read.ok,true,read.error);
  assert(read.data.categories.includes('Syrups'));
  assert(read.data.products.some(p=>p.name==='Egg Nog'));
  assert(!('orders' in read.data));
  assert.equal(call(administrator,()=>ctx.sharedSession()).status,403);
  assert.deepEqual(call(opener.email,()=>ctx.sharedSession()).data.roles,['barista']);
  assert.equal(call(administrator,()=>ctx.sharedPilot('barista','read',{})).status,403);
  assert.equal(call(opener.email,()=>ctx.sharedPilot('admin','add',syrup())).status,403);
  assert.equal(call(opener.email,()=>ctx.sharedPilot('barista','add',syrup())).status,403);
});

test('blank, malformed, similar or unconfigured domains cannot read or save the catalog',()=>{
  function denied(f,email) {
    assert.notEqual(f.page(email).file,'Admin');
    for (const [action,payload] of [['read',{}],['add',syrup()]]) {
      const result=f.admin(action,payload,email);
      assert.equal(result.status,403,email);
      assert.equal(result.ok,false);
      assert(!('data' in result));
    }
    assert.equal(f.state.writes,0);
  }
  const f=fixture();
  for (const email of ['', '@example.test','a@b@example.test','a@sub.example.test',
    'a@example.test.other','a@otherexample.test','a@other.test']) denied(f,email);
  denied(fixture(build('')),administrator);
});

test('a Google account change during a save leaves the catalog untouched',()=>{
  const {state,admin}=fixture();
  const before=admin().data.products.length;
  const writes=state.writes;
  for (const email of ['visitor@other.test','another@example.test']) {
    state.afterLock=()=>{state.account=email};
    assert.equal(admin('add',syrup()).status,403);
    assert.equal(state.writes,writes);
  }
  state.afterLock=null;
  assert.equal(admin().data.products.length,before);
});

test('a seasonal pause preserves an existing draft and lets the opener submit its remaining items',()=>{
  const {state,admin,barista}=fixture();
  state.now='2026-12-29T02:00:00Z';
  const eggNog=admin().data.products.find(p=>p.name==='Egg Nog');
  const ice={id:'7',qty:3};
  const items=[ice,{id:eggNog.id,qty:1}];
  const saved=barista('saveDraft',{requestId:randomUUID(),items,notes:'Freezer'});
  assert.equal(saved.ok,true,saved.error);
  assert.equal(admin('availability',toggle(eggNog,false)).ok,true);
  state.now='2026-12-29T15:00:00Z';
  const {morningDraft,unavailable}=barista().data;
  assert.deepEqual(morningDraft,saved.data.morningDraft);
  assert.equal(unavailable.find(p=>p.id===eggNog.id).reason,'Seasonal');
  const submit=lines=>barista('create',{requestId:randomUUID(),staff:opener.name,
    draftVersion:morningDraft.version,items:lines,notes:morningDraft.notes});
  assert.equal(submit(items).status,409);
  assert.deepEqual(barista().data.morningDraft,morningDraft);
  const order=submit([ice]).data;
  assert.deepEqual(order.lines.map(({id,qty})=>({id,qty})),[ice]);
  assert.equal(order.notes,'Freezer');
  assert.equal(barista().data.morningDraft,null);
});

test('admin additions and seasonal switches reach both the barista catalog and order validation',()=>{
  const {admin,barista,state}=fixture();
  const product=syrup();
  const result=admin('add',product);
  assert.equal(result.ok,true,result.error);
  const id=result.data.changedId;
  assert(id);
  assert.equal(admin('add',product).data.changedId,id);
  const view=()=>barista().data;
  const active=()=>view().products.find(p=>p.id===id);
  const order=()=>barista('create',{staff:opener.name,requestId:randomUUID(),items:[{id,qty:2}]});
  assert.equal(active().newSince,'2026-12-28');
  const initial=order().data;
  assert.equal(initial.lines[0].id,id);
  const added=result.data.products.find(p=>p.id===id);
  const paused=admin('availability',toggle(added,false),'other@example.test');
  assert.equal(paused.ok,true,paused.error);
  assert.equal(active(),undefined);
  assert.equal(view().unavailable.find(p=>p.id===id).reason,'Seasonal');
  const duplicate=admin('add',{...syrup(),name:'winterpear'});
  assert.equal(duplicate.status,409);
  assert.equal(duplicate.matchId,id);
  assert.equal(order().status,409);
  assert.equal(barista('saveDraft',{requestId:randomUUID(),items:[{id,qty:1}]}).status,409);
  assert.deepEqual(view().orders,[initial]);
  state.now='2027-01-08T15:00:00Z';
  const inactive=paused.data.products.find(p=>p.id===id);
  assert.equal(admin('availability',toggle(inactive,true)).ok,true);
  assert.equal(active().newSince,'2027-01-08');
  assert(!view().unavailable.some(p=>p.id===id));
  assert.equal(order().data.lines[0].id,id);
  state.now='2027-01-15T08:59:59Z';
  assert.equal(active().newSince,'2027-01-08');
  state.now='2027-01-15T09:00:00Z';
  assert(!active().newSince);
  assert.equal(view().products.filter(p=>p.id===id).length,1);
});
