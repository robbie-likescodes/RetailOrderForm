"""Build a private, single-page rehearsal with no network or device storage."""
import json
import sys
from pathlib import Path
import re

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_pilot_dialog import ROOT, ROLES, build as build_dialog, source


def section(code, name):
    """Only pull pure state functions, never Apps Script services or identities."""
    match = re.search(r'^function ' + name + r'\(.*?^\}', code, re.M | re.S)
    if not match:
        raise ValueError(f"Missing {name}")
    return match.group()


def literal(value):
    return json.dumps(value, separators=(',', ':')).replace('<', r'\u003c')


from pilot_header import masthead


def bundle(initial_role=None, wordmark=None):
    if initial_role is not None and initial_role not in ROLES:
        raise ValueError("Invalid initial role")
    catalog = json.loads(source('pilot/catalog.json'))
    keys = ['id', 'name', 'category', 'unit', 'pack', 'brand', 'variant']
    products = [{k: item[k] for k in keys} for item in catalog['products']
                if item.get('active') and item['category'] in catalog['categories']
                and 'Lake Otis' in item.get('shops', catalog['shops'])]
    data = {'products': products, 'staff': ['Test Barista', 'Shift Lead']}
    code = source('bound-script/Pilot.gs')
    logic = '\n'.join(section(code, name) for name in ('pilotRequire_', 'pilotSignature_', 'pilotProcess_'))
    logic += '\n' + section(source('bound-script/PilotEvents.gs'), 'pilotApply_')
    ui = build_dialog()
    head = ui.split('  <div role="alert" class="warning" id="storage"')[0]
    # Mount in the host document so local files and previewers do not need
    # nested iframe access or same-origin permissions. Keep each role isolated.
    head = (head.replace("Use sample orders only. Switch roles to follow the same order from the shop to the warehouse and back.", "Switch roles to follow one practice order. Nothing here goes to a store or the warehouse.")
            .replace('body {height:100vh;display:flex;flex-direction:column}', 'body {min-height:100vh}')
            .replace('  nav ', '  body > nav ')
            .replace('  main ', '  body > main ')
            .replace('iframe {width:100%;flex:1;min-height:0;border:0}', CSS)
            .replace('    <button data-role="barista"><span>1', SAMPLE + '\n    <button data-role="barista"><span>1'))
    # Keep each existing app as a function. Only the outer event bindings and
    # connectivity checks differ in the one-page, offline version.
    apps = []
    styles = {}
    for role in ROLES:
        styles[role] = source(role + '/styles.css')
        body = source(role + '/app.js')
        body = body.replace('document.addEventListener(', 'listen(document,')
        body = body.replace('window.addEventListener(', 'listen(window,')
        body = body.replace('navigator.onLine', 'true')
        apps.append(role + ':function(Portal,localStorage,listen,setInterval){\n' + body + '\n}')
    # Note suggestions are separate from the approved catalog and pick lists.
    suggestions = json.loads(source('pilot/office-requests.json'))
    script = ('const catalog=' + literal(data) + ';\n' + logic + '\n' +
              'const officeRequests=' + literal(suggestions) + ';\n' +
              'const styles=' + literal(styles) + ';\nconst apps={\n' + ',\n'.join(apps) + '\n};\n' +
              source('tools/manager_sample.js') + '\n' + BRIDGE)
    if re.search(r'</script|https?://|\bfetch\(|google\.script|SpreadsheetApp|PropertiesService', script, re.I):
        raise ValueError('Review the offline bundle before sharing.')
    landing = 'open(' + literal(initial_role) + ');' if initial_role else ''
    entry = ('if (window.location?.hash === "#driver") { loadSample(); open("driver"); } '
             'else if (window.location?.hash === "#new-items") { loadNewItems(); open("barista"); } '
             'else if (window.location?.hash === "#request-again") { loadPreviousDelivery(); open("barista"); } '
             'else if (window.location?.hash === "#manager") { open("manager"); } else { ' + landing + ' }')
    return masthead(head, wordmark) + HOST + script + '\n' + entry + '\n})();\n</script></body></html>\n'


CSS = """
  body > main {width:min(100%,600px);padding:clamp(24px,5vh,55px) 20px 14px}
  body > main button {box-shadow:0 2px 3px #21352a08;line-height:1.4}
  body > main button > span:nth-child(2) {font-size:17px}
  body > main button > span:first-child {min-width:20px}
  body > main button:focus-visible {outline-offset:3px}
  body > main small {margin-top:3px}
  body > main button:hover {box-shadow:0 3px 10px #1847341a}
  #app .d-flow .d-sticky {top:0}
  #app .ba {--ba-sticky-top:0px}
  #reset-note {font-size:13px;text-align:center;color:var(--muted);padding:10px 12px}
  #sample {background:var(--green);color:white;border-color:var(--green)}
  #sample span {color:white}
  #sample small {color:#d3f2e4}
  main .eyebrow {margin-top:23px}
  @media print {body > nav,#reset-note{display:none!important}}
"""
SAMPLE = """    <button id="sample"><span aria-hidden="true">→</span><span>Try the six-item order<small>On the ice line, choose Partial, enter 4 and select Out of stock. Save, then open Manager to check the shortage.</small></span></button>
    <p class="eyebrow">Or choose a role</p>"""
HOST = """  <div id="app" hidden></div>
  <div id="reset-note">Practice orders reset on reload.</div>
  <div id="notice" role="status" hidden></div>
  <style id="role-style"></style>
<script>
(() => {
'use strict';
"""
BRIDGE = r"""
let snapshot = '{"orders":[],"receipts":[]}';
const storage = {load:()=>JSON.parse(snapshot), save:data=>{ snapshot=JSON.stringify(data); }};
const drafts = new Map();
const driverDrafts = new Map();
const memory = {
  getItem:k=>drafts.get(k) ?? null,
  setItem:(k,v)=>drafts.set(k,v),
  removeItem:k=>drafts.delete(k)
};
let sequence = 0;
// IDs only need to be unique inside this one in-memory rehearsal.
const makeId = () => String(++sequence).padStart(13,'0') + '-demo';
const Utilities = {getUuid:makeId};
const request = (role,action='read',payload={}) =>
  pilotProcess_(storage,()=>catalog,role,action,payload);
const day = new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Anchorage',year:'numeric',month:'2-digit',day:'2-digit'});
const stamp = new Intl.DateTimeFormat('en-US',{timeZone:'America/Anchorage',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',second:'2-digit'});
const today = () => day.format(new Date());
// Only the explicit demonstration marks existing products as newly available.
function loadNewItems() {
  for (const p of catalog.products) {
    if (p.id === '380' || p.id === '470') p.newSince = today();
  }
}
const sample = {
  requestId:'lake-otis-sample',date:today(),staff:'Test Barista',
  notes:'Please put the ice in the freezer.',
  items:[['7',6],['295',1],['18',2],['140',3],['8',2],['425',2]].map(([id,qty])=>({id,qty}))
};
// The fixed driver demo has its own morning timestamp. Manual orders use now.
const loadSample = () => pilotProcess_(storage,()=>catalog,'barista','create',sample,
  undefined,()=>new Date(sample.date+'T14:00:00Z'));
// This optional rehearsal creates yesterday's closed delivery in memory.
// Anchor the calendar arithmetic to the Anchorage date, including DST changes.
function loadPreviousDelivery() {
  const morning = new Date(today()+'T14:00:00Z');
  morning.setUTCDate(morning.getUTCDate()-1);
  let minute = 0;
  const clock = () => new Date(morning.getTime() + minute++ * 60000);
  const lines = [
    {id:'353',qty:1,received:0}, // Lemon
    {id:'195',qty:3,received:1}, // Silver Sharpie
    {id:'7',qty:6,received:6}    // Ice
  ];
  let order = pilotProcess_(storage,()=>catalog,'barista','create',{
    requestId:makeId(),staff:'Test Barista',date:day.format(morning),
    items:lines.map(({id,qty})=>({id,qty}))
  },undefined,clock);
  function driver(action,fields={}) {
    order = pilotProcess_(storage,()=>catalog,'driver',action,{
      requestId:makeId(),orderId:order.id,version:order.version,...fields
    },undefined,clock);
  }
  for (const line of lines) driver('pick',{
    productId:line.id,qty:line.received,reason:line.received<line.qty ? 'Out of stock' : ''
  });
  driver('depart');
  for (const line of lines) driver('deliver',{productId:line.id,qty:line.received});
  driver('finish');
}
const nav = document.querySelector('nav');
const notice = document.getElementById('notice');
let stop, timer;
let firstOpen=true;
function open(role) {
  if (!Object.prototype.hasOwnProperty.call(apps,role)) return;
  if (stop) stop.abort();
  stop = new AbortController();
  clearTimeout(timer);
  notice.hidden=true;
  document.querySelector('main').hidden=true;
  nav.hidePopover?.();
  nav.hidden=false;
  const switcher=document.getElementById('pilotRole');
  if(switcher){switcher.hidden=false;switcher.textContent=role[0].toUpperCase()+role.slice(1);}
  for (const button of nav.querySelectorAll('button')) {
    button.disabled=button.dataset.role===role;
    if (button.disabled) button.setAttribute('aria-current','page');
    else button.removeAttribute('aria-current');
  }
  document.getElementById('role-style').textContent=styles[role];
  const el=document.createElement('div');
  el.id='app';
  document.getElementById('app').replaceWith(el);
  window.scrollTo(0,0);
  window.Portal = {
    officeRequests:role==='barista' ? officeRequests : undefined,
    startNewOrder:firstOpen && role==='barista' && ['#request-again','#new-items'].includes(window.location?.hash),
    managerExample:role==='manager'?()=>managerSample(catalog,today()):undefined,
    startManagerExample:firstOpen && window.location?.hash==='#manager',
    el, temporary:true, sampleOrder:loadSample, driverDrafts:role==='driver' ? driverDrafts : undefined,
    id:makeId, day:today, time:iso=>iso?stamp.format(new Date(iso)):'—',
    esc:value=>String(value ?? '').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch])),
    read:async()=>request(role), send:async(action,payload)=>request(role,action,payload),
    toast:text=>{
      notice.textContent=text;notice.hidden=false;clearTimeout(timer);
      timer=setTimeout(()=>notice.hidden=true,3500);
    }
  };
  firstOpen=false;
  const listen=(target,type,fn)=>{
    if(type!=='online' && type!=='offline') target.addEventListener(type,fn,{signal:stop.signal});
  };
  // No other clients can change in-memory orders while this role is active.
  apps[role](window.Portal,memory,listen,()=>{});
}
document.getElementById('sample').addEventListener('click',()=>{
  loadSample();
  open('driver');
});
document.querySelectorAll('button[data-role]').forEach(b=>b.addEventListener('click',()=>open(b.dataset.role)));
"""

if __name__ == '__main__':
    output = ROOT.parent / 'Lake_Otis_Pilot.html'
    output.write_text(bundle(), encoding='utf-8')
    print(f'Wrote {output} ({output.stat().st_size:,} bytes)')
