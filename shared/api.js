(() => {
  'use strict';
  // Static copies stay inert, even if opened with an old role link.
  if (document.documentElement.dataset.pilot !== 'local' ||
      location.protocol !== 'http:' || location.hostname !== '127.0.0.1') return;
  const role = location.pathname.split('/')[1];
  if (!['barista', 'driver', 'manager'].includes(role)) return;
  const key = 'lake-access-' + role;
  if (/^#[a-zA-Z0-9_-]{43}$/.test(location.hash)) {
    sessionStorage.setItem(key, location.hash.slice(1));
    history.replaceState(null, '', location.pathname);
  }
  const token = sessionStorage.getItem(key) || '';
  if (!token) return;
  document.getElementById('app').textContent = 'Loading orders…';
  const zone = 'America/Anchorage';
  const day = new Intl.DateTimeFormat('sv-SE',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'});
  const stamp = new Intl.DateTimeFormat('en-US',{timeZone:zone,month:'short',day:'numeric',hour:'numeric',minute:'2-digit',second:'2-digit'});
  const esc = value => String(value ?? '').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  let timer;
  async function request(action, payload) {
    const opts = {method: action ? 'POST' : 'GET', cache:'no-store', redirect:'error', mode:'same-origin', headers:{'Authorization':'Bearer '+token}};
    if(action){
      opts.headers['Content-Type']='application/json';
      opts.body=JSON.stringify({action,payload});
    }
    const response = await fetch('/api/'+role, {...opts,signal:AbortSignal.timeout(12000)});
    const data=await response.json();
    if(!response.ok)throw Object.assign(new Error(data.error||'Request failed.'),{status:response.status});
    return data;
  }
  window.Portal = {
    el:document.getElementById('app'), esc, id:()=>crypto.randomUUID(),
    day:()=>day.format(new Date()), time:iso=>iso?stamp.format(new Date(iso)):'—',
    read:()=>request(), send:request, toast:text=>{
      const el=document.getElementById('notice');
      el.textContent=text;el.hidden=false;clearTimeout(timer);
      timer=setTimeout(()=>el.hidden=true,4400);
    }
  };
})();
