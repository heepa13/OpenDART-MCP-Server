import { timeLeft } from "@/lib/opendart/client";
import type { Row } from "@/lib/opendart/render";
import { daysBefore, today } from "@/lib/opendart/reports";

/**
 * 금융위원회_주식시세정보(https://www.data.go.kr/data/15094808/openapi.do)의 주식시세.
 * 2026-12-31에 그 페이지에서 확인한 것: 주소에 _V3 가 붙음, 2020-01-02 거래분부터 있음, 수정주가 아님, 정규장 종가,
 * 기준일의 다음 영업일 오후 1시 이후 갱신, endBasDt 는 그날을 뺀 앞날까지, 개발계정 하루 10,000건.
 */
const URL_BASE = "https://apis.data.go.kr/1160100/GetStockSecuritiesInfoService_V3/getStockPriceInfo_V3";
export const FIRST_DAY = "20200102";
export const KEY_NAME = "DATA_GO_KR_KEY";
/** 휴장이 가장 긴 명절 연휴보다 넉넉하게 거슬러 찾는다. */
const LOOK_BACK_DAYS = 20;
const ATTEMPT_MS = 9_000;
const RESERVE_MS = 2_000;
const PAGE_ROWS = 1_000;

export interface Price {
  code: string; name: string; market: string;
  /** 기준일 YYYYMMDD */
  day: string;
  close: number; change: number; rate: number; volume: number; shares: number; cap: number;
}

export class StockPriceError extends Error {
  /** retry 는 잠시 뒤 다시 물으면 될 수 있는 오류 */
  constructor(message: string, readonly retry = false) {
    super(`[주식시세정보] ${message}`);
    this.name = "StockPriceError";
  }
}

/** 공공데이터포털은 같은 키를 그대로와 주소용(%2B)으로 두 가지로 보여 준다. 어느 쪽을 넣어도 되게 한다. */
export function stockKey(): string | undefined {
  const key = process.env[KEY_NAME]?.trim();
  if (!key?.includes("%")) return key || undefined;
  try { return decodeURIComponent(key); } catch { return key; }
}

const NO_KEY = `주가를 조회할 인증키가 서버에 없습니다. 서버를 띄운 곳(Netlify, Vercel)의 환경변수 ${KEY_NAME} 에 공공데이터포털 인증키를 넣고 다시 배포해야 합니다. 인증키를 대화에 적지 마세요.`;

/** 포털이 자료 대신 보낸 답. 옛 게이트웨이는 XML 코드로, 새 게이트웨이는 영어 한 줄로 까닭을 적는다. */
function refusal(status: number, body: string): StockPriceError {
  const code = body.match(/<returnReasonCode>\s*(\d+)/)?.[1];
  const has = (...codes: string[]) => (code !== undefined && codes.includes(code));
  if (has("22") || /quota exceeded|LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS/i.test(body)) return new StockPriceError("오늘 조회할 수 있는 건수를 넘었습니다. 내일 다시 조회하세요.");
  if (has("23") || status === 429) return new StockPriceError("조회가 짧은 시간에 몰렸습니다. 잠시 뒤 다시 조회하세요.", true);
  if (has("31") || /DEADLINE_HAS_EXPIRED/i.test(body)) return new StockPriceError("인증키의 활용기간이 끝났습니다. 공공데이터포털 마이페이지에서 연장하세요.");
  if (has("29") || /BLACKLIST_IP/i.test(body)) return new StockPriceError("공공데이터포털이 이 서버의 접속을 막았습니다(차단된 IP).");
  if (has("30") || status === 401 || /SERVICE_KEY_IS_N/i.test(body)) return new StockPriceError(`공공데이터포털이 인증키를 알아보지 못했습니다. 환경변수 ${KEY_NAME} 의 값을 확인하세요. 방금 활용신청을 했다면 키가 등록될 때까지 기다렸다가 다시 조회하세요.`);
  if (has("20") || status === 403) return new StockPriceError("이 인증키로는 주식시세정보를 볼 수 없습니다. 공공데이터포털에서 '금융위원회_주식시세정보' 활용신청이 승인됐는지 확인하세요.");
  return new StockPriceError(`공공데이터포털이 자료 대신 오류를 보냈습니다(HTTP ${status}${code ? `, 코드 ${code}` : ""}). 잠시 뒤 다시 조회하세요.`, true);
}

async function once(params: Record<string, string>, key: string): Promise<{ rows: Row[]; total: number }> {
  const url = new URL(URL_BASE);
  for (const [k, v] of Object.entries({ serviceKey: key, resultType: "json", ...params })) url.searchParams.set(k, v);
  let status: number, text: string;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(Math.max(1_000, Math.min(ATTEMPT_MS, timeLeft() - RESERVE_MS))) });
    status = response.status;
    text = await response.text();
  } catch (e) {
    // 오류 내용에 인증키가 든 주소가 섞일 수 있어 그대로 옮기지 않는다.
    throw new StockPriceError(e instanceof DOMException ? "공공데이터포털의 응답이 늦어 조회를 멈췄습니다. 잠시 뒤 다시 조회하세요." : "공공데이터포털에 연결하지 못했습니다. 잠시 뒤 다시 조회하세요.", true);
  }
  let data: any;
  try { data = JSON.parse(text); } catch { throw refusal(status, text); }
  const { header, body } = data?.response ?? data ?? {};
  if (!header || !body) throw refusal(status, text);
  if (!/^0+$/.test(String(header.resultCode))) throw refusal(status, `<returnReasonCode>${header.resultCode}</returnReasonCode>${header.resultMsg ?? ""}`);
  const item = body.items?.item ?? [];
  return { rows: Array.isArray(item) ? item : [item], total: Number(body.totalCount ?? 0) };
}

async function ask(params: Record<string, string>): Promise<Row[]> {
  const key = stockKey();
  if (!key) throw new StockPriceError(NO_KEY);
  for (let attempt = 1; ; attempt++) {
    try {
      const { rows, total } = await once({ numOfRows: String(PAGE_ROWS), pageNo: "1", ...params }, key);
      // 일부만 받은 것을 전부로 알고 답하면 안 된다.
      if (!params.numOfRows && total > rows.length) throw new StockPriceError(`자료 ${total}건 가운데 ${rows.length}건만 받았습니다. 기간을 줄여 다시 조회하세요.`);
      return rows;
    } catch (e) {
      if (!(e instanceof StockPriceError && e.retry) || attempt >= 2 || timeLeft() < ATTEMPT_MS) throw e;
      await new Promise((done) => setTimeout(done, 700));
    }
  }
}

const num = (v: unknown) => (String(v ?? "").trim() === "" ? NaN : Number(String(v).replace(/,/g, "")));
const codeOf = (v: unknown) => String(v ?? "").trim().toUpperCase().replace(/^A(?=.{6}$)/, "");

const priceOf = (r: Row): Price => ({
  code: codeOf(r.srtnCd), name: String(r.itmsNm ?? "").trim(), market: String(r.mrktCtg ?? "").trim(), day: String(r.basDt),
  close: num(r.clpr), change: num(r.vs), rate: num(r.fltRt), volume: num(r.trqu), shares: num(r.lstgStCnt), cap: num(r.mrktTotAmt),
});

/** 한 종목의 from 부터 to 까지(두 날 모두 포함) 시세. 최근 날짜가 앞에 온다. */
export async function pricesBetween(code: string, from: string, to: string): Promise<Price[]> {
  // 단축코드를 'A005930' 으로 주는 때가 있어 포함 조건으로 묻고, 돌아온 것에서 똑같은 종목만 남긴다.
  const rows = await ask({ likeSrtnCd: code, beginBasDt: from, endBasDt: daysBefore(to, -1) });
  return rows.map(priceOf).filter((p) => p.code === code && p.day >= from && p.day <= to).sort((a, b) => b.day.localeCompare(a.day));
}

/** day 에 거래된 시세, 없으면 그 앞의 가장 가까운 거래일 시세 */
export async function priceOn(code: string, day: string): Promise<Price | undefined> {
  const from = daysBefore(day, LOOK_BACK_DAYS);
  return (await pricesBetween(code, from < FIRST_DAY ? FIRST_DAY : from, day))[0];
}

/** 그날 시장에 올라온 시세가 하나라도 있는지 */
const marketHas = async (day: string) => (await ask({ basDt: day, numOfRows: "1" })).length > 0;

const WEEK = "일월화수목금토";
export const weekday = (day: string) => WEEK[new Date(Date.UTC(+day.slice(0, 4), +day.slice(4, 6) - 1, +day.slice(6))).getUTCDay()];
const isWeekend = (day: string) => "토일".includes(weekday(day));

/** 기준일의 다음 평일 오후 1시(한국 시각)가 지났는지. 공휴일이 끼면 실제 공개는 더 늦다. */
export function maybeUnpublished(day: string, now = Date.now()): boolean {
  let next = day;
  do next = daysBefore(next, -1); while (isWeekend(next));
  return now < Date.parse(`${next.slice(0, 4)}-${next.slice(4, 6)}-${next.slice(6)}T13:00:00+09:00`);
}

/** 그날 시세가 없는 까닭. 확인한 것과 짐작을 갈라 적는다. */
export async function whyMissing(day: string): Promise<string> {
  if (isWeekend(day)) return `${weekday(day)}요일이라 거래가 없는 날입니다`;
  if (await marketHas(day)) return "시장은 열렸지만 이 종목의 시세가 없습니다. 상장 전이거나 상장폐지된 뒤일 수 있습니다";
  if (maybeUnpublished(day)) return "아직 자료가 올라오지 않았습니다. 다음 영업일 오후 1시 이후에 올라옵니다. 휴장일이었을 수도 있습니다";
  // 공휴일이 이어지면 다음 평일이 지나도 자료가 없다.
  return daysBefore(today(), 7) <= day
    ? "시장 전체의 시세가 없습니다. 휴장일이거나 자료가 아직 올라오지 않은 것입니다"
    : "시장 전체의 시세가 없어 휴장일로 보입니다";
}
