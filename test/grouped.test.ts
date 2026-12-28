/** 묶은 도구 10개: 회사 이름만으로 최신 보고서를 찾고, 여러 항목과 여러 회사를 한 번에 조회한다. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spec } from "@/lib/opendart/spec";
import { fakeDart, loadTools, none, ok, pairs, row, type DartCall } from "./helpers";

const tools = loadTools("grouped");
const call = (name: string, args: object) => tools.get(name)!.call(args as Record<string, unknown>);

const SAMSUNG = "00126380", HYNIX = "00164779", KAKAO = "00258801";
const filing = (report_nm: string, rcept_no: string, extra: object = {}) => ({ corp_code: SAMSUNG, corp_name: "삼성전자", report_nm, rcept_no, rcept_dt: rcept_no.slice(0, 8), flr_nm: "삼성전자", rm: "", corp_cls: "Y", ...extra });
/** 12월 결산 회사가 2026년 말까지 낸 정기보고서 */
const FILED = [filing("분기보고서 (2026.09)", "20261116000001"), filing("[기재정정]반기보고서 (2026.06)", "20260820000002"), filing("반기보고서 (2026.06)", "20260814000002"), filing("분기보고서 (2026.03)", "20260515000003"), filing("사업보고서 (2025.12)", "20260310000004"), filing("분기보고서 (2025.09)", "20251114000005")];
const MONTH: Record<string, string> = { "11011": "12-31", "11012": "06-30", "11013": "03-31", "11014": "09-30" };
const head = (q: Record<string, string>) => ({ rcept_no: `${q.bsns_year}1231000000`, corp_cls: "Y", corp_code: q.corp_code, corp_name: { [SAMSUNG]: "삼성전자", [HYNIX]: "SK하이닉스", [KAKAO]: "카카오" }[q.corp_code] ?? "다른회사", stlm_dt: `${q.bsns_year}-${MONTH[q.reprt_code]}` });
const dataCalls = (calls: DartCall[]) => calls.filter((c) => c.endpoint !== "list" && c.endpoint !== "company");
/** 목록을 물으면 list 를, 그 밖에는 answer 의 답을 준다. */
const dart = (answer: (endpoint: string, q: Record<string, string>) => object | Response, list: object[] = FILED) => fakeDart((e, q) => (e === "list" ? (list.length ? ok(list, { total_count: list.length, total_page: 1 }) : none) : answer(e, q)));
const staff = (_: string, q: Record<string, string>) => ok([{ ...head(q), fo_bbm: "전사", sexdstn: "남", sm: "100" }]);

// ── 회사 정하기 ──
for (const [company, code] of [["삼성전자", SAMSUNG], ["005930", SAMSUNG], [SAMSUNG, SAMSUNG], ["엘지전자", "00401731"], ["KB금융지주", "00688996"], ["카카오뱅", "01133217"]]) {
  test(`회사를 '${company}'로 넣어도 바로 조회한다`, async () => {
    const calls = dart(staff);
    const { isError } = await call("opendart_report_items", { company, items: ["직원"], year: 2025, report: "사업보고서" });
    assert.equal(isError, false);
    assert.deepEqual(dataCalls(calls).map((c) => c.query.corp_code), [code]);
  });
}

test("등록된 이름과 다른 이름으로 찾았으면 어느 회사로 보았는지 적는다", async () => {
  dart(staff);
  const args = { items: ["직원"], year: 2025, report: "사업보고서" };
  assert.match((await call("opendart_report_items", { company: "쌍용차", ...args })).text, /'쌍용차' → KG모빌리티/);
  assert.ok(!/→/.test((await call("opendart_report_items", { company: "삼성전자", ...args })).text));
});

test("회사가 하나로 정해지지 않으면 짐작하지 않고 후보를 보여 준다", async () => {
  const calls = dart((e, q) => (e === "company" ? { status: "000", corp_name: "신우", ceo_nm: `대표${q.corp_code}`, adres: `주소${q.corp_code}` } : staff(e, q)));
  const args = { items: ["직원"], year: 2025, report: "사업보고서" };
  const posco = await call("opendart_report_items", { company: "포스코", ...args });
  assert.equal(posco.isError, true);
  assert.ok(posco.text.includes("00155319") && posco.text.includes("01620971"), posco.text);
  const typo = await call("opendart_report_items", { company: "에코프로비앰", ...args });
  assert.ok(typo.isError && typo.text.includes("01160363"), typo.text);
  assert.deepEqual(dataCalls(calls), [], "회사가 정해지기 전에는 자료를 묻지 않는다");
  // 이름이 같은 비상장사는 대표자와 주소를 봐야 고를 수 있다
  const same = await call("opendart_report_items", { company: "신우", ...args });
  assert.ok(same.isError && /대표00219316/.test(same.text) && /주소00219316/.test(same.text), same.text);
});

test("없는 회사는 없다고 하고, 여러 회사를 넣었으면 문제가 있는 이름만 알린다", async () => {
  const calls = dart(staff);
  const { text, isError } = await call("opendart_report_items", { company: "삼성전자, 가나다라마바사아", items: ["직원"], year: 2025, report: "사업보고서" });
  assert.equal(isError, true);
  assert.match(text, /'가나다라마바사아'/);
  assert.ok(!text.includes("'삼성전자'"));
  assert.deepEqual(dataCalls(calls), []);
});

test("쉼표로 여러 회사를 넣고, 이름에 쉼표가 든 회사도 찾는다", async () => {
  let calls = dart(staff);
  await call("opendart_report_items", { company: "삼성전자, 000660,카카오, 삼성전자", items: ["직원"], year: 2025, report: "사업보고서" });
  assert.deepEqual(dataCalls(calls).map((c) => c.query.corp_code), [SAMSUNG, HYNIX, KAKAO]);
  calls = dart(staff);
  await call("opendart_report_items", { company: "테크노플러스(구,금광)", items: ["직원"], year: 2025, report: "사업보고서" });
  assert.equal(dataCalls(calls).length, 1);
  // 쉼표를 빼면 다른 회사 이름이 되는 경우(동양에스텍)에 두 회사를 하나로 합치지 않는다
  calls = dart(staff);
  await call("opendart_report_items", { company: "동양, 에스텍", items: ["직원"], year: 2025, report: "사업보고서" });
  assert.equal(new Set(dataCalls(calls).map((c) => c.query.corp_code)).size, 2);
});

// ── 보고서 고르기 ──
test("연도와 보고서를 정하면 목록에 없어도 그대로 조회한다", async () => {
  const calls = dart(staff);
  await call("opendart_report_items", { company: "삼성전자", items: ["직원"], year: "2024", report: "반기보고서" });
  assert.deepEqual(dataCalls(calls).map((c) => [c.endpoint, c.query.bsns_year, c.query.reprt_code]), [["empSttus", "2024", "11012"]]);
});

const pick = async (args: object, list = FILED) => {
  const calls = dart(staff, list);
  const { text } = await call("opendart_report_items", { company: "삼성전자", items: ["직원"], ...args });
  const [c] = dataCalls(calls);
  return { asked: c && `${c.query.bsns_year} ${c.query.reprt_code}`, text };
};
test("비우면 가장 최근에 낸 보고서, 연도만 정하면 그 해 사업보고서나 최근 보고서를 고른다", async () => {
  assert.equal((await pick({})).asked, "2026 11014");
  assert.equal((await pick({ year: 2025 })).asked, "2025 11011");
  assert.equal((await pick({ year: 2026 })).asked, "2026 11014");
  assert.equal((await pick({ report: "사업보고서" })).asked, "2025 11011");
  assert.equal((await pick({ report: "반기보고서" })).asked, "2026 11012");
});

test("결산월이 12월이 아니어도 1분기와 3분기를 가린다. 사업연도는 보고서 이름의 연도다", async () => {
  // 신영증권처럼 3월에 결산하는 회사. 2026-12-29에 73개 회사의 접수번호로 확인했다.
  const march = [filing("반기보고서 (2026.09)", "20261114000001"), filing("분기보고서 (2026.06)", "20260814000002"), filing("사업보고서 (2026.03)", "20260620000003"), filing("분기보고서 (2025.12)", "20260214000004")];
  assert.equal((await pick({}, march)).asked, "2026 11012");
  assert.equal((await pick({}, march.slice(1))).asked, "2026 11013");
  assert.equal((await pick({ report: "3분기보고서" }, march)).asked, "2025 11014");
  assert.equal((await pick({ year: 2026 }, march)).asked, "2026 11011");
});

test("최신 보고서에 없거나 빈 값뿐인 항목은 그 앞 보고서에서 찾고, 그렇게 했다고 적는다", async () => {
  dart((e, q) => (q.reprt_code === "11014" ? none : q.reprt_code === "11012" ? ok([{ ...head(q), fo_bbm: "-", sm: "-" }]) : staff(e, q)));
  const { text } = await call("opendart_report_items", { company: "삼성전자", items: ["직원"] });
  assert.match(text, /2025년 사업보고서 \(2025\.12\), 기준일 2025-12-31/);
  assert.match(text, /2026년 3분기보고서 \(2026\.09\), 2026년 반기보고서 \(2026\.06\)에는 값이 없어/);
  assert.equal(row(text, "전사")!["합계"], "100");
});

test("금감원이 다른 보고서를 돌려주면 분기 코드를 바꿔 찾고, 그래도 다르면 알린다", async () => {
  // 결산월을 바꾼 회사는 2026.09 분기보고서가 1분기가 아니라 3분기로 들어 있다.
  const changed = [filing("분기보고서 (2026.09)", "20261111000001"), filing("사업보고서 (2026.06)", "20260910000002")];
  const calls = dart(staff, changed);
  const { text } = await call("opendart_report_items", { company: "삼성전자", items: ["직원"] });
  assert.deepEqual(dataCalls(calls).map((c) => c.query.reprt_code), ["11013", "11014"]);
  assert.match(text, /기준일 2026-09-30/);
  assert.ok(!/다릅니다/.test(text));
  // 사업보고서를 내기 전에는 예상한 코드에 자료가 아예 없다. 앞 보고서로 가지 말고 다른 분기 코드로 찾아야 한다.
  const june = [filing("분기보고서 (2026.03)", "20260515000001"), filing("반기보고서 (2025.12)", "20260213000002"), filing("사업보고서 (2025.06)", "20250915000003")];
  dart((e, q) => (q.bsns_year === "2026" && q.reprt_code !== "11013" ? none : staff(e, q)), june);
  assert.match((await call("opendart_report_items", { company: "삼성전자", items: ["직원"] })).text, /기준일 2026-03-31/);
  // 한 해에 두 번 결산하는 리츠는 금감원이 그 가운데 하나만 준다.
  dart((e, q) => ok([{ ...head(q), stlm_dt: "2026-02-28", fo_bbm: "전사", sm: "7" }]), [filing("사업보고서 (2026.08)", "20261114000001"), filing("사업보고서 (2026.02)", "20260514000002")]);
  const reit = (await call("opendart_report_items", { company: "삼성전자", items: ["직원"] })).text;
  assert.match(reit, /2026\.08/);
  assert.match(reit, /2026\.02/);
  assert.match(reit, /다릅니다/);
  assert.match(reit, /2026년 사업보고서 \(2026\.02\), 기준일 2026-02-28/, "실제로 받은 보고서의 연월을 적는다");
  assert.match((await call("opendart_report_items", { company: "삼성전자", items: ["직원"], year: 2026, report: "사업보고서" })).text, /다릅니다/, "연도와 보고서를 정해도 알린다");
});

test("아직 내지 않은 보고서를 물으면 가장 최근에 낸 보고서를 알려 준다", async () => {
  for (const args of [{ year: 2027 }, { year: 2026, report: "사업보고서" }]) {
    dart(() => none);
    const { text, isError } = await call("opendart_report_items", { company: "삼성전자", items: ["직원"], ...args });
    assert.equal(isError, false);
    assert.match(text, /2026년 3분기보고서/, JSON.stringify(args));
  }
  dart(() => none, FILED.filter((f) => !/2026\.03/.test(f.report_nm)));
  const { text } = await call("opendart_report_items", { company: "삼성전자", items: ["직원"], report: "1분기보고서" });
  assert.match(text, /1분기보고서를 낸 기록이 없습니다/);
  assert.ok(!/그 해/.test(text), "연도를 말하지 않았다");
});

test("정기보고서를 낸 적이 없는 회사는 감사보고서를 찾아보라고 안내한다", async () => {
  dart(() => none, []);
  const { text } = await call("opendart_report_items", { company: "삼성전자", items: ["직원"] });
  assert.match(text, /정기보고서/);
  assert.match(text, /외부감사/);
});

// ── 정기보고서 항목 ──
test("여러 항목을 한 번에 조회하고, 자료가 없는 항목은 한 줄로 모은다", async () => {
  dart((e, q) => (e === "empSttus" ? staff(e, q) : e === "adtServcCnclsSttus" ? ok([{ ...head(q), adtor: "가나회계법인", adt_cntrct_dtls_mendng: "8,100" }]) : none));
  const { text } = await call("opendart_report_items", { company: "삼성전자", items: ["직원", "감사용역", "배당", "신종자본증권잔액"], year: 2025, report: "사업보고서" });
  assert.match(text, /## 직원 현황/);
  assert.match(text, /## 감사용역체결현황/);
  assert.match(text, /보수의 단위/);
  assert.match(text, /^자료 없음: .*배당.*신종자본증권/m);
  assert.equal((text.match(/rcpNo=/g) ?? []).length, 2, "항목마다 원문 주소를 적는다");
});

test("여러 회사는 회사 칸이 있는 한 표로 보여 준다", async () => {
  dart((e, q) => ok([{ ...head(q), fo_bbm: "전사", sm: q.corp_code === HYNIX ? "200" : "100" }]));
  const { text } = await call("opendart_report_items", { company: "삼성전자, SK하이닉스", items: ["직원"], year: 2025, report: "사업보고서" });
  assert.equal(row(text, "삼성전자")!["합계"], "100");
  assert.equal(row(text, "SK하이닉스")!["합계"], "200");
  assert.equal(row(text, "SK하이닉스")!["기준일"], "2025-12-31", "나눠 볼 때도 줄마다 언제 것인지 알 수 있다");
  assert.equal((text.match(/^\| ---/gm) ?? []).length, 1);
  assert.equal((text.match(/rcpNo=/g) ?? []).length, 2);
});

test("일부만 실패하면 나머지를 보여 주고 실패한 것을 밝힌다. 모두 실패하면 오류다", async () => {
  dart((e, q) => (e === "empSttus" ? staff(e, q) : new Response("<html>점검</html>", { status: 200 })));
  const part = await call("opendart_report_items", { company: "삼성전자", items: ["직원", "임원"], year: 2025, report: "사업보고서" });
  assert.equal(part.isError, false);
  assert.match(part.text, /## 직원 현황/);
  assert.match(part.text, /조회하지 못한 것: .*임원 현황/);
  dart(() => new Response("<html>점검</html>", { status: 200 }));
  assert.equal((await call("opendart_report_items", { company: "삼성전자", items: ["직원", "임원"], year: 2025, report: "사업보고서" })).isError, true);
});

test("인증키가 틀렸으면 남은 조회를 그만두고 까닭을 알린다", async () => {
  const calls = dart(() => ({ status: "010", message: "등록되지 않은 키입니다." }));
  const { text, isError } = await call("opendart_report_items", { company: "삼성전자", items: ["최대주주", "소액주주", "임원", "직원", "사외이사", "배당", "주식총수", "자기주식", "증자감자", "감사의견", "감사용역", "비감사용역"], year: 2025, report: "사업보고서" });
  assert.equal(isError, true);
  assert.match(text, /등록되지 않은 키/);
  assert.ok(calls.length <= 6, `${calls.length}번 조회`);
});

test("한 번에 너무 많이 물으면 조회하기 전에 나누라고 한다", async () => {
  const calls = dart(staff);
  const { text, isError } = await call("opendart_report_items", { company: "삼성전자,SK하이닉스,카카오,NAVER,현대자동차,기아,셀트리온", items: ["직원", "임원", "배당", "감사의견", "감사용역", "최대주주", "소액주주"], year: 2025, report: "사업보고서" });
  assert.equal(isError, true);
  assert.match(text, /49/);
  assert.deepEqual(calls, []);
});

// ── 재무제표 ──
const acnt = (corp_code: string, fs_div: string, account_nm: string, thstrm_amount: string, extra: object = {}) => ({ rcept_no: "20260310002820", corp_code, stock_code: "005930", bsns_year: "2025", reprt_code: "11011", fs_div, sj_div: /자산|부채|자본|잉여금/.test(account_nm) ? "BS" : "IS", sj_nm: "표", account_nm, thstrm_nm: "제 57 기", thstrm_dt: "2025.01.01 ~ 2025.12.31", thstrm_amount, frmtrm_amount: "1", currency: "KRW", ...extra });
test("재무제표: 한 회사는 연결 주요 계정을, 연결이 없으면 별도를 보여 주고 그렇다고 적는다", async () => {
  dart(() => ok([acnt(SAMSUNG, "CFS", "매출액", "333"), acnt(SAMSUNG, "OFS", "매출액", "222")]));
  const cfs = (await call("opendart_financial_statements", { company: "삼성전자", year: 2025 })).text;
  assert.match(cfs, /연결재무제표/);
  assert.ok(cfs.includes("333") && !cfs.includes("222"));
  // 금감원은 당기순이익을 같은 금액으로 두 번 보낸다
  dart(() => ok([1, 2].map((ord) => acnt(SAMSUNG, "CFS", "당기순이익(손실)", "55", { ord }))));
  assert.equal((await call("opendart_financial_statements", { company: "삼성전자", year: 2025 })).text.match(/당기순이익/g)!.length, 1);
  dart(() => ok([acnt(SAMSUNG, "OFS", "매출액", "222")]));
  const ofs = (await call("opendart_financial_statements", { company: "삼성전자", year: 2025 })).text;
  assert.ok(ofs.includes("222"));
  assert.match(ofs, /연결재무제표가 없어 별도재무제표/);
  dart(() => ok([acnt(SAMSUNG, "CFS", "매출액", "333"), acnt(SAMSUNG, "OFS", "매출액", "222")]));
  const both = (await call("opendart_financial_statements", { company: "삼성전자", year: 2025, basis: "둘 다" })).text;
  assert.ok(both.includes("333") && both.includes("222"));
});

test("재무제표: 여러 회사는 회사마다 한 줄로 비교하고 통화와 보고서를 적는다", async () => {
  const calls = dart(() => ok([acnt(SAMSUNG, "CFS", "매출액", "333", { frmtrm_amount: "300" }), acnt(SAMSUNG, "CFS", "자산총계", "900"), acnt(SAMSUNG, "CFS", "당기순이익(손실)", "30"), acnt(SAMSUNG, "CFS", "당기순이익(손실)", "30"),
    acnt(HYNIX, "OFS", "자산총계", "800", { currency: "USD" }), acnt(HYNIX, "OFS", "예수부채", "77", { currency: "USD" }), acnt(HYNIX, "OFS", "당기순이익", "20", { currency: "USD" })]));
  const { text } = await call("opendart_financial_statements", { company: "삼성전자, SK하이닉스, 카카오", year: 2025, report: "사업보고서" });
  assert.equal(dataCalls(calls).length, 1, "같은 보고서면 한 번에 묻는다");
  assert.equal(dataCalls(calls)[0].query.corp_code, `${SAMSUNG},${HYNIX},${KAKAO}`);
  const balance = row(text, "삼성전자")!, hynix = row(text, "SK하이닉스")!;
  assert.equal(balance["자산총계"], "900");
  assert.deepEqual([hynix["구분"], hynix["통화"], hynix["자산총계"], hynix["예수부채"]], ["별도", "USD", "800", "77"]);
  const income = text.slice(text.indexOf("## 손익"));
  assert.deepEqual([row(income, "삼성전자")!["매출액"], row(income, "삼성전자")!["당기순이익(손실)"], row(income, "SK하이닉스")!["당기순이익(손실)"]], ["333", "30", "20"]);
  assert.match(text, /300/, "전기도 보여 준다");
  assert.match(text, /카카오.*자료가 없습니다/);
});

test("재무제표: 분기에 여러 회사를 비교할 때는 3개월이 아니라 누적 손익을 쓴다", async () => {
  const q3 = { reprt_code: "11014", thstrm_dt: "2026.01.01 ~ 2026.09.30", thstrm_add_amount: "999", frmtrm_amount: "5", frmtrm_add_amount: "888" };
  dart(() => ok([acnt(SAMSUNG, "CFS", "매출액", "111", q3), acnt(HYNIX, "CFS", "매출액", "222", q3)]));
  const { text } = await call("opendart_financial_statements", { company: "삼성전자, SK하이닉스", year: 2026, report: "3분기보고서" });
  assert.equal(row(text.slice(text.indexOf("## 손익")), "삼성전자")!["매출액"], "999");
  assert.match(text, /누적/);
  assert.ok(text.includes("888") && !/\| 111 \|/.test(text));
});

test("재무제표: 표를 고르면 그 표의 모든 계정을 보여 준다", async () => {
  const line = (sj_div: string, account_nm: string) => ({ rcept_no: "20260310002820", corp_code: SAMSUNG, sj_div, sj_nm: { BS: "재무상태표", CF: "현금흐름표", IS: "손익계산서", CIS: "포괄손익계산서" }[sj_div], account_nm, account_id: account_nm, account_detail: "-", thstrm_nm: "제 57 기", thstrm_amount: "10", currency: "KRW" });
  const calls = dart((_, q) => (q.fs_div === "CFS" ? none : ok([line("BS", "재고자산"), line("CF", "배당금지급"), line("IS", "판매비"), line("CIS", "환산차이")])));
  const { text } = await call("opendart_financial_statements", { company: "삼성전자", year: 2025, statements: ["현금흐름표", "손익계산서"] });
  assert.deepEqual(dataCalls(calls).map((c) => c.query.fs_div), ["CFS", "OFS"]);
  assert.ok(text.includes("배당금지급") && text.includes("판매비") && text.includes("환산차이") && !text.includes("재고자산"));
  assert.match(text, /연결재무제표가 없어 별도재무제표/);
});

test("재무지표: 분류를 비우면 네 가지 모두, 여러 회사는 나란히 보여 준다", async () => {
  const calls = dart((_, q) => ok(q.corp_code.split(",").map((c) => ({ corp_code: c, stlm_dt: "2026-09-30", idx_cl_nm: q.idx_cl_code, idx_nm: `지표${q.idx_cl_code}`, idx_val: c === HYNIX ? "2" : "1" }))));
  const { text } = await call("opendart_financial_ratios", { company: "삼성전자, SK하이닉스" });
  assert.equal(dataCalls(calls).length, 4, "같은 보고서를 볼 회사는 한 번에 묻는다");
  assert.deepEqual([row(text, "M210000")!["삼성전자"], row(text, "M210000")!["SK하이닉스"]], ["1", "2"]);
  assert.match(text, /2026년 3분기보고서/);
});

// ── 주요사항·증권신고서 ──
const event = (rcept_no: string, extra: object = {}) => ({ rcept_no, corp_cls: "Y", corp_code: SAMSUNG, corp_name: "삼성전자", ...extra });
test("주요사항: 종류를 비우면 낸 공시 목록과 자세히 볼 종류를 알려 준다", async () => {
  const calls = fakeDart(() => ok([filing("[기재정정]주요사항보고서(유상증자결정)", "20260502000001"), filing("주요사항보고서(전환사채권발행결정)", "20250401000001"), filing("주요사항보고서(자기전환사채매도결정)", "20250301000001")], { total_count: 3, total_page: 1 }));
  const { text } = await call("opendart_major_events", { company: "삼성전자" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].query.pblntf_ty, "B");
  assert.equal(calls[0].query.last_reprt_at, "Y", "정정할 때마다 같은 공시가 되풀이되지 않게 마지막 것만 본다");
  const past = fakeDart(() => none);
  await call("opendart_major_events", { company: "삼성전자", to: "2024-12-31" });
  assert.equal(past[0].query.last_reprt_at, undefined, "기간 뒤에 정정한 공시가 목록에서 빠지지 않게 한다");
  assert.ok(calls[0].query.bgn_de <= "20150101", "기간을 비우면 2015년부터 본다");
  assert.equal(row(text, "2026-05-02")!["events"], "유상증자");
  assert.equal(row(text, "2025-04-01")!["events"], "전환사채");
  assert.equal(row(text, "2025-03-01")!["events"], "-");
});

test("주요사항: 여러 종류를 한 번에 보여 주고, 없는 종류는 한 줄로 모은다", async () => {
  const calls = fakeDart((e) => (e === "lwstLg" ? ok([event("20260101000001", { icnm: "손해배상 청구" })]) : e === "majorstock" ? ok([{ ...event("20260301000001"), rcept_dt: "2026-03-01", repror: "홍길동", stkrt: "7.1" }]) : none));
  const { text } = await call("opendart_major_events", { company: "삼성전자", events: ["소송", "감자", "부도", "대량보유"], from: "2024-01-01", to: "20261231" });
  assert.deepEqual([calls.length, calls[0].query.bgn_de, calls[0].query.end_de], [4, "20240101", "20261231"]);
  assert.equal(row(text, "사건의 명칭")!["내용"], "손해배상 청구");
  assert.match(text, /홍길동/);
  assert.match(text, /^이 기간에 없는 공시: .*감자.*부도/m);
  assert.match(text, /최초 접수일/);
});

test("증권신고서: 종류를 비우면 여섯 가지를 모두 찾는다", async () => {
  const calls = fakeDart((e) => (e === "estkRs" ? { status: "000", group: [{ title: "증권의종류", list: [event("20260101000001", { stksen: "보통주", slprc: "17,000" })] }] } : none));
  const { text } = await call("opendart_securities_registration", { company: "삼성전자" });
  assert.equal(new Set(calls.map((c) => c.endpoint)).size, 6);
  assert.equal(row(text, "보통주")!["모집(매출)가액"], "17,000");
  assert.match(text, /^이 기간에 없는 공시: .*합병/m);
});

// ── 공시 검색과 회사 개황 ──
test("공시 검색: 종류를 우리말로 고르고, 여러 회사는 최신순으로 합친다", async () => {
  const calls = fakeDart((_, q) => ok([filing(`감사보고서 (${q.corp_code})`, q.corp_code === HYNIX ? "20260402000001" : "20260301000001", { corp_code: q.corp_code, corp_name: q.corp_code === HYNIX ? "SK하이닉스" : "삼성전자", flr_nm: "가나회계법인" })], { total_count: 1, total_page: 1 }));
  const { text } = await call("opendart_search_disclosure", { company: "삼성전자, SK하이닉스", type: "감사보고서", from: "2026-01-01", to: "2026-12-31" });
  assert.deepEqual(calls.map((c) => [c.query.corp_code, c.query.pblntf_detail_ty, c.query.bgn_de]), [[SAMSUNG, "F001", "20260101"], [HYNIX, "F001", "20260101"]]);
  assert.ok(text.indexOf("SK하이닉스") < text.indexOf("| 삼성전자"), "나중에 낸 공시가 위에 있다");
  assert.match(text, /가나회계법인/);
  const all = fakeDart(() => none);
  await call("opendart_search_disclosure", { type: "주요사항보고서" });
  assert.equal(all[0].query.pblntf_ty, "B");
  const second = fakeDart((_, q) => ok(Array.from({ length: 30 }, (_, i) => filing(`공시 ${q.corp_code} ${i}`, `2026${String(1130 - i).padStart(4, "0")}0000${q.corp_code === HYNIX ? 2 : 1}`)), { total_count: 30, total_page: 1 }));
  const pages = await Promise.all([1, 2].map(async (page) => (await call("opendart_search_disclosure", { company: "삼성전자, SK하이닉스", page })).text));
  assert.ok(second.length && pages[0] !== pages[1]);
  assert.match(pages[1], /60건 가운데 21~40번째/);
  const filtered = fakeDart(() => none);
  await call("opendart_search_disclosure", { company: "삼성전자", to: "2024-12-31", final_only: true, market: "코스닥", page: 3 });
  const { bgn_de, end_de, last_reprt_at, corp_cls, page_no } = filtered[0].query;
  assert.deepEqual([bgn_de, end_de, last_reprt_at, corp_cls, page_no], ["20150101", "20241231", "Y", "K", "3"], "회사를 정했으면 2015년부터 본다. 몇 해 전에 낸 감사보고서를 없다고 하지 않는다");
  const days = (Date.parse(all[0].query.end_de.replace(/(\d{4})(\d\d)(\d\d)/, "$1-$2-$3")) - Date.parse(all[0].query.bgn_de.replace(/(\d{4})(\d\d)(\d\d)/, "$1-$2-$3"))) / 86400000;
  assert.ok(days > 0 && days <= 31, "회사를 정하지 않으면 석 달까지만 물을 수 있다");
});

test("회사 개황: 어떤 정기보고서와 감사보고서를 내는 회사인지도 보여 준다", async () => {
  fakeDart((e, q) => (e === "company" ? { status: "000", ...head({ corp_code: SAMSUNG, bsns_year: "2025", reprt_code: "11011" }), ceo_nm: "홍길동", acc_mt: "12" } : q.pblntf_ty === "A" ? ok(FILED) : ok([filing("감사보고서 (2025.12)", "20260401000001", { flr_nm: "가나회계법인" })])));
  const { text } = await call("opendart_get_company_info", { company: "삼성전자" });
  assert.equal(row(text, "대표자명")!["내용"], "홍길동");
  assert.match(text, /2026년 3분기보고서/);
  assert.match(text, /가나회계법인/);
});

// ── 묶으면서 잃은 것이 없는지 ──
const ALL_ITEMS = () => tools.get("opendart_report_items")!, DAY = { from: "2020-01-01", to: "2026-12-28" };
const enumOf = (tool: string, key: string): string[] => tools.get(tool)!.options(key);
/** 새 도구로 금감원의 모든 API 를 부르는 방법 */
const EVERY = () => [
  ["opendart_get_company_info", { company: SAMSUNG }], ["opendart_search_disclosure", { company: SAMSUNG }], ["opendart_xbrl_taxonomy", { sj_div: "BS1" }],
  ["opendart_financial_statements", { company: SAMSUNG, year: 2025, report: "사업보고서" }], ["opendart_financial_statements", { company: SAMSUNG, year: 2025, report: "사업보고서", statements: ["재무상태표"] }], ["opendart_financial_ratios", { company: SAMSUNG, year: 2025, report: "사업보고서" }],
  ...enumOf("opendart_report_items", "items").flatMap((i) => [2025, 2026].map((year) => ["opendart_report_items", { company: SAMSUNG, items: [i], year, report: "사업보고서" }])),
  ...enumOf("opendart_major_events", "events").map((e) => ["opendart_major_events", { company: SAMSUNG, events: [e], ...DAY }]),
  ...enumOf("opendart_securities_registration", "types").map((t) => ["opendart_securities_registration", { company: SAMSUNG, types: [t], ...DAY }]),
] as [string, object][];
const HEADER: Record<string, string> = { rcept_no: "20260310002820", corp_name: "가나전자", corp_code: SAMSUNG, stlm_dt: "2025-12-31", corp_cls: "Y" };
const valueOf = (key: string) => HEADER[key] ?? (key === "rcept_dt" ? "2025-03-10" : `«${key}»`);
const sample = (fields: [string, string][]) => Object.fromEntries(fields.map(([k]) => [k, valueOf(k)]));
function full(endpoint: string): object {
  const api = spec.apis[endpoint];
  if (api.sections) return { status: "000", group: api.sections.map((s) => ({ title: s.title, list: [sample(s.fields)] })) };
  if (endpoint === "company") return { status: "000", ...sample(api.fields) };
  const { nm, fscl_year, ofcps, mendng_totamt, ...rest } = sample(api.fields);
  if (/V2$/.test(endpoint)) return { status: "000", ...HEADER, group: [{ nm, fscl_year, ofcps, mendng_totamt, list: [rest] }] };
  return ok([sample(api.fields)], { total_count: 1, total_page: 1 });
}

test("새 도구 10개로 금감원의 JSON API 82개를 모두 부를 수 있고, 필수 인자를 빠뜨리지 않는다", async () => {
  const used = new Set<string>(), bad = new Set<string>();
  for (const answer of [full, () => none]) for (const [name, args] of EVERY()) {
    const calls = fakeDart(answer as (e: string) => object);
    await call(name, args);
    for (const c of calls) {
      used.add(c.endpoint);
      for (const [k, , required] of spec.apis[c.endpoint]?.params ?? [["명세에 없는 주소", "", true]]) if (required && !c.query[k]) bad.add(`${name} ${c.endpoint}: ${k}`);
    }
  }
  assert.deepEqual([...bad], []);
  assert.deepEqual(Object.entries(spec.apis).filter(([e, a]) => a.json && !used.has(e)).map(([e]) => e).filter((e) => e !== "fnlttSinglAcnt" && e !== "fnlttSinglIndx"), [], "한 회사용 API 두 개는 여러 회사용 API 로 대신한다");
});

test("새 도구도 받은 항목을 금감원이 정한 이름으로 빠짐없이 보여 준다", async () => {
  const bad = new Set<string>();
  for (const [name, args] of EVERY().filter(([n]) => /report_items|major_events|securities_registration/.test(n))) {
    const calls = fakeDart(full);
    const { text } = await call(name, args);
    const shown = pairs(text);
    assert.ok(text.includes("rcpNo=") && text.includes("20260310002820") && text.includes("가나전자"), `${name} ${JSON.stringify(args)}`);
    for (const { endpoint } of dataCalls(calls)) for (const [key, label] of spec.apis[endpoint].sections?.flatMap((s) => s.fields) ?? spec.apis[endpoint].fields) {
      if (!HEADER[key] && !shown.some(([l, v]) => l === label.replace("사 업부문", "사업부문") && v === valueOf(key))) bad.add(`${endpoint}: ${label}(${key})`);
    }
  }
  assert.deepEqual([...bad], []);
});

test("도구는 10개이고, 설명을 모두 합쳐도 짧다", () => {
  assert.equal(tools.size, 10);
  assert.ok(ALL_ITEMS());
  const size = [...tools.values()].reduce((n, t) => n + JSON.stringify(t.definition).length, 0);
  assert.ok(size < 15_000, `${size}자`);
  for (const t of tools.values()) {
    assert.ok(t.title && t.description.length > 20 && t.description.length < 1_000, t.name);
    assert.ok(!t.inputs.includes("api_key"), "인증키를 대화에 적게 하지 않는다");
  }
});

test("자본변동표만 골라도 합계 줄을 손익계산서의 누적으로 맞춘다", async () => {
  const line = (sj_div: string, extra: object) => ({ rcept_no: "20261116000001", corp_code: SAMSUNG, sj_div, sj_nm: sj_div === "SCE" ? "자본변동표" : "손익계산서", account_nm: "분기순이익", account_id: "ifrs-full_ProfitLoss", account_detail: "연결재무제표 [member]", currency: "KRW", ...extra });
  dart(() => ok([line("IS", { thstrm_amount: "75", thstrm_add_amount: "193", frmtrm_q_amount: "12", frmtrm_add_amount: "25" }), line("SCE", { thstrm_amount: "75", frmtrm_q_amount: "12" })]));
  const { text } = await call("opendart_financial_statements", { company: "삼성전자", statements: ["자본변동표"] });
  assert.deepEqual(Object.values(row(text, "분기순이익", "자본 합계")!).slice(2), ["193", "25"]);
  assert.ok(!text.includes("손익계산서"));
});

test("구분만 있고 금액이 '-' 인 줄은 없다는 뜻이므로 앞 보고서로 넘어가지 않는다", async () => {
  // 앞 보고서로 넘어가면 이미 갚은 기업어음을 남아 있는 것처럼 보여 주게 된다.
  const calls = dart((_, q) => ok([{ ...head(q), remndr_exprtn1: "잔여만기", remndr_exprtn2: "사모", sm: q.reprt_code === "11014" ? "-" : "10,000,000,000" }]));
  const { text } = await call("opendart_report_items", { company: "삼성전자", items: ["기업어음잔액"] });
  assert.equal(dataCalls(calls).length, 1);
  dart((_, q) => ok([{ ...head(q), isu_cmpny: "-", facvalu_totamt: q.reprt_code === "11014" ? "-" : "500" }]));
  assert.ok(!(await call("opendart_report_items", { company: "삼성전자", items: ["채무증권발행"] })).text.includes("500"), "올해 발행이 없으면 작년 발행을 올해 것처럼 보이게 하지 않는다");
  assert.match(text, /2026년 3분기보고서/);
  assert.ok(!text.includes("10,000,000,000"));
  // 구분만 있는 표를 보여 주면 0인지 못 읽은 것인지 알 수 없다(하이트진로로 AI 에게 시켜 보고 고침)
  assert.match(text, /값이 모두 '-' 입니다.*없다는 뜻/);
  assert.ok(!/\| 잔여만기 \|/.test(text));
});

test("공시가 아주 많아 목록이 잘린 회사도 예전 해의 사업보고서를 조회한다", async () => {
  const many = (total_page: number) => fakeDart((e, q) => (e === "list" ? ok(FILED, { total_page }) : staff(e, q)));
  let calls = many(2);
  await call("opendart_report_items", { company: "삼성전자", items: ["직원"], year: 2016 });
  assert.deepEqual(dataCalls(calls).map((c) => [c.query.bsns_year, c.query.reprt_code]), [["2016", "11011"]]);
  calls = many(1);
  const { text } = await call("opendart_report_items", { company: "삼성전자", items: ["직원"], year: 2016 });
  assert.deepEqual(dataCalls(calls), []);
  assert.match(text, /기록이 없습니다/);
});

test("자료가 없는 까닭을 찾다가 끊겨도 받은 자료는 보여 준다", async () => {
  fakeDart((e, q) => (e === "list" || e === "company" ? new Response("<html>", { status: 200 }) : q.corp_code === SAMSUNG ? staff(e, q) : none));
  const { text, isError } = await call("opendart_report_items", { company: "삼성전자, 카카오", items: ["직원"], year: 2025, report: "사업보고서" });
  assert.equal(isError, false);
  assert.ok(row(text, "삼성전자"));
  assert.match(text, /카카오: .*자료가 없습니다/);
});

test("재무제표: 여러 회사의 표를 볼 때 한 회사만 끊기면 나머지를 보여 준다", async () => {
  const line = (corp_code: string) => ({ rcept_no: "20260310002820", corp_code, sj_div: "BS", sj_nm: "재무상태표", account_nm: "자산총계", account_id: "a", account_detail: "-", thstrm_nm: "제 57 기", thstrm_amount: "10", currency: "KRW" });
  dart((_, q) => (q.corp_code === KAKAO ? new Response("<html>", { status: 200 }) : ok([line(q.corp_code)])));
  const { text, isError } = await call("opendart_financial_statements", { company: "삼성전자, 카카오", year: 2025, report: "사업보고서", statements: ["재무상태표", "현금흐름표"] });
  assert.equal(isError, false);
  assert.match(text, /# 재무제표 - 삼성전자/);
  assert.match(text, /조회하지 못한 것: 카카오/);
  dart((_, q) => ok([line(q.corp_code)]));
  assert.match((await call("opendart_financial_statements", { company: "삼성전자", year: 2025, report: "사업보고서", statements: ["현금흐름표"] })).text, /금감원 자료에 없는 것: 현금흐름표/);
});

test("재무제표: 1분기는 3개월이 곧 누적이라 누적 칸이 비어 있어도 금액을 보여 준다", async () => {
  const q1 = { reprt_code: "11013", thstrm_dt: "2026.01.01 ~ 2026.03.31", frmtrm_amount: "90" };
  dart(() => ok([acnt(SAMSUNG, "CFS", "매출액", "100", q1), acnt(HYNIX, "CFS", "매출액", "200", q1)]));
  const { text } = await call("opendart_financial_statements", { company: "삼성전자, SK하이닉스", year: 2026, report: "1분기보고서" });
  assert.equal(row(text, "SK하이닉스")!["매출액"], "200");
  assert.match(text, /\| 90 \|/);
});

test("AI 가 헷갈린 것을 설명에 적어 둔다", () => {
  const items = JSON.stringify(ALL_ITEMS().definition);
  assert.match(items, /감사시간은 감사용역/);
  assert.match(items, /핵심감사사항은 감사의견/);
});

// ── 독립 검토(2026-12-29)에서 나온 것 ──
const items = (company: string, args: object = {}) => call("opendart_report_items", { company, items: ["직원"], year: 2025, report: "사업보고서", ...args });

test("짧게 부른 이름이 비상장사와 똑같아도, 그 이름이 든 상장사가 있으면 확정하지 않는다", async () => {
  dart(staff);
  for (const [company, ...names] of [["POSCO", "POSCO홀딩스", "포스코"], ["유플러스", "LG유플러스"], ["이노텍", "LG이노텍"], ["롯데", "롯데지주"]]) {
    const { text, isError } = await items(company);
    assert.equal(isError, true, company);
    for (const name of names) assert.ok(text.includes(`| ${name} |`), `${company}: ${text}`);
  }
});

test("이름의 일부만 맞는 비상장사나 영문 이름만 같은 비상장사로 정하지 않는다", async () => {
  dart(staff);
  for (const company of ["타다", "르노삼성자동차", "LH", "KBS"]) assert.equal((await items(company)).isError, true, company);
});

test("없는 종목코드를 비슷한 코드로 바꾸지 않는다. 우선주 코드만 보통주로 본다", async () => {
  dart(staff);
  for (const company of ["1004", "005931"]) assert.equal((await items(company)).isError, true, company);
  const calls = dart(staff);
  await items("005935");
  await items("00088K");
  assert.deepEqual(dataCalls(calls).map((c) => c.query.corp_code), [SAMSUNG, "00160588"]);
});

test("이름이 같은 비상장사가 있거나 비상장사로 정했으면 그렇다고 적는다", async () => {
  dart(staff);
  assert.match((await items("에스엠")).text, /상장사\(041510\)로 조회했습니다.*이름이 같은 비상장사/);
  assert.match((await items("비바리퍼블리카")).text, /직원 현황/);
  assert.ok(!/비상장사/.test((await items("SK하이닉스")).text));
});

test("분기보고서에 구분만 있고 값이 빈 항목은 값이 있는 앞 보고서에서 찾는다", async () => {
  // 현대자동차 2026년 3분기보고서는 주식의 총수가 '합계', '비고' 두 줄뿐이고 값이 모두 '-' 이다(2026-12-29 확인).
  dart((_, q) => ok(q.reprt_code === "11014" ? [{ ...head(q), se: "합계", istc_totqy: "-" }, { ...head(q), se: "비고", istc_totqy: "-" }] : [{ ...head(q), se: "보통주", istc_totqy: "5,919,637,922" }]));
  const { text } = await call("opendart_report_items", { company: "삼성전자", items: ["주식총수"] });
  assert.match(text, /5,919,637,922/);
  assert.match(text, /2026년 3분기보고서 \(2026\.09\)에는 값이 없어/);
  // 어느 보고서에도 값이 없으면 자료가 없다고 하지 않고 비어 있다고 한다
  dart((_, q) => ok([{ ...head(q), stock_knd: "-", trmend_qy: "-" }]));
  const none = (await call("opendart_report_items", { company: "삼성전자", items: ["자기주식"] })).text;
  assert.match(none, /값이 비어 있음: 자기주식/);
  assert.ok(!/자료 없음/.test(none));
});

test("분기보고서에 적지 않는 항목은 반기나 사업보고서에서 찾는다", async () => {
  const calls = dart((_, q) => ok([{ ...head(q), drctr_co: "9" }]));
  const { text } = await call("opendart_report_items", { company: "삼성전자", items: ["사외이사"] });
  assert.deepEqual(dataCalls(calls).map((c) => c.query.reprt_code), ["11012"]);
  assert.match(text, /분기보고서에는 보통 적지 않는 항목/);
});

test("새 임원 보수 서식이 빈 줄로 오면 예전 서식도 찾아본다", async () => {
  dart((e, q) => (/V2$/.test(e) ? { status: "000", ...head(q), group: [{ nm: "-", list: [] }] } : ok([{ ...head(q), nm: "홍길동", mendng_totamt: "700,000,000" }])));
  assert.match((await call("opendart_report_items", { company: "삼성전자", items: ["보수상위5인"], year: 2026, report: "반기보고서" })).text, /홍길동/);
});

test("조회량: 한 요청이 금감원에 몰아서 묻지 않고, 접속이 끊기면 바로 멈춘다", async () => {
  let active = 0, most = 0, total = 0;
  const slow = (body: (url: URL) => object) => { active = most = total = 0; globalThis.fetch = (async (u: string | URL) => { total++; most = Math.max(most, ++active); await new Promise((r) => setTimeout(r, 1)); active--; return Response.json(body(new URL(String(u)))); }) as typeof fetch; };
  const all = tools.get("opendart_report_items")!.options("items");
  slow((u) => (u.pathname.endsWith("list.json") ? ok(FILED) : none));
  await call("opendart_report_items", { company: "삼성전자", items: all });
  assert.ok(most <= 4, `동시에 ${most}번`);
  assert.ok(total <= 100, `모두 ${total}번`);
  slow((u) => (u.pathname.endsWith("list.json") ? ok(FILED) : none));
  const many = Array.from({ length: 20 }, (_, i) => ["005930", "000660", "035720", "035420", "005380", "000270", "068270", "005490", "051910", "006400", "028260", "012330", "066570", "003550", "034730", "017670", "030200", "033780", "015760", "009150"][i]).join(",");
  const wide = await call("opendart_report_items", { company: many, items: ["보수상위5인", "이사감사개인별보수"] });
  assert.ok(total <= 150, `모두 ${total}번`);
  assert.equal(wide.isError, false);
  slow(() => none);
  await call("opendart_financial_ratios", { company: "005930,000660,035720,035420,005380,000270" });
  assert.ok(most <= 4, `동시에 ${most}번`);
  total = 0;
  globalThis.fetch = (async () => { total++; throw new TypeError("fetch failed: ECONNRESET"); }) as typeof fetch;
  const cut = await call("opendart_report_items", { company: "삼성전자", items: all, year: 2025, report: "사업보고서" });
  assert.equal(cut.isError, true);
  assert.ok(total <= 8, `끊긴 뒤에도 ${total}번 접속`);
});

test("재무제표: 결과에 기간을 적고, 결산월이 다른 회사를 비교할 때 줄마다 기간이 보인다", async () => {
  const half = (corp: string, from: string, to: string) => [acnt(corp, "CFS", "매출액", "100", { reprt_code: "11012", thstrm_dt: `${from} ~ ${to}`, thstrm_add_amount: "200", frmtrm_dt: "2025.01.01 ~ 2025.06.30", frmtrm_add_amount: "150" }), acnt(corp, "CFS", "자산총계", "900", { reprt_code: "11012", thstrm_dt: `${to} 현재`, frmtrm_dt: "2025.12.31 현재" })];
  dart(() => ok([...half(SAMSUNG, "2026.01.01", "2026.06.30"), ...half(HYNIX, "2026.04.01", "2026.09.30")]));
  const both = (await call("opendart_financial_statements", { company: "삼성전자, SK하이닉스", year: 2026, report: "반기보고서" })).text;
  assert.equal(row(both, "SK하이닉스")!["기준일"], "2026.09.30");
  assert.equal(row(both, "SK하이닉스")!["자산총계"], "900", "분기·반기에도 재무상태 금액이 나온다");
  assert.equal(row(both.slice(both.indexOf("## 손익")), "SK하이닉스")!["기간"], "2026.04.01 ~ 2026.09.30");
  dart(() => ok(half(SAMSUNG, "2026.01.01", "2026.06.30")));
  assert.match((await call("opendart_financial_statements", { company: "삼성전자", year: 2026, report: "반기보고서" })).text, /2026\.01\.01 ~ 2026\.06\.30/);
});

test("재무제표: 고른 구분이 없는 회사를 말없이 빼거나 자료가 없다고 하지 않는다", async () => {
  dart((e) => ok(e === "fnlttMultiAcnt" ? [acnt(SAMSUNG, "CFS", "매출액", "333"), acnt(SAMSUNG, "OFS", "매출액", "222"), acnt(HYNIX, "CFS", "매출액", "444")] : []));
  const both = (await call("opendart_financial_statements", { company: "삼성전자, SK하이닉스", year: 2025, basis: "별도" })).text;
  assert.ok(both.includes("222") && !both.includes("333") && !both.includes("444"));
  assert.match(both, /별도재무제표 자료가 없는 회사: SK하이닉스\(연결은 있음\)/);
  const line = { rcept_no: "20260310000004", corp_code: SAMSUNG, sj_div: "BS", sj_nm: "재무상태표", account_nm: "자산총계", account_id: "a", account_detail: "-", thstrm_amount: "10", currency: "KRW" };
  const calls = dart((_, q) => (q.fs_div === "CFS" ? ok([line]) : none));
  const only = (await call("opendart_financial_statements", { company: "삼성전자", year: 2025, basis: "별도", statements: ["재무상태표"] })).text;
  assert.match(only, /별도재무제표 자료가 없습니다\(연결은 있음\)/);
  assert.ok(!/순서로 늘어놓았습니다/.test(only), "보여 준 표가 없으면 표에 대한 설명도 없다");
  assert.deepEqual([...new Set(dataCalls(calls).map((c) => c.query.reprt_code))], ["11011"], "앞 보고서를 뒤지지 않는다");
  dart((_, q) => (q.fs_div === "OFS" ? ok([line]) : none));
  assert.match((await call("opendart_financial_statements", { company: "삼성전자", year: 2025, basis: "둘 다", statements: ["재무상태표", "자본변동표"] })).text, /금감원 자료에 없는 것: 연결재무제표, 자본변동표/);
});

test("재무제표와 재무지표도 앞 보고서로 넘어가면 그렇다고 적고, 다른 기간의 자료면 알린다", async () => {
  const ratio = (q: Record<string, string>, stlm_dt: string) => ok([{ corp_code: SAMSUNG, stlm_dt, idx_cl_nm: "안정성", idx_nm: "부채비율", idx_val: "30" }]);
  dart((_, q) => (q.reprt_code === "11014" ? none : ratio(q, "2026-06-30")));
  const text = (await call("opendart_financial_ratios", { company: "삼성전자", category: "안정성" })).text;
  assert.match(text, /2026년 3분기보고서 \(2026\.09\)에는 값이 없어/);
  assert.match(text, /연결·별도/, "금감원이 어느 쪽인지 알려 주지 않는다");
  dart((_, q) => ratio(q, "2026-03-31"));
  assert.match((await call("opendart_financial_ratios", { company: "삼성전자", category: "안정성" })).text, /다릅니다/);
  dart((_, q) => (q.reprt_code === "11014" ? none : ok([acnt(SAMSUNG, "CFS", "매출액", "1", { reprt_code: "11012", thstrm_dt: "2026.01.01 ~ 2026.06.30" })])));
  assert.match((await call("opendart_financial_statements", { company: "삼성전자" })).text, /2026년 3분기보고서 \(2026\.09\)에는 값이 없어/);
});

test("재무지표도 길면 나눠서 끝까지 볼 수 있고, 자료 없는 회사를 앞에 적는다", async () => {
  assert.ok(tools.get("opendart_financial_ratios")!.inputs.includes("part") && loadTools().get("opendart_multi_financial_index")!.inputs.includes("part"));
  dart((_, q) => ok([{ corp_code: SAMSUNG, stlm_dt: "2025-12-31", idx_cl_nm: q.idx_cl_code, idx_nm: "가", idx_val: "1" }]));
  const { text } = await call("opendart_financial_ratios", { company: "삼성전자, 카카오", year: 2025, report: "사업보고서" });
  assert.ok(text.indexOf("카카오:") < text.indexOf("| 분류 |"));
});

test("지분공시는 금감원이 최근 것만 주므로, 그보다 앞을 없다고 하지 않고 공시 검색으로 안내한다", async () => {
  // 삼성전자와 카카오의 응답 네 건이 모두 2025년 초부터였다(2026-12-28 조회).
  const hold = (rcept_dt: string) => ({ ...event(`${rcept_dt.replace(/-/g, "")}000001`), rcept_dt, repror: "홍길동", stkrt: "7.1" });
  fakeDart(() => ok([hold("2025-01-24"), hold("2026-03-01")]));
  const old = (await call("opendart_major_events", { company: "삼성전자", events: ["대량보유"], from: "2022-01-01", to: "2023-12-31" })).text;
  assert.ok(!/없는 공시/.test(old), old);
  assert.match(old, /2025-01-24/);
  assert.match(old, /opendart_search_disclosure/);
  assert.match((await call("opendart_major_events", { company: "삼성전자", events: ["대량보유"] })).text, /2건.*2025-01-24/);
  const before = (await loadTools().get("opendart_major_stockholding")!.call({ corp_code: SAMSUNG, bgn_de: "20220101", end_de: "20231231" })).text;
  assert.match(before, /2025-01-24/);
});

test("보고서 이름과 접수일을 읽기 좋게 적는다", async () => {
  dart(() => none);
  const { text } = await call("opendart_report_items", { company: "삼성전자", items: ["직원"] });
  assert.match(text, /2026년 3분기보고서 \(2026\.09\), 2026-11-16 접수/);
  assert.ok(!/\)\(/.test(text), text);
});
