import { AsyncLocalStorage } from "node:async_hooks";
import { OpenDartError, OpenDartNetworkError } from "./errors";
import type { Row } from "./render";

const BASE_URL = "https://opendart.fss.or.kr/api";

/** 서버 함수는 60초에 끊긴다. 안내까지 마칠 수 있게 요청 하나가 쓸 시간을 정하고, 여러 번 조회해도 그 안에서 나눠 쓴다. */
const TOTAL_MS = 50_000;
const ATTEMPT_MS = 20_000;
const MIN_ATTEMPT_MS = 5_000;
const WAITS_MS = [1_000, 2_000];

// The connection URL's ?opendart_key= must stay scoped to its own request.
// A module-level variable outlives the request on a reused (Fluid compute)
// instance, so one user's key would serve another user's tool calls, and
// concurrent requests would overwrite each other's key.
const requestContext = new AsyncLocalStorage<{ apiKey?: string; deadline: number }>();

export function runWithRequestApiKey<T>(apiKey: string | null | undefined, fn: () => T): T {
  return requestContext.run({ apiKey: apiKey || undefined, deadline: Date.now() + TOTAL_MS }, fn);
}

export function getRequestApiKey(): string | undefined {
  return requestContext.getStore()?.apiKey;
}

export function resolveApiKey(toolParamKey?: string): string {
  const key = toolParamKey || getRequestApiKey() || process.env.OPENDART_API_KEY;
  if (!key) {
    throw new Error(
      "[OpenDART] API key required. Get one at https://opendart.fss.or.kr/ and append ?opendart_key=YOUR_KEY to the MCP server URL, or pass api_key to the tool. / " +
      "API 키가 필요합니다. https://opendart.fss.or.kr/ 에서 발급 후 MCP 서버 URL 끝에 ?opendart_key=발급키 를 붙이거나, 도구의 api_key 인자로 넘기세요."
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

async function fetchWithRetry(url: URL): Promise<Response> {
  const deadline = requestContext.getStore()?.deadline ?? Date.now() + TOTAL_MS;
  for (let attempt = 1; ; attempt++) {
    const left = deadline - Date.now();
    if (left < MIN_ATTEMPT_MS) throw new OpenDartNetworkError("timeout", attempt - 1);
    let failure: "timeout" | "network" | "http" = "http";
    let response: Response | undefined;
    try {
      response = await fetch(url, { signal: AbortSignal.timeout(Math.min(ATTEMPT_MS, left)) });
    } catch (e) {
      failure = e instanceof DOMException ? "timeout" : "network";
    }
    if (response?.ok) return response;

    const retryable = !response || response.status === 429 || response.status >= 500;
    const wait = WAITS_MS[attempt - 1];
    if (!retryable || wait === undefined || Date.now() + wait + MIN_ATTEMPT_MS > deadline) {
      throw new OpenDartNetworkError(failure, attempt, response?.status);
    }
    await new Promise((done) => setTimeout(done, wait));
  }
}

/** 자료가 있으면(000) 그대로, 없으면(013) 없다는 응답을 돌려주고, 나머지는 오류로 던진다. */
export async function getJson(endpoint: string, params: Record<string, string | undefined>, apiKey: string): Promise<DartResponse> {
  const url = new URL(`${BASE_URL}/${endpoint}.json`);
  url.searchParams.set("crtfc_key", apiKey);
  for (const [key, value] of Object.entries(params)) if (value) url.searchParams.set(key, value);

  const response = await fetchWithRetry(url);
  const data = (await response.json().catch((e) => {
    throw new OpenDartNetworkError(e instanceof DOMException ? "timeout" : "body", 1);
  })) as DartResponse;
  if (data.status !== "000" && data.status !== "013") throw new OpenDartError(data.status, data.message, endpoint);
  return data;
}

export const isNoData = (data: DartResponse) => data.status === "013";
