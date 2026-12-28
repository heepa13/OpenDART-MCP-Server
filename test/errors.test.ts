/** 금감원 서버가 오류를 주거나 느릴 때 */
import { afterEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { spec } from "@/lib/opendart/spec";
import { fakeDart, loadTools } from "./helpers";

const call = () => loadTools().get("opendart_lawsuit")!.call({ corp_code: "00126380", bgn_de: "20250101", end_de: "20251231" });
const status = async (code: string, message = "") => { fakeDart(() => ({ status: code, message })); return call(); };
afterEach(() => mock.timers.reset());

test("점검 중이라는 응답을 한도 초과로 잘못 알리지 않는다", async () => {
  const r = await status("800", "시스템 점검으로 인한 서비스가 중지 중입니다.");
  assert.equal(r.isError, true);
  assert.match(r.text, /점검/);
  assert.ok(!/한도/.test(r.text));
});

test("금감원이 알려 준 까닭을 그대로 전한다", async () => {
  assert.match((await status("100", "corp_code가 없는 경우 검색기간은 3개월만 가능합니다.")).text, /검색기간은 3개월만/);
  assert.match((await status("021", "조회 가능한 회사 개수가 초과하였습니다.(최대 100건)")).text, /100/);
});

test("금감원이 까닭을 적지 않으면 명세에 있는 안내를 쓴다", async () => {
  for (const code of ["010", "011", "012", "014", "020", "021", "100", "101", "800", "901"]) {
    const { text } = await status(code);
    assert.ok(text.includes(spec.messages[code].slice(0, 12)), `${code}: ${text}`);
  }
});

test("JSON 이 아닌 안내 쪽이 오면 금감원 서버 문제라고 알린다", async () => {
  fakeDart(() => new Response("<html>점검</html>", { status: 200, headers: { "content-type": "text/html" } }));
  const r = await call();
  assert.equal(r.isError, true);
  assert.match(r.text, /금감원 서버/);
  assert.ok(!/Unexpected token/.test(r.text));
});

test("응답이 계속 늦으면 서버 제한 60초 안에 멈추고 까닭을 알린다", async () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  const limits: number[] = [];
  mock.method(AbortSignal, "timeout", (ms: number) => { limits.push(ms); return new AbortController().signal; });
  globalThis.fetch = (async () => {
    mock.timers.tick(limits.at(-1)!); // 정해진 시간을 다 쓰고 끊긴다
    throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
  }) as typeof fetch;
  const pending = call();
  for (let i = 0; i < 50; i++) { await new Promise((r) => setImmediate(r)); mock.timers.tick(500); }
  const r = await pending;
  mock.restoreAll();
  assert.ok(limits.length >= 2, `시도 ${limits.length}번`);
  assert.ok(limits.reduce((a, b) => a + b, 0) <= 50_000, `기다린 시간 ${limits.join("+")}ms`);
  assert.match(r.text, /늦/);
  assert.equal(r.isError, true);
});

test("잠깐 끊긴 것은 다시 시도해서 이어 간다", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  let n = 0;
  fakeDart(() => (++n === 1 ? new Response("busy", { status: 503 }) : { status: "013", message: "" }));
  const pending = call();
  for (let i = 0; i < 20; i++) { await new Promise((r) => setImmediate(r)); mock.timers.tick(500); }
  assert.equal((await pending).isError, false);
  assert.equal(n, 2);
});

test("인증키가 없으면 어떻게 넣는지 알려 주고, 오류 글에 키를 적지 않는다", async () => {
  const { runWithRequestApiKey } = await import("@/lib/opendart/client");
  const saved = process.env.OPENDART_API_KEY;
  delete process.env.OPENDART_API_KEY;
  const { resolveApiKey } = await import("@/lib/opendart/client");
  assert.throws(() => runWithRequestApiKey(null, () => resolveApiKey()), /opendart_key/);
  if (saved) process.env.OPENDART_API_KEY = saved;
  assert.ok(!(await status("010")).text.includes("kkkk"));
});

test("주소를 두 곳 물어보는 도구도 모두 합쳐 60초를 넘기지 않는다", async () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  const limits: number[] = [];
  mock.method(AbortSignal, "timeout", (ms: number) => { limits.push(ms); return new AbortController().signal; });
  const tries: Record<string, number> = {};
  globalThis.fetch = (async (url: URL) => {
    const n = (tries[url.pathname] = (tries[url.pathname] ?? 0) + 1);
    if (n > 2) return Response.json({ status: "013" }); // 두 번 끊긴 뒤에야 답한다
    mock.timers.tick(limits.at(-1)!);
    throw new DOMException("timeout", "TimeoutError");
  }) as typeof fetch;
  const pending = loadTools().get("opendart_top5_compensation")!.call({ corp_code: "00126380", bsns_year: "2025", reprt_code: "11011" });
  let done = 0;
  void pending.then(() => { done = Date.now(); });
  for (let i = 0; i < 400 && !done; i++) { await new Promise((r) => setImmediate(r)); if (!done) mock.timers.tick(100); }
  const { text } = await pending;
  mock.restoreAll();
  assert.ok(done <= 55_000, `모두 ${done}ms (${limits.join("+")})`);
  assert.match(text, /늦|찾지 못했습니다/);
});

test("통신 오류 글에 인증키가 든 주소를 옮기지 않는다", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  globalThis.fetch = (async (url: URL) => { throw new TypeError(`fetch failed: ${url}`); }) as typeof fetch;
  const pending = call();
  for (let i = 0; i < 20; i++) { await new Promise((r) => setImmediate(r)); mock.timers.tick(500); }
  const { text, isError } = await pending;
  assert.equal(isError, true);
  assert.ok(!text.includes("kkkk") && !text.includes("crtfc_key"), text);
});
