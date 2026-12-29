(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = v => String(v ?? '').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const icons = {
    search:'M20 20l-5-5 M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0',
    filter:'M3 7h4m4 0h10M3 17h10m4 0h4 M11 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0 M17 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
    refresh:'M20 11a8 8 0 1 0-2 6M20 5v6h-6',
    close:'M6 6l12 12 M18 6L6 18', down:'M6 9l6 6 6-6', plus:'M12 5v14 M5 12h14',
    syrup:'M10 3h4v5c0 2 3 2 3 5v7q0 1-1 1H8q-1 0-1-1v-7c0-3 3-3 3-5zM10 6h4M7 13h10M7 18h10',
    powder:'M6 3h12l-1 5 2 12q0 1-1 1H6q-1 0-1-1L7 8z M7 7h10M7 17h10 M14 12a2 2 0 1 1-4 0 2 2 0 0 1 4 0',
    cold:'M7 3h9v3l3 5v10H5V11l2-5z M7 6h9M5 11h14M15 11l-3-5m3 5v10M8 15h4',
    cup:'M5 8h14l-2 13H7zM4 8h16l-1-3H5z M7 5V3h10v2 M6 12h12M7 17h10',
    box:'M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10M8 5l9 4v4'
  };
  const icon = k => '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="'+icons[k]+'"/></svg>';
  for (const span of document.querySelectorAll('[data-icon]')) span.innerHTML=icon(span.dataset.icon);
  const units = ['bottle','bag','each','box','case','pack','jug','roll','sheet','container','pound','gallon','1 Liter','750mL','unit'];
  const norm = v => v.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
  const option = (v,label=v) => '<option value="'+esc(v)+'">'+esc(label)+'</option>';
  const details = p => [...new Set([p.brand,p.unit,p.pack].filter(x=>x && !p.name.toLowerCase().includes(x.toLowerCase())))].join(' · ');
  const label = p => {
    const kind=/syrup|lotus|coloring|beverage/i.test(p.category)?'syrup':/powder|coffee|chai|tea|ghirardelli/i.test(p.category)?'powder':
      /dairy|milk|cold/i.test(p.category)?'cold':/cups|lids/i.test(p.category)?'cup':'box';
    const meta=[p.category,details(p)].filter(Boolean).join(' · ');
    return '<span class="symbol '+kind+'">'+icon(kind)+'</span><span class="copy"><span class="name">'+esc(p.name)+
      (p.active && p.newSince ? '<span class="new">New</span>' : '')+'</span><span class="meta">'+esc(meta)+'</span>'+
      (!p.active ? '<span class="reason">'+esc(p.reason)+'</span>' : '')+'</span>';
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
    const query=$('query').value.trim(), cat=$('category').value;
    $('clear').hidden=!query;
    $('filterLabel').textContent=cat||'Category';
    $('category').parentElement.classList.toggle('chosen',!!cat);
    for (const b of $('filters').querySelectorAll('button')) b.setAttribute('aria-pressed',String(b.dataset.filter===filter));
    const words=query.split(/\s+/).map(norm).filter(Boolean);
    const rows=all.filter(p=>(!cat||cat===p.category) && (filter==='all'||(filter==='active')===p.active) &&
      words.every(w=>p.search.includes(w)));
    if (highlighted) rows.sort((a,b)=>Number(b.id===highlighted)-Number(a.id===highlighted));
    $('total').textContent=rows.length+' product'+(rows.length===1?'':'s');
    $('list').innerHTML=rows.slice(0,limit).map(p=>
      '<div class="item'+(p.active?'':' inactive')+(highlighted===p.id?' highlight':'')+'" data-id="'+esc(p.id)+'">'+
      '<button class="label" type="button" aria-label="Edit '+esc(p.name)+' · '+esc(details(p))+'">'+label(p)+'</button>'+
      '<button class="toggle" type="button" role="switch" aria-checked="'+p.active+'" aria-label="'+esc(p.name)+' active" title="'+
      (p.active?'Deactivate':'Reactivate')+'"></button></div>').join('');
    $('empty').hidden=rows.length>0;
    $('reset').hidden=!(cat||query||filter!=='all');
    $('emptyText').textContent=filter==='inactive' && !query && !cat ? 'All products are active.' : 'Try another name or category.';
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
  $('filters').onclick=e=>{const tab=e.target.closest('[data-filter]');if(tab){filter=tab.dataset.filter;filterChanged();}};
  $('clear').onclick=()=>{$('query').value='';filterChanged();$('query').focus();};
  function resetFilters(){filter='all';$('query').value='';$('category').value='';}
  $('reset').onclick=()=>{resetFilters();filterChanged();};
  $('more').onclick=e=>{
    const index=limit;limit+=pageSize;render(false);
    if (!e.detail) $('list').children[index]?.querySelector('button').focus();
  };
  function receive(snapshot) {
    const category=$('category').value;
    all=snapshot.products.map(p=>({...p,search:norm([p.name,p.brand,p.category,p.variant,p.unit,p.pack,p.reason].join(' '))}))
      .sort((a,b)=>Number(!!b.newSince)-Number(!!a.newSince)||a.name.localeCompare(b.name,'en',{numeric:true,sensitivity:'base'}));
    groups=snapshot.categories.slice().sort((a,b)=>a.localeCompare(b));
    const options=groups.map(g=>option(g)).join('');
    $('category').innerHTML=option('','All categories')+options;
    if(groups.includes(category)) $('category').value=category;
    $('group').innerHTML=options;
    $('brands').innerHTML=[...new Set(all.map(p=>p.brand).filter(Boolean))].sort().map(b=>option(b)).join('');
    $('catalog').hidden=false;$('loading').hidden=true;
  }
  function accessError(error) {
    if (sheet.open) sheet.close();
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
    if(!keepFilters)resetFilters();
    render();
    if (!$('list').querySelector('.highlight')) {
      // Keep an Active or Inactive queue in place during seasonal changes.
      $('filters').querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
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
  load();
})();
