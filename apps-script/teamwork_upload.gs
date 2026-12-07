/**
 * 팀워크 인수인계서 — 첨부 파일 업로드 웹 앱 (단독 Apps Script 프로젝트)
 *
 * 소유·실행 계정: doctorville123@gmail.com
 * 저장 위치: 내 드라이브 / 팀워크 /  (파일 이름: 인수인계_{YYYYMMDD}_{작성자}_{원본 파일명})
 *
 * 흐름: 팀워크 화면(doctorville.github.io/monthly) → Nhost 함수 teamwork/upload 'ticket' 으로 15분짜리 업로드 티켓 발급
 *       → 이 웹 앱에 파일 1개씩 전송 → 'verify' 로 티켓 확인 → 「팀워크」 폴더에 저장 → 파일 정보(id·주소) 반환
 *
 * 배포: 새 Apps Script 프로젝트(doctorville123 계정)에 이 파일만 붙여넣기
 *       → 편집기에서 twSetup 한 번 실행(드라이브 권한 승인 + 「팀워크」 폴더 확인)
 *       → 배포 → 새 배포 → 유형: 웹 앱 / 실행 사용자: 나 / 액세스 권한: 모든 사용자
 *       → 발급된 /exec 주소를 팀워크 저장소 handover.mjs 의 UPLOAD_URL 에 넣음
 * 파일은 기본 비공개입니다. 팀원이 열어 보려면 「팀워크」 폴더를 팀원 계정과 공유해 두세요.
 */
var TW_FN_URL = 'https://ofujfkotwuqgiqiiygpq.functions.ap-southeast-1.nhost.run/v1/teamwork/upload';
var TW_FOLDER = '팀워크';
var TW_MAX_BYTES = 20 * 1024 * 1024;
var TW_BLOCKED = /\.(exe|bat|cmd|com|msi|scr|ps1|vbs|js|jar|sh|app|dll)$/i;

function doGet() {
  return twJson_({ ok: true, service: 'teamwork-upload' });
}

function doPost(e) {
  try {
    var b = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var name = String(b.name || 'file').replace(/[\\\/:*?"<>|\u0000-\u001f]/g, '_').trim().slice(0, 150) || 'file';
    var mime = String(b.mime || 'application/octet-stream').slice(0, 120);
    if (TW_BLOCKED.test(name)) return twJson_({ ok: false, error: '실행 파일은 첨부할 수 없습니다: ' + name });
    var bytes = Utilities.base64Decode(String(b.b64 || ''));
    if (!bytes.length) return twJson_({ ok: false, error: '빈 파일입니다: ' + name });
    if (bytes.length > TW_MAX_BYTES) return twJson_({ ok: false, error: '파일당 20MB 이하만 첨부할 수 있습니다: ' + name });

    var chk = twCall_({ action: 'verify', ticket: String(b.ticket || '') });
    if (!chk.ok) return twJson_(chk);

    var lock = LockService.getScriptLock();
    lock.waitLock(20000);
    var folder;
    try { folder = twFolder_(); } finally { lock.releaseLock(); }

    var day = Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyyMMdd');
    var who = String(chk.name || '팀원').replace(/[\\\/:*?"<>|]/g, '_').slice(0, 30);
    var file = folder.createFile(Utilities.newBlob(bytes, mime, '인수인계_' + day + '_' + who + '_' + name));
    file.setDescription('팀워크 인수인계서 첨부 · 작성자 ' + who + ' (' + chk.uid + ')');
    return twJson_({ ok: true, file: { id: file.getId(), name: name, size: bytes.length, mime: mime, url: file.getUrl() } });
  } catch (err) {
    return twJson_({ ok: false, error: '업로드 오류: ' + (err && err.message || err) });
  }
}

function twFolder_() {
  var it = DriveApp.getRootFolder().getFoldersByName(TW_FOLDER);
  return it.hasNext() ? it.next() : DriveApp.getRootFolder().createFolder(TW_FOLDER);
}

function twCall_(body) {
  var r = UrlFetchApp.fetch(TW_FN_URL, {
    method: 'post', contentType: 'application/json', payload: JSON.stringify(body),
    headers: { Origin: 'https://doctorville.github.io' }, muteHttpExceptions: true
  });
  try { return JSON.parse(r.getContentText()); } catch (e) { return { ok: false, error: '서버 응답 오류 (' + r.getResponseCode() + ')' }; }
}

function twJson_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/** 편집기에서 한 번 실행하면 드라이브·외부 요청 권한 승인 + 「팀워크」 폴더 확인(없으면 생성) */
function twSetup() {
  var folder = twFolder_();
  var r = UrlFetchApp.fetch(TW_FN_URL, { method: 'post', contentType: 'application/json', payload: '{"action":"verify","ticket":"x"}', muteHttpExceptions: true });
  Logger.log('폴더: ' + folder.getUrl());
  Logger.log('서버 확인(403이면 정상): ' + r.getResponseCode() + ' ' + r.getContentText());
}
