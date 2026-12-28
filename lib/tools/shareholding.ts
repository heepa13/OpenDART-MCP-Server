import type { McpServer } from "@modelcontextprotocol/server";
import { getJson, isNoData } from "@/lib/opendart/client";
import { fieldTable, viewerUrl, type Row } from "@/lib/opendart/render";
import { getApi } from "@/lib/opendart/spec";
import { inputs, registerQuery } from "./shared";

/** 상장 뒤 모든 보고가 한꺼번에 와서 수천 건이 될 수 있다. 최근 것만 보여 준다. */
const MAX_ROWS = 100;

const TOOLS = [
  { name: "opendart_major_stockholding", api: "majorstock", en: "Major Stockholding, 5% rule", about: "지분을 5% 이상 가진 사람이 낸 보고. 보유 주식 수와 비율, 증감, 보고사유" },
  { name: "opendart_executive_stockholding", api: "elestock", en: "Executive and Major Shareholder Holdings", about: "임원과 주요주주가 낸 보고. 직위, 소유 주식 수와 증감, 비율" },
];

const digits = (v: unknown) => String(v ?? "").replace(/\D/g, "");

export function registerShareholdingTools(server: McpServer) {
  for (const { name, api, en, about } of TOOLS) {
    const { name: koName, fields } = getApi(api);
    const shown = fields.filter(([k]) => k !== "corp_code" && k !== "corp_name");

    registerQuery(server, name, {
      title: `${koName} (${en})`,
      description: `${about}. 최근 ${MAX_ROWS}건까지 보여 주며, 더 오래된 보고는 기간을 넣어 조회한다`,
      input: {
        corp_code: inputs.corpCode,
        bgn_de: inputs.date.optional().describe("이 날짜부터 접수한 보고만(YYYYMMDD)"),
        end_de: inputs.date.optional().describe("이 날짜까지 접수한 보고만(YYYYMMDD)"),
      },
    }, async ({ corp_code, bgn_de = "", end_de = "99999999" }, apiKey) => {
      const data = await getJson(api, { corp_code }, apiKey);
      if (isNoData(data)) return `'${koName}' 자료가 없습니다.`;

      const all = data.list ?? [];
      const rows = all
        .filter((r: Row) => digits(r.rcept_dt) >= bgn_de && digits(r.rcept_dt) <= end_de)
        .sort((a, b) => digits(b.rcept_dt).localeCompare(digits(a.rcept_dt)) || String(b.rcept_no).localeCompare(String(a.rcept_no)));
      if (!rows.length) return `${all[0]?.corp_name}의 '${koName}' 자료는 모두 ${all.length}건이지만 이 기간 안에는 없습니다.`;

      return [
        `## ${koName}`,
        `${rows[0].corp_name}, ${rows.length > MAX_ROWS ? `${rows.length}건 가운데 최근 ${MAX_ROWS}건` : `${rows.length}건`}. 원문 주소는 ${viewerUrl("")} 뒤에 접수번호를 붙입니다.`,
        "",
        fieldTable(rows.slice(0, MAX_ROWS), shown),
      ].join("\n");
    });
  }
}
