import { inOrder } from "./account-order";
import { amount, cell, isBlank, table, type Row } from "./render";

export const FS_NAMES: Record<string, string> = { CFS: "연결재무제표", OFS: "별도재무제표" };

const STATEMENTS = ["BS", "IS", "CIS", "CF", "SCE"];

interface Column {
  label: string;
  value: (row: Row) => unknown;
}

/**
 * 표에 쓸 기간 칸. 같은 항목 키라도 보고서와 재무제표에 따라 뜻이 달라서 여기서 정한다.
 * 2026년 반기·3분기 보고서로 확인한 내용:
 * - 손익계산서의 thstrm_amount 는 3개월, thstrm_add_amount 가 누적이다.
 * - 현금흐름표의 thstrm_amount 는 누적이다. 전년 누적은 frmtrm_amount 이고, frmtrm_q_amount 는 전년 3개월이다.
 * - 자본변동표의 전년 금액은 frmtrm_q_amount 에 들어 있다. 합계 줄은 cumulativeTotal 참고.
 */
function periodColumns(statement: string, annual: boolean, rows: Row[]): Column[] {
  const named = (label: string, key: string) => {
    const name = rows.find((r) => !isBlank(r[key]))?.[key];
    return name ? `${label} (${cell(name)})` : label;
  };
  const pick = (...keys: string[]) => (r: Row) => keys.map((k) => r[k]).find((v) => !isBlank(v));

  if (annual) {
    return [
      { label: named("당기", "thstrm_nm"), value: pick("thstrm_amount") },
      { label: named("전기", "frmtrm_nm"), value: pick("frmtrm_amount") },
      { label: named("전전기", "bfefrmtrm_nm"), value: pick("bfefrmtrm_amount") },
    ];
  }
  switch (statement) {
    case "BS":
      return [
        { label: named("당기말", "thstrm_nm"), value: pick("thstrm_amount") },
        { label: named("전기말", "frmtrm_nm"), value: pick("frmtrm_amount") },
      ];
    case "CF":
      return [
        { label: "당기 누적", value: pick("thstrm_amount") },
        { label: "전년 누적", value: pick("frmtrm_amount") },
      ];
    case "SCE":
      return [
        { label: "당기 누적", value: pick("thstrm_amount") },
        { label: "전년 누적", value: pick("frmtrm_q_amount") },
      ];
    default:
      return [
        { label: "당기 3개월", value: pick("thstrm_amount") },
        { label: "당기 누적", value: pick("thstrm_add_amount") },
        { label: "전년 3개월", value: pick("frmtrm_q_amount", "frmtrm_amount") },
        { label: "전년 누적", value: pick("frmtrm_add_amount") },
      ];
  }
}

/** '자본 [구성요소]|지배기업의 소유주에게 귀속되는 지분 [구성요소]|이익잉여금 [구성요소]' → '이익잉여금' */
function equityComponent(detail: unknown): string {
  const last = String(detail ?? "").split("|").at(-1)!.replace(/\s*\[[^\]]*\]/g, "");
  return /^(연결|별도|개별)?\s*재무제표$/.test(last.trim()) ? TOTAL : cell(last);
}
const TOTAL = "자본 합계";

/** 회사가 만든 계정은 계정ID 가 모두 '-표준계정코드 미사용-' 이고, 재무제표마다 ID 를 다르게 붙인 회사도 있어 이름도 본다. */
const sameAccount = (a: Row, b: Row) => a.account_nm === b.account_nm || (a.account_id === b.account_id && !String(a.account_id ?? "-").startsWith("-"));

/**
 * 반기·3분기 자본변동표의 합계 줄 가운데 손익계산서에도 있는 계정(순이익, 기타포괄손익 등)은
 * 금감원이 3개월 금액을 보낸다. 구성 항목은 누적이라 합이 맞지 않으므로 손익계산서의 누적 금액으로 바꾼다.
 * 이미 누적이거나 회사가 다르게 적은 줄도 있어, 3개월 금액과 똑같을 때만 기간마다 따로 바꾼다.
 */
function cumulativeTotal(r: Row, income: Row[]): Row {
  if (equityComponent(r.account_detail) !== TOTAL) return r;
  const same = income.filter((x) => sameAccount(x, r));
  const cumulative = (quarter: string, toDate: string) => {
    const match = isBlank(r[quarter]) ? undefined : same.find((x) => x[quarter] === r[quarter]);
    return match ? match[toDate] : r[quarter];
  };
  return { ...r, thstrm_amount: cumulative("thstrm_amount", "thstrm_add_amount"), frmtrm_q_amount: cumulative("frmtrm_q_amount", "frmtrm_add_amount") };
}

const isZero = (v: unknown) => isBlank(v) || /^-?0(\.0+)?$/.test(String(v).trim());

export const ORDER_NOTE = "계정은 금감원 표준계정의 순서로 늘어놓았습니다. 회사가 따로 만든 계정은 속한 묶음의 끝에 있고, 금융회사처럼 표준계정이 적은 표는 금감원이 보낸 순서 그대로입니다.";

/** 한 회사, 한 구분(연결 또는 별도)의 계정을 재무제표별 표로 만든다. only 로 일부만 고를 때도 rows 는 모두 받아야 자본변동표를 손익계산서와 맞출 수 있다. */
export function renderStatements(rows: Row[], reportCode: string, heading = "###", only = STATEMENTS): string {
  const annual = reportCode === "11011";
  const income = rows.filter((r) => r.sj_div === "IS" || r.sj_div === "CIS");
  const blocks = STATEMENTS.filter((s) => only.includes(s)).flatMap((statement) => {
    const equity = statement === "SCE";
    let own = inOrder(statement, rows.filter((r) => r.sj_div === statement));
    if (equity && !annual) own = own.map((r) => cumulativeTotal(r, income));
    const columns = periodColumns(statement, annual, own).filter((c) => own.some((r) => !isBlank(c.value(r))));
    // 자본변동표는 변동이 없는 자본 항목까지 0 으로 채워 와서 대부분이 빈 줄이다.
    if (equity) own = own.filter((r) => columns.some((c) => !isZero(c.value(r))));
    if (!own.length) return [];

    const head = ["계정", ...(equity ? ["자본 항목"] : []), ...columns.map((c) => c.label)];
    const body = own.map((r) => [cell(r.account_nm), ...(equity ? [equityComponent(r.account_detail)] : []), ...columns.map((c) => amount(c.value(r)))]);
    const note = equity && !annual ? "\n\n> 자본변동표는 기초부터의 누적 금액입니다. 회사가 다르게 적은 경우도 있으니 합계가 맞지 않으면 원문을 확인하세요." : "";
    return [`${heading} ${cell(own[0].sj_nm)}\n\n${table(head, body)}${note}`];
  });
  return blocks.join("\n\n");
}

/** 표 머리에 쓸 금액 단위. 외화로 공시하는 회사가 있어 통화를 확인한다. */
export function unitOf(rows: Row[]): string {
  const currencies = [...new Set(rows.map((r) => String(r.currency ?? "")).filter(Boolean))];
  if (!currencies.length) return "통화 표시 없음";
  return currencies.join() === "KRW" ? "단위 원" : `통화 ${currencies.join(", ")}(원이 아닌 금액은 환산하지 않은 값)`;
}
