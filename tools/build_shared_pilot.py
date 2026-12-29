"""Build a small, independent Google Apps Script test app.

No private configuration or live sheet IDs belong in the generated sources.
"""
import argparse
import json
import re
from pathlib import Path
from build_pilot_dialog import ROOT, ROLES, source
from build_offline_preview import section, literal

from pilot_header import masthead

def build(wordmark=None, admin_domain='', all_stores=False):
    admin_domain = admin_domain.strip().lower()
    if admin_domain and not re.fullmatch(r'(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}', admin_domain):
        raise ValueError('Use an exact Google Workspace domain without an @ or wildcard')
    catalog = json.loads(source('pilot/catalog.json'))
    ids = {'18','140','295','7','8','425','406'}
    products = []
    for product in catalog['products']:
        if not product['active'] or product['category'] not in catalog['categories']:
            continue
        if not admin_domain and product['id'] not in ids:
            continue
        stores = product.get('shops', catalog['shops'])
        if not isinstance(stores, list) or not set(stores).issubset(catalog['shops']):
            raise ValueError('Check the stores assigned to this product')
        if not all_stores and 'Lake Otis' not in stores:
            continue
        row = {k:product[k] for k in ('id','name','category','unit','pack','brand','variant')}
        if all_stores and set(stores) != set(catalog['shops']):
            row['shops'] = stores
        products.append(row)
    if not admin_domain and (len(products) != len(ids) or {p['id'] for p in products} != ids):
        raise ValueError('Verify the seven test products')
    if not products or len({p['id'] for p in products}) != len(products):
        raise ValueError('Check the active Lake Otis catalog')
    code = source('bound-script/Pilot.gs')
    funcs = '\n\n'.join(section(code,n) for n in
                          ('pilotRequire_','pilotSignature_','pilotStorage_','pilotProcess_'))
    server = ('// Generated standalone rehearsal. Do not paste into the original workbook.\n'
              + 'const ADMIN_DOMAIN_ = ' + literal(admin_domain) + ';\n'
              + 'const SHARED_TEST_PRODUCTS_ = ' + literal(products) + ';\n\n'
              + funcs + '\n\n' + source('bound-script/PilotEvents.gs') + '\n\n'
              + source('shared-pilot/AdminCatalog.gs') + '\n\n'
              + source('shared-pilot/Server.gs'))
    assets = literal({role: [source(f'{role}/styles.css'),source(f'{role}/app.js')] for role in ROLES})
    client = (source('shared-pilot/Client.html')
              .replace('/* BRAND_STYLE */',source('shared/branding.css'))
              .replace('/* ROLE_ASSETS */ null',assets))
    admin = (source('admin/index.html')
             .replace('/* STYLE */',source('admin/styles.css'))
             .replace('/* CLIENT */',source('admin/app.js')))
    if wordmark:
        from pilot_header import logo
        admin = logo(admin,wordmark)
    manifest = json.loads(source('shared-pilot/appsscript.json'))
    if admin_domain:
        manifest['webapp']['access'] = 'DOMAIN'
    return {'Code.gs':server, 'Admin.html':admin, 'Pilot.html':masthead(client,wordmark),
            'appsscript.json':json.dumps(manifest,indent=2)+'\n'}

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output',type=Path)
    parser.add_argument('--wordmark', type=Path)
    parser.add_argument('--admin-domain',default='',help='Private Workspace domain for the isolated catalog pilot')
    args=parser.parse_args()
    path=args.output
    path.mkdir(parents=True,exist_ok=True)
    for name,body in build(args.wordmark,args.admin_domain).items():
        (path/name).write_text(body,encoding='utf-8')
        print(name,len(body.encode('utf-8')))
