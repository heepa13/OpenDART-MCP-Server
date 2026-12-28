import type { Row } from "./render";

/** 재무제표마다 비교할 표준계정 양식. 회사의 계정이 가장 많이 들어 있는 양식의 차례를 쓴다. */
const FORMS: Record<string, string[]> = {
  BS: ["BS1", "BS3"], // 유동·비유동 구분, 유동성 배열
  IS: ["IS1", "IS3"], // 기능별, 성격별
  CIS: ["CIS1", "CIS3", "DCIS1", "DCIS3", "DCIS5", "DCIS7"], // DCIS 는 손익계산서까지 하나로 합친 양식
  CF: ["CF3", "CF1"], // 간접법, 직접법
};

/** 아래에 계정이 딸린 줄 */
const HEADS = new Set(["CurrentAssets", "NoncurrentAssets", "CurrentLiabilities", "NoncurrentLiabilities", "EquityAttributableToOwnersOfParent", "CashFlowsFromUsedInOperatingActivities", "CashFlowsFromUsedInInvestingActivities", "CashFlowsFromUsedInFinancingActivities"].map((s) => `ifrs-full_${s}`));
/** 어느 묶음에도 들지 않는 줄 */
const ALONE = new Set(["ifrs-full_Assets", "ifrs-full_Liabilities", "ifrs-full_Equity", "ifrs-full_NoncontrollingInterests", "ifrs-full_EquityAndLiabilities", "ifrs-full_EffectOfExchangeRateChangesOnCashAndCashEquivalents", "ifrs-full_IncreaseDecreaseInCashAndCashEquivalents", "ifrs-full_IncreaseDecreaseInCashAndCashEquivalentsBeforeEffectOfExchangeRateChanges", "dart_CashAndCashEquivalentsAtBeginningOfPeriodCf", "dart_CashAndCashEquivalentsAtEndOfPeriodCf"]);

/** 2018년까지는 ifrs_, 그 뒤로는 ifrs-full_ 로 적는다. */
const idOf = (r: Row) => String(r.account_id ?? "").replace(/^ifrs_/, "ifrs-full_");

let places: Map<string, Map<string, number>> | undefined;
function placesOf(form: string): Map<string, number> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  places ??= new Map(Object.entries(require("@/data/account-order.json") as Record<string, string[]>).map(([k, ids]) => [k, new Map(ids.map((id, i) => [id, i]))]));
  return places.get(form)!;
}

/**
 * 금감원은 계정을 계정ID 의 알파벳순으로 보내 '영업이익 → 매출원가 → 매출액' 처럼 뒤섞인다.
 * 금감원 표준계정 목록의 차례로 다시 늘어놓는다. 목록에 없는 계정(회사가 만든 계정 등)은 속한 묶음의 끝에 둔다.
 * 표준계정은 비금융업 양식이라 금융회사에는 절반도 맞지 않는다. 억지로 옮기면 더 헷갈리므로 받은 순서를 그대로 둔다.
 */
export function inOrder(statement: string, rows: Row[]): Row[] {
  const forms = FORMS[statement]?.map(placesOf);
  if (!forms) return rows;
  const fit = (f: Map<string, number>) => rows.filter((r) => f.has(idOf(r))).length;
  const place = forms.reduce((a, b) => (fit(b) > fit(a) ? b : a));
  if (fit(place) * 2 < rows.length) return rows;

  const sorted = rows.filter((r) => place.has(idOf(r))).sort((a, b) => place.get(idOf(a))! - place.get(idOf(b))!);
  const others = new Map<string, Row[]>();
  let head = "";
  for (const r of rows) {
    if (HEADS.has(idOf(r))) head = idOf(r);
    else if (ALONE.has(idOf(r))) head = "";
    else if (!place.has(idOf(r))) others.set(head, [...(others.get(head) ?? []), r]);
  }
  for (const [h, own] of others) {
    let end = sorted.findIndex((r) => idOf(r) === h) + 1;
    if (!end) end = sorted.length; // 묶음을 알 수 없으면 맨 끝
    else while (end < sorted.length && !HEADS.has(idOf(sorted[end])) && !ALONE.has(idOf(sorted[end]))) end++;
    sorted.splice(end, 0, ...own);
  }
  return sorted;
}
