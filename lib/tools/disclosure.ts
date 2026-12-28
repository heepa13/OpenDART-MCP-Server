import type { McpServer } from "@modelcontextprotocol/server";
import { getJson, isNoData, type DartResponse } from "@/lib/opendart/client";
import { fieldTable, isBlank, reportName, viewerUrl, type Row } from "@/lib/opendart/render";
import { getApi } from "@/lib/opendart/spec";
import { inputs, registerQuery } from "./shared";

/** 표가 아니라 머리 줄에 쓰는 항목 */
const IN_HEADER = new Set(["rcept_no", "corp_cls", "corp_code", "corp_name", "stlm_dt"]);

const FEE_NOTE = "보수의 단위는 금감원 자료에 들어 있지 않습니다. 사업보고서 서식은 백만원이지만 회사마다 다를 수 있으니 원문에서 확인하세요.";

interface PeriodicTool {
  name: string;
  /** 금감원 API 이름. 새 서식이 따로 있으면 두 개를 적는다: [예전 서식, 2026년 5월 이후 서식] */
  api: string | [string, string];
  en: string;
  note?: string;
}

/** 정기보고서의 세부 항목. 주소와 칸 이름은 data/dart-spec.json 에서 가져온다. */
const TOOLS: PeriodicTool[] = [
  // 주주
  { name: "opendart_largest_shareholder", api: "hyslrSttus", en: "Largest Shareholder" },
  { name: "opendart_largest_shareholder_change", api: "hyslrChgSttus", en: "Largest Shareholder Change" },
  { name: "opendart_minority_shareholder", api: "mrhlSttus", en: "Minority Shareholder" },
  // 임원과 직원
  { name: "opendart_executive_status", api: "exctvSttus", en: "Executive Status" },
  { name: "opendart_employee_status", api: "empSttus", en: "Employee Status" },
  { name: "opendart_outside_director", api: "outcmpnyDrctrNdChangeSttus", en: "Outside Director Status" },
  // 보수
  { name: "opendart_individual_compensation", api: ["hmvAuditIndvdlBySttus", "hmvAuditIndvdlBySttusV2"], en: "Individual Compensation" },
  { name: "opendart_top5_compensation", api: ["indvdlByPay", "indvdlByPayV2"], en: "Top 5 Compensation" },
  { name: "opendart_total_compensation", api: "hmvAuditAllSttus", en: "Total Compensation" },
  { name: "opendart_compensation_by_type", api: "drctrAdtAllMendngSttusMendngPymntamtTyCl", en: "Compensation by Director Type" },
  { name: "opendart_compensation_approval", api: "drctrAdtAllMendngSttusGmtsckConfmAmount", en: "Compensation Approved by Shareholders" },
  { name: "opendart_unregistered_exec_compensation", api: "unrstExctvMendngSttus", en: "Unregistered Executive Compensation" },
  // 주식과 배당
  { name: "opendart_total_shares", api: "stockTotqySttus", en: "Total Shares" },
  { name: "opendart_stock_issuance_status", api: "irdsSttus", en: "Stock Issuance and Reduction" },
  { name: "opendart_treasury_stock", api: "tesstkAcqsDspsSttus", en: "Treasury Stock" },
  { name: "opendart_dividend_info", api: "alotMatter", en: "Dividend" },
  // 감사
  { name: "opendart_auditor_opinion", api: "accnutAdtorNmNdAdtOpinion", en: "Auditor and Audit Opinion" },
  { name: "opendart_audit_service_contract", api: "adtServcCnclsSttus", en: "Audit Service Contract", note: FEE_NOTE },
  { name: "opendart_non_audit_service", api: "accnutAdtorNonAdtServcCnclsSttus", en: "Non-Audit Service Contract", note: FEE_NOTE },
  // 투자와 자금 사용
  { name: "opendart_investment_in_others", api: "otrCprInvstmntSttus", en: "Investment in Other Corporations" },
  { name: "opendart_public_offering_fund", api: "pssrpCptalUseDtls", en: "Use of Public Offering Proceeds" },
  { name: "opendart_private_placement_fund", api: "prvsrpCptalUseDtls", en: "Use of Private Placement Proceeds" },
  // 채무증권
  { name: "opendart_debt_securities", api: "detScritsIsuAcmslt", en: "Debt Securities Issued" },
  { name: "opendart_commercial_paper", api: "entrprsBilScritsNrdmpBlce", en: "Commercial Paper Outstanding" },
  { name: "opendart_short_term_bond", api: "srtpdPsndbtNrdmpBlce", en: "Short-term Bond Outstanding" },
  { name: "opendart_corporate_bond", api: "cprndNrdmpBlce", en: "Corporate Bond Outstanding" },
  { name: "opendart_new_capital_securities", api: "newCaplScritsNrdmpBlce", en: "Hybrid Securities Outstanding" },
  { name: "opendart_contingent_capital", api: "cndlCaplScritsNrdmpBlce", en: "Contingent Capital Securities Outstanding" },
];

/**
 * 새 임원 보수 서식은 사람과 기수로 묶이고, 그 안에 주식기준보상이 여러 줄로 들어 있다.
 * 한 줄씩 펴되 보수 총액은 첫 줄에만 남긴다. 줄마다 적으면 합계를 낼 때 겹쳐 더하게 된다.
 */
function flattenPay(group: Row[]): Row[] {
  return group.flatMap(({ list, ...person }) => {
    const details = ((list ?? []) as Row[]).filter((r) => Object.values(r).some((v) => !isBlank(v)));
    const [first = {}, ...more] = details;
    return [{ ...person, ...first }, ...more.map((r) => ({ ...person, mendng_totamt: "(위와 같음)", ...r }))];
  });
}

const rowsOf = (data: DartResponse): Row[] => (data.group ? flattenPay(data.group) : (data.list ?? []));

export function registerDisclosureTools(server: McpServer) {
  for (const { name, api, en, note } of TOOLS) {
    const [before, after] = [api].flat();
    const { name: koName, fields } = getApi(before);
    const items = [...new Set(fields.filter(([k]) => !IN_HEADER.has(k)).map(([, n]) => n))];

    registerQuery(server, name, {
      title: `${koName} (${en})`,
      description: `정기보고서의 '${koName}'. 나오는 항목: ${items.slice(0, 9).join(", ")}${items.length > 9 ? " 등" : ""}`,
      input: { corp_code: inputs.corpCode, bsns_year: inputs.year, reprt_code: inputs.report },
      paged: true,
    }, async (args, apiKey) => {
      // 새 서식은 2026년 5월에 낸 보고서부터 쓴다. 결산월에 따라 달라지므로 없으면 다른 서식도 찾아본다.
      const order = after && Number(args.bsns_year) >= 2026 ? [after, before] : [before, after];
      const report = reportName(args.bsns_year, args.reprt_code);
      for (const endpoint of order.filter(Boolean)) {
        const data = await getJson(endpoint, args, apiKey);
        if (isNoData(data)) continue;
        const rows = rowsOf(data);
        const info: Row = data.group ? data : (rows[0] ?? {});
        return [
          `## ${koName}`,
          `${info.corp_name}, ${report}, 기준일 ${info.stlm_dt}, 원문 ${viewerUrl(info.rcept_no)}`,
          "",
          fieldTable(rows, getApi(endpoint).fields.filter(([k]) => !IN_HEADER.has(k))),
          note ? `\n> ${note}` : "",
        ].join("\n").trimEnd();
      }
      return `${report}에서 '${koName}' 자료를 찾지 못했습니다. 아직 제출하지 않았거나, 해당 사항이 없거나, 사업보고서를 내지 않는 회사일 수 있습니다. 연도(bsns_year)와 보고서 종류(reprt_code)를 확인하세요.`;
    });
  }
}
