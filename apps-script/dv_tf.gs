// ---- 닥터빌 > 매출 > 세미나 > [닥터빌TF관리] 탭 (2026-12) ---------------------------------
// 2026-12-23 (세미나보고_디자인시안_261222_v3): 원본 = 편성 원장 「(닥터빌) 2026 웨비나 편성 및 DB」의 (연도) 탭
//   (2026) 탭 = 26년, (2027) 탭 = 27년 — 실시간(캐시 10분). 원장에 탭이 없는 해(25년)는 '(닥터빌) 2026 편성표_NEW' RAW 탭
//   운영 건수 = 유형 웹심포지엄·라이브세미나, 송출형태 사전녹화·상태 취소/실패 제외
//   내부 중 회사 '대웅제약' = 대웅제약, 그 외 내부 = 관계사 (화면에서 내부 − 대웅제약)
//   사업팀 = 리드 품목(+ 공용 품목은 PM)으로 구분 → 월별 건수만 돌려줌 (행사명·PM 이름은 보내지 않음)
//   심층 피드백 = 설문 유형 중 리뷰형·분석형·적용형 (인식형 제외)
//   월 편성 지표 = 2027 MKT 웨비나 편성 달력의 월 집계와 같은 항목 (내부/외부 × 라이브세미나/웹심포지엄, 송출, 설문, 사전녹화, 엠서클 비학술)
// 사업팀 구분표·사업팀별 월 목표(26년)·연계획(27년)은 Apps Script 프로젝트 안의 TF_CONFIG(공개 저장소에는 올리지 않음)
//   TF_CONFIG = { year: 2026, teams: [{ nm, dv, goal: [12], items: [리드 품목...] }], shared: [공용 품목...], pm: { 사업팀: [PM 이름...] },
//                 y2027: { goal: { 사업팀: [12] }, deep: { 사업팀: [12] }, rules: [{ items: [품목...], pm: [PM...], team }] } }
//   rules = 그 해에 달라지는 품목 (위에서부터 먼저 맞는 규칙, 없으면 기본 구분표). 그 해 화면의 전년 비교 값도 같은 규칙으로 나눔
var TF_LEDGER_ID = '1yhUETGXhIoptEdn4E8Aoao3XnMvc5-48CMaXF6mHlFM';   // 편성 원장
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
function tfTeamY_(prod, pm, Y) {
  var X = TF_CONFIG['y' + Y], p = tfNorm_(prod), who = tfNorm_(pm);
  if (X && X.rules) for (var i = 0; i < X.rules.length; i++) {
    var r = X.rules[i];
    if (!(r.items || []).some(function (x) { return tfNorm_(x) === p; })) continue;
    if (r.pm && r.pm.length && !r.pm.some(function (n) { return who && who.indexOf(tfNorm_(n)) >= 0; })) continue;
    return r.team;
  }
  return tfTeam_(prod, pm);
}
// 편성 원장 (연도) 탭 → 행 목록 (탭이 없으면 null). 머리글 이름으로 열을 찾음
function tfLedger_(ss, Y) {
  var sh = ss.getSheetByName('(' + Y + ')');
  if (!sh) return null;
  var v = sh.getDataRange().getDisplayValues(), hi = -1, K = function (x) { return String(x || '').replace(/\s+/g, ''); };
  for (var i = 0; i < Math.min(v.length, 10); i++) { var hs = v[i].map(K); if (hs.indexOf('상태') >= 0 && hs.indexOf('유형') >= 0 && hs.indexOf('송출형태') >= 0) { hi = i; break; } }
  if (hi < 0) throw new Error('편성 원장 (' + Y + ') 탭에서 머리글(상태·유형·송출형태) 행을 찾지 못했습니다.');
  var h = v[hi].map(K), c = function (n) { return h.indexOf(n); };
  var C = { st: c('상태'), ty: c('유형'), tx: c('송출형태'), gu: c('구분'), co: c('회사'), lead: c('리드품목'), pm: c('PM'), sv: c('설문유형') };
  ['ty', 'tx', 'gu', 'co', 'lead'].forEach(function (k) { if (C[k] < 0) throw new Error('편성 원장 (' + Y + ') 탭에 필요한 열이 없습니다: ' + k); });
  if (C.sv < 0 && C.pm >= 0) C.sv = C.pm + 1;   // (2026) 탭은 설문 유형 머리글이 비어 있음 (PM 바로 오른쪽 열)
  var iD = c('일시'); if (iD < 0) iD = c('날짜'); if (iD < 0) iD = C.st + 1;   // 상태 오른쪽 = 일자
  var g = function (z, k) { return C[k] >= 0 ? String(z[C[k]] || '').replace(/\s+/g, ' ').trim() : ''; }, out = [];
  for (var r = hi + 1; r < v.length; r++) {
    var m = /(\d{4})\D+(\d{1,2})\D+(\d{1,2})/.exec(String(v[r][iD] || ''));
    if (!m || +m[1] !== Y) continue;
    out.push({ m: +m[2], st: g(v[r], 'st'), ty: g(v[r], 'ty'), tx: g(v[r], 'tx'), gu: g(v[r], 'gu'), co: g(v[r], 'co'), lead: g(v[r], 'lead'), pm: g(v[r], 'pm'), sv: g(v[r], 'sv') });
  }
  return out;
}

function dvTfData_(fresh, rows, y) {
  var C = TF_CONFIG, Y = (+y >= 2000 && +y <= 2100) ? +y : C.year, cache = CacheService.getScriptCache(), ck = 'dvtf:v2:' + Y;
  if (!fresh) { var hit = cache.get(ck); if (hit) { try { return JSON.parse(hit); } catch (e) {} } }
  var Z = function () { return [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]; }, X = C['y' + Y] || {};
  var T = {}, order = C.teams.map(function (t) { return t.nm; }).concat(['미정']);
  order.forEach(function (nm) { T[nm] = { a: Z(), b: Z(), q: [Z(), Z(), Z()] }; });
  var IXK = ['in', 'inL', 'inW', 'ex', 'exL', 'exW', 'live', 'rec', 're', 'sim', 'pre', 'b', 'r', 'n', 'p', 'non'], mk = function () { var o = {}; IXK.forEach(function (k) { o[k] = Z(); }); return o; };
  var cnt = { cur: { in: Z(), ex: Z(), web: Z(), dw: Z() }, prev: { in: Z(), ex: Z(), web: Z(), dw: Z() } }, ix = { cur: mk(), prev: mk() }, unmapped = { cur: {}, prev: {} };
  var ok = function (type, tx, st) { return /웹\s*심포|라이브/.test(type) && !/사전녹화/.test(tx) && !/취소|실패/.test(st); };
  var add = function (k, io, type, co, prod, pm, m, sv) {   // 운영 건수 1건
    var c = cnt[k], i = m - 1, inn = /내부/.test(io);
    if (inn) c.in[i]++; else if (/외부/.test(io)) c.ex[i]++; else return;
    if (!inn) return;
    if (/웹\s*심포/.test(type)) c.web[i]++;
    if (String(co).replace(/\s+/g, '') !== '대웅제약') return;
    c.dw[i]++;
    var t = tfTeamY_(prod, pm, Y) || '미정';
    if (t === '미정') unmapped[k][prod || '(빈칸)'] = (unmapped[k][prod || '(빈칸)'] || 0) + 1;
    if (k === 'cur') { T[t].a[i]++; var q = /리뷰/.test(sv) ? 0 : /분석/.test(sv) ? 1 : /적용/.test(sv) ? 2 : -1; if (q >= 0) T[t].q[q][i]++; }
    else T[t].b[i]++;
  };
  var led = SpreadsheetApp.openById(TF_LEDGER_ID), src = [], wided = {};
  var fromLedger = function (k, yr) {
    var L = tfLedger_(led, yr); if (!L) return false;
    var o = ix[k];
    L.forEach(function (r) {
      var i = r.m - 1; if (i < 0 || i > 11) return;
      var cx = /취소|실패/.test(r.st);
      if (/사전녹화/.test(r.tx) && !cx) o.pre[i]++;
      if (/엠서클/.test(r.co) && !cx) o.non[i]++;   // 비학술 = 엠서클 강의
      if (!ok(r.ty, r.tx, r.st)) return;
      var inn = /내부/.test(r.gu), ex = /외부/.test(r.gu), L2 = /라이브/.test(r.ty);
      if (inn) { o.in[i]++; o[L2 ? 'inL' : 'inW'][i]++; } else if (ex) { o.ex[i]++; o[L2 ? 'exL' : 'exW'][i]++; }
      if (r.tx === '라이브') o.live[i]++; else if (/녹화송출/.test(r.tx)) o.rec[i]++; else if (/재송출/.test(r.tx)) o.re[i]++; else if (/동시/.test(r.tx)) o.sim[i]++;
      if (/인식/.test(r.sv)) o.b[i]++; else if (/리뷰/.test(r.sv)) o.r[i]++; else if (/분석/.test(r.sv)) o.n[i]++; else if (/적용/.test(r.sv)) o.p[i]++;
      add(k, r.gu, r.ty, r.co, r.lead, r.pm, r.m, r.sv);
    });
    wided[k] = 1; src.push('(' + yr + ')'); return true;
  };
  if (!fromLedger('cur', Y)) throw new Error('편성 원장에 (' + Y + ') 탭이 없습니다.');
  if (!fromLedger('prev', Y - 1)) {   // 원장에 지난해 탭이 없으면 '(닥터빌) 2026 편성표_NEW' RAW 탭 (내부·외부·대웅제약만)
    var ss = SpreadsheetApp.openById(SCHEDULE_SHEET_ID), raw = ss.getSheetByName(WEBINAR_TAB);
    if (raw) {
      var rv = raw.getDataRange().getDisplayValues(), rh = -1;
      for (var i = 0; i < Math.min(rv.length, 15); i++) { var k2 = rv[i].map(schKey_); if (k2.indexOf('년') >= 0 && k2.indexOf('월') >= 0 && k2.indexOf('회사') >= 0) { rh = i; break; } }
      if (rh >= 0) {
        var H = rv[rh].map(schKey_), cI = function (n) { return H.indexOf(n); };
        var R = { io: cI('구분'), mark: cI('행사표기'), tx: cI('송출형태'), st: cI('상태'), y: cI('년'), m: cI('월'), type: cI('유형'), co: cI('회사'), lead: cI('리드품목'), pm: cI('PM') };
        var cell = function (x, k) { return R[k] >= 0 ? String(x[R[k]] || '').replace(/\s+/g, ' ').trim() : ''; };
        for (var r = rh + 1; r < rv.length; r++) {
          var x = rv[r], yy = parseInt(String(x[R.y]).replace(/\D/g, ''), 10), mm = parseInt(String(x[R.m]).replace(/\D/g, ''), 10);
          if (yy !== Y - 1 || !(mm >= 1 && mm <= 12)) continue;
          var ty = cell(x, 'mark') || cell(x, 'type');
          if (!ok(ty, cell(x, 'tx'), cell(x, 'st'))) continue;
          add('prev', cell(x, 'io'), ty, cell(x, 'co'), cell(x, 'lead'), cell(x, 'pm'), mm, '');
        }
        src.push('편성표 ' + ss.getName() + ' · ' + WEBINAR_TAB + ' (' + (Y - 1) + '년)');
      }
    }
    ix.prev = { in: cnt.prev.in, ex: cnt.prev.ex };   // 지난해 세부 유형은 없음
  }
  var teams = order.map(function (nm) {
    var t = C.teams.filter(function (u) { return u.nm === nm; })[0] || { dv: '', goal: Z() };
    var g = Y === C.year ? (t.goal || Z()) : ((X.goal || {})[nm] || Z()), p = (X.deep || {})[nm] || Z();
    return { nm: nm, dv: t.dv || '', g: g.slice(0, 12), p: p.slice(0, 12), a: T[nm].a, b: T[nm].b, q: T[nm].q };
  });
  var out = { v: 2, y: Y, yp: Y - 1, fetchedAt: new Date().toISOString(), src: 'ledger', plan: Y !== C.year,
    source: '편성 원장 ' + led.getName() + ' ' + src.join(' · '), cnt: cnt, ix: ix, teams: teams, unmapped: unmapped };
  try { var js = JSON.stringify(out); if (js.length < 95000) cache.put(ck, js, 600); } catch (e) {}
  return out;
}

function menuCheckDvTf() {
  var s = function (a) { return a.reduce(function (p, q) { return p + q; }, 0); };
  [TF_CONFIG.year, TF_CONFIG.year + 1].forEach(function (y) {
    var d = dvTfData_(true, null, y);
    Logger.log(d.source + ' · ' + d.y + ' 내부 ' + s(d.cnt.cur.in) + ' 외부 ' + s(d.cnt.cur.ex) + ' 대웅제약 ' + s(d.cnt.cur.dw) + ' (월 ' + d.cnt.cur.dw.join(',') + ') / ' + d.yp + ' 내부 ' + s(d.cnt.prev.in) + ' 외부 ' + s(d.cnt.prev.ex) + ' 대웅제약 ' + s(d.cnt.prev.dw));
    Logger.log(d.y + ' 사업팀 미정: ' + JSON.stringify(d.unmapped));
  });
}
