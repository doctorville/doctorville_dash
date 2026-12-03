// 통합 포털 — 팜빌 활성화 PM 자동 로그인 · Nhost Functions
// POST https://<subdomain>.functions.<region>.nhost.run/v1/portal/handoff-pharm   (Authorization: Bearer <포털 토큰>)
// 팜빌 PM(별도 Supabase)에 등록된 사용 중 계정에게만 1회용 로그인 토큰을 만들어 주소(#portal_th=…)로 돌려줍니다.
// 토큰은 주소의 # 뒤에만 실려 서버 로그에 남지 않고, 앱이 읽자마자 지웁니다.
import { applyCors } from '../teamwork/_lib/http.js';
import { callerEmail, membership, pharmConfigured, pharmLoginHash } from './_lib/portal.js';

const APP_URL = process.env.PHARM_APP_URL || 'https://doctorville.github.io/pharmville-pm/';

export default async (req, res) => {
  if (applyCors(req, res)) return;
  const out = (body, status = 200) => res.status(status).json(body);
  try {
    if (!pharmConfigured()) return out({ ok: false, message: '팜빌 PM 연결 설정(PHARM_SUPABASE_SERVICE_ROLE)이 아직 없습니다.' }, 503);
    const email = await callerEmail(req);
    const m = await membership(email);
    if (!m.services.pharm) return out({ ok: false, message: '팜빌 PM에 등록된 사용 중 계정이 아닙니다.' }, 403);
    const hash = await pharmLoginHash(email);
    return out({ ok: true, url: APP_URL + '#portal_th=' + encodeURIComponent(hash) });
  } catch (e) {
    const status = e.status || 500;
    if (status >= 500) console.error('[portal] handoff-pharm', e);
    return out({ ok: false, message: status === 401 ? '로그인이 필요합니다.' : '팜빌 PM 자동 로그인 링크를 만들지 못했습니다.' }, status);
  }
};
