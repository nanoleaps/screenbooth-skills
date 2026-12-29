import { inspectText, check, keys } from './checks.mjs';

export function localURL(value) {
  const u = new URL(value);
  check(
    ['http:', 'https:'].includes(u.protocol) &&
      ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname) &&
      !u.username &&
      !u.password &&
      !u.search &&
      !u.hash,
    'Use a loopback HTTP(S) URL without credentials, query or fragment.',
  );
  return u;
}

export function validateFlow(flow) {
  keys(flow, ['title', 'steps'], ['viewport']);
  inspectText(flow.title);
  const { width, height } = flow.viewport ?? { width: 1440, height: 900 };
  for (const side of [width, height])
    check(
      Number.isInteger(side) && side >= 320 && side <= 1920 && side % 2 === 0,
      'Use even viewport sides between 320 and 1920.',
    );
  check(Array.isArray(flow.steps) && flow.steps.length >= 2 && flow.steps.length <= 32, 'Use 2–32 steps.');
  let frames = 0;
  for (const [index, step] of flow.steps.entries()) {
    keys(step, ['expect', 'caption'], ['click', 'seconds', 'focus', 'wide', 'fill', 'press']);
    inspectText(step.caption);
    check(
      Array.isArray(step.expect) && step.expect.length && step.expect.length <= 10,
      'Require visible evidence at every step.',
    );
    for (const item of step.expect) {
      keys(item, ['selector'], ['text', 'count', 'value']);
      inspectText(item.selector, 250);
      check(
        item.text !== undefined || item.count !== undefined || item.value !== undefined,
        'Check text, value or visible count.',
      );
      if (item.text !== undefined) inspectText(item.text, 400);
      if (item.value !== undefined) inspectText(item.value, 200);
      if (item.count !== undefined)
        check(
          Number.isInteger(item.count) && item.count >= 0,
          'Expected count must be a nonnegative integer.',
        );
    }
    const actions = ['click', 'fill', 'press'].filter((k) => k in step);
    check(
      actions.length === (index === flow.steps.length - 1 ? 0 : 1),
      'Put one action on each step except the last.',
    );
    if (step.click !== undefined) inspectText(step.click, 250);
    for (const action of ['fill', 'press'])
      if (action in step) {
        keys(step[action], ['selector', 'value']);
        inspectText(step[action].selector, 250);
        inspectText(step[action].value, 200);
      }
    if (step.focus !== undefined) inspectText(step.focus, 250);
    check(step.wide === undefined || typeof step.wide === 'boolean', 'wide must be a boolean.');
    check(
      !('wide' in step || 'focus' in step) || (step.click && !(step.wide && step.focus)),
      'Use either focus or wide with a click.',
    );
    const s = step.seconds === undefined ? Math.max(2.5, Math.ceil(step.caption.length / 14)) : step.seconds;
    check(Number.isFinite(s) && s >= 0.5 && s <= 15, 'Invalid step duration.');
    frames += Math.round(s * 60);
  }
  check(frames <= 3600, 'Keep the walkthrough within 60 seconds.');
  return { width, height };
}

async function verify(page, checks) {
  for (const expected of checks) {
    const target = page.locator(expected.selector).filter({ visible: true });
    // Wait for this exact state, including disappearing rows. No arbitrary sleeps.
    await page.waitForFunction(() => document.fonts.status === 'loaded');
    const end = Date.now() + 5000;
    for (;;) {
      const count = await target.count();
      if (
        count === (expected.count ?? 1) &&
        (expected.text === undefined ||
          (count === 1 && (await target.innerText()).trim() === expected.text)) &&
        (expected.value === undefined || (count === 1 && (await target.inputValue()) === expected.value))
      )
        break;
      if (Date.now() >= end) throw Error('Expected UI state missing.');
      await page.waitForTimeout(80);
    }
  }
}

async function center(locator, viewport) {
  const box = await locator.boundingBox();
  check(box && box.width > 0 && box.height > 0, 'Missing target.');
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  check(x >= 0 && x < viewport.width && y >= 0 && y < viewport.height, 'Target out of frame.');
  return { x, y };
}

export async function collect(flow, address) {
  const viewport = validateFlow(flow);
  const url = localURL(address);
  const { chromium } = await import('playwright').catch(() => {
    throw Error('Browser mode needs Playwright. See references/browser.md for the locked setup.');
  });
  const browser = await chromium.launch({ args: ['--disable-background-networking', '--disable-quic'] });
  try {
    const context = await browser.newContext({
      viewport,
      deviceScaleFactor: 1,
      serviceWorkers: 'block',
      acceptDownloads: false,
      reducedMotion: 'reduce',
      permissions: [],
      locale: 'en-US',
      timezoneId: 'UTC',
    });
    await context.route('**/*', (route) => {
      const request = route.request();
      const u = new URL(request.url());
      // Fetch redirects ourselves one hop at a time, so an external Location is checked again.
      if (u.origin !== url.origin || !['GET', 'HEAD'].includes(request.method())) return route.abort();
      return route
        .fetch({ maxRedirects: 0, timeout: 8000 })
        .then((response) => route.fulfill({ response }))
        .catch(() => route.abort().catch(() => {}));
    });
    await context.routeWebSocket(/.*/, (ws) => ws.close());
    const page = await context.newPage();
    let failed = false;
    page.on('pageerror', () => {
      failed = true;
    });
    context.on('page', (p) => {
      if (p !== page) {
        failed = true;
        void p.close();
      }
    });
    page.setDefaultTimeout(5000);
    const response = await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 15000 });
    check(response?.ok() && new URL(page.url()).origin === url.origin, 'Local test page did not load.');
    const steps = [],
      images = [],
      framing = [];
    let budget = 64 * 1024 * 1024;
    for (const [i, step] of flow.steps.entries()) {
      try {
        const action = step.click ? page.locator(step.click) : null;
        if (action) await action.click({ trial: true });
        await verify(page, step.expect);
        if (i && flow.steps[i - 1].focus) {
          const point = await center(page.locator(flow.steps[i - 1].focus), viewport);
          framing.at(-1).focus = { x: point.x / viewport.width, y: point.y / viewport.height };
        }
        const shot = {
          image: 'step-' + (i + 1) + '.png',
          seconds: step.seconds ?? Math.max(2.5, Math.ceil(step.caption.length / 14)),
          caption: step.caption,
        };
        if (action) {
          shot.click = await center(action, viewport);
          framing.push({ wide: step.wide === true });
        }
        check(!(await page.locator('input[type=password]:visible').count()), 'Private content.');
        const png = await page.screenshot({ animations: 'disabled', caret: 'hide', scale: 'css' });
        await verify(page, step.expect);
        check(!failed && new URL(page.url()).origin === url.origin, 'Unexpected browser state.');
        budget -= png.length;
        check(budget >= 0 && png.length <= 16 * 1024 * 1024, 'Screenshot budget exceeded.');
        steps.push(shot);
        images.push(png);
        if (action) await action.click();
        if (step.fill) await page.locator(step.fill.selector).fill(step.fill.value);
        if (step.press) await page.locator(step.press.selector).press(step.press.value);
      } catch {
        throw Error(
          'Step ' +
            (i + 1) +
            ' failed. Check the expected state, visible controls, test data and page errors. No screenshots saved.',
        );
      }
    }
    return { plan: { version: 1, title: flow.title, steps }, images, framing };
  } finally {
    await browser.close();
  }
}
