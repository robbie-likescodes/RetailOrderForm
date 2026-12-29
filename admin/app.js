(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = v => String(v ?? '').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const units = ['bottle','bag','each','box','case','pack','jug','roll','sheet','container','pound','gallon','1 Liter','750mL','unit'];
  const norm = v => v.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
  const option = (v,label=v) => '<option value="'+esc(v)+'">'+esc(label)+'</option>';
  const details = p => [...new Set([p.brand,p.unit,p.pack].filter(x=>x && !p.name.toLowerCase().includes(x.toLowerCase())))].join(' · ');
  const label = (p,row=false) => {
    const meta=[p.category,details(p)].filter(Boolean).join(' · ');
    const compact='<span class="copy"><span class="name">'+esc(p.name)+
      (p.active && p.newSince ? '<span class="new">New</span>' : '')+'</span><span class="meta">'+esc(meta)+'</span>'+
      (!p.active ? '<span class="reason">'+esc(p.reason)+'</span>' : '')+'</span>';
    if(!row) return compact;
    const size=p.pack && p.pack!==p.unit ? '<span class="pack">'+esc(p.pack)+'</span>' : '';
    return compact+
      '<span class="col">'+esc(p.category)+'</span>'+
      '<span class="col">'+(p.brand ? esc(p.brand) : '<span class="unspecified">—</span>')+'</span>'+
      '<span class="col">'+esc(p.unit)+size+'</span>'+
      '<span class="col status">'+(p.active?'Active':'Inactive')+'</span>'+
      '<span class="col edit">Edit</span>';
  };
  const pageSize=30;
  let all=[], groups=[], filter='all', limit=pageSize, highlighted='', loading=false;
  let action, current, matchId, saving=false, retry, timer, chosenUnit=false;
  const get = id => all.find(p=>p.id===id);
  const sheet=$('sheet');
  function rpc(op,payload={}) {
    return new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(Error('No confirmation from Google. Please retry.')),35000);
      const fail=()=>{clearTimeout(timeout);reject(Error('Check your connection and try again.'));};
      google.script.run.withFailureHandler(fail).withSuccessHandler(result=>{
        clearTimeout(timeout);
        if (!result?.ok) return reject(Object.assign(Error(result?.error || 'Unable to confirm. Please retry.'),
          {status:result?.status,matchId:result?.matchId}));
        if (!Array.isArray(result.data?.products) || !Array.isArray(result.data.categories)) return fail();
        resolve(result.data);
      }).sharedAdmin(op,payload);
    });
  }
  function toast(message) {
    clearTimeout(timer);$('notice').textContent=message;$('notice').hidden=false;
    timer=setTimeout(()=>$('notice').hidden=true,3300);
  }
  function render(reset=true) {
    if (reset) limit=pageSize;
    const query=$('query').value.trim(), cat=$('category').value, store=$('store').value;
    $('store').classList.toggle('chosen',!!store);
    $('filters').hidden=!!store;
    $('storeHint').hidden=!store;
    $('clear').hidden=!query;
    $('category').classList.toggle('chosen',!!cat);
    for (const b of $('filters').querySelectorAll('button')) b.setAttribute('aria-pressed',String(b.dataset.filter===filter));
    const words=query.split(/\s+/).map(norm).filter(Boolean);
    // A store selection previews Barista visibility. Availability changes
    // still apply to the shared catalog and never carry a store parameter.
    const visible=p=>store ? (!Array.isArray(p.shops)||p.shops.includes(store)) && (p.active||words.length>0)
      : filter==='all'||(filter==='active')===p.active;
    const rows=all.filter(p=>(!cat||cat===p.category) && visible(p) &&
      words.every(w=>p.search.includes(w)));
    if (highlighted) rows.sort((a,b)=>Number(b.id===highlighted)-Number(a.id===highlighted));
    $('total').textContent=(store?store+' · ':'')+rows.length+' product'+(rows.length===1?'':'s');
    // Keep the list children one-to-one with products for keyboard paging.
    if(!$('productColumns')) $('list').insertAdjacentHTML('beforebegin',
      '<div id="productColumns" aria-hidden="true"><span>Product</span><span>Category</span>'+
      '<span>Brand</span><span>Order by</span><span>Status</span><span class="actions">Actions</span></div>');
    $('productColumns').hidden=!rows.length;
    $('list').innerHTML=rows.slice(0,limit).map(p=>
      '<div class="item'+(p.active?'':' inactive')+(highlighted===p.id?' highlight':'')+'" data-id="'+esc(p.id)+'">'+
      '<button class="label" type="button" aria-label="Edit '+esc([p.name,p.category,details(p),!p.active&&p.reason].filter(Boolean).join(' · '))+'">'+label(p,true)+'</button>'+
      '<button class="toggle" type="button" role="switch" aria-checked="'+p.active+'" aria-label="'+esc(p.name)+' active" title="'+
      (p.active?'Deactivate':'Reactivate')+'"></button></div>').join('');
    $('empty').hidden=rows.length>0;
    $('reset').hidden=!(cat||query||filter!=='all'||store);
    $('emptyText').textContent=store && !query && !cat ? 'No active products. Search by name to find inactive items.' :
      !store && filter==='inactive' && !query && !cat ? 'All products are active.' : 'Try another name or category.';
    $('more').hidden=limit>=rows.length;
    $('more').textContent='Show '+Math.min(pageSize,Math.max(0,rows.length-limit))+' more';
  }
  function filterChanged(){
    highlighted='';render();
    const top=document.querySelector('.tools').getBoundingClientRect().top;
    if (window.scrollY>0 && top<=0) window.scrollTo(0,document.querySelector('.tools').offsetTop);
  }
  $('query').oninput=filterChanged;
  $('category').onchange=filterChanged;
  $('store').onchange=filterChanged;
  $('filters').onclick=e=>{const tab=e.target.closest('[data-filter]');if(tab){filter=tab.dataset.filter;filterChanged();}};
  $('clear').onclick=()=>{$('query').value='';filterChanged();$('query').focus();};
  function resetFilters(){filter='all';$('query').value='';$('category').value='';}
  $('reset').onclick=()=>{resetFilters();$('store').value='';filterChanged();};
  $('more').onclick=e=>{
    const index=limit;limit+=pageSize;render(false);
    if (!e.detail) $('list').children[index]?.querySelector('button').focus();
  };
  function receive(snapshot) {
    const category=$('category').value, store=$('store').value;
    const shops=Array.isArray(snapshot.shops)?snapshot.shops:[];
    $('store').innerHTML=option('','All stores')+shops.map(shop=>option(shop)).join('');
    $('store').hidden=shops.length<2;
    $('storeNote').hidden=$('store').hidden;
    $('scope').hidden=$('store').hidden;
    $('store').value=shops.length>1 && shops.includes(store)?store:'';
    all=snapshot.products.map(p=>({...p,search:norm([p.name,p.brand,p.category,p.variant,p.unit,p.pack,p.reason].join(' '))}))
      .sort((a,b)=>Number(!!b.newSince)-Number(!!a.newSince)||a.name.localeCompare(b.name,'en',{numeric:true,sensitivity:'base'}));
    groups=snapshot.categories.slice().sort((a,b)=>a.localeCompare(b));
    const options=groups.map(g=>option(g)).join('');
    $('category').innerHTML=option('','Category')+options;
    if(groups.includes(category)) $('category').value=category;
    $('group').innerHTML=options;
    $('brands').innerHTML=[...new Set(all.map(p=>p.brand).filter(Boolean))].sort().map(b=>option(b)).join('');
    $('catalog').hidden=!!window.orderDesk?.active();$('loading').hidden=true;
  }
  function accessError(error) {
    if (sheet.open) sheet.close();
    window.orderDesk?.reset();
    $('catalog').hidden=true;$('list').replaceChildren();all=[];groups=[];
    $('loading').hidden=false;$('retry').hidden=false;$('progress').textContent=error.message;
  }
  async function load(){
    if (loading||sheet.open) return;
    loading=true;$('refresh').disabled=true;$('retry').hidden=true;$('add').disabled=true;
    $('progress').textContent='Loading products…';
    try {receive(await rpc('read'));render(false);}
    catch(e){if(!all.length||e.status===403) accessError(e);else toast('Refresh failed. Showing your last confirmed list.');}
    finally{loading=false;$('refresh').disabled=false;$('add').disabled=false;}
  }
  $('refresh').onclick=$('retry').onclick=load;
  function readFields(){
    return {name:$('name').value.trim(),category:$('group').value,
      unit:$('unit').value==='other'?$('custom').value.trim():$('unit').value,brand:$('brand').value.trim(),pack:$('pack').value.trim()};
  }
  function nextValues(){
    if (action==='availability') return {active:!current.active,reason:current.active?$('form').elements.reason.value:''};
    return readFields();
  }
  function message(text,resolve){
    $('feedback').hidden=!text;$('error').textContent=text;
    $('resolve').textContent=resolve||'';$('resolve').hidden=!resolve;
  }
  function saveLabel(){
    return action==='add'?'Add product':action==='edit'?'Save changes':current.active?'Deactivate':'Reactivate';
  }
  function preview(){
    if(saving)return;
    message('');matchId='';$('save').disabled=false;
    $('save').textContent=saveLabel();
    const availability=action==='availability';
    $('customLabel').hidden=availability||$('unit').value!=='other';
    $('custom').required=!$('customLabel').hidden;
    const p={...(current||{active:true}),...nextValues()};
    const announce=action==='add'||(availability&&p.active);
    if(announce) p.newSince=true;
    $('example').innerHTML='<div class="sample'+(p.active?'':' inactive')+'">'+label({...p,name:p.name||'Product name'})+'</div>';
    $('hint').textContent=announce?'Featured in New items for one week.':!p.active?
      'Visible in search. Baristas cannot order it.':'Previous orders keep their original details.';
    if(availability||!p.name) return;
    function key(row){
      const name=norm(row.name), brand=norm(row.brand);
      return [row.category,name.startsWith(brand)?name:brand+name,norm(row.pack)].join('|');
    }
    const dup=all.find(row=>row.id!==current?.id && key(row)===key(p));
    if(dup){
      matchId=dup.id;
      message(dup.name+' already exists'+(dup.active?'.':' and is inactive.'),'Open existing product');
      $('save').disabled=true;
    }
  }
  function defaultUnit() {
    if(!chosenUnit) $('unit').value=$('group').value==='Syrups'?'bottle':/powder|coffee|ghirardelli/i.test($('group').value)?'bag':'each';
  }
  function open(mode,p=null) {
    if (saving||loading) return;
    action=mode;current=p;retry=null;chosenUnit=!!p;
    const availability=mode==='availability';
    $('form').reset();
    $('scope').textContent=Array.isArray(p?.shops)?'Changes apply to every store that carries this product.':'Changes apply to all stores.';
    $('fields').hidden=availability;$('availability').hidden=!availability;
    for(const input of $('fields').querySelectorAll('input,select')) input.disabled=availability;
    $('save').classList.toggle('pause',availability && p.active);
    $('title').textContent=availability?(p.active?'Deactivate product?':'Reactivate product?'):mode==='add'?'Add product':'Edit product';
    $('name').value=p?.name||'';
    $('group').value=p?.category||$('category').value||(groups.includes('Syrups')?'Syrups':groups[0]);
    $('unit').innerHTML=units.map(u=>option(u,u.charAt(0).toUpperCase()+u.slice(1))).join('')+option('other','Other…');
    if(p){
      $('unit').value=units.includes(p.unit)?p.unit:'other';
      $('custom').value=p.unit;
    }else defaultUnit();
    $('details').open=!!(p?.pack||p?.brand);
    $('brand').value=p?.brand||'';$('pack').value=p?.pack||'';
    if(availability){
      $('question').textContent=p.active?'Why is '+p.name+' unavailable?':'Make '+p.name+' available for ordering again?';
      $('reasons').hidden=!p.active;
    }
    preview();sheet.showModal();
    sheet.querySelector('.sheet-body').scrollTop=0;
    (availability?$('cancel'):$('name')).focus({preventScroll:true});
  }
  $('group').onchange=()=>{defaultUnit();preview();};
  $('unit').onchange=()=>{chosenUnit=true;preview();};
  $('form').oninput=preview;
  $('add').onclick=()=>open('add');
  $('list').onclick=e=>{
    const button=e.target.closest('button');
    if(!button)return;
    const p=get(button.closest('[data-id]').dataset.id);
    if(p)open(button.classList.contains('toggle')?'availability':'edit',p);
  };
  $('cancel').onclick=$('close').onclick=()=>{if(!saving)sheet.close();};
  sheet.oncancel=e=>{if(saving)e.preventDefault();};
  function showProduct(id,keepFilters=false){
    highlighted=id;
    if(!keepFilters){
      resetFilters();
      // A duplicate or a just-edited paused product must be discoverable.
      const row=get(id);
      if($('store').value && Array.isArray(row?.shops) && !row.shops.includes($('store').value)) $('store').value='';
      if($('store').value && !row?.active) $('query').value=row?.name||'';
    }
    render();
    if (!$('list').querySelector('.highlight')) {
      // Keep an Active or Inactive queue in place during seasonal changes.
      ($('store').value?$('store'):$('filters').querySelector('[aria-pressed=true]'))?.focus({preventScroll:true});
    } else $('list').querySelector('.highlight button')?.focus({preventScroll:true});
    window.scrollTo(0,0);
  }
  $('resolve').onclick=async()=>{
    const id=matchId||current?.id;sheet.close();
    if(!get(id)||!matchId)await load();
    if(get(id))showProduct(id);
  };
  function lock(value){
    saving=value;
    sheet.querySelector('.sheet-body').inert=value;
    for(const id of ['cancel','close','save']) $(id).disabled=value;
    $('save').textContent=value?'Saving…':saveLabel();
  }
  $('form').onsubmit=async e=>{
    e.preventDefault();if(saving||$('save').disabled)return;
    const fields={...nextValues(),...(current?{id:current.id,version:current.version}:{})};
    const signature=JSON.stringify([action,fields]);
    if(retry?.signature!==signature) retry={signature,payload:{...fields,requestId:crypto.randomUUID()}};
    lock(true);message('');
    try{
      const snapshot=await rpc(action,retry.payload);
      const saved=snapshot.products.find(p=>p.id===snapshot.changedId);
      if(!saved)throw Error('Save unconfirmed. Retry to check the product.');
      receive(snapshot);sheet.close();showProduct(saved.id,action==='availability');
      toast(saved.name+(action==='availability'?(saved.active?' is active again.':' is inactive.'):action==='add'?' added.':' updated.'));
    }catch(error){
      if(error.status===403)return accessError(error);
      matchId=error.matchId;
      message(error.message,matchId?'Open existing product':error.status===409?'Load latest product':'');
      if(error.status===409||error.status===400)retry=null;
    }finally{
      lock(false);
      if(sheet.open){
        $('save').disabled=!!matchId;
        if(retry)$('save').textContent='Retry save';
        $('feedback').scrollIntoView({block:'nearest'});
      }
    }
  };
  if (!window.orderDesk?.start(load,toast)) load();
})();
