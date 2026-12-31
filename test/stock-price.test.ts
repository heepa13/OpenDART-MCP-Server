/** 국내 주가: 금융위원회_주식시세정보(공공데이터포털)를 흉내 내어 시험한다. 숫자는 지어낸 것이다. */
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { portalKey } from "@/lib/data-go-kr/client";
import { maybeUnpublished } from "@/lib/stock-price/client";
import { loadTools, row } from "./helpers";

const KEY = "secret+key/for==test";
const call = (args: object) => loadTools("grouped").get("opendart_stock_price")!.call(args as Record<string, unknown>);

interface Fake { basDt: string; srtnCd: string; itmsNm: string; mrktCtg?: string; clpr: number; lstgStCnt?: number; mrktTotAmt?: number; trqu?: number }
const item = ({ lstgStCnt = 1_000, trqu = 10, mrktCtg = "KOSPI", ...f }: Fake) => ({ mrktCtg, vs: "-100", fltRt: "-.5", mkp: "1", hipr: "1", lopr: "1", trPrc: "1", isinCd: "KR", ...f, clpr: String(f.clpr), trqu: String(trqu), lstgStCnt: String(lstgStCnt), mrktTotAmt: String(f.mrktTotAmt ?? f.clpr * lstgStCnt) });
const envelope = (list: object[]) => ({ response: { header: { resultCode: "00", resultMsg: "NORMAL SERVICE." }, body: { numOfRows: 1000, pageNo: 1, totalCount: list.length, items: list.length ? { item: list } : "" } } });

let asked: URL[] = [];
/** 명세대로 거른다. endBasDt 는 그날을 빼고, likeSrtnCd 는 포함하는 것을 모두 준다. */
function portal(rows: Fake[], answer?: (url: URL) => Response | undefined) {
  asked = [];
  globalThis.fetch = (async (input: string | URL) => {
    const url = new URL(String(input));
    assert.equal(url.host, "apis.data.go.kr", "금감원에는 묻지 않는다");
    asked.push(url);
    const given = answer?.(url);
    if (given) return given;
    const q = Object.fromEntries(url.searchParams);
    return Response.json(envelope(rows.filter((r) => (!q.basDt || r.basDt === q.basDt) && (!q.beginBasDt || r.basDt >= q.beginBasDt) && (!q.endBasDt || r.basDt < q.endBasDt) && (!q.likeSrtnCd || r.srtnCd.includes(q.likeSrtnCd))).map(item)));
  }) as typeof fetch;
}
const samsung = (basDt: string, clpr: number, extra: Partial<Fake> = {}): Fake => ({ basDt, srtnCd: "005930", itmsNm: "삼성전자", clpr, ...extra });
const before = globalThis.fetch;
beforeEach(() => { process.env.DATA_GO_KR_KEY = KEY; });
afterEach(() => { delete process.env.DATA_GO_KR_KEY; globalThis.fetch = before; });

test("기준일의 종가, 상장주식수, 시가총액을 출처와 함께 준다", async () => {
  portal([samsung("20261030", 100_000, { lstgStCnt: 5_919_637_922 }), samsung("20261029", 90_000)]);
  const { text, isError } = await call({ company: "삼성전자", date: "2026-10-30" });
  assert.equal(isError, false, text);
  const r = row(text, "삼성전자", "005930")!;
  assert.equal(r["기준일"], "2026-10-30");
  assert.equal(r["종가(원)"], "100,000");
  assert.equal(r["상장주식수(주)"], "5,919,637,922");
  assert.equal(r["시가총액(원)"], "591,963,792,200,000");
  assert.equal(r["등락률(%)"], "-0.5");
  assert.match(text, /금융위원회_주식시세정보/);
  assert.ok(!/시세가 없습니다/.test(text));
  assert.equal(asked[0].pathname, "/1160100/GetStockSecuritiesInfoService_V3/getStockPriceInfo_V3");
  assert.equal(asked[0].searchParams.get("serviceKey"), KEY);
  assert.equal(asked[0].searchParams.get("endBasDt"), "20261031", "끝나는 날이 빠지지 않게 하루 뒤를 넣는다");
});

test("휴장일을 물으면 앞의 거래일 값을 주되 그렇다고 밝힌다", async () => {
  portal([samsung("20261030", 100_000)]);
  const weekend = (await call({ company: "005930", date: "20261101" })).text;
  assert.match(weekend, /2026-11-01\(일\) 시세가 없습니다.*일요일이라.*2026-10-30\(금\)/);
  assert.equal(row(weekend, "삼성전자")!["기준일"], "2026-10-30");
  portal([samsung("20261002", 100_000)]);
  assert.match((await call({ company: "005930", date: "2026-10-05" })).text, /시장 전체의 시세가 없어 휴장일로/);
});

test("시장은 열렸는데 그 종목만 없으면 휴장일이라고 하지 않는다", async () => {
  portal([samsung("20261030", 100_000)]);
  const { text } = await call({ company: "247540", date: "2026-10-30" });
  assert.match(text, /시장은 열렸지만/);
  assert.match(text, /247540/);
  assert.ok(!text.includes("| 종목 |"));
});

test("아직 올라오지 않은 날은 휴장일과 가른다", () => {
  const at = (s: string) => Date.parse(`${s}+09:00`);
  assert.equal(maybeUnpublished("20261229", at("2026-12-30T12:59:00")), true);
  assert.equal(maybeUnpublished("20261229", at("2026-12-30T13:01:00")), false);
  assert.equal(maybeUnpublished("20261030", at("2026-11-02T10:00:00")), true, "금요일 자료는 월요일에 올라온다");
  assert.equal(maybeUnpublished("20261030", at("2026-11-02T14:00:00")), false);
});

test("여러 종목을 한 표로 비교하고, 코드가 비슷한 다른 종목은 넣지 않는다", async () => {
  portal([samsung("20261030", 100), { basDt: "20261030", srtnCd: "A005935", itmsNm: "삼성전자우", clpr: 80 }, { basDt: "20261030", srtnCd: "247540", itmsNm: "에코프로비엠", mrktCtg: "KOSDAQ", clpr: 50 }, { basDt: "20261030", srtnCd: "1005930", itmsNm: "다른것", clpr: 7 }]);
  const { text } = await call({ company: "삼성전자, 005935, 에코프로비엠", date: "2026-10-30" });
  assert.equal(row(text, "삼성전자우", "005935")!["종가(원)"], "80");
  assert.equal(row(text, "에코프로비엠", "247540")!["시장"], "KOSDAQ");
  assert.equal(row(text, "삼성전자")!["종가(원)"], "100");
  assert.ok(!text.includes("다른것"));
});

test("기간을 넣으면 날짜별 종가와 산술평균을 준다", async () => {
  portal([samsung("20261028", 100), samsung("20261029", 110), samsung("20261030", 121)]);
  const { text } = await call({ company: "삼성전자", from: "2026-10-28", date: "2026-10-30" });
  assert.match(text, /거래일 3일.*산술평균 110\.33원/);
  assert.ok(text.indexOf("| 2026-10-30") < text.indexOf("| 2026-10-28"));
  portal([samsung("20261029", 1_000), samsung("20261030", 100, { lstgStCnt: 10_000 })]);
  assert.match((await call({ company: "삼성전자", from: "2026-10-28", date: "2026-10-30" })).text, /상장주식수가 바뀌었습니다/);
});

test("거래량이 0이거나 시가총액이 계산과 다르면 알린다", async () => {
  portal([samsung("20261030", 100, { trqu: 0, mrktTotAmt: 5 })]);
  const { text } = await call({ company: "005930", date: "2026-10-30" });
  assert.match(text, /거래량이 0/);
  assert.match(text, /시가총액과 다릅니다/);
});

test("볼 수 없는 날짜와 비상장사는 묻지 않고 알린다", async () => {
  portal([]);
  for (const [args, why] of [
    [{ company: "삼성전자", date: "2019-12-30" }, /2020-01-02/],
    [{ company: "삼성전자", date: "2099-01-02" }, /오지 않은/],
    [{ company: "삼성전자", date: "2026-02-30" }, /없는 날짜/],
    [{ company: "삼성전자", date: "2026-13-01" }, /없는 날짜/],
    [{ company: "삼성전자", from: "2024-01-02", date: "2026-10-30" }, /1년/],
  ] as const) {
    const { text, isError } = await call(args);
    assert.equal(isError, true);
    assert.match(text, why);
  }
  assert.equal(asked.length, 0);
});

test("인증키가 없으면 넣는 곳을 알려 주고 묻지 않는다", async () => {
  delete process.env.DATA_GO_KR_KEY;
  portal([]);
  const { text, isError } = await call({ company: "삼성전자" });
  assert.equal(isError, true);
  assert.match(text, /DATA_GO_KR_KEY/);
  assert.match(text, /대화에 적지 마세요/);
  assert.equal(asked.length, 0);
});

test("주소용으로 바뀐 인증키를 넣어도 두 번 바꾸지 않는다", () => {
  process.env.DATA_GO_KR_KEY = ` ${encodeURIComponent(KEY)} `;
  assert.equal(portalKey(), KEY);
});

test("포털이 거절한 까닭을 풀어 주고, 인증키는 보여 주지 않는다", async () => {
  const xml = (code: string) => new Response(`<OpenAPI_ServiceResponse><cmmMsgHeader><errMsg>SERVICE ERROR</errMsg><returnReasonCode>${code}</returnReasonCode></cmmMsgHeader></OpenAPI_ServiceResponse>`);
  for (const [answer, why] of [
    [() => xml("30"), /알아보지 못했습니다/],
    [() => new Response("Unauthorized", { status: 401 }), /알아보지 못했습니다/],
    [() => new Response("Forbidden", { status: 403 }), /활용신청/],
    [() => xml("22"), /건수를 넘었습니다/],
    [() => new Response("API token quota exceeded", { status: 429 }), /건수를 넘었습니다/],
    [() => xml("31"), /활용기간/],
    [() => new Response("<html>점검</html>", { status: 500 }), /HTTP 500/],
    [() => { throw new TypeError(`fetch failed ${KEY}`); }, /연결하지 못했습니다/],
  ] as [() => Response, RegExp][]) {
    portal([], answer);
    const { text, isError } = await call({ company: "005930", date: "2026-10-30" });
    assert.equal(isError, true);
    assert.match(text, why);
    assert.ok(!text.includes(KEY) && !text.includes(encodeURIComponent(KEY)), text);
  }
});

test("일부만 받았으면 전부인 것처럼 답하지 않는다", async () => {
  portal([], () => Response.json({ response: { header: { resultCode: "00" }, body: { totalCount: 2000, items: { item: [item(samsung("20261030", 1))] } } } }));
  assert.match((await call({ company: "005930", date: "2026-10-30" })).text, /2000건 가운데 1건만/);
});
