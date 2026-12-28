/** 연결 상태와 새 버전 알림 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { version } from "@/package.json";
import { fakeDart, loadTools } from "./helpers";

const fresh = async (newest: string | Error, dart: object = { status: "000", corp_name: "삼성전자(주)" }) => {
  fakeDart(() => dart);
  const answer = globalThis.fetch;
  const asked: string[] = [];
  globalThis.fetch = (async (url: string | URL, init: RequestInit) => {
    if (!String(url).includes("githubusercontent")) return answer(url, init);
    asked.push(String(url));
    if (newest instanceof Error) throw newest;
    return Response.json({ version: newest });
  }) as typeof fetch;
  return asked;
};
const call = async (name: string, args = {}) => (await loadTools("grouped").get(name)!.call(args)).text;

test("인증키가 실제로 되는지 확인해 알려 준다", async () => {
  await fresh(version);
  const good = await call("opendart_status");
  assert.match(good, /인증키: 정상 \(서버 주소의 opendart_key\)/);
  assert.ok(good.includes(version) && !/새 버전/.test(good), good);
  assert.match(good, /x-api-key/);
  assert.match(good, /tools=all/);
  assert.ok(!/(한다|붙인다|넣는다)\./.test(good), "다른 결과와 같은 문체로 쓴다");
  await fresh(version, { status: "010", message: "등록되지 않은 키입니다." });
  const bad = await call("opendart_status");
  assert.match(bad, /조회 실패.*등록되지 않은 키/);
  assert.ok(!bad.includes("kkkk"), "인증키를 보여 주지 않는다");
});
