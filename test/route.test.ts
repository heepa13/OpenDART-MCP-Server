/** 커넥터가 실제로 부르는 주소(/api/mcp)를 요청 그대로 시험한다. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeDart, none } from "./helpers";

const route = () => import("../app/api/mcp/route");
const HEADERS = { "content-type": "application/json", accept: "application/json, text/event-stream" };

async function rpc(method: string, params: object, { key = "", headers = {}, query = "" } = {}) {
  const url = `https://example.com/api/mcp?${key && `opendart_key=${key}&`}${query}`;
  const { POST } = await route();
  const res = await POST(new Request(url, { method: "POST", headers: { ...HEADERS, ...headers }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }));
  const text = await res.text();
  const data = text.match(/^data: (.*)$/m)?.[1] ?? text;
  return { status: res.status, body: JSON.parse(data) };
}

test("지금 쓰는 커넥터(2025년 규격)가 연결하고 도구 목록을 받는다", async () => {
  const init = await rpc("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "0" } });
  assert.equal(init.status, 200);
  assert.equal(init.body.result.protocolVersion, "2025-11-25");
  assert.notEqual(init.body.result.capabilities.tools.listChanged, true, "바뀌지 않는 도구 목록을 구독하게 하지 않는다");
  const { body } = await rpc("tools/list", {}, { headers: { "mcp-protocol-version": "2025-11-25" } });
  const names = body.result.tools.map((t: { name: string }) => t.name);
  assert.equal(names.length, 10);
  assert.ok(names.includes("opendart_search_company") && names.includes("opendart_status"));
  for (const t of body.result.tools) assert.equal(t.inputSchema.type, "object", t.name);
});

test("새 규격(2026-07-28)으로도 연결된다", async () => {
  const headers = { "mcp-protocol-version": "2026-07-28", "mcp-method": "server/discover" };
  const { status, body } = await rpc("server/discover", { _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": { name: "test", version: "0" }, "io.modelcontextprotocol/clientCapabilities": {} } }, { headers });
  assert.equal(status, 200, JSON.stringify(body).slice(0, 300));
  assert.ok(body.result, JSON.stringify(body).slice(0, 300));
});

test("동시에 들어온 요청의 인증키가 서로 섞이지 않는다", async () => {
  const calls = fakeDart(() => none);
  const args = (corp_code: string) => ({ name: "opendart_lawsuit", arguments: { corp_code, bgn_de: "20250101", end_de: "20251231" } });
  await Promise.all(Array.from({ length: 20 }, (_, i) => rpc("tools/call", args(String(10000000 + i)), { key: `key-${10000000 + i}`, query: "tools=all" })));
  assert.equal(calls.length, 20);
  for (const c of calls) assert.equal(c.key, `key-${c.query.corp_code}`);
});

test("입력이 틀리면 무엇을 고칠지 알려 준다", async () => {
  const { body } = await rpc("tools/call", { name: "opendart_get_company_info", arguments: { corp_code: "126380" } }, { query: "tools=all" });
  assert.match(JSON.stringify(body), /고유번호는 여덟 자리/);
});

// 예전 도구 목록을 기억하는 대화나, AI 가 bsns_year 처럼 금감원 이름을 넣은 경우. 말없이 빼면 묻지 않은 회사나 연도를 답하게 된다.
test("없는 인자를 넣으면 조회하지 않고 쓸 수 있는 인자를 알려 준다", async () => {
  const calls = fakeDart(() => none);
  const ask = async (name: string, args: object, query = "") => (await rpc("tools/call", { name, arguments: args }, { key: "k", query })).body.result;
  for (const [name, args, wrong, right] of [
    ["opendart_search_disclosure", { corp_code: "00126380", pblntf_ty: "A" }, /corp_code, pblntf_ty/, /company, type/],
    ["opendart_financial_statements", { company: "삼성전자", bsns_year: "2023" }, /bsns_year/, /year/],
    ["opendart_status", { corp_code: "00126380" }, /corp_code/, /없/],
  ] as const) {
    const r = await ask(name, args);
    assert.equal(r.isError, true, name);
    assert.match(r.content[0].text, wrong);
    assert.match(r.content[0].text, right);
  }
  assert.equal((await ask("opendart_lawsuit", { corp_code: "00113359", bgn_de: "20250101", end_de: "20251231", company: "교보증권" }, "tools=all")).isError, true);
  assert.equal(calls.length, 0, "금감원에 묻지 않는다");
});

test("도구 목록에도 정해진 인자만 받는다고 적는다", async () => {
  for (const query of ["", "tools=all"]) {
    const { body } = await rpc("tools/list", {}, { headers: { "mcp-protocol-version": "2025-11-25" }, query });
    for (const t of body.result.tools) assert.equal(t.inputSchema.additionalProperties, false, t.name);
  }
});

test("예전에 멈추던 HEAD 요청에 바로 답한다", async () => {
  const { HEAD } = await route();
  assert.equal(HEAD().status, 405);
});

test("구독 요청을 받아도 연결을 붙들고 있지 않는다", async () => {
  const { POST } = await route();
  const meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": { name: "test", version: "0" }, "io.modelcontextprotocol/clientCapabilities": {} };
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "subscriptions/listen", params: { notifications: { toolsListChanged: true }, _meta: meta } });
  const res = await POST(new Request("https://example.com/api/mcp", { method: "POST", headers: { ...HEADERS, "mcp-protocol-version": "2026-07-28", "mcp-method": "subscriptions/listen" }, body }));
  const ended = await Promise.race([res.text().then(() => true), new Promise((r) => setTimeout(() => r(false), 1500))]);
  assert.equal(ended, true, "응답이 끝나지 않음");
});

test("주소에 tools=all 을 붙이면 예전 도구 83개를 쓴다", async () => {
  const { body } = await rpc("tools/list", {}, { headers: { "mcp-protocol-version": "2025-11-25" }, query: "tools=all" });
  const names = body.result.tools.map((t: { name: string }) => t.name);
  assert.equal(names.length, 83);
  assert.ok(names.includes("opendart_lawsuit") && names.includes("get_api_key_status"));
});

test("연결할 때 사용 안내를 보낸다. 앞부분에서 잘려도 무엇을 하는 서버인지 알 수 있다", async () => {
  const params = { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "0" } };
  const { instructions } = (await rpc("initialize", params)).body.result;
  assert.ok(instructions.length <= 2_048, `${instructions.length}자`);
  assert.match(instructions.slice(0, 200), /DART/);
  assert.match(instructions, /company/);
  assert.equal((await rpc("initialize", params, { query: "tools=all" })).body.result.instructions, undefined, "예전 도구에는 맞지 않는 안내다");
});

test("인증키를 주소 대신 요청 머리글로 보낼 수 있다", async () => {
  const args = { name: "opendart_get_company_info", arguments: { company: "00126380" } };
  const asked = async (options: object) => { const calls = fakeDart(() => none); await rpc("tools/call", args, options); return calls[0]?.key; };
  assert.equal(await asked({ headers: { "x-api-key": "header-key" } }), "header-key");
  assert.equal(await asked({ headers: { "x-auth-token": "token-key" } }), "token-key");
  const hex = "0123456789abcdef0123456789abcdef01234567";
  assert.equal(await asked({ headers: { authorization: `Bearer ${hex}` } }), hex);
  assert.equal(await asked({ headers: { authorization: hex } }), hex);
  // 다른 용도의 토큰을 인증키로 알고 금감원에 보내면 안 된다
  process.env.OPENDART_API_KEY = "env-key";
  assert.equal(await asked({ headers: { authorization: "Bearer other-service-token" } }), "env-key");
  delete process.env.OPENDART_API_KEY;
  assert.equal(await asked({ key: "url-key", headers: { "x-api-key": "header-key" } }), "url-key", "주소에 넣은 키가 먼저다");
});

test("인증키가 없으면 머리글이나 주소로 넣는 방법을 안내하고, 대화에 적으라고 하지 않는다", async () => {
  delete process.env.OPENDART_API_KEY;
  const { body } = await rpc("tools/call", { name: "opendart_get_company_info", arguments: { company: "삼성전자" } });
  const text = body.result.content[0].text;
  assert.ok(text.includes("x-api-key") && text.includes("opendart_key="), text);
  assert.ok(!/api_key/.test(text.replace(/opendart_key/g, "")), text);
  const status = await rpc("tools/call", { name: "get_api_key_status", arguments: {} }, { query: "tools=all", headers: { "x-api-key": "k" } });
  assert.match(status.body.result.content[0].text, /머리글/);
});
