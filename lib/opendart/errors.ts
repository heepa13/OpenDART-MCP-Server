import { spec } from "./spec";

/** 상태 코드마다 사용자가 이어서 할 수 있는 일 */
const NEXT_STEP: Record<string, string> = {
  "010": "OpenDART 누리집(https://opendart.fss.or.kr)의 인증키 관리에서 키를 확인하세요.",
  "011": "OpenDART 누리집(https://opendart.fss.or.kr)의 인증키 관리에서 키 상태를 확인하세요.",
  "020": "하루 조회 한도를 넘었습니다. 내일 다시 조회하세요.",
  "021": "회사를 100곳 이하로 나눠 조회하세요.",
  "800": "금감원 점검이 끝난 뒤 다시 조회하세요.",
};

/** 금감원이 자료 대신 돌려준 오류. 금감원이 적어 준 까닭을 그대로 전한다. */
export class OpenDartError extends Error {
  constructor(readonly status: string, message: string | undefined, readonly endpoint: string) {
    const reason = message?.trim() || spec.messages[status] || "금감원이 알 수 없는 응답을 보냈습니다.";
    super([`[OpenDART ${status}] ${reason}`, NEXT_STEP[status]].filter(Boolean).join(" "));
    this.name = "OpenDartError";
  }
}

const NETWORK = {
  timeout: "금감원 서버의 응답이 늦어 조회를 멈췄습니다.",
  network: "금감원 서버에 연결하지 못했습니다.",
  http: "금감원 서버가 오류를 돌려주었습니다.",
  body: "금감원 서버가 자료 대신 안내 화면을 보냈습니다. 점검 중이거나 접속이 몰린 때일 수 있습니다.",
  amount: "한 번에 물을 수 있는 양을 넘어 나머지는 조회하지 않았습니다. 회사나 항목을 나눠 조회하세요.",
};

/** 금감원 서버까지 가지 못했거나 제대로 된 답을 받지 못한 경우 */
export class OpenDartNetworkError extends Error {
  constructor(readonly kind: keyof typeof NETWORK, readonly attempts: number, readonly httpStatus?: number) {
    const detail = [httpStatus && `HTTP ${httpStatus}`, attempts && `${attempts}번 시도`].filter(Boolean).join(", ");
    super(`[OpenDART] ${NETWORK[kind]}${kind === "amount" ? "" : " 잠시 뒤 다시 조회하세요."}${detail && ` (${detail})`}`);
    this.name = "OpenDartNetworkError";
  }
}

export function formatApiError(error: unknown): string {
  return error instanceof Error ? error.message : "[OpenDART] 알 수 없는 오류가 났습니다.";
}
