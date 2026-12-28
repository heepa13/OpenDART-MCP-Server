import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { getJson } from "@/lib/opendart/client";
import { lookupCompany } from "@/lib/opendart/corp";
import { someOrThrow, tryEach } from "@/lib/opendart/parallel";
import { amount, cell, isBlank, table, viewerUrl, type Row } from "@/lib/opendart/render";
import { filingName, monthOf, planReports, readReports, REPORTS, whyMissing, type Filing, type Found, type Plan, type ReportName } from "@/lib/opendart/reports";
import { pickCompanies, pickNotes, type Picked } from "@/lib/opendart/resolve";
import { FS_NAMES, ORDER_NOTE, renderStatements, unitOf } from "@/lib/opendart/statements";
import { fetchIndex, INDEX_CLASSES } from "../financial";
import { registerQuery } from "../shared";
import { company, joinParts, reportInputs } from "./common";

const SHEETS = { 재무상태표: ["BS"], 손익계산서: ["IS", "CIS"], 현금흐름표: ["CF"], 자본변동표: ["SCE"] };
type Sheet = keyof typeof SHEETS;
const BASES = ["연결", "별도", "둘 다"] as const;
type Basis = (typeof BASES)[number];

type Want = { year?: number; report?: ReportName };
/** 회사마다 낸 보고서 목록을 한 번씩 물어야 한다. 연도와 보고서를 정하고 회사가 많으면 목록 없이 바로 묻는다. */
const LOOK_UP_TO = 20;
const mostCompanies = ({ year, report }: Want) => (year && report ? 100 : LOOK_UP_TO);
const planAll = async (picked: Picked[], want: Want, apiKey: string) =>
  new Map(await Promise.all(picked.map(async (p) => [p.corp_code, await planReports(p.corp_code, want, apiKey, picked.length <= LOOK_UP_TO)] as const)));

const of = (rows: Row[], fs_div: string) => rows.filter((r) => r.fs_div === fs_div);

/** 볼 구분을 고른다. 연결이 기본이고, 종속회사가 없어 연결이 없는 회사는 별도를 보여 준다. 고른 구분이 없으면 비운다. */
function choose(rows: Row[], basis: Basis): string[] {
  const have = ["CFS", "OFS"].filter((div) => of(rows, div).length);
  if (basis === "둘 다") return have;
  if (basis === "별도") return have.filter((div) => div === "OFS");
  return have.slice(0, 1);
}

/** 주요 계정. 같은 보고서를 볼 회사는 한 번에 묻는다. */
const readKeyAccounts = (apiKey: string) => async (codes: string[], bsns_year: string, reprt_code: string) => {
  const data = await getJson("fnlttMultiAcnt", { corp_code: codes.join(","), bsns_year, reprt_code }, apiKey);
  // 당기순이익은 같은 줄이 두 번 온다.
  const once = new Map((data.list ?? []).map((r) => [JSON.stringify({ ...r, ord: "" }), r]));
  return Map.groupBy(once.values(), (r) => String(r.corp_code ?? lookupCompany(String(r.stock_code ?? ""))?.corp_code));
};

/** 고른 재무제표의 모든 계정. 회사마다, 연결과 별도마다 따로 물어야 한다. */
const readAllAccounts = (basis: Basis, apiKey: string) => async ([corp_code]: string[], bsns_year: string, reprt_code: string) => {
  const rows: Row[] = [];
  // 별도만 볼 때도 별도가 없으면 연결을 물어, 보고서에 재무제표가 아예 없는 것과 별도만 없는 것을 가린다.
  for (const fs_div of basis === "별도" ? ["OFS", "CFS"] : ["CFS", "OFS"]) {
    const data = await getJson("fnlttSinglAcntAll", { corp_code, bsns_year, reprt_code, fs_div }, apiKey);
    rows.push(...(data.list ?? []).map((r) => ({ ...r, fs_div })));
    if (basis !== "둘 다" && rows.length) break;
  }
  return new Map<string, Row[]>(rows.length ? [[corp_code, rows]] : []);
};

/** '2026.09.30 현재' → '2026.09.30', '2026.01.01 ~ 2026.09.30' 은 그대로 */
const when = (dt: unknown) => cell(String(dt ?? "").replace(/\s*현재\s*$/, ""));

function oneCompany(name: string, { data, filing, note }: Found<Row[]>, basis: Basis, sheets?: Sheet[]): string {
  const divs = choose(data, basis);
  const income = data.find((r) => r.sj_div !== "BS" && !isBlank(r.thstrm_dt)) ?? data.find((r) => !isBlank(r.thstrm_dt));
  const only = sheets?.flatMap((s) => SHEETS[s]);
  const absent = [
    ...(basis === "둘 다" ? ["CFS", "OFS"].filter((d) => !divs.includes(d)).map((d) => FS_NAMES[d]) : []),
    ...(sheets ?? []).filter((s) => divs.length && !data.some((r) => divs.includes(String(r.fs_div)) && SHEETS[s].includes(String(r.sj_div)))),
  ];
  return joinParts([
    `# 재무제표 - ${name}\n${[filingName(filing), income && `기간 ${when(income.thstrm_dt)}`, unitOf(data), `원문 ${viewerUrl(data[0].rcept_no)}`].filter(Boolean).join(", ")}`,
    note,
    divs.length > 0 && sheets && ORDER_NOTE,
    basis === "연결" && divs[0] === "OFS" && "연결재무제표가 없어 별도재무제표를 보여 줍니다.",
    ...divs.map((d) => { const text = renderStatements(of(data, d), filing.code, "###", only); return text && `## ${FS_NAMES[d]}\n\n${text}`; }),
    !divs.length && "별도재무제표 자료가 없습니다(연결은 있음). basis 를 연결로 조회하세요.",
    absent.length > 0 && `금감원 자료에 없는 것: ${absent.join(", ")}`,
    divs.length > 0 && !sheets && "주요 계정만 보여 준 것입니다. 모든 계정은 statements 에 재무상태표, 손익계산서, 현금흐름표, 자본변동표를 골라 조회하세요.",
  ]);
}

const STANDARD = ["유동자산", "비유동자산", "자산총계", "유동부채", "비유동부채", "부채총계", "자본금", "이익잉여금", "자본총계", "매출액", "영업이익", "법인세차감전 순이익", "당기순이익(손실)", "총포괄손익"];
/** 회사에 따라 '영업이익' 과 '영업이익(손실)' 로 다르게 온다. */
const plain = (name: unknown) => String(name).replace(/\(손실\)|\s/g, "");

/** 여러 회사를 회사마다 한 줄로 비교한다. 분기·반기 손익은 3개월이 아니라 누적을 쓴다. */
function compare(found: { name: string; got: Found<Row[]> }[], basis: Basis): string {
  const lines = found.flatMap(({ name, got }) => choose(got.data, basis).map((div) => ({ name, filing: got.filing, div, rows: of(got.data, div) })));
  const without = found.filter((f) => !lines.some((l) => l.name === f.name));

  const value = (r: Row | undefined, f: Filing, balance: boolean, current: boolean) => {
    if (!r) return undefined;
    const [quarter, toDate] = current ? [r.thstrm_amount, r.thstrm_add_amount] : [r.frmtrm_amount, r.frmtrm_add_amount];
    if (balance || f.code === REPORTS.사업보고서) return quarter;
    // 1분기는 3개월이 곧 누적이다.
    return isBlank(toDate) && f.code === REPORTS["1분기보고서"] ? quarter : toDate;
  };
  const block = (title: string, balance: boolean, current: boolean) => {
    const own = lines.map((l) => ({ ...l, rows: l.rows.filter((r) => (r.sj_div === "BS") === balance) })).filter((l) => l.rows.length);
    const order = (k: string) => { const i = STANDARD.findIndex((s) => plain(s) === k); return i < 0 ? STANDARD.length : i; };
    const columns = [...new Set(own.flatMap((l) => l.rows.map((r) => plain(r.account_nm))))].sort((a, b) => order(a) - order(b));
    if (!columns.length) return "";
    return `## ${title}\n\n${table(
      ["회사", "보고서", balance ? "기준일" : "기간", "구분", "통화", ...columns.map((k) => STANDARD[order(k)] ?? k)],
      own.map((l) => [
        cell(l.name), filingName(l.filing), when(l.rows[0][current ? "thstrm_dt" : "frmtrm_dt"]), l.div === "CFS" ? "연결" : "별도", cell(l.rows[0].currency),
        ...columns.map((k) => amount(value(l.rows.find((r) => plain(r.account_nm) === k), l.filing, balance, current))),
      ]),
    )}`;
  };
  return joinParts([
    `# 재무제표 비교\n회사 ${found.length - without.length}곳의 주요 계정. 분기·반기 손익은 누적 금액입니다. 결산월이 다르면 기간도 다르니 기간 칸을 확인하세요. 3개월 금액과 전전기는 회사를 하나만 넣으면 나옵니다.`,
    without.length > 0 && `별도재무제표 자료가 없는 회사: ${without.map((f) => `${f.name}(연결은 있음)`).join(", ")}`,
    block("재무상태 - 당기말", true, true),
    block("재무상태 - 전기말", true, false),
    block("손익 - 당기", false, true),
    block("손익 - 전기(분기·반기는 전년 같은 기간)", false, false),
    `## 원문\n${found.map(({ name, got }) => `- ${name}: ${viewerUrl(got.data[0].rcept_no)}${got.note && ` ${got.note}`}`).join("\n")}`,
  ]);
}

const explain = (picked: Picked[], plans: Map<string, Plan>, apiKey: string) =>
  Promise.all(picked.map(async (p) => `${p.corp_name}: ${await whyMissing(p.corp_code, plans.get(p.corp_code)!, apiKey)}`));
const inOrderOf = <T>(picked: Picked[], found: Map<string, Found<T>>) => picked.flatMap((p) => { const got = found.get(p.corp_code); return got ? [{ name: p.corp_name, got }] : []; });

export function registerStatements(server: McpServer) {
  registerQuery(server, "opendart_financial_statements", {
    title: "재무제표",
    description: "매출액, 영업이익, 순이익, 자산·부채·자본 등 재무제표를 조회한다. 회사 하나는 주요 계정을, statements 를 고르면 그 표의 모든 계정을 보여 준다. 여러 회사는 한 표로 비교한다. 상장사와 사업보고서를 내는 비상장사만 있다",
    input: {
      company,
      ...reportInputs,
      basis: z.enum(BASES).default("연결").describe("연결재무제표가 없는 회사는 별도를 보여 준다"),
      statements: z.array(z.enum(Object.keys(SHEETS) as [Sheet, ...Sheet[]])).optional().describe("모든 계정을 볼 표. 비우면 주요 계정만. 회사는 5곳까지"),
    },
    paged: true,
    keyless: true,
  }, async ({ company, year, report, basis, statements }, apiKey) => {
    const all = Boolean(statements?.length);
    const picked = await pickCompanies(company, all ? 5 : mostCompanies({ year, report }), apiKey);
    const plans = await planAll(picked, { year, report }, apiKey);
    // 모든 계정은 회사마다 따로 묻는다. 한 회사가 끊겨도 나머지는 보여 준다. 접수번호로 어느 연월 보고서인지 안다.
    const each = all
      ? someOrThrow(await tryEach(picked, (p) => readReports(new Map([[p.corp_code, plans.get(p.corp_code)!]]), readAllAccounts(basis, apiKey), (rows, plan) => plan.receipts.get(String(rows[0].rcept_no)))))
      : [];
    const failed = each.filter((o) => o.failed);
    const found = all ? new Map(each.flatMap((o) => [...(o.result ?? [])])) : await readReports(plans, readKeyAccounts(apiKey), (rows) => monthOf(rows[0].thstrm_dt));

    const have = inOrderOf(picked, found);
    const one = all || picked.length === 1;
    return joinParts([
      ...pickNotes(picked),
      ...await explain(picked.filter((p) => !found.has(p.corp_code) && !failed.some((o) => o.item === p)), plans, apiKey),
      failed.length > 0 && `조회하지 못한 것: ${failed.map((o) => o.item.corp_name).join(", ")}. ${failed[0].failed}`,
      ...(one ? have.map((h) => oneCompany(h.name, h.got, basis, all ? statements : undefined)) : have.length ? [compare(have, basis)] : []),
    ]);
  });

  registerQuery(server, "opendart_financial_ratios", {
    title: "재무지표",
    description: "수익성, 안정성, 성장성, 활동성 지표(ROE, 부채비율, 매출액증가율 등)를 조회한다. 금감원이 계산한 값이고 여러 회사를 나란히 비교한다. 2023년 3분기보고서부터 있다",
    input: { company, ...reportInputs, category: z.enum(Object.values(INDEX_CLASSES) as [string, ...string[]]).optional().describe("비우면 네 가지 모두") },
    paged: true,
    keyless: true,
  }, async ({ company, year, report, category }, apiKey) => {
    const picked = await pickCompanies(company, mostCompanies({ year, report }), apiKey);
    const plans = await planAll(picked, { year, report }, apiKey);
    const idx_cl_code = Object.keys(INDEX_CLASSES).find((k) => INDEX_CLASSES[k as keyof typeof INDEX_CLASSES] === category);
    const found = await readReports(plans, async (codes, bsns_year, reprt_code) =>
      Map.groupBy(await fetchIndex("fnlttCmpnyIndx", { corp_code: codes.join(","), bsns_year, reprt_code, idx_cl_code }, apiKey), (r) => String(r.corp_code)), (rows) => monthOf(rows[0].stlm_dt));

    const have = inOrderOf(picked, found);
    const kinds = Map.groupBy(have.flatMap((h) => h.got.data), (r) => `${r.idx_cl_nm}|${r.idx_nm}`);
    const value = (rows: Row[], r: Row) => cell(rows.find((x) => x.idx_nm === r.idx_nm && x.idx_cl_nm === r.idx_cl_nm)?.idx_val);
    const missing = await explain(picked.filter((p) => !found.has(p.corp_code)), plans, apiKey);
    return joinParts([
      ...pickNotes(picked),
      ...missing.map((m) => `${m} 금감원은 2023년 3분기보고서부터 재무지표를 제공합니다.`),
      have.length > 0 && [
        "## 재무지표",
        ...have.map((h) => `${h.name}: ${filingName(h.got.filing)}, 기준일 ${cell(h.got.data[0].stlm_dt)}${h.got.note && `. ${h.got.note}`}`),
        "금감원이 계산한 값이며 연결·별도 가운데 어느 쪽인지는 자료에 없습니다.",
        "",
        table(["분류", "지표", ...have.map((h) => cell(h.name))], [...kinds.values()].map(([r]) => [cell(r.idx_cl_nm), cell(r.idx_nm), ...have.map((h) => value(h.got.data, r))])),
      ].join("\n"),
    ]);
  });
}
