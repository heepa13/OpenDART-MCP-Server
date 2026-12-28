import type { McpServer } from "@modelcontextprotocol/server";
import { getJson, isNoData } from "@/lib/opendart/client";
import { fieldList, receiptDate, table, viewerUrl, type Row } from "@/lib/opendart/render";
import { getApi } from "@/lib/opendart/spec";
import { inputs, registerQuery } from "./shared";

/** 제목 줄에 쓰는 항목 */
const IN_HEADER = new Set(["rcept_no", "corp_cls", "corp_code", "corp_name"]);

/** 최근 detailed 건은 자세히, 나머지는 접수번호만 보여 준다. 한 건이 수십 줄이라 모두 펼치면 너무 길다. */
export function renderEvents(api: string, list: Row[], detailed: number): string {
  const { name, fields } = getApi(api);
  const shown = fields.filter(([k]) => !IN_HEADER.has(k));
  const rows = newestFirst(list);
  const rest = rows.slice(detailed);
  return [
    `## ${name}`,
    `${rows[0]?.corp_name}, ${rows.length}건. 정정공시가 있으면 마지막으로 정정한 내용입니다.`,
    ...rows.slice(0, detailed).map((r) => `\n### 접수일 ${receiptDate(r.rcept_no)}\n원문 ${viewerUrl(r.rcept_no)}\n\n${fieldList(r, shown)}`),
    ...(rest.length ? [restList(rest)] : []),
  ].join("\n");
}

export const restList = (rest: Row[]) =>
  `\n### 나머지 ${rest.length}건\n기간을 좁혀 조회하면 자세히 볼 수 있습니다.\n\n${table(["접수일", "접수번호"], rest.map((r) => [receiptDate(r.rcept_no), String(r.rcept_no)]))}`;

export const PERIOD = {
  bgn_de: inputs.date.describe("조회 시작일(YYYYMMDD). 최초 접수일 기준이며 정정공시의 접수일이 아니다"),
  end_de: inputs.date.describe("조회 종료일(YYYYMMDD). 최초 접수일 기준"),
};

export const noFilingInPeriod = (name: string) =>
  `이 기간에는 '${name}' 공시가 없습니다. 조회 기간은 최초 접수일 기준이라, 기간 안에 정정공시만 냈다면 나오지 않습니다. 그럴 때는 시작일(bgn_de)을 앞당겨 다시 조회하세요.`;

export const newestFirst = (rows: Row[]) => [...rows].sort((a, b) => String(b.rcept_no).localeCompare(String(a.rcept_no)));

interface EventTool {
  name: string;
  /** 묶은 도구에서 종류를 고를 때 쓰는 짧은 이름 */
  key: string;
  api: string;
  en: string;
  items: string;
}

/** 주요사항보고서. 주소와 항목 이름은 data/dart-spec.json 에서 가져온다. */
export const EVENTS: EventTool[] = [
  // 자본
  { name: "opendart_capital_increase", key: "유상증자", api: "piicDecsn", en: "Paid-in Capital Increase", items: "신주 수, 증자 전 발행주식총수, 자금조달 목적별 금액, 증자방식, 공매도 해당 여부" },
  { name: "opendart_free_capital_increase", key: "무상증자", api: "fricDecsn", en: "Free Capital Increase", items: "신주 수, 1주당 배정 주식 수, 신주배정기준일, 상장 예정일" },
  { name: "opendart_mixed_capital_increase", key: "유무상증자", api: "pifricDecsn", en: "Paid and Free Capital Increase", items: "유상·무상 신주 수, 자금조달 목적별 금액, 증자방식, 신주배정기준일" },
  { name: "opendart_capital_decrease", key: "감자", api: "crDecsn", en: "Capital Reduction", items: "감자 주식 수와 비율, 감자 전후 자본금과 주식 수, 기준일, 방법, 사유, 일정" },
  // 합병과 분할
  { name: "opendart_merger", key: "합병", api: "cmpMgDecsn", en: "Merger", items: "합병방법과 형태, 목적, 비율과 산출근거, 외부평가, 상대회사, 일정, 주식매수청구권" },
  { name: "opendart_division", key: "분할", api: "cmpDvDecsn", en: "Company Division", items: "분할방법, 이전할 사업과 재산, 분할비율, 존속·설립회사, 일정" },
  { name: "opendart_division_merger", key: "분할합병", api: "cmpDvmgDecsn", en: "Division-Merger", items: "분할합병방법, 이전할 사업과 재산, 상대회사, 비율과 산출근거, 외부평가, 일정" },
  { name: "opendart_stock_exchange_transfer", key: "주식교환이전", api: "stkExtrDecsn", en: "Stock Exchange or Transfer", items: "교환·이전 형태와 대상법인, 비율과 산출근거, 목적, 외부평가, 일정, 주식매수청구권" },
  // 양수도
  { name: "opendart_business_acquisition", key: "영업양수", api: "bsnInhDecsn", en: "Business Acquisition", items: "양수 영업과 가액, 재무내용, 목적, 거래상대방, 외부평가, 일정" },
  { name: "opendart_business_transfer", key: "영업양도", api: "bsnTrfDecsn", en: "Business Transfer", items: "양도 영업과 가액, 재무내용, 목적, 거래상대방, 외부평가, 일정" },
  { name: "opendart_tangible_asset_acquisition", key: "유형자산양수", api: "tgastInhDecsn", en: "Tangible Asset Acquisition", items: "자산명, 양수금액과 자산총액 대비 비율, 목적, 거래상대방, 외부평가, 일정" },
  { name: "opendart_tangible_asset_transfer", key: "유형자산양도", api: "tgastTrfDecsn", en: "Tangible Asset Transfer", items: "자산명, 양도금액과 자산총액 대비 비율, 목적, 거래상대방, 외부평가, 일정" },
  { name: "opendart_other_stock_acquisition", key: "타법인주식양수", api: "otcprStkInvscrInhDecsn", en: "Acquisition of Other Company Shares", items: "발행회사, 양수 주식 수와 금액, 양수 후 지분비율, 목적, 거래상대방, 외부평가" },
  { name: "opendart_other_stock_transfer", key: "타법인주식양도", api: "otcprStkInvscrTrfDecsn", en: "Transfer of Other Company Shares", items: "발행회사, 양도 주식 수와 금액, 양도 후 지분비율, 목적, 거래상대방, 외부평가" },
  { name: "opendart_stock_bond_acquisition", key: "주권관련사채양수", api: "stkrtbdInhDecsn", en: "Acquisition of Equity-linked Bonds", items: "사채 종류와 발행회사, 양수금액, 목적, 거래상대방, 외부평가" },
  { name: "opendart_stock_bond_transfer", key: "주권관련사채양도", api: "stkrtbdTrfDecsn", en: "Transfer of Equity-linked Bonds", items: "사채 종류와 발행회사, 양도금액, 목적, 거래상대방, 외부평가" },
  { name: "opendart_asset_transfer_putback", key: "기타자산양수도와풋백옵션", api: "astInhtrfEtcPtbkOpt", en: "Other Asset Transfer, Put-back Option", items: "보고 사유, 자산양수·도 가액" },
  // 자기주식
  { name: "opendart_treasury_acquisition_decision", key: "자기주식취득", api: "tsstkAqDecsn", en: "Treasury Stock Acquisition", items: "취득 예정 주식 수와 금액, 기간, 목적, 방법, 취득 전 보유 현황" },
  { name: "opendart_disposal_treasury_stock", key: "자기주식처분", api: "tsstkDpDecsn", en: "Treasury Stock Disposal", items: "처분 예정 주식 수와 금액, 가격, 기간, 목적, 방법, 처분 전 보유 현황" },
  { name: "opendart_treasury_trust_contract", key: "자기주식신탁체결", api: "tsstkAqTrctrCnsDecsn", en: "Treasury Stock Trust Contract", items: "계약금액, 계약기간, 목적, 체결기관, 계약 전 보유 현황" },
  { name: "opendart_treasury_trust_termination", key: "자기주식신탁해지", api: "tsstkAqTrctrCcDecsn", en: "Treasury Stock Trust Termination", items: "해지 전후 계약금액, 해지 전 계약기간, 해지 목적과 기관, 신탁재산 반환방법" },
  // 사채
  { name: "opendart_convertible_bond", key: "전환사채", api: "cvbdIsDecsn", en: "Convertible Bond", items: "발행총액, 표면·만기이자율, 만기일, 전환비율과 전환가액, 최저 조정가액, 전환청구기간, 자금조달 목적" },
  { name: "opendart_bond_with_warrant", key: "신주인수권부사채", api: "bdwtIsDecsn", en: "Bond with Warrant", items: "발행총액, 표면·만기이자율, 만기일, 행사비율과 행사가액, 최저 조정가액, 권리행사기간, 자금조달 목적" },
  { name: "opendart_exchangeable_bond", key: "교환사채", api: "exbdIsDecsn", en: "Exchangeable Bond", items: "발행총액, 표면·만기이자율, 만기일, 교환비율과 교환가액, 교환대상, 교환청구기간, 자금조달 목적" },
  { name: "opendart_contingent_bond", key: "조건부자본증권", api: "wdCocobdIsDecsn", en: "Write-down Contingent Capital Securities", items: "발행총액, 표면·만기이자율, 만기일, 채무재조정 범위, 자금조달 목적" },
  // 해외 상장
  { name: "opendart_overseas_listing_decision", key: "해외상장결정", api: "ovLstDecsn", en: "Overseas Listing Decision", items: "상장예정주식 수, 공모방법, 자금조달 목적, 상장거래소, 상장예정일자" },
  { name: "opendart_overseas_delisting_decision", key: "해외상장폐지결정", api: "ovDlstDecsn", en: "Overseas Delisting Decision", items: "상장폐지주식 수, 거래소, 폐지예정일자, 폐지사유" },
  { name: "opendart_overseas_listing", key: "해외상장", api: "ovLst", en: "Overseas Listing", items: "상장주식 종류와 수, 거래소, 종목명, 상장일자" },
  { name: "opendart_overseas_delisting", key: "해외상장폐지", api: "ovDlst", en: "Overseas Delisting", items: "거래소, 상장폐지주식 수, 매매거래종료일, 폐지사유" },
  // 부실과 분쟁
  { name: "opendart_default_occurrence", key: "부도", api: "dfOcr", en: "Default on Notes", items: "부도내용, 부도금액, 부도발생은행, 최종부도일자, 부도사유와 경위" },
  { name: "opendart_business_suspension", key: "영업정지", api: "bsnSp", en: "Business Suspension", items: "영업정지 분야, 정지금액과 매출액 대비 비율, 사유, 일자, 재개예정일자, 대책" },
  { name: "opendart_rehabilitation", key: "회생절차", api: "ctrcvsBgrq", en: "Rehabilitation Filing", items: "신청인, 관할법원, 신청사유, 신청일자, 향후대책과 일정" },
  { name: "opendart_dissolution", key: "해산", api: "dsRsOcr", en: "Dissolution", items: "해산사유, 해산사유발생일" },
  { name: "opendart_creditor_management_start", key: "채권은행관리개시", api: "bnkMngtPcbg", en: "Creditor Bank Management Start", items: "결정일자, 관리기관, 관리기간, 관리사유" },
  { name: "opendart_creditor_management_stop", key: "채권은행관리중단", api: "bnkMngtPcsp", en: "Creditor Bank Management Stop", items: "결정일자, 관리기관, 중단사유, 향후대책" },
  { name: "opendart_lawsuit", key: "소송", api: "lwstLg", en: "Lawsuit", items: "사건의 명칭, 원고·신청인, 청구내용, 관할법원, 향후대책, 제기일자" },
];

export function registerMajorEventTools(server: McpServer) {
  for (const { name, api, en, items } of EVENTS) {
    const { name: koName } = getApi(api);

    registerQuery(server, name, {
      title: `${koName} (${en})`,
      description: `주요사항보고서 '${koName}'. 나오는 항목: ${items}`,
      input: { corp_code: inputs.corpCode, ...PERIOD },
    }, async (args, apiKey) => {
      const data = await getJson(api, args, apiKey);
      return isNoData(data) ? noFilingInPeriod(koName) : renderEvents(api, data.list ?? [], 10);
    });
  }
}
