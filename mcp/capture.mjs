import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { bin, doctor } from '../skills/screenbooth-demo/scripts/demo.mjs';
import { check } from '../skills/screenbooth-demo/scripts/checks.mjs';

export async function supportsCapture() {
  const { macOS } = await doctor();
  const [major, minor] = macOS.split('.').map(Number);
  if (major === 15 && minor < 2) return false;
  const { stdout } = await promisify(execFile)(bin, ['--help'], { timeout: 5000 });
  return stdout.includes('screenboothctl capture ') && stdout.includes('--pick');
}

// One interactive session per local server. The agent cannot enumerate the
// desktop, name a window, bypass the picker or turn on secondary devices.
export class Capture {
  constructor(launch = spawn) {
    this.launch = launch;
  }
  start(directory, seconds) {
    check(!this.child, 'Check the current capture before starting another one.');
    this.directory = directory;
    this.state = 'picking';
    const child = (this.child = this.launch(
      bin,
      ['capture', join(directory, 'take'), '--seconds', String(seconds), '--pick'],
      { stdio: 'pipe' },
    ));
    let stdout = '',
      pending = '',
      failed = false;
    const timeout = setTimeout(() => this.abort(), 170000);
    child.stdin.on('error', () => {});
    child.once('error', () => {
      failed = true;
    });
    child.stdout.setEncoding('utf8').on('data', (data) => {
      if (stdout.length + data.length > 32768) {
        failed = true;
        this.abort();
        return;
      }
      stdout += data;
    });
    child.stderr.setEncoding('utf8').on('data', (data) => {
      pending += data;
      if (pending.length > 32768) {
        failed = true;
        this.abort();
        return;
      }
      const lines = pending.split('\n');
      pending = lines.pop();
      for (const line of lines) {
        try {
          const m = JSON.parse(line);
          if (m.state === 'recording' && this.state === 'picking') this.state = 'recording';
          if (m.state === 'control_rejected') this.rejected = true;
        } catch {}
      }
    });
    child.once('close', (code) => {
      clearTimeout(timeout);
      if (child !== this.child) return;
      this.child = null;
      if (this.state === 'cancelling' || code === 130) {
        this.state = 'cancelled';
        return;
      }
      this.state = 'failed';
      if (!failed && code === 0) {
        try {
          const result = JSON.parse(stdout);
          if (typeof result.project === 'string' && Array.isArray(result.markers)) {
            this.result = result;
            this.state = 'complete';
          }
        } catch {}
      }
    });
  }
  control(action, label) {
    if (action === 'cancel') {
      this.abort();
      return;
    }
    if (action === 'status') return;
    check(this.state === 'recording' && this.child, 'Wait until the selected window is recording.');
    if (action === 'mark') {
      check(
        typeof label === 'string' &&
          label.trim() &&
          Buffer.byteLength(label) <= 80 &&
          !/[\x00-\x1f\x7f\u2028\u2029]/.test(label),
        'Use a single short marker.',
      );
      this.child.stdin.write('mark ' + label + '\n');
    } else if (action === 'stop') {
      this.state = 'stopping';
      this.child.stdin.write('stop\n');
    }
  }
  abort() {
    if (!this.child || this.state === 'cancelling') return;
    this.state = 'cancelling';
    const child = this.child;
    child.kill('SIGTERM');
    setTimeout(() => {
      if (this.child === child) child.kill('SIGKILL');
    }, 16000).unref();
  }
}
