import type { ApiSpec, DartSpec, Field, Param } from "../../lib/opendart/spec";

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', nbsp: " ", "#39": "'", middot: "·" };

function clean(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&(#?\w+);/g, (m, k) => ENTITIES[k] ?? m)
    .replace(/\s+/g, " ")
    .trim();
}

const cellsOf = (row: string) => [...row.matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g)].map((m) => clean(m[1]));
const rowsOf = (html: string) => [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((m) => m[1]);

/** 개발가이드 목록 쪽 → API 번호와 이름 */
export function parseList(html: string): { group: string; id: string; name: string }[] {
  return rowsOf(html).flatMap((row) => {
    const link = row.match(/apiGrpCd=(DS\d+)&(?:amp;)?apiId=(\d+)/);
    return link ? [{ group: link[1], id: link[2], name: cellsOf(row)[1] }] : [];
  });
}

/** 응답 표에 늘 들어 있는 틀 항목. 자료가 아니므로 뺀다. */
const FRAME = new Set(["result", "status", "message", "list", "group", "title"]);

/** 개발가이드 상세 쪽 → 주소, 요청 인자, 응답 항목, 오류 안내 */
export function parseDetail(html: string) {
  const tables = [...html.matchAll(/<table[^>]*>([\s\S]*?)<\/table>/g)].map((m) => rowsOf(m[1]).map(cellsOf));
  const byHead = (head: string) => tables.find((t) => t[0]?.[0] === head)?.slice(1) ?? [];
  const urls = [...html.matchAll(/https:\/\/opendart\.fss\.or\.kr\/api\/(\w+)\.(json|xml)/g)];

  const params: Param[] = byHead("요청키")
    .filter((r) => r.length >= 4 && r[0] !== "crtfc_key")
    .map((r) => [r[0], r[1], r[3] === "Y"]);

  const response = byHead("응답키").filter((r) => r[0]);
  const fields = new Map<string, string>();
  const sections: { title: string; fields: Field[] }[] = [];
  for (const [key, name, desc] of response) {
    if (key === "title" && name === "그룹명칭") sections.push({ title: desc, fields: [] });
    if (FRAME.has(key)) continue;
    if (!fields.has(key)) fields.set(key, name);
    sections.at(-1)?.fields.push([key, name]);
  }

  const messages: Record<string, string> = {};
  for (const [code, text] of tables.flat()) {
    const m = code?.match(/^- (\d{3}) :$/);
    if (m) messages[m[1]] = text;
  }

  return {
    endpoint: urls[0]?.[1] ?? "",
    json: urls.some((u) => u[2] === "json"),
    params,
    fields: [...fields] as Field[],
    sections: sections.length ? sections : undefined,
    messages,
  };
}

/** 두 명세의 차이. 비어 있으면 금감원 쪽에 바뀐 것이 없다. */
export function diffSpec(before: DartSpec, after: DartSpec): string[] {
  const out: string[] = [];
  const gone = Object.keys(before.apis).filter((e) => !after.apis[e]);
  const added = Object.keys(after.apis).filter((e) => !before.apis[e]);
  for (const e of gone) out.push(`API 없어짐: ${e} ${before.apis[e].name}`);
  for (const e of added) out.push(`API 새로 생김: ${e} ${after.apis[e].name}`);

  const compare = (e: string, a: Field[], b: Field[]) => {
    const [old, now] = [new Map(a), new Map(b)];
    for (const [k, name] of old) {
      if (!now.has(k)) out.push(`${e}.${k} 없어짐(${name})`);
      else if (now.get(k) !== name) out.push(`${e}.${k} 이름 바뀜: ${name} → ${now.get(k)}`);
    }
    for (const [k, name] of now) if (!old.has(k)) out.push(`${e}.${k} 새로 생김(${name})`);
  };
  for (const [e, a] of Object.entries(before.apis)) {
    const b: ApiSpec | undefined = after.apis[e];
    if (!b) continue;
    compare(e, a.fields, b.fields);
    const [old, now] = [a, b].map((x) => new Map((x.sections ?? []).map((s) => [s.title, s.fields])));
    for (const title of old.keys()) if (!now.has(title)) out.push(`${e} 묶음 없어짐: ${title}`);
    for (const title of now.keys()) if (!old.has(title)) out.push(`${e} 묶음 새로 생김: ${title}`);
    for (const [title, fields] of old) if (now.has(title)) compare(`${e} [${title}]`, fields, now.get(title)!);
    compare(`${e} 요청`, a.params.map((p) => [p[0], p[1] + (p[2] ? "(필수)" : "")]), b.params.map((p) => [p[0], p[1] + (p[2] ? "(필수)" : "")]));
  }
  for (const code of new Set([...Object.keys(before.messages), ...Object.keys(after.messages)])) {
    if (before.messages[code] !== after.messages[code]) out.push(`안내 ${code} 바뀜: ${before.messages[code] ?? "없음"} → ${after.messages[code] ?? "없음"}`);
  }
  return out;
}
