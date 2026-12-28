/** 상장사 전수 검색. 2,700곳이 넘어 파일 네 개로 나눠 동시에 돌린다. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { allCompanies, searchCompanies } from "@/lib/opendart/corp";

export function checkListed(part: number, of = 4) {
  test(`현재 상장사는 모두 종목코드와 회사명으로 맨 위에서 찾을 수 있다 (${part}/${of})`, () => {
    const listed = allCompanies().filter((c) => c.market);
    assert.ok(listed.length > 2400, `상장사 ${listed.length}곳`);
    const bad: string[] = [];
    for (const c of listed.filter((_, i) => i % of === part - 1)) {
      if (searchCompanies(c.stock_code)[0]?.corp_code !== c.corp_code) bad.push(`${c.stock_code} ${c.corp_name}`);
      if (searchCompanies(c.corp_name)[0]?.corp_code !== c.corp_code) bad.push(c.corp_name);
    }
    assert.deepEqual(bad, []);
  });
}
