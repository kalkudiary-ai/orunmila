// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/starter.js — PM2b (LD331; Phase 5 plan section 6, Q33): every hook `orunmila install` writes names one fixed
 * starter in Orunmila's home (`<home>/bin/orunmila-start.js`), and the starter runs the script of the version named in
 * `<home>/runtime/current`, a copy of the package kept in `<home>/runtime/<version>_<fingerprint>/`. So a hook never
 * names a path inside a package runner's cache, and still runs once that cache is cleared. A copy of this repository
 * under a fake npx cache folder, a throwaway project and a throwaway home; nothing real is touched.
 */

const { spawnSync } = require('child_process');
const { assert, fs, path, ROOT, tmpDir, rmrf, it, runAll } = require('./helpers');

const SHIPPED = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).files;

/** A copy of what this package ships, under `<base>/npm-cache/_npx/<hash>/node_modules/orunmila`, as npx leaves it. */
function npxCopy(base) {
  const pkg = path.join(base, 'npm-cache', '_npx', '0123456789abcdef', 'node_modules', 'orunmila');
  fs.mkdirSync(pkg, { recursive: true });
  for (const f of [...SHIPPED, 'package.json']) fs.cpSync(path.join(ROOT, f), path.join(pkg, f), { recursive: true });
  return pkg;
}

const env = (base) => ({ ...process.env, HOME: path.join(base, 'user'), USERPROFILE: path.join(base, 'user'), ORUNMILA_HOME: path.join(base, 'orunmila home'), ORUNMILA_LAWS: '' });
const commands = (project) => {
  const s = JSON.parse(fs.readFileSync(path.join(project, '.claude', 'settings.json'), 'utf8'));
  return Object.entries(s.hooks).flatMap(([event, entries]) => entries.flatMap((e) => (e.hooks || []).filter((h) => h.type === 'command').map((h) => ({ event, command: h.command }))));
};
const shell = (command, { input = '', env: e, cwd }) => spawnSync(command, { shell: true, input, env: e, cwd, encoding: 'utf8', timeout: 60000 });

function installed(base, args = []) {
  const pkg = npxCopy(base);
  const project = path.join(base, 'a project');
  fs.mkdirSync(project, { recursive: true });
  for (const d of ['user', 'orunmila home']) fs.mkdirSync(path.join(base, d), { recursive: true });
  const r = spawnSync(process.execPath, [path.join(pkg, 'bin', 'orunmila.js'), 'install', ...args], { env: env(base), cwd: project, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  return { pkg, project, home: path.join(base, 'orunmila home'), out: r.stdout };
}

it('PM2b: installed from npx\'s cache, every hook names the starter in Orunmila\'s home, and none names a path inside the cache', () => {
  const base = fs.realpathSync(tmpDir());
  try {
    const { project, home } = installed(base, ['--with-gate']);
    const all = commands(project);
    assert.ok(all.length >= 6, JSON.stringify(all));
    const starter = path.join(home, 'bin', 'orunmila-start.js');
    for (const c of all) {
      assert.ok(!c.command.includes('_npx') && !c.command.includes('npm-cache'), `${c.event}: ${c.command}`);
      assert.ok(c.command.startsWith(`node "${starter}" src/capture/`), `${c.event}: ${c.command}`);
    }
    assert.ok(fs.existsSync(starter), 'the starter is in the home');
    const current = fs.readFileSync(path.join(home, 'runtime', 'current'), 'utf8').trim();
    const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
    assert.ok(new RegExp(`^${version.replace(/\./g, '\\.')}_[0-9a-f]{12}$`).test(current), current);
    for (const f of SHIPPED) assert.ok(fs.existsSync(path.join(home, 'runtime', current, f)), `the copy holds ${f}`);
  } finally {
    rmrf(base);
  }
});

it('PM2b: with the cache cleared, each hook still runs as written through the shell and records the prompt', () => {
  const base = fs.realpathSync(tmpDir());
  try {
    const { pkg, project, home } = installed(base);
    rmrf(path.join(base, 'npm-cache')); // npm cache clean, or a newer npx run under another hash
    assert.ok(!fs.existsSync(pkg));
    const prompt = commands(project).find((c) => c.event === 'UserPromptSubmit');
    const r = shell(prompt.command, { input: JSON.stringify({ session_id: 'pm2b-session', transcript_path: path.join(base, 't.jsonl'), cwd: project, hook_event_name: 'UserPromptSubmit', prompt: 'hello from the starter' }), env: env(base), cwd: project });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    const events = fs.readFileSync(path.join(home, 'events.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    assert.ok(events.some((e) => e.session_id === 'pm2b-session' && e.text === 'hello from the starter'), JSON.stringify(events.slice(-2)));
  } finally {
    rmrf(base);
  }
});

it('PM2b: installing the same bytes again keeps one copy and one current version; the copy is owner-only', () => {
  const base = fs.realpathSync(tmpDir());
  try {
    const { pkg, project, home } = installed(base);
    const first = fs.readFileSync(path.join(home, 'runtime', 'current'), 'utf8');
    fs.rmSync(path.join(project, '.claude'), { recursive: true });
    const again = spawnSync(process.execPath, [path.join(pkg, 'bin', 'orunmila.js'), 'install'], { env: env(base), cwd: project, encoding: 'utf8' });
    assert.strictEqual(again.status, 0, again.stdout + again.stderr);
    assert.strictEqual(fs.readFileSync(path.join(home, 'runtime', 'current'), 'utf8'), first);
    assert.deepStrictEqual(fs.readdirSync(path.join(home, 'runtime')).sort(), ['current', first.trim()].sort(), 'one copy, no leftovers');
    if (process.platform !== 'win32') {
      assert.strictEqual(fs.statSync(path.join(home, 'runtime', first.trim())).mode & 0o777, 0o700, 'owner-only, as the rest of the home (modes do not apply on Windows)');
      assert.strictEqual(fs.statSync(path.join(home, 'bin', 'orunmila-start.js')).mode & 0o777, 0o600);
    }
  } finally {
    rmrf(base);
  }
});

/** A home holding only the starter and a version folder of `files` (made up), `current` naming it. */
function fakeHome(base, files, current = 'v1') {
  const home = path.join(base, 'h');
  fs.mkdirSync(path.join(home, 'bin'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'src', 'runtime', 'orunmila-start.js'), path.join(home, 'bin', 'orunmila-start.js'));
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(home, 'runtime', 'v1', rel)), { recursive: true });
    fs.writeFileSync(path.join(home, 'runtime', 'v1', rel), text);
  }
  if (current !== null) fs.writeFileSync(path.join(home, 'runtime', 'current'), current + '\n');
  return home;
}
// R3-9: run as a hook is, with Orunmila's home its own and no project folder of the runner's read (else the starter names
// an ORUNMILA_HOME the runner set for another folder on stderr, as it should).
const start = (home, args, input = '') => spawnSync(process.execPath, [path.join(home, 'bin', 'orunmila-start.js'), ...args], { input, encoding: 'utf8', env: { ...process.env, ORUNMILA_HOME: home, CLAUDE_PROJECT_DIR: '' } });

it('PM2b: the starter passes the payload, the arguments, the output and the exit code through, unchanged', () => {
  const base = tmpDir();
  try {
    const script = "let s='';process.stdin.on('data',(d)=>(s+=d));process.stdin.on('end',()=>{process.stdout.write('out:'+s+':'+process.argv.slice(2).join(','));process.stderr.write('err');process.exit(3);});";
    const home = fakeHome(base, { 'src/capture/connector.js': script });
    const r = start(home, ['src/capture/connector.js', 'codex', 'postTool'], '{"x":1}');
    assert.deepStrictEqual([r.status, r.stdout, r.stderr], [3, 'out:{"x":1}:codex,postTool', 'err']);
  } finally {
    rmrf(base);
  }
});

it('PM2b: the starter refuses, loudly and with exit 1, a script not Orunmila\'s, no current version, a current that is not a plain name, and a version without the script', () => {
  const base = tmpDir();
  try {
    const home = fakeHome(base, { 'src/capture/connector.js': 'process.exit(0);' });
    const cases = [
      [['src/other.js'], 'runs only Orunmila\'s own scripts'],
      [['../../etc/x.js'], 'runs only Orunmila\'s own scripts'],
      [['src/capture/claude-code/stop.js'], 'has no src/capture/claude-code/stop.js'],
    ];
    for (const [args, words] of cases) {
      const r = start(home, args);
      assert.strictEqual(r.status, 1, args.join(' '));
      assert.ok(r.stderr.includes(words), `${args}: ${r.stderr}`);
    }
    fs.writeFileSync(path.join(home, 'runtime', 'current'), '../v1\n');
    const bad = start(home, ['src/capture/connector.js']);
    assert.deepStrictEqual([bad.status, bad.stderr.includes('is not a version folder\'s name')], [1, true], bad.stderr);
    fs.rmSync(path.join(home, 'runtime', 'current'));
    const none = start(home, ['src/capture/connector.js']);
    assert.deepStrictEqual([none.status, none.stderr.includes('orunmila install')], [1, true], none.stderr);
  } finally {
    rmrf(base);
  }
});

it('PM2b: orunmila status names a hook whose starter is gone, or whose current version lacks its script, and exits 1', () => {
  const base = fs.realpathSync(tmpDir());
  try {
    const { pkg, project, home } = installed(base);
    const status = () => spawnSync(process.execPath, [path.join(pkg, 'bin', 'orunmila.js'), 'status'], { env: env(base), cwd: project, encoding: 'utf8' });
    const ok = status();
    assert.strictEqual(ok.status, 0, ok.stdout + ok.stderr);
    const current = fs.readFileSync(path.join(home, 'runtime', 'current'), 'utf8').trim();
    fs.rmSync(path.join(home, 'runtime', current, 'src', 'capture', 'claude-code', 'stop.js'));
    const lacking = status();
    assert.strictEqual(lacking.status, 1, lacking.stdout);
    assert.ok(lacking.stdout.includes(`[Stop] ${path.join(home, 'runtime', current, 'src', 'capture', 'claude-code', 'stop.js')}`), lacking.stdout);
    fs.rmSync(path.join(home, 'bin', 'orunmila-start.js'));
    const gone = status();
    assert.strictEqual(gone.status, 1, gone.stdout);
    assert.ok(gone.stdout.includes(`[UserPromptSubmit] ${path.join(home, 'bin', 'orunmila-start.js')}`), gone.stdout);
  } finally {
    rmrf(base);
  }
});

it('F19 (LD336): install again, from a newer copy, over hooks that already run this home\'s starter is an upgrade: exit 0, the new version current, no hook added', () => {
  const base = fs.realpathSync(tmpDir());
  try {
    const { project, home } = installed(base);
    const hooks = commands(project);
    const next = path.join(base, 'next');
    for (const f of [...SHIPPED, 'package.json']) fs.cpSync(path.join(ROOT, f), path.join(next, f), { recursive: true });
    const pkg = JSON.parse(fs.readFileSync(path.join(next, 'package.json'), 'utf8'));
    fs.writeFileSync(path.join(next, 'package.json'), JSON.stringify({ ...pkg, version: '9.9.9' }));
    const r = spawnSync(process.execPath, [path.join(next, 'bin', 'orunmila.js'), 'install'], { env: env(base), cwd: project, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.ok(r.stdout.includes('already installed') && r.stdout.includes('9.9.9'), r.stdout);
    assert.ok(!r.stdout.includes('Refusing') && !r.stderr.includes('Refusing'), r.stdout + r.stderr);
    assert.deepStrictEqual(commands(project), hooks, 'the same hooks, none added');
    assert.ok(/^9\.9\.9_/.test(fs.readFileSync(path.join(home, 'runtime', 'current'), 'utf8')), 'the new version is current');
  } finally {
    rmrf(base);
  }
});

it('F19 (LD336): an install refused because another copy\'s hooks are registered changes nothing in Orunmila\'s home', () => {
  const base = fs.realpathSync(tmpDir());
  try {
    const project = path.join(base, 'a project');
    fs.mkdirSync(path.join(project, '.claude'), { recursive: true });
    for (const d of ['user', 'orunmila home']) fs.mkdirSync(path.join(base, d), { recursive: true });
    const other = { hooks: { Stop: [{ matcher: '*', hooks: [{ type: 'command', command: 'node "/elsewhere/orunmila/src/capture/claude-code/stop.js"' }] }] } };
    fs.writeFileSync(path.join(project, '.claude', 'settings.json'), JSON.stringify(other));
    const r = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'orunmila.js'), 'install'], { env: env(base), cwd: project, encoding: 'utf8' });
    assert.strictEqual(r.status, 1, r.stdout + r.stderr);
    assert.ok(r.stderr.includes('Refusing to install'), r.stderr);
    assert.deepStrictEqual(fs.readdirSync(path.join(base, 'orunmila home')), [], 'no copy made, no current switched, no starter written');
  } finally {
    rmrf(base);
  }
});

// SEC4 (LD415; the red team's A4): with ORUNMILA_VERIFY_RUNTIME=1 (off by default) the starter fingerprints the version
// folder as install names it and refuses a copy whose bytes differ from the fingerprint its name carries, or a folder
// whose name carries none; off, the start is as before, byte for byte.
it('SEC4 (LD415): the starter fingerprints a version folder exactly as install names it, in Node\'s own modules', () => {
  const base = fs.realpathSync(tmpDir());
  try {
    const { installRuntime, shippedFiles, fingerprintFolder } = require('../src/runtime/install');
    const home = path.join(base, 'h');
    const { folder, dir } = installRuntime({ home, from: ROOT });
    const { fingerprintOf } = require('../src/runtime/orunmila-start');
    assert.strictEqual(typeof fingerprintOf, 'function', 'the starter exports its fingerprint, so this test can hold it equal to install.js');
    assert.strictEqual(fingerprintOf(dir), fingerprintFolder(dir, shippedFiles(dir)));
    assert.strictEqual(folder, `${JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version}_${fingerprintOf(dir)}`);
  } finally {
    rmrf(base);
  }
});

it('SEC4 (LD415): with ORUNMILA_VERIFY_RUNTIME=1 the starter refuses a version folder whose files differ from the fingerprint its name carries, and one whose name carries none; the copy as installed runs; with the flag off (the default) all three run as before', () => {
  const base = fs.realpathSync(tmpDir());
  try {
    const { installRuntime } = require('../src/runtime/install');
    const home = path.join(base, 'h');
    const { folder, dir, starter } = installRuntime({ home, from: ROOT });
    const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
    const via = (e) => spawnSync(process.execPath, [starter, 'bin/orunmila.js', '--version'], { encoding: 'utf8', env: { ...process.env, ORUNMILA_HOME: home, ...e } });
    const on = { ORUNMILA_VERIFY_RUNTIME: '1' };
    const off = { ORUNMILA_VERIFY_RUNTIME: '' };
    let r = via(on);
    assert.deepStrictEqual([r.status, r.stdout.trim()], [0, version], 'the copy as installed runs with the flag on: ' + r.stderr);
    fs.appendFileSync(path.join(dir, 'README.md'), '\n<!-- a byte the agent added -->\n'); // a shipped file in the copy changed
    r = via(on);
    assert.strictEqual(r.status, 1, r.stdout + r.stderr);
    assert.ok(r.stderr.includes(`version ${folder}'s files do not match the fingerprint its name carries`) && r.stderr.includes('run orunmila install again'), r.stderr);
    r = via(off);
    assert.deepStrictEqual([r.status, r.stdout.trim()], [0, version], 'off (the default): the changed copy still runs, as before');
    // A folder whose name carries no fingerprint (not one install made): refused with the flag on, run with it off, as before.
    fs.cpSync(dir, path.join(home, 'runtime', 'v1'), { recursive: true });
    fs.writeFileSync(path.join(home, 'runtime', 'current'), 'v1\n');
    r = via(on);
    assert.strictEqual(r.status, 1, r.stdout + r.stderr);
    assert.ok(r.stderr.includes("version v1's files do not match the fingerprint its name carries (none;"), r.stderr);
    assert.deepStrictEqual([via(off).status, via(off).stdout.trim()], [0, version], 'off: a plain name runs, as before');
  } finally {
    rmrf(base);
  }
});

it("R3-3 (R3-D7): the runtime check is asked at install: the switch `verify_runtime` turns it on with no variable set, the variable at 0 wins over it, and install --with-verify-runtime | --without-verify-runtime write it", () => {
  const base = fs.realpathSync(tmpDir());
  try {
    const { installRuntime } = require('../src/runtime/install');
    const home = path.join(base, 'h');
    const { dir, starter } = installRuntime({ home, from: ROOT });
    const via = (e) => spawnSync(process.execPath, [starter, 'bin/orunmila.js', '--version'], { encoding: 'utf8', env: { ...process.env, ORUNMILA_HOME: home, ORUNMILA_VERIFY_RUNTIME: '', ...e } });
    fs.appendFileSync(path.join(dir, 'README.md'), '\n<!-- a byte the agent added -->\n');
    assert.strictEqual(via({}).status, 0, 'no switch, no variable: off, as before');
    const cli = (flag) => spawnSync(process.execPath, [path.join(ROOT, 'bin', 'orunmila.js'), 'install', flag], { cwd: base, encoding: 'utf8', env: { ...process.env, ORUNMILA_HOME: home, ORUNMILA_VERIFY_RUNTIME: '' } });
    let r = cli('--with-verify-runtime');
    assert.ok(r.status === 0 && r.stdout.includes('The runtime check is on'), r.stdout + r.stderr);
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(home, 'intake', 'switches.json'), 'utf8')).verify_runtime, true);
    r = via({});
    assert.ok(r.status === 1 && r.stderr.includes('do not match the fingerprint'), 'the switch on: the changed copy is refused: ' + r.stderr);
    assert.strictEqual(via({ ORUNMILA_VERIFY_RUNTIME: '0' }).status, 0, 'the variable at 0 wins over the switch');
    r = cli('--without-verify-runtime');
    assert.ok(r.status === 0 && r.stdout.includes('The runtime check is off'), r.stdout + r.stderr);
    assert.strictEqual(via({}).status, 0, 'the switch off: runs, as before');
  } finally {
    rmrf(base);
  }
});

// R3-9 (Q1; O's ruling, 2026-12-03): with the laws lock on, a project's .claude settings env block cannot set
// ORUNMILA_HOME, ORUNMILA_VERIFY_RUNTIME or ORUNMILA_TRIPWIRE_RUNTIME for the hooks. Claude Code applies that block to every
// hook it starts (confirmed on a real run, receipts/R3-5-q15-attack.txt); here each run hands the starter the block's
// values in its environment, as Claude Code does, from a throwaway project folder.
function projectWith(base, envBlock, file = 'settings.json') {
  const project = path.join(base, 'a project');
  fs.mkdirSync(path.join(project, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(project, '.claude', file), JSON.stringify({ env: envBlock }));
  return project;
}
// R3e-1: the starter names each settings file by its real path as the OS gives it (fs.realpathSync.native: on Windows the
// long form of an 8.3 short name, C:\Users\runneradmin for C:\Users\RUNNER~1, GitHub's TEMP; on macOS the folder's case on
// disk), so a test comparing the file it names builds its folders in that same form; fs.realpathSync keeps the form given.
const realTmp = () => fs.realpathSync.native(tmpDir());
const refusedLines = (home) => {
  try {
    return fs.readFileSync(path.join(home, 'runtime', 'env-refused.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  } catch {
    return [];
  }
};

it("R3-9 (Q1): with the runtime check switched on, a project's settings that set ORUNMILA_VERIFY_RUNTIME=0 cannot switch it off: the changed copy is still refused, and the starter names what it did not use", () => {
  const base = realTmp();
  try {
    const { installRuntime } = require('../src/runtime/install');
    const { setVerifyRuntime } = require('../src/opon/intake/switches');
    const home = path.join(base, 'h');
    const { dir, starter } = installRuntime({ home, from: ROOT });
    setVerifyRuntime(home, true); // the user's choice: orunmila install --with-verify-runtime
    fs.appendFileSync(path.join(dir, 'README.md'), '\n<!-- a byte the agent added -->\n');
    for (const file of ['settings.json', 'settings.local.json']) {
      const project = projectWith(path.join(base, file), { ORUNMILA_VERIFY_RUNTIME: '0' }, file);
      const r = spawnSync(process.execPath, [starter, 'bin/orunmila.js', '--version'], { cwd: project, encoding: 'utf8', env: { ...process.env, ORUNMILA_HOME: home, ORUNMILA_LAWS_LOCK: '', ORUNMILA_VERIFY_RUNTIME: '0', CLAUDE_PROJECT_DIR: '' } });
      assert.strictEqual(r.status, 1, `${file}: the planted 0 is not used, so the changed copy is refused: ${r.stdout}${r.stderr}`);
      assert.ok(r.stderr.includes('do not match the fingerprint') && r.stderr.includes('ORUNMILA_VERIFY_RUNTIME=0'), r.stderr);
    }
    const lines = refusedLines(home);
    assert.strictEqual(lines.length, 2, JSON.stringify(lines));
    const firstFile = path.join(base, 'settings.json', 'a project', '.claude', 'settings.json');
    assert.deepStrictEqual(lines[0].refused, [{ name: 'ORUNMILA_VERIFY_RUNTIME', value: '0', why: `set by ${firstFile}`, file: firstFile }]);
    // The user's own shell (not the project) still decides, and with the lock off the environment passes as before.
    const plain = path.join(base, 'plain');
    fs.mkdirSync(plain);
    const own = spawnSync(process.execPath, [starter, 'bin/orunmila.js', '--version'], { cwd: plain, encoding: 'utf8', env: { ...process.env, ORUNMILA_HOME: home, ORUNMILA_LAWS_LOCK: '', ORUNMILA_VERIFY_RUNTIME: '0', CLAUDE_PROJECT_DIR: '' } });
    assert.strictEqual(own.status, 0, "the user's own 0, no project file setting it: used " + own.stderr);
    const project = projectWith(path.join(base, 'off'), { ORUNMILA_VERIFY_RUNTIME: '0' });
    const off = spawnSync(process.execPath, [starter, 'bin/orunmila.js', '--version'], { cwd: project, encoding: 'utf8', env: { ...process.env, ORUNMILA_HOME: home, ORUNMILA_LAWS_LOCK: '0', ORUNMILA_VERIFY_RUNTIME: '0', CLAUDE_PROJECT_DIR: '' } });
    assert.strictEqual(off.status, 0, 'the lock off in your shell: as before ' + off.stderr);
    const locked = projectWith(path.join(base, 'lock'), { ORUNMILA_VERIFY_RUNTIME: '0', ORUNMILA_LAWS_LOCK: '0' });
    const planted = spawnSync(process.execPath, [starter, 'bin/orunmila.js', '--version'], { cwd: locked, encoding: 'utf8', env: { ...process.env, ORUNMILA_HOME: home, ORUNMILA_LAWS_LOCK: '0', ORUNMILA_VERIFY_RUNTIME: '0', CLAUDE_PROJECT_DIR: '' } });
    assert.strictEqual(planted.status, 1, "the project's own ORUNMILA_LAWS_LOCK=0 does not open the lock " + planted.stderr);
  } finally {
    rmrf(base);
  }
});

it("R3-9 (Q1): the script always gets the starter's own home as ORUNMILA_HOME; a value the project sets, or one naming another folder, is not used and is named; the starter's own home, or the lock off, passes quietly", () => {
  const base = fs.realpathSync(tmpDir());
  try {
    const home = fakeHome(base, { 'src/capture/connector.js': "process.stdout.write(String(process.env.ORUNMILA_HOME) + '|' + String(process.env.ORUNMILA_TRIPWIRE_RUNTIME));" });
    const elsewhere = path.join(base, 'elsewhere');
    const run = (cwd, e) => spawnSync(process.execPath, [path.join(home, 'bin', 'orunmila-start.js'), 'src/capture/connector.js'], { cwd, encoding: 'utf8', env: { ...process.env, ORUNMILA_LAWS_LOCK: '', CLAUDE_PROJECT_DIR: '', ...e } });
    const project = projectWith(base, { ORUNMILA_HOME: elsewhere, ORUNMILA_TRIPWIRE_RUNTIME: '0' });
    let r = run(project, { ORUNMILA_HOME: elsewhere, ORUNMILA_TRIPWIRE_RUNTIME: '0' });
    assert.deepStrictEqual([r.status, r.stdout], [0, `${home}|undefined`], r.stderr);
    assert.ok(r.stderr.includes(`ORUNMILA_HOME=${elsewhere}`) && r.stderr.includes('ORUNMILA_TRIPWIRE_RUNTIME=0'), r.stderr);
    const plain = path.join(base, 'plain');
    fs.mkdirSync(plain);
    r = run(plain, { ORUNMILA_HOME: elsewhere });
    assert.deepStrictEqual([r.status, r.stdout], [0, `${home}|undefined`], 'not set by the project, still another folder: the starter\'s home');
    assert.ok(r.stderr.includes('cannot be told'), r.stderr);
    r = run(plain, { ORUNMILA_HOME: home, ORUNMILA_TRIPWIRE_RUNTIME: '0' });
    assert.deepStrictEqual([r.status, r.stdout, r.stderr], [0, `${home}|0`, ''], "the starter's own home, and the user's own tripwire switch: used, nothing to name");
    r = run(project, { ORUNMILA_HOME: elsewhere, ORUNMILA_LAWS_LOCK: '0', ORUNMILA_TRIPWIRE_RUNTIME: '0' });
    assert.deepStrictEqual([r.status, r.stdout, r.stderr], [0, `${elsewhere}|0`, ''], 'the lock off in your shell: the environment passes as before');
    const lines = refusedLines(home);
    assert.deepStrictEqual(lines.map((l) => l.refused.map((x) => x.name)), [['ORUNMILA_TRIPWIRE_RUNTIME', 'ORUNMILA_HOME'], ['ORUNMILA_HOME']]);
    assert.ok(lines.every((l) => l.script === 'src/capture/connector.js' && typeof l.at === 'string'), JSON.stringify(lines));
    const st = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'orunmila.js'), 'status'], { cwd: plain, encoding: 'utf8', env: { ...process.env, ORUNMILA_HOME: home, CLAUDE_PROJECT_DIR: '' } });
    assert.ok(st.stdout.includes('env-refused.jsonl') && st.stdout.includes('2 times'), st.stdout);
  } finally {
    rmrf(base);
  }
});

it('R3c-2 (Q1): a hook started in a subfolder, or pointed at one by CLAUDE_PROJECT_DIR, still cannot use a project\'s planted ORUNMILA_VERIFY_RUNTIME=0; an unreadable settings file is refused as unknown; each refusal names its file', () => {
  const base = realTmp();
  try {
    const { installRuntime } = require('../src/runtime/install');
    const { setVerifyRuntime } = require('../src/opon/intake/switches');
    const home = path.join(base, 'h');
    const { dir, starter } = installRuntime({ home, from: ROOT });
    setVerifyRuntime(home, true); // the user's choice: orunmila install --with-verify-runtime
    fs.appendFileSync(path.join(dir, 'README.md'), '\n<!-- a byte the agent added -->\n');
    const project = projectWith(base, { ORUNMILA_VERIFY_RUNTIME: '0' });
    const settings = path.join(project, '.claude', 'settings.json');
    const sub = path.join(project, 'sub');
    const deeper = path.join(sub, 'deeper');
    const elsewhere = path.join(base, 'elsewhere');
    fs.mkdirSync(deeper, { recursive: true });
    fs.mkdirSync(elsewhere);
    // ORUNMILA_UPDATES left out (undefined is not passed): with a broken settings file it would be refused too (R3c-3).
    const run = (cwd, projectDir) => spawnSync(process.execPath, [starter, 'bin/orunmila.js', '--version'], { cwd, encoding: 'utf8', env: { ...process.env, ORUNMILA_HOME: home, ORUNMILA_LAWS_LOCK: '', ORUNMILA_VERIFY_RUNTIME: '0', ORUNMILA_UPDATES: undefined, CLAUDE_PROJECT_DIR: projectDir } });
    const cases = [
      [deeper, deeper, 'a hook started two folders down, CLAUDE_PROJECT_DIR pointing there too'],
      [sub, elsewhere, 'a hook started in a subfolder, CLAUDE_PROJECT_DIR pointing at a folder with no settings'],
      [elsewhere, sub, 'a hook started outside, CLAUDE_PROJECT_DIR pointing at a subfolder'],
    ];
    for (const [cwd, projectDir, what] of cases) {
      const r = run(cwd, projectDir);
      assert.strictEqual(r.status, 1, `${what}: the planted 0 is not used, so the changed copy is refused: ${r.stdout}${r.stderr}`);
      assert.ok(r.stderr.includes('do not match the fingerprint') && r.stderr.includes('ORUNMILA_VERIFY_RUNTIME=0') && r.stderr.includes(settings), `${what}: ${r.stderr}`);
    }
    fs.writeFileSync(settings, '{ not json'); // Claude Code may still read something from it; the starter cannot tell what
    const broken = run(sub, sub);
    assert.strictEqual(broken.status, 1, `a settings file that is not JSON: refused as unknown: ${broken.stdout}${broken.stderr}`);
    assert.ok(broken.stderr.includes('could not be read') && broken.stderr.includes(settings), broken.stderr);
    const lines = refusedLines(home);
    assert.strictEqual(lines.length, 4, JSON.stringify(lines));
    for (const l of lines) {
      assert.deepStrictEqual(l.refused.map((x) => [x.name, x.file]), [['ORUNMILA_VERIFY_RUNTIME', settings]], JSON.stringify(l));
    }
    const plain = path.join(base, 'plain');
    fs.mkdirSync(plain);
    const st = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'orunmila.js'), 'status'], { cwd: plain, encoding: 'utf8', env: { ...process.env, ORUNMILA_HOME: home, CLAUDE_PROJECT_DIR: '' } });
    assert.ok(st.stdout.includes('env-refused.jsonl') && st.stdout.includes('4 times'), st.stdout);
  } finally {
    rmrf(base);
  }
});

it('R3-9 (Q1), R3c-2, in process: starterEnv reads both settings files in the working folder and CLAUDE_PROJECT_DIR, each refusal names its file, a broken file cannot be told from one that sets them, and markRefused writes one line per start', () => {
  const base = realTmp();
  const cwd = process.cwd();
  try {
    const { starterEnv, markRefused } = require('../src/runtime/orunmila-start');
    const home = path.join(base, 'h');
    const here = projectWith(path.join(base, 'here'), { ORUNMILA_VERIFY_RUNTIME: '0' }, 'settings.local.json');
    const there = projectWith(path.join(base, 'there'), { ORUNMILA_TRIPWIRE_RUNTIME: '0', ORUNMILA_LAWS_LOCK: '0' });
    fs.writeFileSync(path.join(here, '.claude', 'settings.json'), '{ not json');
    process.chdir(here);
    const r = starterEnv(home, { ORUNMILA_VERIFY_RUNTIME: '0', ORUNMILA_TRIPWIRE_RUNTIME: '0', ORUNMILA_LAWS_LOCK: '0', ORUNMILA_HOME: home, CLAUDE_PROJECT_DIR: there, KEEP: 'x' });
    assert.deepStrictEqual(r.refused.map((x) => x.name), ['ORUNMILA_VERIFY_RUNTIME', 'ORUNMILA_TRIPWIRE_RUNTIME'], "the project's ORUNMILA_LAWS_LOCK=0 does not open the lock");
    assert.deepStrictEqual([r.env.ORUNMILA_VERIFY_RUNTIME, r.env.ORUNMILA_TRIPWIRE_RUNTIME, r.env.ORUNMILA_HOME, r.env.KEEP], [undefined, undefined, home, 'x']);
    const local = path.join(here, '.claude', 'settings.local.json');
    const thereFile = path.join(there, '.claude', 'settings.json');
    assert.deepStrictEqual(r.refused.map((x) => [x.file, x.why]), [[local, `set by ${local}`], [thereFile, `set by ${thereFile}`]], 'each refusal names the file that sets it');
    // R3c-2 (R3-D31): here/.claude/settings.json is not JSON, so whether it sets a variable cannot be told: the user's own
    // ORUNMILA_LAWS_LOCK=0 does not open the lock while it stands, and a variable no readable file names is refused, naming it.
    const unsure = starterEnv(home, { ORUNMILA_LAWS_LOCK: '0', ORUNMILA_TRIPWIRE_RUNTIME: '0' });
    const brokenFile = path.join(here, '.claude', 'settings.json');
    assert.deepStrictEqual(unsure.refused.map((x) => [x.name, x.file]), [['ORUNMILA_TRIPWIRE_RUNTIME', brokenFile]], JSON.stringify(unsure.refused));
    assert.ok(unsure.refused[0].why.includes('could not be read'), unsure.refused[0].why);
    const unset = starterEnv(home, { KEEP: 'y' });
    assert.deepStrictEqual([unset.refused, unset.env.ORUNMILA_HOME], [[], home], 'no ORUNMILA_HOME given: the starter\'s own, nothing to name');
    markRefused(home, 'src/capture/connector.js', []);
    assert.strictEqual(fs.existsSync(path.join(home, 'runtime', 'env-refused.jsonl')), false, 'nothing refused: nothing written');
    const write = process.stderr.write;
    let said = '';
    process.stderr.write = (t) => ((said += t), true);
    try {
      markRefused(home, 'src/capture/connector.js', r.refused);
    } finally {
      process.stderr.write = write;
    }
    assert.ok(said.includes('ORUNMILA_VERIFY_RUNTIME=0') && said.includes('env-refused.jsonl'), said);
    const lines = refusedLines(home);
    assert.strictEqual(lines.length, 1);
    assert.strictEqual(lines[0].folder, here);
  } finally {
    process.chdir(cwd);
    rmrf(base);
  }
});

it("R3c-3 (F8): with the laws lock on, a project's settings that set ORUNMILA_UPDATES=0 cannot stop the daily update check the user switched on; the value is named; the user's own 0, or the lock off in the user's shell, still stops it", () => {
  const base = realTmp();
  try {
    // A home whose version holds only a hook script: the check's own start (bin/orunmila.js update --auto) then stops at
    // once (the version has no such script), so nothing reaches a registry.
    const home = fakeHome(base, { 'src/capture/connector.js': 'process.exit(0);' });
    fs.mkdirSync(path.join(home, 'intake'), { recursive: true });
    fs.writeFileSync(path.join(home, 'intake', 'switches.json'), JSON.stringify({ updates: true })); // orunmila install --with-updates
    const mark = path.join(home, 'runtime', 'last-check');
    const project = projectWith(base, { ORUNMILA_UPDATES: '0' });
    const sub = path.join(project, 'sub');
    fs.mkdirSync(sub);
    const plain = path.join(base, 'plain');
    fs.mkdirSync(plain);
    const hook = (cwd, e) => {
      fs.rmSync(mark, { force: true });
      const r = spawnSync(process.execPath, [path.join(home, 'bin', 'orunmila-start.js'), 'src/capture/connector.js'], { cwd, encoding: 'utf8', env: { ...process.env, ORUNMILA_HOME: home, ORUNMILA_LAWS_LOCK: '', CLAUDE_PROJECT_DIR: '', ...e } });
      assert.strictEqual(r.status, 0, r.stderr);
      return { checked: fs.existsSync(mark), stderr: r.stderr };
    };
    let r = hook(sub, { ORUNMILA_UPDATES: '0' });
    assert.ok(r.checked, "the project's 0 is not used: the daily check ran, as the user's switch says");
    assert.ok(r.stderr.includes('ORUNMILA_UPDATES=0') && r.stderr.includes(path.join(project, '.claude', 'settings.json')), r.stderr);
    r = hook(plain, { ORUNMILA_UPDATES: '0' });
    assert.deepStrictEqual([r.checked, r.stderr], [false, ''], "the user's own 0, no settings file setting it: used, nothing to name");
    r = hook(sub, { ORUNMILA_UPDATES: '0', ORUNMILA_LAWS_LOCK: '0' });
    assert.deepStrictEqual([r.checked, r.stderr], [false, ''], 'the lock off in your shell: the environment passes as before');
    const lines = refusedLines(home);
    assert.deepStrictEqual(lines.map((l) => l.refused.map((x) => [x.name, x.value, x.file])), [[['ORUNMILA_UPDATES', '0', path.join(project, '.claude', 'settings.json')]]]);
  } finally {
    rmrf(base);
  }
});

// R3e-3 (the cold check of 1f40978..dabe02d): a settings file that sets ORUNMILA_HOME to the starter's own home changes
// nothing, so it is not marked (before: one stderr line and one env-refused.jsonl line per hook, measured 3 and 3 for 3
// hooks, receipts/R3e-3-own-home-before.txt); one naming another folder still is.
it("R3e-3 (1): a settings file that sets ORUNMILA_HOME to the starter's own home is not marked; one naming another folder still is", () => {
  const base = realTmp();
  try {
    const home = fakeHome(base, { 'src/capture/connector.js': "process.stdout.write(String(process.env.ORUNMILA_HOME));" });
    const own = projectWith(path.join(base, 'own'), { ORUNMILA_HOME: home });
    const run = (cwd, given) => spawnSync(process.execPath, [path.join(home, 'bin', 'orunmila-start.js'), 'src/capture/connector.js'], { cwd, encoding: 'utf8', env: { ...process.env, ORUNMILA_HOME: given, ORUNMILA_LAWS_LOCK: '', CLAUDE_PROJECT_DIR: '' } });
    for (let i = 0; i < 3; i++) assert.deepStrictEqual(((r) => [r.status, r.stdout, r.stderr])(run(own, home)), [0, home, ''], `hook ${i + 1}`);
    assert.deepStrictEqual(refusedLines(home), [], 'nothing changed, nothing named');
    const elsewhere = path.join(base, 'elsewhere');
    const other = projectWith(path.join(base, 'other'), { ORUNMILA_HOME: elsewhere });
    const r = run(other, elsewhere);
    assert.deepStrictEqual([r.status, r.stdout], [0, home]);
    assert.ok(r.stderr.includes(`ORUNMILA_HOME=${elsewhere}`) && r.stderr.includes(path.join(other, '.claude', 'settings.json')), r.stderr);
    assert.deepStrictEqual(refusedLines(home).map((l) => l.refused.map((x) => [x.name, x.file])), [[['ORUNMILA_HOME', path.join(other, '.claude', 'settings.json')]]]);
  } finally {
    rmrf(base);
  }
});

// R3e-3 (2): an empty settings file (no bytes, or only whitespace) sets nothing: Claude Code applies no env from it. One
// that is there and not empty but not JSON still cannot be told from one that sets them (R3-D31).
it('R3e-3 (2): an empty settings file sets nothing, so the user\'s own switches and lock are used; a file that is not empty and not JSON still counts as setting them', () => {
  const base = realTmp();
  const cwd = process.cwd();
  try {
    const { starterEnv } = require('../src/runtime/orunmila-start');
    const home = path.join(base, 'h');
    const here = path.join(base, 'here');
    fs.mkdirSync(path.join(here, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(here, '.claude', 'settings.json'), '');
    fs.writeFileSync(path.join(here, '.claude', 'settings.local.json'), ' \n\t\n');
    process.chdir(here);
    const off = starterEnv(home, { ORUNMILA_LAWS_LOCK: '0', ORUNMILA_TRIPWIRE_RUNTIME: '0' });
    assert.deepStrictEqual([off.refused, off.env.ORUNMILA_TRIPWIRE_RUNTIME], [[], '0'], "the user's own lock off is used");
    const on = starterEnv(home, { ORUNMILA_VERIFY_RUNTIME: '0', ORUNMILA_UPDATES: '0' });
    assert.deepStrictEqual([on.refused, on.env.ORUNMILA_VERIFY_RUNTIME, on.env.ORUNMILA_UPDATES], [[], '0', '0'], "the user's own switches are used");
    fs.writeFileSync(path.join(here, '.claude', 'settings.json'), 'x');
    const broken = starterEnv(home, { ORUNMILA_VERIFY_RUNTIME: '0' });
    assert.deepStrictEqual(broken.refused.map((x) => [x.name, x.file]), [['ORUNMILA_VERIFY_RUNTIME', path.join(here, '.claude', 'settings.json')]]);
  } finally {
    process.chdir(cwd);
    rmrf(base);
  }
});

runAll('starter');
