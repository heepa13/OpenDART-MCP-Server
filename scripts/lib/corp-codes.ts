import { XMLParser } from "fast-xml-parser";

export interface CorpRecord {
  corp_code: string;
  corp_name: string;
  eng_name: string;
  stock_code: string;
  modify_date: string;
}

/** 금감원 고유번호 파일(XML) → 회사 목록 */
export function parseCorpXml(xml: string): CorpRecord[] {
  // 값을 숫자로 바꾸지 않는다. 바꾸면 005930 이 5930 이 되어 종목코드로 찾을 수 없다.
  const parser = new XMLParser({ parseTagValue: false, isArray: (name) => name === "list" });
  const list = (parser.parse(xml)?.result?.list ?? []) as Record<string, unknown>[];
  const text = (v: unknown) => String(v ?? "").trim();
  return list.map((x) => ({
    corp_code: text(x.corp_code),
    corp_name: text(x.corp_name),
    eng_name: text(x.corp_eng_name),
    stock_code: text(x.stock_code),
    modify_date: text(x.modify_date),
  }));
}

type NameOf = [corpCode: string, name: string];
export type Alias = [name: string, corpCode: string];

/** 지난 목록과 이름이 달라진 회사의 옛 이름을 더한다. */
export function collectAliases(before: NameOf[], after: NameOf[], known: Alias[]): Alias[] {
  const now = new Map(after);
  const seen = new Set(known.map((a) => a.join("|")));
  const added = before.flatMap(([code, name]): Alias[] => {
    const current = now.get(code);
    return current && current !== name && !seen.has(`${name}|${code}`) ? [[name, code]] : [];
  });
  return [...known, ...added];
}

/** 오늘부터 거꾸로 days 일을 90일 이하로 나눈다. */
export function windows(today: string, days: number): [from: string, to: string][] {
  const DAY = 864e5;
  const end = Date.UTC(+today.slice(0, 4), +today.slice(4, 6) - 1, +today.slice(6, 8));
  const fmt = (t: number) => new Date(t).toISOString().slice(0, 10).replace(/-/g, "");
  const out: [string, string][] = [];
  for (let back = 0; back < days; back += 90) out.push([fmt(end - (back + 89) * DAY), fmt(end - back * DAY)]);
  return out;
}
