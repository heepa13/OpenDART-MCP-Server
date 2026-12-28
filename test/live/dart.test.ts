/**
 * 금감원에 실제로 물어보는 시험. 가짜 응답으로는 알 수 없는 것(금감원이 항목을 바꾼 경우)을 잡는다.
 *
 *   OPENDART_API_KEY=발급키 npm run test:live      (조회 130번쯤, 하루 한도 20,000번)
 */
import { before, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { spec } from "@/lib/opendart/spec";
import { loadTools, pairs, row } from "../helpers";

if (existsSync(".env")) process.loadEnvFile(".env");
const KEY = process.env.OPENDART_API_KEY;
if (!KEY) throw new Error("OPENDART_API_KEY 가 없습니다.");

/** 공시 종류마다 실제로 낸 적이 있는 회사 */
const FILED: Record<string, string> = {
  opendart_capital_increase: "00609634", opendart_free_capital_increase: "01147487", opendart_mixed_capital_increase: "00977377", opendart_capital_decrease: "00297448",
  opendart_merger: "01204056", opendart_division: "00946030", opendart_division_merger: "00138792", opendart_stock_exchange_transfer: "01310241",
  opendart_business_acquisition: "00118965", opendart_business_transfer: "00480525", opendart_tangible_asset_acquisition: "00541862", opendart_tangible_asset_transfer: "01139497",
  opendart_other_stock_acquisition: "00347716", opendart_other_stock_transfer: "00259934", opendart_stock_bond_acquisition: "00210856", opendart_stock_bond_transfer: "00587925",
  opendart_asset_transfer_putback: "01409095", opendart_treasury_acquisition_decision: "00603278", opendart_disposal_treasury_stock: "00246620",
  opendart_treasury_trust_contract: "00446901", opendart_treasury_trust_termination: "00860332",
  opendart_convertible_bond: "01070149", opendart_bond_with_warrant: "00619507", opendart_exchangeable_bond: "00114686", opendart_contingent_bond: "00980122",
  opendart_overseas_listing_decision: "00164779", opendart_overseas_delisting_decision: "00105271", opendart_overseas_listing: "00126380", opendart_overseas_delisting: "00126380",
  opendart_default_occurrence: "00528791", opendart_business_suspension: "00480756", opendart_rehabilitation: "01265914", opendart_dissolution: "01497771",
  opendart_creditor_management_start: "00159971", opendart_creditor_management_stop: "00104999", opendart_lawsuit: "00113359",
  opendart_equity_securities_reg: "01596920", opendart_debt_securities_reg: "01899216", opendart_depositary_receipts_reg: "01957282",
  opendart_merger_reg: "00152686", opendart_stock_exchange_reg: "00377610", opendart_division_reg: "00877059",
};
const SAMSUNG = "00126380";
/** 삼성전자에 해당 사항이 없는 항목은 카카오로 본다. */
const KAKAO = "00258801";
const BY_KAKAO = new Set(["opendart_largest_shareholder_change", "opendart_stock_issuance_status"]);
const annual = { bsns_year: "2025", reprt_code: "11011" };

type Args = Record<string, unknown>;
const tools = loadTools("all", KEY);

/** 실제로 온 항목 가운데 명세에 없는 것. 요청에 넣은 고유번호를 덧붙여 주는 것은 괜찮다. */
const unknown = new Set<string>();
const real = globalThis.fetch;
globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
  const res = await real(input, init);
  const endpoint = new URL(String(input)).pathname.split("/").pop()!.replace(".json", "");
  const data = await res.clone().json().catch(() => ({}));
  const known = new Set(["corp_code", "list", "version", ...(spec.apis[endpoint]?.fields ?? []).map(([k]) => k)]);
  const rows = [...(data.list ?? []), ...(data.group ?? []).flatMap(({ title: _, ...g }: Args) => [g, ...((g.list as Args[]) ?? [])])];
  for (const r of rows) for (const k of Object.keys(r)) if (!known.has(k)) unknown.add(`${endpoint}.${k}`);
  return res;
}) as typeof fetch;

const jobs: [name: string, args: Args][] = [
  ...Object.entries(FILED).map(([name, corp_code]): [string, Args] => [name, { corp_code, bgn_de: "20150101", end_de: "20991231" }]),
  ...[...tools].filter(([name, t]) => t.inputs.includes("bsns_year") && !/_fund$/.test(name)).map(([name]): [string, Args] => [name, { corp_code: BY_KAKAO.has(name) ? KAKAO : SAMSUNG, ...annual }]),
  ["opendart_public_offering_fund", { corp_code: "01596920", ...annual }],
  ["opendart_private_placement_fund", { corp_code: "01070149", ...annual }],
  ["opendart_major_stockholding", { corp_code: SAMSUNG }],
  ["opendart_executive_stockholding", { corp_code: SAMSUNG }],
  ["opendart_get_company_info", { corp_code: SAMSUNG }],
  ["opendart_search_disclosure", { corp_code: SAMSUNG, bgn_de: "20260101", end_de: "20261231" }],
  ["opendart_xbrl_taxonomy", { sj_div: "BS1" }],
];
const results = new Map<string, { text: string; isError: boolean }>();
before(async () => {
  const queue = [...jobs];
  // 금감원은 조회가 몰리면 접속을 끊으므로 조금씩 묻는다.
  await Promise.all(Array.from({ length: 3 }, async () => {
    while (queue.length) {
      const [name, args] = queue.shift()!;
      results.set(name, await tools.get(name)!.call(args));
    }
  }));
});

test("조회 도구가 모두 실제 자료로 답한다", () => {
  const bad: string[] = [];
  for (const name of tools.keys()) {
    if (!/^opendart_/.test(name) || name === "opendart_search_company") continue;
    const r = results.get(name);
    if (!r) bad.push(`${name}: 시험하지 않음`);
    else if (r.isError || !/^\| .* \|$/m.test(r.text)) bad.push(`${name}: ${r.text.slice(0, 160)}`);
    else if (r.text.includes("결과가 길어 나눠 보여 줍니다") && !tools.get(name)!.inputs.includes("part")) bad.push(`${name}: 결과가 잘렸는데 이어 볼 방법이 없음(${r.text.length}자)`);
  }
  assert.deepEqual(bad, []);
});

test("금감원이 보내는 항목이 명세에 모두 있다", () => {
  assert.deepEqual([...unknown], []);
});

test("주식의 총수가 사업보고서와 같다", () => {
  const r = row(results.get("opendart_total_shares")!.text, "보통주")!;
  assert.equal(r["발행주식의 총수"], "5,919,637,922");
  assert.equal(r["발행할 주식의 총수"], "20,000,000,000");
});

test("분기 손익의 3개월과 누적, 현금흐름의 누적이 서로 맞는다", async () => {
  const { text } = await tools.get("opendart_full_financial_statement")!.call({ corp_code: SAMSUNG, bsns_year: "2026", reprt_code: "11014" });
  const [income, cash] = [text.slice(text.indexOf("### 손익계산서"), text.indexOf("### 현금흐름표")), text.slice(text.indexOf("### 현금흐름표"))];
  assert.equal(row(income, "매출액")!["당기 3개월"], "195,253,209,000,000");
  assert.equal(row(income, "매출액")!["당기 누적"], "500,626,123,000,000");
  assert.equal(row(cash, "분기순이익")!["당기 누적"], row(income, "분기순이익")!["당기 누적"]);
  assert.equal(row(cash, "분기순이익")!["전년 누적"], row(income, "분기순이익")!["전년 누적"]);
  const equity = text.slice(text.indexOf("### 자본변동표"));
  const n = (component: string) => Number(row(equity, "분기순이익", component)!["당기 누적"].replace(/,/g, ""));
  assert.equal(n("자본 합계"), n("지배기업 소유주지분") + n("비지배지분"), "자본변동표의 합계 줄도 누적이다");
});

test("자본변동표의 기말 자본 합계가 재무상태표의 자본총계와 같다", () => {
  const { text } = results.get("opendart_full_financial_statement")!;
  const [bs, sce] = [row(text, "자본총계")!, row(text, "자본총계", "자본 합계")!];
  assert.equal(Object.values(sce)[2], Object.values(bs)[1]);
});

test("외화로 공시하는 회사의 통화와 소수점을 지킨다", async () => {
  const { text } = await tools.get("opendart_full_financial_statement")!.call({ corp_code: "01032486", ...annual });
  assert.match(text, /통화 USD/);
  assert.equal(Object.values(row(text, "기본주당순이익")!)[1], "2.95");
});

test("2026년 5월 이후 새 임원 보수 서식을 읽는다", async () => {
  const { text } = await tools.get("opendart_top5_compensation")!.call({ corp_code: "00164779", bsns_year: "2026", reprt_code: "11012" });
  assert.match(text, /\| 당기 \|/);
  assert.match(text, /보수 총액/);
});

// ── 묶은 도구 10개 ──
const grouped = loadTools("grouped", KEY);
const ask = async (name: string, args: object) => {
  const r = await grouped.get(name)!.call(args as Record<string, unknown>);
  assert.equal(r.isError, false, r.text);
  return r.text;
};
const won = (s: string) => Number(s.replace(/,/g, ""));

test("회사 이름만 넣으면 최신 보고서에서 여러 항목을 함께 찾는다", async () => {
  const text = await ask("opendart_report_items", { company: "삼성전자", items: ["주식총수", "감사용역", "최대주주"] });
  assert.ok(won(row(text, "보통주")!["발행주식의 총수"]) > 5e9);
  for (const name of ["주식의 총수 현황", "감사용역체결현황", "최대주주 현황"]) assert.ok(text.includes(`## ${name}`), name);
  assert.match(text, /20\d\d년 \S+보고서 \(20\d\d\.\d\d\), 기준일 20\d\d-\d\d-\d\d, 원문 https/);
});

test("3월에 결산하는 회사의 사업보고서를 찾는다", async () => {
  assert.match(await ask("opendart_report_items", { company: "신영증권", items: ["직원"], report: "사업보고서" }), /사업보고서 \(20\d\d\.03\), 기준일 20\d\d-03-31/);
});

test("여러 회사를 비교한 금액이 한 회사만 조회한 금액과 같다", async () => {
  const both = await ask("opendart_financial_statements", { company: "삼성전자, 두산밥캣" });
  const samsung = row(both, "삼성전자")!;
  assert.equal(won(samsung["자산총계"]), won(samsung["부채총계"]) + won(samsung["자본총계"]));
  assert.equal(row(both, "두산밥캣")!["통화"], "USD");
  const all = await ask("opendart_financial_statements", { company: "005930", statements: ["재무상태표"] });
  assert.equal(Object.values(row(all, "자산총계")!)[1], samsung["자산총계"]);
});

test("주요사항 목록에서 고른 종류를 자세히 볼 수 있다", async () => {
  const list = await ask("opendart_major_events", { company: "교보증권" });
  const key = pairs(list).find(([k, v]) => k === "events" && v !== "-")![1];
  assert.match(await ask("opendart_major_events", { company: "교보증권", events: [key] }), /\| 항목 \| 내용 \|/);
});

test("재무지표를 비교하고, 인증키가 되는지 확인한다", async () => {
  assert.ok(row(await ask("opendart_financial_ratios", { company: "삼성전자, SK하이닉스", category: "안정성" }), "안정성지표"));
  assert.match(await ask("opendart_status", {}), /인증키: 정상/);
});
