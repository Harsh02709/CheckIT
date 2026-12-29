import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BrowserSession } from './browser.mjs';
import { prepare } from './transport.mjs';

// Both versions display a status immediately. Only its final value is evidence
// of the reservation. Replace the node to exercise a typical UI re-render.
function reservation(markup) {
  return {
    handler: (_, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(`
      <!doctype html>
      <button id="book">Book</button>
      <output id="status">Pending</output>
      <script>
        document.querySelector('#book').onclick = () => setTimeout(() => {
          document.querySelector('#status').outerHTML = '${markup}';
        }, 200);
      </script>`),
  };
}

const confirmed = reservation('<output id="status">  Booked  </output>');

async function compare(t, candidate) {
  const servers = [];
  const browser = new BrowserSession();
  t.after(async () => {
    await browser.close();
    for (const server of servers) server.close();
  });
  const origins = await prepare({ sources: [confirmed, candidate] }, servers);
  const [check] = await browser.journeys({
    timeoutMs: 1500, viewports: [{ width: 640, height: 480 }],
    journey: {
      name: 'Reservation', path: '/',
      steps: [{ selector: '#book', click: true }, { selector: '#status', text: 'Booked' }],
    },
  }, origins);
  return check;
}

test('visible text waits for a delayed update after a click', async t => {
  const check = await compare(t, confirmed);
  assert.equal(check.status, 'PASS', check.message);
  for (const side of [check.baseline, check.candidate]) {
    assert.deepEqual(side.steps[1], { selector: '#status', expected: 'Booked', actual: 'Booked' });
  }
});

test('a mismatch records the last visible value and ignores hidden text', async t => {
  const check = await compare(t, reservation('<output id="status">Sold out<span hidden>Booked</span></output>'));
  assert.equal(check.status, 'FAIL', check.message);
  assert.deepEqual(check.candidate.errors, ['Unexpected text at #status']);
  assert.equal(check.candidate.steps[1].actual, 'Sold out');
});
