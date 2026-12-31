/** 공시 원문: 압축 파일을 풀어 목차, 찾기, 나눠 읽기를 한다. 금감원 원문의 꼴(dart4.xsd)을 흉내 낸 글로 시험한다. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { zipSync, strToU8 } from "fflate";
import { parseDocument, readZip } from "@/lib/opendart/document";
import { fakeDart, loadTools, row } from "./helpers";

const tools = loadTools("grouped");
const read = (args: object) => tools.get("opendart_read_document")!.call(args as Record<string, unknown>);

const PEERS = `<TABLE ACLASS="NORMAL" BORDER="1" WIDTH="600"><COLGROUP><COL WIDTH="100"/><COL WIDTH="100"/></COLGROUP>
<THEAD><TR ACOPY="Y"><TH ROWSPAN="2" WIDTH="100">회사명</TH><TH COLSPAN="2">2026년</TH></TR><TR><TH>당기순이익</TH><TH>PER</TH></TR></THEAD>
<TBODY><TR><TD ROWSPAN="2">가나방산</TD><TE ACODE="X">1,000</TE><TE>24.58</TE></TR><TR><TE>2,000</TE><TE></TE></TR>
<TR><TD COLSPAN="2" ALIGN="CENTER">평 균</TD><TU AUNIT="PER" AUNITVALUE="1">33.34</TU></TR></TBODY></TABLE>`;
const MAIN = `<?xml version="1.0" encoding="utf-8"?>
<DOCUMENT xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="dart4.xsd">
<DOCUMENT-NAME ACODE="10001">증권신고서(지분증권)</DOCUMENT-NAME><FORMULA-VERSION ADATE="20200101">5.0</FORMULA-VERSION>
<COMPANY-NAME AREGCIK="01234567">(주)가나드론</COMPANY-NAME>
<SUMMARY><EXTRACTION ACODE="HID">숨은 값</EXTRACTION></SUMMARY>
<BODY><COVER><COVER-TITLE ATOC="Y" ATOCID="1">증 권 신 고 서</COVER-TITLE><P>&cr;금융위원회 귀중&cr;</P></COVER>
<PART ACLASS="MANDATORY"><TITLE ATOC="Y" ATOCID="2">제1부 모집 또는 매출에 관한 사항</TITLE>
<SECTION-1 ACLASS="MANDATORY"><TITLE ATOC="Y" ATOCID="3">IV. 인수인의 의견(분석기관의 평가의견)</TITLE>
<P><SPAN USERMARK="B">가. 비교 기업 선정&cr;</SPAN>R&D 비중과 <주1> 매출 < 100억 &amp; <RTX> 를 봄</P>
<P USERMARK="B">(단위 : 원)</P>${PEERS}
<TABLE><TBODY><TR><TD>상자 안의 글&cr;둘째 줄</TD></TR></TBODY></TABLE><P>#샵으로 시작</P>
</SECTION-1><SECTION-1><TITLE ATOC="Y">V. 자금의 사용목적</TITLE><SECTION-2><TITLE ATOC="Y">1. 개요</TITLE><P>시설자금</P></SECTION-2></SECTION-1></PART></BODY></DOCUMENT>`;
const ATTACHED = `<?xml version="1.0" encoding="utf-8"?><DOCUMENT><DOCUMENT-NAME>기업실사 결과보고서</DOCUMENT-NAME><BODY><SECTION-1><TITLE ATOC="Y">1. 기업실사 참여자</TITLE>
<TABLE><TBODY><TR><TH>소속</TH><TH>성명</TH></TR><TR><TD>가나증권</TD><TD>홍길동</TD></TR></TBODY></TABLE></SECTION-1></BODY></DOCUMENT>`;

let next = 0;
/** 들고 있는 원문이 섞이지 않게 시험마다 접수번호를 다르게 한다. */
const newNo = () => `202608110${String(++next).padStart(5, "0")}`;
const zipOf = (no: string, files: Record<string, string | Uint8Array> = {}) =>
  zipSync({ [`${no}_00760.xml`]: strToU8(ATTACHED), [`${no}.xml`]: strToU8(MAIN), ...Object.fromEntries(Object.entries(files).map(([k, v]) => [k, typeof v === "string" ? strToU8(v) : v])) });
const serve = (body: (no: string) => BodyInit) => fakeDart((_, q) => new Response(body(q.rcept_no)));

test("접수번호만 넣으면 본문과 첨부 문서의 목차를 준다", async () => {
  const no = newNo();
  const calls = serve((n) => zipOf(n, { "a.pdf": "%PDF" }) as BodyInit);
  const { text, isError } = await read({ rcept_no: no });
  assert.equal(isError, false, text);
  assert.deepEqual([calls.length, calls[0].endpoint, calls[0].query.rcept_no], [1, "document", no]);
  assert.match(text, /\(주\)가나드론, 증권신고서\(지분증권\), 2026-08-11 접수, 원문 https:\/\/dart\.fss\.or\.kr\/dsaf001\/main\.do\?rcpNo=/);
  assert.match(text, /\| 1 \| 증 권 신 고 서/);
  assert.match(text, /\| 3 \| 　IV\. 인수인의 의견/);
  assert.match(text, /첨부: 기업실사 결과보고서[\s\S]*기업실사 참여자/);
  assert.match(text, /a\.pdf/);
  assert.ok(!text.includes("숨은 값"));
});

test("표의 합쳐진 칸과 여러 줄 머리글을 풀어 읽는다", async () => {
  serve((n) => zipOf(n) as BodyInit);
  const { text } = await read({ rcept_no: newNo(), section: "인수인의 의견" });
  assert.match(text, /\| 회사명 \| 2026년 \/ 당기순이익 \| 2026년 \/ PER \|/);
  assert.equal(row(text, "가나방산")!["2026년 / PER"], "24.58");
  assert.match(text, /\| 〃 \| 2,000 \|  \|/);
  assert.match(text, /\| 평 균 \| 〃 \| 33\.34 \|/);
  assert.match(text, /위치: 제1부 모집 또는 매출에 관한 사항 > IV\. 인수인의 의견/);
  assert.ok(!text.includes("자금의 사용목적"), "다음 항목은 넣지 않는다");
});

test("본문에 적힌 꺾쇠와 & 를 꼬리표로 알지 않는다", () => {
  const text = parseDocument(MAIN).lines.join("\n");
  assert.match(text, /R&D 비중과 <주1> 매출 < 100억 & <RTX> 를 봄/);
  assert.match(text, /^상자 안의 글\n둘째 줄$/m);
  assert.match(text, /^\\#샵으로 시작$/m);
});

test("띄어쓰기가 달라도 찾고, 알려 준 section 과 part 에 그 줄이 있다", async () => {
  const long = MAIN.replace("<P>#샵으로 시작</P>", `${Array.from({ length: 900 }, (_, i) => `<P>긴 본문 ${i} ${"가나다라 ".repeat(10)}</P>`).join("")}<P>기준 주가는 분석 기준일의 종가</P>`);
  const no = newNo();
  const calls = serve((n) => zipOf(n, { [`${n}.xml`]: long }) as BodyInit);
  const { text } = await read({ rcept_no: no, find: "기준주가, 비교기업" });
  assert.match(text, /든 줄 2개/);
  const [, section, , part] = text.match(/\| (\d+) \| ([^|]+) \| (\d+) \| 기준 주가는/)!;
  assert.ok(Number(part) > 1);
  const page = await read({ rcept_no: no, section, part: Number(part) });
  assert.match(page.text, /기준 주가는 분석 기준일의 종가/);
  assert.match(page.text, /## 제1부|IV\. 인수인의 의견/);
  assert.equal(calls.length, 1, "같은 원문은 다시 받지 않는다");
  // 나눈 부분을 모두 읽으면 빠지는 줄이 없다
  const count = Number(page.text.match(/\/(\d+)부분/)![1]);
  let all = "";
  for (let p = 1; p <= count; p++) all += (await read({ rcept_no: no, section, part: p })).text;
  for (const i of [0, 450, 899]) assert.ok(all.includes(`긴 본문 ${i} `));
});

test("첨부 문서에서도 이름을 찾는다", async () => {
  serve((n) => zipOf(n) as BodyInit);
  const { text } = await read({ rcept_no: newNo(), find: "홍길동" });
  assert.match(text, /\| 1\. 기업실사 참여자 \| 1 \| .*가나증권.*홍길동/);
});

test("DART 주소를 넣어도 되고, 접수번호가 아니면 묻지 않는다", async () => {
  const no = newNo();
  const calls = serve((n) => zipOf(n) as BodyInit);
  assert.equal((await read({ rcept_no: `https://dart.fss.or.kr/dsaf001/main.do?rcpNo=${no}` })).isError, false);
  assert.equal(calls[0].query.rcept_no, no);
  assert.equal((await read({ rcept_no: "005930" })).isError, true);
  assert.equal(calls.length, 1);
});

test("원문이 없거나 키가 틀리면 금감원이 알려 준 까닭을 전한다", async () => {
  serve(() => '<?xml version="1.0" encoding="UTF-8"?><result><status>014</status><message>파일이 존재하지 않습니다.</message></result>');
  const { text, isError } = await read({ rcept_no: newNo() });
  assert.equal(isError, true);
  assert.match(text, /014.*파일이 존재하지 않습니다/);
  serve(() => "<html>점검 중</html>");
  assert.match((await read({ rcept_no: newNo() })).text, /안내 화면/);
});

test("선언과 다른 인코딩(EUC-KR)과 HTML 로 된 거래소 공시도 읽는다", () => {
  const no = newNo();
  // '가나' 의 EUC-KR 바이트
  const html = new Uint8Array([...strToU8("<html><head><title>x</title><style>p{}</style></head><body><p>"), 0xb0, 0xa1, 0xb3, 0xaa, ...strToU8("</p><table><tr><td>1</td><td>2</td></tr><tr><td>3</td><td>4</td></tr></table></body></html>")]);
  const doc = readZip(zipSync({ [`${no}.xml`]: html }), no);
  assert.deepEqual(doc.lines, ["가나", "", "| 1 | 2 |", "| --- | --- |", "| 3 | 4 |"]);
  assert.equal(doc.sections.length, 1);
});

test("여러 공시에서 함께 찾고, 원문이 없는 공시는 따로 알린다", async () => {
  const [a, b, none] = [newNo(), newNo(), newNo()];
  const calls = serve((n) => (n === none ? "<result><status>014</status><message>파일이 존재하지 않습니다.</message></result>" : zipOf(n) as BodyInit));
  const { text, isError } = await read({ rcept_no: `${a}, ${none},${b}`, find: "홍길동" });
  assert.equal(isError, false, text);
  assert.equal(calls.length, 3);
  assert.equal((text.match(/가나증권/g) ?? []).length, 2);
  assert.match(text, new RegExp(`접수번호 ${none}: .*파일이 존재하지`));
  assert.equal((await read({ rcept_no: `${a},${b}` })).isError, true, "목차는 한 건씩 본다");
});
