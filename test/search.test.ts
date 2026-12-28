/** 회사 찾기. 실제 회사 목록(data/corp-codes.json)으로 시험한다. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { searchCompanies } from "@/lib/opendart/corp";
import { loadTools } from "./helpers";

const search = async (query: string, limit = 10) => (await loadTools().get("opendart_search_company")!.call({ query, limit })).text;
const first = async (query: string) => (await search(query)).split("\n").find((l) => /\| \d{8} \|/.test(l)) ?? "없음";

const CASES: [query: string, corpCode: string, why: string][] = [
  ["005930", "00126380", "0으로 시작하는 종목코드"],
  ["000270", "00106641", "0으로 시작하는 종목코드"],
  ["005935", "00126380", "우선주 종목코드는 보통주 회사로"],
  ["5930", "00126380", "앞자리 0을 뺀 종목코드"],
  ["00126380", "00126380", "고유번호"],
  ["카카오", "00258801", "이름이 똑같은 상장사가 맨 위"],
  ["두산", "00117212", "이름이 똑같은 상장사가 맨 위"],
  ["한화", "00160588", "이름이 똑같은 상장사가 맨 위"],
  ["신세계", "00136378", "이름이 똑같은 상장사가 맨 위"],
  ["(주)카카오", "00258801", "법인 표시를 붙인 이름"],
  ["주식회사 카카오", "00258801", "법인 표시를 붙인 이름"],
  ["현대차", "00164742", "줄임말"],
  ["삼전", "00126380", "줄임말"],
  ["네이버", "00266961", "영문 이름을 한글로"],
  ["엘지전자", "00401731", "영문 글자를 한글로 읽은 이름"],
  ["KT&G", "00244455", "한글 이름을 영문으로"],
  ["Samsung Electronics", "00126380", "영문 이름"],
  ["두산중공업", "00159616", "옛 이름"],
  ["ㅅㅅㅈㅈ", "00126380", "초성"],
  ["ㅎㄷㅈㄷㅊ", "00164742", "초성"],
  ["에코프로비앰", "01160363", "오타"],
  ["KB금융지주", "00688996", "줄임말. 한 글자만 다른 JB금융지주가 아니다"],
  ["신한금융지주", "00382199", "줄임말"],
  ["쌍용차", "00138242", "옛 이름의 줄임말"],
  ["토스", "01212921", "서비스 이름"],
  ["JYP", "00258689", "줄임말"],
  ["포스코홀딩스", "00155319", "영문 낱말을 한글로 읽은 이름"],
  ["나이스평가정보", "00158325", "영문 낱말을 한글로 읽은 이름"],
  ["에쓰오일", "00138279", "영문 이름을 한글로"],
  ["GC녹십자", "00129679", "한글과 영문이 섞인 이름"],
  ["NH농협은행", "00908757", "한글과 영문이 섞인 이름"],
  ["한진관광", "00163549", "비상장사의 옛 이름보다 지금 그 이름인 회사가 먼저"],
];

for (const [query, code, why] of CASES) {
  test(`'${query}'(${why})`, async () => {
    const line = await first(query);
    assert.ok(line.includes(code), `맨 위에 ${code} 가 나와야 함. 실제: ${line}`);
  });
}

test("상장폐지된 회사를 상장으로 적지 않는다", async () => {
  const line = (await search("카카오엠", 30)).split("\n").find((l) => l.includes("00130949"))!;
  assert.match(line, /016170/);
  assert.match(line, /상장폐지/);
  assert.match(await first("005930"), /유가증권/);
  assert.match(await first("비바리퍼블리카"), /비상장/);
});

test("한글이 섞인 이름에서 영문 부분만 같은 회사를 똑같은 회사로 보지 않는다", () => {
  for (const [query, code] of [["NH투자증권", "00120182"], ["CJ제일제당", "00635134"], ["SK온", ""], ["SK건설", ""], ["CJ헬스케어", ""]]) {
    const exact = searchCompanies(query, 30).filter((h) => h.by === "exact");
    if (code) assert.deepEqual(exact.map((h) => h.corp_code), [code], query);
    assert.ok(exact.every((h) => h.corp_name !== "SK" && h.corp_name !== "CJ"), `${query}: ${exact.map((h) => h.corp_name)}`);
  }
});

test("이름이 같은 회사가 여럿이고 상장사가 없으면 확인하라고 알린다", async () => {
  assert.match(await search("국민은행"), /이름이 같은 회사가 \d곳/);
  assert.ok(!/이름이 같은 회사가/.test(await search("카카오")), "상장사가 있으면 그 회사로 본다");
});

test("없는 회사는 없다고 하고, 비슷한 이름은 비슷하다고 밝힌다", async () => {
  assert.match(await search("가나다라마바사아자차"), /찾지 못했습니다/);
  assert.match(await search("에코프로비앰"), /비슷한 이름/);
});

test("한 번 찾는 데 오래 걸리지 않는다", () => {
  searchCompanies("준비");
  const t = performance.now();
  for (const [q] of CASES) searchCompanies(q);
  const each = (performance.now() - t) / CASES.length;
  assert.ok(each < 120, `${each.toFixed(0)}ms`);
});

test("줄임말로 찾았어도 이름이 똑같은 회사가 따로 있으면 알린다", async () => {
  const text = await search("포스코");
  assert.match(text, /줄임말/);
  assert.match(text, /이름이 '포스코'인 회사도 있습니다/);
  assert.ok(!/회사도 있습니다/.test(await search("현대차")));
});

test("다 보여 주지 못하면 모두 몇 곳인지 알린다", async () => {
  assert.match(await search("신우"), /\d{2,}곳 가운데 10곳/);
  assert.ok(!/가운데/.test(await search("005930")));
});

test("안내문에서 이름 뒤의 조사가 어긋나지 않는다", async () => {
  // 받침에 따라 '은/는', '이/가' 가 달라지므로 이름 바로 뒤에는 조사를 붙이지 않는다.
  for (const query of ["CJ헬스케어", "현대차", "포스코", "두산중공업", "에코프로비앰", "신우"]) {
    assert.ok(!/['’](은|는|이|가|을|를) /.test(await search(query)), await search(query));
  }
});
