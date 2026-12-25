// Authorize clasp for source management in a private terminal. No push, deploy or run.
import {spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, existsSync, readFileSync, writeFileSync, copyFileSync, readdirSync, rmSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {createInterface} from 'node:readline/promises';
import {fileURLToPath} from 'node:url';

const repo = fileURLToPath(new URL('../', import.meta.url));
const state = join(homedir(), '.config', 'retail-order-test');
const auth = join(state, '.clasprc.json');
const login = join(state, 'login');
const command = process.argv[2];
process.umask(0o077);
const fail = message => { console.error(message); process.exit(1); };
function clasp(cwd, ...args) {
  const result = spawnSync('npx', ['--yes','--package=@google/clasp@3.4.1','clasp','--auth',auth,...args],
    {cwd, stdio:'inherit', shell:process.platform === 'win32'});
  if (result.error || result.status !== 0) fail('clasp did not finish. Check Node 20+, your login and Apps Script API access.');
}
function writeConfig(dir, id) {
  const template = JSON.parse(readFileSync(join(repo, '.clasp.json.example'), 'utf8'));
  writeFileSync(join(dir,'.clasp.json'), JSON.stringify({...template,scriptId:id}, null, 2));
}
function testFiles() {
  const dir = mkdtempSync(join(state,'files-'));
  writeConfig(dir, 'LOCAL_FILE_CHECK_ONLY');
  copyFileSync(join(repo,'.claspignore'), join(dir,'.claspignore'));
  mkdirSync(join(dir,'apps-script'));
  for (const name of readdirSync(join(repo,'apps-script'))) {
    if (name.endsWith('.gs') || name === 'appsscript.json') {
      copyFileSync(join(repo,'apps-script',name), join(dir,'apps-script',name));
    }
  }
  clasp(dir,'show-file-status');
  rmSync(dir,{recursive:true});
}
async function connect() {
  if (!process.stdin.isTTY) fail('Use your own interactive terminal for Google consent.');
  const prompt = createInterface({input:process.stdin, output:process.stdout});
  const id = (await prompt.question('New TEST project Script ID (Project Settings) > ')).trim();
  prompt.close();
  if (!/^[A-Za-z0-9_-]{20,200}$/.test(id)) fail('Use the Script ID from the new Apps Script project.');
  mkdirSync(login, {recursive:true});
  writeConfig(login,id);
  // Separate CLI consent from the spreadsheet scopes used by the bound project.
  const dir = join(login,'apps-script');
  mkdirSync(dir,{recursive:true});
  writeFileSync(join(dir,'appsscript.json'),JSON.stringify({timeZone:'America/Anchorage', runtimeVersion:'V8',
    oauthScopes:['https://www.googleapis.com/auth/script.projects','https://www.googleapis.com/auth/userinfo.email']}));
  console.log('Use a dedicated test account. Script management can cover ALL projects available to that account.');
  console.log('Paste the callback URL only into this terminal. Never send it in chat.');
  clasp(login,'login','--no-localhost','--use-project-scopes');
}
function backup() {
  const binding = join(login,'.clasp.json');
  if (!existsSync(binding) || !existsSync(auth)) fail('Connect first with node tools/google-test.mjs login');
  const {scriptId} = JSON.parse(readFileSync(binding,'utf8'));
  if (!/^[A-Za-z0-9_-]{20,200}$/.test(scriptId)) fail('Invalid test binding.');
  const dir = mkdtempSync(join(state,'backup-'));
  clasp(dir,'clone-script',scriptId);
  console.log('Read succeeded. Private source backup saved at ' + dir);
  console.log('No source changes or deployments were made in Google.');
}
mkdirSync(state,{recursive:true});
switch (command) {
  case 'files': testFiles(); break;
  case 'login': await connect(); backup(); break;
  case 'backup': backup(); break;
  case 'logout': clasp(state,'logout'); break;
  default: fail('Usage: node tools/google-test.mjs files | login | backup | logout');
}
