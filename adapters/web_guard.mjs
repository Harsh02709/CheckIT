// This trusted entry point runs inside the pinned Playwright image, before any
// browser launch or reads from either site. Repeat the probe on the actual job.
import fs from 'node:fs';

const limit = name => fs.readFileSync('/sys/fs/cgroup/' + name, 'utf8').trim();
const [quota, period] = limit('cpu.max').split(' ').map(Number);
const memory = Number(limit('memory.max'));
const pids = Number(limit('pids.max'));
const allowed = new Set(['HOME', 'LANG', 'PATH', 'PLAYWRIGHT_BROWSERS_PATH']);
const flags = fs.readFileSync('/proc/self/status', 'utf8');

if (!(quota > 0 && period > 0 && quota / period <= 2 &&
      memory > 0 && memory <= 1024 ** 3 && limit('memory.swap.max') === '0' &&
      pids > 0 && pids <= 256 && process.getuid() === 1000 &&
      fs.readdirSync('/sys/class/net').every(dev => dev === 'lo') &&
      /^NoNewPrivs:\s+1$/m.test(flags) && /^CapEff:\s+0+$/m.test(flags) &&
      Object.keys(process.env).every(name => allowed.has(name)))) {
  console.error('Browser isolation or resource limits unavailable');
  process.exit(78);
}

if (process.argv[1] === 'web') {
  process.env.CHECKIT_ISOLATED_WEB = '1';
  await import('file:///runtime/runners/run.mjs');
} else if (process.argv[1] !== 'check') {
  process.exit(78);
}
