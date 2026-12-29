#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { promisify, parseArgs } from 'node:util';
import { mkdtemp, writeFile, access, constants, appendFile, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check, loadJSON, outputParent, validatePlan } from './checks.mjs';
import { collect } from './browser.mjs';

const exec = promisify(execFile);
const app = '/Applications/Screen Booth.app';
const assets = fileURLToPath(new URL('../assets/', import.meta.url));
export const bin = join(app, 'Contents/MacOS/screenboothctl');
const download = 'https://screenbooth.app/download';
const ownPath = fileURLToPath(import.meta.url);
const save = (file, data) => writeFile(file, data, { flag: 'wx', mode: 0o600 });
const json = (obj) => JSON.stringify(obj, null, 2) + '\n';

export async function doctor() {
  check(process.platform === 'darwin', 'Use Screen Booth on Apple silicon with macOS 15 or later.');
  const arm =
    process.arch === 'arm64' ? '1' : (await exec('/usr/sbin/sysctl', ['-n', 'hw.optional.arm64'])).stdout;
  const { stdout: os } = await exec('/usr/bin/sw_vers', ['-productVersion']);
  check(arm.trim() === '1' && parseInt(os, 10) >= 15, 'Use Apple silicon with macOS 15 or later.');
  await access(bin, constants.X_OK).catch(() => {
    throw Error('Install Screen Booth in Applications, then retry. ' + download);
  });
  const { stdout } = await exec('/usr/bin/plutil', [
    '-extract',
    'CFBundleShortVersionString',
    'raw',
    '-o',
    '-',
    join(app, 'Contents/Info.plist'),
  ]);
  const [major, minor] = stdout.trim().split('.').map(Number);
  check(major > 0 || (major === 0 && minor >= 16), 'Update Screen Booth to 0.16 or later. ' + download);
  return { version: stdout.trim(), macOS: os.trim() };
}
export async function runCLI(args, cwd, signal) {
  const { stdout } = await exec(bin, args, {
    cwd,
    signal,
    timeout: 300000,
    maxBuffer: 4 * 1024 * 1024,
  }).catch((e) => {
    if (signal?.aborted) throw Error('Cancelled.');
    let reason;
    try {
      reason = JSON.parse(e.stdout || e.stderr).error;
    } catch {}
    throw Error(
      'Screen Booth ' +
        args[0] +
        ' failed. ' +
        (reason || 'Check the project, free space and local media permissions.'),
    );
  });
  return JSON.parse(stdout);
}
export function editsFor(inspection, framing) {
  const edits = [
    { op: 'camera', mode: 'adaptive', enabled: true, zoom: 1.3 },
    { op: 'canvas', backdrop: '#2465DA,#362083', padding: 0.065, cornerRadius: 0.022, shadow: 0.4 },
  ];
  for (const [i, hint] of framing.entries()) {
    const click = inspection.clicks[i];
    check(Number.isFinite(click), 'Missing expected click.');
    if (hint.wide) edits.push({ op: 'trigger', click, enabled: false });
    if (hint.focus) edits.push({ op: 'focus', click, ...hint.focus });
  }
  return { version: 1, revision: inspection.revision, edits };
}
export async function makeDemo({ mode, input, url, out, credit = false, signal }) {
  const info = await doctor();
  const parent = await outputParent(out);
  let plan,
    manifest,
    images,
    framing = [];
  if (mode === 'browser') {
    const flow = await loadJSON(input);
    ({ plan, images, framing } = await collect(flow, url));
  } else {
    check(mode === 'sample' || mode === 'stills', 'Choose sample, stills or browser.');
    manifest = mode === 'sample' ? join(assets, 'steps.json') : resolve(input);
    plan = await loadJSON(manifest);
    if (mode === 'sample') framing = [{ focus: { x: 0.375, y: 0.375 } }, { wide: true }];
  }
  const frames = validatePlan(plan);
  signal?.throwIfAborted();
  const folder = await mkdtemp(join(parent, 'ScreenBooth-'));
  const call = (...args) => runCLI(args, folder, signal);
  if (images) {
    manifest = join(folder, 'steps.json');
    for (const [i, png] of images.entries()) await save(join(folder, plan.steps[i].image), png);
    await save(manifest, json(plan));
  }
  const create = ['walkthrough', manifest, 'Take.screenbooth'];
  const summary = await call(...create, '--dry-run');
  check(
    Math.round(summary.duration * 60) === frames &&
      summary.clicks === plan.steps.filter((s) => s.click).length &&
      summary.captions === plan.steps.filter((s) => s.caption).length,
    'Dry run mismatch.',
  );
  await call(...create);
  const take = await call('inspect', 'Take.screenbooth');
  check(
    Math.round(take.duration * 60) === frames && take.clicks.length === summary.clicks,
    'Source changed during import.',
  );
  const recipe = editsFor(take, framing);
  await save(join(folder, 'framing.json'), json(recipe));
  const edit = ['edit', 'Take.screenbooth', 'framing.json', 'Demo.screenbooth'];
  await call(...edit, '--dry-run');
  await call(...edit);
  const verification = await call('deliver', 'Demo.screenbooth', 'Review');
  check(
    verification.passed === true &&
      verification.frameCount > 0 &&
      Math.round(verification.duration * 60) === frames,
    'Delivery verification failed. Keep the output private.',
  );
  const review = join(folder, 'Review');
  const paths = {
    project: join(folder, 'Demo.screenbooth'),
    movie: join(review, 'demo.mp4'),
    preview: join(review, 'preview.html'),
    contactSheet: join(review, 'review', 'contact-sheet.jpg'),
    draft: join(review, 'PR.md'),
  };
  await Promise.all(Object.values(paths).map((p) => access(p, constants.R_OK)));
  const note =
    '\nWalkthrough made from screenshots with scripted pointer motion.' +
    (credit
      ? '\n\nMade with [Screen Booth](https://screenbooth.app/developers?utm_source=github&utm_medium=referral&utm_campaign=developer).'
      : '') +
    '\n';
  await appendFile(paths.draft, note);
  const report = {
    ...info,
    mode,
    seconds: frames / 60,
    checks: verification.frameCount,
    passed: true,
    ...paths,
  };
  await save(join(folder, 'result.json'), json(report));
  return report;
}
async function main() {
  process.umask(0o077);
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { out: { type: 'string' }, url: { type: 'string' }, credit: { type: 'boolean' } },
  });
  const [mode, input] = positionals;
  if (mode === 'doctor') return doctor();
  check(
    ['sample', 'stills', 'browser'].includes(mode) &&
      positionals.length === (mode === 'sample' ? 1 : 2) &&
      values.out &&
      (mode === 'browser') === !!values.url,
    'Use doctor, sample --out DIR, stills steps.json --out DIR or browser flow.json --url http://127.0.0.1:3000 --out DIR. Add --credit only when requested.',
  );
  return makeDemo({ mode, input, ...values });
}
if (process.argv[1] && (await realpath(process.argv[1])) === ownPath) {
  main()
    .then((result) => console.log(json(result)))
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
}
