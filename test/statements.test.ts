/** 재무제표와 재무지표 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { allCompanies } from "@/lib/opendart/corp";
import { fakeDart, loadTools, none, ok, pairs, row } from "./helpers";

const tools = loadTools();
const call = (name: string, args: object) => tools.get(name)!.call({ corp_code: "00126380", ...args });
const base = { rcept_no: "20261116001482", corp_code: "00126380", account_detail: "-", currency: "KRW" };
const line = (sj_div: string, sj_nm: string, account_nm: string, amounts: object, extra: object = {}) => ({ ...base, sj_div, sj_nm, account_nm, account_id: account_nm, ...amounts, ...extra });
const q3 = { bsns_year: "2026", reprt_code: "11014" };
const fy = { bsns_year: "2025", reprt_code: "11011" };

test("분기 손익은 3개월과 누적, 전년 3개월과 전년 누적을 나눠 보여 준다", async () => {
  fakeDart(() => ok([line("IS", "손익계산서", "매출액", { thstrm_nm: "제 58 기 3분기", thstrm_amount: "195253209000000", thstrm_add_amount: "500626123000000", frmtrm_q_nm: "제 57 기 3분기", frmtrm_q_amount: "86061747000000", frmtrm_add_amount: "239768567000000" })]));
  const r = row((await call("opendart_full_financial_statement", { ...q3, fs_div: "CFS" })).text, "매출액")!;
  assert.deepEqual(r, { "계정": "매출액", "당기 3개월": "195,253,209,000,000", "당기 누적": "500,626,123,000,000", "전년 3개월": "86,061,747,000,000", "전년 누적": "239,768,567,000,000" });
});

test("분기 현금흐름의 전년 금액은 3개월치가 아니라 누적 금액을 쓴다", async () => {
  fakeDart(() => ok([line("CF", "현금흐름표", "분기순이익", { thstrm_amount: "193985871000000", frmtrm_amount: "25565060000000", frmtrm_q_amount: "12225747000000" })]));
  const r = row((await call("opendart_full_financial_statement", { ...q3, fs_div: "CFS" })).text, "분기순이익")!;
  assert.deepEqual(r, { "계정": "분기순이익", "당기 누적": "193,985,871,000,000", "전년 누적": "25,565,060,000,000" });
});

test("분기 재무상태표는 당기말과 전기말을 비교한다", async () => {
  fakeDart(() => ok([line("BS", "재무상태표", "자산총계", { thstrm_nm: "제 58 기 3분기말", thstrm_amount: "791841881000000", frmtrm_nm: "제 57 기말", frmtrm_amount: "566942110000000" })]));
  const { text } = await call("opendart_full_financial_statement", { ...q3, fs_div: "CFS" });
  assert.deepEqual(row(text, "자산총계"), { "계정": "자산총계", "당기말 (제 58 기 3분기말)": "791,841,881,000,000", "전기말 (제 57 기말)": "566,942,110,000,000" });
});

test("사업보고서는 세 해를 보여 주고 연결인지 별도인지와 통화를 적는다", async () => {
  fakeDart(() => ok([line("BS", "재무상태표", "자산총계", { thstrm_nm: "제 57 기", thstrm_amount: "3", frmtrm_nm: "제 56 기", frmtrm_amount: "2", bfefrmtrm_nm: "제 55 기", bfefrmtrm_amount: "-1" })]));
  const cfs = (await call("opendart_full_financial_statement", { ...fy, fs_div: "CFS" })).text;
  assert.deepEqual(row(cfs, "자산총계"), { "계정": "자산총계", "당기 (제 57 기)": "3", "전기 (제 56 기)": "2", "전전기 (제 55 기)": "-1" });
  assert.match(cfs, /연결재무제표/);
  assert.match(cfs, /단위 원/);
  assert.match(cfs, /rcpNo=20261116001482/);
  assert.match((await call("opendart_full_financial_statement", { ...fy, fs_div: "OFS" })).text, /별도재무제표/);
});

test("외화 재무제표는 통화를 밝히고 소수점을 자르지 않는다", async () => {
  fakeDart(() => ok([line("IS", "손익계산서", "기본주당순이익", { thstrm_amount: "2.95", frmtrm_amount: "-0.1", bfefrmtrm_amount: "" }, { currency: "USD" })]));
  const { text } = await call("opendart_full_financial_statement", { ...fy, fs_div: "CFS" });
  const r = Object.values(row(text, "기본주당순이익")!);
  assert.deepEqual(r.slice(1, 3), ["2.95", "-0.1"]);
  assert.match(text, /USD/);
  assert.ok(!/단위 원/.test(text));
});

test("자본변동표는 어느 자본 항목의 변동인지 보여 주고 0뿐인 줄은 뺀다", async () => {
  const d = (s: string) => ({ account_detail: `자본 [구성요소]|지배기업의 소유주에게 귀속되는 지분 [구성요소]|${s} [구성요소]` });
  fakeDart(() => ok([
    line("SCE", "자본변동표", "배당", { thstrm_amount: "-100", frmtrm_amount: "-90" }, d("이익잉여금")),
    line("SCE", "자본변동표", "배당", { thstrm_amount: "0", frmtrm_amount: "0" }, d("자본금"))]));
  const { text } = await call("opendart_full_financial_statement", { ...fy, fs_div: "CFS" });
  assert.equal(row(text, "배당", "이익잉여금")!["당기"], "-100");
  assert.equal(row(text, "배당", "자본금"), undefined);
});

const acnt = (fs_div: string, account_nm: string, amounts: object, extra: object = {}) => ({ rcept_no: "20260310002820", corp_code: "00126380", stock_code: "005930", bsns_year: "2025", fs_div, fs_nm: fs_div === "CFS" ? "연결재무제표" : "재무제표", sj_div: "IS", sj_nm: "손익계산서", account_nm, currency: "KRW", ...amounts, ...extra });
test("주요계정: 연결과 별도를 나누고, 하나만 달라고 하면 그것만 준다", async () => {
  const list = [acnt("CFS", "매출액", { thstrm_amount: "300,000" }), acnt("OFS", "매출액", { thstrm_amount: "200,000" })];
  fakeDart(() => ok(list));
  const both = (await call("opendart_single_financial_accounts", fy)).text;
  assert.ok(both.includes("300,000") && both.includes("200,000"));
  const one = (await call("opendart_single_financial_accounts", { ...fy, fs_div: "OFS" })).text;
  assert.ok(!one.includes("300,000") && one.includes("200,000"));
});

test("주요계정 분기 손익도 누적을 함께 보여 준다", async () => {
  fakeDart(() => ok([acnt("CFS", "매출액", { thstrm_amount: "195,253", thstrm_add_amount: "500,626", frmtrm_amount: "86,061", frmtrm_add_amount: "239,768" })]));
  const r = row((await call("opendart_single_financial_accounts", q3)).text, "매출액")!;
  assert.deepEqual(Object.values(r).slice(1), ["195,253", "500,626", "86,061", "239,768"]);
});

test("다중회사: 회사마다 표를 나누고 자료가 없는 회사를 알려 준다", async () => {
  fakeDart(() => ok([acnt("CFS", "매출액", { thstrm_amount: "1" }), acnt("CFS", "매출액", { thstrm_amount: "2" }, { corp_code: "00164779", stock_code: "000660" })]));
  const { text } = await call("opendart_multi_financial_accounts", { corp_code: "00126380,00164779,00258801", ...fy });
  const [samsung, hynix] = [text.indexOf("삼성전자"), text.indexOf("SK하이닉스")];
  assert.ok(samsung > 0 && hynix > samsung);
  assert.match(text.slice(text.lastIndexOf("\n\n")), /카카오/);
});

test("재무지표: 분류를 정하지 않으면 네 분류를 모두 조회한다", async () => {
  const calls = fakeDart((_, q) => ok([{ corp_code: "00126380", stlm_dt: "2025-12-31", idx_cl_code: q.idx_cl_code, idx_cl_nm: `분류${q.idx_cl_code}`, idx_nm: "순이익률", idx_val: "13.2" }]));
  const { text } = await call("opendart_single_financial_index", fy);
  assert.deepEqual(calls.map((c) => c.query.idx_cl_code).sort(), ["M210000", "M220000", "M230000", "M240000"]);
  assert.equal(pairs(text).filter(([, v]) => v === "13.2").length, 4);
  const one = fakeDart(() => none);
  await call("opendart_single_financial_index", { ...fy, idx_cl_code: "M220000" });
  assert.equal(one.length, 1);
});

test("재무지표 비교: 어느 회사의 값인지 회사 이름으로 구분한다", async () => {
  fakeDart((_, q) => (q.idx_cl_code === "M210000" ? ok([{ corp_code: "00126380", idx_cl_nm: "수익성지표", idx_nm: "순이익률", idx_val: "13.2" }, { corp_code: "00164779", idx_cl_nm: "수익성지표", idx_nm: "순이익률", idx_val: "41.9" }]) : none));
  const { text } = await call("opendart_multi_financial_index", { corp_code: "00126380,00164779", ...fy });
  assert.deepEqual(row(text, "수익성지표", "순이익률"), { "분류": "수익성지표", "지표": "순이익률", "삼성전자": "13.2", "SK하이닉스": "41.9" });
});

test("표준계정 목록은 수백 줄이어도 나눠서 끝까지 볼 수 있다", async () => {
  const one = (i: number) => ({ sj_div: "BS1", bsns_de: "20180701", account_id: `dart_AllowanceForDoubtfulAcccountShortTermTradeReceivable${i}`, account_nm: "x", label_kor: "대손충당금", label_eng: "y", data_tp: "(X)", ifrs_ref: "K-IFRS 1001 문단 54 (8),K-IFRS 1001 문단 78 (2)" });
  fakeDart(() => ok(Array.from({ length: 519 }, (_, i) => one(i))));
  const part = async (n: number) => (await tools.get("opendart_xbrl_taxonomy")!.call({ sj_div: "BS1", part: n })).text;
  const both = (await part(1)) + (await part(2));
  assert.match(both, /기준일 2018-07-01/);
  for (let i = 0; i < 519; i++) assert.ok(both.includes(`TradeReceivable${i} `), `${i}번째 줄이 빠짐`);
});

test("분기 자본변동표의 합계 줄은 금감원이 3개월 금액을 보내므로 손익계산서의 누적으로 맞춘다", async () => {
  const id = { account_id: "ifrs-full_ProfitLoss" };
  const owner = { account_detail: "자본의 구성요소 [도메인]|지배기업 소유주지분" }, total = { account_detail: "연결재무제표 [member]" };
  fakeDart(() => ok([
    line("IS", "손익계산서", "분기순이익", { thstrm_amount: "75", thstrm_add_amount: "193", frmtrm_q_amount: "12", frmtrm_add_amount: "25" }, id),
    line("SCE", "자본변동표", "분기순이익", { thstrm_amount: "193", frmtrm_q_amount: "25" }, { ...id, ...owner }),
    line("SCE", "자본변동표", "분기순이익", { thstrm_amount: "75", frmtrm_q_amount: "12" }, { ...id, ...total }),
    line("SCE", "자본변동표", "배당", { thstrm_amount: "-8", frmtrm_q_amount: "-7" }, { account_id: "ifrs-full_DividendsPaid", ...total }),
    line("SCE", "자본변동표", "자본총계", { thstrm_amount: "614", frmtrm_amount: "436", frmtrm_q_amount: "413" }, { account_id: "ifrs-full_Equity", ...total })]));
  const { text } = await call("opendart_full_financial_statement", { ...q3, fs_div: "CFS" });
  const values = (...key: string[]) => Object.values(row(text, ...key)!).slice(2);
  assert.deepEqual(values("분기순이익", "지배기업 소유주지분"), ["193", "25"]);
  assert.deepEqual(values("분기순이익", "자본 합계"), ["193", "25"]);
  assert.deepEqual(values("배당", "자본 합계"), ["-8", "-7"]);
  assert.deepEqual(values("자본총계", "자본 합계"), ["614", "413"], "전기말이 아니라 전년 같은 때의 금액");
});

test("다중회사: 연결만 달라고 했을 때 별도만 공시한 회사를 자료가 없다고 하지 않는다", async () => {
  fakeDart(() => ok([acnt("CFS", "매출액", { thstrm_amount: "1" }), acnt("OFS", "매출액", { thstrm_amount: "2" }, { corp_code: "00164779", stock_code: "000660" })]));
  const { text } = await call("opendart_multi_financial_accounts", { corp_code: "00126380,00164779,00258801", ...fy, fs_div: "CFS" });
  assert.match(text, /연결재무제표가 없는 회사: SK하이닉스/);
  assert.match(text, /fs_div/);
  assert.match(text, /자료가 없는 회사: 카카오\(00258801\)$/m);
});

test("자본변동표의 합계 줄은 3개월 금액일 때만 바꾸고, 회사가 다르게 적은 금액은 그대로 둔다", async () => {
  const total = { account_detail: "연결재무제표 [member]" };
  const account = (name: string, income: string[][], sce: string[]) => [
    ...income.map(([q, add, pq, padd]) => line("CIS", "포괄손익계산서", name, { thstrm_amount: q, thstrm_add_amount: add, frmtrm_q_amount: pq, frmtrm_add_amount: padd })),
    line("SCE", "자본변동표", name, { thstrm_amount: sce[0], frmtrm_q_amount: sce[1] }, total)];
  fakeDart(() => ok([
    ...account("환산차이", [["-52", "-34", "12", "27"]], ["-63", "46"]), // 3개월도 누적도 아닌 금액
    ...account("평가손익", [["13", "-34", "", "-692"]], ["13", "-692"]), // 당기만 3개월, 전년은 이미 누적
    ...account("재측정요소", [["5", "9", "1", "2"], ["7", "20", "3", "4"]], ["5", "1"]), // 같은 계정이 손익계산서에 두 번
    ...account("지분법", [["8", "11", "6", "10"]], ["", "6"]), // 당기는 비어 있음
    line("CIS", "포괄손익계산서", "관계기업 지분", { thstrm_amount: "31", thstrm_add_amount: "33", frmtrm_q_amount: "41", frmtrm_add_amount: "44" }, { account_id: "-표준계정코드 미사용-" }),
    line("SCE", "자본변동표", "관계기업 지분", { thstrm_amount: "31", frmtrm_q_amount: "41" }, { ...total, account_id: "ifrs-full_Share" })])); // 이름은 같고 계정ID 는 다름
  const { text } = await call("opendart_full_financial_statement", { ...q3, fs_div: "CFS" });
  const equity = text.slice(text.indexOf("### 자본변동표"));
  const values = (name: string) => Object.values(row(equity, name, "자본 합계")!).slice(2);
  assert.deepEqual(values("환산차이"), ["-63", "46"]);
  assert.deepEqual(values("평가손익"), ["-34", "-692"]);
  assert.deepEqual(values("재측정요소"), ["9", "2"]);
  assert.deepEqual(values("지분법"), ["-", "10"]);
  assert.deepEqual(values("관계기업 지분"), ["33", "44"]);
});

test("다중회사 결과가 나뉘어도 숫자마다 어느 회사의 어느 재무제표인지 알 수 있다", async () => {
  const codes = allCompanies().filter((c) => c.market === "K").slice(0, 100).map((c) => c.corp_code);
  const list = codes.flatMap((corp_code, i) => ["CFS", "OFS"].flatMap((fs) => Array.from({ length: 16 }, (_, n) =>
    acnt(fs, `계정${n}`, { thstrm_amount: `${i + 1}${fs === "CFS" ? "1" : "2"}000000000`, frmtrm_amount: "1000000000000" }, { corp_code }))));
  fakeDart(() => ok(list));
  const args = { corp_code: codes.join(","), ...fy };
  const parts = Number((await call("opendart_multi_financial_accounts", args)).text.match(/\(1\/(\d+)\)/)![1]);
  assert.ok(parts > 2);
  let rows = 0;
  for (let part = 1; part <= parts; part++) {
    let company = "", basis = "", unit = "";
    for (const l of (await call("opendart_multi_financial_accounts", { ...args, part })).text.split("\n")) {
      if (l.startsWith("## ")) [company, basis, unit] = [l.match(/고유번호 (\d{8})/)![1], "", ""];
      else if (l.startsWith("### ")) basis = l.includes("연결") ? "1" : "2";
      else if (l.startsWith("단위")) unit = l;
      else if (/^\| 계정\d/.test(l)) {
        rows++;
        assert.equal(l.split("|")[2].replace(/[ ,]/g, ""), `${codes.indexOf(company) + 1}${basis}000000000`, `${part}번째 부분: ${l}`);
        assert.match(unit, /rcpNo=/);
      }
    }
  }
  assert.equal(rows, list.length);
});

test("재무제표의 계정을 매출액부터 읽기 좋은 순서로 보여 준다", async () => {
  const l = (account_nm: string, account_id: string) => line("IS", "손익계산서", account_nm, { thstrm_amount: "1" }, { account_id });
  fakeDart(() => ok([l("영업이익", "dart_OperatingIncomeLoss"), l("매출원가", "ifrs-full_CostOfSales"), l("당기순이익", "ifrs-full_ProfitLoss"), l("매출액", "ifrs-full_Revenue")]));
  const { text } = await call("opendart_full_financial_statement", { ...fy, fs_div: "CFS" });
  assert.deepEqual([...text.matchAll(/^\| (\S+) \| 1 \|/gm)].map((m) => m[1]), ["매출액", "매출원가", "영업이익", "당기순이익"]);
});
