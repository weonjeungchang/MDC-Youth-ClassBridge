/**
 * 배정 규칙 (명세서 4장). Sheets에 의존하지 않는 순수 함수만 둔다.
 *
 * merge: { id, date, groupId, absentIds, assigneeId, assignMode,
 *          status, createdAt, completedSeq }
 */

/** 담당자를 큐 맨 뒤로 옮긴 새 큐를 반환한다. */
function moveToBack_(queue, teacherId) {
  if (queue.indexOf(teacherId) === -1) {
    throw new Error('NOT_IN_QUEUE');
  }
  return queue.filter(function (id) { return id !== teacherId; }).concat(teacherId);
}

/** 예정 일정이 모두 완료됐다고 가정한 가상 큐. 실제 큐는 바꾸지 않는다. */
function projectQueue_(queue, groupId, merges) {
  return merges
    .filter(function (m) { return m.groupId === groupId && m.status === 'SCHEDULED'; })
    .sort(function (a, b) {
      return compare_(a.date, b.date) || compare_(a.createdAt, b.createdAt);
    })
    .reduce(function (q, m) { return moveToBack_(q, m.assigneeId); }, queue.slice());
}

/** 해당 날짜에 담당할 수 있는 교사를 추천 순서대로 반환한다. */
function listCandidates_(queue, groupId, date, absentIds, merges) {
  var unavailable = absentIds.slice();
  activeOnDate_(merges, date).forEach(function (m) {
    unavailable = unavailable.concat(m.absentIds, m.assigneeId);
  });
  return projectQueue_(queue, groupId, merges).filter(function (id) {
    return unavailable.indexOf(id) === -1;
  });
}

/**
 * 불참 등록 가능 여부와 후보를 계산한다.
 * joinableIds: 새 담당 후보 대신 불참 반을 추가할 수 있는 기존 예정 일정.
 */
function planAssignment_(queue, groupId, date, absentIds, merges) {
  var errorCode = checkAbsentees_(queue, date, absentIds, merges);
  if (errorCode) {
    return { errorCode: errorCode, candidates: [], joinableIds: [] };
  }
  var candidates = listCandidates_(queue, groupId, date, absentIds, merges);
  var joinableIds = activeOnDate_(merges, date)
    .filter(function (m) { return m.groupId === groupId && m.status === 'SCHEDULED'; })
    .map(function (m) { return m.id; });
  return {
    errorCode: candidates.length || joinableIds.length ? null : 'NO_CANDIDATE',
    candidates: candidates,
    joinableIds: joinableIds
  };
}

/** 불참자 입력을 검증하고 오류 코드 또는 null을 반환한다. */
function checkAbsentees_(queue, date, absentIds, merges) {
  if (!absentIds.length) return 'NO_ABSENTEE';
  var active = activeOnDate_(merges, date);
  for (var i = 0; i < absentIds.length; i++) {
    var id = absentIds[i];
    if (absentIds.indexOf(id) !== i) return 'DUPLICATE_ABSENTEE';
    if (queue.indexOf(id) === -1) return 'GROUP_MISMATCH';
    for (var j = 0; j < active.length; j++) {
      if (active[j].absentIds.indexOf(id) !== -1) return 'ALREADY_REGISTERED';
      if (active[j].assigneeId === id) return 'ABSENTEE_IS_ASSIGNEE';
    }
  }
  return null;
}

/** 합반은 당일 이 시각(한국 시간)에 자동으로 완료된다. */
var COMPLETE_TIME_ = '12:30';

/** now는 'yyyy-MM-dd HH:mm' 형식의 한국 시간이다. */
function isClosed_(date, now) {
  return date + ' ' + COMPLETE_TIME_ <= now;
}

/**
 * 시각이 지난 예정 일정을 완료로 바꾼 새 목록을 반환한다. 날짜, 등록 순으로 완료한 것으로 본다.
 * 아직 시트에 저장되지 않은 건에는 원래 일정을 stored로 남긴다.
 */
function autoComplete_(merges, now) {
  var seq = merges.reduce(function (n, m) { return Math.max(n, m.completedSeq || 0); }, 0);
  var due = {};
  merges.filter(function (m) { return m.status === 'SCHEDULED' && isClosed_(m.date, now); })
    .sort(function (a, b) { return compare_(a.date, b.date) || compare_(a.createdAt, b.createdAt); })
    .forEach(function (m) { due[m.id] = ++seq; });
  return merges.map(function (m) {
    if (!due[m.id]) return m;
    var done = {};
    Object.keys(m).forEach(function (k) { done[k] = m[k]; });
    done.status = 'COMPLETED';
    done.completedSeq = due[m.id];
    done.completedAt = m.date + 'T' + COMPLETE_TIME_ + ':00+09:00';
    done.stored = m;
    return done;
  });
}

/** 초기 큐부터 완료 순서대로 재생한다. 완료 건 정정 후 사용한다. */
function replayQueue_(initialQueue, groupId, merges) {
  return merges
    .filter(function (m) { return m.groupId === groupId && m.status === 'COMPLETED'; })
    .sort(function (a, b) { return a.completedSeq - b.completedSeq; })
    .reduce(function (q, m) { return moveToBack_(q, m.assigneeId); }, initialQueue.slice());
}

/** 이 일정이 없다고 보았을 때 담당할 수 있는 교사. 첫 번째가 현재 추천이다. */
function listReassignable_(queue, merge, merges) {
  var candidates = function (list) {
    return listCandidates_(queue, merge.groupId, merge.date, merge.absentIds, list);
  };
  var others = merges.filter(function (m) { return m.id !== merge.id; });
  var available = candidates(others);
  // 나중에 등록된 일정은 이 일정의 추천 순서에 영향을 주지 않는다.
  return candidates(others.filter(function (m) { return m.createdAt < merge.createdAt; }))
    .filter(function (id) { return available.indexOf(id) !== -1; });
}

/** 자동 배정된 예정 일정의 담당자가 현재 추천(options의 첫 번째)과 다른지 확인한다. */
function needsReview_(merge, options) {
  return merge.status === 'SCHEDULED' && merge.assignMode === 'AUTO' && options[0] !== merge.assigneeId;
}

function activeOnDate_(merges, date) {
  return merges.filter(function (m) {
    return m.date === date && m.status !== 'CANCELLED';
  });
}

function compare_(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}
