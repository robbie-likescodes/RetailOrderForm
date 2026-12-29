const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {readFileSync} = require('node:fs');
const {resolve} = require('node:path');
const {randomUUID,createHash} = require('node:crypto');
const {gzipSync,gunzipSync} = require('node:zlib');

const read=path=>readFileSync(resolve(__dirname,'../..',path),'utf8');
const blob=b=>({getBytes:()=>Buffer.from(b),getDataAsString:()=>Buffer.from(b).toString()});
const ctx=vm.createContext({Utilities:{
  getUuid:randomUUID, newBlob:blob, gzip:b=>blob(gzipSync(b.getBytes())),
  ungzip:b=>blob(gunzipSync(b.getBytes())),base64Encode:b=>Buffer.from(b).toString('base64'),
  base64Decode:s=>Buffer.from(s,'base64'),base64EncodeWebSafe:b=>Buffer.from(b).toString('base64url'),
  computeDigest:(_,s)=>createHash('sha256').update(s).digest(),
  DigestAlgorithm:{SHA_256:'sha256'},Charset:{UTF_8:'UTF-8'}
}});
for (const file of ['bound-script/Pilot.gs','bound-script/PilotEvents.gs','shared-pilot/StaffOrders.gs'])
  vm.runInContext(read(file),ctx);
const item={id:'7',name:'Ice',category:'Dairy',unit:'bag',pack:'',brand:'',variant:''};
const inactive={...item,id:'380',name:'Egg Nog',active:false,reason:'Seasonal'};
const payload=()=>({requestId:randomUUID(),firstName:'  Éva   Rose ',lastName:' O’Test-Example ',
  signature:[[[1,178],[10,170],[42,18]],[[80,79]]],items:[{id:'7',qty:2}]});
function fixture(){
  const props=new Map();
  const flags={saves:0,now:'2026-12-29T23:59:59Z',fail:false};
  const storage=ctx.pilotStorage_({
    getProperty:k=>props.get(k)??null,getProperties:()=>Object.fromEntries(props),
    setProperties:obj=>{for(const [k,v] of Object.entries(obj))props.set(k,v)},
    setProperty(k,v){
      if(flags.fail)throw Error('write failed');
      flags.saves++;
      props.set(k,v);
    }
  },'test.');
  const load=()=>JSON.parse(JSON.stringify(storage.load()));
  const getCatalog=()=>({products:[item],unavailable:[inactive],staff:[]});
  const call=(role,action,p={})=>JSON.parse(JSON.stringify(ctx.staffOrders_(
    storage,getCatalog,role,action,p,()=>new Date(flags.now))));
  const send=(action,p)=>call('barista',action,p);
  const check=requestId=>send('checkSubmission',{requestId});
  return {flags,load,call,send,check};
}

test('signed orders and corrections publish one signature per revision, visible only in the private store',()=>{
  const {flags,load,call,send,check}=fixture();
  const create=payload(), order=send('create',create);
  assert.equal(order.staff,'Éva Rose O’Test-Example');
  assert.equal(order.events[0].actor,order.staff);
  assert.equal(order.events[0].verifiedActor,'Barista link');
  assert.equal(flags.saves,1);
  assert.deepEqual(load().orderSignatures,[{requestId:create.requestId,orderId:order.id,revision:1,
    firstName:'Éva Rose',lastName:'O’Test-Example',signature:create.signature,at:order.createdAt}]);
  flags.now='2026-12-30T00:01:00Z';
  assert.deepEqual(check(create.requestId),order);
  assert.deepEqual(send('create',create),order);
  const change={...payload(),firstName:'Sample',lastName:'Closer',items:[{id:'7',qty:3}],
    orderId:order.id,version:order.version,signature:[[[10,0],[40,80],[20,70]]]};
  const corrected=send('correct',change);
  assert.equal(corrected.revision,2);
  assert.equal(corrected.staff,order.staff);
  assert.equal(corrected.events[1].actor,'Sample Closer');
  assert.deepEqual(check(change.requestId),corrected);
  assert.deepEqual(send('correct',change),corrected);
  assert.equal(flags.saves,2);
  const barista=send('read'), driver=call('driver','read');
  assert.deepEqual(barista.unavailable,[inactive]);
  assert.deepEqual(barista.staff,[]);
  assert(!('unavailable' in driver));
  const picked=call('driver','pick',{orderId:order.id,version:corrected.version,
    requestId:randomUUID(),productId:'7',qty:3});
  assert.equal(picked.events[2].actor,'Driver link');
  const state=load();
  assert.equal(state.orderSignatures.length,2);
  assert.deepEqual(state.orderSignatures[1],{requestId:change.requestId,orderId:order.id,revision:2,
    firstName:'Sample',lastName:'Closer',signature:change.signature,at:corrected.updatedAt});
  assert.equal(JSON.stringify(state).split(JSON.stringify(create.signature)).length,2);
  for(const result of [order,corrected,barista,driver,picked,check(change.requestId)]) {
    assert.doesNotMatch(JSON.stringify(result),/signature|firstName|lastName/i);
    assert(!JSON.stringify(result).includes(JSON.stringify(create.signature)));
  }
});

test('invalid signer names, invalid signatures, unexpected staff fields and cross-role actions cannot submit',()=>{
  const {flags,send,call,check}=fixture(), p=payload();
  for(const firstName of ['',undefined,'  ','..-','A1','A\nB','<input>','X'.repeat(51),'\u200cX']) {
    assert.throws(()=>send('create',{...p,firstName}),{status:400});
    assert.throws(()=>send('create',{...p,lastName:firstName}),{status:400});
  }
  for(const signature of [undefined,'typed text',[],[[]],[[[1,1]]],[[[0,0],[600,180]]],
    [[[1,1],[2,2],[3,3]],[[100,120]]],[[[0,0],[2,2],[60.1,80]]],
    [[[0,0],[2,2],[601,0]]],[[[0,0],[2,2],[0,181]]],[[[0,0],[2,2],[-1,120]]],
    [[[0,0],[5,5],[11,110,120]]],[[[0,0],[5,5],['10',120]]],Array(25).fill(p.signature[0]),
    [Array.from({length:401},(_,x)=>[x,2])]]) {
    assert.throws(()=>send('create',{...p,signature}),{status:400});
    assert.throws(()=>send('correct',{...p,signature}),{status:400});
  }
  assert.throws(()=>send('create',{...p,staff:'Different Person'}),{status:400});
  assert.throws(()=>send('create',{...p,items:[{id:inactive.id,qty:1}]}),{status:409});
  assert.throws(()=>send('create',{...p,shop:'Other'}),{status:403});
  for (const action of ['create','correct','checkSubmission','saveDraft'])
    assert.throws(()=>call('driver',action,p),{status:403});
  for(const role of ['manager','admin','__proto__','guest'])
    assert.throws(()=>call(role,'read'),{status:403});
  for (const action of ['ack','pick','depart','deliver','finish','availability'])
    assert.throws(()=>send(action,p),{status:403});
  assert.throws(()=>check(p.requestId),{status:404});
  assert.equal(flags.saves,0);
});

test('an anonymous draft needs no signature and a late signed submission leaves no personal fields behind',()=>{
  const {flags,send,check,load}=fixture();
  const initial=send('saveDraft',{requestId:randomUUID(),items:[{id:'7',qty:1}],notes:'Review tomorrow.'});
  assert.equal(initial.morningDraft.items[0].qty,1);
  assert.throws(()=>check(initial.morningDraft.version),{status:409});
  assert.throws(()=>send('saveDraft',{...payload(),draftVersion:initial.morningDraft.version}),{status:400});
  flags.now='2026-12-30T00:00:00Z';
  const late={...payload(),draftVersion:initial.morningDraft.version,date:'2026-12-29'};
  const response=send('create',late);
  assert.equal(response.draftSaved,true);
  assert.equal(response.morningDraft.forDate,'2026-12-30');
  assert.equal(load().orders.length,0);
  assert(!load().orderSignatures);
  assert.doesNotMatch(JSON.stringify(load()),/Éva|O’Test|firstName|lastName|staff/);
  assert(!JSON.stringify(load()).includes(JSON.stringify(late.signature)));
  flags.now='2026-12-30T15:30:00Z';
  assert.deepEqual(check(late.requestId),response);
  assert.deepEqual(send('create',late),response);
  assert.throws(()=>send('create',{...late,lastName:'Someone'}),{status:409});
  assert.equal(flags.saves,2);
  const morning={...payload(),firstName:'Morning',lastName:'Opener',draftVersion:response.morningDraft.version};
  assert.throws(()=>send('create',{...morning,signature:[]}),{status:400});
  assert.equal(load().morningDraft.version,response.morningDraft.version);
  const order=send('create',morning);
  assert.equal(order.staff,'Morning Opener');
  assert.equal(load().orderSignatures.length,1);
  assert.throws(()=>check(late.requestId),{status:409});
  assert.throws(()=>send('create',late),{status:409});
  assert.equal(flags.saves,3);
});

test('lost confirmation, conflicting replays, stale corrections and failed saves cannot split signature and order',()=>{
  const {flags,send,load,check,call}=fixture(), p=payload();
  flags.fail=true;
  assert.throws(()=>send('create',p),/write failed/);
  assert.equal(load().orders.length,0);
  assert.throws(()=>check(p.requestId),{status:404});
  flags.fail=false;
  const order=send('create',p);
  assert.deepEqual(check(p.requestId),order);
  for(const change of [{firstName:'Other'},{signature:[[[4,20],[15,30],[24,25]]]}, {items:[{id:'7',qty:3}]}])
    assert.throws(()=>send('create',{...p,...change}),{status:409});
  assert.throws(()=>send('checkSubmission',p),{status:400});
  const driverRequest=randomUUID();
  call('driver','pick',{requestId:driverRequest,orderId:order.id,version:1,productId:'7',qty:2});
  assert.throws(()=>check(driverRequest),{status:409});
  const change={...payload(),items:[{id:'7',qty:3}],orderId:order.id,version:1};
  assert.throws(()=>send('correct',change),{status:409});
  flags.fail=true;
  assert.throws(()=>send('correct',{...change,version:2}),/write failed/);
  assert.equal(load().orderSignatures.length,1);
  assert.equal(load().orders[0].revision,1);
  assert.throws(()=>check(change.requestId),{status:404});
});

test('a signature on the supported stroke, point and coordinate boundaries submits successfully',()=>{
  const {send}=fixture();
  const signature=[[[0,0],[600,0],[600,180]],...Array.from({length:22},()=>[[20,20]]),
    Array.from({length:375},(_,x)=>[x,2])];
  const order=send('create',{...payload(),signature});
  assert.equal(order.revision,1);
});
