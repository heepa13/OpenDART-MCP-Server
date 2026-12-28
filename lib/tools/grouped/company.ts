import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { getJson, isNoData } from "@/lib/opendart/client";
import { OpenDartNetworkError } from "@/lib/opendart/errors";
import { cell, dashDate, viewerUrl, type Row } from "@/lib/opendart/render";
import { daysBefore, filingName, planReports, today } from "@/lib/opendart/reports";
import { pickCompanies, pickNotes, type Picked } from "@/lib/opendart/resolve";
import { companyTable, disclosureTable } from "../company";
import { registerQuery } from "../shared";
import { company, joinParts, periodInputs, ymd } from "./common";

/** 어떤 보고서를 내는 회사인지. 정기보고서를 내야 재무제표와 정기보고서 항목을 조회할 수 있다. */
async function filings(corp_code: string, apiKey: string): Promise<string> {
  const { newest } = await planReports(corp_code, {}, apiKey);
  const audits = await getJson("list", { corp_code, bgn_de: "20150101", end_de: today(), pblntf_ty: "F", page_count: "10" }, apiKey);
  const audit: Row | undefined = audits.list?.find((r) => /감사보고서/.test(String(r.report_nm)));
  return [
    newest
      ? `- 정기보고서: 가장 최근에 낸 것은 ${filingName(newest)}, ${dashDate(newest.filed)} 접수`
      : "- 정기보고서: 2015년 이후 낸 것이 없음. 재무제표와 정기보고서 항목은 조회할 수 없음",
    audit
      ? `- 외부감사 공시: ${cell(audit.report_nm)}, 제출인 ${cell(audit.flr_nm)}, ${dashDate(audit.rcept_dt)} 접수, 원문 ${viewerUrl(audit.rcept_no)}`
      : `- 외부감사 공시: 없음${newest ? "(정기보고서를 내는 회사의 감사보고서는 사업보고서에 붙어 있음)" : ""}`,
  ].join("\n");
}

/** 공시 종류. 큰 분류는 pblntf_ty, 자주 찾는 보고서는 pblntf_detail_ty 로 묻는다. */
const TYPES: Record<string, string> = {
  정기공시: "A", 주요사항보고서: "B", 발행공시: "C", 지분공시: "D", 기타공시: "E", 외부감사: "F", 펀드공시: "G", 자산유동화: "H", 거래소공시: "I", 공정위공시: "J",
  사업보고서: "A001", 반기보고서: "A002", 분기보고서: "A003", 감사보고서: "F001", 연결감사보고서: "F002", 대량보유: "D001", 임원주요주주소유: "D002",
  의결권대리행사권유: "D003", 공개매수: "D004", 주주총회소집: "E006", 수시공시: "I001", 공정공시: "I002", 대규모내부거래: "J001",
};
const MARKET: Record<string, string> = { 유가증권: "Y", 코스닥: "K", 코넥스: "N", 기타: "E" };

export function registerCompany(server: McpServer) {
  registerQuery(server, "opendart_get_company_info", {
    title: "회사 개황",
    description: "대표자, 주소, 업종코드, 설립일, 결산월, 시장, 사업자·법인등록번호와, 정기보고서나 감사보고서를 내는 회사인지를 보여 준다",
    input: { company },
    keyless: true,
  }, async ({ company }, apiKey) => {
    const picked = await pickCompanies(company, 10, apiKey);
    const sections = await Promise.all(picked.map(async (p) => {
      const data = await getJson("company", { corp_code: p.corp_code }, apiKey);
      if (isNoData(data)) return `${p.corp_name}: 금감원에 기업개황이 없습니다.`;
      const reports = await filings(p.corp_code, apiKey).catch((e) => {
        if (e instanceof OpenDartNetworkError) return `- 통신 문제로 확인하지 못했습니다. ${e.message}`;
        throw e;
      });
      return `${companyTable(data)}\n\n낸 보고서\n${reports}`;
    }));
    return joinParts([...pickNotes(picked), ...sections]);
  });

  registerQuery(server, "opendart_search_disclosure", {
    title: "공시 검색",
    description: "DART 공시 목록을 기간과 종류로 찾는다. 제출인(외부감사 공시는 감사인), 정정 여부, 원문 접수번호를 보여 준다. 여러 회사를 넣으면 최신순으로 합친다",
    input: {
      company: company.optional().describe("회사 이름, 종목코드 또는 고유번호. 쉼표로 10곳까지. 비우면 모든 회사(기간은 석 달까지)"),
      type: z.enum(Object.keys(TYPES) as [string, ...string[]]).optional().describe("공시 종류. 비우면 모두"),
      from: periodInputs.from.describe("시작일(2026-01-31). 비우면 2015년부터, 회사를 넣지 않았으면 종료일에서 7일 전"),
      to: periodInputs.to,
      final_only: z.boolean().default(false).describe("정정이 여러 번이면 마지막 보고서만"),
      market: z.enum(Object.keys(MARKET) as [string, ...string[]]).optional(),
      page: z.number().int().min(1).default(1),
      count: z.number().int().min(1).max(100).default(20).describe("한 쪽 건수"),
    },
    keyless: true,
  }, async ({ company, type, from, to, final_only, market, page, count }, apiKey) => {
    const picked = company ? await pickCompanies(company, 10, apiKey) : [undefined];
    const kind = type && TYPES[type];
    const merged = picked.length > 1;
    if (merged && page * count > 100) throw new Error("여러 회사를 합친 목록은 최근 100건까지만 볼 수 있습니다. 회사를 하나만 넣거나 기간을 좁히세요.");
    const end_de = to ? ymd(to) : today();
    const query = {
      bgn_de: from ? ymd(from) : company ? "20150101" : daysBefore(end_de, 7),
      end_de,
      ...(kind && (kind.length === 1 ? { pblntf_ty: kind } : { pblntf_detail_ty: kind })),
      last_reprt_at: final_only ? "Y" : undefined,
      corp_cls: market && MARKET[market],
      page_no: String(merged ? 1 : page),
      page_count: String(merged ? 100 : count),
    };
    const lists = await Promise.all(picked.map((p) => getJson("list", { corp_code: p?.corp_code, ...query }, apiKey)));
    const rows = lists.flatMap((d) => d.list ?? []).sort((a, b) => (merged ? String(b.rcept_no).localeCompare(String(a.rcept_no)) : 0));
    const total = lists.reduce((n, d) => n + Number(d.total_count ?? 0), 0);
    const names = picked.flatMap((p) => (p ? [p] : [])) as Picked[];
    const period = `${dashDate(query.bgn_de)} ~ ${dashDate(query.end_de)}`;
    const start = (page - 1) * count;
    const shown = merged ? rows.slice(start, start + count) : rows;
    if (!shown.length) return joinParts([...pickNotes(names), `${period}에 ${type ? `'${type}' ` : ""}공시가 없습니다. 기간(from, to)과 종류(type)를 바꿔 보세요.`]);
    const where = merged ? `${total}건 가운데 ${start + 1}~${start + shown.length}번째` : `${total}건 가운데 ${page}/${lists[0].total_page}쪽`;
    return joinParts([...pickNotes(names), disclosureTable(`${period}, ${where}`, shown)]);
  });
}
