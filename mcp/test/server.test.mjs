import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, symlink, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { Capture } from '../capture.mjs';
import { stage } from '../server.mjs';
const server = fileURLToPath(new URL('../server.mjs', import.meta.url));
const assets = fileURLToPath(new URL('../../skills/screenbooth-demo/assets/', import.meta.url)).replace(
  /\/$/,
  '',
);
const input = JSON.parse(await readFile(join(assets, 'steps.json'), 'utf8'));
const temporary = () => mkdtemp(join(process.env.TEST_MAC || tmpdir(), 'mcp-check-'));
async function session(t, args = []) {
  const out = await temporary();
  const client = new Client({ name: 'local-verification', version: '1.0.0' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [server, '--out', out, ...args],
    env: {
      PATH: process.env.PATH,
      HOME: out,
      CFFIXED_USER_HOME: out,
    },
  });
  t.after(() => client.close());
  await client.connect(transport);
  const call = (name, params = {}) =>
    client.callTool({ name: 'screenbooth_' + name, arguments: params }, undefined, { timeout: 180000 });
  const run = async (name, params) => {
    const result = await call(name, params);
    assert(!result.isError, result.content[0].text);
    return JSON.parse(result.content[0].text);
  };
  return { client, call, run, out };
}
test('official stdio client discovers a closed set with no default file imports or live tools', async (t) => {
  const { client, call } = await session(t);
  const names = (await client.listTools()).tools.map((t) => t.name).sort();
  assert.deepEqual(
    names,
    ['deliver', 'doctor', 'edit', 'inspect', 'sample'].map((n) => 'screenbooth_' + n),
  );
  assert.equal((await call('inspect', { project: '../../other' })).isError, true);
  assert.equal((await call('sample', { out: '/tmp' })).isError, true);
  assert.equal(
    (
      await call('edit', {
        project: '46b6db0a-1f83-4cfc-83f6-8180109d719b',
        revision: 'stale',
        edits: [{ op: 'exec', command: 'invalid' }],
      })
    ).isError,
    true,
  );
});
test('only approved plain PNGs can enter a session', async () => {
  const root = await temporary(),
    output = join(root, 'staging');
  await mkdir(output);
  const file = join(assets, 'all.png');
  await symlink(file, join(root, 'all.png'));
  await assert.rejects(stage(root, input, output));
  await assert.rejects(
    stage(
      root,
      { ...input, steps: [{ ...input.steps[0], image: '../all.png' }, input.steps[1], input.steps[2]] },
      output,
    ),
  );
  assert.deepEqual(await readdir(output), []);
});
test('explicit capability exposes a picker only, never window enumeration', async (t) => {
  const { client, call } = await session(t, ['--allow-window']);
  const names = (await client.listTools()).tools.map((t) => t.name);
  assert(names.includes('screenbooth_capture_window') && names.includes('screenbooth_capture_control'));
  assert(!names.includes('screenbooth_windows'));
  assert((await call('capture_window', { seconds: 80 })).isError);
  assert((await call('capture_window', { seconds: 2, window: 42 })).isError);
  assert((await call('capture_control', { action: 'stop' })).isError);
});
test('fake interactive recorder handles split status, markers, stop and cancellation without a desktop', () => {
  const launch = (_bin, args) => {
    assert.deepEqual(args, ['capture', '/synthetic/take', '--seconds', '3', '--pick']);
    const child = new EventEmitter();
    for (const key of ['stdin', 'stdout', 'stderr']) child[key] = new PassThrough();
    child.kill = () => child.emit('close', 130);
    return child;
  };
  const c = new Capture(launch);
  c.start('/synthetic', 3);
  assert.throws(() => c.control('mark', 'Too soon'));
  const child = c.child;
  child.stderr.write('{"state":"rec');
  child.stderr.write('ording"}\n');
  assert.throws(() => c.control('mark', 'one\nstop'));
  c.control('mark', 'Filter');
  c.control('stop');
  assert.equal(child.stdin.read().toString(), 'mark Filter\nstop\n');
  child.stdout.write('{"project":"/synthetic/take/Take.screenbooth","markers":[]}');
  child.emit('close', 0);
  assert.equal(c.state, 'complete');
  const cancel = new Capture(launch);
  cancel.start('/synthetic', 3);
  cancel.abort();
  assert.equal(cancel.state, 'cancelled');
});
test(
  'signed local app runs the sample, an approved stills project and a revision-checked edit and delivery',
  { skip: !process.env.TEST_MAC },
  async (t) => {
    const { run, call, out } = await session(t, ['--inputs', assets]);
    const doctor = await run('doctor');
    assert(doctor.stills && !doctor.window);
    const sample = await run('sample');
    assert(sample.passed && sample.movie.startsWith(out + '/'));
    const stills = await run('walkthrough', { title: input.title, steps: input.steps });
    const { project, revision, clicks } = await run('inspect', { project: stills.project });
    assert.equal(clicks.length, 2);
    const recipe = { project, revision, edits: [{ op: 'trim', start: 0, end: 8 }] };
    assert.deepEqual(await run('edit', recipe), { valid: true, applied: false });
    assert((await call('edit', { ...recipe, revision: 'old', apply: true })).isError);
    const copy = await run('edit', { ...recipe, apply: true });
    assert.notEqual(copy.project, project);
    assert.equal((await run('inspect', { project })).outputDuration, 10);
    assert.equal((await run('inspect', { project: copy.project })).outputDuration, 8);
    const result = await run('deliver', { project: copy.project });
    assert(result.passed && result.checks > 0);
    assert((await readFile(result.movie)).length > 0);
  },
);
