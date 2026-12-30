/**
 * Google Sheets 저장소.
 * 합반 일정(MERGES)이 원본이다. 현재 큐는 초기 큐와 완료 기록에서 항상 다시 계산하므로
 * 저장이 중간에 끊겨도 순번이 어긋나지 않는다.
 */

var SHEETS_ = {
  TEACHERS: ['teacher_id', 'class_no', 'name', 'group_id', 'active'],
  ROTATION: ['group_id', 'initial_queue_json', 'queue_json', 'version'],
  MERGES: ['merge_id', 'event_date', 'group_id', 'absent_ids_json', 'assignee_id',
    'assign_mode', 'status', 'created_by', 'created_at', 'updated_at', 'completed_at',
    'completed_seq', 'version', 'last_request_id'],
  AUDIT: ['audit_id', 'request_id', 'actor_id', 'action', 'target_id',
    'before_json', 'after_json', 'created_at']
};

function openBook_() {
  var id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  if (!id) throw appError_('NOT_INITIALIZED');
  return SpreadsheetApp.openById(id);
}

function readRows_(book, name) {
  var sheet = book.getSheetByName(name);
  if (!sheet) throw appError_('NOT_INITIALIZED');
  var headers = SHEETS_[name];
  var count = sheet.getLastRow() - 1;
  if (count < 1) return [];
  return sheet.getRange(2, 1, count, headers.length).getValues().map(function (values, i) {
    var row = { _row: i + 2 };
    headers.forEach(function (h, c) { row[h] = String(values[c]); });
    return row;
  }).filter(function (row) { return row[headers[0]] !== ''; });
}

/** rowNumber가 없으면 새 행을 추가한다. 자동 변환을 막기 위해 모두 텍스트로 저장한다. */
function writeRow_(book, name, record, rowNumber) {
  var sheet = book.getSheetByName(name);
  var headers = SHEETS_[name];
  var row = rowNumber || sheet.getLastRow() + 1;
  if (row > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), 100);
  var values = headers.map(function (h) {
    var v = record[h];
    return v === null || v === undefined ? '' : String(v);
  });
  sheet.getRange(row, 1, 1, headers.length).setNumberFormat('@').setValues([values]);
}

function loadState_() {
  var book = openBook_();
  var teachers = readRows_(book, 'TEACHERS').map(function (r) {
    return {
      id: r.teacher_id, classNo: Number(r.class_no), name: r.name,
      groupId: r.group_id, active: r.active.toUpperCase() === 'TRUE'
    };
  });
  var merges = autoComplete_(readRows_(book, 'MERGES').map(rowToMerge_), now_());
  var queues = {};
  var rotation = readRows_(book, 'ROTATION');
  rotation.forEach(function (r) {
    queues[r.group_id] = replayQueue_(JSON.parse(r.initial_queue_json), r.group_id, merges);
  });
  return { book: book, teachers: teachers, merges: merges, queues: queues, rotation: rotation };
}

function rowToMerge_(r) {
  return {
    row: r._row, id: r.merge_id, date: r.event_date, groupId: r.group_id,
    absentIds: JSON.parse(r.absent_ids_json), assigneeId: r.assignee_id,
    assignMode: r.assign_mode, status: r.status, createdBy: r.created_by,
    createdAt: r.created_at, updatedAt: r.updated_at, completedAt: r.completed_at,
    completedSeq: r.completed_seq ? Number(r.completed_seq) : null,
    version: Number(r.version), lastRequestId: r.last_request_id
  };
}

function mergeToRecord_(m) {
  return {
    merge_id: m.id, event_date: m.date, group_id: m.groupId,
    absent_ids_json: JSON.stringify(m.absentIds), assignee_id: m.assigneeId,
    assign_mode: m.assignMode, status: m.status, created_by: m.createdBy,
    created_at: m.createdAt, updated_at: m.updatedAt, completed_at: m.completedAt,
    completed_seq: m.completedSeq, version: m.version, last_request_id: m.lastRequestId
  };
}

/**
 * 일정 한 건을 저장하고 큐와 감사 로그를 맞춘다.
 * MERGES 저장이 끝나면 변경은 확정이다. 이후 단계의 실패는 정합성 검사로 복구한다.
 */
function saveMerge_(state, before, after, actorId, action) {
  writeRow_(state.book, 'MERGES', mergeToRecord_(after), before ? before.row : null);
  try {
    writeAudit_(state.book, after.lastRequestId, actorId, action, before, after);
    syncQueues_(loadState_());
    SpreadsheetApp.flush();
  } catch (e) {
    console.error('후속 저장 실패, 정합성 검사 필요: ' + (e && e.stack || e));
  }
}

function writeAudit_(book, requestId, actorId, action, before, after) {
  writeRow_(book, 'AUDIT', {
    audit_id: Utilities.getUuid(), request_id: requestId, actor_id: actorId, action: action,
    target_id: after.id, before_json: before ? JSON.stringify(mergeToRecord_(before)) : '',
    after_json: JSON.stringify(mergeToRecord_(after)), created_at: new Date().toISOString()
  });
}

/** 자동 완료된 일정을 시트에 저장한다. 저장하지 못해도 조회 결과는 같다. */
function settle_() {
  withLock_(function () {
    var state = loadState_();
    state.merges.filter(function (m) { return m.stored; }).forEach(function (m) {
      update_(state, m.stored, {
        status: m.status, completedSeq: m.completedSeq, completedAt: m.completedAt
      }, 'SYSTEM', Utilities.getUuid(), 'AUTO_COMPLETE');
    });
  });
}

/** ROTATION의 현재 큐를 계산값과 맞추고 고친 그룹 수를 반환한다. */
function syncQueues_(state) {
  var fixed = 0;
  state.rotation.forEach(function (r) {
    var json = JSON.stringify(state.queues[r.group_id]);
    if (json === r.queue_json) return;
    writeRow_(state.book, 'ROTATION', {
      group_id: r.group_id, initial_queue_json: r.initial_queue_json,
      queue_json: json, version: Number(r.version) + 1
    }, r._row);
    fixed += 1;
  });
  return fixed;
}

/** 큐와 누락된 감사 로그를 복구한다. */
function repair_() {
  var state = loadState_();
  var logged = {};
  readRows_(state.book, 'AUDIT').forEach(function (a) {
    logged[a.target_id + '|' + a.request_id] = true;
  });
  var missing = state.merges.filter(function (m) {
    return !logged[m.id + '|' + m.lastRequestId];
  });
  missing.forEach(function (m) {
    writeAudit_(state.book, m.lastRequestId, 'SYSTEM', 'RECOVERED', null, m);
  });
  return { queues: syncQueues_(state), audits: missing.length };
}

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) throw appError_('BUSY');
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}
