const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {resolve} = require('node:path');
const {randomUUID} = require('node:crypto');
const vm = require('node:vm');

const text = file => readFileSync(resolve(__dirname, '../../admin',file),'utf8');
const markup = text('index.html');
const script = text('app.js');
const shops = ['North', 'South'];
const product = (id,name,extra={})=>({
  id, name, category:'Syrups', unit:'bottle', version:'base', active:true, ...extra
});
const products = [
  product('1','Vanilla'),
  product('2','Seasonal mint',{active:false,reason:'Seasonal',shops:['North']}),
  product('3','South apple',{shops:['South']}),
  product('4','Hot cocoa',{category:'Powders'})
];

async function screen(names=shops) {
  const elements=new Map(),calls=[];
  function node(id){
    if(!elements.has(id)) elements.set(id,{
      value:'', innerHTML:'', classList:{toggle(){}}, querySelectorAll:()=>[],
      querySelector:()=>node('child'),focus(){},reset(){},showModal(){this.open=true},
      close(){this.open=false},scrollIntoView(){},elements:{reason:{value:'Seasonal'}},
      getBoundingClientRect:()=>({top:5})
    });
    return elements.get(id);
  }
  const document={getElementById:node,querySelector:node};
  const run={withFailureHandler(){return this},withSuccessHandler(ok){this.ok=ok;return this},
    sharedAdmin(action,payload){
      calls.push([action,payload]);
      this.ok({ok:true,data:{products,categories:['Syrups','Powders'],shops:names,changedId:payload.id}});
    }};
  vm.runInNewContext(script,{document,window:{scrollTo(){}},google:{script:{run}},
    setTimeout(){},clearTimeout(){},crypto:{randomUUID}});
  await new Promise(r=>setImmediate(r));
  const change=(id,v)=>{node(id).value=v;(node(id).oninput||node(id).onchange)()};
  const toggle=id=>node('list').onclick({target:{closest:()=>({
    closest:()=>({dataset:{id}}),classList:{contains:()=>true}
  })}});
  return {node,calls,change,toggle,list:()=>node('list').innerHTML};
}

test('Admin starts on the shared catalog and hides store controls when the list is unavailable',async()=>{
  assert.doesNotMatch(markup.replace(/<[^>]*>/g,''),/\b(test|pilot|demo|rehearsal)\b/i);
  assert.doesNotMatch(markup,/data-icon/);
  const {node,list}=await screen();
  assert.equal(node('store').value,'');
  assert.match(node('store').innerHTML,/All stores.*North.*South/);
  assert.equal(node('store').hidden,false);
  assert.equal(node('total').textContent,'4 products');
  assert.match(list(),/Seasonal mint/);
  const legacy=await screen(null);
  assert.equal(legacy.node('store').hidden,true);
  assert.equal(legacy.node('filters').hidden,false);
});

test('store previews show shared and assigned items, including paused items only in relevant searches',async()=>{
  const {node,change,list}=await screen();
  change('store','North');
  assert.match(list(),/Vanilla/);
  assert.match(list(),/Hot cocoa/);
  assert.doesNotMatch(list(),/South apple|Seasonal mint/);
  assert.equal(node('total').textContent,'North · 2 products');
  change('category','Syrups');
  assert.doesNotMatch(list(),/Hot cocoa/);
  change('query','mint');
  assert.match(list(),/Seasonal mint.*class="reason">Seasonal/);
  change('store','South');
  assert.equal(list(),'');
  node('clear').onclick();
  assert.match(list(),/South apple/);
  assert.doesNotMatch(list(),/Seasonal mint|Hot cocoa/);
  await node('refresh').onclick();
  assert.equal(node('store').value,'South');
  assert.equal(node('category').value,'Syrups');
  change('store','');
  assert.equal(node('filters').hidden,false);
  assert.match(list(),/Seasonal mint/);
});

test('Admin edits keep their original scope regardless of the store being previewed',async()=>{
  const {node,calls,change,toggle}=await screen();
  change('store','South');
  toggle('3');
  assert.match(node('scope').textContent,/every store that carries/);
  node('cancel').onclick();
  toggle('1');
  assert.match(node('scope').textContent,/apply to all stores/);
  await node('form').onsubmit({preventDefault(){}});
  assert.equal(calls[1][0],'availability');
  assert.deepEqual(Object.keys(calls[1][1]).sort(),['active','id','reason','requestId','version']);
  assert.equal(node('store').value,'South');
});
