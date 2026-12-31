import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { resolveApiKey } from "@/lib/opendart/client";
import { formatApiError } from "@/lib/opendart/errors";
import { clip } from "@/lib/opendart/render";

/** 모든 도구는 조회만 한다. */
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };

const date = z.string().regex(/^\d{8}$/, "YYYYMMDD 여덟 자리로 적어 주세요");

export const inputs = {
  corpCode: z.string().length(8, "고유번호는 여덟 자리입니다. opendart_search_company 로 찾아 주세요").describe("고유번호 8자리(corp_code). opendart_search_company 로 찾는다"),
  corpCodes: z.string().describe("고유번호 8자리를 쉼표로 이어 최대 100곳. 예: 00126380,00164779"),
  year: z.string().regex(/^\d{4}$/, "YYYY 네 자리로 적어 주세요").describe("보고서가 다루는 사업연도(YYYY). '2025년 사업보고서' → 2025. 제출한 해가 아니므로 1을 빼지 않는다. 2015년부터 있음"),
  report: z.enum(["11011", "11012", "11013", "11014"]).describe("11011=사업보고서, 11012=반기보고서, 11013=1분기보고서, 11014=3분기보고서"),
  date,
  apiKey: z.string().optional().describe("인증키를 따로 쓸 때만 넣는다"),
};

const part = z.number().int().min(1).default(1).describe("결과가 길어 나뉘었을 때 몇 번째 부분을 볼지");

/**
 * 도구의 인자. 정해진 이름만 받는다. 없는 이름(bsns_year, corp_code)을 말없이 빼면 묻지 않은 연도나 회사를 답하게 되므로,
 * 조회하지 않고 쓸 수 있는 이름을 알려 준다.
 */
export function toolInput<S extends z.ZodRawShape>(shape: S) {
  const names = Object.keys(shape).join(", ");
  return z.strictObject(shape, {
    error: (issue) => (issue.code === "unrecognized_keys"
      ? `없는 인자입니다: ${issue.keys.join(", ")}. ${names ? `쓸 수 있는 인자: ${names}` : "이 도구에는 넣을 인자가 없습니다"}.`
      : undefined),
  });
}

/**
 * 조회 도구 하나를 등록한다. 인증키 찾기, 분량 줄이기, 오류 안내를 여기서 한 번에 처리한다.
 * run 은 보여 줄 글을 돌려준다. 줄 수를 미리 알 수 없는 도구는 paged 로 나눠 볼 수 있게 한다.
 * ownPages 는 도구가 part 를 직접 받아 필요한 부분만 만든다.
 * keyless 는 인증키 인자를 받지 않는다. 대화에 키를 적게 하지 않으려는 것이다.
 */
export function registerQuery<S extends z.ZodRawShape>(
  server: McpServer,
  name: string,
  config: { title: string; description: string; input: S; paged?: boolean; ownPages?: boolean; keyless?: boolean },
  run: (args: z.infer<z.ZodObject<S>>, apiKey: string) => Promise<string>,
) {
  server.registerTool(
    name,
    {
      title: config.title,
      description: config.description,
      inputSchema: toolInput({ ...config.input, ...(config.paged ? { part } : {}), ...(config.keyless ? {} : { api_key: inputs.apiKey }) }),
      annotations: READ_ONLY,
    },
    async (args) => {
      const { api_key, part: at, ...rest } = args as Record<string, unknown> & { api_key?: string; part?: number };
      try {
        const text = await run((config.ownPages ? { ...rest, part: at } : rest) as z.infer<z.ZodObject<S>>, resolveApiKey(api_key));
        return { content: [{ type: "text" as const, text: config.ownPages ? text : clip(text, at) }] };
      } catch (e) {
        return { content: [{ type: "text" as const, text: formatApiError(e) }], isError: true };
      }
    },
  );
}
