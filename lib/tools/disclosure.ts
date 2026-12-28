import type { McpServer } from "@modelcontextprotocol/server";
import { getJson, isNoData, type DartResponse } from "@/lib/opendart/client";
import { fieldTable, hasValue, isBlank, reportName, viewerUrl, type Row } from "@/lib/opendart/render";
import { getApi } from "@/lib/opendart/spec";
import { inputs, registerQuery } from "./shared";

/** 표가 아니라 머리 줄에 쓰는 항목 */
const IN_HEADER = new Set(["rcept_no", "corp_cls", "corp_code", "corp_name", "stlm_dt"]);

const FEE_NOTE = "보수의 단위는 금감원 자료에 들어 있지 않습니다. 사업보고서 서식은 백만원이지만 회사마다 다를 수 있으니 원문에서 확인하세요.";

export interface PeriodicTool {
  name: string;
  /** 묶은 도구에서 항목을 고를 때 쓰는 짧은 이름 */
  key: string;
  /** 금감원 API 이름. 새 서식이 따로 있으면 두 개를 적는다: [예전 서식, 2026년 5월 이후 서식] */
  api: string | [string, string];
  en: string;
  note?: string;
  /**
   * 값이 '-' 뿐일 때의 뜻. 대부분은 그 보고서에 적지 않은 것이다(현대자동차 2026년 3분기의 주식의 총수, 직원 현황).
   * none 인 항목은 정말 없다는 뜻이라(기업어음 잔액) 앞 보고서의 값을 가져오면 안 된다.
   * (2026-12-29에 5개 회사의 3분기보고서로 확인)
   */
  dash?: "none";
  /** 분기보고서에는 보통 적지 않는 항목. 반기보고서와 사업보고서에서 찾는다. */
  noQuarter?: true;
}

/** 정기보고서의 세부 항목. 주소와 칸 이름은 data/dart-spec.json 에서 가져온다. */
export const PERIODIC: PeriodicTool[] = [
  // 주주
  { name: "opendart_largest_shareholder", key: "최대주주", api: "hyslrSttus", en: "Largest Shareholder" },
  { name: "opendart_largest_shareholder_change", key: "최대주주변동", api: "hyslrChgSttus", en: "Largest Shareholder Change", dash: "none" },
  { name: "opendart_minority_shareholder", key: "소액주주", api: "mrhlSttus", en: "Minority Shareholder" },
  // 임원과 직원
  { name: "opendart_executive_status", key: "임원", api: "exctvSttus", en: "Executive Status" },
  { name: "opendart_employee_status", key: "직원", api: "empSttus", en: "Employee Status" },
  { name: "opendart_outside_director", key: "사외이사", api: "outcmpnyDrctrNdChangeSttus", en: "Outside Director Status", noQuarter: true },
  // 보수
  { name: "opendart_individual_compensation", key: "이사감사개인별보수", api: ["hmvAuditIndvdlBySttus", "hmvAuditIndvdlBySttusV2"], en: "Individual Compensation", noQuarter: true },
  { name: "opendart_top5_compensation", key: "보수상위5인", api: ["indvdlByPay", "indvdlByPayV2"], en: "Top 5 Compensation", noQuarter: true },
  { name: "opendart_total_compensation", key: "이사감사전체보수", api: "hmvAuditAllSttus", en: "Total Compensation" },
  { name: "opendart_compensation_by_type", key: "이사감사유형별보수", api: "drctrAdtAllMendngSttusMendngPymntamtTyCl", en: "Compensation by Director Type" },
  { name: "opendart_compensation_approval", key: "주주총회승인보수", api: "drctrAdtAllMendngSttusGmtsckConfmAmount", en: "Compensation Approved by Shareholders", noQuarter: true },
  { name: "opendart_unregistered_exec_compensation", key: "미등기임원보수", api: "unrstExctvMendngSttus", en: "Unregistered Executive Compensation" },
  // 주식과 배당
  { name: "opendart_total_shares", key: "주식총수", api: "stockTotqySttus", en: "Total Shares" },
  { name: "opendart_stock_issuance_status", key: "증자감자", api: "irdsSttus", en: "Stock Issuance and Reduction", dash: "none" },
  { name: "opendart_treasury_stock", key: "자기주식", api: "tesstkAcqsDspsSttus", en: "Treasury Stock" },
  { name: "opendart_dividend_info", key: "배당", api: "alotMatter", en: "Dividend" },
  // 감사
  { name: "opendart_auditor_opinion", key: "감사의견", api: "accnutAdtorNmNdAdtOpinion", en: "Auditor and Audit Opinion" },
  { name: "opendart_audit_service_contract", key: "감사용역", api: "adtServcCnclsSttus", en: "Audit Service Contract", note: FEE_NOTE },
  { name: "opendart_non_audit_service", key: "비감사용역", api: "accnutAdtorNonAdtServcCnclsSttus", en: "Non-Audit Service Contract", dash: "none", note: FEE_NOTE },
  // 투자와 자금 사용
  { name: "opendart_investment_in_others", key: "타법인출자", api: "otrCprInvstmntSttus", en: "Investment in Other Corporations" },
  { name: "opendart_public_offering_fund", key: "공모자금사용", api: "pssrpCptalUseDtls", en: "Use of Public Offering Proceeds", dash: "none" },
  { name: "opendart_private_placement_fund", key: "사모자금사용", api: "prvsrpCptalUseDtls", en: "Use of Private Placement Proceeds", dash: "none" },
  // 채무증권
  { name: "opendart_debt_securities", key: "채무증권발행", api: "detScritsIsuAcmslt", en: "Debt Securities Issued", dash: "none" },
  { name: "opendart_commercial_paper", key: "기업어음잔액", api: "entrprsBilScritsNrdmpBlce", en: "Commercial Paper Outstanding", dash: "none" },
  { name: "opendart_short_term_bond", key: "단기사채잔액", api: "srtpdPsndbtNrdmpBlce", en: "Short-term Bond Outstanding", dash: "none" },
  { name: "opendart_corporate_bond", key: "회사채잔액", api: "cprndNrdmpBlce", en: "Corporate Bond Outstanding", dash: "none" },
  { name: "opendart_new_capital_securities", key: "신종자본증권잔액", api: "newCaplScritsNrdmpBlce", en: "Hybrid Securities Outstanding", dash: "none" },
  { name: "opendart_contingent_capital", key: "조건부자본증권잔액", api: "cndlCaplScritsNrdmpBlce", en: "Contingent Capital Securities Outstanding", dash: "none" },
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

export interface PeriodicData {
  endpoint: string;
  rows: Row[];
  /** 회사명, 기준일, 접수번호가 든 줄 */
  info: Row;
}

/** 새 서식은 2026년 5월에 낸 보고서부터 쓴다. 결산월에 따라 달라지므로 없거나 비어 있으면 다른 서식도 찾아본다. */
export async function fetchPeriodic(api: PeriodicTool["api"], args: { corp_code: string; bsns_year: string; reprt_code: string }, apiKey: string): Promise<PeriodicData | undefined> {
  const [before, after] = [api].flat();
  let blank: PeriodicData | undefined;
  for (const endpoint of (after && Number(args.bsns_year) >= 2026 ? [after, before] : [before, after]).filter(Boolean)) {
    const data = await getJson(endpoint, args, apiKey);
    if (isNoData(data)) continue;
    const rows = rowsOf(data);
    const found = { endpoint, rows, info: data.group ? data : (rows[0] ?? {}) };
    if (rows.some((r) => hasValue(r, periodicFields(endpoint)))) return found;
    blank ??= found;
  }
  return blank;
}

/** 값이 아니라 줄을 구분하는 칸 */
const LABELS = new Set(["se", "sexdstn", "fo_bbm", "stock_knd", "acqs_mth1", "acqs_mth2", "acqs_mth3", "remndr_exprtn1", "remndr_exprtn2", "rm"]);

/** 구분 칸이나 '합계' 라는 글자 말고 실제 값이 있는지 */
export const hasFigures = ({ rows, endpoint }: PeriodicData) =>
  rows.some((r) => periodicFields(endpoint).some(([k]) => !LABELS.has(k) && !isBlank(r[k]) && !/^(합\s*계|소\s*계|계)$/.test(String(r[k]).trim())));

/** 그 보고서에 이 항목을 적었는지. 값이 모두 '-' 면 적지 않은 것이지만, 잔액이나 발행실적은 없다고 적은 것이다. */
export const isReported = (tool: PeriodicTool, data: PeriodicData) => tool.dash === "none" || hasFigures(data);

export const periodicFields = (endpoint: string) => getApi(endpoint).fields.filter(([k]) => !IN_HEADER.has(k));
export const periodicName = (tool: PeriodicTool) => getApi([tool.api].flat()[0]).name;
export const periodicSource = (info: Row, report: string) => `${info.corp_name}, ${report}, 기준일 ${info.stlm_dt}, 원문 ${viewerUrl(info.rcept_no)}`;

export function registerDisclosureTools(server: McpServer) {
  for (const { name, api, en, note } of PERIODIC) {
    const { name: koName, fields } = getApi([api].flat()[0]);
    const items = [...new Set(fields.filter(([k]) => !IN_HEADER.has(k)).map(([, n]) => n))];

    registerQuery(server, name, {
      title: `${koName} (${en})`,
      description: `정기보고서의 '${koName}'. 나오는 항목: ${items.slice(0, 9).join(", ")}${items.length > 9 ? " 등" : ""}`,
      input: { corp_code: inputs.corpCode, bsns_year: inputs.year, reprt_code: inputs.report },
      paged: true,
    }, async (args, apiKey) => {
      const report = reportName(args.bsns_year, args.reprt_code);
      const data = await fetchPeriodic(api, args, apiKey);
      if (data) {
        return [`## ${koName}`, periodicSource(data.info, report), "", fieldTable(data.rows, periodicFields(data.endpoint)), note ? `\n> ${note}` : ""].join("\n").trimEnd();
      }
      return `${report}에서 '${koName}' 자료를 찾지 못했습니다. 아직 제출하지 않았거나, 해당 사항이 없거나, 사업보고서를 내지 않는 회사일 수 있습니다. 연도(bsns_year)와 보고서 종류(reprt_code)를 확인하세요.`;
    });
  }
}
