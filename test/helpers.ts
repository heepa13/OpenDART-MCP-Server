import { z } from "zod";
import { registerAllTools, registerTools } from "@/lib/tools";
import { runWithRequestApiKey } from "@/lib/opendart/client";

export type Args = Record<string, unknown>;
export interface Tool {
  name: string;
  title: string;
  description: string;
  inputs: string[];
  /** 고를 수 있는 값이 정해진 인자의 값 목록 */
  options(input: string): string[];
  /** 도구 목록으로 보내는 내용 */
  definition: object;
  call(args: Args): Promise<{ text: string; isError: boolean }>;
}

/** 서버에 등록되는 도구를 그대로 모아 온다. 입력 검사와 기본값도 실제와 같이 거친다. 기본은 옛 도구 83개다. */
export function loadTools(set: "all" | "grouped" = "all", key = "k".repeat(40)): Map<string, Tool> {
  const tools = new Map<string, Tool>();
  const registerTool = (name: string, config: any, handler: any) => {
    const schema = config.inputSchema;
    tools.set(name, {
      name,
      title: config.title,
      description: config.description,
      inputs: Object.keys(schema?.shape ?? {}),
      options(input) {
        let s = schema.shape[input];
        while (!s.options) s = s.element ?? s.unwrap();
        return s.options;
      },
      definition: { name, title: config.title, description: config.description, inputSchema: z.toJSONSchema(schema, { io: "input" }), annotations: config.annotations },
      async call(args) {
        const parsed = schema ? schema.parse(args) : {};
        const r = await runWithRequestApiKey(key, () => handler(parsed, {}));
        return { text: r.content.map((c: any) => c.text).join("\n"), isError: !!r.isError };
      },
    });
  };
  (set === "all" ? registerAllTools : registerTools)({ registerTool } as never);
  return tools;
}

export interface DartCall { endpoint: string; query: Record<string, string>; key: string }

/** 금감원 서버 대신 답한다. 도구 코드는 손대지 않고 fetch 만 바꾼다. */
export function fakeDart(answer: (endpoint: string, query: Record<string, string>) => object | Response): DartCall[] {
  const calls: DartCall[] = [];
  globalThis.fetch = (async (input: string | URL) => {
    const url = new URL(String(input));
    const endpoint = url.pathname.replace(/^\/api\//, "").replace(/\.\w+$/, "");
    const { crtfc_key: key, ...query } = Object.fromEntries(url.searchParams);
    calls.push({ endpoint, query, key });
    const a = answer(endpoint, query);
    return a instanceof Response ? a : Response.json(a);
  }) as typeof fetch;
  return calls;
}

export const ok = (list: object[], extra: object = {}) => ({ status: "000", message: "정상", list, ...extra });
export const none = { status: "013", message: "조회된 데이타가 없습니다." };

/** 출력에 든 표를 (칸 이름, 값) 짝으로 푼다. '항목 | 내용' 표는 줄마다 한 짝이다. */
export function pairs(text: string): [string, string][] {
  const out: [string, string][] = [];
  let head: string[] | null = null;
  for (const line of text.split("\n")) {
    if (!line.startsWith("|")) { head = null; continue; }
    const cells = line.split(/(?<!\\)\|/).slice(1, -1).map((c) => c.trim());
    if (cells.every((c) => /^:?-+:?$/.test(c))) continue;
    if (!head) { head = cells; continue; }
    if (head[0] === "항목" && head[1] === "내용") out.push([cells[0], cells[1]]);
    else cells.forEach((c, i) => out.push([head![i], c]));
  }
  return out;
}

/** 표의 첫 칸들이 key 로 시작하는 줄을 { 칸 이름: 값 } 으로 찾는다. */
export function row(text: string, ...key: string[]): Record<string, string> | undefined {
  let head: string[] | null = null;
  for (const line of text.split("\n")) {
    if (!line.startsWith("|")) { head = null; continue; }
    const cells = line.split(/(?<!\\)\|/).slice(1, -1).map((c) => c.trim());
    if (cells.every((c) => /^:?-+:?$/.test(c))) continue;
    if (!head) { head = cells; continue; }
    if (key.every((k, i) => cells[i] === k)) return Object.fromEntries(head.map((h, i) => [h, cells[i]]));
  }
}
