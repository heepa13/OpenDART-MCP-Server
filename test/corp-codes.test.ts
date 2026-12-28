/** 회사 목록을 만드는 스크립트 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { collectAliases, parseCorpXml, windows } from "../scripts/lib/corp-codes";

const item = (code: string, name: string, eng: string, stock: string, date = "20261201") =>
  `<list><corp_code>${code}</corp_code><corp_name>${name}</corp_name><corp_eng_name>${eng}</corp_eng_name><stock_code>${stock}</stock_code><modify_date>${date}</modify_date></list>`;

test("종목코드의 앞자리 0, 영문 섞인 종목코드, 숫자로 된 이름을 글자 그대로 둔다", () => {
  const xml = `<?xml version="1.0"?><result>${item("00126380", "삼성전자", "SAMSUNG ELECTRONICS CO,.LTD", "005930")}
    ${item("01999999", "0010", "A &amp; B", "0088E0")}${item("00434003", "다코", "", " ")}</result>`;
  assert.deepEqual(parseCorpXml(xml), [
    { corp_code: "00126380", corp_name: "삼성전자", eng_name: "SAMSUNG ELECTRONICS CO,.LTD", stock_code: "005930", modify_date: "20261201" },
    { corp_code: "01999999", corp_name: "0010", eng_name: "A & B", stock_code: "0088E0", modify_date: "20261201" },
    { corp_code: "00434003", corp_name: "다코", eng_name: "", stock_code: "", modify_date: "20261201" },
  ]);
});

test("이름이 바뀌면 옛 이름으로도 찾을 수 있게 모은다", () => {
  const before = [["00159616", "두산중공업"], ["00126380", "삼성전자"], ["00000001", "없어진 회사"]] as [string, string][];
  const after = [["00159616", "두산에너빌리티"], ["00126380", "삼성전자"]] as [string, string][];
  const known: [string, string][] = [["삼전", "00126380"]];
  const next = collectAliases(before, after, known);
  assert.deepEqual(next, [["삼전", "00126380"], ["두산중공업", "00159616"]]);
  assert.deepEqual(collectAliases(before, after, next), next, "두 번 돌려도 겹쳐 쌓이지 않는다");
});

test("회사를 정하지 않은 공시 조회는 3개월까지라서 기간을 나눈다", () => {
  const w = windows("20261228", 400);
  assert.equal(w[0][1], "20261228");
  assert.ok(w.at(-1)![0] <= "20251123");
  for (const [from, to] of w) {
    const days = (Date.parse(to.replace(/(....)(..)(..)/, "$1-$2-$3")) - Date.parse(from.replace(/(....)(..)(..)/, "$1-$2-$3"))) / 864e5;
    assert.ok(days >= 0 && days <= 89, `${from}~${to} ${days}일`);
  }
  for (let i = 1; i < w.length; i++) assert.ok(w[i][1] < w[i - 1][0], "겹치지 않는다");
});
