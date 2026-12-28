/** 정기보고서, 주요사항보고서, 증권신고서, 지분공시 도구가 값을 제대로 보여 주는지 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { clip } from "@/lib/opendart/render";
import { fakeDart, loadTools, none, ok, pairs, row } from "./helpers";

const tools = loadTools();
const call = (name: string, args: object) => tools.get(name)!.call({ corp_code: "00126380", ...args });
const annual = { bsns_year: "2025", reprt_code: "11011" };
const period = { bgn_de: "20250101", end_de: "20261228" };
const head = { rcept_no: "20260310002820", corp_cls: "Y", corp_code: "00126380", corp_name: "가나전자", stlm_dt: "2025-12-31" };

test("주식의 총수: 발행 한도와 실제 발행주식수를 섞지 않는다", async () => {
  fakeDart(() => ok([{ ...head, se: "보통주", isu_stock_totqy: "20,000,000,000", now_to_isu_stock_totqy: "7,780,466,850", now_to_dcrs_stock_totqy: "1,860,828,928", istc_totqy: "5,919,637,922", tesstk_co: "91,828,987", distb_stock_co: "5,827,808,935" }]));
  const { text } = await call("opendart_total_shares", annual);
  const r = row(text, "보통주")!;
  assert.equal(r["발행할 주식의 총수"], "20,000,000,000");
  assert.equal(r["발행주식의 총수"], "5,919,637,922");
  assert.equal(r["자기주식수"], "91,828,987");
  assert.equal(r["유통주식수"], "5,827,808,935");
});

test("직원 현황: 1인 평균 급여와 연간 급여 총액을 따로 보여 준다", async () => {
  fakeDart(() => ok([{ ...head, fo_bbm: "전사", sexdstn: "남", rgllbr_co: "2,166", cnttk_co: "20", sm: "2,186", fyer_salary_totamt: "277,251,000,000", jan_salary_am: "122,000,000" }]));
  const r = row((await call("opendart_employee_status", annual)).text, "전사")!;
  assert.equal(r["연간 급여 총액"], "277,251,000,000");
  assert.equal(r["1인평균 급여 액"], "122,000,000");
  assert.equal(r["정규직 수"], "2,166");
  assert.equal(r["합계"], "2,186");
});

test("값에 줄바꿈이나 세로줄이 있어도 표가 깨지지 않는다", async () => {
  fakeDart(() => ok([{ ...head, bsns_year: "제57기\n(당기)", adtor: "가|나회계법인", adt_opinion: "적정의견", core_adt_matter: "1. 재고\n2. 매출" }]));
  const { text } = await call("opendart_auditor_opinion", annual);
  const r = row(text, "제57기 (당기)")!;
  assert.equal(r["감사인"], "가\\|나회계법인");
  assert.equal(r["핵심감사사항"], "1. 재고 2. 매출");
});

test("모두 빈 칸은 빼고, 머리 줄에 회사·보고서·기준일·원문을 적는다", async () => {
  fakeDart(() => ok([{ ...head, se: "보통주", istc_totqy: "100", redc: "-", etc: "" }]));
  const { text } = await call("opendart_total_shares", { bsns_year: "2026", reprt_code: "11014" });
  assert.ok(!text.includes("감자"));
  assert.match(text, /가나전자, 2026년 3분기보고서, 기준일 2025-12-31, 원문 https:\/\/dart\.fss\.or\.kr\/dsaf001\/main\.do\?rcpNo=20260310002820/);
});

test("자료가 없으면 오류가 아니라 무엇을 확인할지 알려 준다", async () => {
  fakeDart(() => none);
  const p = await call("opendart_total_shares", annual);
  assert.equal(p.isError, false);
  assert.match(p.text, /2025년 사업보고서/);
  const e = await call("opendart_convertible_bond", period);
  assert.match(e.text, /최초 접수일/);
  assert.match(e.text, /시작일\(bgn_de\)을 앞당겨/);
});

test("임원 보수: 2026년 5월 이후 새 서식을 읽고 기수별로 나눠 보여 준다", async () => {
  const stock = { stk_bsd_pd_mendng_totamt_knd: "LTI", stk_bsd_pd_mendng_totamt_qty: "17,724", stk_opt_exrcsbl_qty: "-", rm: "종가 기준" };
  const calls = fakeDart((e) => e === "indvdlByPayV2"
    ? { status: "000", message: "정상", ...head, stlm_dt: "2026-06-30", group: [
        { nm: "홍길동", fscl_year: "당기", ofcps: "사장", mendng_totamt: "7,479,000,000", list: [stock, { ...stock, stk_bsd_pd_mendng_totamt_knd: "성과급", stk_bsd_pd_mendng_totamt_qty: "5" }] },
        { nm: "홍길동", fscl_year: "전기", ofcps: "사장", mendng_totamt: "7,305,000,000", list: [{ stk_bsd_pd_mendng_totamt_knd: "-" }] }] }
    : none);
  const { text } = await call("opendart_top5_compensation", { bsns_year: "2026", reprt_code: "11012" });
  assert.deepEqual(calls.map((c) => c.endpoint), ["indvdlByPayV2"]);
  assert.equal(row(text, "홍길동", "당기")!["보수 총액"], "7,479,000,000");
  assert.equal(row(text, "홍길동", "전기")!["보수 총액"], "7,305,000,000");
  assert.equal(pairs(text).filter(([k, v]) => k === "보수 총액" && v === "7,479,000,000").length, 1, "주식보상이 두 줄이어도 보수 총액은 한 번만");
  assert.ok(pairs(text).some(([, v]) => v === "성과급"));
});

test("임원 보수: 새 서식에 없으면 예전 서식을, 예전 서식에 없으면 새 서식을 찾아본다", async () => {
  let calls = fakeDart((e) => (e === "hmvAuditIndvdlBySttus" ? ok([{ ...head, nm: "홍길동", ofcps: "대표이사", mendng_totamt: "900", mendng_totamt_ct_incls_mendng: "스톡옵션" }]) : none));
  const old = await call("opendart_individual_compensation", { bsns_year: "2026", reprt_code: "11011" });
  assert.deepEqual(calls.map((c) => c.endpoint), ["hmvAuditIndvdlBySttusV2", "hmvAuditIndvdlBySttus"]);
  assert.equal(row(old.text, "홍길동")!["보수 총액 비 포함 보수"], "스톡옵션");
  calls = fakeDart(() => none);
  await call("opendart_individual_compensation", annual);
  assert.deepEqual(calls.map((c) => c.endpoint), ["hmvAuditIndvdlBySttus", "hmvAuditIndvdlBySttusV2"]);
});

test("감사보수: 금감원 자료에 단위가 없다는 것을 알린다", async () => {
  fakeDart(() => ok([{ ...head, bsns_year: "제57기", adtor: "가나회계법인", adt_cntrct_dtls_mendng: "8,100", real_exc_dtls_time: "80,540" }]));
  const { text } = await call("opendart_audit_service_contract", annual);
  assert.equal(row(text, "제57기")!["실제수행내역(시간)"], "80,540");
  assert.match(text, /단위/);
});

test("소송: 사건 내용을 보여 주고 접수일은 접수번호에서 읽는다", async () => {
  fakeDart(() => ok([
    { ...head, rcept_no: "20250116000266", icnm: "신주발행 무효 확인의 소", cpct: "서울중앙지방법원", ac_ap: "-" },
    { ...head, rcept_no: "20260205000100", icnm: "손해배상 청구", cpct: "수원지방법원" }]));
  const { text } = await call("opendart_lawsuit", period);
  assert.ok(pairs(text).some(([k, v]) => k === "사건의 명칭" && v === "신주발행 무효 확인의 소"));
  assert.ok(!pairs(text).some(([k]) => k === "원고ㆍ신청인"), "빈 항목은 뺀다");
  assert.match(text, /2025-01-16/);
  assert.ok(text.indexOf("2026-02-05") < text.indexOf("2025-01-16"), "최근 접수분이 먼저 나온다");
});

test("전환사채: 전환가액과 이자율, 만기를 보여 준다", async () => {
  fakeDart(() => ok([{ ...head, bd_tm: "14", bd_knd: "무기명식 이권부 무보증 사모 전환사채", bd_fta: "2,000,000,000", bd_intr_ex: "0.0", bd_intr_sf: "5.0", bd_mtd: "2030년 04월 01일", cv_prc: "3,800" }]));
  const got = new Map(pairs((await call("opendart_convertible_bond", period)).text));
  assert.equal(got.get("사채의 종류(회차)"), "14");
  assert.equal(got.get("사채의 종류(종류)"), "무기명식 이권부 무보증 사모 전환사채");
  assert.equal([...got].find(([k]) => /전환가액 \(원/.test(k))?.[1], "3,800");
  assert.equal([...got].find(([k]) => /만기이자율/.test(k))?.[1], "5.0");
});

test("주요사항보고서가 많으면 최근 10건만 자세히, 나머지는 목록으로 보여 준다", async () => {
  fakeDart(() => ok(Array.from({ length: 13 }, (_, i) => ({ ...head, rcept_no: `202501${String(i + 10)}000001`, icnm: `사건${i}` }))));
  const { text } = await call("opendart_lawsuit", period);
  assert.equal(pairs(text).filter(([k]) => k === "사건의 명칭").length, 10);
  assert.ok(text.includes("20250110000001"), "자세히 보이지 않는 것도 접수번호는 남는다");
  assert.match(text, /13건/);
});

const g = (title: string, ...list: object[]) => ({ title, list });
test("증권신고서: 신고서마다 묶음별 표로 보여 준다", async () => {
  const a = { ...head, rcept_no: "20251118000001" }, b = { ...head, rcept_no: "20260301000002" };
  fakeDart(() => ({ status: "000", message: "정상", group: [
    g("일반사항", { ...a, sbd: "2025년 11월 18일", exprc: "-" }, { ...b, sbd: "2026년 03월 02일" }),
    g("증권의종류", { ...a, stksen: "보통주", stkcnt: "3,000,000", slprc: "6,000" }, { ...b, stksen: "우선주", stkcnt: "10" }),
    g("일반청약자환매청구권", { ...a, grtrs: "시장조성", exprc: "5,400" })] }));
  const { text, isError } = await call("opendart_equity_securities_reg", period);
  assert.equal(isError, false);
  assert.equal(row(text, "보통주")!["모집(매출)가액"], "6,000");
  assert.equal(row(text, "시장조성")!["행사가격"], "5,400", "같은 항목 키라도 묶음에 맞는 이름을 쓴다");
  assert.ok(text.indexOf("20260301000002") < text.indexOf("20251118000001"));
  assert.ok(text.indexOf("우선주") < text.indexOf("보통주"), "두 신고서의 내용이 섞이지 않는다");
});

const stake = (i: number, extra: object = {}) => ({ rcept_no: `2026${String(i).padStart(4, "0")}000001`, rcept_dt: `2026-${String(Math.floor(i / 28) + 1).padStart(2, "0")}-${String((i % 28) + 1).padStart(2, "0")}`, corp_code: "00126380", corp_name: "가나전자", repror: `보고자${i}`, ...extra });
test("임원 소유보고: 주식 수를 보여 주고 최근 100건만 남기며 전체 건수를 알린다", async () => {
  fakeDart(() => ok(Array.from({ length: 140 }, (_, i) => stake(i, { sp_stock_lmp_cnt: `${i}00`, sp_stock_lmp_irds_cnt: "20" }))));
  const { text } = await call("opendart_executive_stockholding", {});
  assert.equal(pairs(text).filter(([k]) => k === "보고자").length, 100);
  assert.equal(pairs(text).find(([k]) => k === "보고자")![1], "보고자139");
  assert.ok(pairs(text).some(([k, v]) => k === "특정 증권 등 소유 수" && v === "13900"));
  assert.match(text, /140건/);
});

test("지분공시: 기간을 주면 그 기간만 보여 준다", async () => {
  fakeDart(() => ok([stake(0, { stkrt: "5.1", report_resn: "신규 보고" }), stake(40, { stkrt: "6.2" })]));
  const { text } = await call("opendart_major_stockholding", { bgn_de: "20260201", end_de: "20260228" });
  assert.deepEqual(pairs(text).filter(([k]) => k === "대표보고자").map(([, v]) => v), ["보고자40"]);
  const none_ = await call("opendart_major_stockholding", { bgn_de: "20300101" });
  assert.match(none_.text, /기간의 것은 없습니다/);
});

test("공시 검색: 제출인과 정정 여부를 보여 준다", async () => {
  fakeDart(() => ok([{ corp_cls: "E", corp_name: "다라상사", corp_code: "00999999", stock_code: "", report_nm: "감사보고서 (2025.12)          ", rcept_no: "20260401000001", flr_nm: "가나회계법인", rcept_dt: "20260401", rm: "연정" }], { page_no: 1, page_count: 20, total_count: 41, total_page: 3 }));
  const { text } = await tools.get("opendart_search_disclosure")!.call({ pblntf_ty: "F", bgn_de: "20260401", end_de: "20260415" });
  const r = row(text, "2026-04-01")!;
  assert.equal(r["보고서명"], "감사보고서 (2025.12)");
  assert.equal(r["제출인"], "가나회계법인");
  assert.match(r["비고"], /연결/);
  assert.match(r["비고"], /정정신고 있음/);
  assert.match(text, /41건/);
  assert.match(text, /rcpNo=/);
});

test("증권신고서: 값이 하나도 없는 묶음은 뺀다", async () => {
  fakeDart(() => ({ status: "000", message: "정상", group: [g("일반사항", { ...head, sbd: "2025년 11월 18일" }), g("일반청약자환매청구권", { ...head, grtrs: "-", exprc: "" })] }));
  const { text } = await call("opendart_equity_securities_reg", period);
  assert.ok(text.includes("일반사항"));
  assert.ok(!text.includes("일반청약자환매청구권"));
});

test("금감원 자료에 값이 비어 있으면 원문에서 확인하라고 알린다", async () => {
  fakeDart(() => ok([{ ...head, bsns_year: "-", adtor: "-", adt_reprt_spcmnt_matter: "-" }]));
  const { text } = await call("opendart_auditor_opinion", annual);
  assert.match(text, /금감원 자료에 값이 비어 있습니다/);
  assert.match(text, /원문에서 확인/);
});

test("지분공시: 접수일이 비어 있는 보고도 빠뜨리지 않는다", async () => {
  fakeDart(() => ok([{ ...stake(0), rcept_dt: "" }]));
  const { text } = await call("opendart_executive_stockholding", {});
  assert.ok(pairs(text).some(([, v]) => v === "보고자0"), text);
});

test("줄이 아주 많으면 나눠 보여 주고, 이어서 볼 수 있어 빠지는 줄이 없다", async () => {
  const list = Array.from({ length: 2600 }, (_, i) => ({ ...head, isu_cmpny: `발행회사${i}`, scrits_knd_nm: "전자단기사채", isu_mth_nm: "사모", isu_de: "2025.01.01", facvalu_totamt: "10,000,000,000", intrt: "3.5", mtd: "2025.04.01" }));
  fakeDart(() => ok(list));
  const first = (await call("opendart_debt_securities", annual)).text;
  const parts = Number(first.match(/1\/(\d+)/)![1]);
  assert.ok(parts > 1);
  assert.match(first, /part=2/);
  const seen: string[] = [];
  for (let part = 1; part <= parts; part++) {
    const { text } = await call("opendart_debt_securities", { ...annual, part });
    assert.ok(text.startsWith("## 채무증권 발행실적"), "어느 부분에서나 무슨 표인지 알 수 있다");
    seen.push(...pairs(text).filter(([k]) => k === "발행회사").map(([, v]) => v));
  }
  assert.equal(seen.length, 2600);
  assert.equal(new Set(seen).size, 2600);
  assert.match((await call("opendart_debt_securities", { ...annual, part: 99 })).text, new RegExp(`모두 ${parts}부분.*99번째 부분은 없습니다`));
  fakeDart(() => ok(list.slice(0, 3)));
  assert.match((await call("opendart_debt_securities", { ...annual, part: 2 })).text, /2번째 부분은 없습니다/);
});

test("칸 하나가 아주 길면 줄이고 줄였다는 것을 알린다", async () => {
  fakeDart(() => ok([{ ...head, icnm: "가".repeat(4000) }]));
  const { text } = await call("opendart_lawsuit", period);
  assert.ok(text.length < 3000);
  assert.match(text, /뒤는 줄임/);
});

test("증권신고서: 묶음 제목이 명세와 달라져도 항목에 맞는 이름을 쓴다", async () => {
  fakeDart(() => ({ status: "000", message: "정상", group: [g("환매청구권(이름 바뀜)", { ...head, grtrs: "시장조성", exavivr: "일반청약자", grtcnt: "10", exprc: "5,400" })] }));
  const { text } = await call("opendart_equity_securities_reg", period);
  assert.equal(row(text, "시장조성")!["행사가격"], "5,400");
});

test("표 머리 바로 다음에서 나뉘어도 칸 이름을 잃지 않는다", () => {
  // 나뉘는 자리가 구분선에 걸리도록 앞 글의 길이를 한 글자씩 바꿔 본다
  for (let pad = 39_900; pad < 40_010; pad++) {
    const text = `## 제목\n출처 한 줄\n둘째 줄\n\n${"가".repeat(pad)}\n\n| 계정 | 당기 | 전기 |\n| --- | --- | --- |\n| 자산 | 1 | 2 |`;
    const second = clip(text, 2);
    if (!second.includes("| 자산 |")) continue;
    assert.match(second, /\| 계정 \| 당기 \| 전기 \|\n\| --- \| --- \| --- \|\n\| 자산/, `${pad}`);
    assert.ok(second.startsWith("## 제목\n출처 한 줄\n둘째 줄"), "제목 아래 줄을 모두 다시 적는다");
  }
});
