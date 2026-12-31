import { getStore } from "@netlify/blobs";
import { getZip, runWithRequestApiKey, timeLeft } from "./client";
import { OpenDartError } from "./errors";
import { slimZip } from "./document";

/**
 * Netlify 에서 공시 원문을 받는 길.
 * 조회 함수는 30초에 끊기는데 증권신고서는 그 안에 받지 못한다. 15분까지 도는 백그라운드 함수(netlify/functions/fetch-filing.mts)가
 * 받아서 저장소(Netlify Blobs)에 두고, 조회 함수는 기다렸다가 읽는다. 시간이 모자라면 다시 조회하라고 알린다.
 * 저장하는 것은 누구에게나 공개된 공시뿐이다. 인증키는 백그라운드 함수에 요청 머리글로 넘기고, 저장하거나 기록하지 않는다.
 */

interface State { phase: "working" | "failed"; at: number; message?: string; status?: string }

/** Netlify Blobs 가운데 쓰는 것만 */
export interface Blobs {
  get(key: string, options: { type: "arrayBuffer" }): Promise<ArrayBuffer | null>;
  get(key: string, options: { type: "json" }): Promise<unknown>;
  set(key: string, value: ArrayBuffer): Promise<unknown>;
  setJSON(key: string, value: unknown): Promise<unknown>;
  delete(key: string): Promise<unknown>;
}

let blobs: () => Blobs = () => getStore({ name: "filings", consistency: "strong" }) as unknown as Blobs;
/** 시험에서 저장소를 바꿔 끼운다. */
export const useBlobs = (fake: Blobs) => { blobs = () => fake; };

const POLL_MS = 1_500;
/** 답을 만들어 보낼 시간을 남긴다. */
const RESERVE_MS = 3_000;
/** 백그라운드 함수가 도중에 죽었다고 보고 다시 시작할 때까지 */
const STALE_MS = 6 * 60_000;

const stateKey = (rcept_no: string) => `${rcept_no}.state`;

/** 아직 받는 중이라 기다렸다가 다시 조회하면 되는 상태 */
export class FilingPending extends Error {
  constructor(rcept_no: string) {
    super(`접수번호 ${rcept_no} 의 원문을 금감원에서 받는 중입니다. 증권신고서처럼 큰 공시는 처음 한 번 1분 남짓 걸립니다. 오류가 아니니 20초쯤 뒤에 같은 조건으로 다시 조회하세요. 한 번 받은 공시는 바로 열립니다.`);
    this.name = "FilingPending";
  }
}

async function start(rcept_no: string, apiKey: string, store: Blobs) {
  await store.setJSON(stateKey(rcept_no), { phase: "working", at: Date.now() } satisfies State);
  const response = await fetch(new URL("/.netlify/functions/fetch-filing", process.env.URL), {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": apiKey },
    body: JSON.stringify({ rcept_no }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => undefined);
  if (response?.ok) return;
  await store.delete(stateKey(rcept_no));
  throw new Error(`[OpenDART] 원문을 받는 작업을 시작하지 못했습니다(HTTP ${response?.status ?? "응답 없음"}). 잠시 뒤 다시 조회하세요.`);
}

/** 저장소에 있으면 바로, 없으면 받게 하고 남은 시간만큼 기다린다. */
export async function fetchThroughStore(rcept_no: string, apiKey: string): Promise<Uint8Array> {
  const store = blobs();
  for (let first = true; ; first = false) {
    const saved = await store.get(rcept_no, { type: "arrayBuffer" });
    if (saved) return new Uint8Array(saved);
    const state = (await store.get(stateKey(rcept_no), { type: "json" })) as State | null;
    if (state?.phase === "failed") {
      // 한 번 알린 실패는 지워서 다음 조회가 새로 받게 한다.
      await store.delete(stateKey(rcept_no));
      if (state.status) throw new OpenDartError(state.status, state.message, "document");
      throw new Error(state.message);
    }
    if (first && !(state && Date.now() - state.at < STALE_MS)) await start(rcept_no, apiKey, store);
    if (timeLeft() < RESERVE_MS + POLL_MS) throw new FilingPending(rcept_no);
    await new Promise((done) => setTimeout(done, POLL_MS));
  }
}

/** 백그라운드 함수가 하는 일. 실패해도 던지지 않는다. 던지면 Netlify 가 같은 요청을 되풀이한다. */
export async function saveFiling(rcept_no: string, apiKey: string): Promise<void> {
  const store = blobs();
  const began = Date.now();
  const since = () => ((Date.now() - began) / 1000).toFixed(1);
  let answered = "";
  try {
    const zip = await runWithRequestApiKey(
      apiKey,
      () => getZip("document", { rcept_no }, apiKey, { attemptMs: 4 * 60_000, onStart: () => { answered = since(); } }),
      "header",
      10 * 60_000,
    );
    const got = since();
    const slim = slimZip(zip);
    await store.set(rcept_no, slim.slice().buffer);
    await store.delete(stateKey(rcept_no));
    console.log(`[원문] ${rcept_no}: 첫 응답 ${answered}초, 다 받음 ${got}초, 저장까지 ${since()}초. ${(zip.length / 1e6).toFixed(2)}MB → ${(slim.length / 1e6).toFixed(2)}MB`);
  } catch (e) {
    const known = e instanceof OpenDartError ? { status: e.status } : {};
    const message = e instanceof Error ? e.message : "원문을 받지 못했습니다.";
    console.log(`[원문] ${rcept_no}: ${since()}초 뒤 실패. ${message}`);
    await store.setJSON(stateKey(rcept_no), { phase: "failed", at: Date.now(), message: known.status ? undefined : message, ...known } satisfies State);
  }
}
