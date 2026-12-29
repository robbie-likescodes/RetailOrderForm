const test = require('node:test');
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const vm = require('node:vm');
const {resolve} = require('node:path');

test('the standalone masthead is injected only into the outer document and the compiled script parses', () => {
  const html = execFileSync('python3', ['-B', '-c',
    'import sys;sys.path.insert(0,"tools");from build_shared_pilot import build;print(build()["Pilot.html"])'],
    {cwd:resolve(__dirname,'../..'),encoding:'utf8'});
  const source = html.match(/<script>([\s\S]*)<\/script>/)[1];
  assert.match(html, /id="pilotRole"/);
  assert.match(html, /id="roleMenu" popover/);
  assert.doesNotMatch(source, /\.pilot-top\s*\{/);
  assert.doesNotThrow(()=>new vm.Script(source));
});
