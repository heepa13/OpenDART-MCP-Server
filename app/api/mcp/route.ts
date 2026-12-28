import { createMcpHandler } from "mcp-handler";
import { runWithRequestApiKey } from "@/lib/opendart/client";
import { registerAllTools } from "@/lib/tools";
import { version } from "@/package.json";

const mcpHandler = createMcpHandler(registerAllTools, {
  serverInfo: { name: "opendart-mcp", version },
  // 도구 목록은 배포해야만 바뀐다. 구독을 받으면 알릴 것 없이 연결만 60초 동안 붙들게 된다.
  capabilities: { tools: { listChanged: false } },
  maxSubscriptions: 0,
  verboseLogs: true,
});

async function handler(req: Request) {
  const apiKey = new URL(req.url).searchParams.get("opendart_key");
  return runWithRequestApiKey(apiKey, () => mcpHandler(req));
}

// Without an explicit HEAD export, Next.js routes HEAD to the GET handler.
// Answer it immediately with the same 405 that GET returns.
function head() {
  return new Response(null, { status: 405, headers: { Allow: "POST" } });
}

export { handler as GET, handler as POST, handler as DELETE, head as HEAD };
