const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createGas } = require('./gas');

const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8').replace(/\r\n/g, '\n');
const source = /  function planLocally[\s\S]*?\n  }\n/.exec(html)[0];
const planLocally = new Function(source + 'return planLocally;')();

test('화면의 담당 추천은 서버 결과와 항상 같다', () => {
  let seed = 7;
  const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const dates = ['2027-01-03', '2027-01-10', '2027-01-17'];
  let compared = 0;
  for (let round = 0; round < 40; round++) {
    const g = createGas();
    g.app.setup_(g.book);
    for (let step = 0; step < 12; step++) {
      const board = g.app.getDashboard().data;
      const team = random(2) ? ['T01', 'T02', 'T03'] : ['T04', 'T05', 'T06', 'T07'];
      const absent = team.filter(() => random(2));
      if (!absent.length) continue;
      const date = dates[random(3)];
      const server = g.app.previewAssignment(date, absent);
      const local = planLocally(board, date, absent);
      compared++;
      if (!server.ok) { assert.equal(local.error, server.message); continue; }
      assert.deepEqual(local.candidates.map((t) => t.id), server.data.candidates.map((t) => t.id));
      assert.deepEqual(local.joinable.map((m) => m.id).sort(), server.data.joinable.map((m) => m.id).sort());
      if (!local.candidates.length) continue;
      const pick = local.candidates[random(local.candidates.length)].id;
      const made = g.app.createMerge({ date, absentIds: absent, assigneeId: pick }, 'parity-' + round + '-' + step);
      assert.equal(made.ok, true);
      assert.deepEqual(made.data.board, g.app.getDashboard().data);
      if (random(4) === 0) g.app.cancelMerge(made.data.id, 1, 'cancel-' + round + '-' + step);
    }
  }
  assert.ok(compared > 200);
});
