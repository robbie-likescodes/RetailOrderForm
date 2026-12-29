(() => {
  'use strict';
  if (document.getElementById('desk').dataset.desk!=='on') return;
  const $ = id => document.getElementById(id);
  const esc = v => String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const {short,label,ref,keyFor} = SalesFiles;
  const kinds=['customers','items'];
  const names={customers:[],items:[]}, lists={customers:new Map(),items:new Map()};
  const picks={customers:new Map(),items:new Map()}, downloads=new Set();
  const date = new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
  const time = new Intl.DateTimeFormat('en-US',{hour:'numeric',minute:'2-digit',timeZone:'America/Anchorage'});
  const day = o=>date.format(new Date(o.date+'T12:00:00Z'));
  const count = (n,word)=>n.toLocaleString('en-US')+' '+word+(n===1?'':'s');
  const option = shop=>'<option>'+esc(shop)+'</option>';
  const active=()=>!$('desk').hidden;
  const small=matchMedia('(max-width: 919px)');
  const match=o=>SalesFiles.match(o,lists,picks,orders);
  let orders=[], selected='', loaded=false, loading=false, catalogStarted=false, loadCatalog, toast, generation=0;
  let reading=false, target, approved, error='', refreshed='';
  const current=()=>orders.find(o=>o.id===selected);
  function fetchOrders(){
    return new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(Error('No reply from Google. Refresh orders to retry.')),40000);
      const fail=()=>{clearTimeout(timeout);reject(Error('Could not load orders. Refresh to try again.'));};
      google.script.run.withFailureHandler(fail).withSuccessHandler(r=>{
        clearTimeout(timeout);
        if(!r?.ok) return reject(Object.assign(Error(r?.error||'Refresh to try again.'),{status:r?.status}));
        if(!Array.isArray(r.data?.orders)||!Array.isArray(r.data?.shops)) return fail();
        resolve(r.data);
      }).adminOrders();
    });
  }
  function reset(){
    generation++;loading=false;
    window.nameHelp?.reset();
    for(const id of ['filePanel','matchPanel','exportPanel']) if($(id).open)$(id).close();
    $('deskNav').hidden=$('desk').hidden=true;
    orders=[];selected='';approved=target=null;
    for(const k of kinds){names[k]=[];lists[k].clear();picks[k].clear();}
    for(const id of ['matches','matchLabel','qbRows','qbReview','qbSummary','fileStatus']) $(id).replaceChildren();
    downloads.clear();
  }
  function switchPage(desk){
    $('desk').hidden=!desk;
    $('showOrders').setAttribute('aria-pressed',desk);
    $('showProducts').setAttribute('aria-pressed',!desk);
    $('catalog').hidden=desk||!catalogStarted;
    $('loading').hidden=desk||catalogStarted;
    window.scrollTo(0,0);
    if(desk) refresh();
    else if(!catalogStarted){catalogStarted=true;loadCatalog();}
  }
  window.orderDesk={active,reset,manage,items:()=>names.items,append(text){
    if(reading)throw Error('Wait for the current import to finish.');
    const result=QuickLists.extendItems(names.items,text);
    names.items=result.items;
    lists.items=SalesFiles.index(names.items);
    render();
    if($('matchPanel').open && target){
      if(current()?.id!==target.orderId)$('matchPanel').close();
      else suggest();
    }
    return {added:result.added,first:result.first};
  },start(load,notify){
    toast=notify;loadCatalog=load;
    $('deskNav').hidden=false;
    $('showOrders').onclick=()=>{if(!active())switchPage(true);};
    $('showProducts').onclick=()=>{if(active())switchPage(false);};
    switchPage(!small.matches);
    return true;
  }};
  function status(){
    const bits=[names.customers.length?count(names.customers.length,'customer'):'',names.items.length?count(names.items.length,'item'):''].filter(Boolean);
    $('qbStatus').textContent=loading?'Refreshing orders…':(bits.length?bits.join(' · ')+' in this tab':'One Sales Order per delivery')+
      (refreshed?'  ·  Updated '+refreshed:'');
    $('fileStatus').textContent=bits.length?bits.join(' · ')+' loaded in this tab':'No lists loaded yet.';
    $('clearFiles').hidden=!bits.length;
    $('qbLists').textContent=bits.length?'Manage lists':'Import lists';
    $('qbError').hidden=!error;
    $('qbError').textContent=error;
    $('qbRefresh').disabled=loading;
  }
  async function refresh(){
    if(loading) return;
    const g=generation;
    loading=true;error='';status();
    if(!loaded) render();
    try {
      const data=await fetchOrders();
      if(g!==generation)return;
      const store=$('qbStore').value;
      $('qbStore').innerHTML='<option value="">All stores</option>'+data.shops.map(option).join('');
      if(data.shops.includes(store))$('qbStore').value=store;
      orders=data.orders;loaded=true;refreshed=time.format(new Date());
    } catch(e) {
      if(g!==generation)return;
      if(e.status===403){reset();$('loading').hidden=false;$('progress').textContent='Order access changed. Reopen Admin.';return;}
      error=e.message+(loaded?' The previous order list is shown.':'');
    } finally {
      if(g===generation){loading=false;render();}
    }
  }
  $('qbRefresh').onclick=refresh;
  function view(){
    const term=$('qbSearch').value.toLowerCase().trim(), store=$('qbStore').value, state=$('qbState').value;
    return orders.filter(o=>(!store||store===o.shop)&&(!term||[o.shop,label(o.id),ref(o),o.date,...o.lines.map(l=>l.name)]
      .some(v=>v.toLowerCase().includes(term)))&&(!state||
      (state==='done'?o.completedAt:state==='open'?!o.completedAt:state==='short'?o.lines.some(l=>short(l)>0):!match(o).issue)));
  }
  function selectOrder(id){
    selected=id;render();
    if(small.matches && current()){
      $('qbReview').focus({preventScroll:true});
      $('qbReview').scrollIntoView({block:'start'});
    } else $('qbRows').querySelector('[aria-current="true"]')?.focus({preventScroll:true});
  }
  function filter(){selected='';$('qbRows').scrollTop=0;render();}
  $('qbSearch').oninput=$('qbStore').onchange=$('qbState').onchange=filter;
  $('qbRows').onclick=e=>{
    const b=e.target.closest('button');
    if(!b)return;
    if(b.dataset.order)selectOrder(b.dataset.order);
    else{$('qbStore').value=$('qbState').value=$('qbSearch').value='';filter();}
  };
  $('qbRows').onkeydown=e=>{
    if(!['ArrowDown','ArrowUp'].includes(e.key)||!e.target.dataset.order)return;
    e.preventDefault();
    const row=e.key==='ArrowDown'?e.target.nextElementSibling:e.target.previousElementSibling;
    if(row?.dataset.order){selected=row.dataset.order;render();$('qbRows').querySelector('[aria-current="true"]').focus();}
  };
  function row(o){
    const n=o.lines.filter(l=>short(l)>0).length;
    const state=o.completedAt?'Delivered':o.departedAt?'En route':'Open';
    return '<button class="orderRow" data-order="'+esc(o.id)+'" aria-current="'+(o.id===selected)+'">'+
      '<span><strong>'+esc(o.shop)+'</strong><span class="state'+(o.completedAt?' done':'')+'">'+state+'</span></span>'+
      '<span>'+day(o)+' · '+time.format(new Date(o.createdAt))+'</span>'+
      '<span>'+esc(label(o.id))+(n?'<b>'+n+' short</b>':'')+(downloads.has(o.id)?'<b>File requested</b>':'')+'</span></button>';
  }
  function welcome(){
    const ready=names.customers.length&&names.items.length;
    return '<section class="welcome"><div class="kicker">Sales Orders</div><h2>'+
      (ready?'Your lists are ready':'Start with your QuickBooks lists')+'</h2>'+
      '<p>'+(ready?'Choose a completed delivery to check quantities and match products.':
        'Export customers and items from the same QuickBooks company. Drop the files here to match orders without retyping names.')+'</p>'+
      '<div class="dropBox"><strong>'+(ready?'Lists loaded in this tab':'Drop IIF or CSV lists here')+'</strong>'+
      '<p>'+(names.customers.length||names.items.length?count(names.customers.length,'customer')+' · '+count(names.items.length,'item'):'Your files stay in this tab.')+'</p>'+
      (ready?'<button class="primary" data-lists>Manage lists</button>':$('filePanel').querySelector('.filePick').outerHTML)+'</div>'+
      '<div class="steps"><div><b>Review deliveries</b><p>Compare requested and delivered quantities. Keep shortages in the review CSV.</p></div>'+
      '<div><b>Download a Sales Order</b><p>Use a compatible CSV or qbXML importer. Downloads leave your books unchanged.</p></div></div></section>';
  }
  function render(){
    status();
    const rows=view();
    if(!rows.some(o=>o.id===selected))selected=rows[0]?.id||'';
    $('qbCount').textContent=count(rows.length,'order');
    $('qbRows').innerHTML=rows.map(row).join('')||'<div class="noRows">'+(!loaded?(loading?'Loading orders…':'Orders unavailable'):
      orders.length?'<strong>No matches</strong><button>Clear filters</button>':'<strong>No orders yet</strong>Orders from all five stores will appear here.')+'</div>';
    const o=current();
    const pane=$('qbReview');
    const pos=pane.dataset.order===o?.id ? pane.querySelector('.lineItems')?.scrollTop : 0;
    pane.dataset.order=o?.id||'';
    pane.innerHTML=o?detail(o,match(o)):welcome();
    if(pos)pane.querySelector('.lineItems').scrollTop=pos;
  }
  const pick=(type,index,value,title)=>'<button class="pickName'+(value?'':' missing')+'" data-kind="'+type+'" data-place="'+index+
    '" aria-label="'+esc(title+' · '+(value||'Choose match'))+'">'+esc(value||(type==='items'?'Match item':'Choose customer'))+'</button>';
  function line(l,i,m){
    const delta=short(l), over=l.delivered>l.qty;
    const difference=delta>0||over;
    return '<tr class="'+(difference?'gap':'')+'"><td><strong>'+esc(l.name)+'</strong><small>'+
      esc([...new Set([l.brand,l.unit,l.pack].filter(Boolean))].join(' · '))+'</small>'+
      (difference?'<small class="exception">'+esc(over?'Over by '+(l.delivered-l.qty):l.reason||'Short delivery')+'</small>':'')+'</td>'+
      '<td data-col="Ordered">'+l.qty+'</td><td data-col="Delivered">'+(l.delivered??'Pending')+'</td>'+
      '<td data-col="Short">'+(delta??'—')+'</td><td data-col="QuickBooks item">'+
      (l.delivered===0?'Memo only':pick('items',i,m.items[i],l.name))+'</td></tr>';
  }
  function detail(o,m){
    const n=o.lines.filter(l=>short(l)>0).length, ready=!m.issue&&!error;
    return '<div class="orderTop"><div><h2>'+esc(o.shop)+'</h2><p>'+day(o)+' · '+esc(label(o.id))+' · Rev '+o.revision+'</p></div>'+
      '<div class="customer"><div class="kicker">QuickBooks customer</div>'+pick('customers',0,m.customer,o.shop)+'</div></div>'+
      '<div class="lineHead"><b>'+count(o.lines.length,'product')+'</b>'+(n?'<span class="exception">'+n+' short</span>':'')+
      '<button id="reviewCsv">Review CSV</button></div>'+
      '<div class="lineItems"><table><thead><tr><th>Product</th><th>Ordered</th><th>Delivered</th><th>Short</th><th>QuickBooks item</th></tr></thead>'+
      '<tbody>'+o.lines.map((l,i)=>line(l,i,m)).join('')+'</tbody></table></div>'+
      '<div class="orderFoot"><p aria-live="polite">'+esc(error?'Refresh orders before exporting.':m.issue||
        (downloads.has(o.id)?'File requested in this tab. Check for duplicates.':'Ready for review · '+count(m.filled,'filled line')))+'</p>'+
      '<button id="prepare" class="primary" '+(ready?'':'disabled')+'>Prepare Sales Order</button></div>';
  }
  function manage(){
    status();$('filePanel').showModal();
  }
  $('qbLists').onclick=manage;
  $('filePanel').onclose=()=>{
    $('pasteRows').value='';$('pastePanel').open=false;$('applyRows').disabled=true;
  };
  $('pasteRows').oninput=()=>{$('applyRows').disabled=!$('pasteRows').value.trim()||reading;};
  $('pastePanel').ontoggle=()=>{if($('pastePanel').open)$('pasteRows').focus();};
  $('applyRows').onclick=()=>readFiles([new Blob([$('pasteRows').value],{type:'text/plain'})],true);
  $('closeFiles').onclick=()=>$('filePanel').close();
  $('clearFiles').onclick=()=>{
    for(const kind of kinds){names[kind]=[];lists[kind].clear();picks[kind].clear();}
    render();$('filePanel').close();toast('Lists cleared from this tab.');
  };
  async function readFiles(files,spreadsheet=false) {
    if(reading||!files.length)return;
    const g=generation;
    reading=true;
    $('applyRows').disabled=$('clearFiles').disabled=true;
    try {
      if(files.length>2)throw Error('Choose one combined list or two separate files.');
      const next={};
      for(const file of files) {
        if(file.size>12*1024*1024)throw Error('Choose a file no larger than 12 MB.');
        const values=QuickLists.parse(QuickLists.decode(await file.arrayBuffer()),spreadsheet);
        for(const k of kinds)if(values[k].length){
          if(next[k])throw Error('Choose only one list of '+k+' at a time.');
          next[k]=values[k];
        }
      }
      if(g!==generation)return;
      for(const k of Object.keys(next)){
        names[k]=next[k];lists[k]=SalesFiles.index(next[k]);picks[k].clear();
      }
      render();$('filePanel').close();toast($('fileStatus').textContent);
    }catch(e){
      if(g!==generation)return;
      if(!$('filePanel').open)manage();
      $('fileStatus').textContent=e.message+' Existing lists are unchanged.';
      $('fileStatus').scrollIntoView({block:'nearest'});
    }finally{reading=false;$('clearFiles').disabled=false;$('pasteRows').oninput();}
  }
  for(const host of [$('filePanel'),$('desk')]){
    host.addEventListener('change',e=>{
      if(e.target.type!=='file')return;
      const files=Array.from(e.target.files);e.target.value='';readFiles(files);
    });
    host.ondragover=e=>{e.preventDefault();host.classList.add('dragging');};
    host.ondragleave=e=>{if(!host.contains(e.relatedTarget))host.classList.remove('dragging');};
    host.ondrop=e=>{e.preventDefault();host.classList.remove('dragging');readFiles(Array.from(e.dataTransfer.files));};
  }
  function beginMatch(b){
    const kind=b.dataset.kind;
    if(!names[kind].length)return manage();
    const o=current(), m=match(o), i=Number(b.dataset.place), l=o.lines[i], item=kind==='items';
    $('matchHelp').hidden=!item;
    target={kind,orderId:o.id,id:item?keyFor(l):o.shop,value:item?m.items[i]:m.customer};
    $('matchTitle').textContent=item?'Match item':'Match customer';
    $('matchLabel').textContent=(item?[l.name,l.unit,l.pack].filter(Boolean).join(' · '):o.shop)+' · Used across orders in this tab.';
    $('clearMatch').hidden=!target.value;
    $('matchSearch').placeholder='Search '+kind;
    $('matchSearch').value='';suggest();
    $('matchPanel').showModal();$('matchSearch').focus();
  }
  function suggest(){
    const words=$('matchSearch').value.toLowerCase().split(/\s+/);
    const options=names[target.kind].filter(s=>words.every(w=>s.toLowerCase().includes(w)));
    $('matches').innerHTML=options.slice(0,60).map(s=>'<button aria-pressed="'+(target.value===s)+'">'+esc(s)+'</button>').join('')+
      (options.length>60?'<p>Type to narrow the list.</p>':options.length?'':'<p>No match. Check the spelling or import an updated list.</p>');
  }
  function choose(value){
    picks[target.kind].set(target.id,value);
    $('matchPanel').close();
    render();
  }
  $('matchSearch').oninput=suggest;
  $('matchSearch').onkeydown=e=>{if(e.key==='Enter'&&$('matches').childElementCount===1)$('matches').querySelector('button')?.click();};
  $('matches').onclick=e=>{const b=e.target.closest('button');if(b)choose(b.textContent);};
  $('clearMatch').onclick=()=>choose('');
  $('closeMatch').onclick=()=>$('matchPanel').close();
  $('matchPanel').onclose=()=>{$('matches').replaceChildren();$('matchSearch').value='';target=null;};
  function formatHelp(){
    $('formatHint').textContent=$('qbFormat').value==='csv'?
      'In Transaction Pro for QuickBooks Desktop, choose Sales Order. Map RefNumber, Customer, TxnDate, Item, Quantity and Memo. Leave Rate blank for default pricing. Disable new customers and items. Skip matching reference numbers.':
      'Use an importer that accepts a qbXML SalesOrderAdd request through the Desktop SDK. The standard IIF import menu cannot read this file.';
  }
  function showExport(o){
    approved=o;
    $('exportTitle').textContent=o?'Download Sales Order':'Import into QuickBooks Desktop';
    $('qbInstructions').hidden=!!o;
    $('confirmFile').hidden=!o;
    $('qbSummary').hidden=!o;
    $('qbCheck').checked=false;$('qbDownload').disabled=true;
    if(o){
      const m=match(o);
      const misses=o.lines.filter(l=>short(l)>0);
      $('qbSummary').innerHTML='<strong>'+esc(o.shop)+' · '+day(o)+'</strong><p>'+esc(m.customer)+' · '+esc(ref(o))+' · Rev '+o.revision+'</p>'+
        '<p>'+count(m.filled,'filled line')+' at QuickBooks pricing. Quantities use the default QuickBooks units.</p>'+
        (misses.length?'<p class="caution">'+count(misses.length,'shortage')+' · Only delivered quantities become item lines. Zero fills are noted in the memo. Keep the review CSV for the full detail.</p>':'')+
        (downloads.has(o.id)?'<p class="caution">A file was already requested in this tab. Check for an existing Sales Order before importing again.</p>':'');
    }
    formatHelp();$('exportPanel').showModal();
  }
  $('qbGuide').onclick=()=>showExport(null);
  $('qbFormat').onchange=formatHelp;
  $('qbCheck').onchange=()=>$('qbDownload').disabled=!$('qbCheck').checked;
  $('closeExport').onclick=()=>$('exportPanel').close();
  $('exportPanel').onclose=()=>{approved=null;$('qbSummary').replaceChildren();};
  function saveFile(o,kind,body){
    const a=document.createElement('a'), xml=kind==='xml';
    const file=new Blob([body],{type:xml?'application/xml;charset=utf-8':'text/csv;charset=utf-8'});
    const url=URL.createObjectURL(file);
    a.download=[o.date,o.shop.replace(/\s/g,'-'),label(o.id),'r'+o.revision,kind==='review'?'review':'sales-order'].join('_')+(xml?'.qbxml':'.csv');
    a.href=url;document.body.append(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),60000);
  }
  $('qbDownload').onclick=()=>{
    const o=approved;
    if(!o||o!==current()||reading||!$('qbCheck').checked||$('qbDownload').disabled)return;
    $('qbDownload').disabled=true;
    const kind=$('qbFormat').value;
    try{
      saveFile(o,kind,SalesFiles.sales(o,match(o),kind));
      downloads.add(o.id);render();toast('Sales Order file requested. Check Downloads before importing.');
    }catch(e){toast(e.message);}
    $('exportPanel').close();
  };
  $('qbReview').onclick=async e=>{
    const b=e.target.closest('button');
    if(!b)return;
    if(b.hasAttribute('data-lists'))return manage();
    if(b.dataset.kind)return beginMatch(b);
    const o=current();
    if(!o)return;
    if(b.id==='reviewCsv')return saveFile(o,'review',SalesFiles.review(o,match(o)));
    if(b.id!=='prepare'||loading||match(o).issue||error)return;
    // Refresh the authenticated snapshot before opening a download dialog.
    // Only the final, immutable delivery may produce an accounting file.
    const before=match(o);
    b.disabled=true;b.textContent='Checking order…';
    await refresh();
    const latest=current();
    if(!active()||error||$('filePanel').open||$('matchPanel').open||$('exportPanel').open)return;
    if(reading||!latest||o.id!==latest.id||o.version!==latest.version||o.revision!==latest.revision||
      JSON.stringify(before)!==JSON.stringify(match(latest)))return toast('Order changed. Check the latest details first.');
    showExport(latest);
  };
})();
