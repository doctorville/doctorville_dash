// ---- 닥터빌 > 회원 지표 > 회원분석 (2026-12-18) ---------------------------------------------
// 원본: 이 스프레드시트(회원분석)의 시트1 + _dashboard_history (주간 저장본)
//   닥터빌 회원 = 「정규 여부」 값이 있는 행 / 컨퍼런스빌 통합회원 = 「정규 여부」가 빈 행(USN 1,000,000번대, 2026-11 통합)
//   통합회원 행은 가입일시·최종 로그인·가입경로가 비어 있어, 닥터빌 사용 여부는 「면허번호」로 추정함:
//     같은 면허번호의 닥터빌 계정이 MA_CONV_START 이후에 가입했으면 = '컨퍼런스빌만 쓰다가 닥터빌도 쓰게 된 회원'(전환회원)
//     같은 면허번호의 닥터빌 계정이 그 전에 이미 있었으면 = 원래 양쪽 사용 → 기준선에서 제외
//   면허번호·이름·이메일 등 개인 식별 값은 이 함수 안에서만 쓰고, 화면에는 건수만 돌려줌
// 설치: Code.gs doPost 의 try { 안, 'activity' 줄 아래에 다음 한 줄 추가 후 [배포 → 배포 관리 → 편집 → 새 버전]
//   if (req.action === 'mAnal') return json_({ ok: true, mAnal: memberAnalData_(!!req.fresh) }); // 회원분석
var MA_CONV_START = '2026-11-01';   // 컨퍼런스빌 통합회원 반영 시점 (11/2 주간 저장본부터 포함)
// 2026-12-21: 전환회원 집계를 명단 추출과 같은 기준(통합 전 닥터빌 계정이 있던 면허번호 제외)으로 맞춤, 캐시 키 manal:v2

function memberAnalData_(fresh) {
  var cache = CacheService.getScriptCache(), ck = 'manal:v2';
  if (!fresh) { var hit = cache.get(ck); if (hit) { try { return JSON.parse(hit); } catch (e) {} } }
  var tz = 'Asia/Seoul', now = new Date();
  var ss = SpreadsheetApp.getActiveSpreadsheet(), sh = ss.getSheetByName(SHEET_NAME);
  if (!sh) throw new Error('시트 탭을 찾을 수 없습니다: ' + SHEET_NAME);
  var v = sh.getDataRange().getValues(), head = v[0].map(function (h) { return String(h).trim(); });
  var col = function (n) { var i = head.indexOf(n); if (i < 0) throw new Error('시트1에 열이 없습니다: ' + n); return i; };
  var cUsn = col('회원 USN'), cLic = col('면허번호'), cReg = col('정규 여부'), cRoute = col('가입경로'), cJoin = col('가입일시'), cLogin = col('최종 로그인');
  var ymd = function (x) {
    if (x instanceof Date) return new Date(x.getTime() + 9 * 3600000).toISOString().slice(0, 10);   // KST (Utilities.formatDate 는 6만 행에서 느림)
    var m = String(x || '').match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
    return m ? m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2) : '';
  };
  var today = Utilities.formatDate(now, tz, 'yyyy-MM-dd'), Y = +today.slice(0, 4), YP = Y - 1;
  var mIdx = function (d) { var y = +d.slice(0, 4), m = +d.slice(5, 7); return y === YP ? m - 1 : y === Y ? 11 + m : (y < YP ? -1 : 99); };   // 지난해 1월 = 0 … 올해 12월 = 23
  var dayMs = 86400000, toMs = function (d) { return Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)); };
  var monOf = function (d) { var t = toMs(d), w = (new Date(t).getUTCDay() + 6) % 7; return new Date(t - w * dayMs).toISOString().slice(0, 10); };
  var curMon = monOf(today), W = 8, weekStarts = [];
  for (var k = W - 1; k >= 0; k--) weekStarts.push(new Date(toMs(curMon) - k * 7 * dayMs).toISOString().slice(0, 10));
  var route = function (r) { r = String(r || '').trim(); return r === '웨비나' ? '컨퍼런스빌 회원 가입 이벤트' : (r || '미입력'); };
  var z24 = function () { var a = []; for (var i = 0; i < 24; i++) a.push(0); return a; };

  var cvLic = {}, cvRows = 0, cvNoLic = 0, dvRows = [];
  for (var r = 1; r < v.length; r++) {
    var row = v[r];
    if (!String(row[cUsn] || '').trim()) continue;
    var lic = String(row[cLic] == null ? '' : row[cLic]).replace(/\s/g, '');
    if (!String(row[cReg] || '').trim()) {   // 컨퍼런스빌 통합회원
      cvRows++;
      if (lic) cvLic[lic] = (cvLic[lic] || 0) + 1; else cvNoLic++;
      continue;
    }
    dvRows.push([lic, ymd(row[cJoin]), ymd(row[cLogin]), route(row[cRoute])]);
  }

  // 닥터빌 자체 회원: 월말 회원 수(현재 명단 기준, 탈퇴 회원 제외), 월별·주별 경로별 신규
  var selfEnd = z24(), before = 0, newM = {}, newW = {}, routes = {};
  var conv = { m: z24(), w: {}, rows: 0, act30: 0, dualPre: 0, dualPreLic: {}, convLic: {}, dualAct30: 0 };
  var convCand = [];
  var d30 = new Date(toMs(today) - 30 * dayMs).toISOString().slice(0, 10);
  dvRows.forEach(function (x) {
    var lic = x[0], j = x[1], lg = x[2], rt = x[3], mi = j ? mIdx(j) : -1;
    routes[rt] = (routes[rt] || 0) + 1;
    if (mi < 0) before++;
    else if (mi < 24) {
      selfEnd[mi]++;
      (newM[rt] || (newM[rt] = z24()))[mi]++;
    }
    if (j && j >= weekStarts[0]) { var ws = monOf(j); var o = newW[ws] || (newW[ws] = {}); o[rt] = (o[rt] || 0) + 1; }
    if (lic && cvLic[lic]) {   // 같은 면허번호의 컨퍼런스빌 통합 계정이 있음
      if (lg && lg >= d30) conv.dualAct30++;
      if (j && j >= MA_CONV_START) convCand.push([lic, j, lg, mi]);   // 통합 전 닥터빌 계정 여부는 전체를 본 뒤 판단
      else { conv.dualPre++; conv.dualPreLic[lic] = 1; }
    }
  });
  // 전환회원 = 통합 후 가입 + 같은 면허번호의 통합 계정 있음 + 통합 전 닥터빌 계정 없음 (명단 추출 memberSeg_ 와 같은 기준)
  convCand.forEach(function (c) {
    if (conv.dualPreLic[c[0]]) return;
    conv.rows++; conv.convLic[c[0]] = 1;
    if (c[3] >= 0 && c[3] < 24) conv.m[c[3]]++;
    var cw = monOf(c[1]); conv.w[cw] = (conv.w[cw] || 0) + 1;
    if (c[2] && c[2] >= d30) conv.act30++;
  });
  for (var i = 0; i < 24; i++) { before += selfEnd[i]; selfEnd[i] = before; }
  var preCvRows = 0; Object.keys(conv.dualPreLic).forEach(function (l) { preCvRows += cvLic[l]; });
  var convUnique = Object.keys(conv.convLic).filter(function (l) { return !conv.dualPreLic[l]; }).length;

  // 통합회원 수 이력: _dashboard_history 주간 저장본의 「통합회원 전환」 미입력 건수
  var cvHist = [];
  var hs = ss.getSheetByName(typeof HISTORY_SHEET === 'string' ? HISTORY_SHEET : '_dashboard_history');
  if (hs && hs.getLastRow() > 1) {
    hs.getRange(2, 1, hs.getLastRow() - 1, 3).getValues().forEach(function (h) {
      try {
        var s = JSON.parse(h[2]), rows = (s.dims && s.dims.integrated && s.dims.integrated.rows) || [], n = 0;
        rows.forEach(function (x) { if (x.name === '미입력') n = x.count; });
        var at = h[1] instanceof Date ? Utilities.formatDate(h[1], tz, 'yyyy-MM-dd') : ymd(h[1]) || String(h[1]).slice(0, 10);
        cvHist.push({ week: String(h[0]), at: at, cv: n, total: s.kpi ? s.kpi.total : null });
      } catch (e) {}
    });
    cvHist.sort(function (a, b) { return a.at < b.at ? -1 : 1; });
  }

  var weeks = weekStarts.map(function (ws) {
    var o = newW[ws] || {}, t = 0; Object.keys(o).forEach(function (k2) { t += o[k2]; });
    return { start: ws, end: new Date(toMs(ws) + 6 * dayMs).toISOString().slice(0, 10), n: t, route: o };
  });
  var cw2 = {}; Object.keys(conv.w).sort().forEach(function (k3) { cw2[k3] = conv.w[k3]; });
  var out = {
    v: 1, fetchedAt: now.toISOString(), asOf: today, y: Y, yp: YP, convStart: MA_CONV_START,
    total: dvRows.length + cvRows, self: dvRows.length, cv: cvRows, cvNoLic: cvNoLic,
    selfEnd: selfEnd, newM: newM, routes: routes, weeks: weeks, cvHist: cvHist,
    conv: { base: cvRows - preCvRows, dualPre: conv.dualPre, dualPreCvRows: preCvRows, dualAct30: conv.dualAct30, rows: conv.rows, unique: convUnique, act30: conv.act30, m: conv.m, w: cw2 }
  };
  try { var js = JSON.stringify(out); if (js.length < 95000) cache.put(ck, js, 600); } catch (e) {}
  return out;
}

// 시트 메뉴에서 실행해 결과(건수만)를 로그로 확인
function menuCheckMemberAnal() {
  var d = memberAnalData_(true);
  Logger.log(JSON.stringify({ total: d.total, self: d.self, cv: d.cv, conv: { base: d.conv.base, rows: d.conv.rows, unique: d.conv.unique, act30: d.conv.act30, dualPre: d.conv.dualPre }, weeks: d.weeks.map(function (w) { return w.start + ':' + w.n; }) }));
  SpreadsheetApp.getActiveSpreadsheet().toast('닥터빌 ' + d.self + ' · 통합회원 ' + d.cv + ' · 전환 추정 ' + d.conv.rows + '명 (기준선 ' + d.conv.base + ')', '회원분석 확인', 10);
}

// ---- 회원분석 > 통합회원 명단 추출 (2026-12-21) ------------------------------------------------
// memberRaw 의 seg 옵션 (서명 티켓에 seg 가 들어 있어야 함 — member-export ticket 에서 발급·기록)
//   cvBase    : 통합회원 기준선 = 컨퍼런스빌 통합 계정 중 통합(MA_CONV_START) 전부터 같은 면허번호의 닥터빌 계정이 없던 계정
//   cvConv    : 전환회원 = 통합 이후 가입한 닥터빌 계정 중 같은 면허번호의 통합 계정이 있고, 통합 전 닥터빌 계정이 없던 회원
//   cvConvAct : 전환회원 중 최근 30일 안에 닥터빌에 로그인한 회원 (활성 전환)
// 선택한 필드 + (전환 명단) 「컨퍼런스빌 통합 계정 USN」 열. 한 번에 전체를 돌려줌
var MA_SEGS = { cvBase: '통합회원 기준선', cvConv: '닥터빌 전환회원', cvConvAct: '닥터빌 활성 전환회원 (최근 30일 접속)' };
function memberSeg_(svc, fields, seg) {
  if (svc !== 'dv' || !MA_SEGS[seg]) throw new Error('알 수 없는 명단 구분입니다: ' + seg);
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAME), lc = sh.getLastColumn(), n = Math.max(0, sh.getLastRow() - 1);
  var head = sh.getRange(1, 1, 1, lc).getDisplayValues()[0].map(function (h) { return String(h || '').trim(); });
  var col = function (x) { var i = head.indexOf(x); if (i < 0) throw new Error('시트1에 열이 없습니다: ' + x); return i; };
  var idx = fields.map(function (f) { var i = head.indexOf(f); if (i < 0) throw new Error('시트에 없는 필드입니다: ' + f); return i; });
  var cUsn = col('회원 USN'), cLic = col('면허번호'), cReg = col('정규 여부'), cJoin = col('가입일시'), cLogin = col('최종 로그인');
  var disp = n ? sh.getRange(2, 1, n, lc).getDisplayValues() : [];
  var jv = n ? sh.getRange(2, cJoin + 1, n, 1).getValues() : [], lv = n ? sh.getRange(2, cLogin + 1, n, 1).getValues() : [];
  var ymd = function (x) {
    if (x instanceof Date) return new Date(x.getTime() + 9 * 3600000).toISOString().slice(0, 10);
    var m = String(x || '').match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
    return m ? m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2) : '';
  };
  var lic = function (r) { return String(disp[r][cLic] || '').replace(/\s/g, ''); };
  var isCv = function (r) { return !String(disp[r][cReg] || '').trim() && String(disp[r][cUsn] || '').trim(); };
  var today = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10), d30 = new Date(Date.parse(today) - 30 * 86400000).toISOString().slice(0, 10);
  var cvUsn = {}, dvPre = {};
  for (var r = 0; r < n; r++) {
    var L = lic(r); if (!L) continue;
    if (isCv(r)) (cvUsn[L] || (cvUsn[L] = [])).push(String(disp[r][cUsn]).trim());
    else if (String(disp[r][cReg] || '').trim()) { var j = ymd(jv[r][0]); if (!j || j < MA_CONV_START) dvPre[L] = 1; }
  }
  var rows = [], pick = function (r) { return idx.map(function (i) { return disp[r][i]; }); };
  for (var r2 = 0; r2 < n; r2++) {
    var L2 = lic(r2);
    if (seg === 'cvBase') { if (isCv(r2) && !(L2 && dvPre[L2])) rows.push(pick(r2)); continue; }
    if (isCv(r2) || !String(disp[r2][cReg] || '').trim() || !L2 || !cvUsn[L2] || dvPre[L2]) continue;
    var j2 = ymd(jv[r2][0]); if (!j2 || j2 < MA_CONV_START) continue;
    if (seg === 'cvConvAct') { var lg = ymd(lv[r2][0]); if (!lg || lg < d30) continue; }
    rows.push(pick(r2).concat([cvUsn[L2].join(', ')]));
  }
  return { svc: svc, sheet: SHEET_NAME, fields: fields, extra: seg === 'cvBase' ? [] : ['컨퍼런스빌 통합 계정 USN'], seg: seg, segName: MA_SEGS[seg],
           convStart: MA_CONV_START, asOf: today, total: rows.length, offset: 0, next: rows.length, done: true, rows: rows };
}
