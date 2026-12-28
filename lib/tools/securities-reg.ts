import type { McpServer } from "@modelcontextprotocol/server";
import { getJson, isNoData } from "@/lib/opendart/client";
import { fieldTable, hasValue, receiptDate, viewerUrl, type Row } from "@/lib/opendart/render";
import { getApi, type Field } from "@/lib/opendart/spec";
import { newestFirst, noFilingInPeriod, PERIOD, restList } from "./major-events";
import { inputs, registerQuery } from "./shared";

const IN_HEADER = new Set(["rcept_no", "corp_cls", "corp_code", "corp_name"]);

/** 증권신고서. 묶음과 항목 이름은 data/dart-spec.json 에서 가져온다. */
export const REGISTRATIONS = [
  { name: "opendart_equity_securities_reg", key: "지분증권", api: "estkRs", title: "증권신고서 - 지분증권 (Equity Securities Registration)" },
  { name: "opendart_debt_securities_reg", key: "채무증권", api: "bdRs", title: "증권신고서 - 채무증권 (Debt Securities Registration)" },
  { name: "opendart_depositary_receipts_reg", key: "증권예탁증권", api: "stkdpRs", title: "증권신고서 - 증권예탁증권 (Depositary Receipts Registration)" },
  { name: "opendart_merger_reg", key: "합병", api: "mgRs", title: "증권신고서 - 합병 (Merger Registration)" },
  { name: "opendart_stock_exchange_reg", key: "주식교환이전", api: "extrRs", title: "증권신고서 - 주식의 포괄적 교환·이전 (Stock Exchange Registration)" },
  { name: "opendart_division_reg", key: "분할", api: "dvRs", title: "증권신고서 - 분할 (Division Registration)" },
];

type Group = { title: string; list: Row[] };

/** 최근 detailed 건은 묶음별 표로 자세히, 나머지는 접수번호만 보여 준다. */
export function renderRegistration(api: string, heading: string, groups: Group[], detailed: number): string {
  const { sections = [], fields } = getApi(api);
  // 같은 항목 키라도 묶음마다 뜻이 다르다(exprc: 신주인수권 행사가격 / 환매청구권 행사가격).
  // 금감원이 묶음 제목을 바꾸면 받은 항목과 가장 많이 겹치는 묶음으로 본다.
  const fieldsOf = (g: Group) => {
    const overlap = (s: { fields: Field[] }) => s.fields.filter(([k]) => !IN_HEADER.has(k) && g.list.some((r) => k in r)).length;
    const section = sections.find((s) => s.title === g.title) ?? [...sections].sort((a, b) => overlap(b) - overlap(a))[0];
    return (section?.fields ?? fields).filter(([k]) => !IN_HEADER.has(k));
  };
  const filings = newestFirst([...new Map(groups.flatMap((g) => g.list).map((r) => [r.rcept_no, r])).values()]);
  const rest = filings.slice(detailed);
  const one = ({ rcept_no }: Row) => [
    `\n### 접수일 ${receiptDate(rcept_no)}\n원문 ${viewerUrl(rcept_no)}`,
    ...groups.map((g) => ({ title: g.title, fields: fieldsOf(g), rows: g.list.filter((r) => r.rcept_no === rcept_no) }))
      .map((g) => ({ ...g, rows: g.rows.filter((r) => hasValue(r, g.fields)) }))
      .filter((g) => g.rows.length)
      .map((g) => `\n**${g.title}**\n\n${fieldTable(g.rows, g.fields)}`),
  ].join("\n");
  return [`## ${heading}`, `${filings[0]?.corp_name}, ${filings.length}건`, ...filings.slice(0, detailed).map(one), ...(rest.length ? [restList(rest)] : [])].join("\n");
}

export function registerSecuritiesRegTools(server: McpServer) {
  for (const { name, api, title } of REGISTRATIONS) {
    const { sections = [] } = getApi(api);
    const koTitle = title.replace(/ \(.*/, "");

    registerQuery(server, name, {
      title,
      description: `${koTitle}. 나오는 묶음: ${sections.map((s) => s.title).join(", ")}. 사모와 소액공모는 신고서를 내지 않아 나오지 않는다`,
      input: { corp_code: inputs.corpCode, ...PERIOD },
    }, async (args, apiKey) => {
      const data = await getJson(api, args, apiKey);
      return isNoData(data) ? noFilingInPeriod(koTitle) : renderRegistration(api, koTitle, (data.group ?? []) as unknown as Group[], 5);
    });
  }
}
