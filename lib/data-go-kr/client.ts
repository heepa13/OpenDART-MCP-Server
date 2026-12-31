import { timeLeft } from "@/lib/opendart/client";
import type { Row } from "@/lib/opendart/render";

/** 공공데이터포털(data.go.kr) 조회. 인증키는 계정마다 하나이고, 자료마다 활용신청을 따로 해야 그 키로 볼 수 있다. */
export const KEY_NAME = "DATA_GO_KR_KEY";
const ATTEMPT_MS = 9_000;
const RESERVE_MS = 2_000;

export interface Dataset {
  /** 포털에 적힌 자료 이름 */
  name: string;
  /** 오류 앞에 붙일 짧은 이름 */
  label: string;
  /** 활용신청 화면 */
  page: string;
  url: string;
  /** JSON 으로 달라고 할 때 쓰는 인자 이름. 기관마다 다르다. */
  formatParam: "resultType" | "type";
}

export class PortalError extends Error {
  /** retry 는 잠시 뒤 다시 물으면 될 수 있는 오류 */
  constructor(dataset: Dataset, message: string, readonly retry = false) {
    super(`[${dataset.label}] ${message}`);
    this.name = "PortalError";
  }
}

/** 공공데이터포털은 같은 키를 그대로와 주소용(%2B)으로 두 가지로 보여 준다. 어느 쪽을 넣어도 되게 한다. */
export function portalKey(): string | undefined {
  const key = process.env[KEY_NAME]?.trim();
  if (!key?.includes("%")) return key || undefined;
  try { return decodeURIComponent(key); } catch { return key; }
}

/** 포털이 자료 대신 보낸 답. 옛 게이트웨이는 XML 코드로, 새 게이트웨이는 영어 한 줄로 까닭을 적는다. */
function refusal(dataset: Dataset, status: number, body: string): PortalError {
  const code = body.match(/<returnReasonCode>\s*(\d+)/)?.[1];
  const has = (...codes: string[]) => (code !== undefined && codes.includes(code));
  const error = (message: string, retry = false) => new PortalError(dataset, message, retry);
  if (has("22") || /quota exceeded|LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS/i.test(body)) return error("오늘 조회할 수 있는 건수를 넘었습니다. 내일 다시 조회하세요.");
  if (has("23") || status === 429) return error("조회가 짧은 시간에 몰렸습니다. 잠시 뒤 다시 조회하세요.", true);
  if (has("31") || /DEADLINE_HAS_EXPIRED/i.test(body)) return error("인증키의 활용기간이 끝났습니다. 공공데이터포털 마이페이지에서 연장하세요.");
  if (has("29") || /BLACKLIST_IP/i.test(body)) return error("공공데이터포털이 이 서버의 접속을 막았습니다(차단된 IP).");
  if (has("30") || status === 401 || /SERVICE_KEY_IS_N/i.test(body)) return error(`공공데이터포털이 인증키를 알아보지 못했습니다. '${dataset.name}' 활용신청(${dataset.page})을 했는지, 환경변수 ${KEY_NAME} 의 값이 맞는지 확인하세요. 방금 활용신청을 했다면 키가 등록될 때까지 기다렸다가 다시 조회하세요.`);
  if (has("20") || status === 403) return error(`이 인증키로는 아직 볼 수 없습니다. 공공데이터포털에서 '${dataset.name}' 활용신청(${dataset.page})이 승인됐는지 확인하세요. 방금 승인됐다면 잠시 기다렸다가 다시 조회하세요.`);
  return error(`공공데이터포털이 자료 대신 오류를 보냈습니다(HTTP ${status}${code ? `, 코드 ${code}` : ""}). 잠시 뒤 다시 조회하세요.`, true);
}

/** 자료가 든 모양은 기관마다 다르다: items.item 이 목록이거나 한 건이고, items 가 바로 목록이거나 그 안에 item 이 또 있기도 하다. */
function rowsOf(items: any): Row[] {
  const list = Array.isArray(items) ? items : items?.item ?? [];
  return (Array.isArray(list) ? list : [list]).map((r) => (r?.item && typeof r.item === "object" ? r.item : r)).filter((r) => r && typeof r === "object");
}

async function once(dataset: Dataset, params: Record<string, string>, key: string): Promise<{ rows: Row[]; total: number }> {
  const url = new URL(dataset.url);
  for (const [k, v] of Object.entries({ serviceKey: key, [dataset.formatParam]: "json", ...params })) url.searchParams.set(k, v);
  let status: number, text: string;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(Math.max(1_000, Math.min(ATTEMPT_MS, timeLeft() - RESERVE_MS))) });
    status = response.status;
    text = await response.text();
  } catch (e) {
    // 오류 내용에 인증키가 든 주소가 섞일 수 있어 그대로 옮기지 않는다.
    throw new PortalError(dataset, e instanceof DOMException ? "공공데이터포털의 응답이 늦어 조회를 멈췄습니다. 잠시 뒤 다시 조회하세요." : "공공데이터포털에 연결하지 못했습니다. 잠시 뒤 다시 조회하세요.", true);
  }
  let data: any;
  try { data = JSON.parse(text); } catch { throw refusal(dataset, status, text); }
  const { header, body } = data?.response ?? data ?? {};
  if (header && /^0*3$/.test(String(header.resultCode))) return { rows: [], total: 0 }; // 03 = 자료 없음
  if (header && !/^0+$/.test(String(header.resultCode))) throw refusal(dataset, status, `<returnReasonCode>${header.resultCode}</returnReasonCode>${header.resultMsg ?? ""}`);
  if (!header || !body) throw refusal(dataset, status, text);
  return { rows: rowsOf(body.items), total: Number(body.totalCount ?? 0) };
}

/** 한 쪽을 받는다. total 은 조건에 맞는 전체 건수다. */
export async function askPortal(dataset: Dataset, params: Record<string, string>): Promise<{ rows: Row[]; total: number }> {
  const key = portalKey();
  if (!key) throw new PortalError(dataset, `조회할 인증키가 서버에 없습니다. 서버를 띄운 곳(Netlify, Vercel)의 환경변수 ${KEY_NAME} 에 공공데이터포털 인증키를 넣고 다시 배포해야 합니다. 인증키를 대화에 적지 마세요.`);
  for (let attempt = 1; ; attempt++) {
    try {
      return await once(dataset, params, key);
    } catch (e) {
      if (!(e instanceof PortalError && e.retry) || attempt >= 2 || timeLeft() < ATTEMPT_MS) throw e;
      await new Promise((done) => setTimeout(done, 700));
    }
  }
}
