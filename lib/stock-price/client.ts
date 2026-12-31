import { askPortal, PortalError, type Dataset } from "@/lib/data-go-kr/client";
import type { Row } from "@/lib/opendart/render";
import { daysBefore, today } from "@/lib/opendart/reports";

/**
 * 금융위원회_주식시세정보(https://www.data.go.kr/data/15094808/openapi.do)의 주식시세.
 * 2026-12-31에 그 페이지에서 확인한 것: 주소에 _V3 가 붙음, 2020-01-02 거래분부터 있음, 수정주가 아님, 정규장 종가,
 * 기준일의 다음 영업일 오후 1시 이후 갱신, endBasDt 는 그날을 뺀 앞날까지, 개발계정 하루 10,000건.
 */
const STOCK: Dataset = {
  name: "금융위원회_주식시세정보",
  label: "주식시세정보",
  page: "https://www.data.go.kr/data/15094808/openapi.do",
  url: "https://apis.data.go.kr/1160100/GetStockSecuritiesInfoService_V3/getStockPriceInfo_V3",
  formatParam: "resultType",
};
export const FIRST_DAY = "20200102";
/** 휴장이 가장 긴 명절 연휴보다 넉넉하게 거슬러 찾는다. */
const LOOK_BACK_DAYS = 20;
const PAGE_ROWS = 1_000;

export interface Price {
  code: string; name: string; market: string;
  /** 기준일 YYYYMMDD */
  day: string;
  close: number; change: number; rate: number; volume: number; shares: number; cap: number;
}

async function ask(params: Record<string, string>): Promise<Row[]> {
  const { rows, total } = await askPortal(STOCK, { numOfRows: String(PAGE_ROWS), pageNo: "1", ...params });
  // 일부만 받은 것을 전부로 알고 답하면 안 된다.
  if (!params.numOfRows && total > rows.length) throw new PortalError(STOCK, `자료 ${total}건 가운데 ${rows.length}건만 받았습니다. 기간을 줄여 다시 조회하세요.`);
  return rows;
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
