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

function memberAnalData_(fresh) {
  var cache = CacheService.getScriptCache(), ck = 'manal:v1';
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
      if (j && j >= MA_CONV_START) {
        conv.rows++; conv.convLic[lic] = 1;
        if (mi >= 0 && mi < 24) conv.m[mi]++;
        var cw = monOf(j); conv.w[cw] = (conv.w[cw] || 0) + 1;
        if (lg && lg >= d30) conv.act30++;
      } else { conv.dualPre++; conv.dualPreLic[lic] = 1; }
    }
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
