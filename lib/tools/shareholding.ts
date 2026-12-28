import type { McpServer } from "@modelcontextprotocol/server";
import { getJson, isNoData } from "@/lib/opendart/client";
import { dashDate, fieldTable, viewerUrl, type Row } from "@/lib/opendart/render";
import { getApi } from "@/lib/opendart/spec";
import { inputs, registerQuery } from "./shared";

/** 한꺼번에 와서 수천 건이 될 수 있다(삼성전자 임원 3,404건). 최근 것만 보여 준다. */
const MAX_ROWS = 100;

export const HOLDINGS = [
  { name: "opendart_major_stockholding", key: "대량보유", api: "majorstock", en: "Major Stockholding, 5% rule", about: "지분을 5% 이상 가진 사람이 낸 보고. 보유 주식 수와 비율, 증감, 보고사유" },
  { name: "opendart_executive_stockholding", key: "임원주요주주소유", api: "elestock", en: "Executive and Major Shareholder Holdings", about: "임원과 주요주주가 낸 보고. 직위, 소유 주식 수와 증감, 비율" },
];

const digits = (v: unknown) => String(v ?? "").replace(/\D/g, "");

/**
 * 이 API 는 기간을 받지 않고 최근 2년쯤의 보고만 준다(2026-12-28에 받은 네 건이 모두 2025년 초부터였다).
 * 그보다 앞의 것은 있어도 오지 않으므로, 없다고 하지 않고 어디부터 받았는지 알린다.
 */
export async function holdings(api: string, corp_code: string, { bgn_de = "", end_de = "99999999" }, apiKey: string): Promise<{ text?: string; reason: string }> {
  const { name, fields } = getApi(api);
  const data = await getJson(api, { corp_code }, apiKey);
  const all = isNoData(data) ? [] : (data.list ?? []);
  const rows = all
    .filter((r: Row) => digits(r.rcept_dt) >= bgn_de && digits(r.rcept_dt) <= end_de)
    .sort((a, b) => digits(b.rcept_dt).localeCompare(digits(a.rcept_dt)) || String(b.rcept_no).localeCompare(String(a.rcept_no)));
  const oldest = dashDate(all.map((r) => digits(r.rcept_dt)).filter(Boolean).sort()[0]);
  const older = "더 오래된 보고는 opendart_search_disclosure 에서 공시 종류를 대량보유(D001)나 임원주요주주소유(D002)로 찾으세요.";
  if (!rows.length) {
    return { reason: all.length ? `${all[0].corp_name}의 '${name}': 금감원이 준 자료는 ${oldest} 접수분부터 ${all.length}건이고, 이 기간의 것은 없습니다. ${older}` : `'${name}': 금감원이 준 자료가 없습니다. 최근 2년쯤의 보고만 줍니다. ${older}` };
  }
  const text = [
    `## ${name}`,
    `${rows[0].corp_name}, ${rows.length > MAX_ROWS ? `${rows.length}건 가운데 최근 ${MAX_ROWS}건` : `${rows.length}건`}(금감원이 준 자료는 ${oldest} 접수분부터). ${older} 원문 주소는 ${viewerUrl("")} 뒤에 접수번호를 붙입니다.`,
    "",
    fieldTable(rows.slice(0, MAX_ROWS), fields.filter(([k]) => k !== "corp_code" && k !== "corp_name")),
  ].join("\n");
  return { text, reason: "" };
}

export function registerShareholdingTools(server: McpServer) {
  for (const { name, api, en, about } of HOLDINGS) {
    registerQuery(server, name, {
      title: `${getApi(api).name} (${en})`,
      description: `${about}. 금감원이 최근 2년쯤의 보고만 주며, 그 가운데 최근 ${MAX_ROWS}건까지 보여 준다`,
      input: {
        corp_code: inputs.corpCode,
        bgn_de: inputs.date.optional().describe("이 날짜부터 접수한 보고만(YYYYMMDD)"),
        end_de: inputs.date.optional().describe("이 날짜까지 접수한 보고만(YYYYMMDD)"),
      },
    }, async ({ corp_code, bgn_de, end_de }, apiKey) => {
      const { text, reason } = await holdings(api, corp_code, { bgn_de, end_de }, apiKey);
      return text ?? reason;
    });
  }
}
