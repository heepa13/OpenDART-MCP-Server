import type { McpServer } from "@modelcontextprotocol/server";
import { getJson, isNoData } from "@/lib/opendart/client";
import { fieldTable, hasValue, receiptDate, table, viewerUrl, type Row } from "@/lib/opendart/render";
import { getApi, type Field } from "@/lib/opendart/spec";
import { newestFirst, noFilingInPeriod, PERIOD } from "./major-events";
import { inputs, registerQuery } from "./shared";

const IN_HEADER = new Set(["rcept_no", "corp_cls", "corp_code", "corp_name"]);
const DETAILED = 5;

/** 증권신고서. 묶음과 항목 이름은 data/dart-spec.json 에서 가져온다. */
const TOOLS = [
  { name: "opendart_equity_securities_reg", api: "estkRs", title: "증권신고서 - 지분증권 (Equity Securities Registration)" },
  { name: "opendart_debt_securities_reg", api: "bdRs", title: "증권신고서 - 채무증권 (Debt Securities Registration)" },
  { name: "opendart_depositary_receipts_reg", api: "stkdpRs", title: "증권신고서 - 증권예탁증권 (Depositary Receipts Registration)" },
  { name: "opendart_merger_reg", api: "mgRs", title: "증권신고서 - 합병 (Merger Registration)" },
  { name: "opendart_stock_exchange_reg", api: "extrRs", title: "증권신고서 - 주식의 포괄적 교환·이전 (Stock Exchange Registration)" },
  { name: "opendart_division_reg", api: "dvRs", title: "증권신고서 - 분할 (Division Registration)" },
];

type Group = { title: string; list: Row[] };

export function registerSecuritiesRegTools(server: McpServer) {
  for (const { name, api, title } of TOOLS) {
    const { sections = [], fields } = getApi(api);
    const koTitle = title.replace(/ \(.*/, "");
    // 같은 항목 키라도 묶음마다 뜻이 다르다(exprc: 신주인수권 행사가격 / 환매청구권 행사가격).
    // 금감원이 묶음 제목을 바꾸면 받은 항목과 가장 많이 겹치는 묶음으로 본다.
    const fieldsOf = (g: Group) => {
      const overlap = (s: { fields: Field[] }) => s.fields.filter(([k]) => !IN_HEADER.has(k) && g.list.some((r) => k in r)).length;
      const section = sections.find((s) => s.title === g.title) ?? [...sections].sort((a, b) => overlap(b) - overlap(a))[0];
      return (section?.fields ?? fields).filter(([k]) => !IN_HEADER.has(k));
    };

    registerQuery(server, name, {
      title,
      description: `${koTitle}. 나오는 묶음: ${sections.map((s) => s.title).join(", ")}. 사모와 소액공모는 신고서를 내지 않아 나오지 않는다`,
      input: { corp_code: inputs.corpCode, ...PERIOD },
    }, async (args, apiKey) => {
      const data = await getJson(api, args, apiKey);
      if (isNoData(data)) return noFilingInPeriod(koTitle);

      const groups = (data.group ?? []) as unknown as Group[];
      const filings = newestFirst([...new Map(groups.flatMap((g) => g.list).map((r) => [r.rcept_no, r])).values()]);
      const rest = filings.slice(DETAILED);
      const one = ({ rcept_no }: Row) => [
        `\n### 접수일 ${receiptDate(rcept_no)}\n원문 ${viewerUrl(rcept_no)}`,
        ...groups.map((g) => ({ title: g.title, fields: fieldsOf(g), rows: g.list.filter((r) => r.rcept_no === rcept_no) }))
          .map((g) => ({ ...g, rows: g.rows.filter((r) => hasValue(r, g.fields)) }))
          .filter((g) => g.rows.length)
          .map((g) => `\n**${g.title}**\n\n${fieldTable(g.rows, g.fields)}`),
      ].join("\n");
      return [
        `## ${koTitle}`,
        `${filings[0]?.corp_name}, ${filings.length}건`,
        ...filings.slice(0, DETAILED).map(one),
        rest.length ? `\n### 나머지 ${rest.length}건\n기간을 좁혀 조회하면 자세히 볼 수 있습니다.\n\n${table(["접수일", "접수번호"], rest.map((r) => [receiptDate(r.rcept_no), String(r.rcept_no)]))}` : "",
      ].join("\n").trimEnd();
    });
  }
}
