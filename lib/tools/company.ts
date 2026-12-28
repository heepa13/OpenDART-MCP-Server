import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { getJson, isNoData, type DartResponse } from "@/lib/opendart/client";
import { MARKETS } from "@/lib/opendart/corp";
import { cell, dashDate, fieldList, table, viewerUrl, type Row } from "@/lib/opendart/render";
import { getApi } from "@/lib/opendart/spec";
import { inputs, registerQuery } from "./shared";

/** 비고 글자 가운데 자료를 쓸 때 알아야 하는 것. 나머지(유·코·넥·채·공)는 소관 기관 구분이다. */
const REMARKS: Record<string, string> = { 정: "이후 정정신고 있음", 철: "철회됨", 연: "연결 포함" };
const remarks = (rm: unknown) => [...String(rm ?? "")].flatMap((c) => REMARKS[c] ?? []).join(", ") || "-";

export function companyTable(data: DartResponse): string {
  const shown = { ...data, corp_cls: MARKETS[String(data.corp_cls)] ?? "기타(비상장 또는 상장폐지)", est_dt: dashDate(data.est_dt), acc_mt: data.acc_mt && `${data.acc_mt}월` };
  return `## ${cell(data.corp_name)}\n\n${fieldList(shown, getApi("company").fields)}`;
}

export function disclosureTable(where: string, list: Row[]): string {
  const rows = list.map((r) => [
    dashDate(r.rcept_dt),
    `${cell(r.corp_name)} (${MARKETS[String(r.corp_cls)] ?? "기타"})`,
    cell(r.report_nm),
    cell(r.flr_nm),
    remarks(r.rm),
    cell(r.rcept_no),
  ]);
  return `## 공시검색\n${where}. 원문 주소는 ${viewerUrl("")} 뒤에 접수번호를 붙입니다.\n\n${table(["접수일", "회사", "보고서명", "제출인", "비고", "접수번호"], rows)}`;
}

export function registerCompanyTools(server: McpServer) {
  registerQuery(server, "opendart_get_company_info", {
    title: "기업개황 (Company Info)",
    description: "회사의 대표자, 주소, 업종코드, 설립일, 결산월, 시장 구분, 사업자등록번호 등 기본 정보",
    input: { corp_code: inputs.corpCode },
  }, async (args, apiKey) => {
    const data = await getJson("company", args, apiKey);
    if (isNoData(data)) return `고유번호 ${args.corp_code} 회사가 없습니다. opendart_search_company 로 고유번호를 찾으세요.`;
    return companyTable(data);
  });

  registerQuery(server, "opendart_search_disclosure", {
    title: "공시검색 (Search Disclosures)",
    description: "기간과 유형으로 공시를 찾아 접수번호를 확인한다. 외부감사 공시(F)는 제출인이 감사인이다. 회사를 정하지 않으면 한 번에 3개월까지만 조회할 수 있다",
    input: {
      corp_code: inputs.corpCode.optional(),
      bgn_de: inputs.date.optional().describe("시작일(YYYYMMDD). 비우면 종료일 하루만 조회한다"),
      end_de: inputs.date.optional().describe("종료일(YYYYMMDD). 비우면 오늘"),
      last_reprt_at: z.enum(["Y", "N"]).optional().describe("Y=정정이 여러 번이면 마지막 보고서만, N=모두(기본값)"),
      pblntf_ty: z.enum(["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"]).optional().describe("A=정기공시, B=주요사항보고, C=발행공시, D=지분공시, E=기타공시, F=외부감사관련, G=펀드공시, H=자산유동화, I=거래소공시, J=공정위공시"),
      pblntf_detail_ty: z.string().optional().describe("상세 유형. 예: A001=사업보고서, A002=반기보고서, A003=분기보고서, B001=주요사항보고서, F001=감사보고서, F002=연결감사보고서"),
      corp_cls: z.enum(["Y", "K", "N", "E"]).optional().describe("Y=유가증권, K=코스닥, N=코넥스, E=기타"),
      sort: z.enum(["date", "crp", "rpt"]).optional().describe("정렬: date=접수일(기본값), crp=회사명, rpt=보고서명"),
      sort_mth: z.enum(["asc", "desc"]).optional().describe("asc=오름차순, desc=내림차순(기본값)"),
      page_no: z.number().int().min(1).default(1).describe("쪽 번호"),
      page_count: z.number().int().min(1).max(100).default(20).describe("한 쪽 건수(최대 100)"),
    },
  }, async ({ page_no, page_count, ...args }, apiKey) => {
    const data = await getJson("list", { ...args, page_no: String(page_no), page_count: String(page_count) }, apiKey);
    if (isNoData(data)) return "조건에 맞는 공시가 없습니다. 기간(bgn_de, end_de)과 유형을 확인하세요.";
    return disclosureTable(`${data.total_count}건 가운데 ${page_no}/${data.total_page}쪽`, data.list ?? []);
  });
}
