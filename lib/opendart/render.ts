import type { Field } from "./spec";

export type Row = Record<string, unknown>;

const REPORTS: Record<string, string> = {
  "11011": "사업보고서",
  "11012": "반기보고서",
  "11013": "1분기보고서",
  "11014": "3분기보고서",
};

export const reportName = (year: string, reportCode: string) => `${year}년 ${REPORTS[reportCode] ?? reportCode}`;

export const viewerUrl = (rceptNo: unknown) => `https://dart.fss.or.kr/dsaf001/main.do?rcpNo=${rceptNo}`;

/** 20260310 → 2026-03-10. 여덟 자리가 아니면 그대로 둔다. */
export const dashDate = (v: unknown) => String(v ?? "").replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3");

/** 접수번호의 앞 여덟 자리가 접수일이다. 주요사항보고서 응답에는 접수일 항목이 따로 없다. */
export const receiptDate = (rceptNo: unknown) => dashDate(String(rceptNo ?? "").slice(0, 8));

/** 표 칸 하나. 줄바꿈과 세로줄이 그대로 들어가면 표가 깨지므로 다듬는다. */
export function cell(value: unknown, max = 1500): string {
  const s = String(value ?? "").replace(/\s+/g, " ").trim().replace(/\|/g, "\\|");
  if (!s) return "-";
  return s.length > max ? `${s.slice(0, max)}… (뒤는 줄임, 원문에서 확인)` : s;
}

export const isBlank = (value: unknown) => cell(value) === "-";

/** 줄 전체에 보여 줄 값이 하나라도 있는지 */
export const hasValue = (row: Row, fields: Field[]) => fields.some(([key]) => !isBlank(row[key]));

/** 숫자에 자릿수 쉼표만 넣는다. 수로 바꾸면 소수점이 잘리므로 글자로 다룬다. */
export function amount(value: unknown): string {
  const s = String(value ?? "").replace(/,/g, "").trim();
  if (!/^-?\d+(\.\d+)?$/.test(s)) return cell(value);
  const [int, decimals] = s.split(".");
  return int.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (decimals ? `.${decimals}` : "");
}

export function table(head: string[], rows: string[][]): string {
  const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
  return [line(head), line(head.map(() => "---")), ...rows.map(line)].join("\n");
}

/** 금감원 명세의 이름을 그대로 쓴다. 띄어쓰기 오타 하나만 바로잡는다. */
const labelOf = (name: string) => name.replace("사 업부문", "사업부문");

/** 회사가 서식을 다르게 적으면 금감원이 값을 뽑지 못해 줄만 있고 내용은 빈 자료가 온다. */
const EMPTY = "금감원 자료에 값이 비어 있습니다. 원문에서 확인하세요.";

/** 명세의 순서와 이름으로 표를 만든다. 모든 줄에서 비어 있는 칸은 뺀다. */
export function fieldTable(rows: Row[], fields: Field[]): string {
  const used = fields.filter(([key]) => rows.some((r) => !isBlank(r[key])));
  if (!used.length) return EMPTY;
  return table(used.map(([, name]) => labelOf(name)), rows.map((r) => used.map(([key]) => cell(r[key]))));
}

/** 한 건을 '항목 | 내용' 으로 세워서 보여 준다. 항목이 수십 개인 공시에 쓴다. */
export function fieldList(row: Row, fields: Field[]): string {
  const used = fields.filter(([key]) => !isBlank(row[key]));
  if (!used.length) return EMPTY;
  return table(["항목", "내용"], used.map(([key, name]) => [labelOf(name), cell(row[key])]));
}

/** 한 번에 보여 줄 분량. Claude Code 는 결과가 5만 글자나 2만 5천 토큰을 넘으면 대화에 넣지 않고 파일로 돌린다. */
const MAX_CHARS = 40_000;

/**
 * 줄 단위로 나눈다. 나뉜 부분마다 그 줄이 속한 제목(회사, 재무제표)과 바로 아래 출처 줄들, 표 머리를 다시 적는다.
 * 빠뜨리면 여러 회사의 숫자를 다른 회사에 짝지을 수 있다.
 */
const split = (text: string) => splitLines(text.split("\n"), MAX_CHARS).map((p) => p.text);

/** from 은 그 부분이 몇 번째 줄부터인지. 찾은 줄이 어느 부분에 있는지 알려 줄 때 쓴다. */
export function splitLines(lines: string[], max: number): { from: number; text: string }[] {
  const parts: string[][] = [[]];
  const from = [0];
  let size = 0;
  let headings: { level: number; lines: string[] }[] = [];
  let tableStart = -1;
  lines.forEach((line, i) => {
    const level = line.match(/^#+(?= )/)?.[0].length ?? 0;
    if (level) headings = headings.filter((h) => h.level < level);
    if (!line.startsWith("|")) tableStart = -1;
    else if (tableStart < 0) tableStart = i;
    if (size + line.length > max && i > from.at(-1)!) {
      const tableHead = tableStart >= 0 ? lines.slice(tableStart, Math.min(i, tableStart + 2)) : [];
      const repeated = [...headings.flatMap((h) => [...h.lines, ""]), ...tableHead];
      parts.push(repeated);
      from.push(i);
      size = repeated.join("\n").length;
    }
    if (level) {
      let end = i + 1;
      while (/^[^#|]/.test(lines[end] ?? "")) end++;
      headings.push({ level, lines: lines.slice(i, end) });
    }
    parts.at(-1)!.push(line);
    size += line.length + 1;
  });
  return parts.map((p, i) => ({ from: from[i], text: p.join("\n") }));
}

/** 결과가 길면 part 번째 부분만 준다. part 를 받지 않는 도구는 기간을 좁히라고 안내한다. */
export function clip(text: string, part?: number): string {
  if (text.length <= MAX_CHARS && (part ?? 1) === 1) return text;
  const parts = split(text);
  const at = part ?? 1;
  if (at > parts.length) return `이 결과는 모두 ${parts.length}부분이라 ${at}번째 부분은 없습니다.`;
  const next = part === undefined
    ? "기간을 좁혀 다시 조회하세요."
    : at < parts.length ? `이어서 보려면 같은 조건에 part=${at + 1} 도 넣어 조회하세요.` : "마지막 부분입니다.";
  return `${parts[at - 1]}\n\n> 결과가 길어 나눠 보여 줍니다(${at}/${parts.length}). ${next}`;
}
