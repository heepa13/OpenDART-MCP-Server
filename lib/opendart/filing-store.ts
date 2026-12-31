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

/**
 * 저장소에 묻는 fetch. 답을 끝까지 읽어 새 응답으로 만들어 준다.
 * Next.js 는 fetch 의 응답을 둘로 복제해 하나만 돌려준다. 저장소 라이브러리는 없는 것을 물었을 때(404) 그 본문을 cancel() 하고 기다리는데,
 * 복제된 응답은 두 쪽을 모두 버려야 cancel() 이 끝나므로 영영 멈춘다. 그래서 처음 여는 공시마다 함수가 30초에 끊겼다(2026-12-31 확인).
 */
export async function plainFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const limit = init?.body instanceof ArrayBuffer ? UPLOAD_MS : STORE_MS;
  const response = await fetch(input, { ...init, cache: "no-store", signal: AbortSignal.timeout(limit) });
  const body = await response.arrayBuffer();
  return new Response(body.byteLength ? body : null, { status: response.status, statusText: response.statusText, headers: response.headers });
}

let blobs: () => Blobs = () => getStore({ name: "filings", consistency: "strong", fetch: plainFetch as typeof fetch }) as unknown as Blobs;
/** 시험에서 저장소를 바꿔 끼운다. */
export const useBlobs = (fake: Blobs) => { blobs = () => fake; };

const POLL_MS = 1_500;
/** 답을 만들어 보낼 시간을 남긴다. */
const RESERVE_MS = 3_000;
/** 저장소에 한 번 묻는 데 쓸 시간. 라이브러리는 실패하면 5초씩 쉬며 다섯 번 되풀이하므로 그 전체도 이만큼만 기다린다. */
const STORE_MS = 6_000;
/** 받은 원문을 저장소에 올릴 때 */
const UPLOAD_MS = 60_000;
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

/** 백그라운드 함수가 받다가 실패해 남긴 까닭 */
class FilingFailed extends Error {}

/** 저장소가 답하지 않으면 함수가 끊기기 전에 그만 기다린다. */
async function soon<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, fail) => { timer = setTimeout(() => fail(new Error("저장소의 답이 늦음")), STORE_MS); });
  try { return await Promise.race([work, late]); } finally { clearTimeout(timer); }
}

/** 백그라운드 함수에 받으라고 시킨다. */
async function start(rcept_no: string, apiKey: string, store: Blobs) {
  await soon(store.setJSON(stateKey(rcept_no), { phase: "working", at: Date.now() } satisfies State));
  const response = await fetch(new URL("/.netlify/functions/fetch-filing", process.env.URL), {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": apiKey },
    body: JSON.stringify({ rcept_no }),
    signal: AbortSignal.timeout(5_000),
  }).catch(() => undefined);
  if (response?.ok) return;
  await soon(store.delete(stateKey(rcept_no)));
  throw new Error(`받는 작업을 시작하지 못함(HTTP ${response?.status ?? "응답 없음"})`);
}

/** 저장소나 백그라운드 함수를 쓰지 못할 때 남은 시간 안에 바로 받아 본다. 짧은 공시는 이것으로도 열린다. */
function straight(rcept_no: string, apiKey: string, why: unknown): Promise<Uint8Array> {
  console.log(`[원문] ${rcept_no}: 저장소를 쓰지 못해 바로 받음. ${why instanceof Error ? `${why.name}: ${why.message}` : ""}`);
  return getZip("document", { rcept_no }, apiKey);
}

/** 저장소에 있으면 바로, 없으면 받게 하고 남은 시간만큼 기다린다. */
export async function fetchThroughStore(rcept_no: string, apiKey: string): Promise<Uint8Array> {
  let store: Blobs, state: State | null;
  const look = async () => {
    const saved = await soon(store.get(rcept_no, { type: "arrayBuffer" }));
    if (saved) return new Uint8Array(saved);
    state = (await soon(store.get(stateKey(rcept_no), { type: "json" }))) as State | null;
    if (state?.phase !== "failed") return undefined;
    // 한 번 알린 실패는 지워서 다음 조회가 새로 받게 한다.
    await soon(store.delete(stateKey(rcept_no)));
    throw state.status ? new OpenDartError(state.status, state.message, "document") : new FilingFailed(state.message);
  };
  try {
    store = blobs();
    const saved = await look();
    if (saved) return saved;
    if (!(state! && Date.now() - state.at < STALE_MS)) await start(rcept_no, apiKey, store);
  } catch (e) {
    if (e instanceof OpenDartError || e instanceof FilingFailed) throw e;
    return straight(rcept_no, apiKey, e);
  }
  while (timeLeft() > RESERVE_MS + POLL_MS) {
    await new Promise((done) => setTimeout(done, POLL_MS));
    if (timeLeft() < RESERVE_MS) break;
    const saved = await look().catch((e) => {
      if (e instanceof OpenDartError || e instanceof FilingFailed) throw e;
      return undefined; // 이미 받고 있으니 다음에 다시 본다
    });
    if (saved) return saved;
  }
  throw new FilingPending(rcept_no);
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
    await store.setJSON(stateKey(rcept_no), { phase: "failed", at: Date.now(), message: known.status ? undefined : message, ...known } satisfies State)
      .catch(() => console.log(`[원문] ${rcept_no}: 실패한 까닭을 저장소에 적지 못함`));
  }
}
