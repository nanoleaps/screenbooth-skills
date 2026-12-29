import { constants, open, realpath } from 'node:fs/promises';
import { basename, resolve } from 'node:path';

export function check(condition, message) {
  if (!condition) throw Error(message);
}
export function keys(value, required, optional = []) {
  check(
    value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      required.every((k) => Object.hasOwn(value, k)) &&
      Object.keys(value).every((k) => required.includes(k) || optional.includes(k)),
    'Unexpected or missing fields. Review the example format.',
  );
}
export function inspectText(value, max = 88) {
  check(
    typeof value === 'string' &&
      value.trim() &&
      value.length <= max &&
      !/[\x00-\x1F\x7F\u2028\u2029]/.test(value),
    'Use short single-line text.',
  );
}
export async function loadJSON(input) {
  const handle = await open(input, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    check(stat.isFile() && stat.size > 0 && stat.size <= 65536, 'Choose a regular JSON file under 64 KiB.');
    const data = await handle.readFile('utf8');
    check(Buffer.byteLength(data) === stat.size, 'Input changed.');
    try {
      return JSON.parse(data);
    } catch {
      throw Error('Invalid JSON.');
    }
  } finally {
    await handle.close();
  }
}
export async function outputParent(input) {
  const parent = await realpath(resolve(input));
  check(
    !parent.split('/').some((x) => /\.screenbooth$/i.test(x)),
    'Choose a folder outside project packages.',
  );
  return parent;
}
export function validatePlan(plan) {
  keys(plan, ['version', 'title', 'steps']);
  inspectText(plan.title);
  check(
    plan.version === 1 && Array.isArray(plan.steps) && plan.steps.length >= 2 && plan.steps.length <= 32,
    'Use 2–32 steps and version 1.',
  );
  let frames = 0;
  for (const [i, s] of plan.steps.entries()) {
    keys(s, ['image', 'seconds'], ['caption', 'click']);
    check(
      typeof s.image === 'string' &&
        basename(s.image) === s.image &&
        !/^[.]|[\\:\x00-\x1f]/.test(s.image) &&
        /\.png$/i.test(s.image),
      'Use a PNG filename without a path.',
    );
    if ('caption' in s) inspectText(s.caption);
    if ('click' in s) {
      keys(s.click, ['x', 'y']);
      check(
        i < plan.steps.length - 1 && [s.click.x, s.click.y].every((v) => Number.isFinite(v) && v >= 0),
        'End without a click. Use non-negative PNG pixel coordinates.',
      );
    }
    check(Number.isFinite(s.seconds) && s.seconds >= 0.5 && s.seconds <= 15, 'Use 0.5–15 seconds per step.');
    frames += Math.round(s.seconds * 60);
  }
  check(frames <= 3600, 'Keep the walkthrough within 60 seconds.');
  return frames;
}
