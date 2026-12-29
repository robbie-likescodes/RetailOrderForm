const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {readFileSync} = require('node:fs');
const {resolve} = require('node:path');
const root = resolve(__dirname,'../..');
const script = readFileSync(root+'/barista/app.js','utf8');
// Test the actual render and interaction functions in a minimal DOM fixture.
// This is not a browser/layout test and does not alter the bundled application.
const instrumented = script.replace('  run(open);', `  globalThis.ui = {open,start,edit,review,count,change,filter,browse,setBrowseMode,saved,retryScreen,validation,submit,refresh,home,confirmAction,
    state:()=>({view,category,search,filters,draft,receipt,pending,stale:[...stale]}), setPending:p=>pending=p};
  run(open);`);
assert.notEqual(instrumented,script);
const product=(id,name,category,unit,variant)=>({id,name,category,unit,pack:'',brand:'',variant});
const catalog = [
  product('7','Ice','Cold storage','bag',''),
  product('406','Monin Glass: White Peach','Syrups','1 Liter','White Peach'),
  product('295','Monin Glass: Apple','Syrups','1 Liter','Apple'),
  product('999','Extra Long Product Name Requiring Multiple Lines and No Overlap','Syrups','Case of 24','Extra Long Flavor or Variety Needing a Dropdown')
];
const person='Test Barista';
const makeOrder = (overrides={})=>({
  id:'LO-TEST-EXAMPLE',shop:'Lake Otis',staff:person,date:'2026-12-28',notes:'',createdAt:'2026-12-28T18:00:00Z',
  revision:1,version:1,ackRevision:1,departedAt:null,completedAt:null,
  lines:[{...catalog[0],qty:6,original:6,picked:null,delivered:null}],
  events:[{type:'create',revision:1,actor:person,at:'2026-12-28T18:00:00Z',changes:[{name:'Ice',to:6}]}],...overrides
});
function node() {
  const classes=new Set();
  return {innerHTML:'',textContent:'',value:'',hidden:false,disabled:false,dataset:{},style:{},validity:{badInput:false},
    classList:{add:x=>classes.add(x),remove:x=>classes.delete(x),toggle:(x,on)=>on?classes.add(x):classes.delete(x)},
    focus(){this.focused=true},setAttribute(k,v){this[k]=v},removeAttribute(k){delete this[k]},
    setCustomValidity(s){this.invalid=s},addEventListener(){},scrollIntoView(){},matches(){return false}};
}
async function fixture({orders=[],staff=[person],send}={}) {
  const container=node(), parts=new Map(), storage=new Map(), calls=[], messages=[];
  const doc={activeElement:null,createElement:()=>node(),addEventListener(){}};
  container.querySelector = k => {
    if (k === 'input[type=number]:invalid') return null;
    if (!parts.has(k)) parts.set(k,node());
    return parts.get(k);
  };
  container.querySelectorAll=()=>[];
  let data={shop:'Lake Otis',shops:['Lake Otis'],products:catalog,staff,orders};
  const localStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)};
  const escape = v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const ctx=vm.createContext({document:doc,localStorage,Date,Intl,scrollTo(){},
    Portal:{el:container,esc:escape,time:()=> 'Dec 28, 9:00 AM',day:()=> '2026-12-28',id:()=> 'unique-test-retry',
      read: async()=>JSON.parse(JSON.stringify(data)),
      send:async(a,p)=>{calls.push(JSON.parse(JSON.stringify({a,p})));if(send)return send(a,p,calls);return makeOrder()},
      toast:s=>messages.push(s)},confirm:()=>true});
  ctx.window=ctx;
  vm.runInContext(instrumented,ctx);
  await new Promise(setImmediate);
  const article=id=>{
    const item=node(), descendants=new Map();
    item.dataset.product=id;
    item.querySelector=k=>{if(!descendants.has(k))descendants.set(k,node());return descendants.get(k)};
    item.contains=()=>false;item.closest=()=>null;item.remove=()=>{item.removed=true};
    return item;
  };
  return {ui:ctx.ui,container,parts,storage,calls,messages,article,setData:d=>data=d};
}
test('barista landing, empty correction and signed-in new order have simple navigation',async()=>{
  const {ui,container}=await fixture();
  assert.match(container.innerHTML,/Create New Order/);
  assert.match(container.innerHTML,/Create Order Corrections/);
  await ui.open('correct');assert.match(container.innerHTML,/No order to correct/);
  await ui.open('new');
  assert.equal(ui.state().draft.staff,person);
  assert.match(container.innerHTML,/Add notes \(optional\)/);
  assert.doesNotMatch(container.innerHTML,/id="staff"/);
  assert.match(container.innerHTML,/id="productSearch"/);
  assert.match(container.innerHTML,/data-op="in-order"/);
  assert.match(container.innerHTML,/id="reviewBtn"/);
  assert.equal(ui.validation(),'Select at least one product.');
});
test('multiple approved staff still require staff selection',async()=>{
  const {ui,container}=await fixture({staff:[person,'Shift Lead']});
  await ui.open('new');
  assert.match(container.innerHTML,/id="staff" required/);
  assert.equal(ui.validation(),'Select a staff member.');
});
test('quantity stepper keeps the same input mounted, validates decimals and tracks basket',async()=>{
  const {ui,container,article,storage,parts}=await fixture();
  await ui.open('new');
  const ice=article('7'), input=ice.querySelector('input');
  ui.change(ice,'2',true);
  assert.equal(ui.state().draft.qty['7'],2);
  assert.equal(input.value,2);
  assert.equal(ice.innerHTML,''); // no destructive replacement during normal taps
  ui.change(ice,'3',true);
  assert.strictEqual(ice.querySelector('input'),input);
  assert.equal(input.value,3);
  ui.change(ice,'2.5');
  assert.match(input.invalid,/whole count/);
  assert.equal(ui.state().draft.qty['7'],3);
  ui.change(ice,'4');
  assert.equal(input.invalid,'');
  assert.equal(ui.state().draft.qty['7'],4);
  assert.equal(parts.get('#basketBadge').textContent,'1');
  ui.setBrowseMode(true);
  assert.equal(ui.state().category,'_basket');
  assert.match(parts.get('#list').innerHTML,/data-product="7"/);
  assert.doesNotMatch(parts.get('#list').innerHTML,/data-product="406"/);
  ui.review();assert.match(container.innerHTML,/Items in your order/);
  assert.match(container.innerHTML,/id="editBtn"/);
  assert.match(container.innerHTML,/value="4"/);
  assert.doesNotMatch(container.innerHTML,/data-quick/);
  assert.equal(ui.validation(),'');
  assert([...storage.keys()].some(k=>k.endsWith('.draft')));
});
test('home remembers draft and resumes exact quantities; correction previews only changed lines',async()=>{
  const {ui,container,article}=await fixture();
  await ui.open('new');ui.change(article('7'),'6',true);
  await ui.open('home');assert.match(container.innerHTML,/Continue your saved draft/);
  await ui.open('new');assert.match(container.innerHTML,/Resume order\?/);
  assert.equal(ui.state().draft.qty['7'],6);
  const prior=makeOrder({lines:[{...catalog[0],qty:6,picked:4,delivered:null},{...catalog[1],qty:3,picked:null,delivered:null}]});
  const f=await fixture({orders:[prior]});
  await f.ui.open('correct');
  assert.equal(f.ui.state().category,'_basket');
  f.ui.change(f.article('7'),'4',true);
  f.ui.review();
  assert.match(f.container.innerHTML,/Changed products/);
  assert.match(f.container.innerHTML,/data-product="7"/);
  assert.doesNotMatch(f.container.innerHTML,/data-product="406"/);
  assert.match(f.container.innerHTML,/6 → <strong>4<\/strong>/);
});
test('removal is explicit, undo preserves original, and late confirmation blocks submission',async()=>{
  const o=makeOrder({departedAt:'2026-12-28T18:00:00Z'});
  const {ui,article,container,parts}=await fixture({orders:[o]});
  await ui.open('correct');
  const ice=article('7');
  ui.change(ice,'0');
  assert.equal(ui.state().draft.qty['7'],6);
  assert.match(ice.querySelector('input').invalid,/Remove/);
  ui.change(ice,0,true);
  assert.equal(ui.state().draft.qty['7'],0);
  assert.match(ice.innerHTML,/Undo removal/);
  ui.change(ice,6,true);
  assert.equal(ui.state().draft.qty['7'],6);
  ui.change(ice,4,true);ui.review();
  assert.match(container.innerHTML,/id="lateConfirmed"/);
  assert.match(container.innerHTML,/ba-after-warning/);
  const checkbox=parts.get('#lateConfirmed')||container.querySelector('#lateConfirmed');
  checkbox.checked=false;assert.equal(ui.validation(),'Confirm the late change before saving.');
  checkbox.checked=true;assert.equal(ui.validation(),'');
});
test('submission recovery retries precisely the same request and presents a receipt',async()=>{
  const {ui,container,article,calls,storage}=await fixture({send:(_a,_p,c)=>{
    if(c.length===1)throw Error('connection lost');
    return makeOrder();
  }});
  await ui.open('new');ui.change(article('7'),'6',true);ui.review();
  await ui.submit();assert.match(container.innerHTML,/Confirmation pending/);
  assert.match(container.innerHTML,/id="retryBtn"/);
  assert([...storage.keys()].some(k=>k.endsWith('.pending')));
  await ui.submit();assert.deepEqual(calls[0],calls[1]);
  assert.match(container.innerHTML,/Order saved/);
  assert.match(container.innerHTML,/Order history/);
  assert(![...storage.keys()].some(k=>k.endsWith('.pending')));
});
test('completed deliveries display status and history with no correction action',async()=>{
  const {ui,container}=await fixture({orders:[makeOrder({completedAt:'2026-12-28T18:00:00Z'})]});
  await ui.open('correct');
  assert.match(container.innerHTML,/Delivery closed/);
  assert.match(container.innerHTML,/Order history/);
  assert.doesNotMatch(container.innerHTML,/id="correctOrder"/);
});
