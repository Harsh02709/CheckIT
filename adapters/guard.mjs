// Passed inline to the pinned image. Confirm limits inside the process' own
// cgroup because Docker may accept flags and silently ignore them.
import fs from 'node:fs';

const read = name => fs.readFileSync('/sys/fs/cgroup/' + name, 'utf8').trim();
const [quota, period] = read('cpu.max').split(' ').map(Number);
const memory = Number(read('memory.max'));
const pids = Number(read('pids.max'));
const unsafe = Object.entries(process.env).some(([name, value]) =>
  value && !['PATH', 'HOSTNAME', 'NODE_VERSION', 'YARN_VERSION', 'HOME', 'PORT'].includes(name));

if (!(quota > 0 && period > 0 && quota / period <= 0.5 &&
    memory > 0 && memory <= 192 * 1024 * 1024 && read('memory.swap.max') === '0' &&
    pids > 0 && pids <= 48 && process.getuid() === 1000 &&
    fs.readdirSync('/sys/class/net').every(dev => dev === 'lo')) || unsafe) {
  process.exit(78);
}

if (process.argv[1] === 'serve') {
  // Modules may check process.argv[1] to distinguish startup from a library import.
  process.argv[1] = '/app/server.mjs';
  await import('file:///app/server.mjs');
}
