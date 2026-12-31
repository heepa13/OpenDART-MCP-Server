import { AsyncLocalStorage } from "node:async_hooks";
import { OpenDartError, OpenDartNetworkError } from "./errors";
import type { Row } from "./render";

const BASE_URL = "https://opendart.fss.or.kr/api";

/** Netlify 에서 돌고 있는지. 함수에서 읽을 수 있는 환경변수로 가린다. */
export const onNetlify = () => Boolean(process.env.SITE_ID && process.env.URL);

/**
 * 서버 함수는 Vercel 에서 60초, Netlify 에서 30초에 끊긴다(2026-12-31에 Netlify 기록에서 30,000ms 로 확인).
 * 안내까지 마칠 수 있게 요청 하나가 쓸 시간을 정하고, 여러 번 조회해도 그 안에서 나눠 쓴다.
 */
const totalMs = () => (onNetlify() ? 24_000 : 50_000);
const ATTEMPT_MS = 20_000;
const MIN_ATTEMPT_MS = 5_000;
/** 공시 원문은 압축해도 몇 MB 라 받는 데 오래 걸린다. */
const FILE_ATTEMPT_MS = 40_000;
const WAITS_MS = [1_000, 2_000];

/**
 * 금감원은 조회가 몰리면 접속을 끊는다(2026-12-29에 80분 동안 8천 번 가까이, 마지막 2분에 1,200번쯤 묻고 한 시간 가까이 막혔다).
 * 요청 하나가 함께 묻는 수와 모두 묻는 수를 여기서 센다.
 */
const AT_ONCE = 4;
const MAX_CALLS = 150;

// The connection URL's ?opendart_key= must stay scoped to its own request.
// A module-level variable outlives the request on a reused (Fluid compute)
// instance, so one user's key would serve another user's tool calls, and
// concurrent requests would overwrite each other's key.
interface RequestState {
  apiKey?: string;
  from: "url" | "header";
  deadline: number;
  calls: number;
  active: number;
  waiting: (() => void)[];
  /** 더 물어도 소용없는 오류. 남은 조회는 묻지 않고 같은 오류로 끝낸다. */
  stopped?: Error;
}
const requestContext = new AsyncLocalStorage<RequestState>();

export function runWithRequestApiKey<T>(apiKey: string | null | undefined, fn: () => T, from: "url" | "header" = "url", total = totalMs()): T {
  return requestContext.run({ apiKey: apiKey || undefined, from, deadline: Date.now() + total, calls: 0, active: 0, waiting: [] }, fn);
}

/** 이 요청에 남은 시간 */
export const timeLeft = () => (requestContext.getStore()?.deadline ?? Date.now() + totalMs()) - Date.now();

/** 인증키를 어디에서 받았는지. 없으면 undefined */
export function apiKeySource(): "url" | "header" | "env" | undefined {
  const store = requestContext.getStore();
  return store?.apiKey ? store.from : process.env.OPENDART_API_KEY ? "env" : undefined;
}

export function resolveApiKey(toolParamKey?: string): string {
  const key = toolParamKey || requestContext.getStore()?.apiKey || process.env.OPENDART_API_KEY;
  if (!key) {
    throw new Error(
      "[OpenDART] 인증키가 없어 조회하지 못했습니다. https://opendart.fss.or.kr 에서 발급받아 커넥터의 요청 머리글 x-api-key 에 넣거나, 서버 주소 끝에 ?opendart_key=발급키 를 붙이세요. " +
      "인증키를 대화에 적지 마세요. / API key required. Send it in the x-api-key request header or append ?opendart_key=YOUR_KEY to the server URL.",
    );
  }
  return key;
}

export interface DartResponse {
  status: string;
  message?: string;
  list?: Row[];
  /** 증권신고서와 새 임원 보수 서식은 list 대신 묶음으로 온다. */
  group?: Row[];
  [key: string]: unknown;
}

async function fetchWithRetry(url: URL, attemptMs = ATTEMPT_MS): Promise<Response> {
  const deadline = requestContext.getStore()?.deadline ?? Date.now() + totalMs();
  for (let attempt = 1; ; attempt++) {
    const left = deadline - Date.now();
    if (left < MIN_ATTEMPT_MS) throw new OpenDartNetworkError("timeout", attempt - 1);
    let failure: "timeout" | "network" | "http" = "http";
    let response: Response | undefined;
    try {
      response = await fetch(url, { signal: AbortSignal.timeout(Math.min(attemptMs, left)) });
    } catch (e) {
      failure = e instanceof DOMException ? "timeout" : "network";
    }
    if (response?.ok) return response;

    const retryable = !response || response.status === 429 || response.status >= 500;
    // 접속을 끊는 것은 조회가 몰렸다는 신호일 수 있어 한 번만 다시 묻는다.
    const wait = failure === "network" && attempt > 1 ? undefined : WAITS_MS[attempt - 1];
    if (!retryable || wait === undefined || Date.now() + wait + MIN_ATTEMPT_MS > deadline) {
      throw new OpenDartNetworkError(failure, attempt, response?.status);
    }
    await new Promise((done) => setTimeout(done, wait));
  }
}

/** 남은 것을 더 물어도 똑같이 실패할 오류인지. 인증키·한도·점검이거나 접속이 끊긴 경우다. */
const hopeless = (e: unknown) =>
  (e instanceof OpenDartError && !["100", "101"].includes(e.status)) || (e instanceof OpenDartNetworkError && ["network", "http", "amount"].includes(e.kind));

/** 요청 하나가 함께 묻는 수와 모두 묻는 수를 지키며 조회한다. */
async function limited<T>(run: () => Promise<T>): Promise<T> {
  const state = requestContext.getStore();
  if (!state) return run();
  if (state.active >= AT_ONCE) await new Promise<void>((go) => state.waiting.push(go));
  else state.active++;
  try {
    if (state.stopped) throw state.stopped;
    if (++state.calls > MAX_CALLS) throw new OpenDartNetworkError("amount", 0);
    return await run();
  } catch (e) {
    if (hopeless(e)) state.stopped ??= e as Error;
    throw e;
  } finally {
    // 기다리는 것이 있으면 자리를 그대로 넘긴다.
    const next = state.waiting.shift();
    if (next) next();
    else state.active--;
  }
}

/** 자료가 있으면(000) 그대로, 없으면(013) 없다는 응답을 돌려주고, 나머지는 오류로 던진다. */
export const getJson = (endpoint: string, params: Record<string, string | undefined>, apiKey: string): Promise<DartResponse> =>
  limited(() => ask(endpoint, params, apiKey));

/** 파일로만 주는 API(공시 원문)에서 압축 파일을 받는다. 자료가 없거나 키가 틀리면 금감원은 압축 파일 대신 상태 코드가 든 XML 을 보낸다. */
export const getZip = (endpoint: string, params: Record<string, string | undefined>, apiKey: string, { attemptMs = FILE_ATTEMPT_MS, onStart = () => {} } = {}): Promise<Uint8Array> =>
  limited(async () => {
    const response = await fetchWithRetry(addressOf(`${endpoint}.xml`, params, apiKey), attemptMs);
    onStart();
    const bytes = new Uint8Array(await response.arrayBuffer().catch((e) => {
      throw new OpenDartNetworkError(e instanceof DOMException ? "timeout" : "network", 1);
    }));
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) return bytes; // "PK"
    const text = new TextDecoder().decode(bytes.subarray(0, 2_000));
    const status = text.match(/<status>\s*(\d{3})\s*<\/status>/)?.[1];
    if (!status) throw new OpenDartNetworkError("body", 1);
    throw new OpenDartError(status, text.match(/<message>([^<]*)<\/message>/)?.[1], endpoint);
  });

function addressOf(file: string, params: Record<string, string | undefined>, apiKey: string): URL {
  const url = new URL(`${BASE_URL}/${file}`);
  url.searchParams.set("crtfc_key", apiKey);
  for (const [key, value] of Object.entries(params)) if (value) url.searchParams.set(key, value);
  return url;
}

async function ask(endpoint: string, params: Record<string, string | undefined>, apiKey: string): Promise<DartResponse> {
  const response = await fetchWithRetry(addressOf(`${endpoint}.json`, params, apiKey));
  const data = (await response.json().catch((e) => {
    throw new OpenDartNetworkError(e instanceof DOMException ? "timeout" : "body", 1);
  })) as DartResponse;
  if (data.status !== "000" && data.status !== "013") throw new OpenDartError(data.status, data.message, endpoint);
  return data;
}

export const isNoData = (data: DartResponse) => data.status === "013";
