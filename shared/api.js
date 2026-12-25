(() => {
  'use strict';
  // Static copies stay inert, even if opened with an old role link.
  if (document.documentElement.dataset.pilot !== 'local' ||
      location.protocol !== 'http:' || location.hostname !== '127.0.0.1') return;
  const roles = ['barista', 'driver', 'manager'];
  const role = location.pathname.split('/')[1];
  if (!roles.includes(role)) return;
  const key = 'lake-access-' + role;
  // One role per tab. A new link must never fall back to a previous role key.
  const fragment = location.hash.slice(1);
  const explicitLink = location.href.includes('#') || !!location.search;
  if (explicitLink) history.replaceState(null, '', location.pathname);
  for (const other of roles) {
    if (other !== role || explicitLink) sessionStorage.removeItem('lake-access-' + other);
  }
  // A link to the same page with a different fragment does not normally reload.
  window.addEventListener('hashchange', () => location.reload());
  const token = explicitLink ? fragment : sessionStorage.getItem(key) || '';
  if (!/^[a-zA-Z0-9_-]{43}$/.test(token)) return;
  window.addEventListener('pageshow', event => {
    if (event.persisted && sessionStorage.getItem(key) !== token) location.reload();
  });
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
    // Only retain a link for reload after the server validates it for this role.
    if (!action && response.ok) sessionStorage.setItem(key, token);
    if (!action && response.status === 403) sessionStorage.removeItem(key);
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
