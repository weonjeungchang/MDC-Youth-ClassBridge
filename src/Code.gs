/** 웹 화면과 공개 API. 이름이 _로 끝나지 않는 함수는 누구나 호출할 수 있다. */

var GROUP_LABELS_ = { G: '여학생반', B: '남학생반' };
var MAX_CHANGES_PER_MINUTE_ = 30;

var MESSAGES_ = {
  NOT_INITIALIZED: '아직 초기화되지 않았습니다. 관리자에게 문의하세요.',
  BUSY: '다른 변경을 처리하고 있습니다. 잠시 후 다시 시도하세요.',
  RATE_LIMITED: '요청이 많습니다. 1분 후 다시 시도하세요.',
  INVALID_INPUT: '입력값을 확인하세요.',
  INVALID_DATE: '앞으로 1년 이내의 주일만 등록할 수 있습니다. 당일은 12시 30분까지 가능합니다.',
  NOT_FOUND: '합반 일정을 찾을 수 없습니다.',
  VERSION_CONFLICT: '다른 교사가 먼저 변경했습니다. 새로고침 후 다시 확인하세요.',
  INVALID_STATUS: '이미 완료되었거나 취소된 일정입니다.',
  NO_ABSENTEE: '불참 교사를 선택하세요.',
  DUPLICATE_ABSENTEE: '불참 교사가 중복 선택되었습니다.',
  GROUP_MISMATCH: '같은 그룹의 교사만 함께 선택할 수 있습니다.',
  ALREADY_REGISTERED: '해당 날짜에 이미 불참 등록된 교사입니다.',
  ABSENTEE_IS_ASSIGNEE: '해당 날짜에 합반을 담당하는 교사입니다. 먼저 담당자를 바꾸세요.',
  NO_CANDIDATE: '배정할 수 있는 교사가 없습니다.',
  INVALID_ASSIGNEE: '담당할 수 없는 교사입니다. 후보를 다시 확인하세요.',
  INTERNAL: '처리 중 오류가 발생했습니다. 잠시 후 다시 시도하세요.'
};

function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('중등2부 2학년 합반 관리')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/** 외부(GitHub Pages) 화면용 창구. 목록에 있는 함수만 호출할 수 있다. */
function doPost(e) {
  var api = {
    getDashboard: getDashboard, getHistory: getHistory, getStats: getStats,
    previewAssignment: previewAssignment, createMerge: createMerge,
    cancelMerge: cancelMerge,
    updateAssignment: updateAssignment, addAbsentees: addAbsentees
  };
  var result = respond_(function () {
    var request;
    try {
      request = JSON.parse(e.postData.contents);
    } catch (error) {
      throw appError_('INVALID_INPUT');
    }
    if (!request || !Object.prototype.hasOwnProperty.call(api, request.fn) || !Array.isArray(request.args)) {
      throw appError_('INVALID_INPUT');
    }
    return api[request.fn].apply(null, request.args);
  });
  // API 함수는 이미 응답 형식으로 감싸져 있으므로 안쪽 결과를 그대로 보낸다.
  return ContentService.createTextOutput(JSON.stringify(result.ok ? result.data : result))
    .setMimeType(ContentService.MimeType.JSON);
}

// ---------- 조회 ----------

function getDashboard() {
  return respond_(dashboard_);
}

function dashboard_() {
  var state = loadState_();
  if (state.merges.some(function (m) { return m.stored; })) {
    try {
      settle_();
      state = loadState_();
    } catch (e) {
      console.error(e && e.stack || e);
    }
  }
  var scheduled = state.merges
    .filter(function (m) { return m.status === 'SCHEDULED'; })
    .sort(function (a, b) { return compare_(a.date, b.date) || compare_(a.createdAt, b.createdAt); });
  return {
    today: today_(),
    closed: isClosed_(today_(), now_()),
    teachers: state.teachers.filter(function (t) { return t.active; }).map(function (t) {
      return { id: t.id, classNo: t.classNo, name: t.name, groupId: t.groupId };
    }),
    groups: state.rotation.map(function (r) {
      var id = r.group_id;
      return {
        id: id, label: GROUP_LABELS_[id] || id,
        queue: activeOnly_(state, projectQueue_(state.queues[id], id, state.merges))
          .map(function (t) { return teacherView_(state, t); })
      };
    }),
    scheduled: scheduled.map(function (m) { return mergeView_(state, m); }),
    recent: completedNewestFirst_(state.merges).slice(0, 5)
      .map(function (m) { return mergeView_(state, m); })
  };
}

function getHistory(filters) {
  return respond_(function () {
    var f = checkFilters_(filters);
    var state = loadState_();
    var rows = state.merges.filter(function (m) {
      return inRange_(m, f) && (!f.groupId || m.groupId === f.groupId) &&
        (!f.status || m.status === f.status);
    }).sort(function (a, b) {
      return compare_(b.date, a.date) || compare_(b.createdAt, a.createdAt);
    });
    return {
      total: rows.length,
      merges: rows.slice(0, 200).map(function (m) { return mergeView_(state, m); })
    };
  });
}

function getStats(filters) {
  return respond_(function () {
    var f = checkFilters_(filters);
    var state = loadState_();
    var done = state.merges.filter(function (m) {
      return m.status === 'COMPLETED' && inRange_(m, f);
    });
    return state.rotation.map(function (r) {
      var inGroup = done.filter(function (m) { return m.groupId === r.group_id; });
      return {
        id: r.group_id, label: GROUP_LABELS_[r.group_id] || r.group_id, total: inGroup.length,
        teachers: state.teachers.filter(function (t) { return t.groupId === r.group_id; })
          .map(function (t) {
            var mine = inGroup.filter(function (m) { return m.assigneeId === t.id; });
            var dates = mine.map(function (m) { return m.date; }).sort();
            return {
              id: t.id, classNo: t.classNo, name: t.name, count: mine.length,
              lastDate: dates.length ? dates[dates.length - 1] : ''
            };
          })
      };
    });
  });
}

function previewAssignment(date, absentIds) {
  return respond_(function () {
    checkDate_(date);
    checkIds_(absentIds);
    var state = loadState_();
    var plan = planFor_(state, date, absentIds);
    if (plan.errorCode) throw appError_(plan.errorCode);
    return {
      candidates: plan.candidates.map(function (id) { return teacherView_(state, id); }),
      joinable: state.merges
        .filter(function (m) { return plan.joinableIds.indexOf(m.id) !== -1; })
        .map(function (m) { return mergeView_(state, m); })
    };
  });
}

// ---------- 변경 ----------

function createMerge(payload, requestId) {
  return change_(requestId, function (state) {
    var p = payload || {};
    checkDate_(p.date);
    checkIds_(p.absentIds);
    var plan = planFor_(state, p.date, p.absentIds);
    if (plan.errorCode) throw appError_(plan.errorCode);
    if (!plan.candidates.length) throw appError_('NO_CANDIDATE');
    if (plan.candidates.indexOf(p.assigneeId) === -1) throw appError_('INVALID_ASSIGNEE');
    var now = new Date().toISOString();
    var merge = {
      id: Utilities.getUuid(), date: p.date, groupId: groupOf_(state, p.absentIds[0]),
      absentIds: p.absentIds, assigneeId: p.assigneeId,
      assignMode: p.assigneeId === plan.candidates[0] ? 'AUTO' : 'MANUAL',
      status: 'SCHEDULED', createdBy: 'WEB', createdAt: now, updatedAt: now,
      completedAt: '', completedSeq: null, version: 1, lastRequestId: requestId
    };
    saveMerge_(state, null, merge, 'WEB', 'CREATE');
    return { id: merge.id };
  });
}

function cancelMerge(id, version, requestId) {
  return change_(requestId, function (state) {
    var merge = findMerge_(state, id, version);
    requireScheduled_(merge);
    return update_(state, merge, { status: 'CANCELLED' }, 'WEB', requestId, 'CANCEL');
  });
}

/** 현재 담당자를 다시 고르면 재검토 표시를 끄고 그대로 유지한다. */
function updateAssignment(payload, requestId) {
  return change_(requestId, function (state) {
    var p = payload || {};
    var merge = findMerge_(state, p.id, p.version);
    requireScheduled_(merge);
    var options = reassignOptions_(state, merge);
    if (options.indexOf(p.assigneeId) === -1) throw appError_('INVALID_ASSIGNEE');
    return update_(state, merge, {
      assigneeId: p.assigneeId, assignMode: p.assigneeId === options[0] ? 'AUTO' : 'MANUAL'
    }, 'WEB', requestId, 'REASSIGN');
  });
}

function addAbsentees(id, version, absentIds, requestId) {
  return change_(requestId, function (state) {
    checkIds_(absentIds);
    var merge = findMerge_(state, id, version);
    requireScheduled_(merge);
    checkDate_(merge.date);
    var error = checkAbsentees_(state.queues[merge.groupId], merge.date, absentIds, state.merges);
    if (error) throw appError_(error);
    absentIds.forEach(function (t) { requireActiveTeacher_(state, t); });
    return update_(state, merge, { absentIds: merge.absentIds.concat(absentIds) },
      'WEB', requestId, 'ADD_ABSENTEES');
  });
}

// ---------- 내부 함수 ----------

/** 모든 변경의 공통 처리: 잠금, 중복 요청, 요청 제한. 인증을 추가할 때는 여기에 넣는다. */
function change_(requestId, fn) {
  return respond_(function () {
    if (!/^[A-Za-z0-9-]{8,64}$/.test(String(requestId))) throw appError_('INVALID_INPUT');
    var result = withLock_(function () {
      var state = loadState_();
      var repeated = state.merges.filter(function (m) { return m.lastRequestId === requestId; })[0];
      if (repeated) return { id: repeated.id };
      checkRate_();
      return fn(state);
    });
    // 화면이 현황을 다시 요청하지 않도록 함께 보낸다. 저장은 끝났으므로 실패해도 오류로 처리하지 않는다.
    try {
      result.board = dashboard_();
    } catch (e) {
      console.error(e && e.stack || e);
    }
    return result;
  });
}

function update_(state, merge, changes, actorId, requestId, action) {
  var after = {};
  Object.keys(merge).forEach(function (k) { after[k] = merge[k]; });
  Object.keys(changes).forEach(function (k) { after[k] = changes[k]; });
  after.version = merge.version + 1;
  after.updatedAt = new Date().toISOString();
  after.lastRequestId = requestId;
  saveMerge_(state, merge, after, actorId, action);
  return { id: merge.id };
}

function planFor_(state, date, absentIds) {
  if (!absentIds.length) return { errorCode: 'NO_ABSENTEE' };
  absentIds.forEach(function (id) { requireActiveTeacher_(state, id); });
  var groupId = groupOf_(state, absentIds[0]);
  var plan = planAssignment_(state.queues[groupId], groupId, date, absentIds, state.merges);
  plan.candidates = activeOnly_(state, plan.candidates);
  if (!plan.errorCode && !plan.candidates.length && !plan.joinableIds.length) {
    plan.errorCode = 'NO_CANDIDATE';
  }
  return plan;
}

/** 이 일정이 없다고 보았을 때의 담당 후보. 첫 번째가 현재 추천이다. */
function reassignOptions_(state, merge) {
  var candidates = function (merges) {
    return activeOnly_(state, listCandidates_(
      state.queues[merge.groupId], merge.groupId, merge.date, merge.absentIds, merges));
  };
  var others = state.merges.filter(function (m) { return m.id !== merge.id; });
  var available = candidates(others);
  // 재검토 표시와 같은 기준으로 추천하도록 먼저 등록된 일정만 순서에 반영한다.
  return candidates(others.filter(function (m) { return m.createdAt < merge.createdAt; }))
    .filter(function (id) { return available.indexOf(id) !== -1; });
}

function findMerge_(state, id, version) {
  var merge = state.merges.filter(function (m) { return m.id === id; })[0];
  if (!merge) throw appError_('NOT_FOUND');
  if (merge.version !== version) throw appError_('VERSION_CONFLICT');
  return merge;
}

function requireScheduled_(merge) {
  if (merge.status !== 'SCHEDULED') throw appError_('INVALID_STATUS');
}

function requireActiveTeacher_(state, id) {
  if (activeOnly_(state, [id]).length === 0) throw appError_('INVALID_INPUT');
}

function activeOnly_(state, ids) {
  return ids.filter(function (id) {
    return state.teachers.some(function (t) { return t.id === id && t.active; });
  });
}

function groupOf_(state, teacherId) {
  return state.teachers.filter(function (t) { return t.id === teacherId; })[0].groupId;
}

function teacherView_(state, id) {
  var t = state.teachers.filter(function (x) { return x.id === id; })[0];
  return t ? { id: t.id, classNo: t.classNo, name: t.name } : { id: id, classNo: 0, name: id };
}

function mergeView_(state, m) {
  var view = {
    id: m.id, version: m.version, date: m.date, groupId: m.groupId,
    groupLabel: GROUP_LABELS_[m.groupId] || m.groupId, status: m.status,
    absentees: m.absentIds.map(function (id) { return teacherView_(state, id); }),
    assignee: teacherView_(state, m.assigneeId), needsReview: false, options: []
  };
  if (m.status === 'SCHEDULED') {
    var options = reassignOptions_(state, m);
    view.options = options.map(function (id) { return teacherView_(state, id); });
    view.needsReview = m.assignMode === 'AUTO' && options[0] !== m.assigneeId;
  }
  return view;
}

function completedNewestFirst_(merges) {
  return merges.filter(function (m) { return m.status === 'COMPLETED'; })
    .sort(function (a, b) { return b.completedSeq - a.completedSeq; });
}

function today_() {
  return now_().slice(0, 10);
}

function now_() {
  return Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd HH:mm');
}

function isDate_(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  var d = new Date(s + 'T00:00:00Z');
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** 불참은 앞으로 1년 이내의 일요일에만 등록할 수 있다. 당일은 자동 완료 시각 전까지 가능하다. */
function checkDate_(date) {
  if (!isDate_(date)) throw appError_('INVALID_DATE');
  var days = (new Date(date) - new Date(today_())) / 86400000;
  if (isClosed_(date, now_()) || days > 366 || new Date(date).getUTCDay() !== 0) throw appError_('INVALID_DATE');
}

function checkIds_(ids) {
  var ok = Array.isArray(ids) && ids.length <= 20 &&
    ids.every(function (id) { return typeof id === 'string'; });
  if (!ok) throw appError_('INVALID_INPUT');
}

function checkFilters_(filters) {
  var f = filters || {};
  if ((f.from && !isDate_(f.from)) || (f.to && !isDate_(f.to))) throw appError_('INVALID_INPUT');
  return { from: f.from || '', to: f.to || '', groupId: f.groupId || '', status: f.status || '' };
}

function inRange_(m, f) {
  return (!f.from || m.date >= f.from) && (!f.to || m.date <= f.to);
}

function checkRate_() {
  var cache = CacheService.getScriptCache();
  var key = 'changes-' + Math.floor(Date.now() / 60000);
  var count = Number(cache.get(key) || 0) + 1;
  if (count > MAX_CHANGES_PER_MINUTE_) throw appError_('RATE_LIMITED');
  cache.put(key, String(count), 120);
}

function appError_(code) {
  var e = new Error(code);
  e.appCode = code;
  return e;
}

function respond_(fn) {
  try {
    return { ok: true, data: fn(), errorCode: null, message: '' };
  } catch (e) {
    var code = e && e.appCode;
    if (!code) {
      console.error(e && e.stack || e);
      code = 'INTERNAL';
    }
    return { ok: false, data: null, errorCode: code, message: MESSAGES_[code] };
  }
}
