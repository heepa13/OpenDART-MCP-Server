import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { getJson, isNoData } from "@/lib/opendart/client";
import { companyName, lookupCompany } from "@/lib/opendart/corp";
import { cell, dashDate, fieldTable, reportName, table, viewerUrl, type Row } from "@/lib/opendart/render";
import { getApi } from "@/lib/opendart/spec";
import { FS_NAMES, ORDER_NOTE, renderStatements, unitOf } from "@/lib/opendart/statements";
import { inputs, registerQuery } from "./shared";

const report = { bsns_year: inputs.year, reprt_code: inputs.report };
const fsDivOptional = z.enum(["CFS", "OFS"]).optional().describe("CFS=연결재무제표, OFS=별도재무제표. 비우면 둘 다");

const PERIOD_NOTE = "분기·반기 손익은 3개월과 누적을 나눠 보여 준다";

export const INDEX_CLASSES = { M210000: "수익성", M220000: "안정성", M230000: "성장성", M240000: "활동성" };
const indexClass = z.enum(Object.keys(INDEX_CLASSES) as [string, ...string[]]).optional()
  .describe(`${Object.entries(INDEX_CLASSES).map(([k, v]) => `${k}=${v}`).join(", ")}. 비우면 네 가지 모두`);

/** 연결과 별도를 나눠 보여 준다. */
function accountsByBasis(rows: Row[], reportCode: string, heading: string): string {
  return ["CFS", "OFS"].flatMap((div) => {
    const own = rows.filter((r) => r.fs_div === div);
    return own.length ? [`${heading} ${FS_NAMES[div]}\n\n${renderStatements(own, reportCode, `${heading}#`)}`] : [];
  }).join("\n\n");
}

const codesOf = (list: string) => list.split(",").map((c) => c.trim()).filter(Boolean);

/** 지표 분류마다 따로 조회해야 해서, 분류를 정하지 않으면 네 번 불러 합친다. */
export async function fetchIndex(endpoint: string, args: { corp_code: string; bsns_year: string; reprt_code: string; idx_cl_code?: string }, apiKey: string): Promise<Row[]> {
  const classes = args.idx_cl_code ? [args.idx_cl_code] : Object.keys(INDEX_CLASSES);
  const results = await Promise.all(classes.map((idx_cl_code) => getJson(endpoint, { ...args, idx_cl_code }, apiKey)));
  return results.flatMap((d) => d.list ?? []);
}

const noIndex = (args: { bsns_year: string; reprt_code: string }) =>
  `${reportName(args.bsns_year, args.reprt_code)}의 재무지표가 없습니다. 금감원은 2023년 3분기보고서부터 재무지표를 제공합니다.`;

export function registerFinancialTools(server: McpServer) {
  registerQuery(server, "opendart_single_financial_accounts", {
    title: "단일회사 주요계정 (Single Company Key Accounts)",
    description: `한 회사의 매출액, 영업이익, 당기순이익, 자산·부채·자본총계 등 주요 계정. ${PERIOD_NOTE}. 모든 계정이 필요하면 opendart_full_financial_statement`,
    input: { corp_code: inputs.corpCode, ...report, fs_div: fsDivOptional },
  }, async ({ fs_div, ...args }, apiKey) => {
    const data = await getJson("fnlttSinglAcnt", args, apiKey);
    const all = data.list ?? [];
    const name = `${companyName(args.corp_code)}, ${reportName(args.bsns_year, args.reprt_code)}`;
    if (isNoData(data)) return `${name}의 주요계정이 없습니다. 사업보고서를 내지 않는 회사이거나 아직 제출하지 않았을 수 있습니다.`;
    const rows = fs_div ? all.filter((r) => r.fs_div === fs_div) : all;
    if (!rows.length) return `${name}에는 ${FS_NAMES[fs_div!]}가 없습니다. fs_div 를 비우고 다시 조회하세요.`;
    return `## 단일회사 주요계정\n${name}, ${unitOf(rows)}, 원문 ${viewerUrl(rows[0].rcept_no)}\n\n${accountsByBasis(rows, args.reprt_code, "###")}`;
  });

  registerQuery(server, "opendart_multi_financial_accounts", {
    title: "다중회사 주요계정 (Multi-Company Key Accounts)",
    description: `여러 회사(최대 100곳)의 주요 계정을 회사마다 표로 나눠 보여 준다. ${PERIOD_NOTE}`,
    input: { corp_code: inputs.corpCodes, ...report, fs_div: fsDivOptional },
    paged: true,
  }, async ({ fs_div, ...args }, apiKey) => {
    const data = await getJson("fnlttMultiAcnt", args, apiKey);
    const codeOf = (r: Row) => String(r.corp_code ?? lookupCompany(String(r.stock_code ?? ""))?.corp_code ?? r.stock_code);
    const received = data.list ?? [];
    const rows = received.filter((r) => !fs_div || r.fs_div === fs_div);
    const requested = codesOf(args.corp_code);
    // 회사별로 묶어 회사명을 붙인다. 묶지 않으면 여러 회사의 줄이 이어져 숫자를 다른 회사에 짝지을 수 있다.
    const groups = Map.groupBy(rows, codeOf);
    const sections = requested.filter((c) => groups.has(c)).map((code) => {
      const own = groups.get(code)!;
      return `## ${companyName(code)} (고유번호 ${code}, 종목코드 ${cell(own[0].stock_code)})\n${unitOf(own)}, 원문 ${viewerUrl(own[0].rcept_no)}\n\n${accountsByBasis(own, args.reprt_code, "###")}`;
    });
    const answered = new Set(received.map(codeOf));
    const names = (codes: string[]) => codes.map((c) => `${companyName(c)}(${c})`).join(", ");
    // 받은 자료를 fs_div 로 걸러 냈을 뿐인 회사를 자료가 없다고 하면 안 된다.
    const otherBasis = requested.filter((c) => !groups.has(c) && answered.has(c));
    const missing = requested.filter((c) => !answered.has(c));
    return [
      `# 다중회사 주요계정 - ${reportName(args.bsns_year, args.reprt_code)}\n회사 ${sections.length}곳. 숫자를 옮길 때는 회사명 머리를 확인하세요.`,
      ...sections,
      ...(otherBasis.length ? [`${FS_NAMES[fs_div!]}가 없는 회사: ${names(otherBasis)}. fs_div 를 비우고 조회하면 다른 재무제표를 볼 수 있습니다.`] : []),
      ...(missing.length ? [`자료가 없는 회사: ${names(missing)}`] : []),
    ].join("\n\n");
  });

  registerQuery(server, "opendart_full_financial_statement", {
    title: "단일회사 전체 재무제표 (Full Financial Statement)",
    description: `한 회사의 재무상태표, 손익계산서, 포괄손익계산서, 현금흐름표, 자본변동표의 모든 계정. ${PERIOD_NOTE}. 분량이 많으니 주요 계정만 필요하면 opendart_single_financial_accounts`,
    input: {
      corp_code: inputs.corpCode,
      ...report,
      fs_div: z.enum(["CFS", "OFS"]).default("CFS").describe("CFS=연결재무제표(기본값), OFS=별도재무제표"),
    },
    paged: true,
  }, async (args, apiKey) => {
    const data = await getJson("fnlttSinglAcntAll", args, apiKey);
    const name = `${companyName(args.corp_code)}, ${reportName(args.bsns_year, args.reprt_code)}, ${FS_NAMES[args.fs_div]}`;
    if (isNoData(data)) {
      const other = args.fs_div === "CFS" ? "연결 대상 종속회사가 없는 회사라면 fs_div 를 OFS 로 조회하세요. " : "";
      return `${name} 자료가 없습니다. ${other}금감원은 상장사와 사업보고서를 내는 비상장사의 재무제표만 제공합니다.`;
    }
    const rows = data.list ?? [];
    return `## 전체 재무제표\n${name}, ${unitOf(rows)}, 원문 ${viewerUrl(rows[0]?.rcept_no)}\n${ORDER_NOTE}\n\n${renderStatements(rows, args.reprt_code)}`;
  });

  registerQuery(server, "opendart_single_financial_index", {
    title: "단일회사 주요 재무지표 (Financial Indicators)",
    description: "한 회사의 수익성, 안정성, 성장성, 활동성 지표. 금감원이 계산한 값이며 2023년 3분기보고서부터 있다",
    input: { corp_code: inputs.corpCode, ...report, idx_cl_code: indexClass },
  }, async (args, apiKey) => {
    const rows = await fetchIndex("fnlttSinglIndx", args, apiKey);
    if (!rows.length) return noIndex(args);
    return `## 주요 재무지표\n${companyName(args.corp_code)}, ${reportName(args.bsns_year, args.reprt_code)}, 기준일 ${cell(rows[0].stlm_dt)}\n\n${table(["분류", "지표", "값"], rows.map((r) => [cell(r.idx_cl_nm), cell(r.idx_nm), cell(r.idx_val)]))}`;
  });

  registerQuery(server, "opendart_multi_financial_index", {
    title: "다중회사 주요 재무지표 (Multi-Company Indicators)",
    description: "여러 회사(최대 100곳)의 재무지표를 회사별 칸으로 나란히 비교한다. 2023년 3분기보고서부터 있다",
    input: { corp_code: inputs.corpCodes, ...report, idx_cl_code: indexClass },
    paged: true,
  }, async (args, apiKey) => {
    const rows = await fetchIndex("fnlttCmpnyIndx", args, apiKey);
    if (!rows.length) return noIndex(args);
    const have = new Set(rows.map((r) => String(r.corp_code)));
    const codes = codesOf(args.corp_code).filter((c) => have.has(c));
    const missing = codesOf(args.corp_code).filter((c) => !have.has(c)).map((c) => `${companyName(c)}(${c})`);
    const lines = [...Map.groupBy(rows, (r) => `${r.idx_cl_nm}|${r.idx_nm}`).values()].map((own) => [
      cell(own[0].idx_cl_nm),
      cell(own[0].idx_nm),
      ...codes.map((c) => cell(own.find((r) => r.corp_code === c)?.idx_val)),
    ]);
    return [
      `## 다중회사 재무지표\n${reportName(args.bsns_year, args.reprt_code)}`,
      ...(missing.length ? [`자료가 없는 회사: ${missing.join(", ")}`] : []),
      table(["분류", "지표", ...codes.map(companyName)], lines),
    ].join("\n\n");
  });

  registerXbrlTaxonomy(server);
}

export function registerXbrlTaxonomy(server: McpServer, keyless = false) {
  registerQuery(server, "opendart_xbrl_taxonomy", {
    title: "XBRL 표준계정 목록 (XBRL Taxonomy)",
    description: "금감원이 정한 재무제표 양식별 표준 계정ID와 한글 계정명. 특정 회사의 자료가 아니다",
    input: {
      sj_div: z.enum(["BS1", "BS2", "BS3", "BS4", "IS1", "IS2", "IS3", "IS4", "CIS1", "CIS2", "CIS3", "CIS4", "DCIS1", "DCIS2", "DCIS3", "DCIS4", "DCIS5", "DCIS6", "DCIS7", "DCIS8", "CF1", "CF2", "CF3", "CF4", "SCE1", "SCE2"])
        .describe("홀수=연결, 짝수=별도. BS=재무상태표(1·2 유동/비유동, 3·4 유동성배열), IS=별개의 손익계산서(1·2 기능별, 3·4 성격별), CIS=포괄손익계산서, DCIS=단일 포괄손익계산서, CF=현금흐름표(1·2 직접법, 3·4 간접법), SCE=자본변동표"),
    },
    paged: true,
    keyless,
  }, async (args, apiKey) => {
    const data = await getJson("xbrlTaxonomy", args, apiKey);
    if (isNoData(data)) return `${args.sj_div} 양식의 계정이 없습니다.`;
    const rows = data.list ?? [];
    // 영문 이름은 계정ID 와 겹치고 줄이 수백 개라 뺀다.
    const fields = getApi("xbrlTaxonomy").fields.filter(([k]) => ["account_id", "label_kor", "data_tp", "ifrs_ref"].includes(k));
    return `## XBRL 표준계정 - ${args.sj_div}\n기준일 ${dashDate(rows[0]?.bsns_de)}, 계정 ${rows.length}개\n\n${fieldTable(rows, fields)}`;
  });
}
