// ---- 닥터빌 > 매출 > 세미나 > [닥터빌TF관리] 탭 (2026-12) ---------------------------------
// 원본: '(닥터빌) 2026 편성표_NEW' — 올해 = (2026) RAW 탭, 지난해 = RAW 탭
//   운영 건수 = 유형 웹심포지엄·라이브세미나, 사전녹화(송출형태)·취소·실패(상태) 제외
//   내부 중 회사 '대웅제약' = 대웅제약, 그 외 내부 = 관계사 (화면에서 내부 − 대웅제약)
//   사업팀 = 리드 품목(+ 공용 품목은 PM)으로 구분 → 월별 건수만 돌려줌 (행사명·PM 이름은 보내지 않음)
//   심층 피드백 = (2026) RAW W열 설문 유형 중 리뷰형·분석형·적용형 (인식형 제외)
// 사업팀 구분표·26년 사업팀별 월 목표는 Apps Script 프로젝트 안의 TF_CONFIG(공개 저장소에는 올리지 않음)
//   TF_CONFIG = { year: 2026, teams: [{ nm, dv, goal: [12], items: [리드 품목...] }], shared: [공용 품목...], pm: { 사업팀: [PM 이름...] } }
function tfNorm_(s) { return String(s == null ? '' : s).replace(/\s+/g, '').replace(/＆/g, '&').toLowerCase(); }
function tfTeam_(prod, pm) {
  var C = TF_CONFIG, p = tfNorm_(prod);
  if (!p) return '';
  if ((C.shared || []).some(function (x) { return tfNorm_(x) === p; })) {
    var who = tfNorm_(pm);
    for (var t in C.pm) if (C.pm[t].some(function (n) { return who && who.indexOf(tfNorm_(n)) >= 0; })) return t;
    return '';
  }
  for (var i = 0; i < C.teams.length; i++) if ((C.teams[i].items || []).some(function (x) { return tfNorm_(x) === p; })) return C.teams[i].nm;
  return '';
}

// 2026-12-22: 올해 건수는 세미나 신청 DB(doctorville-seminar) — 대시보드가 읽은 일정 행(rows)을 보내면 그것으로 집계
//   rows: [[일자 YYYY-MM-DD, 내부/외부, 유형, 송출형태, 진행(진행완료·진행예정·취소), 회사, 리드 품목, PM, 설문유형], …]
//   rows 에 지난해 일정이 없으면 지난해는 편성표 RAW 탭 그대로
// 2026-12-22: y = 기준 연도 선택(대시보드 기준 월 목록에서 다른 해를 고를 때). 없으면 TF_CONFIG.year
//   신청 DB 행이 없는 해는 편성표 RAW 탭(년·월 열) — 그 해 설문(심층 피드백)은 없음 · 사업팀 목표는 TF_CONFIG.year 에만
function dvTfData_(fresh, rows, y) {
  var useDb = Array.isArray(rows);
  var cache = CacheService.getScriptCache(), ck = 'dvtf:v1';
  if (!fresh && !useDb && !y) { var hit = cache.get(ck); if (hit) { try { return JSON.parse(hit); } catch (e) {} } }
  var C = TF_CONFIG, Y = (+y >= 2000 && +y <= 2100) ? +y : C.year, ss = SpreadsheetApp.openById(SCHEDULE_SHEET_ID);
  var Z = function () { return [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]; };
  var T = {}, order = C.teams.map(function (t) { return t.nm; }).concat(['미정']);
  order.forEach(function (nm) { T[nm] = { a: Z(), b: Z(), q: [Z(), Z(), Z()] }; });
  var cnt = { cur: { in: Z(), ex: Z(), web: Z(), dw: Z() }, prev: { in: Z(), ex: Z(), web: Z(), dw: Z() } }, unmapped = { cur: {}, prev: {} };
  var ok = function (type, tx, st) { return /웹\s*심포|라이브/.test(type) && !/사전녹화/.test(tx) && !/취소|실패/.test(st); };
  var add = function (k, io, type, co, prod, pm, m, sv) {
    var c = cnt[k], i = m - 1;
    if (/내부/.test(io)) c.in[i]++; else if (/외부/.test(io)) c.ex[i]++; else return;
    if (!/내부/.test(io)) return;
    if (/웹\s*심포/.test(type)) c.web[i]++;
    if (String(co).replace(/\s+/g, '') !== '대웅제약') return;
    c.dw[i]++;
    var t = tfTeam_(prod, pm) || '미정';
    if (t === '미정') unmapped[k][prod || '(빈칸)'] = (unmapped[k][prod || '(빈칸)'] || 0) + 1;
    if (k === 'cur') { T[t].a[i]++; var q = /리뷰/.test(sv) ? 0 : /분석/.test(sv) ? 1 : /적용/.test(sv) ? 2 : -1; if (q >= 0) T[t].q[q][i]++; }
    else T[t].b[i]++;
  };
  var dbYears = {};
  if (useDb) {
    rows.forEach(function (x) {
      var d = String(x && x[0] || ''), yy = +d.slice(0, 4), mm = +d.slice(5, 7);
      if (!(mm >= 1 && mm <= 12) || (yy !== Y && yy !== Y - 1)) return;
      dbYears[yy] = 1;
      if (!ok(String(x[2] || ''), String(x[3] || ''), String(x[4] || ''))) return;
      add(yy === Y ? 'cur' : 'prev', String(x[1] || ''), String(x[2] || ''), String(x[5] || ''), String(x[6] || '').trim(), String(x[7] || '').trim(), mm, String(x[8] || '').trim());
    });
  }
  // ---- 올해: (2026) RAW (신청 DB 행을 받지 않았을 때만)
  if (!useDb && Y === C.year) {
  var sh = ss.getSheetByName(SCHEDULE_TAB);
  if (!sh) throw new Error('편성표에서 탭을 찾을 수 없습니다: ' + SCHEDULE_TAB);
  var v = sh.getDataRange().getDisplayValues(), hi = -1;
  for (var j = 0; j < Math.min(v.length, 15); j++) { var ks = v[j].map(schKey_); if (ks.indexOf('상태') >= 0 && ks.indexOf('행사명') >= 0) { hi = j; break; } }
  if (hi < 0) throw new Error(SCHEDULE_TAB + ' 탭에서 머리글(상태·행사명) 행을 찾지 못했습니다.');
  var head = v[hi].map(schKey_), col = {};
  Object.keys(SCHEDULE_COLS).forEach(function (k) { col[k] = head.indexOf(schKey_(SCHEDULE_COLS[k])); });
  var miss = ['status', 'type', 'tx', 'io', 'company', 'lead', 'pm'].filter(function (k) { return col[k] < 0; });
  if (miss.length) throw new Error(SCHEDULE_TAB + ' 탭에 필요한 열이 없습니다: ' + miss.map(function (k) { return SCHEDULE_COLS[k]; }).join(', '));
  var iDate = col.status + 1, hd = head.indexOf('일시'); if (hd >= 0) iDate = hd;
  var g = function (z, k) { return String(z[col[k]] || '').replace(/\s+/g, ' ').trim(); };
  for (var q = hi + 1; q < v.length; q++) {
    var z = v[q], d = schDate_(z[iDate]);
    if (!d || +d.slice(0, 4) !== Y) continue;
    if (!ok(g(z, 'type'), g(z, 'tx'), g(z, 'status'))) continue;
    add('cur', g(z, 'io'), g(z, 'type'), g(z, 'company'), g(z, 'lead'), g(z, 'pm'), +d.slice(5, 7), String(z[WEBINAR_SV_COL] || '').trim());
  }
  }
  // ---- 지난해(·DB에 없는 올해): RAW 탭 (신청 DB에 그 해 일정이 없을 때)
  var rawK = {}; if (!dbYears[Y - 1]) rawK[Y - 1] = 'prev'; if (!dbYears[Y] && (useDb || Y !== C.year)) rawK[Y] = 'cur';
  if (Object.keys(rawK).length) {
  var raw = ss.getSheetByName(WEBINAR_TAB);
  if (!raw) throw new Error('편성표에서 탭을 찾을 수 없습니다: ' + WEBINAR_TAB);
  var rv = raw.getDataRange().getDisplayValues(), rh = -1;
  for (var i = 0; i < Math.min(rv.length, 15); i++) { var k2 = rv[i].map(schKey_); if (k2.indexOf('년') >= 0 && k2.indexOf('월') >= 0 && k2.indexOf('회사') >= 0) { rh = i; break; } }
  if (rh < 0) throw new Error(WEBINAR_TAB + ' 탭에서 머리글(년·월·회사) 행을 찾지 못했습니다.');
  var H = rv[rh].map(schKey_), c = function (n) { return H.indexOf(n); };
  var R = { io: c('구분'), mark: c('행사표기'), tx: c('송출형태'), st: c('상태'), y: c('년'), m: c('월'), type: c('유형'), co: c('회사'), lead: c('리드품목'), pm: c('PM') };
  var cell = function (x, k) { return R[k] >= 0 ? String(x[R[k]] || '').replace(/\s+/g, ' ').trim() : ''; };
  for (var r = rh + 1; r < rv.length; r++) {
    var x = rv[r], yy = parseInt(String(x[R.y]).replace(/\D/g, ''), 10), mm = parseInt(String(x[R.m]).replace(/\D/g, ''), 10);
    if (!rawK[yy] || !(mm >= 1 && mm <= 12)) continue;
    var ty = cell(x, 'mark') || cell(x, 'type');
    if (!ok(ty, cell(x, 'tx'), cell(x, 'st'))) continue;
    add(rawK[yy], cell(x, 'io'), ty, cell(x, 'co'), cell(x, 'lead'), cell(x, 'pm'), mm, '');
  }
  }
  var teams = order.map(function (nm) {
    var t = C.teams.filter(function (u) { return u.nm === nm; })[0] || { dv: '', goal: Z() };
    return { nm: nm, dv: t.dv || '', g: (Y === C.year ? (t.goal || Z()) : Z()).slice(0, 12), a: T[nm].a, b: T[nm].b, q: T[nm].q };
  });
  var rawY = Object.keys(rawK).sort(), dbY = Object.keys(dbYears).filter(function (k) { return +k === Y || +k === Y - 1; }).sort();
  var src = useDb ? (dbY.length ? '세미나 신청 DB ' + dbY.join('·') + '년' : '') + (rawY.length ? (dbY.length ? ' + ' : '') + '편성표 ' + ss.getName() + ' · ' + WEBINAR_TAB + ' (' + rawY.join('·') + '년)' : '')
    : '편성표 ' + ss.getName() + ' · ' + SCHEDULE_TAB + ' + ' + WEBINAR_TAB;
  var out = { v: 1, y: Y, yp: Y - 1, fetchedAt: new Date().toISOString(), source: src, src: useDb ? 'semdb' : 'sheet', cnt: cnt, teams: teams, unmapped: unmapped };
  if (!useDb && Y === C.year) { try { var js = JSON.stringify(out); if (js.length < 95000) cache.put(ck, js, 600); } catch (e) {} }
  return out;
}

function menuCheckDvTf() {
  var d = dvTfData_(true), s = function (a) { return a.reduce(function (p, q) { return p + q; }, 0); };
  Logger.log(d.source + ' · ' + d.y + ' 내부 ' + s(d.cnt.cur.in) + ' 외부 ' + s(d.cnt.cur.ex) + ' 대웅제약 ' + s(d.cnt.cur.dw) + ' / ' + d.yp + ' 내부 ' + s(d.cnt.prev.in) + ' 외부 ' + s(d.cnt.prev.ex) + ' 대웅제약 ' + s(d.cnt.prev.dw));
  Logger.log('사업팀 미정: ' + JSON.stringify(d.unmapped));
  Logger.log(JSON.stringify(d.cnt.cur));
  return d;
}
