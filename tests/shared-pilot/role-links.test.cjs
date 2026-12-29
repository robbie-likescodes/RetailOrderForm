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
  const call=(r,a='read',p={},key=keys[r])=>JSON.parse(JSON.stringify(staff.staffLink(r,key,a,p)));
  return {clock,staff,office,call};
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
    assert.doesNotMatch(html,/Switch role|Choose your|data-role=|example\.test/);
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
