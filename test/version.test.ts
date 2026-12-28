/** 새 버전 알림. 확인한 결과를 하루 동안 기억하므로 파일을 나눠 처음부터 시험한다. */
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { version } from "@/package.json";
import { loadTools } from "./helpers";

test("포크한 서버보다 원본이 새 버전이면 알리고, 하루에 한 번만 확인한다", async () => {
  mock.timers.enable({ apis: ["Date"], now: 0 });
  const answers: (string | Error)[] = [new Error("연결 안 됨"), version, "99.0.0", "이상한 값"];
  let asked = 0;
  globalThis.fetch = (async () => {
    const a = answers[asked++];
    if (a instanceof Error) throw a;
    return Response.json({ version: a });
  }) as typeof fetch;
  const search = async () => (await loadTools("grouped").get("opendart_search_company")!.call({ query: "005930" })).text;
  const day = 24 * 3_600_000 + 1;
  for (const [found, count] of [[false, 1], [false, 1]] as const) {
    assert.equal(/새 버전/.test(await search()), found, "확인하지 못해도 조회는 된다");
    assert.equal(asked, count);
  }
  mock.timers.tick(day);
  assert.ok(!/새 버전/.test(await search()));
  mock.timers.tick(day);
  const text = await search();
  assert.match(text, /삼성전자/);
  assert.match(text, /새 버전 99\.0\.0/);
  assert.match(text, /Sync fork/);
  mock.timers.tick(day);
  assert.ok(!/새 버전/.test(await search()));
  assert.equal(asked, 4);
  mock.timers.reset();
});
