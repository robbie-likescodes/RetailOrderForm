const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {randomUUID} = require('node:crypto');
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
  const classes=new Set(),handlers=new Map();
  return {innerHTML:'',textContent:'',value:'',hidden:false,disabled:false,dataset:{},style:{},validity:{badInput:false},
    classList:{add:x=>classes.add(x),remove:x=>classes.delete(x),toggle:(x,on)=>on?classes.add(x):classes.delete(x)},
    focus(){this.focused=true},setAttribute(k,v){this[k]=v},removeAttribute(k){delete this[k]},
    setCustomValidity(s){this.invalid=s},
    addEventListener(type,handler){if(!handlers.has(type)) handlers.set(type,[]); handlers.get(type).push(handler)},
    removeEventListener(type,handler){handlers.set(type,(handlers.get(type)||[]).filter(h=>h!==handler))},
    listenerCount(){return [...handlers.values()].flat().length},
    async emit(type,target){for(const handler of handlers.get(type)||[])await handler({target,preventDefault(){}})},
    closest(){return null},getBoundingClientRect(){return {top:0,bottom:0,height:0}},
    scrollIntoView(){},matches(){return false}};
}
async function fixture({orders=[],staff=[person],products=catalog,send,officeRequests,server={},timers,requireSignature=false,
  changeStore,storage=new Map(),
  clock=()=> '2026-12-28T15:00:00Z'}={}) {
  const container=node(), parts=new Map(), calls=[], messages=[];
  if (requireSignature) {
    let html='';
    Object.defineProperty(container,'innerHTML',{get:()=>html,set:v=>{
      html=v;
      for (const id of ['firstName','lastName','signature','clearSignature','signHint']) parts.delete('#'+id);
    }});
  }
  const doc={...node(),activeElement:null,createElement:()=>node()};
  container.querySelector = k => {
    if (k === 'input[type=number]:invalid') return null;
    if (!parts.has(k)) {
      const part=node();
      if(k.startsWith('#'))part.id=k.slice(1);
      if(k==='#signature') {
        part.getBoundingClientRect=()=>({left:15,top:22,width:300,height:90});
        part.setPointerCapture=id=>{part.captured=id};
        part.getContext=()=>({setTransform(){},clearRect(){},beginPath(){},moveTo(){},lineTo(){},stroke(){}});
      }
      parts.set(k,part);
    }
    return parts.get(k);
  };
  container.querySelectorAll=()=>[];
  let data={shop:'Lake Otis',shops:['Lake Otis'],products,staff,orders,...server};
  const localStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)};
  const escape = v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const ctx=vm.createContext({document:doc,localStorage,Intl,scrollY:0,
    Date:class extends Date { constructor(...args) { super(...(args.length ? args : [clock()])); } },
    scrollTo(x,y){ctx.scrollY=typeof x==='object'?x.top:y},
    requestAnimationFrame(fn){fn();return 1},cancelAnimationFrame(){},
    matchMedia:()=>({matches:true}),setTimeout,clearTimeout,...timers,
    Portal:{el:container,changeStore,officeRequests,requireSignature,esc:escape,time:()=> 'Dec 28, 9:00 AM',day:()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Anchorage'}).format(new Date(clock())),
      id:randomUUID,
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
  async function field(id,value,type='input') {
    const target=container.querySelector('#'+id);
    target.value=value;
    await container.emit(type,target);
  }
  async function click(op,extra={}) {
    const trigger=node();
    trigger.dataset.op=op;
    Object.assign(trigger.dataset,extra);
    trigger.closest=selector=>selector==='[data-op]'?trigger:null;
    await container.emit('click',trigger);
    await new Promise(setImmediate);
  }
  function listed() {
    return Array.from(parts.get('#list').innerHTML.matchAll(/data-product="([^"]+)"/g),m=>m[1]);
  }
  return {ui:ctx.ui,container,doc,parts,storage,calls,messages,article,field,click,listed,
    scroll:y=>ctx.scrollTo(0,y),position:()=>ctx.scrollY,setData:d=>data={...data,...d}};

}
test('barista landing, empty correction and signed-in new order have simple navigation',async()=>{
  const {ui,container}=await fixture();
  assert.doesNotMatch(container.innerHTML,/Change store/);
  assert.match(container.innerHTML,/New order/);
  assert.match(container.innerHTML,/Edit last order/);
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
  await ui.open('home');assert.match(container.innerHTML,/Resume draft/);
  assert.match(container.innerHTML,/1 item · Unsent/);
  assert.match(container.innerHTML,/Start fresh instead/);
  await ui.open('new');assert.equal(ui.state().view,'edit');
  assert.equal(ui.state().category,'_basket');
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
test('catalog search puts exact names first and treats 16 oz and 16oz alike',async()=>{
  const f=await fixture({products:[
    product('23','Pumpkin Spice','Syrups','1 Liter','Pumpkin Spice'),
    product('24','16oz. Hot Cups','Cups','unit',''),
    product('25','16 oz Cold Cups','Cups','unit',''),
    product('26','12 oz Cold Cups','Cups','unit',''),
    ...catalog
  ]});
  await f.ui.open('new');
  await f.field('productSearch','ice');
  assert.equal(f.listed()[0],'7','Ice should appear ahead of Pumpkin Spice');
  for(const q of ['16 oz','16oz']) {
    await f.field('productSearch',q);
    assert.deepEqual(f.listed().sort(),['24','25']);
  }
});
test('basket search stays in the order and returning restores catalog search, category, page and scroll',async()=>{
  const products=Array.from({length:48},(_,i)=>product('s'+i,'Seasonal syrup '+i,'Syrups','1 Liter',''));
  const f=await fixture({products:[...catalog,...products]});
  await f.ui.open('new');
  f.ui.change(f.article('7'),6,true);
  await f.field('category','Syrups','change');
  await f.field('productSearch','seasonal');
  const first=f.listed();
  assert(first.length);
  await f.click('next');
  const second=f.listed();
  assert(second.length);assert.notDeepEqual(second,first);
  f.scroll(580);
  await f.click('in-order');
  assert.deepEqual(f.listed(),['7']);
  await f.field('productSearch','apple');
  assert.deepEqual(f.listed(),[],'no unselected apple syrup should appear in the basket');
  await f.field('productSearch','ice');
  assert.deepEqual(f.listed(),['7']);
  f.scroll(110);
  await f.click('all-products');
  assert.equal(f.parts.get('#category').value,'Syrups');
  assert.equal(f.parts.get('#productSearch').value,'seasonal');
  assert.deepEqual(f.listed(),second);
  assert.equal(f.position(),580);
});
test('correction review keeps the same row while stepping through its original quantity',async()=>{
  const f=await fixture({orders:[makeOrder()]});
  await f.ui.open('correct');
  f.ui.change(f.article('7'),7,true);
  f.ui.review();
  const ice=f.article('7'),field=ice.querySelector('input');
  f.ui.change(ice,6,true);
  assert(!ice.removed,'reaching the original amount must not remove the focused control');
  assert.equal(ice.innerHTML,'','the stepper should remain mounted');
  assert.equal(field.value,6);
  assert(f.ui.validation(),'unmodified quantities cannot be sent as a correction');
  f.ui.change(ice,5,true);
  assert.equal(field.value,5);
  assert.equal(f.ui.validation(),'');
  await f.ui.submit();
  assert.deepEqual(f.calls[0].p.items,[{id:'7',qty:5}]);
});
test('a correction opened from a receipt never silently switches to another order',async()=>{
  const original=makeOrder(),latest=makeOrder({id:'LO-TEST-NEWER'});
  const f=await fixture({orders:[original]});
  await f.ui.open('status');
  assert.match(f.container.innerHTML,/LO-TEST-EXAMPLE/);
  f.setData({orders:[latest,original]});
  await f.click('correct');
  assert.notEqual(f.ui.state().draft?.order?.id,latest.id);
  assert.equal(f.calls.length,0);
  assert.match([f.container.innerHTML,...f.messages].join(' '),/newer order|latest order|another order|new order|different order/i);
});
test('delivery status distinguishes what the driver picked from what arrived',async()=>{
  const order=makeOrder({lines:[{...catalog[0],qty:6,original:6,picked:4,delivered:3,reason:'Out of stock'}],
    departedAt:'2026-12-28T19:00:00Z',completedAt:'2026-12-28T20:00:00Z'});
  const f=await fixture({orders:[order]});
  await f.ui.open('status');
  const text=f.container.innerHTML.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ');
  assert.match(text,/Ice/);
  assert.match(text,/\bpicked\b/i);
  assert.match(text,/\bdelivered\b/i);
  assert.match(text,/\b4\b/);assert.match(text,/\b3\b/);
  assert.doesNotMatch(f.container.innerHTML,/id="correctOrder"/);
});
test('after a lost response and a stale correction retry, the next submission uses the updated version',async()=>{
  const order=makeOrder(),latest=makeOrder({version:2,lines:[{...order.lines[0],picked:4}]});
  const f=await fixture({orders:[order],send:(_a,_p,calls)=>{
    if(calls.length===1)throw Error('connection lost');
    if(calls.length===2)throw Object.assign(Error('The order has changed.'),{status:409});
    return makeOrder({version:3,revision:2});
  }});
  await f.ui.open('correct');
  f.ui.change(f.article('7'),4,true);
  f.ui.review();await f.ui.submit();
  assert.match(f.container.innerHTML,/id="retryBtn"/);
  f.setData({orders:[latest]});
  await f.click('retry');
  assert.deepEqual(f.calls[1],f.calls[0]);
  assert(![...f.storage.keys()].some(k=>k.endsWith('.pending')));
  assert.equal(f.ui.state().draft.order.version,2);
  assert.equal(f.ui.state().draft.qty['7'],4);
  await f.click('review');await f.click('submit');
  assert.equal(f.calls.length,3);
  assert.equal(f.calls[2].p.version,2);
  assert.notEqual(f.calls[2].p.requestId,f.calls[0].p.requestId);
  assert.deepEqual(f.calls[2].p.items,[{id:'7',qty:4}]);
});

// Exercise the rendered first page with the same approved rows as the offline pilot.
const pilotCatalog = require('../../pilot/catalog.json');
const shopProducts = pilotCatalog.products.filter(p=>p.active &&
  pilotCatalog.categories.includes(p.category) && (p.shops || pilotCatalog.shops).includes('Lake Otis'));
async function shopSearch(products=shopProducts) {
  const f=await fixture({products});
  await f.ui.open('new');
  return async query=>{
    await f.field('productSearch',query);
    return f.listed();
  };
}
test('office supplies can be found by common names without mixing up marker colors',async()=>{
  const find=await shopSearch();
  assert.equal((await find('scissors'))[0],'439');
  for (const q of ['pen','pens']) assert.deepEqual(await find(q),['193']);
  for (const text of ['sharpies','permanent markers']) {
    const ids=await find(text);
    assert(ids.includes('195') && ids.includes('196'),text);
  }
  assert.deepEqual(await find('silver sharpies'),['195']);
  assert.deepEqual(await find('black sharpies'),['196']);
});
test('plain printer paper ranks ahead of receipt supplies and rolls stay identifiable',async()=>{
  const find=await shopSearch();
  assert.equal((await find('printer paper'))[0],'468');
  assert.equal((await find('copy paper'))[0],'468');
  assert((await find('receipt printer paper')).includes('197'));
  assert((await find('terminal receipt paper')).includes('198'));
});
test('brand-specific gingerbread searches distinguish Monin from SHOTT',async()=>{
  const find=await shopSearch();
  assert.deepEqual(await find('Monin gingerbread'),['469']);
  assert.deepEqual(await find('SHOTT gingerbread'),['349']);
});
test('everyday ordering terms surface the corresponding product on the first page',async()=>{
  const find=await shopSearch();
  for (const [text,id] of [
    ['K cups','471'], ['apple cobbler muffins','470'], ['9 inch colossal straws','68'],
    ['Spic and Span','204'], ['Hawaiian salted caramel','262'], ['8-12 cup coffee filters','222'],
    ['eggnog','380'], ['skim milk','2'], ['dog bones','167'], ['drink trays','219'],
    ['shot glasses','170'], ['large zip top bags','230']
  ]) {
    const ids=await find(text);
    assert(ids.includes(id),`${text} should find #${id}, got [${ids}]`);
  }
});
test('aliases only search the products supplied for the shop and omit held items',async()=>{
  const find=await shopSearch(shopProducts.filter(p=>['195','219','349'].includes(p.id)));
  assert.deepEqual(await find('sharpies'),['195']);
  assert.deepEqual(await find('drink trays'),['219']);
  assert.deepEqual(await find('gingerbread'),['349']);
  for (const text of ['black sharpies','copy paper','Monin gingerbread','450','467']) {
    assert.deepEqual(await find(text),[],text);
  }
  for (const id of ['450','467']) assert(!shopProducts.some(p=>p.id===id),`held product #${id}`);
});

const officeRequests=require('../../pilot/office-requests.json');
test('office requests append to editable notes and never count as product lines',async()=>{
  const f=await fixture({products:shopProducts,officeRequests});
  await f.ui.open('new');
  await f.field('orderNotes','Keep frozen');
  await f.field('productSearch','gift cards');
  assert.deepEqual(f.listed(),[]);
  assert.match(f.parts.get('#list').innerHTML,/Ask the office/);
  await f.field('topic0','10');
  await f.click('office-note',{topic:'0'});
  assert.equal(f.ui.state().draft.notes,'Keep frozen\nOffice review requested • Gift cards × 10');
  assert.match(f.ui.validation(),/at least one product/);
  assert.match(f.parts.get('#list').innerHTML,/Remove note for Gift cards/);
  await f.click('office-note',{topic:'0'});
  assert.equal(f.ui.state().draft.notes,'Keep frozen');
  await f.click('office-note',{topic:'0'});
  f.ui.change(f.article('468'),1,true);
  f.ui.review(); await f.ui.submit();
  assert.deepEqual(f.calls[0].p.items,[{id:'468',qty:1}]);
  assert.match(f.calls[0].p.notes,/Gift cards × 10/);
});
test('note suggestions respect context, input limits and existing text',async()=>{
  const f=await fixture({orders:[makeOrder()],officeRequests,products:shopProducts});
  await f.ui.open('new');
  for (const topic of officeRequests) {
    await f.field('productSearch',topic.name);
    assert.match(f.parts.get('#list').innerHTML,/Ask the office/,topic.name);
    assert(!f.listed().some(id=>Number(id)>=450 && Number(id)<=467 || Number(id)>471));
  }
  await f.field('productSearch','gift cards');
  await f.field('topic0','-4');
  await f.click('office-note',{topic:'0'});
  assert.equal(f.ui.state().draft.notes,'');
  await f.field('orderNotes','a'.repeat(395));
  await f.field('topic0','2');
  await f.click('office-note',{topic:'0'});
  assert.equal(f.ui.state().draft.notes,'a'.repeat(395));
  await f.click('in-order');
  await f.field('productSearch','gift cards');
  assert.doesNotMatch(f.parts.get('#list').innerHTML,/Ask the office/);
  await f.ui.open('correct');
  await f.field('productSearch','gift cards');
  assert.doesNotMatch(f.parts.get('#list').innerHTML,/Ask the office/);
});
test('each approved product can be found and selected using its name',async()=>{
  const f=await fixture({products:shopProducts});
  await f.ui.open('new');
  for(const product of shopProducts) {
    await f.field('productSearch',product.name);
    assert.equal(f.listed()[0],product.id,product.name);
    f.ui.change(f.article(product.id),1,true);
    assert.equal(f.ui.state().draft.qty[product.id],1);
    f.ui.change(f.article(product.id),0,true);
  }
});

test('new orders keep the 7 AM reminder and accept submissions through 2:59:59 PM Anchorage time',async()=>{
  for (const clock of ['2026-12-28T15:59:59Z','2026-12-28T16:00:00Z','2026-12-28T18:00:00Z',
    '2026-12-28T23:59:59Z','2026-07-01T22:59:59Z']) {
    const f=await fixture({clock:()=>clock});
    await f.ui.open('new');
    assert.match(f.container.innerHTML,/Same day delivery/);
    assert.match(f.container.innerHTML,/Orders must be in by 7 AM\./);
    assert.doesNotMatch(f.container.innerHTML,/type="date"|orderDate|Requested day|9 AM|closed for today/);
    f.ui.change(f.article('7'),2,true);
    await f.click('review');
    assert.match(f.container.innerHTML,/Submit order/);
    assert.doesNotMatch(f.container.innerHTML,/9 AM|closed for today/);
    await f.click('submit');
    assert.equal(f.calls[0].a,'create');
    assert.equal(f.calls[0].p.date,clock.slice(0,10));
  }
});
function draftResponse({requestId,items,notes},forDate='2026-12-29') {
  return {draftSaved:true,morningDraft:{version:requestId,forDate,notes,
    items:items.map(line=>({...catalog.find(p=>p.id===line.id),...line}))}};
}
function draftTimers() {
  const tasks=new Map();
  let id=0;
  return {
    timers:{setTimeout(fn,ms){tasks.set(++id,{fn,ms});return id},clearTimeout(key){tasks.delete(key)}},
    async pauseTyping() {
      for(const [key,{fn,ms}] of [...tasks]) if(ms<=1000 && tasks.delete(key)) fn();
      await new Promise(setImmediate);
    }
  };
}
test('after-hours autosave combines rapid edits and serializes changes during a slow save',async()=>{
  const {timers,pauseTyping}=draftTimers();
  let finish;
  const slow=new Promise(resolve=>{finish=resolve});
  const f=await fixture({timers,clock:()=> '2026-12-29T02:00:00Z',send:async(_,p,calls)=>{
    if(calls.length===1) await slow;
    return draftResponse(p);
  }});
  await f.click('new');
  f.ui.change(f.article('7'),1,true);
  f.ui.change(f.article('7'),3,true);
  await f.field('orderNotes','First');
  assert.equal(f.calls.length,0);
  await pauseTyping();
  assert.deepEqual(f.calls.map(c=>c.a),['saveDraft']);
  assert.deepEqual(f.calls[0].p.items,[{id:'7',qty:3}]);
  assert.equal(f.calls[0].p.notes,'First');
  f.ui.change(f.article('7'),5,true);
  await f.field('orderNotes','Updated');
  await pauseTyping();
  assert.equal(f.calls.length,1);
  finish();
  await new Promise(setImmediate);
  assert.deepEqual(f.calls.map(c=>c.a),['saveDraft','saveDraft']);
  assert.equal(f.calls[1].p.draftVersion,f.calls[0].p.requestId);
  assert.deepEqual(f.calls[1].p.items,[{id:'7',qty:5}]);
  assert.equal(f.calls[1].p.notes,'Updated');
  assert.equal(f.ui.state().draft.draftVersion,f.calls[1].p.requestId);
});
test('a stale saved copy on the closing phone cannot replace or resurrect a shared draft',async()=>{
  let now='2026-12-29T02:00:00Z';
  const {timers,pauseTyping}=draftTimers();
  const f=await fixture({timers,clock:()=>now,send:(_,p)=>draftResponse(p)});
  await f.click('new');
  f.ui.change(f.article('7'),3,true);
  await pauseTyping();
  assert.equal(f.calls.length,1);
  assert([...f.storage.keys()].some(k=>k.endsWith('.draft')));
  now='2026-12-29T15:00:00Z';
  const {morningDraft}=draftResponse({requestId:'other-device-draft',items:[{id:'7',qty:8}],notes:'Updated overnight'});
  f.setData({morningDraft});
  await f.ui.open('new');
  assert.equal(f.ui.state().draft.qty['7'],8);
  assert.equal(f.ui.state().draft.notes,'Updated overnight');
  f.setData({morningDraft:null});
  await f.ui.open('new');
  assert.equal(Object.keys(f.ui.state().draft.qty).length,0);
  assert.equal(f.ui.state().draft.notes,'');
  assert.equal(f.calls.length,1);
});
test('a review left open at 3 PM saves a morning draft and corrections still work',async()=>{
  let now='2026-12-28T23:59:59Z';
  const f=await fixture({orders:[makeOrder()],clock:()=>now,
    send:(action,p)=>action==='saveDraft'?draftResponse(p):makeOrder()});
  await f.ui.open('new');
  f.ui.change(f.article('7'),2,true);
  await f.click('review');
  assert.match(f.container.innerHTML,/Submit order/);
  now='2026-12-29T00:00:00Z';
  await f.click('submit');
  if (f.container.innerHTML.includes('data-op="save-morning"')) await f.click('save-morning');
  assert.deepEqual(f.calls.map(c=>c.a),['saveDraft']);
  assert.deepEqual(f.calls[0].p.items,[{id:'7',qty:2}]);
  assert.doesNotMatch(f.container.innerHTML,/9 AM|Submit order/);
  await f.ui.open('correct');
  f.ui.change(f.article('7'),5,true);
  await f.click('review');
  await f.click('submit');
  assert.deepEqual(f.calls.map(c=>c.a),['saveDraft','correct']);
  assert(!('date' in f.calls[1].p));
});
test('a receipt left open past 3 PM never puts a submitted order back into drafts',async()=>{
  let now='2026-12-28T23:59:59Z';
  const f=await fixture({clock:()=>now,send:(action,p)=>action==='saveDraft'?draftResponse(p):makeOrder()});
  await f.click('new');
  f.ui.change(f.article('7'),6,true);
  await f.click('review');
  await f.click('submit');
  assert.equal(f.ui.state().view,'saved');
  now='2026-12-29T00:00:00Z';
  await f.click('home');
  assert.deepEqual(f.calls.map(c=>c.a),['create']);
  assert(![...f.storage.keys()].some(k=>k.endsWith('.draft')));
});
test('changes to a resumed draft survive a review that crosses 3 PM',async()=>{
  let now='2026-12-28T23:59:59Z';
  const {morningDraft}=draftResponse({requestId:'closing-phone-id',items:[{id:'7',qty:3}],notes:'First'},'2026-12-28');
  const f=await fixture({clock:()=>now,server:{morningDraft},send:(_,p)=>draftResponse(p)});
  await f.click('new');
  f.ui.change(f.article('7'),5,true);
  await f.field('orderNotes','Updated');
  await f.click('review');
  now='2026-12-29T00:00:00Z';
  await f.click('submit');
  assert.deepEqual(f.calls.map(c=>c.a),['saveDraft']);
  assert.equal(f.calls[0].p.draftVersion,morningDraft.version);
  assert.deepEqual(f.calls[0].p.items,[{id:'7',qty:5}]);
  assert.equal(f.calls[0].p.notes,'Updated');
});
test('at 3 PM in summer, another phone can recover quantities and notes without auto-submitting',async()=>{
  const close=await fixture({clock:()=> '2026-07-01T23:00:00Z',staff:[person,'Evening'],
    send:(_,p)=>draftResponse(p,'2026-07-02')});
  await close.click('new');
  close.ui.change(close.article('7'),2,true);
  await close.field('orderNotes','Please bring extra ice.');
  await close.click('review');
  assert.match(close.container.innerHTML,/data-op="save-morning"/);
  assert.doesNotMatch(close.container.innerHTML,/Submit order/);
  await close.click('save-morning');
  assert.deepEqual(close.calls.map(c=>c.a),['saveDraft']);
  const payload=close.calls[0].p;
  assert.equal(payload.draftVersion,null);
  assert(payload.requestId);
  assert(!('staff' in payload));
  assert(!('date' in payload));
  assert.deepEqual(payload.items,[{id:'7',qty:2}]);
  assert.equal(payload.notes,'Please bring extra ice.');

  // Fresh device, no shared localStorage. Only the shop's server response is carried over.
  const {morningDraft}=draftResponse(payload,'2026-07-02');
  const open=await fixture({clock:()=> '2026-07-02T14:30:00Z',staff:[person,'Opener'],
    server:{orderDate:'2026-07-02',orderingClosed:false,morningDraft}});
  assert.match(open.container.innerHTML,/draft/i);
  await open.click('new');
  const {draft}=open.ui.state();
  assert.equal(draft.qty['7'],2);
  assert.equal(draft.notes,payload.notes);
  assert.equal(draft.date,'2026-07-02');
  assert.equal(draft.staff,'');
  await open.field('staff','Opener','change');
  await open.click('review');
  assert.match(open.container.innerHTML,/Submit order/);
  assert.equal(open.calls.length,0);
  await open.click('submit');
  assert.deepEqual(open.calls.map(c=>c.a),['create']);
  const order=open.calls[0].p;
  assert.notEqual(order.requestId,morningDraft.version);
  assert.equal(order.draftVersion,morningDraft.version);
  assert.equal(order.staff,'Opener');
  assert.equal(order.date,'2026-07-02');
  assert.deepEqual(order.items,payload.items);
  assert.equal(order.notes,payload.notes);
});
test('a create that reaches the server after 3 PM is a draft, never a receipt or a pending retry',async()=>{
  const f=await fixture({clock:()=> '2026-12-28T23:59:59Z',send:(_,p)=>draftResponse(p)});
  await f.click('new');
  f.ui.change(f.article('7'),2,true);
  await f.click('review');
  await f.click('submit');
  assert.deepEqual(f.calls.map(c=>c.a),['create']);
  assert(!f.ui.state().pending);
  assert(!f.ui.state().receipt);
  assert(![...f.storage.keys()].some(k=>k.endsWith('.pending')));
  assert.doesNotMatch(f.container.innerHTML,/Order saved|Confirmation pending/);
  assert.match(f.container.innerHTML,/draft|morning/i);
});
test('old picker dates and yesterday’s drafts cannot determine delivery',async()=>{
  let now='2026-12-28T23:59:59Z';
  const f=await fixture({clock:()=>now});
  await f.ui.open('new');
  f.ui.change(f.article('7'),2,true);
  const [key]=[...f.storage.keys()].filter(k=>k.endsWith('.draft'));
  f.storage.set(key,JSON.stringify({...JSON.parse(f.storage.get(key)),date:'2030-01-01'}));
  await f.ui.open('home');await f.ui.open('new');
  assert.equal(f.ui.state().draft.date,'2026-12-28');
  assert.equal(f.ui.state().draft.qty['7'],2);
  now='2026-12-29T09:00:00Z';
  await f.click('review');
  assert.equal(f.ui.state().draft.date,'2026-12-29');
  await f.click('submit');
  assert.equal(f.calls[0].p.date,'2026-12-29');
});

const lemon = shopProducts.find(p=>p.id==='353');
const missingLemon = {...lemon,original:1,qty:1,picked:0,delivered:0,reason:'Out of stock'};
const lastDelivery = (lines=[missingLemon],overrides={})=>makeOrder({
  id:'previous',date:'2026-12-27',createdAt:'2026-12-27T15:00:00Z',
  departedAt:'2026-12-27T18:00:00Z',completedAt:'2026-12-27T19:00:00Z',lines,...overrides
});
const reorderButtons = html=>Array.from(html.matchAll(/<button\b[^>]*>/g),m=>m[0])
  .filter(tag=>tag.includes('data-op="reorder"') && !/\bdisabled\b/.test(tag))
  .map(tag=>tag.match(/data-id="([^"]+)"/)[1]).sort();

test('Request again uses zero and partial deliveries from the current shop only',async()=>{
  const partial={...catalog[0],original:8,qty:5,picked:4,delivered:2,deliveryReason:'Damaged'};
  const other=lastDelivery([{...catalog[1],qty:5,picked:0,delivered:0}],{shop:'Huffman',id:'other'});
  const f=await fixture({products:[lemon,...catalog],orders:[other,lastDelivery([
    missingLemon,partial,{...catalog[2],qty:3,picked:3,delivered:3}
  ])]});
  await f.ui.open('new');
  const html=f.container.innerHTML;
  assert.match(html,/ba-reorder/);
  assert.match(html,/Request again[\s\S]*id="productSearch"/);
  assert.deepEqual(reorderButtons(html),['353','7']);
  assert.equal(f.ui.validation(),'Select at least one product.');
  await f.click('reorder',{id:lemon.id});
  await f.click('reorder',{id:'7'});
  assert.equal(f.ui.state().draft.qty[lemon.id],1);
  assert.equal(f.ui.state().draft.qty['7'],3);
  assert.equal(f.parts.get('#basketBadge').textContent,'2');
  await f.click('review');
  assert.doesNotMatch(f.container.innerHTML,/ba-reorder/);
  await f.click('submit');
  assert.equal(f.calls.length,1);
  assert.deepEqual(f.calls[0].p.items.sort((a,b)=>a.id.localeCompare(b.id)),[{id:'353',qty:1},{id:'7',qty:3}]);
});
test('a newer full or unfinished order hides older shortages, even on refresh',async()=>{
  const older=lastDelivery();
  const f=await fixture({products:[lemon],orders:[older]});
  await f.ui.open('new');
  assert.match(f.container.innerHTML,/ba-reorder/);
  const full=lastDelivery([{...missingLemon,picked:1,delivered:1}],{id:'newer'});
  const open=lastDelivery([missingLemon],{id:'open',completedAt:null});
  for(const orders of [[full,older],[open,older],[],[{...older,shop:'Camelot'}],
    [lastDelivery([{...missingLemon,delivered:null},{...catalog[0],qty:0,delivered:0},
      {...catalog[1],qty:1,delivered:2}])]]) {
    f.setData({orders});
    await f.ui.refresh();
    assert.doesNotMatch(f.container.innerHTML,/ba-reorder|Request again/);
    await f.click('reorder',{id:lemon.id});
    assert(!f.ui.state().draft.qty[lemon.id]);
  }
  f.setData({orders:[open,older]});
  await f.ui.open('home');
  await f.ui.open('correct');
  assert.match(f.container.innerHTML,/Order corrections/);
  assert.doesNotMatch(f.container.innerHTML,/ba-reorder|Request again/);
});
test('requesting a shortage tops up a draft once and undo preserves manual quantities',async()=>{
  const f=await fixture({products:[lemon],orders:[lastDelivery([{...missingLemon,qty:4,delivered:1,picked:1}])]});
  const item={id:lemon.id}, quantity=()=>f.ui.state().draft.qty[item.id];
  await f.ui.open('new');
  f.ui.change(f.article(item.id),1,true);
  await f.click('reorder',item);
  await f.click('reorder',item);
  assert.equal(quantity(),3);
  await f.click('undo-reorder',item);
  assert.equal(quantity(),1);
  await f.click('reorder',item);
  await f.ui.open('home');
  await f.ui.open('new');
  assert.equal(quantity(),3);
  assert.deepEqual(f.listed(),[item.id]);
  f.ui.change(f.article(item.id),5,true);
  await f.click('undo-reorder',item);
  await f.click('reorder',item);
  assert.equal(quantity(),5);
  await f.click('review');
  await f.click('submit');
  assert.deepEqual(f.calls[0].p.items,[{id:item.id,qty:5}]);
});
test('a missing product must still be approved in its original variant and unit',async()=>{
  const f=await fixture({orders:[lastDelivery()],products:[lemon]});
  await f.ui.open('new');
  for (const products of [[],[{...lemon,unit:'case'}],[{...lemon,variant:'Other flavor'}]]) {
    f.setData({products});
    await f.ui.refresh();
    assert.deepEqual(reorderButtons(f.container.innerHTML),[]);
    await f.click('reorder',{id:lemon.id});
    assert(!f.ui.state().draft.qty[lemon.id]);
  }
});

const newItemIds = html=>Array.from(html.matchAll(/data-new="([^"]+)"/g),m=>m[1]);
test('New items covers seven Anchorage calendar days and disappears when empty',async()=>{
  let now='2026-12-29T08:59:59Z'; // Still Dec 28 in Anchorage.
  const f=await fixture({clock:()=>now});
  await f.ui.open('new');
  assert.doesNotMatch(f.container.innerHTML,/ba-new-items|New items/);
  f.setData({products:[
    {...catalog[0],newSince:'2026-12-22'}, {...catalog[1],newSince:'2026-12-21'},
    {...catalog[2],newSince:'2026-12-30'}, catalog[3]
  ]});
  await f.ui.refresh();
  assert.deepEqual(newItemIds(f.container.innerHTML),['7']);
  assert.match(f.container.innerHTML,/New items[\s\S]*id="productSearch"/);
  now='2026-12-29T09:00:00Z';
  await f.ui.refresh();
  assert.doesNotMatch(f.container.innerHTML,/ba-new-items|New items/);
  assert.ok(f.listed().includes('7'),'expiry leaves the item in the catalog');
});
test('newest products appear first, with overflow collapsed and shortages shown only once',async()=>{
  const products=[{...lemon,newSince:'2026-12-28'},{...catalog[0],newSince:'2026-12-23'},
    {...catalog[1],newSince:'2026-12-28'},{...catalog[2],newSince:'2026-12-26'}];
  const f=await fixture({products,orders:[lastDelivery()]});
  await f.ui.open('new');
  const html=f.container.innerHTML;
  assert.deepEqual(reorderButtons(html),[lemon.id]);
  assert.deepEqual(newItemIds(html),['406','295','7']);
  assert.match(html,/data-new="295"[\s\S]*<details\b[^>]*>[\s\S]*data-new="7"/);
  f.setData({products:[products[0]]});
  await f.ui.refresh();
  assert.doesNotMatch(f.container.innerHTML,/ba-new-items/);
  assert.deepEqual(reorderButtons(f.container.innerHTML),[lemon.id]);
  f.setData({products,orders:[makeOrder()]});
  await f.ui.open('home');
  await f.ui.open('correct');
  assert.match(f.container.innerHTML,/Order corrections/);
  assert.doesNotMatch(f.container.innerHTML,/ba-new-items/);
});
test('new item controls and catalog edits share one draft quantity and one submitted line',async()=>{
  const item={id:'7'}, f=await fixture({products:[{...catalog[0],newSince:'2026-12-28'},catalog[1]]});
  await f.ui.open('new');
  const reminder=node();
  reminder.dataset.new=item.id;
  reminder.querySelector=()=>null;
  f.container.querySelectorAll=selector=>selector==='[data-new]'?[reminder]:[];
  assert.equal(f.ui.validation(),'Select at least one product.');
  await f.click('new-plus',item);
  assert.equal(f.ui.state().draft.qty['7'],1);
  assert.equal(f.parts.get('#basketBadge').textContent,'1');
  assert.match(f.parts.get('#list').innerHTML,/data-product="7"[\s\S]*value="1"/);
  await f.click('new-minus',item);
  assert.equal(f.parts.get('#basketBadge').textContent,'0');
  f.ui.change(f.article('7'),4,true);
  assert.match(reminder.innerHTML,/>4</);
  await f.click('new-plus',item);
  assert.equal(f.ui.state().draft.qty['7'],5);
  await f.ui.open('home');
  await f.ui.open('new');
  assert.deepEqual(f.listed(),['7']);
  await f.click('new-minus',item);
  await f.click('review');
  assert.doesNotMatch(f.container.innerHTML,/ba-new-items/);
  await f.click('submit');
  assert.deepEqual(f.calls[0].p.items,[{id:'7',qty:4}]);
});
test('new item controls respect quantity limits and refreshed approvals',async()=>{
  const item={id:'7'}, f=await fixture({products:[{...catalog[0],newSince:'2026-12-28'},catalog[1]]});
  await f.ui.open('new');
  f.ui.change(f.article('7'),9999,true);
  await f.click('new-plus',item);
  assert.equal(f.ui.state().draft.qty['7'],9999);
  f.setData({products:[{...catalog[0],unit:'case',newSince:'2026-12-28'},catalog[1]]});
  await f.ui.refresh();
  await f.click('new-minus',item);
  assert.equal(f.ui.state().draft.qty['7'],9999,'a changed unit must be resolved in the order');
  assert.match(f.ui.validation(),/Resolve changed products/);
  f.ui.change(f.article('7'),0,true);
  f.setData({products:[catalog[1]]});
  await f.ui.refresh();
  assert.doesNotMatch(f.container.innerHTML,/ba-new-items/);
  await f.click('new-plus',item);
  assert(!f.ui.state().draft.qty['7']);
});

test('seasonal items appear only in search with a reason, then return under New items',async()=>{
  const egg=product('509','Egg Nog','Dairy','carton','');
  const paused={...egg,active:false,reason:'Seasonal',newSince:'2026-12-28'};
  const f=await fixture({server:{unavailable:[paused]},officeRequests:[{name:'Eggnog',category:'Dairy'}]});
  await f.ui.open('new');
  assert(!f.listed().includes(egg.id));
  assert.doesNotMatch(f.container.innerHTML,/ba-new-items/);
  for(const query of ['eggnog','Egg Nog','egg-nog']) {
    await f.field('productSearch',query);
    assert.deepEqual(f.listed(),[egg.id]);
    const row=f.parts.get('#list').innerHTML;
    assert.match(row,/is-paused/);
    assert.match(row,/Seasonal/);
    assert.doesNotMatch(row,/ba-stepper|data-op="plus"|office-note|type="number"/);
  }
  f.ui.change(f.article(egg.id),1,true);
  await f.click('new-plus',{id:egg.id});
  await f.click('office-note',{topic:'0'});
  assert(!f.ui.state().draft.qty[egg.id]);
  assert.equal(f.ui.state().draft.notes,'');
  await f.click('clear-search');
  assert(!f.listed().includes(egg.id));
  f.setData({unavailable:[],products:[...catalog,{...egg,newSince:'2026-12-28'}]});
  await f.ui.refresh();
  assert.deepEqual(newItemIds(f.container.innerHTML),[egg.id]);
  await f.field('productSearch','eggnog');
  assert.deepEqual(f.listed(),[egg.id]);
  assert.match(f.parts.get('#list').innerHTML,/Add one Egg Nog/);
  assert.doesNotMatch(f.parts.get('#list').innerHTML,/Seasonal|is-paused|office-note/);
  await f.click('new-plus',{id:egg.id});
  assert.equal(f.ui.state().draft.qty[egg.id],1);
});
test('a paused shortage cannot be requested from reminders or quantity controls',async()=>{
  const f=await fixture({orders:[lastDelivery()],products:[lemon,...catalog],
    server:{unavailable:[{...lemon,active:false,reason:'No longer available'}]}});
  await f.ui.open('new');
  assert.doesNotMatch(f.container.innerHTML,/ba-reorder/);
  await f.click('reorder',{id:lemon.id});
  await f.field('productSearch','lemon');
  assert.match(f.parts.get('#list').innerHTML,/No longer available/);
  assert.doesNotMatch(f.parts.get('#list').innerHTML,/ba-stepper/);
  assert(!f.ui.state().draft.qty[lemon.id]);
});
test('a paused product in a morning draft must be removed before sending other items',async()=>{
  const {morningDraft}=draftResponse({requestId:'closing-shift',items:[{id:'406',qty:3},{id:'7',qty:4}],notes:'Keep frozen'});
  const f=await fixture({products:[catalog[0]],server:{morningDraft,
    unavailable:[{...catalog[1],active:false,reason:'Seasonal'}]}});
  await f.ui.open('new');
  assert.equal(f.ui.state().category,'_basket');
  assert.match(f.parts.get('#list').innerHTML,/Seasonal[\s\S]*3 in draft[\s\S]*Remove from draft/);
  await f.click('review');
  assert.equal(f.ui.state().view,'edit');
  assert.equal(f.calls.length,0);
  const article=f.article('406');
  article.querySelector=()=>null;
  const undo=node();
  undo.dataset.op='undo';
  undo.closest=selector=>selector==='[data-op]'?undo:selector==='[data-product]'?article:null;
  await f.container.emit('click',undo);
  assert.deepEqual(f.listed(),['7']);
  assert.equal(f.ui.validation(),'');
  await f.click('review');
  await f.click('submit');
  assert.deepEqual(f.calls[0].p.items,[{id:'7',qty:4}]);
  assert.equal(f.calls[0].p.notes,'Keep frozen');
  assert.equal(f.calls[0].p.draftVersion,'closing-shift');
});
test('an admin pause during after-hours autosave keeps all other pending quantities',async()=>{
  const {timers,pauseTyping}=draftTimers();
  const f=await fixture({timers,clock:()=> '2026-12-29T02:00:00Z',send:(_,p,calls)=>{
    if (calls.length===1) throw Object.assign(Error('Unavailable'),{status:409});
    return draftResponse(p);
  }});
  await f.ui.open('new');
  f.ui.change(f.article('7'),2,true);
  f.ui.change(f.article('406'),1,true);
  f.setData({products:[catalog[0]],unavailable:[{...catalog[1],active:false,reason:'Temporarily out of stock'}]});
  await pauseTyping();
  assert.equal(f.ui.state().category,'_basket');
  assert.match(f.parts.get('#list').innerHTML,/Temporarily out of stock/);
  assert.equal(f.ui.state().draft.qty['7'],2);
  f.ui.change(f.article('406'),0,true);
  await pauseTyping();
  assert.deepEqual(f.calls[1].p.items,[{id:'7',qty:2}]);
  assert.equal(f.ui.state().draft.unsynced,false);
});

function stroke(f,points=[[5,7],[61,54],[109,11]]) {
  const pad=f.parts.get('#signature');
  const pointer=([x,y])=>({button:0,pointerId:13,clientX:x+15,clientY:y+22,preventDefault(){}});
  pad.onpointerdown(pointer(points[0]));
  assert.equal(pad.captured,13);
  for (const p of points.slice(1)) pad.onpointermove(pointer(p));
  pad.onpointerup(pointer(points.at(-1)));
}
async function sign(f) {
  await f.field('firstName','  Zoë  ');
  await f.field('lastName','O’Neill-Jones');
  stroke(f);
}
async function reviewWithSignature(options={},mode='new') {
  const f=await fixture({requireSignature:true,staff:[],...options});
  await f.click(mode);
  assert.doesNotMatch(f.container.innerHTML,/staffName|Select staff|firstName|id="signature"/);
  f.ui.change(f.article('7'),2,true);
  await f.click('review');
  assert.match(f.container.innerHTML,/First name/);
  assert.match(f.container.innerHTML,/Last name/);
  assert.match(f.container.innerHTML,/canvas id="signature"/);
  return f;
}
test('changing stores from Home detaches the old page and preserves only that store’s draft',async()=>{
  let switches=0,cleared=false;
  const storage = new Map();
  const options = {storage,requireSignature:true,changeStore:()=>switches++};
  const f=await fixture({...options,server:{shop:'Camelot'},timers:{
    setInterval:()=>17, clearInterval:id=>{assert.equal(id,17);cleared=true}
  }});
  assert.match(f.container.innerHTML,/Camelot[\s\S]*Change store/);
  await f.click('new');
  assert.doesNotMatch(f.container.innerHTML,/Change store/);
  f.ui.change(f.article('7'),3,true);
  await f.click('review');
  assert.match(f.container.innerHTML,/Sign order for Camelot/);
  assert.doesNotMatch(f.container.innerHTML,/Change store/);
  await sign(f);
  await f.click('change-store');
  assert.equal(switches,0);
  await f.click('home');
  assert.match(f.container.innerHTML,/Resume draft/);
  await f.click('change-store');
  assert.equal(f.container.listenerCount(),0);
  assert.equal(f.doc.listenerCount(),0);
  assert.equal(cleared,true);
  await f.click('change-store');
  assert.equal(switches,1);
  assert.doesNotMatch([...storage.values()].join(''),/Zoë|Neill|signature/);
  const other=await fixture({...options,server:{shop:'Huffman'}});
  assert.doesNotMatch(other.container.innerHTML,/Resume draft|Camelot/);
  await other.click('new');
  other.ui.change(other.article('7'),4,true);
  await other.click('home');
  await other.click('change-store');
  const returned=await fixture({...options,server:{shop:'Camelot'}});
  await returned.click('new');
  assert.equal(returned.ui.state().draft.qty['7'],3);
  await returned.click('review');
  assert.match(returned.ui.validation(),/first name/);
});
test('the store is visible when signing corrections and cannot be switched from review',async()=>{
  const f=await reviewWithSignature({orders:[makeOrder({shop:'Muldoon'})],server:{shop:'Muldoon'},changeStore(){}},'correct');
  assert.match(f.container.innerHTML,/Sign changes for Muldoon/);
  assert.doesNotMatch(f.container.innerHTML,/Change store/);
});
test('no-login ordering asks for first and last name and a real stroke only on final review',async()=>{
  const f=await reviewWithSignature();
  await f.click('submit');assert.match(f.parts.get('#formError').textContent,/first name/);
  await f.field('firstName','Zoë');
  await f.field('lastName','123');
  await f.click('submit');assert.match(f.parts.get('#formError').textContent,/last name/);
  await f.field('lastName','O’Neill-Jones');
  stroke(f,[[1,1],[2,2],[3,3]]);
  stroke(f,[[99,90]]);
  await f.click('submit');assert.match(f.parts.get('#formError').textContent,/signature/);
  assert.equal(f.calls.length,0);
  f.parts.get('#clearSignature').onclick();
  await sign(f);
  await f.click('submit');
  assert.equal(f.calls.length,1);assert.equal(f.calls[0].a,'create');
  const p=f.calls[0].p;
  assert(!('staff' in p));assert.equal(p.firstName,'Zoë');assert.equal(p.lastName,'O’Neill-Jones');
  assert.deepEqual(p.signature,[[[10,14],[122,108],[218,22]]]);
  assert.equal(f.ui.state().view,'saved');
});
test('changing quantities, clearing the pad or leaving review invalidates a signature',async()=>{
  const f=await reviewWithSignature();
  await sign(f);
  assert.equal(f.ui.validation(),'');
  f.ui.change(f.article('7'),3,true);
  assert.match(f.ui.validation(),/signature/);
  assert.doesNotMatch([...f.storage.values()].join(''),/Zoë|Neill|signature/);
  stroke(f);f.parts.get('#clearSignature').onclick();
  assert.match(f.ui.validation(),/signature/);
  stroke(f);
  await f.click('back');await f.click('review');
  assert.match(f.ui.validation(),/first name/);
  assert(f.parts.get('#clearSignature').disabled);
});
test('signed corrections after closing keep identities off the device and recover by receipt only',async()=>{
  const order=makeOrder();
  const f=await reviewWithSignature({orders:[order],clock:()=> '2026-12-29T00:00:01Z',
    send:async action=>{if(action==='correct')throw Error('offline');return makeOrder({version:2,revision:2});}},'correct');
  await sign(f);
  await f.click('submit');
  assert.equal(f.ui.state().view,'pending');
  assert.equal(f.calls[0].a,'correct');
  assert.equal(f.calls[0].p.orderId,order.id);
  assert.doesNotMatch([...f.storage.values()].join(''),/Zoë|Neill|Test Barista|signature|firstName|lastName|actor|events/);
  await f.ui.open();
  await f.click('retry');
  assert.deepEqual(f.calls[1],{a:'checkSubmission',p:{requestId:f.calls[0].p.requestId}});
  assert.equal(f.ui.state().view,'saved');
  assert.equal(f.calls.length,2);
});
test('an unconfirmed signed request without a receipt needs a fresh signature and preserves items',async()=>{
  const f=await reviewWithSignature({send:async action=>{
    if(action==='checkSubmission') throw Object.assign(Error('Missing'),{status:404});
    throw Error('lost response');
  }});
  await sign(f);await f.click('submit');
  await f.ui.open();await f.click('retry');
  assert.equal(f.ui.state().view,'review');
  assert.equal(f.ui.state().draft.qty['7'],2);
  await f.click('submit');assert.match(f.parts.get('#formError').textContent,/first name/);
  assert.equal(f.calls.length,2);
});
test('an unsigned morning draft can be saved after closing and never includes identity fields',async()=>{
  const f=await fixture({requireSignature:true,staff:[],clock:()=> '2026-12-29T00:00:00Z',send:(_,p)=>draftResponse(p)});
  await f.click('new');f.ui.change(f.article('7'),2,true);
  await f.click('review');
  assert.doesNotMatch(f.container.innerHTML,/firstName|lastName|signature|Select staff/);
  await f.click('save-morning');
  assert.equal(f.calls[0].a,'saveDraft');
  assert.deepEqual(Object.keys(f.calls[0].p).sort(),['draftVersion','items','notes','requestId']);
  assert.equal(f.calls.length,1);
});
test('a review left open across 3 PM stores only quantities and notes',async()=>{
  let now='2026-12-28T23:59:59Z';
  const f=await reviewWithSignature({clock:()=>now,send:(_,p)=>draftResponse(p)});
  await sign(f);
  now='2026-12-29T00:00:00Z';await f.click('submit');
  assert.equal(f.calls[0].a,'saveDraft');
  assert.doesNotMatch(JSON.stringify(f.calls),/Zoë|Neill|signature/);
});
test('a detailed signature stays inside the transport bounds and a double tap sends once',async()=>{
  let finish;
  const result=new Promise(resolve=>finish=resolve);
  const f=await reviewWithSignature({send:()=>result});
  await sign(f);
  stroke(f,Array.from({length:805},(_,i)=>[i*.5,Math.sin(i)*95]));
  for(let i=0;i<26;i++)stroke(f);
  const taps=Promise.all([f.click('submit'),f.click('submit')]);
  await new Promise(setImmediate);
  assert.equal(f.calls.length,1);
  const ink=f.calls[0].p.signature;
  assert.equal(ink.length,24);
  assert(ink.flat().length<=400);
  assert(ink.flat().every(([x,y])=>Number.isInteger(x)&&Number.isInteger(y)&&x>=0&&x<=600&&y>=0&&y<=180));
  finish(makeOrder());await taps;
  assert.equal(f.ui.state().view,'saved');
});
