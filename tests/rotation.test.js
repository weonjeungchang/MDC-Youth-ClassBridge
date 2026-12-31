const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '../src/Rotation.gs'), 'utf8');
const R = new Function(`${source}
return { moveToBack_, planAssignment_, autoComplete_, replayQueue_, listReassignable_, needsReview_ };`)();

function review(queue, m, merges) {
  return R.needsReview_(m, R.listReassignable_(queue, m, merges));
}

const G = ['T01', 'T02', 'T03'];
const B = ['T04', 'T05', 'T06', 'T07'];

let seq = 0;
function merge(over) {
  seq += 1;
  return {
    id: `M${seq}`, date: '2027-01-03', groupId: 'G', absentIds: ['T01'], assigneeId: 'T02',
    assignMode: 'AUTO', status: 'SCHEDULED', completedSeq: null,
    createdAt: `2027-01-01T00:00:${String(seq).padStart(2, '0')}Z`, ...over,
  };
}

test('첫 순번이 불참하면 다음 교사를 추천하고 첫 순번은 유지한다', () => {
  const plan = R.planAssignment_(G, 'G', '2027-01-03', ['T01'], []);
  assert.equal(plan.candidates[0], 'T02');
  assert.deepEqual(R.moveToBack_(G, 'T02'), ['T01', 'T03', 'T02']);
  assert.deepEqual(G, ['T01', 'T02', 'T03']);
});

test('다른 그룹의 일정은 추천과 큐에 영향을 주지 않는다', () => {
  const m = merge({ status: 'COMPLETED', completedSeq: 1 });
  assert.equal(R.planAssignment_(B, 'B', '2027-01-03', ['T04'], [m]).candidates[0], 'T05');
  assert.deepEqual(R.replayQueue_(B, 'B', [m]), B);
});

test('미래 일정을 연속 등록하면 서로 다른 교사를 추천한다', () => {
  const first = merge({ absentIds: ['T04'], assigneeId: 'T05', groupId: 'B' });
  const plan = R.planAssignment_(B, 'B', '2027-01-10', ['T04'], [first]);
  assert.equal(plan.candidates[0], 'T06');
});

test('취소된 일정은 추천에 반영하지 않는다', () => {
  const m = merge({ status: 'CANCELLED' });
  assert.equal(R.planAssignment_(G, 'G', '2027-01-03', ['T01'], [m]).candidates[0], 'T02');
});

test('새 후보가 없으면 같은 날 예정 일정에 추가하도록 안내한다', () => {
  const m = merge();
  assert.deepEqual(R.planAssignment_(G, 'G', '2027-01-03', ['T03'], [m]),
    { errorCode: null, candidates: [], joinableIds: [m.id] });
});

test('배정할 수 없는 불참 등록은 이유를 반환한다', () => {
  const m = merge();
  const code = (ids, merges = []) =>
    R.planAssignment_(G, 'G', '2027-01-03', ids, merges).errorCode;
  assert.equal(code(G), 'NO_CANDIDATE');
  assert.equal(code([]), 'NO_ABSENTEE');
  assert.equal(code(['T01', 'T01']), 'DUPLICATE_ABSENTEE');
  assert.equal(code(['T04']), 'GROUP_MISMATCH');
  assert.equal(code(['T01'], [m]), 'ALREADY_REGISTERED');
  assert.equal(code(['T02'], [m]), 'ABSENTEE_IS_ASSIGNEE');
});

test('시각이 지난 예정 일정만 날짜순으로 완료한다', () => {
  const later = merge({ date: '2027-01-10' });
  const earlier = merge({ date: '2027-01-03' });
  const cancelled = merge({ status: 'CANCELLED' });
  const old = merge({ status: 'COMPLETED', completedSeq: 4 });
  const run = (now) => R.autoComplete_([later, earlier, cancelled, old], now)
    .map((m) => [m.status, m.completedSeq]);
  const rest = [['CANCELLED', null], ['COMPLETED', 4]];
  assert.deepEqual(run('2027-01-03 12:29'), [['SCHEDULED', null], ['SCHEDULED', null], ...rest]);
  assert.deepEqual(run('2027-01-03 12:30'), [['SCHEDULED', null], ['COMPLETED', 5], ...rest]);
  assert.deepEqual(run('2027-01-10 12:30'), [['COMPLETED', 6], ['COMPLETED', 5], ...rest]);
});

test('정정 후 날짜가 아닌 완료 순서대로 큐를 재생한다', () => {
  const a = merge({ status: 'COMPLETED', completedSeq: 2, date: '2027-01-03', assigneeId: 'T02' });
  const b = merge({ status: 'COMPLETED', completedSeq: 1, date: '2027-01-10', assigneeId: 'T01' });
  assert.deepEqual(R.replayQueue_(G, 'G', [a, b]), ['T03', 'T01', 'T02']);
  assert.deepEqual(R.replayQueue_(G, 'G', [{ ...a, assigneeId: 'T03' }, b]), ['T02', 'T01', 'T03']);
});

test('정상 완료에는 재검토가 없고 앞 일정이 취소되면 표시한다', () => {
  const a = merge({ groupId: 'B', absentIds: ['T04'], assigneeId: 'T05' });
  const b = merge({ groupId: 'B', absentIds: ['T04'], assigneeId: 'T06', date: '2027-01-10' });
  assert.equal(review(B, b, [a, b]), false);

  const done = { ...a, status: 'COMPLETED', completedSeq: 1 };
  assert.equal(review(R.moveToBack_(B, 'T05'), b, [done, b]), false);

  const cancelled = { ...a, status: 'CANCELLED' };
  assert.equal(review(B, b, [cancelled, b]), true);
  assert.equal(review(B, { ...b, assignMode: 'MANUAL' }, [cancelled, b]), false);
});
