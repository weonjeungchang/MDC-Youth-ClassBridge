const test = require('node:test');
const assert = require('node:assert/strict');
const { createGas } = require('./gas');

const TODAY = '2027-01-03';
let n = 0;
const rid = () => `request-${++n}`;

function start() {
  const g = createGas();
  g.app.setup_(g.book);
  const ok = (r) => { assert.equal(r.ok, true, r.message); return r.data; };
  const fails = (r, code) => { assert.equal(r.errorCode, code); assert.ok(r.message); };
  const create = (absentIds, assigneeId, date = TODAY) =>
    ok(g.app.createMerge({ date, absentIds, assigneeId }, rid())).id;
  const find = (id) => ok(g.app.getHistory({})).merges.find((m) => m.id === id);
  const queue = (group) => JSON.parse(g.sheets.ROTATION.rows.find((r) => r[0] === group)[2]);
  // 자동 완료 시각(12:30)이 된 뒤 누군가 화면을 연 상황
  const finish = () => { g.clock.now = Date.parse('2027-01-03T03:30:00Z'); return ok(g.app.getDashboard()); };
  return { ...g, ok, fails, finish, create, find, queue };
}

test('T01 초기화를 두 번 실행해도 데이터가 그대로다', () => {
  const s = start();
  s.create(['T01'], 'T02');
  const before = JSON.stringify(Object.values(s.sheets).map((x) => x.rows));
  s.app.setup_(s.book);
  assert.equal(JSON.stringify(Object.values(s.sheets).map((x) => x.rows)), before);
  assert.equal(s.sheets.TEACHERS.rows.length, 8);
});

test('T02·T03·T05 완료하면 담당자만 뒤로 가고 통계가 1회 늘어난다', () => {
  const s = start();
  s.create(['T01'], 'T02');
  s.finish();
  assert.deepEqual(s.queue('G'), ['T01', 'T03', 'T02']);
  assert.deepEqual(s.queue('B'), ['T04', 'T05', 'T06', 'T07']);
  const g = s.ok(s.app.getStats({})).find((x) => x.id === 'G');
  assert.equal(g.total, 1);
  assert.deepEqual(g.teachers.map((t) => [t.count, t.lastDate]), [[0, ''], [1, TODAY], [0, '']]);
  assert.equal(s.ok(s.app.getStats({ from: '2027-02-01' }))[0].total, 0);
});

test('여러 반을 함께 맡아도 담당 횟수는 1회다', () => {
  const s = start();
  const id = s.create(['T04', 'T05'], 'T06');
  s.ok(s.app.addAbsentees(id, 1, ['T07'], rid()));
  s.finish();
  const b = s.ok(s.app.getStats({})).find((x) => x.id === 'B');
  assert.equal(b.total, 1);
  assert.deepEqual(b.teachers.map((t) => t.count), [0, 0, 1, 0]);
  assert.deepEqual(s.queue('B'), ['T04', 'T05', 'T07', 'T06']);
});

test('T04 취소하면 큐가 바뀌지 않는다', () => {
  const s = start();
  const id = s.create(['T01'], 'T02');
  s.ok(s.app.cancelMerge(id, 1, rid()));
  assert.deepEqual(s.queue('G'), ['T01', 'T02', 'T03']);
  s.fails(s.app.cancelMerge(id, 2, rid()), 'INVALID_STATUS');
});

test('T06 같은 불참을 다시 등록하면 거부하고 같은 요청 ID는 한 번만 저장한다', () => {
  const s = start();
  const p = { date: TODAY, absentIds: ['T01'], assigneeId: 'T02' };
  const first = s.ok(s.app.createMerge(p, 'same-request'));
  assert.deepEqual(s.ok(s.app.createMerge(p, 'same-request')).id, first.id);
  s.fails(s.app.createMerge(p, rid()), 'ALREADY_REGISTERED');
  assert.equal(s.sheets.MERGES.rows.length, 2);
});

test('T07 후보가 없으면 기존 합반에 추가하거나 이유를 알려준다', () => {
  const s = start();
  s.fails(s.app.previewAssignment(TODAY, ['T01', 'T02', 'T03']), 'NO_CANDIDATE');
  const id = s.create(['T01'], 'T02');
  const preview = s.ok(s.app.previewAssignment(TODAY, ['T03']));
  assert.deepEqual([preview.candidates.length, preview.joinable[0].id], [0, id]);
  s.ok(s.app.addAbsentees(id, 1, ['T03'], rid()));
  assert.deepEqual(s.find(id).absentees.map((t) => t.id), ['T01', 'T03']);
  s.fails(s.app.addAbsentees(id, 2, ['T04'], rid()), 'GROUP_MISMATCH');
});

test('T08 없는 교사나 일정은 거부한다', () => {
  const s = start();
  const p = { date: TODAY, absentIds: ['T01'], assigneeId: 'T02' };
  s.fails(s.app.createMerge({ ...p, absentIds: ['T99'] }, rid()), 'INVALID_INPUT');
  s.fails(s.app.createMerge({ ...p, assigneeId: 'T99' }, rid()), 'INVALID_ASSIGNEE');
  s.fails(s.app.cancelMerge('unknown', 1, rid()), 'NOT_FOUND');
  // 처리자를 보내던 이전 화면의 요청은 저장하지 않고 거부한다.
  s.fails(s.app.createMerge(p, 'T01', rid()), 'INVALID_INPUT');
  assert.equal(s.sheets.MERGES.rows.length, 1);
});

test('T09 변경 요청이 겹치면 한 번만 반영한다', () => {
  const s = start();
  const id = s.create(['T01'], 'T02');
  s.ok(s.app.cancelMerge(id, 1, rid()));
  s.fails(s.app.cancelMerge(id, 1, rid()), 'VERSION_CONFLICT');
  s.lock.available = false;
  s.fails(s.app.cancelMerge(id, 2, rid()), 'BUSY');
});

test('T13 후속 저장이 실패해도 순번이 맞고 정합성 검사로 복구한다', () => {
  const s = start();
  s.create(['T01'], 'T02');
  s.sheets.AUDIT.failWrites = true;
  s.finish();
  assert.deepEqual(s.queue('G'), ['T01', 'T02', 'T03']);
  assert.equal(s.ok(s.app.getDashboard()).groups[0].queue[0].id, 'T01');
  assert.equal(s.ok(s.app.getDashboard()).groups[0].queue[1].id, 'T03');
  s.sheets.AUDIT.failWrites = false;
  assert.deepEqual(s.app.repair_(), { queues: 1, audits: 1 });
  assert.deepEqual(s.queue('G'), ['T01', 'T03', 'T02']);
  assert.deepEqual(s.app.repair_(), { queues: 0, audits: 0 });
});

test('T13 원본 저장이 실패하면 오류를 숨기지 않고 내부 정보는 감춘다', () => {
  const s = start();
  s.sheets.MERGES.failWrites = true;
  const r = s.app.createMerge({ date: TODAY, absentIds: ['T01'], assigneeId: 'T02' }, rid());
  s.fails(r, 'INTERNAL');
  assert.ok(!r.message.includes('write failed'));
});

test('T14 당일 12시 30분이 되면 자동으로 완료한다', () => {
  const s = start();
  const future = s.create(['T01'], 'T02', '2027-01-10');
  const id = s.create(['T04'], 'T05');
  s.clock.now = Date.parse('2027-01-03T03:29:50Z');
  assert.equal(s.ok(s.app.getDashboard()).scheduled.length, 2);
  const board = s.finish();
  assert.deepEqual(board.scheduled.map((m) => m.id), [future]);
  assert.deepEqual(board.recent.map((m) => m.id), [id]);
  assert.deepEqual(s.queue('B'), ['T04', 'T06', 'T07', 'T05']);
  const row = s.sheets.MERGES.rows.find((r) => r[0] === id);
  assert.deepEqual([row[6], row[10], row[11]], ['COMPLETED', '2027-01-03T12:30:00+09:00', '1']);
  s.finish();
  assert.equal(s.sheets.AUDIT.rows.filter((r) => r[3] === 'AUTO_COMPLETE').length, 1);
  s.fails(s.app.cancelMerge(id, 2, rid()), 'INVALID_STATUS');
  // 마감된 당일에는 새로 등록할 수 없다.
  s.fails(s.app.createMerge({ date: TODAY, absentIds: ['T01'], assigneeId: 'T03' }, rid()), 'INVALID_DATE');
});

test('자동 완료를 시트에 저장하지 못해도 조회 결과는 완료로 나온다', () => {
  const s = start();
  s.create(['T01'], 'T02');
  s.create(['T01'], 'T03', '2027-01-10');
  s.sheets.MERGES.failWrites = true;
  s.clock.now = Date.parse('2027-02-01T00:00:00Z');
  const check = () => {
    assert.deepEqual(s.ok(s.app.getDashboard()).groups[0].queue.map((t) => t.id), ['T01', 'T02', 'T03']);
    assert.equal(s.ok(s.app.getStats({}))[0].total, 2);
    assert.ok(s.ok(s.app.getHistory({})).merges.every((m) => m.status === 'COMPLETED'));
  };
  check();
  s.sheets.MERGES.failWrites = false;
  check();
  assert.deepEqual(s.sheets.MERGES.rows.slice(1).map((r) => [r[6], r[11]]), [['COMPLETED', '1'], ['COMPLETED', '2']]);
});

test('T15 미래 일정을 연속 등록하면 다른 교사를 추천한다', () => {
  const s = start();
  s.create(['T04'], 'T05', '2027-01-10');
  assert.equal(s.ok(s.app.previewAssignment('2027-01-17', ['T04'])).candidates[0].id, 'T06');
});

test('T16 관리자 정정은 순번을 다시 계산하고 감사 로그를 남긴다', () => {
  const s = start();
  const id = s.create(['T01'], 'T02');
  s.finish();
  s.app.correctMerge_({ id, version: 2, assigneeId: 'T03' });
  assert.deepEqual(s.queue('G'), ['T01', 'T02', 'T03']);
  s.app.correctMerge_({ id, version: 3, assigneeId: null });
  assert.equal(s.find(id).status, 'CANCELLED');
  assert.deepEqual(s.sheets.AUDIT.rows.slice(1).map((r) => r[3]),
    ['CREATE', 'AUTO_COMPLETE', 'CORRECT', 'CORRECT']);
});

test('앞 일정이 취소되면 재검토를 표시하고 현재 담당자를 유지할 수 있다', () => {
  const s = start();
  const a = s.create(['T04'], 'T05', '2027-01-10');
  const b = s.create(['T04'], 'T06', '2027-01-17');
  assert.equal(s.find(b).needsReview, false);
  s.ok(s.app.cancelMerge(a, 1, rid()));
  assert.equal(s.find(b).needsReview, true);
  assert.equal(s.find(b).options[0].id, 'T05');
  s.ok(s.app.updateAssignment({ id: b, version: 1, assigneeId: 'T06' }, rid()));
  assert.equal(s.find(b).needsReview, false);
});

test('담당 교사가 불참하면 재배정한 뒤 추가할 수 있다', () => {
  const s = start();
  const id = s.create(['T04'], 'T05');
  s.fails(s.app.addAbsentees(id, 1, ['T05'], rid()), 'ABSENTEE_IS_ASSIGNEE');
  s.ok(s.app.updateAssignment({ id, version: 1, assigneeId: 'T06' }, rid()));
  s.ok(s.app.addAbsentees(id, 2, ['T05'], rid()));
});

test('오늘 이후의 일요일만 등록할 수 있다', () => {
  const s = start();
  for (const date of ['2026-12-27', '2027-01-04', '2027-01-09', '2028-01-09']) {
    s.fails(s.app.previewAssignment(date, ['T01']), 'INVALID_DATE');
    s.fails(s.app.createMerge({ date, absentIds: ['T01'], assigneeId: 'T02' }, rid()), 'INVALID_DATE');
  }
  s.create(['T01'], 'T02', TODAY);
  const id = s.create(['T01'], 'T03', '2027-01-10');
  s.clock.now = Date.parse('2027-01-11T03:00:00Z');
  s.fails(s.app.addAbsentees(id, 1, ['T02'], rid()), 'INVALID_STATUS');
});

test('외부 화면 요청은 허용된 함수만 실행한다', () => {
  const s = start();
  const post = (contents) => JSON.parse(s.app.doPost({ postData: { contents } }).text);
  const send = (fn, ...args) => post(JSON.stringify({ fn, args }));
  assert.equal(s.ok(send('getDashboard')).teachers.length, 7);
  const id = s.ok(send('createMerge', { date: TODAY, absentIds: ['T01'], assigneeId: 'T02' }, rid())).id;
  s.ok(send('cancelMerge', id, 1, rid()));
  for (const fn of ['completeMerge', 'menuSetup', 'correctMerge_', 'repair_', 'constructor', '__proto__', 'doGet']) {
    s.fails(send(fn), 'INVALID_INPUT');
  }
  for (const bad of ['', 'null', '{', '{"fn":"getDashboard"}']) s.fails(post(bad), 'INVALID_INPUT');
});

test('잘못된 입력과 과도한 요청을 거부한다', () => {
  const s = start();
  const p = { date: TODAY, absentIds: ['T01'], assigneeId: 'T02' };
  s.fails(s.app.createMerge({ ...p, date: '2027-02-30' }, rid()), 'INVALID_DATE');
  s.fails(s.app.createMerge({ ...p, date: '9999-01-01' }, rid()), 'INVALID_DATE');
  s.fails(s.app.createMerge({ ...p, absentIds: '=1+1' }, rid()), 'INVALID_INPUT');
  s.fails(s.app.createMerge({ ...p, assigneeId: 'T04' }, rid()), 'INVALID_ASSIGNEE');
  s.fails(s.app.createMerge(p, '=1'), 'INVALID_INPUT');
  s.fails(s.app.createMerge(null, rid()), 'INVALID_DATE');
  let last;
  for (let i = 0; i < 31; i++) last = s.app.createMerge(null, rid());
  s.fails(last, 'RATE_LIMITED');
});

test('관리자 메뉴는 웹에서 호출할 수 없고 조회에 감사 로그가 없다', () => {
  const s = start();
  for (const name of ['menuSetup', 'menuCorrect', 'menuRepair', 'onOpen']) {
    assert.throws(() => s.app[name](), /getUi/);
  }
  const publicNames = Object.keys(s.app).filter((k) => !k.endsWith('_')).sort();
  assert.deepEqual(publicNames, ['addAbsentees', 'cancelMerge', 'createMerge', 'doGet', 'doPost',
    'getDashboard', 'getHistory', 'getStats', 'menuCorrect', 'menuRepair', 'menuSetup', 'onOpen',
    'previewAssignment', 'updateAssignment']);
  assert.ok(!JSON.stringify(s.app.getDashboard()).includes('audit'));
});
