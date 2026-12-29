(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const guide=$('nameGuide'), desk=window.orderDesk;
  const items=()=>desk?.items()||[];
  function search(){
    const query=$('lookupNames').value.trim().toLowerCase();
    const terms=query.split(/\s+/);
    const results=$('lookupResults');
    results.replaceChildren();
    if(!query){
      const n=items().length;
      $('lookupCount').textContent=n?n.toLocaleString('en-US')+' item names in this tab.':'Import a list or add verified names below to search here.';
      return;
    }
    const matches=items().filter(name=>terms.every(word=>name.toLowerCase().includes(word)));
    $('lookupCount').textContent=!matches.length?'No matches in this tab. Check the full name in QuickBooks below.':
      matches.length>30?'First 30 of '+matches.length+' matches. Type another word to narrow the list.':
      matches.length+' full name'+(matches.length===1?'':'s')+' found. Select a name to copy it.';
    for(const name of matches.slice(0,30)){
      const b=document.createElement('button'), path=document.createElement('span'), action=document.createElement('span');
      b.type='button';path.textContent=name;action.textContent='Copy';
      b.append(path,action);
      b.onclick=async()=>{
        try{
          await navigator.clipboard.writeText(name);
          action.textContent='Copied';
          setTimeout(()=>action.textContent='Copy',2000);
        }catch{
          // Some browsers prohibit programmatic clipboard writes in an embedded app.
          const range=document.createRange();range.selectNodeContents(path);
          const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);
          $('lookupCount').textContent='Full name selected. Use Ctrl+C or your device’s Copy action.';
        }
      };
      results.append(b);
    }
    results.scrollTop=0;
  }
  function page(item){
    $('bulkHelp').setAttribute('aria-pressed',String(!item));
    $('singleHelp').setAttribute('aria-pressed',String(item));
    $('bulkSteps').hidden=item;$('itemSteps').hidden=!item;
    if(item && desk)search();
    $('guideScroll').scrollTop=0;
  }
  function clear(){
    for(const node of guide.querySelectorAll('details'))node.open=false;
    $('lookupResults').replaceChildren();
    $('lookupNames').value=$('newNames').value=$('appendStatus').textContent='';
    $('checkedNames').checked=false;$('addNames').disabled=true;
  }
  function open(topic){
    if(guide.open)return;
    clear();
    const inFiles=$('filePanel').open, inMatch=$('matchPanel').open, inForm=$('sheet').open;
    const load=desk&&!inFiles&&!inMatch;
    $('lookupArea').hidden=$('appendPanel').hidden=!desk;
    $('guideNext').textContent=inFiles?'Back to lists':inMatch?'Back to matches':load?'Import lists':inForm?'Back to product':'Done';
    $('guideScope').textContent=desk?'Your lists and matches stay in this tab.':'Only approved order reviewers can load lists and match orders.';
    $('guideNext').onclick=()=>{guide.close();if(load)desk.manage();};
    if(inForm && desk && items().length)$('lookupNames').value=$('name').value.trim();
    page(topic==='item');
    guide.showModal();
    $('guideScroll').scrollTop=0;
  }
  document.querySelectorAll('a[data-guide]').forEach(a=>{
    a.onclick=e=>{e.preventDefault();open(a.dataset.guide);};
  });
  $('bulkHelp').onclick=()=>page(false);
  $('singleHelp').onclick=()=>page(true);
  $('nameClose').onclick=()=>guide.close();
  guide.onclose=clear;
  $('lookupNames').oninput=search;
  $('jumpAppend').onclick=()=>{
    $('appendPanel').open=true;
    $('newNames').focus({preventScroll:true});
    $('appendPanel').scrollIntoView({block:'center'});
  };
  $('newNames').oninput=()=>{
    $('checkedNames').checked=false;$('addNames').disabled=true;
    $('appendStatus').textContent='';
  };
  $('checkedNames').onchange=()=>$('addNames').disabled=!$('newNames').value.trim()||!$('checkedNames').checked;
  $('addNames').onclick=()=>{
    if(!desk||!$('checkedNames').checked||$('addNames').disabled)return;
    try{
      const {added,first}=desk.append($('newNames').value);
      $('newNames').value='';$('newNames').oninput();
      $('lookupNames').value=first;search();
      $('appendStatus').textContent=(added?added+' new name'+(added===1?'':'s')+' added.':'Already in your list.')+
        ' Existing matches kept. Check the item on your order.';
      $('appendStatus').classList.remove('invalid');
    }catch(e){
      $('appendStatus').textContent=e.message;
      $('appendStatus').classList.add('invalid');
    }
    $('appendStatus').scrollIntoView({block:'nearest'});
  };
  window.nameHelp={reset(){if(guide.open)guide.close();clear();}};
  // The Apps Script host owns the address. Query only its public guide selector.
  google.script.url?.getLocation(location=>{
    const topic=location?.parameter?.guide;
    if((topic==='names'||topic==='item')&&!document.querySelector('dialog[open]'))open(topic);
  });
})();
