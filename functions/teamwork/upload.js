// 팀워크 업무보고 서버 함수 · Nhost Functions
// POST https://<subdomain>.functions.<region>.nhost.run/v1/teamwork/upload
// 인수인계서 첨부 파일을 doctorville123 드라이브 「팀워크」 폴더에 올리기 위한 업로드 티켓 발급·확인
import handler from './_lib/upload.js';
export default handler;
