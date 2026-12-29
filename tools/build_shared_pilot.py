"""Build a small, independent Google Apps Script test app.

No private configuration or live sheet IDs belong in the generated sources.
"""
import argparse
import json
from pathlib import Path
from build_pilot_dialog import ROOT, ROLES, source
from build_offline_preview import section, literal

from pilot_header import masthead

def build(wordmark=None):
    catalog = json.loads(source('pilot/catalog.json'))
    ids = {'18','140','295','7','8','425','406'}
    products = [{k:p[k] for k in ('id','name','category','unit','pack','brand','variant')}
                for p in catalog['products'] if p['id'] in ids and p['active']]
    if len(products) != len(ids) or {p['id'] for p in products} != ids:
        raise ValueError('Verify the seven test products')
    code = source('bound-script/Pilot.gs')
    funcs = '\n\n'.join(section(code,n) for n in
                          ('pilotRequire_','pilotSignature_','pilotStorage_','pilotProcess_'))
    server = ('// Generated standalone rehearsal. Do not paste into the original workbook.\n'
              + 'const SHARED_TEST_PRODUCTS_ = ' + literal(products) + ';\n\n'
              + funcs + '\n\n' + source('bound-script/PilotEvents.gs') + '\n\n'
              + source('shared-pilot/Server.gs'))
    assets = literal({role: [source(f'{role}/styles.css'),source(f'{role}/app.js')] for role in ROLES})
    client = (source('shared-pilot/Client.html')
              .replace('/* BRAND_STYLE */',source('shared/branding.css'))
              .replace('/* ROLE_ASSETS */ null',assets))
    return {'Code.gs':server,'Pilot.html':masthead(client,wordmark),'appsscript.json':source('shared-pilot/appsscript.json')}

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output',type=Path)
    parser.add_argument('--wordmark', type=Path)
    args=parser.parse_args()
    path=args.output
    path.mkdir(parents=True,exist_ok=True)
    for name,body in build(args.wordmark).items():
        (path/name).write_text(body,encoding='utf-8')
        print(name,len(body.encode('utf-8')))
