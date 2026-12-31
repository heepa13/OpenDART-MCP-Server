/** 국내 임상시험: 식약처 자료 두 가지(공공데이터포털)를 흉내 내어 시험한다. 회사와 시험은 지어낸 것이다. */
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { dayOf, mergeTrials, plain, spellings } from "@/lib/clinical-trials/client";
import { loadTools, row } from "./helpers";

const KEY = "secret+key/for==test";
const call = (args: object) => loadTools("grouped").get("opendart_clinical_trials")!.call(args as Record<string, unknown>);

const detail = (sn: string, extra: object = {}) => ({
  CLNC_TEST_SN: sn, CLST_APRV_DT: "2025-07-14 00:00:00", CLNC_TEST_TITLE: `시험 ${sn}`, CLINIC_STEP_NM: "1상", STATUS: "모집중", PRDT_NM: "가나-101", GNRL_CD_NM: "가나맙",
  ORGN_DEV_BSSH_NM: "(주)가나바이오", TRGT_DISS_CD_NM: "종양", TRGT_DISS_NM: "비소세포폐암", TESTEE_CNT_INFO: "70(9)", LAST_TRGTER_SLCTN_DT: "20260301", TEST_COMPLETION_DT: null, ...extra,
});
const basic = (sn: string, extra: object = {}) => ({ CLNC_TEST_SN: sn, APPLY_ENTP_NAME: "다라임상(주)", APPROVAL_TIME: "20250714", LAB_NAME: "마바병원", GOODS_NAME: "가나-101", CLINIC_EXAM_TITLE: `시험 ${sn}`, CLINIC_STEP_NAME: "1상", ...extra });

type Shape = (rows: object[]) => unknown;
const plainList: Shape = (rows) => rows;
let asked: URL[] = [];
interface Portal { detail?: object[]; basic?: object[]; answer?: (url: URL) => Response | undefined; shape?: Shape; cap?: number }
function portal({ detail: d = [], basic: b = [], answer, shape = plainList, cap = 100 }: Portal) {
  asked = [];
  globalThis.fetch = (async (input: string | URL) => {
    const url = new URL(String(input));
    assert.equal(url.host, "apis.data.go.kr", "금감원에는 묻지 않는다");
    asked.push(url);
    const given = answer?.(url);
    if (given) return given;
    const q = Object.fromEntries(url.searchParams);
    const has = (r: any, field: string, param: string) => !q[param] || String(r[field] ?? "").includes(q[param]);
    const found = url.pathname.includes("ClncExamPlanDtl")
      ? d.filter((r: any) => has(r, "ORGN_DEV_BSSH_NM", "orgn_dev_bssh_nm") && has(r, "PRDT_NM", "prdt_nm") && has(r, "GNRL_CD_NM", "gnrl_cd_nm") && (!q.clnc_test_sn || r.CLNC_TEST_SN === q.clnc_test_sn))
      : b.filter((r: any) => has(r, "CLINIC_EXAM_TITLE", "clinic_exam_title") && (!q.clnc_test_sn || r.CLNC_TEST_SN === q.clnc_test_sn));
    const size = Math.min(cap, Number(q.numOfRows)), at = (Number(q.pageNo) - 1) * size;
    return Response.json({ header: { resultCode: "00", resultMsg: "NORMAL SERVICE." }, body: { pageNo: q.pageNo, totalCount: found.length, numOfRows: size, items: shape(found.slice(at, at + size)) } });
  }) as typeof fetch;
}
const before = globalThis.fetch;
beforeEach(() => { process.env.DATA_GO_KR_KEY = KEY; });
afterEach(() => { delete process.env.DATA_GO_KR_KEY; globalThis.fetch = before; });

test("원개발사로 찾으면 단계, 상태, 질환을 최근 승인일부터 준다", async () => {
  portal({ detail: [detail("1", { CLST_APRV_DT: "2024-01-02" }), detail("2"), detail("3", { ORGN_DEV_BSSH_NM: "사아제약" })] });
  const { text, isError } = await call({ company: "(주)가나바이오" });
  assert.equal(isError, false, text);
  assert.match(text, /국내 임상시험 2건/);
  assert.ok(text.indexOf("| 2025-07-14") < text.indexOf("| 2024-01-02"));
  const r = row(text, "2025-07-14")!;
  assert.deepEqual([r["단계"], r["진행 상태"], r["대상질환"], r["시험대상자 수"], r["일련번호"]], ["1상", "모집중", "비소세포폐암", "70(9)", "2"]);
  assert.match(text, /식품의약품안전처_의약품 임상시험 계획 상세정보/);
  assert.equal(asked[0].searchParams.get("orgn_dev_bssh_nm"), "가나바이오", "(주)는 떼고 찾는다");
  assert.equal(asked[0].searchParams.get("type"), "json");
  assert.equal(asked[0].searchParams.get("serviceKey"), KEY);
});

test("자료가 어떤 모양으로 담겨 와도 읽는다", async () => {
  for (const shape of [plainList, (r) => ({ item: r }), (r) => ({ item: r[0] }), (r) => r.map((item) => ({ item }))] as Shape[]) {
    portal({ detail: [detail("1")], shape });
    assert.match((await call({ company: "가나바이오" })).text, /국내 임상시험 1건/);
  }
  portal({ answer: () => Response.json({ response: { header: { resultCode: "00" }, body: { totalCount: 1, items: { item: detail("1") } } } }) });
  assert.match((await call({ company: "가나바이오" })).text, /국내 임상시험 1건/);
});

test("제품은 제품명과 성분명에서 모두 찾고 같은 시험은 한 번만 센다", async () => {
  portal({ detail: [detail("1", { PRDT_NM: "가나맙주" }), detail("2", { PRDT_NM: "다른약", GNRL_CD_NM: "가나맙" }), detail("3", { PRDT_NM: "x", GNRL_CD_NM: "y" })] });
  const { text } = await call({ product: "가나맙" });
  assert.match(text, /국내 임상시험 2건/);
  assert.deepEqual(mergeTrials([detail("1"), detail("1", { PRDT_NM: "위약" })]).map((r) => r.PRDT_NM), ["가나-101 / 위약"]);
});

test("여러 쪽이면 모두 받고, 너무 많거나 덜 받으면 전부인 것처럼 답하지 않는다", async () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => detail(String(i + 1)));
  portal({ detail: many(250) });
  assert.match((await call({ company: "가나바이오" })).text, /국내 임상시험 250건/);
  assert.equal(asked.filter((u) => u.searchParams.get("orgn_dev_bssh_nm") === "가나바이오").length, 3);
  portal({ detail: many(45), cap: 10 });
  assert.match((await call({ company: "가나바이오" })).text, /국내 임상시험 45건/, "한 쪽 건수를 줄여 줘도 모두 받는다");
  portal({ detail: many(501) });
  const over = await call({ company: "가나바이오" });
  assert.ok(over.isError && /501건이라/.test(over.text), over.text);
  portal({ answer: () => Response.json({ header: { resultCode: "00" }, body: { totalCount: 3, items: [] } }) });
  assert.match((await call({ company: "가나바이오" })).text, /3건 가운데 0건만/);
});

test("승인일로 거르고, 제목은 질환에서도 찾는다", async () => {
  portal({ detail: [detail("1"), detail("2", { CLST_APRV_DT: "2020-01-01" }), detail("3", { TRGT_DISS_NM: "당뇨병" })] });
  const { text } = await call({ company: "가나바이오", title: "비소세포 폐암", from: "2025-01-01", to: "2025-12-31" });
  assert.match(text, /국내 임상시험 1건/);
  assert.equal(asked[0].searchParams.get("clst_aprv_start_dt"), "2025-01-01 00:00:00");
  assert.equal(asked[0].searchParams.get("clst_aprv_end_dt"), "2025-12-31 00:00:00");
});

test("제목만 넣으면 신청자가 나오는 자료에서 찾는다", async () => {
  portal({ basic: [basic("7", { CLINIC_EXAM_TITLE: "폐암 환자 대상" }), basic("8", { CLINIC_EXAM_TITLE: "폐암", APPROVAL_TIME: "20190101" })] });
  const { text } = await call({ title: "폐암", from: "2025-01-01" });
  assert.equal(row(text, "2025-07-14")!["신청자"], "다라임상(주)");
  assert.match(text, /국내 임상시험 1건/);
  assert.ok(asked.every((u) => u.pathname.endsWith("getMdcinClincTestInfoList02")));
});

test("일련번호로 두 자료를 합쳐 자세히 보여 준다", async () => {
  portal({ detail: [detail("9")], basic: [basic("9")] });
  const { text } = await call({ serial: "9" });
  assert.equal(row(text, "신청자")!["내용"], "다라임상(주)");
  assert.equal(row(text, "최종 시험대상자 선정일")!["내용"], "2026-03-01");
  assert.ok(!text.includes("실제 시험 완료일"), "빈 칸은 뺀다");
  portal({ basic: [basic("9")], answer: (u) => (u.pathname.includes("ClncExamPlanDtl") ? new Response("Forbidden", { status: 403 }) : undefined) });
  const half = await call({ serial: "9" });
  assert.equal(half.isError, false);
  assert.match(half.text, /일부 칸은 받지 못했습니다.*15090589/);
  assert.equal(row(half.text, "승인일")!["내용"], "2025-07-14");
});

test("없으면 없는 사실로 단정하지 않고 다시 찾는 방법을 준다", async () => {
  portal({});
  const { text, isError } = await call({ company: "없는회사" });
  assert.equal(isError, false);
  assert.match(text, /단정하지 말고/);
  assert.match(text, /영문/);
  portal({ answer: () => Response.json({ header: { resultCode: "03", resultMsg: "NODATA_ERROR" } }) });
  assert.match((await call({ company: "없는회사" })).text, /자료에 없습니다/);
});

test("활용신청을 하지 않았으면 신청할 곳을 알려 주고 인증키는 보여 주지 않는다", async () => {
  for (const answer of [() => new Response("Forbidden", { status: 403 }), () => new Response("<OpenAPI_ServiceResponse><cmmMsgHeader><returnReasonCode>30</returnReasonCode></cmmMsgHeader></OpenAPI_ServiceResponse>")]) {
    portal({ answer });
    const { text, isError } = await call({ company: "가나바이오" });
    assert.equal(isError, true);
    assert.match(text, /활용신청\(https:\/\/www\.data\.go\.kr\/data\/15090589\/openapi\.do\)/);
    assert.ok(!text.includes(KEY));
  }
});

test("잘못 넣은 조건은 묻지 않고 알린다", async () => {
  portal({});
  for (const [args, why] of [
    [{}, /하나는 넣어야/], [{ serial: "1", company: "가" }, /함께 넣을 수 없습니다/], [{ serial: "1,2,3,4,5,6" }, /5건까지/],
    [{ from: "2026-02-30" }, /없는 날짜/], [{ from: "2026-02-01", to: "2026-01-01" }, /늦습니다/], [{ company: "가,나,다,라,마,바" }, /5개까지/],
  ] as const) {
    const { text, isError } = await call(args);
    assert.equal(isError, true);
    assert.match(text, why);
  }
  assert.equal(asked.length, 0);
});

test("띄어쓰기, 하이픈, 대소문자가 달라도 찾고 앞부분만 같은 다른 이름은 섞지 않는다", async () => {
  const rows = [detail("1", { ORGN_DEV_BSSH_NM: "가나다 바이오(주)", PRDT_NM: "ALT-BB4", GNRL_CD_NM: "GI-101" }), detail("2", { ORGN_DEV_BSSH_NM: "가나다제약", PRDT_NM: "ALT-Q5", GNRL_CD_NM: "GI-1015" })];
  for (const args of [{ company: "가나다바이오" }, { company: "주식회사 가나다바이오", product: "altbb4" }, { company: "가나다 바이오", product: "ALTBB4" }, { product: "alt-bb4" }, { product: "ALTBB4" }, { product: "Alt BB4" }]) {
    portal({ detail: rows });
    const { text } = await call(args);
    assert.match(text, /국내 임상시험 1건/, JSON.stringify(args) + text);
    assert.match(text, /시험 1 /);
  }
  portal({ detail: rows });
  assert.match((await call({ product: "gi101" })).text, /국내 임상시험 2건/, "앞부분이 같은 코드는 원래 찾던 대로 함께 나온다");
  portal({ detail: [detail("3", { ORGN_DEV_BSSH_NM: "ABL Bio Inc." }), detail("4", { ORGN_DEV_BSSH_NM: "ABLATE" })] });
  assert.match((await call({ company: "abl bio" })).text, /국내 임상시험 1건/);
  portal({ basic: [basic("5", { CLINIC_EXAM_TITLE: "GI-102 병용" })] });
  assert.match((await call({ title: "gi102" })).text, /국내 임상시험 1건/);
  assert.equal(plain("㈜가나 바이오"), "가나바이오");
  assert.deepEqual(spellings("알테오젠"), ["알테오"]);
  assert.ok(spellings("SK바이오팜").includes("바이오팜"));
});

test("덧붙여 찾은 표기가 너무 많거나 실패해도 원래 결과는 주고, 확인하지 못했다고 적는다", async () => {
  const others = Array.from({ length: 301 }, (_, i) => detail(String(i + 10), { ORGN_DEV_BSSH_NM: "가나다제약" }));
  portal({ detail: [detail("1", { ORGN_DEV_BSSH_NM: "가나다바이오" }), ...others] });
  const { text, isError } = await call({ company: "가나다바이오" });
  assert.equal(isError, false);
  assert.match(text, /국내 임상시험 1건/);
  assert.match(text, /확인하지 못했습니다/);
  portal({ detail: [detail("1", { ORGN_DEV_BSSH_NM: "가나다바이오" })], answer: (u) => (u.searchParams.get("orgn_dev_bssh_nm") === "가나다" ? new Response("Forbidden", { status: 403 }) : undefined) });
  assert.match((await call({ company: "가나다바이오" })).text, /국내 임상시험 1건[\s\S]*확인하지 못했습니다/);
});

test("0건이면 임상이 없다는 뜻이 아니라고 적고 공시를 보라고 한다", async () => {
  portal({});
  const { text } = await call({ product: "GI-101" });
  assert.match(text, /국내 임상시험 0건/);
  assert.match(text, /임상시험이 없다는 뜻이 아닙니다/);
  assert.match(text, /opendart_search_disclosure/);
  assert.match(text, /변경승인이 반영되지 않은/);
});

test("날짜의 여러 모양을 읽는다", () => {
  assert.deepEqual(["2019-01-02 00:00:00", "20190102", "2019.01.02", "2019-01-02T00:00:00", "", null].map(dayOf), ["20190102", "20190102", "20190102", "20190102", "", ""]);
});
