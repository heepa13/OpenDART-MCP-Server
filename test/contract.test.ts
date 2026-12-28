/**
 * 도구가 금감원 명세를 지키는지 전수로 확인한다.
 * 2026-12-28 점검에서 없는 주소를 부르는 도구 8개, 이름표가 틀린 칸, 받아 놓고 버리는 항목이 나와 만들었다.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spec } from "@/lib/opendart/spec";
import { fakeDart, loadTools, none, pairs, type Args } from "./helpers";

const tools = loadTools();
const dartTools = [...tools.values()].filter((t) => /^opendart_/.test(t.name) && t.name !== "opendart_search_company");

/** 자료가 아니라 어느 보고서인지를 나타내는 항목. 표가 아니라 머리 줄에 쓴다. */
const HEADER: Record<string, string> = { rcept_no: "20260310002820", corp_name: "가나전자", corp_code: "00126380", stlm_dt: "2025-12-31", corp_cls: "Y" };
/** 날짜로 거르는 도구가 있어 접수일은 날짜 모양이어야 한다. */
const valueOf = (key: string) => (key === "rcept_dt" ? "2025-03-10" : `«${key}»`);
const sample = (fields: [string, string][]) => Object.fromEntries(fields.map(([k]) => [k, HEADER[k] ?? valueOf(k)]));

/** 명세의 모든 항목을 채운 응답 */
function full(endpoint: string): object {
  const api = spec.apis[endpoint];
  if (!api) return { status: "101", message: "부적절한 접근입니다." };
  const head = { status: "000", message: "정상" };
  if (api.sections) return { ...head, group: api.sections.map((s) => ({ title: s.title, list: [sample(s.fields)] })) };
  if (endpoint === "company") return { ...head, ...sample(api.fields) };
  if (/V2$/.test(endpoint)) {
    const all = sample(api.fields);
    const { nm, fscl_year, ofcps, mendng_totamt, ...rest } = all;
    return { ...head, ...HEADER, group: [{ nm, fscl_year, ofcps, mendng_totamt, list: [rest] }] };
  }
  return { ...head, page_no: 1, page_count: 20, total_count: 1, total_page: 1, list: [sample(api.fields)] };
}

const ARGS: Args = { corp_code: "00126380", bsns_year: "2025", reprt_code: "11011", bgn_de: "20200101", end_de: "20261228", sj_div: "BS1" };
const argsFor = (t: { inputs: string[] }) => Object.fromEntries(Object.entries(ARGS).filter(([k]) => t.inputs.includes(k)));

/** 재무제표는 기간별로 칸을 다시 짜고, 회사 개황·공시 목록은 정해진 양식이 있어 따로 시험한다. */
const OWN_LAYOUT = new Set(["opendart_single_financial_accounts", "opendart_multi_financial_accounts", "opendart_full_financial_statement", "opendart_single_financial_index", "opendart_multi_financial_index", "opendart_get_company_info", "opendart_search_disclosure"]);
/** 일부러 보여 주지 않는 항목. 늘릴 때는 까닭을 적는다. */
const HIDDEN: Record<string, string[]> = {
  xbrlTaxonomy: ["account_nm", "label_eng", "sj_div", "bsns_de"], // 영문 이름은 계정ID 와 겹치고, 줄이 500개가 넘어 줄인다
};

test("도구는 금감원 명세에 있는 주소만 부른다", async () => {
  const bad: string[] = [];
  for (const t of dartTools) {
    for (const empty of [false, true]) {
      const calls = fakeDart((e) => (empty && spec.apis[e] ? none : full(e)));
      await t.call(argsFor(t));
      for (const c of calls) if (!spec.apis[c.endpoint]) bad.push(`${t.name} → ${c.endpoint}`);
    }
  }
  assert.deepEqual([...new Set(bad)], []);
});

test("도구는 금감원이 필수로 정한 인자를 모두 보낸다", async () => {
  const bad: string[] = [];
  for (const t of dartTools) {
    const calls = fakeDart(full);
    await t.call(argsFor(t));
    for (const c of calls) for (const [k, , required] of spec.apis[c.endpoint]?.params ?? []) if (required && !c.query[k]) bad.push(`${t.name}: ${k}`);
  }
  assert.deepEqual([...new Set(bad)], []);
});

test("받은 항목은 금감원이 정한 이름으로 빠짐없이 보여 준다", async () => {
  const bad: string[] = [];
  const checked = new Set<string>();
  // 2026년으로도 불러야 새 임원 보수 서식(V2)까지 확인된다.
  for (const [t, bsns_year] of dartTools.filter((x) => !OWN_LAYOUT.has(x.name)).flatMap((x) => ["2025", "2026"].map((y) => [x, y] as const))) {
    const calls = fakeDart(full);
    const { text } = await t.call({ ...argsFor(t), ...(t.inputs.includes("bsns_year") ? { bsns_year } : {}) });
    const shown = pairs(text);
    for (const { endpoint } of calls) {
      checked.add(endpoint);
      const api = spec.apis[endpoint];
      for (const [key, name] of api?.sections?.flatMap((s) => s.fields) ?? api?.fields ?? []) {
        if (HEADER[key] || HIDDEN[endpoint]?.includes(key)) continue;
        const want = name.replace("사 업부문", "사업부문");
        if (!shown.some(([label, value]) => label === want && value === valueOf(key))) bad.push(`${t.name}: ${want}(${key})`);
      }
    }
  }
  assert.deepEqual([...new Set(bad)], []);
  assert.ok(checked.has("indvdlByPayV2") && checked.has("hmvAuditIndvdlBySttusV2"), "새 임원 보수 서식을 확인하지 않음");
});

test("표가 아닌 곳에 어느 회사의 어느 보고서인지와 원문 주소를 적는다", async () => {
  const bad: string[] = [];
  for (const t of dartTools.filter((x) => !OWN_LAYOUT.has(x.name) && x.inputs.includes("corp_code"))) {
    fakeDart(full);
    const { text } = await t.call(argsFor(t));
    if (!text.includes("가나전자") || !text.includes("https://dart.fss.or.kr/dsaf001/main.do?rcpNo=")) bad.push(t.name);
  }
  assert.deepEqual(bad, []);
});

test("금감원의 JSON API가 모두 도구에 연결돼 있다", async () => {
  const used = new Set<string>();
  for (const t of dartTools) {
    for (const empty of [false, true]) {
      const calls = fakeDart((e) => (empty ? none : full(e)));
      await t.call(argsFor(t));
      calls.forEach((c) => used.add(c.endpoint));
    }
  }
  const missing = Object.entries(spec.apis).filter(([e, a]) => a.json && !used.has(e)).map(([e, a]) => `${e} ${a.name}`);
  assert.deepEqual(missing, []);
});
