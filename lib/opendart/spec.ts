import data from "@/data/dart-spec.json";

/** [항목 키, 금감원이 정한 이름] */
export type Field = [key: string, name: string];
export type Param = [key: string, name: string, required: boolean];

export interface ApiSpec {
  id: string;
  group: string;
  name: string;
  /** JSON 으로 받을 수 있는 API 인지. 원문·고유번호·XBRL 은 파일로만 온다. */
  json: boolean;
  params: Param[];
  fields: Field[];
  /** 증권신고서처럼 묶음으로 나뉘어 오는 API 의 묶음별 항목 */
  sections?: { title: string; fields: Field[] }[];
}

/**
 * 금감원 OpenDART 개발가이드를 그대로 옮긴 명세.
 * 도구의 주소와 칸 이름은 모두 여기서 가져온다. 손으로 고치지 말고 `npm run update-spec` 으로 갱신한다.
 */
export interface DartSpec {
  asOf: string;
  messages: Record<string, string>;
  apis: Record<string, ApiSpec>;
}

export const spec = data as unknown as DartSpec;

export function getApi(endpoint: string): ApiSpec {
  const api = spec.apis[endpoint];
  if (!api) throw new Error(`금감원 명세에 없는 API 입니다: ${endpoint}`);
  return api;
}
