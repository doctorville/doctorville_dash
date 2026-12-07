// ---- 팜빌 > 매출 > 세미나 (2026-12) ------------------------------------------
// 원본: 「● 팜빌 운영시트 [CH-팜빌]」 '세미나' 탭(라이브세미나 지표) · '쇼츠' 탭(쇼츠정주행챌린지 지표)
//   머리글 행을 찾아 열 이름으로 읽음(같은 이름이 여러 번이면 순서로 구분). 값은 표시 형식 그대로 → 화면에서 숫자로 바꿈
//   연락처·회원 정보 없음 (연자·제약사·제품·비용만). 10분 캐시
var PVSEM_SHEET_ID = '1_ushQBWbiUFLg5nCFirlmgcSMJTdj5_D-lm3ewB82p0';
var PVSEM_TAB = '세미나', PVSHORTS_TAB = '쇼츠';

function pvsKey_(s) { return String(s == null ? '' : s).replace(/\s+/g, '').trim(); }
function pvsHead_(v, must) {   // must: 머리글 행에 있어야 하는 이름들
  for (var i = 0; i < Math.min(v.length, 12); i++) {
    var ks = v[i].map(pvsKey_);
    if (must.every(function (m) { return ks.indexOf(m) >= 0; })) return i;
  }
  return -1;
}
function pvsCols_(head) {   // nth('참여자', 1) = 두 번째 '참여자' 열
  var ks = head.map(pvsKey_);
  return function (name, n) {
    var k = pvsKey_(name), seen = 0;
    for (var i = 0; i < ks.length; i++) if (ks[i] === k) { if (seen === (n || 0)) return i; seen++; }
    return -1;
  };
}

function pvSeminarData_(fresh) {
  var cache = CacheService.getScriptCache(), ck = 'pvsem:v1';
  if (!fresh) { var hit = cache.get(ck); if (hit) { try { return JSON.parse(hit); } catch (e) {} } }
  var ss = SpreadsheetApp.openById(PVSEM_SHEET_ID), out = { v: 1, fetchedAt: new Date().toISOString(), source: ss.getName() };

  // ---- 세미나 탭
  var sh = ss.getSheetByName(PVSEM_TAB);
  if (!sh) throw new Error('팜빌 운영시트에서 탭을 찾을 수 없습니다: ' + PVSEM_TAB);
  var v = sh.getDataRange().getDisplayValues(), hi = pvsHead_(v, ['번호', '송출일자', '제약사']);
  if (hi < 0) throw new Error(PVSEM_TAB + ' 탭에서 머리글(번호·송출일자·제약사) 행을 찾지 못했습니다.');
  var c = pvsCols_(v[hi]);
  var S = { no: c('번호'), ym: c('년월'), date: c('송출일자'), rec: c('녹화일자'), place: c('장소'), pharma: c('제약사'), product: c('제품'), bm: c('BM'),
    title: c('행사명'), speaker: c('연자'), org: c('소속'), ch: c('송출키'), apply: c('신청'), view: c('시청'), rate: c('참석률'),
    preN: c('참여자', 0), preP: c('포인트', 0), postN: c('참여자', 1), postOk: c('정답자', 0), postP: c('포인트', 1),
    deepN: c('선정인원', 0), deepAmt: c('금액', 0), satPos: c('만족도긍정', 0), satNeg: c('만족도부정', 0), satRate: c('만족도긍정률', 0),
    rpPeriod: c('기간'), rpViews: c('조회수'), rpSurvey: c('설문'), rpUniq: c('중복제외설문'), rpOk: c('정답자', 1), rpP: c('포인트', 2),
    rpDeepN: c('선정인원', 1), rpDeepAmt: c('금액', 1), rpSatPos: c('만족도긍정', 1), rpSatNeg: c('만족도부정', 1), rpSatRate: c('만족도긍정률', 1),
    satFinal: c('최종만족도'), pointTotal: c('총포인트'), cost: c('세미나비용') };
  if (S.title < 0 && S.bm >= 0) S.title = S.bm + 1;   // 행사명 머리글이 비어 있는 경우 BM 다음 열
  S.kind = S.cost >= 0 ? S.cost + 1 : -1;               // 세미나비용 다음 열 = 송출 형태(라이브세미나·동시송출 등)
  var sk = Object.keys(S), rows = [];
  for (var r = hi + 1; r < v.length; r++) {
    var x = v[r];
    if (!String(x[S.date] || '').trim() || !String(x[S.no] || '').trim()) continue;   // 번호·송출일자 있는 행만 (아래 참고 행 제외)
    rows.push(sk.map(function (k) { return S[k] >= 0 ? String(x[S[k]] == null ? '' : x[S[k]]).replace(/\s+/g, ' ').trim() : ''; }));
  }
  out.seminar = { keys: sk, rows: rows, missing: sk.filter(function (k) { return S[k] < 0; }) };

  // ---- 쇼츠 탭
  var t = ss.getSheetByName(PVSHORTS_TAB);
  if (!t) throw new Error('팜빌 운영시트에서 탭을 찾을 수 없습니다: ' + PVSHORTS_TAB);
  var w = t.getDataRange().getDisplayValues(), hj = pvsHead_(w, ['번호', '세미나일자', '세미나명']);
  if (hj < 0) throw new Error(PVSHORTS_TAB + ' 탭에서 머리글(번호·세미나 일자·세미나명) 행을 찾지 못했습니다.');
  var d = pvsCols_(w[hj]), hk = w[hj].map(pvsKey_);
  var T = { no: d('번호'), semDate: d('세미나일자'), semTitle: d('세미나명'), ptBoth: d('세미나+쇼츠포인트'), ptSem: d('세미나포인트'), ptShorts: d('쇼츠포인트'),
    period: d('쇼츠이벤트기간'), vTot: d('총조회수'), cTot: d('총댓글수'), best: d('우수댓글'), cUniq: d('중복제외댓글수'), cPoint: d('댓글포인트'), cPay: d('포인트지급일'),
    qUniq: d('중복제외총참여자'), qPoint: d('퀴즈포인트'), cost: d('비용'), taxYm: d('세금계산서발행연월') };
  T.complete = hk.findIndex(function (k) { return /완주/.test(k); });
  // 편별 조회수·댓글수 = '총 조회수'·'총 댓글수' 바로 앞의 숫자 머리글(1~n)
  var series = function (endCol) { var a = []; for (var i = endCol - 1; i >= 0 && /^\d+$/.test(hk[i]); i--) a.unshift(i); return a; };
  var vCols = T.vTot >= 0 ? series(T.vTot) : [], cCols = T.cTot >= 0 ? series(T.cTot) : [];
  // 퀴즈 회차 = 'n참여'·'n정답' 머리글
  var qCols = [];
  hk.forEach(function (k, i) { var m = k.match(/^(\d+)참여$/); if (m) qCols.push([+m[1], i, hk.indexOf(m[1] + '정답')]); });
  var tk = Object.keys(T), srows = [];
  for (var q = hj + 1; q < w.length; q++) {
    var y = w[q];
    if (!String(y[T.no] || '').trim() || !String(y[T.semTitle] || '').trim()) continue;
    var cell = function (i) { return i >= 0 ? String(y[i] == null ? '' : y[i]).replace(/\s+/g, ' ').trim() : ''; };
    var o = tk.map(function (k) { return cell(T[k]); });
    o.push(vCols.map(cell), cCols.map(cell), qCols.map(function (p) { return [cell(p[1]), cell(p[2])]; }));
    srows.push(o);
  }
  out.shorts = { keys: tk.concat(['views', 'comments', 'quiz']), rows: srows, nViews: vCols.length, nQuiz: qCols.length, missing: tk.filter(function (k) { return T[k] < 0; }) };
  try { var js = JSON.stringify(out); if (js.length < 95000) cache.put(ck, js, 600); } catch (e) {}
  return out;
}

function menuCheckPvSeminar() {
  var d = pvSeminarData_(true);
  Logger.log(d.source + ' · 세미나 ' + d.seminar.rows.length + '행 (없는 열: ' + d.seminar.missing.join(', ') + ') · 쇼츠 ' + d.shorts.rows.length + '행 (편 ' + d.shorts.nViews + ' · 퀴즈 ' + d.shorts.nQuiz + '회, 없는 열: ' + d.shorts.missing.join(', ') + ')');
  Logger.log(JSON.stringify(d.seminar.rows[0])); Logger.log(JSON.stringify(d.shorts.rows[1]));
  return d;
}
