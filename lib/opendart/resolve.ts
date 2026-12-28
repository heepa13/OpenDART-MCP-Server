import { getJson } from "./client";
import { allCompanies, listAsOf, lookupCompany, searchCompanies, statusOf, type Company, type Hit } from "./corp";
import { cell, table } from "./render";

export interface Picked extends Company {
  /** 어느 회사로 보았는지 사용자가 알아야 하는 것. 등록된 이름을 그대로 적었고 헷갈릴 회사가 없으면 비운다. */
  note?: string;
}

/** 회사가 하나로 정해지지 않을 때. 짐작해서 조회하지 않고 후보를 보여 준다. */
export class CompanyChoiceError extends Error {}

const MAX_CANDIDATES = 10;

function find(query: string): { one: Picked } | { hits: Hit[] } {
  const direct = lookupCompany(query);
  if (direct) return { one: direct };

  const hits = searchCompanies(query, Infinity);
  const sure = hits.filter((h) => h.by === "exact" || h.by === "alias" || (h.by === "english" && h.market));
  const arrow = (c: Company) => (c.corp_name === query ? [] : [`'${query}' → ${c.corp_name}`]);

  const listed = sure.find((h) => h.by === "exact" && h.market);
  if (listed) {
    const twins = hits.filter((h) => !h.market && h.corp_name === listed.corp_name).length;
    const note = [...arrow(listed), ...(twins ? [`'${listed.corp_name}': 상장사(${listed.stock_code})로 조회했습니다. 이름이 같은 비상장사가 ${twins}곳 있습니다.`] : [])].join("\n");
    return { one: { ...listed, note } };
  }

  // '유플러스' 처럼 똑같은 이름의 비상장사가 있어도, 그 말이 이름에 든 상장사(LG유플러스)를 찾는 것일 수 있다.
  const maybe = hits.filter((h) => h.market && !sure.includes(h));
  const [first] = sure;
  if (sure.length === 1 && (first.market || !maybe.length)) {
    const others = first.market || first.by === "alias" ? [] : hits.filter((h) => h !== first);
    const note = [...arrow(first), ...(others.length ? [`'${first.corp_name}': 비상장사로 조회했습니다. 이름에 이 말이 든 다른 회사가 ${others.length}곳 있습니다(${others.slice(0, 3).map((h) => h.corp_name).join(", ")}).`] : [])].join("\n");
    return { one: { ...first, note } };
  }
  // 이름을 덜 적은 것이 분명할 때만(카카오뱅 → 카카오뱅크) 정한다.
  if (hits.length === 1 && hits[0].by === "partial" && hits[0].market && hits[0].corp_name.startsWith(query)) return { one: { ...hits[0], note: arrow(hits[0]).join() } };
  return { hits: sure.length ? [...sure, ...maybe] : hits };
}

async function candidates(query: string, hits: Hit[], apiKey: string): Promise<string> {
  if (!hits.length) return `'${query}': 맞는 회사가 없습니다. 정확한 이름이나 종목코드(6자리)를 넣어 주세요. 회사 목록 기준일은 ${listAsOf()}입니다.`;
  const shown = hits.slice(0, MAX_CANDIDATES);
  // 이름이 같은 회사는 대표자와 주소를 봐야 고를 수 있다.
  const sameName = shown.length > 1 && shown.every((h) => h.corp_name === shown[0].corp_name);
  const info = sameName ? await Promise.all(shown.map((h) => getJson("company", { corp_code: h.corp_code }, apiKey))) : [];
  const kind = hits[0].by === "fuzzy" ? "비슷한 이름의 회사" : "맞을 수 있는 회사";
  return [
    `'${query}': ${kind} ${hits.length}곳${hits.length > shown.length ? ` 가운데 ${shown.length}곳` : ""}`,
    "",
    table(["회사명", "고유번호", "종목코드", "구분", ...(sameName ? ["대표자", "주소"] : [])], shown.map((h, i) => [
      cell(h.corp_name), h.corp_code, h.stock_code || "-", statusOf(h), ...(sameName ? [cell(info[i].ceo_nm), cell(info[i].adres)] : []),
    ])),
  ].join("\n");
}

const squash = (s: string) => s.replace(/\s/g, "").toLowerCase();

/** 쉼표로 나눈다. 비상장사 가운데는 이름에 쉼표가 든 곳이 있어(테크노플러스(구,금광)) 쉼표까지 똑같은 이름이 있는지 먼저 본다. */
function splitNames(input: string): string[] {
  const whole = squash(input);
  if (!whole.includes(",") || allCompanies().some((c) => c.corp_name.includes(",") && squash(c.corp_name) === whole)) return [input.trim()];
  return [...new Set(input.split(",").map((s) => s.trim()).filter(Boolean))];
}

/** 이름, 종목코드, 고유번호로 적은 회사를 정한다. 하나라도 정해지지 않으면 후보를 담아 오류로 알린다. */
export async function pickCompanies(input: string, max: number, apiKey: string): Promise<Picked[]> {
  const names = splitNames(input);
  if (names.length > max) throw new CompanyChoiceError(`회사는 한 번에 ${max}곳까지 넣을 수 있습니다. 지금은 ${names.length}곳이니 나눠서 조회하세요.`);
  const found = names.map((name) => ({ name, ...find(name) }));
  const unclear = found.flatMap((f) => ("hits" in f ? [f] : []));
  if (unclear.length) {
    const lists = await Promise.all(unclear.map((f) => candidates(f.name, f.hits, apiKey)));
    throw new CompanyChoiceError(["회사를 정하지 못해 조회하지 않았습니다. 아래에서 맞는 회사의 고유번호를 company 에 넣어 다시 조회하세요.", ...lists].join("\n\n"));
  }
  return [...new Map(found.flatMap((f) => ("one" in f ? [[f.one.corp_code, f.one] as const] : []))).values()];
}

/** 어느 회사로 보았는지 밝히는 줄 */
export const pickNotes = (picked: Picked[]): string[] => picked.flatMap((p) => (p.note ? [p.note] : []));
