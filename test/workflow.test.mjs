import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFile, readdir, mkdir, mkdtemp, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { localURL, collect, validateFlow } from '../skills/screenbooth-demo/scripts/browser.mjs';
import { validatePlan, outputParent } from '../skills/screenbooth-demo/scripts/checks.mjs';
import { makeDemo } from '../skills/screenbooth-demo/scripts/demo.mjs';
const asset = (name) => fileURLToPath(new URL('../skills/screenbooth-demo/assets/' + name, import.meta.url));
const plan = JSON.parse(await readFile(asset('steps.json')));
const flow = JSON.parse(await readFile(asset('flow.json')));
const html = await readFile(asset('board.html'), 'utf8');
test('the sample and flow fit Free', () => {
  assert.equal(validatePlan(plan), 600);
  assert.equal(validateFlow(flow).width, 1360);
  for (const input of [
    'https://example.org',
    'http://user@localhost',
    'file:///etc/hosts',
    'http://localhost/?token=unwanted',
  ])
    assert.throws(() => localURL(input));
  for (const step of [
    { image: '../stolen.png' },
    { seconds: 16 },
    { unsafe: true },
    { click: { x: -1, y: 1 } },
  ]) {
    const bad = structuredClone(plan);
    Object.assign(bad.steps[0], step);
    assert.throws(() => validatePlan(bad));
  }
  const unchecked = structuredClone(flow);
  unchecked.steps.at(-1).expect = [];
  assert.throws(() => validateFlow(unchecked));
});
test('reject linked output under another project', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'demo-test-'));
  const nested = join(directory, 'Demo.screenbooth', 'exports');
  await mkdir(nested, { recursive: true });
  await symlink(nested, join(directory, 'linked'));
  await assert.rejects(outputParent(join(directory, 'linked')), /outside project/);
});
async function serve(handler) {
  const server = createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { url: 'http://127.0.0.1:' + server.address().port, close: () => server.close() };
}
test(
  'checked browser run, changed layout, failed state and blocked third party',
  { skip: !process.env.TEST_BROWSER },
  async (t) => {
    let contacted = false,
      broken = false,
      moved = false;
    const third = await serve((req, res) => {
      contacted = true;
      res.end();
    });
    const local = await serve((req, res) => {
      if (req.url === '/bounce') {
        res.writeHead(302, { Location: third.url });
        res.end();
        return;
      }
      let page = html
        .replace(/<meta http-equiv=.*>/, '')
        .replace('</body>', '<img src="/bounce"><img src="' + third.url + '"></body>');
      if (broken) page = page.replace('mine.onclick = () => show(true)', 'mine.onclick = () => show(false)');
      if (moved) page = page.replace('Assigned to me', 'My assigned tasks in this sprint');
      res.setHeader('Content-Type', 'text/html');
      res.end(page);
    });
    t.after(() => {
      third.close();
      local.close();
    });
    const a = await collect(flow, local.url);
    assert.equal(a.images.length, 4);
    assert.ok(a.framing[1].focus.x > 0);
    moved = true;
    const b = await collect(flow, local.url);
    assert.notEqual(a.plan.steps[1].click.x, b.plan.steps[1].click.x);
    assert.equal(contacted, false);
    broken = true;
    await assert.rejects(collect(flow, local.url), /Step 3 failed/);
    assert.equal(contacted, false);
  },
);
test(
  'the signed app exports, isolates retries and refuses broken evidence',
  { skip: !process.env.TEST_MAC },
  async (t) => {
    const out = await mkdtemp(join(process.env.TEST_MAC, 'end-to-end-'));
    let broken = false,
      moved = false;
    const local = await serve((req, res) => {
      res.setHeader('Content-Type', 'text/html');
      res.end(
        broken
          ? html.replace("row[2] === 'Alex Lin'", "row[2] === 'Mia Chen'")
          : moved
            ? html.replace('Assigned to me', 'My assigned tasks in this sprint')
            : html,
      );
    });
    t.after(() => local.close());
    const job = { mode: 'browser', url: local.url, input: asset('flow.json'), out };
    const run = await makeDemo(job);
    assert.equal(run.passed, true);
    assert.doesNotMatch(await readFile(run.draft, 'utf8'), /Made with \[Screen Booth\]/);
    moved = true;
    const again = await makeDemo(job);
    assert.equal(again.passed, true);
    assert.notEqual(again.movie, run.movie);
    const click = async (result) =>
      JSON.parse(await readFile(join(result.project, '..', 'steps.json'))).steps[1].click;
    assert.notDeepEqual(await click(run), await click(again));
    const still = await makeDemo({ mode: 'stills', input: asset('steps.json'), out, credit: true });
    assert.notEqual(still.movie, run.movie);
    assert.match(await readFile(still.draft, 'utf8'), /Made with \[Screen Booth\]/);
    broken = true;
    await assert.rejects(makeDemo(job), /Step 3 failed/);
    assert.equal((await readdir(out)).length, 3);
  },
);
