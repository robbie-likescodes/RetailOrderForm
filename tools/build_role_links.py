"""Build two pinned versions of one standalone pilot with shared Script Properties.

Write only to private build directories. The staff version contains link
digests, never raw links. Only the company version includes Admin and Manager.
"""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import re

from build_offline_preview import literal, section
from build_pilot_dialog import source
from build_shared_pilot import build as build_base
from pilot_header import logo


def role_page(roles, wordmark=None):
    staff = 'barista' in roles
    shops = json.loads(source('pilot/catalog.json'))['shops']
    styles = {r: source(r+'/styles.css') for r in roles}
    apps = ',\n'.join(r+':function(Portal,localStorage){\n'+source(r+'/app.js')+'\n}' for r in roles)
    if re.search(r'</script', apps, re.I):
        raise ValueError('Unexpected script terminator')
    suggestions = json.loads(source('pilot/office-requests.json')) if staff else []
    call = ('run.staffLink(role,token,action,JSON.parse(JSON.stringify(payload)),shop);' if staff
            else "if(action!=='read') return failed(); run.managerOrders();")
    start = ("const key=new Promise(done=>google.script.url.getLocation(loc=>done(String(loc.hash||'').replace(/^#/,''))));"
             "if(role==='barista')showStores();else start('');" if staff else 'start();')
    # The office shell never sees a staff link, reads a URL fragment or mounts a store picker.
    template = 'shared-pilot/RolePage.html' if staff else 'shared-pilot/OfficePage.html'
    return logo(source(template)
                .replace('/* BASE_STYLE */',source('shared/branding.css'))
                .replace('/* ROLE_STYLES */ {}',literal(styles))
                .replace('/* ROLE_APPS */',apps)
                .replace('/* SHOP_NAMES */ []',literal(shops))
                .replace('/* OFFICE_REQUESTS */ []',literal(suggestions))
                .replace('/* CALL_SERVER */',call)
                .replace('/* START_PAGE */',start),wordmark)


def build_roles(domain, owner, tokens, wordmark=None, item_hints=None):
    domain, owner = domain.strip().lower(), owner.strip().lower()
    if not domain or not re.fullmatch(r'[^@\s]+@'+re.escape(domain), owner):
        raise ValueError('Set the approved owner address for this Workspace')
    if (set(tokens) != {'barista','driver'} or len(set(tokens.values())) != 2 or
            not all(re.fullmatch(r'[A-Za-z0-9_-]{43}', k) for k in tokens.values())):
        raise ValueError('Supply two distinct, securely generated staff links')
    digests = {r:base64.urlsafe_b64encode(hashlib.sha256(k.encode()).digest()).decode().rstrip('=')
               for r,k in tokens.items()}
    base = build_base(wordmark,admin_domain=domain,all_stores=True)
    catalog = json.loads(source('pilot/catalog.json'))
    shops = catalog['shops']
    if not shops or len(shops) != len(set(shops)) or 'Lake Otis' not in shops:
        raise ValueError('Check the pilot store list')
    server = base['Code.gs']
    source_server = source('shared-pilot/Server.gs')
    logic = server.split(source_server)[0]
    # No domain, manager roster, Google identity or catalog mutation RPC in the staff version.
    logic = re.sub(r'^const ADMIN_DOMAIN_ = .*?;\n','',logic,flags=re.M)
    common = (logic + "\nconst SHARED_KEY_ = 'lake.shared.v1.';\nconst PILOT_SHOPS_ = " + literal(shops) + ";\n" +
              section(source_server,'sharedFailure_')+'\n'+source('shared-pilot/LinkCommon.gs'))
    staff = (common+'\nconst STAFF_DIGESTS_ = '+literal(digests)+';\n'+
             source('shared-pilot/StaffOrders.gs')+'\n'+source('shared-pilot/StaffLinks.gs'))
    private = (common+'\nconst ADMIN_DOMAIN_ = '+literal(domain)+';\nconst PILOT_OWNER_ = '+literal(owner)+';\n'+
               "const SHARED_ROLES_ = ['barista','driver','manager'];\n"+
               '\n'.join(section(source_server,n) for n in ('sharedIdentity_','adminIdentity_','sharedAdmin'))+
               '\n'+source('shared-pilot/OfficeLinks.gs'))
    # The optional mapping snapshot belongs in private office output only.
    private += '\nconst OFFICE_ITEM_HINTS_ = ' + literal(item_hints or {}) + ';\n'
    links = '<nav id="deskNav" aria-label="Admin" hidden><button id="showOrders">QuickBooks</button><button id="showProducts">Products</button></nav>'
    scripts = '\n'.join(source('admin/'+f+'.js') for f in ('lists','sales','desk','names','app'))
    admin = logo(source('admin/index.html').replace('<!-- DESK_NAV -->',links)
                 .replace('<!-- ORDER_DESK -->',source('admin/desk.html')+source('admin/names.html'))
                 .replace('<!-- NAMES_LINK -->','<a href="#nameGuide" data-guide="item">QuickBooks names</a>')
                 .replace('<!-- ITEM_HELP -->','<a href="#nameGuide" data-guide="item">Find the exact QuickBooks name</a>')
                 .replace('/* STYLE */',source('admin/styles.css')+'\n'+source('admin/desk.css')+'\n'+source('admin/names.css'))
                 .replace('/* CLIENT */',scripts),wordmark)
    manifest = json.loads(base['appsscript.json'])
    manifest['webapp']={'executeAs':'USER_DEPLOYING','access':'ANYONE_ANONYMOUS'}
    manifest['oauthScopes']=[]
    return {'staff':{'Code.gs':staff, 'Pilot.html':role_page(('barista','driver'),wordmark),
                     'appsscript.json':json.dumps(manifest,indent=2)+'\n'},
            'office':{'Code.gs':private, 'Pilot.html':role_page(('manager',),wordmark),
                      'Admin.html':admin, 'appsscript.json':base['appsscript.json']}}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output',type=Path)
    parser.add_argument('--wordmark',type=Path)
    args = parser.parse_args()
    tokens={role:os.environ[role.upper()+'_LINK_KEY'] for role in ('barista','driver')}
    files=build_roles(os.environ['PILOT_DOMAIN'],os.environ['PILOT_OWNER'],tokens,args.wordmark)
    for name,entries in files.items():
        dest=args.output/name
        dest.mkdir(exist_ok=True,parents=True,mode=0o700)
        for filename,body in entries.items():
            (dest/filename).write_text(body,encoding='utf-8')
