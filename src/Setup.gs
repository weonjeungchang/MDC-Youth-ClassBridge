/**
 * 관리자 기능. 시트의 "합반 관리" 메뉴에서만 실행한다.
 * 메뉴 함수는 웹에서도 이름으로 호출될 수 있으므로 항상 adminUi_()를 먼저 부른다.
 * getUi()는 열려 있는 시트가 없으면 예외를 내므로 웹 호출은 여기서 막힌다.
 */

var PROJECT_NAME_ = 'MDC-Youth-ClassBridge';

var INITIAL_TEACHERS_ = [
  ['T01', 1, '홍성은', 'G'],
  ['T02', 2, '한재연', 'G'],
  ['T03', 3, '홍희라', 'G'],
  ['T04', 4, '장원증', 'B'],
  ['T05', 5, '최병수', 'B'],
  ['T06', 6, '이진영', 'B'],
  ['T07', 7, '심수경', 'B']
];

function onOpen() {
  adminUi_().createMenu('합반 관리')
    .addItem('초기화 (처음 한 번)', 'menuSetup')
    .addItem('선택한 합반 정정', 'menuCorrect')
    .addItem('정합성 검사', 'menuRepair')
    .addToUi();
}

function menuSetup() {
  var ui = adminUi_();
  withLock_(function () {
    var book = SpreadsheetApp.getActiveSpreadsheet();
    setup_(book);
    book.rename(PROJECT_NAME_);
  });
  ui.alert('초기화를 마쳤습니다. 기존 데이터는 그대로 유지됩니다.');
}

function menuRepair() {
  var ui = adminUi_();
  var result = withLock_(repair_);
  ui.alert('검사를 마쳤습니다.\n고친 순번: ' + result.queues + '건\n복구한 이력: ' + result.audits + '건');
}

/** MERGES 시트에서 선택한 행의 담당자를 바꾸거나 취소한다. */
function menuCorrect() {
  var ui = adminUi_();
  var sheet = SpreadsheetApp.getActiveSheet();
  var row = sheet.getActiveRange().getRow();
  var state = loadState_();
  var merge = sheet.getName() === 'MERGES' &&
    state.merges.filter(function (m) { return m.row === row; })[0];
  if (!merge) {
    ui.alert('MERGES 시트에서 정정할 합반의 행을 선택한 뒤 다시 실행하세요.');
    return;
  }
  var answer = ui.prompt('합반 정정',
    merge.date + ' 담당: ' + teacherView_(state, merge.assigneeId).name +
    '\n새 담당 교사 이름을 입력하세요. 합반을 취소하려면 "취소"라고 입력하세요.',
    ui.ButtonSet.OK_CANCEL);
  if (answer.getSelectedButton() !== ui.Button.OK) return;
  var text = answer.getResponseText().trim();
  var teacher = state.teachers.filter(function (t) { return t.name === text; })[0];
  if (text !== '취소' && !teacher) {
    ui.alert('교사 이름을 찾을 수 없습니다.');
    return;
  }
  var result = respond_(function () {
    return withLock_(function () {
      return correctMerge_({
        id: merge.id, version: merge.version, assigneeId: teacher ? teacher.id : null
      });
    });
  });
  ui.alert(result.ok ? '정정했습니다. 순번도 다시 계산했습니다.' : result.message);
}

function adminUi_() {
  return SpreadsheetApp.getUi();
}

/** assigneeId가 없으면 취소한다. 큐는 저장할 때 다시 계산된다. */
function correctMerge_(payload) {
  var state = loadState_();
  var merge = findMerge_(state, payload.id, payload.version);
  if (merge.status === 'CANCELLED') throw appError_('INVALID_STATUS');
  var changes = { status: 'CANCELLED', completedAt: '', completedSeq: null };
  if (payload.assigneeId) {
    var others = state.merges.filter(function (m) { return m.id !== merge.id; });
    var candidates = activeOnly_(state, listCandidates_(
      state.queues[merge.groupId], merge.groupId, merge.date, merge.absentIds, others));
    if (candidates.indexOf(payload.assigneeId) === -1) throw appError_('INVALID_ASSIGNEE');
    changes = { assigneeId: payload.assigneeId, assignMode: 'MANUAL' };
  }
  return update_(state, merge, changes, 'ADMIN', Utilities.getUuid(), 'CORRECT');
}

/** 여러 번 실행해도 기존 데이터를 지우거나 중복 추가하지 않는다. */
function setup_(book) {
  Object.keys(SHEETS_).forEach(function (name) {
    var headers = SHEETS_[name];
    var sheet = book.getSheetByName(name) || book.insertSheet(name);
    if (sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
      sheet.setFrozenRows(1);
    }
    var current = sheet.getRange(1, 1, 1, headers.length).getValues()[0];
    if (current.join() !== headers.join()) {
      throw new Error(name + ' 시트의 제목 행이 예상과 다릅니다. 데이터를 확인하세요.');
    }
  });
  if (!readRows_(book, 'TEACHERS').length) {
    INITIAL_TEACHERS_.forEach(function (t) {
      writeRow_(book, 'TEACHERS', {
        teacher_id: t[0], class_no: t[1], name: t[2], group_id: t[3], active: 'TRUE'
      });
    });
  }
  if (!readRows_(book, 'ROTATION').length) {
    Object.keys(GROUP_LABELS_).forEach(function (groupId) {
      var queue = JSON.stringify(INITIAL_TEACHERS_
        .filter(function (t) { return t[3] === groupId; })
        .map(function (t) { return t[0]; }));
      writeRow_(book, 'ROTATION', {
        group_id: groupId, initial_queue_json: queue, queue_json: queue, version: 1
      });
    });
  }
  PropertiesService.getScriptProperties().setProperty('SPREADSHEET_ID', book.getId());
}
