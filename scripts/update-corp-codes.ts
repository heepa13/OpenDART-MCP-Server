/**
 * 회사 목록(data/corp-codes.json)과 옛 이름 목록(data/corp-aliases.json)을 새로 만든다.
 *
 *   OPENDART_API_KEY=발급키 npm run update-corp-codes      (.env 파일에 적어 두어도 된다)
 *
 * 조회를 500번쯤 한다. 금감원 하루 한도는 20,000번이다.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { unzipSync } from "fflate";
import { collectAliases, parseCorpXml, windows, type Alias } from "./lib/corp-codes";

const envPath = join(process.cwd(), ".env");
if (existsSync(envPath)) process.loadEnvFile(envPath);

const KEY = process.env.OPENDART_API_KEY;
const API = "https://opendart.fss.or.kr/api";
const LIST = join(process.cwd(), "data", "corp-codes.json");
const ALIASES = join(process.cwd(), "data", "corp-aliases.json");

/** 코넥스 회사는 분기보고서를 내지 않으므로 사업보고서가 한 번은 들어오게 1년보다 길게 본다. */
const LOOKBACK_DAYS = 400;

type Entry = [corpCode: string, name: string, engName: string, stockCode: string, market: string];

async function call(path: string, params: Record<string, string>): Promise<Response> {
  const url = new URL(`${API}/${path}`);
  for (const [k, v] of Object.entries({ crtfc_key: KEY!, ...params })) url.searchParams.set(k, v);
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(60_000) });
      if (r.ok) return r;
      throw new Error(`HTTP ${r.status}`);
    } catch (e) {
      // 주소에 인증키가 들어 있으므로 경로만 적는다.
      if (i === 2) throw new Error(`${path}: ${e instanceof Error ? e.message : e}`);
      await new Promise((done) => setTimeout(done, 2000));
    }
  }
}

async function json(path: string, params: Record<string, string>) {
  const d = (await (await call(path, params)).json()) as { status: string; message: string; total_page?: number; list?: { corp_code: string }[]; corp_cls?: string };
  if (d.status !== "000" && d.status !== "013") throw new Error(`${path}: [${d.status}] ${d.message}`);
  return d;
}

async function each<T>(items: T[], run: (item: T) => Promise<void>) {
  const queue = [...items];
  await Promise.all(Array.from({ length: 5 }, async () => {
    while (queue.length) await run(queue.shift()!);
  }));
}

/** 현재 상장사와 시장(Y 유가증권, K 코스닥, N 코넥스). 고유번호 파일에는 상장폐지된 회사의 종목코드도 남아 있어 따로 확인한다. */
async function listedMarkets(today: string, withStock: { corp_code: string; modify_date: string }[]) {
  const market = new Map<string, string>();
  const pages: Record<string, string>[] = [];
  const read = async (q: Record<string, string>) => {
    const d = await json("list.json", { ...q, page_count: "100" });
    for (const x of d.list ?? []) market.set(x.corp_code, q.corp_cls);
    return d.total_page ?? 1;
  };
  const first = windows(today, LOOKBACK_DAYS).flatMap(([bgn_de, end_de]) => ["Y", "K", "N"].map((corp_cls) => ({ bgn_de, end_de, corp_cls, pblntf_ty: "A" })));
  await each(first, async (q) => {
    const total = await read({ ...q, page_no: "1" });
    for (let p = 2; p <= total; p++) pages.push({ ...q, page_no: String(p) });
  });
  await each(pages, async (q) => void (await read(q)));

  // 새로 상장해 아직 정기보고서를 내지 않은 회사는 기업개황으로 확인한다.
  const since = windows(today, LOOKBACK_DAYS).at(-1)![0];
  await each(withStock.filter((c) => !market.has(c.corp_code) && c.modify_date >= since), async ({ corp_code }) => {
    const { corp_cls = "" } = await json("company.json", { corp_code });
    if ("YKN".includes(corp_cls) && corp_cls) market.set(corp_code, corp_cls);
  });
  return market;
}

const lines = (rows: unknown[]) => rows.map((r) => JSON.stringify(r)).join(",\n");

async function main() {
  if (!KEY) throw new Error("OPENDART_API_KEY 가 없습니다. https://opendart.fss.or.kr 에서 받은 키를 환경변수나 .env 에 넣으세요.");
  const asOf = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" });

  const zip = new Uint8Array(await (await call("corpCode.xml", {})).arrayBuffer());
  if (zip[0] !== 0x50 || zip[1] !== 0x4b) throw new Error(`고유번호 파일 대신 안내가 왔습니다: ${new TextDecoder().decode(zip.slice(0, 200))}`);
  const records = parseCorpXml(new TextDecoder("utf-8").decode(Object.values(unzipSync(zip))[0])).sort((a, b) => a.corp_code.localeCompare(b.corp_code));
  const market = await listedMarkets(asOf.replace(/-/g, ""), records.filter((r) => r.stock_code));

  const companies = records.map((r): Entry => [r.corp_code, r.corp_name, r.eng_name, r.stock_code, r.stock_code ? (market.get(r.corp_code) ?? "") : ""]);
  const old: Entry[] = existsSync(LIST) ? (JSON.parse(readFileSync(LIST, "utf-8")).companies ?? []) : [];
  const known: Alias[] = existsSync(ALIASES) ? JSON.parse(readFileSync(ALIASES, "utf-8")) : [];
  const listed = companies.filter((c) => c[4]).length;
  const oldListed = old.filter((c) => c[4]).length;

  // 금감원 응답이 일부만 온 채로 덮어쓰면 회사를 찾지 못하게 된다.
  if (companies.length < Math.max(100_000, old.length * 0.98) || listed < Math.max(2_400, oldListed * 0.95)) {
    throw new Error(`회사 ${companies.length}곳, 상장 ${listed}곳으로 지난번(${old.length}곳, ${oldListed}곳)보다 너무 적어 저장하지 않았습니다.`);
  }

  const name = (c: Entry): [string, string] => [c[0], c[1]];
  const aliases = collectAliases(old.map(name), companies.map(name), known);
  writeFileSync(LIST, `{"asOf":${JSON.stringify(asOf)},"companies":[\n${lines(companies)}\n]}\n`);
  writeFileSync(ALIASES, `[\n${lines(aliases)}\n]\n`);
  console.log(`회사 ${companies.length}곳(지난번 ${old.length}곳), 상장 ${listed}곳, 옛 이름·줄임말 ${aliases.length}개(새로 ${aliases.length - known.length}개)`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
