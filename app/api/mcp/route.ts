import { createMcpHandler } from "mcp-handler";
import { runWithRequestApiKey } from "@/lib/opendart/client";
import { INSTRUCTIONS, registerAllTools, registerTools } from "@/lib/tools";
import { version } from "@/package.json";

const options = {
  serverInfo: { name: "opendart-mcp", version },
  // 도구 목록은 배포해야만 바뀐다. 구독을 받으면 알릴 것 없이 연결만 60초 동안 붙들게 된다.
  capabilities: { tools: { listChanged: false } },
  maxSubscriptions: 0,
  verboseLogs: true,
};
const grouped = createMcpHandler(registerTools, { ...options, instructions: INSTRUCTIONS });
/** 묶기 전의 도구 83개. 도구 이름을 적어 둔 설정이 있는 사람을 위해 주소에 tools=all 을 붙이면 그대로 쓰게 한다. */
const all = createMcpHandler(registerAllTools, options);

/** 주소에 적은 인증키가 먼저다. 없으면 claude.ai 커넥터가 보낼 수 있는 요청 머리글에서 찾는다. */
function apiKeyOf(url: URL, headers: Headers): [key: string | undefined, from: "url" | "header"] {
  const inUrl = url.searchParams.get("opendart_key");
  if (inUrl) return [inUrl, "url"];
  // authorization 은 다른 용도로도 쓰인다. OpenDART 인증키 모양(16진수 40자)일 때만 쓰고, 아니면 금감원에 보내지 않는다.
  const bearer = headers.get("authorization")?.match(/^(?:Bearer\s+)?([0-9a-f]{40})$/i)?.[1];
  return [(headers.get("x-api-key") ?? headers.get("x-auth-token") ?? bearer)?.trim(), "header"];
}

async function handler(req: Request) {
  const url = new URL(req.url);
  const [key, from] = apiKeyOf(url, req.headers);
  return runWithRequestApiKey(key, () => (url.searchParams.get("tools") === "all" ? all : grouped)(req), from);
}

// Without an explicit HEAD export, Next.js routes HEAD to the GET handler.
// Answer it immediately with the same 405 that GET returns.
function head() {
  return new Response(null, { status: 405, headers: { Allow: "POST" } });
}

export { handler as GET, handler as POST, handler as DELETE, head as HEAD };
