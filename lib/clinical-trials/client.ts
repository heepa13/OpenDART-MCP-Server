import { askPortal, PortalError, type Dataset } from "@/lib/data-go-kr/client";
import { isBlank, type Row } from "@/lib/opendart/render";

/**
 * 식품의약품안전처가 공개하는 의약품 임상시험 승인 자료 두 가지. 2026-12-31에 공공데이터포털 명세에서 확인했다.
 * 둘 다 무료, 이용허락범위 제한 없음, 개발계정 하루 10,000건, 실시간 갱신이고 임상시험정보일련번호(CLNC_TEST_SN)로 이어진다.
 */

/** 대상질환, 진행 상태, 대상자 수, 평가변수까지 있다. 원개발사, 제품명, 성분명, 승인일로 찾는다. 신청자 칸은 없다. */
export const DETAIL: Dataset = {
  name: "식품의약품안전처_의약품 임상시험 계획 상세정보",
  label: "임상시험 계획 상세정보",
  page: "https://www.data.go.kr/data/15090589/openapi.do",
  url: "https://apis.data.go.kr/1471000/ClncExamPlanDtlService03/getClncExamPlanDtlInq03",
  formatParam: "type",
};

/** 신청자와 실시기관이 있고 시험 제목으로 찾는다. 신청자로는 찾을 수 없다. */
export const BASIC: Dataset = {
  name: "식품의약품안전처_의약품 임상시험 정보",
  label: "의약품 임상시험 정보",
  page: "https://www.data.go.kr/data/15056835/openapi.do",
  url: "https://apis.data.go.kr/1471000/MdcinClincTestInfoService02/getMdcinClincTestInfoList02",
  formatParam: "type",
};

const PAGE_ROWS = 100;
const AT_ONCE = 4;

/** 조건에 맞는 것을 모두 받는다. 너무 많거나 일부만 받았으면 전부인 것처럼 답하지 않고 멈춘다. */
export async function all(dataset: Dataset, params: Record<string, string>, max: number): Promise<Row[]> {
  const page = (n: number) => askPortal(dataset, { numOfRows: String(PAGE_ROWS), pageNo: String(n), ...params });
  const { rows, total } = await page(1);
  if (total > max) throw new PortalError(dataset, `조건에 맞는 임상시험이 ${total.toLocaleString("en-US")}건이라 한 번에 볼 수 없습니다(한 번에 ${max}건까지). 이름이나 낱말을 더 구체적으로 적거나 기간을 줄여 다시 조회하세요.`);
  if (rows.length && rows.length < total) {
    // 서버가 한 쪽 건수를 더 적게 줄 수 있어 실제로 받은 수로 나눈다.
    const pages = Array.from({ length: Math.ceil(total / rows.length) - 1 }, (_, i) => i + 2);
    for (let i = 0; i < pages.length; i += AT_ONCE) rows.push(...(await Promise.all(pages.slice(i, i + AT_ONCE).map(page))).flatMap((p) => p.rows));
  }
  if (rows.length < total) throw new PortalError(dataset, `자료 ${total}건 가운데 ${rows.length}건만 받았습니다. 잠시 뒤 다시 조회하세요.`);
  return rows;
}

export const countAll = async (dataset: Dataset) => (await askPortal(dataset, { numOfRows: "1", pageNo: "1" })).total;

/** 날짜는 '2019-01-02 00:00:00', '20190102' 처럼 여러 모양으로 온다. 앞의 여덟 숫자만 YYYYMMDD 로 쓴다. */
export const dayOf = (v: unknown) => String(v ?? "").match(/^\s*(\d{4})\D?(\d{2})\D?(\d{2})/)?.slice(1).join("") ?? "";

export const serialOf = (r: Row) => String(r.CLNC_TEST_SN ?? "").trim();

/** 한 시험이 제품마다 여러 줄로 오거나 여러 조건에 함께 걸리면 하나로 모은다. 줄마다 다른 값은 ' / ' 로 잇는다. */
export function mergeTrials(rows: Row[]): Row[] {
  const groups = new Map<string, Row[]>();
  rows.forEach((r, i) => {
    const key = serialOf(r) || `줄${i}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  });
  return [...groups.values()].map((group) => {
    const keys = [...new Set(group.flatMap((r) => Object.keys(r)))];
    return Object.fromEntries(keys.map((k) => [k, [...new Set(group.filter((r) => !isBlank(r[k])).map((r) => String(r[k]).trim()))].join(" / ")]));
  });
}
