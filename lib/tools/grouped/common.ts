import { z } from "zod";
import { REPORTS, today, type ReportName } from "@/lib/opendart/reports";

export const company = z.string().min(1).describe("회사 이름, 종목코드(005930) 또는 고유번호(00126380). 여러 곳은 쉼표로 잇는다");

export const reportInputs = {
  year: z.coerce.number().int().min(2015).max(2100).optional().describe("보고서 이름에 적힌 해. '사업보고서 (2025.12)' 는 2025. 비우면 가장 최근에 낸 보고서"),
  report: z.enum(Object.keys(REPORTS) as [ReportName, ...ReportName[]]).optional().describe("비우면 그 해 사업보고서, 아직 없으면 그 해의 가장 최근 보고서"),
};

const day = z.string().regex(/^\d{4}-?\d{2}-?\d{2}$/, "2026-01-31 처럼 적어 주세요");
export const periodInputs = {
  from: day.optional().describe("시작일(2026-01-31). 최초 접수일 기준. 비우면 2015년부터"),
  to: day.optional().describe("종료일. 비우면 오늘"),
};
export const ymd = (v: string) => v.replace(/-/g, "");
export const span = ({ from, to }: { from?: string; to?: string }) => ({ bgn_de: from ? ymd(from) : "20150101", end_de: to ? ymd(to) : today() });

const MAX_QUERIES = 40;

/** 금감원에 조회가 몰리지 않게 한 번에 물을 양을 막는다. */
export function checkAmount(companies: number, things: number, what: string) {
  const total = companies * things;
  if (total > MAX_QUERIES) throw new Error(`한 번에 ${MAX_QUERIES}건까지 조회할 수 있습니다. 지금은 회사 ${companies}곳 × ${what} ${things}개로 ${total}건이니 나눠서 조회하세요.`);
}

export const joinParts = (parts: (string | false | undefined)[]) => parts.filter(Boolean).join("\n\n");
