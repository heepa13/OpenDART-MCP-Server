/** 회사 이름, 종목코드, 고유번호로 회사를 찾는다. 자료는 scripts/update-corp-codes.ts 가 만든다. */

export interface Company {
  corp_code: string;
  corp_name: string;
  eng_name: string;
  /** 상장폐지된 회사에도 남아 있다. 지금 상장사인지는 market 으로 본다. */
  stock_code: string;
  /** Y 유가증권, K 코스닥, N 코넥스. 지금 상장사가 아니면 빈 글자 */
  market: string;
}

/** 어떻게 찾았는지. alias 는 옛 이름이나 줄임말, english 는 영문 이름만 같은 것, fuzzy 는 오타로 보고 찾은 비슷한 이름이다. */
export interface Hit extends Company {
  by: "exact" | "alias" | "english" | "partial" | "fuzzy";
}

export const MARKETS: Record<string, string> = { Y: "유가증권", K: "코스닥", N: "코넥스" };
export const statusOf = (c: Company) => (c.market ? `${MARKETS[c.market]} 상장` : c.stock_code ? "상장폐지" : "비상장");

interface Indexed {
  company: Company;
  name: string;
  /** 영문 글자를 한글로 읽은 이름. LG전자와 엘지전자를 같은 이름으로 본다. */
  spelled: string;
  eng: string;
}

const LETTERS: Record<string, string> = {
  a: "에이", b: "비", c: "씨", d: "디", e: "이", f: "에프", g: "지", h: "에이치", i: "아이", j: "제이", k: "케이", l: "엘", m: "엠",
  n: "엔", o: "오", p: "피", q: "큐", r: "알", s: "에스", t: "티", u: "유", v: "브이", w: "더블유", x: "엑스", y: "와이", z: "제트", "&": "앤",
};

/** 상장사 이름에 든 영문 가운데 글자 하나씩이 아니라 낱말로 읽는 것 */
const WORDS: Record<string, string> = {
  naver: "네이버", posco: "포스코", nice: "나이스", kisco: "키스코", simpac: "심팩", soop: "숲", wiscom: "위스콤", inveni: "인베니",
  ipark: "아이파크", skai: "스카이", oil: "오일", plus: "플러스", life: "라이프", design: "디자인", lab: "랩",
};
const WORD = new RegExp(Object.keys(WORDS).join("|"), "g");

const normalize = (s: string) => s.toLowerCase().replace(/주식회사|유한회사|\(주\)|\(유\)|㈜/g, "").replace(/[\s.,·ㆍ_'"()-]/g, "");
const spell = (name: string) => name.replace(WORD, (w) => WORDS[w]).replace(/[a-z&]/g, (c) => LETTERS[c]);
const normalizeEng = (s: string) => s.toLowerCase().replace(/[^a-z0-9&]+/g, " ").replace(/( (co|ltd|corp|corporation|inc|limited|company|plc|llc))+ ?$/, "").replace(/ /g, "");

const CHOSUNG = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ";
const chosung = (s: string) => s.replace(/[가-힣]/g, (c) => CHOSUNG[Math.floor((c.charCodeAt(0) - 0xac00) / 588)]);

type Entry = [corpCode: string, name: string, engName: string, stockCode: string, market: string];

let index: { asOf: string; all: Indexed[]; byCode: Map<string, Company>; byStock: Map<string, Company>; aliases: Map<string, Set<string>> } | undefined;

function getIndex() {
  if (index) return index;
  // 자료가 커서 import 로 읽으면 형식 검사가 느려진다.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const file = require("@/data/corp-codes.json") as { asOf: string; companies: Entry[] };
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const aliasList = require("@/data/corp-aliases.json") as [string, string][];

  const byCode = new Map<string, Company>();
  const byStock = new Map<string, Company>();
  const all = file.companies.map(([corp_code, corp_name, eng_name, stock_code, market]): Indexed => {
    const company = { corp_code, corp_name, eng_name, stock_code, market };
    byCode.set(corp_code, company);
    if (stock_code && (market || !byStock.has(stock_code))) byStock.set(stock_code, company);
    const name = normalize(corp_name);
    return { company, name, spelled: spell(name), eng: normalizeEng(eng_name) };
  });
  const aliases = new Map<string, Set<string>>();
  for (const [alias, code] of aliasList) {
    // 'POSCO' 로 찾아도 '포스코' 의 줄임말을 알아보게 한글로 읽은 이름으로 모은다.
    const key = spell(normalize(alias));
    aliases.set(key, (aliases.get(key) ?? new Set()).add(code));
  }
  return (index = { asOf: file.asOf, all, byCode, byStock, aliases });
}

export const listAsOf = () => getIndex().asOf;
export const allCompanies = (): Company[] => getIndex().all.map((x) => x.company);

/** 고유번호나 종목코드에 딱 맞는 회사 */
export function lookupCompany(code: string): Company | undefined {
  const { byCode, byStock } = getIndex();
  const c = code.trim().toUpperCase();
  if (byCode.has(c)) return byCode.get(c);
  const stock = /^\d{3,5}$/.test(c) ? c.padStart(6, "0") : c;
  if (!/^[0-9A-Z]{6}$/.test(stock)) return undefined;
  // 우선주는 끝자리가 5·7·9 나 K·L·M 이다(005935, 00088K). 그 밖의 없는 코드는 비슷한 코드로 바꾸지 않는다.
  return byStock.get(stock) ?? (/^[0-9A-Z]{5}[579KLM]$/.test(c) ? byStock.get(`${c.slice(0, 5)}0`) : undefined);
}

export const companyName = (corpCode: string) => getIndex().byCode.get(corpCode)?.corp_name ?? `고유번호 ${corpCode}`;

/** 숫자가 작을수록 앞에 둔다. 맞지 않으면 undefined */
function rank(x: Indexed, q: { name: string; spelled: string; eng: string; alias?: Set<string> }): number | undefined {
  // 상장사의 줄임말(삼전)은 이름이 똑같은 비상장사보다 앞에, 비상장사의 옛 이름은 지금 그 이름인 회사보다 뒤에 둔다.
  const listed = x.company.market !== "";
  if (x.name === q.name) return listed ? 0 : 2;
  if (q.alias?.has(x.company.corp_code)) return listed ? 1 : 3;
  if (x.spelled === q.spelled) return 4;
  if (q.eng && x.eng === q.eng) return 5;
  if (x.spelled.startsWith(q.spelled)) return 6;
  if (q.eng.length > 2 && x.eng.startsWith(q.eng)) return 7;
  if (x.spelled.includes(q.spelled)) return 8;
  if (q.eng.length > 3 && x.eng.includes(q.eng)) return 9;
}
const foundBy = (score: number): Hit["by"] => (score === 1 || score === 3 ? "alias" : score <= 4 ? "exact" : score === 5 ? "english" : "partial");

function rankChosung(x: Indexed, q: string): number | undefined {
  const c = chosung(x.name);
  return c === q ? 0 : c.startsWith(q) ? 4 : c.includes(q) ? 6 : undefined;
}

/** 두 이름이 몇 글자 다른지. limit 를 넘으면 그만 센다. */
function distance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = row;
  }
  return prev[b.length];
}

/** 지금 상장사를 먼저, 그다음 이름이 짧은 회사를 앞에 둔다. */
function order(found: { company: Company; score: number }[]) {
  const listed = (c: Company) => (c.market ? 0 : 1);
  return found.sort((a, b) =>
    a.score - b.score || listed(a.company) - listed(b.company) || a.company.corp_name.length - b.company.corp_name.length || a.company.corp_code.localeCompare(b.company.corp_code));
}

export function searchCompanies(query: string, limit = 10): Hit[] {
  const direct = lookupCompany(query);
  if (direct) return [{ ...direct, by: "exact" }];

  const name = normalize(query);
  if (!name) return [];
  const { all, aliases } = getIndex();
  const collect = (scoreOf: (x: Indexed) => number | undefined) => {
    const found: { company: Company; score: number }[] = [];
    for (const x of all) {
      const score = scoreOf(x);
      if (score !== undefined) found.push({ company: x.company, score });
    }
    return order(found).slice(0, limit);
  };

  if (/^[ㄱ-ㅎ]+$/.test(name)) return collect((x) => rankChosung(x, name)).map((f) => ({ ...f.company, by: "partial" }));

  // 한글이 섞였으면 영문 이름과 비교하지 않는다. NH투자증권에서 NH 만 남아 엉뚱한 회사와 같아진다.
  const q = { name, spelled: spell(name), eng: /[가-힣]/.test(name) ? "" : normalizeEng(query), alias: aliases.get(spell(name)) };
  const found = collect((x) => rank(x, q));
  if (found.length) return found.map((f) => ({ ...f.company, by: foundBy(f.score) }));

  // 아무것도 없을 때만 오타로 보고 상장사 가운데 비슷한 이름을 찾는다.
  const allowed = name.length <= 3 ? 1 : 2;
  return collect((x) => {
    if (!x.company.market) return undefined;
    const d = distance(x.name, name, allowed);
    return d <= allowed ? d : undefined;
  }).map((f) => ({ ...f.company, by: "fuzzy" }));
}
