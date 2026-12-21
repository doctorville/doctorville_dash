// ---- 회원 Raw 추출 (2026-12) -----------------------------------------------
// 회원 > 닥터빌('시트1') · 팜빌('팜빌') 원본 행을 대시보드에서 Excel로 내려받을 때 사용
//   memberFields : 머리글(필드 이름)과 행 수만 돌려줌 — 개인정보 없음 (대시보드 비밀번호 확인)
//   memberRaw    : 선택한 열의 원본 값(표시 형식 그대로). 비밀번호 + 서버 함수(member-export)가 발급한 서명 티켓 필요
//                  티켓 = 지정된 사람만 발급(계정 관리 → 회원 Raw 추출), 발급 때 DB(member_export_logs)에 기록, 10분 유효
//   memberList   : [회원 조회] 탭용 — 정해진 열만, 이름은 시트에서 가린 뒤(조*진) 보냄. 서버 함수가 발급한 조회 티켓(k='list') 필요
//   서명 키: 스크립트 속성 MEMBER_EXPORT_KEY (시트 메뉴 [대시보드 → 회원 추출 키 만들기]) = Nhost 환경 변수 MEMBER_EXPORT_KEY 와 같은 값
var MX_CHUNK = 15000;
var ML_CHUNK = 20000;   // 회원 조회 한 번에 돌려주는 행 수   // 한 번에 돌려주는 행 수 (응답 크기·시간 제한 대비, 화면에서 나눠 요청)

function mxB64_(bytes) { return Utilities.base64EncodeWebSafe(bytes).replace(/=+$/, ''); }

function memberFields_() {
  var out = {};
  ['dv', 'pv'].forEach(function (s) {
    var c = cfg_(s), sh = memberSheet_(c), lc = sh.getLastColumn();
    var head = lc ? sh.getRange(1, 1, 1, lc).getDisplayValues()[0].map(function (h) { return String(h || '').trim(); }) : [];
    while (head.length && !head[head.length - 1]) head.pop();
    out[s] = { name: c.name, sheet: c.sheet, fields: head, rows: Math.max(0, sh.getLastRow() - 1) };
  });
  return out;
}

function mxVerify_(ticket, svc, fields, kind, seg) {
  var key = PropertiesService.getScriptProperties().getProperty('MEMBER_EXPORT_KEY');
  if (!key) throw new Error('회원 추출 키가 설정되지 않았습니다. 시트 메뉴 [대시보드 → 회원 추출 키 만들기]를 실행해 주세요.');
  var p = String(ticket || '').split('.');
  if (p.length !== 2 || !p[0] || !p[1]) throw new Error('추출 권한 확인 실패 (티켓 형식)');
  if (mxB64_(Utilities.computeHmacSha256Signature(p[0], key)) !== p[1]) throw new Error('추출 권한 확인 실패 (서명 불일치 — 시트와 Nhost의 MEMBER_EXPORT_KEY가 같은지 확인)');
  var b = p[0]; while (b.length % 4) b += '=';
  var t = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(b)).getDataAsString('UTF-8'));
  if (!(t.e > Date.now())) throw new Error('추출 티켓이 만료되었습니다. 다시 추출해 주세요.');
  if (t.s !== svc) throw new Error('추출 권한 확인 실패 (서비스)');
  if (kind === 'list') { if (t.k !== 'list') throw new Error('조회 권한 확인 실패 (티켓 종류)'); return t; }
  if (t.k) throw new Error('추출 권한 확인 실패 (티켓 종류)');
  if (JSON.stringify(t.f || []) !== JSON.stringify(fields || [])) throw new Error('추출 권한 확인 실패 (필드)');
  if ((t.g || '') !== (seg || '')) throw new Error('추출 권한 확인 실패 (명단 구분)');   // 회원분석 통합회원 명단 (member_anal.gs memberSeg_)
  return t;
}

function memberRaw_(req) {
  var svc = req.svc === 'pv' ? 'pv' : 'dv', fields = Array.isArray(req.fields) ? req.fields.map(String) : [];
  if (!fields.length) throw new Error('추출할 필드를 선택해 주세요.');
  mxVerify_(req.ticket, svc, fields, 'export', req.seg ? String(req.seg) : '');
  if (req.seg) return memberSeg_(svc, fields, String(req.seg));
  var c = cfg_(svc), sh = memberSheet_(c), lc = sh.getLastColumn(), total = Math.max(0, sh.getLastRow() - 1);
  var head = sh.getRange(1, 1, 1, lc).getDisplayValues()[0].map(function (h) { return String(h || '').trim(); });
  var idx = fields.map(function (f) { var i = head.indexOf(f); if (i < 0) throw new Error('시트에 없는 필드입니다: ' + f); return i; });
  var off = Math.max(0, parseInt(req.offset, 10) || 0), n = Math.min(MX_CHUNK, total - off), rows = [];
  if (n > 0) {
    var v = sh.getRange(2 + off, 1, n, lc).getDisplayValues();
    for (var r = 0; r < v.length; r++) {
      var x = v[r], o = new Array(idx.length), any = false;
      for (var k = 0; k < idx.length; k++) { o[k] = x[idx[k]]; if (o[k] !== '') any = true; }
      if (any) rows.push(o);
    }
  }
  var next = off + Math.max(0, n);
  return { svc: svc, sheet: c.sheet, fields: fields, total: total, offset: off, next: next, done: next >= total, rows: rows };
}

// ---- 회원 조회 탭 (memberList) ----
// [응답 키, 시트 머리글, 변환] · 이름은 가운데 가림, 날짜는 YYYY-MM-DD, 세종시 → 세종
var ML_COLS = {
  dv: [['usn', '회원 USN'], ['name', '이름', 'mask'], ['type', '통합회원 전환'], ['hosp', '병원명'], ['dept', '주 진료과명'], ['sub', '세부 진료과명'], ['work', '직종'],
       ['sms', 'SMS 수신'], ['mail', '이메일 수신'], ['sido', '근무처 시도', 'sido'], ['sgg', '시군구'], ['join', '가입일시', 'date'], ['login', '최종 로그인', 'date']],
  pv: [['usn', '회원 번호'], ['name', '이름', 'mask'], ['job', '직업'], ['work', '근무 형태'], ['hosp', '근무처'], ['route', '가입 경로'],
       ['mail', '마케팅 수신동의 (이메일)'], ['sms', '마케팅 수신동의 (SMS)'], ['join', '가입일', 'date'], ['login', '최종 로그인 시간', 'date']]
};
function mlMask_(s) {
  s = String(s || '').trim(); var a = Array.from ? Array.from(s) : s.split('');
  if (a.length <= 1) return a.length ? '*' : '';
  if (a.length === 2) return a[0] + '*';
  return a[0] + new Array(a.length - 1).join('*') + a[a.length - 1];
}
function mlDate_(s) {
  s = String(s || '').trim(); if (!s) return '';
  var m = s.match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
  return m ? m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2) : '';
}
function memberList_(req) {
  var svc = req.svc === 'pv' ? 'pv' : 'dv';
  mxVerify_(req.ticket, svc, null, 'list');
  var c = cfg_(svc), sh = memberSheet_(c), lc = sh.getLastColumn(), total = Math.max(0, sh.getLastRow() - 1);
  var head = sh.getRange(1, 1, 1, lc).getDisplayValues()[0].map(function (h) { return String(h || '').trim(); });
  var cols = ML_COLS[svc], idx = cols.map(function (x) { return head.indexOf(x[1]); });
  var missing = cols.filter(function (x, i) { return idx[i] < 0; }).map(function (x) { return x[1]; });
  var off = Math.max(0, parseInt(req.offset, 10) || 0), n = Math.min(ML_CHUNK, total - off), rows = [];
  if (n > 0) {
    var v = sh.getRange(2 + off, 1, n, lc).getDisplayValues();
    for (var r = 0; r < v.length; r++) {
      var x = v[r], o = new Array(cols.length), any = false;
      for (var k = 0; k < cols.length; k++) {
        var val = idx[k] < 0 ? '' : String(x[idx[k]] || '').trim(), f = cols[k][2];
        if (f === 'mask') val = mlMask_(val); else if (f === 'date') val = mlDate_(val); else if (f === 'sido' && val === '세종시') val = '세종';
        o[k] = val; if (val !== '' && k !== 1) any = true;
      }
      if (any) rows.push(o);
    }
  }
  var next = off + Math.max(0, n);
  return { svc: svc, sheet: c.sheet, keys: cols.map(function (x) { return x[0]; }), heads: cols.map(function (x) { return x[1]; }), missing: missing,
           total: total, offset: off, next: next, done: next >= total, asOf: Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd'), rows: rows };
}

function menuMemberExportKey() {
  var ui = SpreadsheetApp.getUi(), props = PropertiesService.getScriptProperties();
  if (props.getProperty('MEMBER_EXPORT_KEY')) {
    var a = ui.alert('회원 추출 키', '이미 키가 있습니다. 새로 만들면 Nhost의 MEMBER_EXPORT_KEY도 새 값으로 바꿔야 추출이 다시 됩니다. 새로 만들까요?', ui.ButtonSet.YES_NO);
    if (a !== ui.Button.YES) return;
  }
  var key = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  props.setProperty('MEMBER_EXPORT_KEY', key);
  var html = HtmlService.createHtmlOutput(
    '<div style="font:13px sans-serif">아래 값을 복사해 <b>Nhost → Settings → Environment Variables</b>에 이름 <b>MEMBER_EXPORT_KEY</b>로 저장해 주세요.<br>이 창을 닫으면 다시 볼 수 없습니다 (새로 만들기만 가능). 다른 곳에 붙여 넣거나 공유하지 마세요.' +
    '<textarea readonly style="width:100%;height:60px;margin-top:10px;font:13px monospace" onclick="this.select()">' + key + '</textarea></div>').setWidth(460).setHeight(190);
  ui.showModalDialog(html, '회원 추출 키 (MEMBER_EXPORT_KEY)');
}

function menuCheckMemberFields() {
  var f = memberFields_();
  Logger.log('닥터빌 ' + f.dv.rows + '행 · ' + f.dv.fields.join(', '));
  Logger.log('팜빌 ' + f.pv.rows + '행 · ' + f.pv.fields.join(', '));
  Logger.log('추출 키 ' + (PropertiesService.getScriptProperties().getProperty('MEMBER_EXPORT_KEY') ? '설정됨' : '없음'));
  return f;
}
