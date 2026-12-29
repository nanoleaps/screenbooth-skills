#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { constants, lstat, mkdtemp, open, readdir, realpath, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { doctor, makeDemo, runCLI } from '../skills/screenbooth-demo/scripts/demo.mjs';
import { check, outputParent, validatePlan } from '../skills/screenbooth-demo/scripts/checks.mjs';
import { Capture, supportsCapture } from './capture.mjs';

const number = z.number().nonnegative(),
  unit = number.max(1);
const interval = { start: number, end: number };
const text = z
  .string()
  .min(1)
  .max(88)
  .regex(/^[^\x00-\x1f\x7f\u2028\u2029]+$/);
const op = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('trim'), ...interval }),
  z.strictObject({ op: z.literal('cut'), ...interval }),
  z.strictObject({ op: z.literal('caption'), ...interval, text }),
  z.strictObject({ op: z.literal('focus'), click: number, x: unit, y: unit }),
  z.strictObject({ op: z.literal('trigger'), click: number, enabled: z.boolean() }),
  z.strictObject({
    op: z.literal('camera'),
    mode: z.literal('adaptive'),
    zoom: z.number().min(1).max(3),
    enabled: z.boolean(),
  }),
]);
const step = z.strictObject({
  image: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9 _.-]{0,120}\.png$/i),
  seconds: z.number().min(0.5).max(15),
  caption: text.optional(),
  click: z.strictObject({ x: number, y: number }).optional(),
});
const id = z.string().uuid();
const write = (file, data) => writeFile(file, data, { flag: 'wx', mode: 0o600 });
const response = (data) => ({ content: [{ type: 'text', text: JSON.stringify(data) }] });

export async function stage(inputs, plan, folder) {
  validatePlan(plan);
  let budget = 64 * 1024 * 1024;
  check((await realpath(inputs)) === inputs, 'The approved folder changed.');
  for (const name of new Set(plan.steps.map((s) => s.image))) {
    step.shape.image.parse(name);
    const file = await open(
      join(inputs, name),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const stat = await file.stat();
      check(
        stat.isFile() &&
          stat.nlink === 1 &&
          stat.size >= 24 &&
          stat.size <= 16 * 1024 * 1024 &&
          (budget -= stat.size) >= 0,
        'Use ordinary PNGs up to 16 MiB each and 64 MiB total.',
      );
      const data = await file.readFile();
      check(
        data.length === stat.size && data.subarray(0, 8).toString('hex') === '89504e470d0a1a0a',
        'Invalid or changed PNG.',
      );
      await write(join(folder, name), data);
    } finally {
      await file.close();
    }
  }
  const manifest = join(folder, 'steps.json');
  await write(manifest, JSON.stringify(plan));
  return manifest;
}

export async function createServer({ out, inputs, allowWindow = false }) {
  const base = await outputParent(out);
  const root = await mkdtemp(join(base, 'ScreenBooth-MCP-'));
  if (inputs) {
    inputs = await outputParent(inputs);
    check(
      (await lstat(inputs)).isDirectory() && inputs !== base && !base.startsWith(inputs + sep),
      'Use a separate approved PNG folder.',
    );
  }
  const projects = new Map();
  const server = new McpServer({ name: 'screenbooth-local', version: '0.1.0' });
  const shutdown = new AbortController();
  let busy = false,
    capture;
  const guard = async (path) => {
    check(path.startsWith(root + sep) && (await realpath(path)) === path, 'Outside this local session.');
  };
  const folder = async () => {
    check((await realpath(root)) === root, 'The local session moved.');
    return mkdtemp(join(root, 'run-'));
  };
  async function remember(path) {
    await guard(path);
    check(path.endsWith('.screenbooth') && (await lstat(path)).isDirectory(), 'Missing project.');
    const project = randomUUID();
    projects.set(project, path);
    return { project, path };
  }
  async function lookup(project) {
    const path = projects.get(project);
    check(path, 'Choose a project handle returned in this session.');
    await guard(path);
    for (const file of await readdir(path, { withFileTypes: true })) {
      check(
        file.isFile() && (await lstat(join(path, file.name))).nlink === 1,
        'Session project changed. Use a fresh project.',
      );
    }
    return path;
  }
  function tool(name, description, shape, work, readOnly = false) {
    server.registerTool(
      'screenbooth_' + name,
      {
        description,
        inputSchema: z.strictObject(shape),
        annotations: { readOnlyHint: readOnly, destructiveHint: false, openWorldHint: false },
      },
      async (args, extra) => {
        if (busy || (capture?.child && name !== 'capture_control'))
          return { ...response({ error: 'Finish the active operation first.' }), isError: true };
        busy = true;
        try {
          const signal = AbortSignal.any([extra.signal, shutdown.signal]);
          signal.throwIfAborted();
          return response(await work(args, signal));
        } catch (e) {
          return {
            ...response({
              error: extra.signal.aborted
                ? 'Cancelled.'
                : e.code
                  ? 'Local file unavailable. Check the approved folders and app installation.'
                  : String(e.message).slice(0, 450),
            }),
            isError: true,
          };
        } finally {
          busy = false;
        }
      },
    );
  }
  tool(
    'doctor',
    'Check the installed Mac version and the session capabilities.',
    {},
    async () => ({ ...(await doctor()), stills: !!inputs, window: allowWindow && (await supportsCapture()) }),
    true,
  );
  tool(
    'sample',
    'Create and verify a ten-second fictional board walkthrough in a new private folder.',
    {},
    async (_, signal) => {
      const result = await makeDemo({ mode: 'sample', out: await folder(), signal });
      return { ...result, ...(await remember(result.project)) };
    },
  );
  if (inputs)
    tool(
      'walkthrough',
      'Build a local editable project from a reviewed sequence of approved PNG filenames. Click coordinates are pixels in the current frame.',
      { title: text, steps: z.array(step).min(2).max(32) },
      async (args, signal) => {
        const dir = await folder();
        const input = await stage(inputs, { version: 1, ...args }, dir);
        const result = await makeDemo({ mode: 'stills', input, out: dir, signal });
        return { ...result, ...(await remember(result.project)) };
      },
    );
  tool(
    'inspect',
    'Get current revision, source click times and duration for a session project.',
    { project: id },
    async ({ project }, signal) => {
      const p = await lookup(project);
      const { revision, duration, clicks, outputDuration, trim } = await runCLI(['inspect', p], root, signal);
      return { project, revision, duration, clicks, outputDuration, trim };
    },
    true,
  );
  tool(
    'edit',
    'Validate typed edits against the inspected revision. Set apply to true to save a new editable copy. Focus coordinates are normalized.',
    {
      project: id,
      revision: z.string().min(1).max(128),
      edits: z.array(op).min(1).max(64),
      apply: z.boolean().default(false),
    },
    async ({ project, revision, edits, apply }, signal) => {
      const source = await lookup(project),
        dir = await folder(),
        dest = join(dir, 'Edited.screenbooth');
      const recipe = join(dir, 'edits.json');
      await write(recipe, JSON.stringify({ version: 1, revision, edits }));
      const args = ['edit', source, recipe, dest];
      await runCLI([...args, '--dry-run'], dir, signal);
      if (!apply) return { valid: true, applied: false };
      await runCLI(args, dir, signal);
      return { applied: true, ...(await remember(dest)) };
    },
  );
  tool(
    'deliver',
    'Render and verify the selected project locally. Return paths to the MP4, contact sheet, review page and PR draft. Nothing is posted.',
    { project: id },
    async ({ project }, signal) => {
      const p = await lookup(project),
        dir = await folder(),
        dest = join(dir, 'Review');
      const result = await runCLI(['deliver', p, dest], dir, signal);
      check(result.passed === true && result.frameCount > 0, 'Media checks failed. Do not share.');
      const files = {
        movie: join(dest, 'demo.mp4'),
        preview: join(dest, 'preview.html'),
        contactSheet: join(dest, 'review', 'contact-sheet.jpg'),
        draft: join(dest, 'PR.md'),
      };
      for (const file of Object.values(files)) await guard(file);
      return { project, checks: result.frameCount, passed: true, ...files };
    },
  );
  if (allowWindow) {
    tool(
      'capture_window',
      'Only on explicit request. Open the macOS picker for a single silent window. Selection starts recording. Use capture_control for status, markers, stop or cancel.',
      {
        seconds: z.number().int().min(1).max(60),
      },
      async ({ seconds }, signal) => {
        check(
          !capture || ['cancelled', 'failed', 'saved'].includes(capture.state),
          'Finish the existing capture first.',
        );
        check(await supportsCapture(), 'The installed app has no interactive window CLI.');
        const directory = await folder();
        signal.throwIfAborted();
        capture = new Capture();
        capture.start(directory, seconds);
        return { state: capture.state };
      },
    );
    tool(
      'capture_control',
      'Poll a pending session or send an explicit control. Check for complete or saved before editing.',
      {
        action: z.enum(['status', 'mark', 'stop', 'cancel']),
        label: text.optional(),
      },
      async ({ action, label }) => {
        check(capture, 'No capture in this session.');
        capture.control(action, label);
        if (capture.state === 'complete') {
          const { project, markers } = capture.result;
          check(
            dirname(project) === join(capture.directory, 'take') &&
              basename(project).endsWith('.screenbooth'),
            'Unexpected capture output.',
          );
          capture.saved = { ...(await remember(project)), markers };
          capture.state = 'saved';
        }
        return { state: capture.state, controlRejected: !!capture.rejected, ...capture.saved };
      },
    );
  }
  server.server.onclose = () => {
    shutdown.abort();
    capture?.abort();
  };
  return server;
}
async function main() {
  process.umask(0o077);
  const { values } = parseArgs({
    options: { out: { type: 'string' }, inputs: { type: 'string' }, 'allow-window': { type: 'boolean' } },
  });
  check(
    values.out,
    'Specify --out /absolute/output/directory. Optional --inputs /approved/pngs and --allow-window.',
  );
  const server = await createServer({
    out: resolve(values.out),
    inputs: values.inputs,
    allowWindow: values['allow-window'],
  });
  const transport = new StdioServerTransport(process.stdin, process.stdout, { maxBufferSize: 256 * 1024 });
  await server.connect(transport);
  const stop = () => void server.close();
  process.stdin.once('end', stop);
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}
if (process.argv[1] && (await realpath(process.argv[1])) === fileURLToPath(import.meta.url)) {
  main().catch(() => {
    console.error('Cannot start Screen Booth MCP. Check Node 22+, --out and optional --inputs folders.');
    process.exitCode = 1;
  });
}
