const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {readFileSync} = require('node:fs');
const {resolve} = require('node:path');

const source = path => readFileSync(resolve(__dirname,'../..',path),'utf8');
const script = source('manager/app.js');
const sample = vm.runInNewContext(source('tools/manager_sample.js')+'\nmanagerSample');
const raw = JSON.parse(source('pilot/catalog.json'));
const products = raw.products.filter(p=>p.active && raw.categories.includes(p.category)
  && (p.shops || raw.shops).includes('Lake Otis'));
const today = '2026-12-28';
const esc = value => String(value ?? '').replaceAll('&','&amp;').replaceAll('"','&quot;')
  .replaceAll('<','&lt;').replaceAll('>','&gt;');
const text = html => html.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();

function order(id,shop,items,date=today) {
  const createdAt = date+'T18:00:00Z';
  const lines = items.map(([id,qty,picked=null,delivered=null])=>({
    ...products.find(p=>p.id===id), qty, original:qty, picked, delivered, lateQty:0,
    changedRevision:1, stockShort:0
  }));
  const changes = lines.map(l=>({id:l.id,name:l.name,from:0,to:l.qty}));
  const events = [{type:'create',at:createdAt,revision:1,version:1,actor:'Test Barista',changes}];
  return {id,shop,date,staff:'Test Barista',createdAt,revision:1,ackRevision:1,lines,events};
}

// Model the DOM operations used by the real delegated handlers. Assert on the
// rendered report, order details and CSV, independently of its internal model.
async function screen(orders,{pilot=false,example=false,orderLabel}={}) {
  const parts = new Map(), downloads = [];
  const node = id => {
    if (!parts.has(id)) {
      const events = {};
      parts.set(id,{
        id, dataset:{}, innerHTML:'', textContent:'', open:false,
        addEventListener(type,fn){events[type]=fn;},
        fire(type,target){return events[type]({target});},
        showModal(){this.open=true;},
        close(){this.open=false;events.close?.();},
        setAttribute(){}, focus(){}, scrollIntoView(){},
        getBoundingClientRect(){return {top:0};},
        querySelector(){return node('focus');},
        querySelectorAll(selector){
          if(id==='mg-tabs')return ['compare','discrepancies','par'].map(node);
          if(id!=='mg-shop-list')return [];
          if(!this.inputs) this.inputs=Array.from(node('mg-detail').innerHTML.matchAll(
            /<input type="checkbox" value="([^"]+)"([^>]*)>/g), m=>({
              value:m[1],checked:m[2].includes('checked'),closest:s=>s==='#mg-shop-list'
            }));
          return this.inputs.filter(i=>selector==='input'||i.checked);
        }
      });
    }
    return parts.get(id);
  };
  const el=node('app');
  const portal={
    el,esc,orderLabel,time:stamp=>stamp,day:()=>today,toast:message=>assert.fail(message),
    read:async()=>({products,shops:raw.shops,orders,...(pilot?{shop:'Lake Otis'}:{})}),
    ...(example?{startManagerExample:true,managerExample:()=>sample({products},today)}:{})
  };
  const document={
    getElementById:node,
    createElement(tag){
      assert.equal(tag,'a');
      return {click(){downloads.push({file:this.download,blob:this.href});}};
    }
  };
  const ctx={document,Portal:portal,scrollTo(){},scrollBy(){},Blob,
    URL:{createObjectURL:blob=>blob,revokeObjectURL(){}},setTimeout(){}};
  ctx.window=ctx;
  vm.runInNewContext(script,ctx);
  await new Promise(resolve=>setImmediate(resolve));
  assert.notEqual(node('mg-fresh').textContent,'Refresh failed',text(node('mg-body').innerHTML));
  const click=(dataset={},id='')=>{
    const b={id,dataset,closest:selector=>selector==='button'?b:null};
    return el.fire('click',b);
  };
  const body=()=>node('mg-body').innerHTML;
  const details=()=>node('mg-detail').innerHTML;
  const search=query=>el.fire('input',{id:'mg-search',value:query});
  function select(shops){
    click({act:'shops'});
    click({act:'clear-shops'});
    assert.equal(node('mg-apply').disabled,true);
    for(const checkbox of node('mg-shop-list').querySelectorAll('input')){
      checkbox.checked=shops.includes(checkbox.value);
      el.fire('change',checkbox);
    }
    assert.equal(node('mg-apply').disabled,false);
    click({act:'apply-shops'});
  }
  function value(shop){
    const row=body().split('data-drill="'+shop+'"')[1]?.split('</button>')[0];
    assert.ok(row,'Expected a comparison row for '+shop);
    return text(row.match(/<span class="mg-amount">([^<]*)<\/span>/)[1]);
  }
  async function csv(kind='current'){
    click({},'export-'+kind);
    const {file,blob}=downloads.at(-1);
    return {file,rows:(await blob.text()).split('\r\n').slice(1)};
  }
  return {node,body,details,click,search,select,value,csv};
}

test('sample category, exact vanilla, shop selection and totals stay separate from pilot orders',async()=>{
  const ui=await screen([order('MY-ORDER','Lake Otis',[['7',6]])],{pilot:true,example:true});
  assert.match(ui.node('mg-source').innerHTML,/Five-shop sample/);
  assert.match(ui.body(),/<h2>Syrups<\/h2>/);
  assert.deepEqual(raw.shops.map(ui.value),['122','133','127','188','89']);
  ui.click({act:'find'});
  ui.search('vanilla syrup');
  const results=ui.node('mg-results').innerHTML;
  for(const id of ['376','348','412','290']) assert.ok(results.includes('data-sku="'+id+'"'));
  assert.doesNotMatch(results,/data-sku="130"/);
  ui.click({sku:'376'});
  assert.deepEqual(raw.shops.map(ui.value),['26','31','28','68','12']);
  assert.match(text(ui.body()),/Lake Otis high/);
  assert.match(text(ui.body()),/Muldoon low/);
  ui.click({rate:'share'});
  assert.deepEqual(raw.shops.map(ui.value),['21.3%','23.3%','22%','36.2%','13.5%']);
  ui.click({rate:'sum'});
  ui.select(['Lake Otis','Muldoon']);
  assert.doesNotMatch(ui.body(),/data-drill="Boniface"|mg-flagtag/);
  assert.match(text(ui.body()),/Lake Otis ordered 56 more bottles than Muldoon/);
  ui.click({rate:'order'});
  assert.equal(ui.value('Lake Otis'),'8.5');
  assert.equal(ui.value('Muldoon'),'1.5');
  const filtered=await ui.csv();
  assert.match(filtered.file,/^sample-/);
  assert.equal(filtered.rows.length,16);
  for(const r of filtered.rows) assert.match(r,/^"SAMPLE-[^"]+","(Lake Otis|Muldoon)","2026-12-\d\d","376",/);
  ui.click({act:'source'});
  ui.click({source:'practice'});
  assert.match(ui.node('mg-source').innerHTML,/My test orders/);
  assert.match(ui.body(),/data-product="7"/);
  assert.doesNotMatch(ui.body(),/data-product="376"|Muldoon|Boniface/);
  const own=await ui.csv();
  assert.doesNotMatch(own.file,/sample-/);
  assert.equal(own.rows.length,1);
  assert.match(own.rows[0],/^"MY-ORDER"/);
});

test('monthly bottle counts exclude pumps, use every order as denominator and distinguish zero, absent and pending',async()=>{
  const ui=await screen([
    order('order-1','Lake Otis',[['376',6,5,5],['290',2,2,2],['428',1,1,1]]),
    order('order-2','Lake Otis',[['7',4]],'2026-12-01'),
    order('order-3','Boniface',[['376',3]]),
    order('order-4','Huffman',[['7',4]]),
    order('prior','Camelot',[['376',13]],'2026-11-22')
  ]);
  ui.click({act:'find'});
  ui.click({cat:'Syrups'});
  assert.deepEqual(raw.shops.map(ui.value),['3','—','0','8','—']);
  assert.doesNotMatch(ui.body(),/data-product="428"/);
  ui.click({sku:'376'});
  ui.click({rate:'share'});
  assert.deepEqual(raw.shops.map(ui.value),['100%','—','—','75%','—']);
  ui.click({cat:'Syrups'});
  ui.click({rate:'order'});
  assert.equal(ui.value('Lake Otis'),'4');
  ui.click({sku:'376'});
  assert.equal(ui.value('Lake Otis'),'3');
  ui.click({metric:'picked'});
  assert.deepEqual(raw.shops.map(ui.value),['Pending','—','0','2.5','—']);
  ui.click({metric:'delivered'});
  assert.deepEqual(raw.shops.map(ui.value),['Pending','—','0','2.5','—']);
  ui.click({step:'-1'});
  assert.equal(ui.value('Camelot'),'Pending');
  ui.click({metric:'qty'});
  assert.equal(ui.value('Camelot'),'13');
  assert.equal(ui.value('Lake Otis'),'—');
});

test('a shop drill traces the corrected order exactly once, keeping shortages and its history visible',async()=>{
  const o=order('CORRECTED','Lake Otis',[['376',6,3,3]]);
  Object.assign(o.lines[0],{qty:4,changedRevision:2,reason:'Out of stock',stockShort:1});
  o.revision=o.ackRevision=2;
  o.events.push({type:'correct',revision:2,version:2,at:today+'T18:15:00Z',actor:'Shift Lead',
    changes:[{id:'376',name:o.lines[0].name,from:6,to:4}]});
  const ui=await screen([o],{pilot:true});
  ui.click({sku:'376'});
  assert.equal(ui.value('Lake Otis'),'4');
  ui.click({drill:'Lake Otis'});
  assert.match(ui.details(),/4 bottles ordered/);
  assert.match(ui.details(),/data-item="376" data-shop="Lake Otis"/);
  ui.click({item:'376',shop:'Lake Otis',parent:'drill'});
  assert.equal(ui.node('mg-dialog').open,true);
  const detail=text(ui.details());
  assert.doesNotMatch(ui.details(),/mg-signatures/);
  assert.match(detail,/CORRECTED/);
  assert.match(detail,/Original 6 Ordered 4 Picked 3 Delivered 3 Net short 1/);
  assert.match(detail,/1 short at pick Out of stock/);
  assert.match(detail,/Order corrected .* Shift Lead .*6 → 4/);
  ui.click({},'mg-back');
  assert.equal(ui.node('mg-title').textContent,'Lake Otis');
  ui.click({},'mg-close');
  ui.click({mode:'1'});
  assert.match(text(ui.body()),/Net short 1/);
  ui.click({mode:'2'});
  assert.match(text(ui.body()),/1 × 1 Liter short/);
});

test('signed orders show a collapsed signature history only inside order details and outside both exports',async()=>{
  const o=order('SIGNED','Lake Otis',[['376',3]]);
  o.revision=2;
  o.signatures=[
    {firstName:'Alex',lastName:'Sample',revision:1,at:o.createdAt,signature:[[[1,2],[300,160],[600,180]],[[20,45],[70,30]]]},
    {firstName:'Taylor',lastName:'Tester',revision:2,at:today+'T18:02:00Z',signature:[[[0,0],[23,40],[5,89]]]}
  ];
  const ui=await screen([o],{pilot:true});
  ui.click({sku:'376'});
  assert.doesNotMatch(ui.body(),/mg-signatures|M1 2L300/);
  ui.click({item:'376',shop:'Lake Otis'});
  const html=ui.details();
  assert.match(html,/<details class="mg-signatures"><summary>2 signatures<\/summary>/);
  assert.match(html,/aria-label="Signature of Alex Sample"/);
  assert.match(html,/d="M1 2L300 160L600 180M20 45L70 30"/);
  assert.match(html,/d="M0 0L23 40L5 89"/);
  assert.match(text(html),/Original order · 2026-12-28T18:00:00Z/);
  assert.match(text(html),/Taylor Tester Correction · Rev 2 · 2026-12-28T18:02:00Z/);
  ui.click({},'mg-close');
  for (const kind of ['current','changes']) {
    const csv=await ui.csv(kind);
    assert.doesNotMatch(csv.rows.join(' '),/M1 2L300|300,160|Alex Sample|Taylor Tester|signature/i);
  }
});

test('signature rendering rejects unsafe coordinates, escapes labels and leaves the timeline usable',async()=>{
  const o=order('INVALID','Lake Otis',[['376',3]]);
  const signed={firstName:'A "quote"',lastName:'<em>Test</em>',revision:1,at:'invalid',signature:[[[5,5],[6,6],[60,30]]]};
  o.signatures=[signed,null,...[Infinity,601,-1,'"><img>'].map(x=>({...signed,signature:[[[1,2],[3,4],[x,10]]]})),
    {...signed,signature:[Array(401).fill([2,2])]}];
  const ui=await screen([o],{pilot:true});
  ui.click({sku:'376'});
  ui.click({item:'376',shop:'Lake Otis'});
  const html=ui.details();
  assert.match(html,/Signature of A &quot;quote&quot; &lt;em&gt;Test&lt;\/em&gt;/);
  assert.doesNotMatch(html,/<img>|<em>|Infinity/);
  assert.equal(html.match(/Signature unavailable/g).length,6);
  assert.match(html,/Time unrecorded/);
  assert.match(html,/Order timeline/);
});

test('calendar navigation retains the chosen product and custom dates apply only after validation',async()=>{
  const ui=await screen([
    order('old','Lake Otis',[['376',20]],'2025-12-28'),
    order('early','Lake Otis',[['376',7]],'2026-02-01'),
    order('last','Lake Otis',[['376',5]],'2026-12-27'),
    order('now','Lake Otis',[['376',4],['412',8]],today)
  ],{pilot:true});
  ui.click({sku:'376'});
  assert.equal(ui.value('Lake Otis'),'9');
  ui.click({range:'year'});
  assert.equal(ui.value('Lake Otis'),'16');
  ui.click({step:'-1'});
  assert.equal(ui.value('Lake Otis'),'20');
  ui.click({step:'1'});
  ui.click({range:'week'});
  assert.equal(ui.value('Lake Otis'),'4');
  ui.click({range:'custom'});
  ui.node('mg-from').value='2026-12-27';
  ui.node('mg-to').value='2026-02-01';
  ui.click({dates:'custom'});
  assert.ok(ui.node('mg-date-err').textContent);
  assert.equal(ui.node('mg-dialog').open,true);
  assert.equal(ui.value('Lake Otis'),'4');
  ui.node('mg-from').value='2026-02-01';
  ui.node('mg-to').value='2026-12-27';
  ui.click({dates:'custom'});
  assert.equal(ui.node('mg-dialog').open,false);
  assert.equal(ui.value('Lake Otis'),'12');
  ui.click({range:'All dates'});
  assert.equal(ui.value('Lake Otis'),'36');
});

test('the shared Manager opens with all five stores and no sample source or testing instructions',async()=>{
  const ui=await screen([]);
  assert.equal(ui.node('mg-source').innerHTML,'');
  assert.match(ui.node('mg-controls').innerHTML,/Select stores, All 5 stores/);
  for(const mode of ['0','1','2']){
    ui.click({mode});
    assert.match(text(ui.body()),/No orders yet Submitted orders will appear here/);
    assert.doesNotMatch(text(ui.body()),/sample|pilot|test|practice|Lake Otis/i);
  }
  ui.click({act:'source'});
  assert.equal(ui.node('mg-dialog').open,false);
  ui.click({act:'shops'});
  assert.equal(ui.node('mg-title').textContent,'Select stores');
  assert.deepEqual(ui.node('mg-shop-list').querySelectorAll('input:checked').map(i=>i.value),raw.shops);
  ui.click({act:'clear-shops'});
  assert.equal(ui.node('mg-apply').disabled,true);
  ui.click({act:'all-shops'});
  assert.equal(ui.node('mg-apply').textContent,'Compare 5 stores');
});

test('an empty store selection can show all stores without losing the chosen product, date or report',async()=>{
  const ui=await screen([order('HF-3','Huffman',[['376',3]])]);
  ui.click({sku:'376'});
  ui.select(['Camelot']);
  assert.match(ui.node('mg-controls').innerHTML,/Select stores, Camelot/);
  assert.match(text(ui.body()),/Other stores have orders for these dates. Show all stores/);
  ui.click({act:'show-all-stores'});
  assert.equal(ui.value('Huffman'),'3');
  assert.match(ui.node('mg-controls').innerHTML,/Select stores, All 5 stores/);
  ui.click({step:'-1'});
  assert.match(text(ui.body()),/No orders in this period Try a different date range. Show all dates/);
  ui.click({range:'All dates'});
  assert.equal(ui.value('Huffman'),'3');
});

test('order details and CSV use the display ID while trace relationships keep the original ID',async()=>{
  const o=order('MULDOON-TEST-123','Muldoon',[['376',4,1,1]]);
  Object.assign(o.lines[0],{reason:'Out of stock',stockShort:3});
  const ui=await screen([o],{orderLabel:id=>id.replace('-TEST-','-')});
  ui.click({mode:'1'});
  assert.match(ui.body(),/data-order="MULDOON-TEST-123"/);
  ui.click({item:'376',order:o.id});
  assert.match(text(ui.details()),/MULDOON-123/);
  assert.doesNotMatch(text(ui.details()),/MULDOON-TEST-/);
  for(const kind of ['current','changes']){
    const csv=await ui.csv(kind);
    assert.equal(csv.rows.length,1);
    assert.match(csv.rows[0],/^"MULDOON-123","Muldoon"/);
  }
});
