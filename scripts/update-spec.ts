/**
 * 금감원 OpenDART 개발가이드를 읽어 data/dart-spec.json 을 만든다. 인증키가 필요 없다.
 *
 *   npm run update-spec             바뀐 내용을 보여 주고 파일을 갱신
 *   npm run update-spec -- --check  바뀐 내용만 보여 줌(바뀌었으면 종료 코드 1)
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DartSpec } from "../lib/opendart/spec";
import { diffSpec, parseDetail, parseList } from "./lib/guide";

const GUIDE = "https://opendart.fss.or.kr/guide";
const GROUPS = ["DS001", "DS002", "DS003", "DS004", "DS005", "DS006"];
const PATH = join(process.cwd(), "data", "dart-spec.json");

async function page(url: string): Promise<string> {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.text();
    } catch (e) {
      if (i === 2) throw new Error(`${url}: ${e instanceof Error ? e.message : e}`);
      await new Promise((done) => setTimeout(done, 1500));
    }
  }
}

async function main() {
  const lists = (await Promise.all(GROUPS.map((g) => page(`${GUIDE}/main.do?apiGrpCd=${g}`)))).flatMap(parseList);
  const items = [...new Map(lists.map((x) => [x.id, x])).values()];

  const next: DartSpec = { asOf: new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" }), messages: {}, apis: {} };
  const parsed = new Array<ReturnType<typeof parseDetail>>(items.length);
  let at = 0;
  await Promise.all(Array.from({ length: 5 }, async () => {
    while (at < items.length) {
      const i = at++;
      parsed[i] = parseDetail(await page(`${GUIDE}/detail.do?apiGrpCd=${items[i].group}&apiId=${items[i].id}`));
    }
  }));
  items.forEach(({ id, group, name }, i) => {
    const { endpoint, messages, ...rest } = parsed[i];
    if (!endpoint || (rest.json && rest.fields.length === 0)) throw new Error(`${group} ${id} ${name}: 가이드 쪽 모양이 바뀌어 읽지 못했습니다`);
    next.apis[endpoint] = { id, group, name, ...rest };
    Object.assign(next.messages, messages);
  });

  const before = existsSync(PATH) ? (JSON.parse(readFileSync(PATH, "utf-8")) as DartSpec) : null;
  const changes = before ? diffSpec(before, next) : ["처음 만듦"];
  console.log(`API ${items.length}개, 항목 ${Object.values(next.apis).reduce((n, a) => n + a.fields.length, 0)}개`);
  console.log(changes.length ? changes.map((c) => `- ${c}`).join("\n") : "바뀐 내용 없음");

  if (process.argv.includes("--check")) process.exit(changes.length ? 1 : 0);
  if (changes.length) writeFileSync(PATH, toLines(next));
}

/** 바뀐 곳이 한 줄씩 보이도록 API 하나를 한 줄에 쓴다. */
function toLines(s: DartSpec): string {
  const apis = Object.entries(s.apis).map(([k, v]) => `    ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(",\n");
  return `{\n  "asOf": ${JSON.stringify(s.asOf)},\n  "messages": ${JSON.stringify(s.messages)},\n  "apis": {\n${apis}\n  }\n}\n`;
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(2);
});
