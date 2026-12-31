/** Netlify 에서 원문을 받는 길: 함수가 30초에 끊기므로 백그라운드 함수가 받아 저장소에 두고, 조회는 그것을 읽는다. */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { strToU8, unzipSync, zipSync } from "fflate";
import { plainFetch, saveFiling, useBlobs, type Blobs } from "@/lib/opendart/filing-store";
import { runWithRequestApiKey } from "@/lib/opendart/client";
import { getDocument } from "@/lib/opendart/document";
import background, { config } from "@/netlify/functions/fetch-filing.mjs";
import { loadTools } from "./helpers";

const KEY = "a".repeat(40);
const kept = new Map<string, unknown>();
const fake: Blobs = {
  get: (async (key: string) => kept.get(key) ?? null) as Blobs["get"],
  set: async (key, value) => void kept.set(key, value),
  setJSON: async (key, value) => void kept.set(key, JSON.parse(JSON.stringify(value))),
  delete: async (key) => void kept.delete(key),
};
const read = (args: object) => loadTools("grouped", KEY).get("opendart_read_document")!.call(args as Record<string, unknown>);
const filing = (no: string) => zipSync({ [`${no}.xml`]: strToU8("<DOCUMENT><BODY><SECTION-1><TITLE ATOC=\"Y\">I. 개요</TITLE><P>본문 글</P></SECTION-1></BODY></DOCUMENT>"), "그림.jpg": new Uint8Array(200_000) }, { level: 0 });

let started: { url: string; key: string | null; no: string }[] = [];
/** 백그라운드 함수를 부르면 run 을 하고 202 를 돌려준다. 금감원 주소는 dart 가 답한다. */
function serve(run: (no: string, key: string) => unknown, dart: (no: string) => BodyInit = (no) => filing(no) as BodyInit) {
  started = [];
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.hostname === "opendart.fss.or.kr") return new Response(dart(url.searchParams.get("rcept_no")!));
    const no = JSON.parse(String(init!.body)).rcept_no;
    const key = new Headers(init!.headers).get("x-api-key");
    started.push({ url: url.href, key, no });
    void run(no, key!);
    return new Response(null, { status: 202 });
  }) as typeof fetch;
}

const log = console.log;
const logged: string[] = [];
before(() => { process.env.SITE_ID = "site"; process.env.URL = "https://example.netlify.app"; useBlobs(fake); console.log = (...a) => void logged.push(a.join(" ")); });
after(() => { delete process.env.SITE_ID; delete process.env.URL; console.log = log; });
beforeEach(() => kept.clear());

test("백그라운드 함수가 받아 둔 원문을 읽고, 그림은 이름만 남긴다", async () => {
  const no = "20260810000001";
  serve((n, key) => saveFiling(n, key));
  const { text, isError } = await read({ rcept_no: no });
  assert.equal(isError, false, text);
  assert.match(text, /I\. 개요/);
  assert.match(text, /그림\.jpg/);
  assert.deepEqual(started, [{ url: "https://example.netlify.app/.netlify/functions/fetch-filing", key: KEY, no }]);
  assert.deepEqual([...kept.keys()], [no], "받는 중 표시는 지운다");
  assert.ok((kept.get(no) as ArrayBuffer).byteLength < 5_000);
  assert.deepEqual(Object.keys(unzipSync(new Uint8Array(kept.get(no) as ArrayBuffer))).sort(), [`${no}.xml`, "_unread.json"]);
  assert.ok(!JSON.stringify([...kept.entries()]).includes(KEY) && !logged.join().includes(KEY), "인증키를 저장하거나 기록하지 않는다");
  assert.match(logged.at(-1)!, /첫 응답 .*초, 다 받음 .*초/);
});

test("시간 안에 받지 못하면 끊기기 전에 다시 조회하라고 알리고, 두 번 받지 않는다", async () => {
  const no = "20260810000002";
  serve(() => {});
  const ask = () => runWithRequestApiKey(KEY, () => getDocument(no, KEY), "header", 5_000);
  await assert.rejects(ask(), /받는 중.*다시 조회/);
  await assert.rejects(ask(), /받는 중/);
  assert.equal(started.length, 1);
  // 도중에 죽은 작업은 다시 시작한다
  kept.set(`${no}.state`, { phase: "working", at: Date.now() - 10 * 60_000 });
  await assert.rejects(ask(), /받는 중/);
  assert.equal(started.length, 2);
});

test("받는 중이라는 답은 오류로 표시하지 않는다", async () => {
  const no = "20260810000003", other = "20260810000004";
  serve((n, key) => n === other && saveFiling(n, key));
  const { text, isError } = await read({ rcept_no: `${no},${other}`, find: "본문" });
  assert.equal(isError, false);
  assert.match(text, /20260810000003 의 원문을 금감원에서 받는 중/);
  assert.match(text, /본문 글/);
});

test("금감원이 돌려준 오류를 전하고, 다음 조회는 새로 받는다", async () => {
  const no = "20260810000005";
  serve((n, key) => saveFiling(n, key), () => "<result><status>014</status><message>파일이 존재하지 않습니다.</message></result>");
  const { text, isError } = await read({ rcept_no: no });
  assert.equal(isError, true);
  assert.match(text, /014.*파일이 존재하지/);
  assert.equal(kept.size, 0);
  serve((n, key) => saveFiling(n, key));
  assert.equal((await read({ rcept_no: no })).isError, false);
});

test("백그라운드 함수는 인증키와 접수번호가 맞을 때만 금감원에 묻는다", async () => {
  assert.equal(config.background, true);
  let asked = 0;
  serve(() => {}, (no) => { asked++; return filing(no) as BodyInit; });
  const call = (body: object, headers: Record<string, string>) => background(new Request("https://example.netlify.app/", { method: "POST", headers, body: JSON.stringify(body) }));
  await call({ rcept_no: "20260810000006" }, {});
  await call({ rcept_no: "../x" }, { "x-api-key": KEY });
  assert.equal(asked, 0);
  await call({ rcept_no: "20260810000006" }, { "x-api-key": KEY });
  assert.deepEqual([asked, kept.has("20260810000006")], [1, true]);
});

test("Next.js 가 복제해 준 응답이어도 없는 것을 물은 뒤 멈추지 않는다", async () => {
  // Next.js 의 fetch 처럼 응답을 복제하고 한쪽만 준다. 다른 쪽을 아무도 읽지 않는다.
  const copies: Response[] = [];
  globalThis.fetch = (async () => {
    const response = new Response("not found", { status: 404 });
    copies.push(response.clone());
    return response;
  }) as typeof fetch;
  const ends = (work: Promise<unknown>) => Promise.race([work.then(() => true), new Promise((r) => setTimeout(() => r(false), 300))]);
  assert.equal(await ends((await fetch("https://blobs.example")).body!.cancel()), false, "그냥 쓰면 멈춘다");
  const answer = await plainFetch("https://blobs.example");
  assert.equal(answer.status, 404);
  assert.equal(await ends(answer.body!.cancel()), true);
  globalThis.fetch = (async () => new Response(null, { status: 204 })) as typeof fetch;
  assert.equal((await plainFetch("https://blobs.example")).status, 204);
});

test("저장소가 답하지 않거나 백그라운드 함수를 부르지 못하면 바로 받아 짧은 공시는 연다", async () => {
  const stuck = { ...fake, get: (() => new Promise(() => {})) as Blobs["get"] };
  useBlobs(stuck);
  serve(() => assert.fail("시키지 않는다"));
  const slow = await read({ rcept_no: "20260810000007" });
  assert.equal(slow.isError, false, slow.text);
  assert.match(slow.text, /I\. 개요/);
  useBlobs({ ...fake, get: (async () => { throw new Error("BlobsConsistencyError"); }) as Blobs["get"] });
  assert.equal((await read({ rcept_no: "20260810000008" })).isError, false);
  useBlobs(fake);
  serve(() => {});
  const dart = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => (String(input).includes("fetch-filing") ? new Response(null, { status: 404 }) : dart(input, init))) as typeof fetch;
  assert.equal((await read({ rcept_no: "20260810000009" })).isError, false);
  assert.ok(!logged.join().includes(KEY));
});
