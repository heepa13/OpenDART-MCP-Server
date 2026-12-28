import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { listAsOf, searchCompanies, statusOf } from "@/lib/opendart/corp";
import { cell, table } from "@/lib/opendart/render";
import { toolInput } from "./shared";

/** 금감원에 묻지 않고 저장해 둔 회사 목록에서 찾으므로 인증키가 필요 없다. */
export function registerSearchCompany(server: McpServer, { title, description, footer }: { title: string; description: string; footer?: () => Promise<string | undefined> }) {
  server.registerTool(
    "opendart_search_company",
    {
      title,
      description,
      inputSchema: toolInput({
        query: z.string().min(1).describe("회사 이름, 종목코드 6자리, 고유번호 8자리"),
        limit: z.number().int().min(1).max(30).default(10).describe("최대 몇 곳까지 보여 줄지"),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ query, limit }) => {
      const all = searchCompanies(query, Infinity);
      const hits = all.slice(0, limit);
      const first = hits[0];
      const reply = (text: string) => ({ content: [{ type: "text" as const, text }] });
      if (!first) return reply(`'${query}'에 맞는 회사를 찾지 못했습니다. 정확한 회사 이름이나 종목코드(6자리)로 다시 찾아 주세요. 회사 목록 기준일은 ${listAsOf()}입니다.`);

      const notes: string[] = [];
      if (first.by === "alias") {
        const names = all.filter((h) => h.by === "alias").map((h) => h.corp_name).join(", ");
        notes.push(`'${query}': 옛 이름이나 줄임말처럼 널리 쓰는 다른 이름입니다. 금감원에 등록된 이름은 ${names}입니다.`);
        if (all.some((h) => h.by === "exact" && h.corp_name === query.trim())) notes.push(`이름이 '${query.trim()}'인 회사도 있습니다. 찾는 회사가 맞는지 확인하세요.`);
      }
      if (first.by === "fuzzy") notes.push(`이름이 '${query}'인 회사가 없어 비슷한 이름의 상장사를 찾았습니다. 맞는 회사인지 확인하세요.`);
      const sameName = all.filter((h) => h.corp_name === first.corp_name).length;
      if (sameName > 1 && !first.market) notes.push(`이름이 같은 회사가 ${sameName}곳입니다. opendart_get_company_info 로 맞는 회사인지 확인하세요.`);
      if (all.length > hits.length) notes.push(`맞는 회사 ${all.length}곳 가운데 ${hits.length}곳만 보여 줍니다. 이름을 더 적거나 limit 값을 늘리세요.`);

      const note = await footer?.();
      return reply([
        `## 회사 찾기 - ${query}`,
        ...notes,
        "",
        table(["회사명", "고유번호", "종목코드", "구분"], hits.map((c) => [cell(c.corp_name), c.corp_code, c.stock_code || "-", statusOf(c)])),
        "",
        `${footer ? "" : "다른 도구의 corp_code 에는 고유번호를 넣습니다. "}회사 목록 기준일 ${listAsOf()}.`,
        ...(note ? ["", note] : []),
      ].join("\n"));
    },
  );
}

export const registerWorkflowTools = (server: McpServer) => registerSearchCompany(server, {
  title: "회사 찾기 (Search Company)",
  description: "회사 이름이나 종목코드로 고유번호(corp_code)를 찾는다. 다른 도구를 쓰기 전에 먼저 부른다. 옛 이름(두산중공업), 줄임말(삼전), 초성(ㅅㅅㅈㅈ), 영문 이름(Samsung Electronics)으로도 찾을 수 있다",
});
