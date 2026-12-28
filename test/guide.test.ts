import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDetail, parseList, diffSpec } from "../scripts/lib/guide";
import type { DartSpec } from "../lib/opendart/spec";

const table = (rows: string[][]) =>
  `<table class="tb01"><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("\n")}</tbody></table>`;

const detail = (fields: string[][]) => `
${table([["메서드", "요청URL", "인코딩", "출력포멧"], ["GET", "https://opendart.fss.or.kr/api/sampleApi.json", "UTF-8", "JSON"], ["GET", "https://opendart.fss.or.kr/api/sampleApi.xml", "UTF-8", "XML"]])}
${table([["요청키", "명칭", "타입", "필수여부", "값설명"], ["crtfc_key", "API 인증키", "STRING(40)", "Y", "키"], ["corp_code", "고유번호", "STRING(8)", "Y", "8자리"], ["idx_cl_code", "지표분류코드", "STRING(7)", "N", "분류"]])}
${table([["응답키", "명칭", "출력설명"], ...fields])}
${table([["- 000 :", "정상"], ["- 800 :", "시스템 점검으로 인한 서비스가 중지 중입니다."]])}`;

test("목록 쪽에서 API 번호와 이름을 뽑는다", () => {
  const html = `<tr><td>1</td><td>배당에 관한 사항</td><td>설명</td><td><a href="/guide/detail.do?apiGrpCd=DS002&amp;apiId=2019005">바로가기</a></td></tr>`;
  assert.deepEqual(parseList(html), [{ group: "DS002", id: "2019005", name: "배당에 관한 사항" }]);
});

test("상세 쪽에서 주소, 필수 인자, 항목 이름을 뽑고 상태 항목은 뺀다", () => {
  const d = parseDetail(detail([["result", "", ""], ["status", "에러 및 정보 코드", ""], ["message", "에러 및 정보 메시지", ""], ["list", "", ""], ["corp_name", "법인명", ""], ["fo_bbm", "사 업부문", "제조 &amp; 판매"]]));
  assert.equal(d.endpoint, "sampleApi");
  assert.equal(d.json, true);
  assert.deepEqual(d.params, [["corp_code", "고유번호", true], ["idx_cl_code", "지표분류코드", false]]);
  assert.deepEqual(d.fields, [["corp_name", "법인명"], ["fo_bbm", "사 업부문"]]);
  assert.equal(d.sections, undefined);
  assert.equal(d.messages["800"], "시스템 점검으로 인한 서비스가 중지 중입니다.");
});

test("묶음으로 오는 API는 묶음 제목마다 항목을 나눈다", () => {
  const d = parseDetail(detail([["group", "", ""], ["title", "그룹명칭", "일반사항"], ["list", "", ""], ["rcept_no", "접수번호", ""], ["exprc", "신주인수권에 관한 사항(행사가격)", ""], ["group", "", ""], ["title", "그룹명칭", "일반청약자환매청구권"], ["list", "", ""], ["rcept_no", "접수번호", ""], ["exprc", "행사가격", ""]]));
  assert.deepEqual(d.sections, [
    { title: "일반사항", fields: [["rcept_no", "접수번호"], ["exprc", "신주인수권에 관한 사항(행사가격)"]] },
    { title: "일반청약자환매청구권", fields: [["rcept_no", "접수번호"], ["exprc", "행사가격"]] },
  ]);
});

test("금감원이 API나 항목을 바꾸면 차이를 사람이 읽을 말로 알려 준다", () => {
  const api = (fields: [string, string][]) => ({ id: "1", group: "DS002", name: "직원 현황", json: true, params: [], fields });
  const a: DartSpec = { asOf: "2026-01-01", messages: { "000": "정상" }, apis: { empSttus: api([["sm", "합계"], ["rm", "비고"]]), old: api([]) } };
  const b: DartSpec = { asOf: "2026-02-01", messages: { "000": "정상" }, apis: { empSttus: api([["sm", "총계"], ["nw", "새 항목"]]), brandNew: api([]) } };
  assert.deepEqual(diffSpec(a, b), ["API 없어짐: old 직원 현황", "API 새로 생김: brandNew 직원 현황", "empSttus.sm 이름 바뀜: 합계 → 총계", "empSttus.rm 없어짐(비고)", "empSttus.nw 새로 생김(새 항목)"]);
  assert.deepEqual(diffSpec(a, { ...a, asOf: "2026-03-01" }), []);
});

test("증권신고서의 묶음이 바뀐 것도 알려 준다", () => {
  const spec = (title: string, name: string): DartSpec => ({ asOf: "", messages: {}, apis: { estkRs: { id: "1", group: "DS006", name: "지분증권", json: true, params: [], fields: [["exprc", "행사가격"]], sections: [{ title, fields: [["exprc", name]] }] } } });
  assert.deepEqual(diffSpec(spec("환매청구권", "행사가격"), spec("환매청구권", "행사 가액")), ["estkRs [환매청구권].exprc 이름 바뀜: 행사가격 → 행사 가액"]);
  assert.deepEqual(diffSpec(spec("환매청구권", "행사가격"), spec("환매권", "행사가격")), ["estkRs 묶음 없어짐: 환매청구권", "estkRs 묶음 새로 생김: 환매권"]);
});
