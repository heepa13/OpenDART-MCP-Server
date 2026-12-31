import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { getDocument, type DartDocument, type Section } from "@/lib/opendart/document";
import { OpenDartError } from "@/lib/opendart/errors";
import { FilingPending } from "@/lib/opendart/filing-store";
import { tryEach } from "@/lib/opendart/parallel";
import { cell, receiptDate, splitLines, table, viewerUrl } from "@/lib/opendart/render";
import { registerQuery } from "../shared";
import { joinParts } from "./common";

/** 한글 본문은 글자 수에 견주어 토큰이 많다. 표만 있는 결과(4만 자)보다 짧게 나눈다. */
const PART_CHARS = 18_000;
const MAX_HITS = 25;
/** 여러 공시에서 함께 찾을 때 한 번에 받을 원문의 수와 공시마다 보여 줄 줄 수 */
const MAX_FILINGS = 5;
const HITS_EACH = 8;
/** 찾은 곳 앞뒤로 보여 줄 글자 수 */
const AROUND = 150;

const partsOf = (doc: DartDocument, s: Section) => splitLines(doc.lines.slice(s.start, s.end), PART_CHARS);
const sizeOf = (doc: DartDocument, s: Section) => doc.lines.slice(s.start, s.end).reduce((n, l) => n + l.length + 1, 0);
/** 띄어쓰기는 공시마다 다르므로('비교 기업', '비교기업') 빼고 견준다. */
const squeeze = (s: string) => s.replace(/\s+/g, "").toLowerCase();

const headOf = (doc: DartDocument, rcept_no: string) =>
  `${[doc.company, doc.name].filter(Boolean).join(", ") || "공시 원문"}, ${receiptDate(rcept_no)} 접수, 원문 ${viewerUrl(rcept_no)}`;

function contents(doc: DartDocument, only?: Section[]): string {
  const rows = (only ?? doc.sections).map((s) => [String(s.no), `${"　".repeat(s.level - 1)}${cell(s.title, 120)}`, sizeOf(doc, s).toLocaleString("en-US"), String(partsOf(doc, s).length)]);
  return table(["번호", "제목", "글자 수", "부분"], rows);
}

/** 번호나 제목으로 목차 항목을 고른다. 제목이 여러 곳에 맞으면 모두 돌려준다. */
function pickSections(doc: DartDocument, section: string): Section[] {
  const byNo = /^\d+$/.test(section.trim()) && doc.sections.find((s) => s.no === Number(section));
  if (byNo) return [byNo];
  const want = squeeze(section);
  const same = doc.sections.filter((s) => squeeze(s.title) === want);
  return same.length ? same : doc.sections.filter((s) => squeeze(s.title).includes(want));
}

/** 낱말이 든 자리의 앞뒤를 보여 준다. */
function snippet(line: string, words: string[]): string {
  const plain = line.replace(/^#+ /, "");
  if (plain.length <= AROUND * 2) return plain;
  // 띄어쓰기를 뺀 글에서 찾은 자리를 원래 글의 자리로 되돌린다.
  const at: number[] = [];
  let tight = "";
  for (let i = 0; i < plain.length; i++) if (!/\s/.test(plain[i])) { at.push(i); tight += plain[i]; }
  tight = tight.toLowerCase();
  const found = Math.min(...words.map((w) => tight.indexOf(w)).filter((i) => i >= 0));
  const middle = at[found] ?? 0;
  const start = Math.max(0, middle - AROUND), end = Math.min(plain.length, middle + AROUND);
  return `${start ? "…" : ""}${plain.slice(start, end)}${end < plain.length ? "…" : ""}`;
}

function search(doc: DartDocument, find: string, within: Section | undefined, page: number, size = MAX_HITS): string {
  const words = find.split(",").map(squeeze).filter(Boolean);
  if (!words.length) throw new Error("find 에 찾을 낱말을 넣으세요.");
  const hits: { line: number; section: Section }[] = [];
  let inside = 0;
  for (let i = within?.start ?? 0; i < (within?.end ?? doc.lines.length); i++) {
    while (doc.sections[inside + 1]?.start <= i) inside++;
    const tight = squeeze(doc.lines[i]);
    if (words.some((w) => tight.includes(w))) hits.push({ line: i, section: doc.sections[inside] });
  }
  const where = within ? `'${within.title}' 안에서 ` : "";
  if (!hits.length) return `${where}'${find}' 을(를) 찾지 못했습니다. 다른 말로 찾거나, find 없이 조회해 목차를 보세요.${doc.unread.length ? ` ${unreadNote(doc)}` : ""}`;

  const bySection = [...Map.groupBy(hits, (h) => h.section)];
  const parts = new Map(bySection.map(([s]) => [s, partsOf(doc, s)]));
  const pages = Math.ceil(hits.length / size);
  const shown = hits.slice((page - 1) * size, page * size);
  if (!shown.length) return `찾은 곳은 모두 ${pages}부분이라 ${page}번째 부분은 없습니다.`;
  const rows = shown.map(({ line, section }) => {
    const part = parts.get(section)!.findLastIndex((p) => p.from <= line - section.start) + 1;
    return [String(section.no), cell(section.title, 60), String(part), cell(snippet(doc.lines[line], words), 1_000)];
  });
  return joinParts([
    `${where}'${find}' 이(가) 든 줄 ${hits.length}개${pages > 1 ? ` 가운데 ${(page - 1) * size + 1}~${(page - 1) * size + shown.length}번째` : ""}. 앞뒤를 읽으려면 그 줄의 section 과 part 를 넣어 다시 조회하세요.`,
    table(["section", "제목", "part", "찾은 줄"], rows),
    pages > 1 && `목차별 개수: ${bySection.map(([s, h]) => `${s.no}번 ${h.length}개`).join(", ")}`,
    page < pages && `> 이어서 보려면 같은 조건에 part=${page + 1} 도 넣어 조회하세요.`,
  ]);
}

const unreadNote = (doc: DartDocument) => `글로 풀지 못한 파일 ${doc.unread.length}개: ${doc.unread.slice(0, 20).join(", ")}`;

export function registerDocument(server: McpServer) {
  registerQuery(server, "opendart_read_document", {
    title: "공시 원문 읽기",
    description:
      "공시 하나의 원문(본문과 함께 받은 첨부 문서)을 읽는다. 증권신고서의 공모가 산정과 비교회사 선정 사유, 인수인의 의견, 위험요소, 사업의 내용, 재무제표 주석처럼 항목 조회로 나오지 않는 글과 표를 볼 때 쓴다. " +
      "rcept_no 만 넣으면 목차, find 를 넣으면 낱말이 든 곳, section 을 넣으면 그 항목의 본문을 준다. 접수번호는 opendart_search_disclosure 에 있다. " +
      "[발행조건확정] 증권신고서는 바뀐 곳만 담은 경우가 있으니 전체 본문은 바로 앞의 [기재정정] 증권신고서에서 본다",
    input: {
      rcept_no: z.coerce.string().describe("접수번호 14자리(20260811000060). rcpNo 가 든 DART 주소도 된다. find 를 넣을 때는 쉼표로 5건까지 이어 함께 찾는다"),
      section: z.coerce.string().min(1).optional().describe("목차 번호(12) 또는 제목의 일부(인수인의 의견)"),
      find: z.string().min(1).optional().describe("찾을 낱말. 쉼표로 이으면 하나라도 든 곳. section 과 함께 넣으면 그 안에서만 찾는다"),
      part: z.coerce.number().int().min(1).default(1).describe("본문이나 찾은 곳이 길어 나뉘었을 때 몇 번째 부분을 볼지"),
    },
    ownPages: true,
    keyless: true,
  }, async ({ rcept_no: given, section, find, part }, apiKey) => {
    const numbers = given.split(",").filter((v) => v.trim()).map((v) => v.match(/(?:^|rcpNo=|rcept_no=)\s*(\d{14})(?!\d)/i)?.[1]);
    if (!numbers.length || numbers.includes(undefined)) throw new Error("rcept_no 에는 접수번호 14자리를 넣으세요. opendart_search_disclosure 로 찾을 수 있습니다.");
    if (numbers.length > 1) {
      if (!find || section) throw new Error("여러 공시를 넣을 때는 find 만 함께 넣으세요. 목차와 본문은 한 건씩 봅니다.");
      if (numbers.length > MAX_FILINGS) throw new Error(`한 번에 ${MAX_FILINGS}건까지 찾을 수 있습니다. 나눠서 조회하세요.`);
      const outcomes = await tryEach([...new Set(numbers as string[])], async (no) => {
        try {
          const doc = await getDocument(no, apiKey);
          return `## 공시 원문\n${headOf(doc, no)}\n\n${search(doc, find, undefined, part, HITS_EACH)}`;
        } catch (e) {
          // 원문이 없는 공시 하나 때문에 나머지를 버리지 않는다. 인증키나 한도 문제면 모두 멈춘다.
          if (e instanceof FilingPending) return `## 공시 원문\n${e.message}`;
          if (e instanceof OpenDartError && ["013", "014"].includes(e.status)) return `## 공시 원문\n접수번호 ${no}: ${e.message}`;
          throw e;
        }
      });
      return joinParts(outcomes.map((o) => o.result ?? `## 공시 원문\n접수번호 ${o.item}: 읽지 못했습니다. ${o.failed}`));
    }
    const rcept_no = numbers[0]!;
    const doc = await getDocument(rcept_no, apiKey).catch((e) => {
      if (e instanceof FilingPending) return e;
      throw e;
    });
    if (doc instanceof FilingPending) return doc.message; // 실패가 아니라 기다리면 되는 일이다
    const head = `## 공시 원문\n${headOf(doc, rcept_no)}`;

    const picked = section ? pickSections(doc, section) : [];
    if (section && !picked.length) return joinParts([head, `목차에 '${section}' 이(가) 없습니다. 아래에서 번호를 골라 section 에 넣으세요.`, contents(doc)]);
    if (picked.length > 1) return joinParts([head, `'${section}' 에 맞는 항목이 ${picked.length}개입니다. 번호를 골라 section 에 넣으세요.`, contents(doc, picked)]);
    if (find) return joinParts([head, search(doc, find, picked[0], part)]);
    if (!section) {
      return joinParts([
        head,
        "section 에 번호를 넣으면 아래 항목까지 함께 읽고, find 에 낱말을 넣으면 어디에 있는지 찾습니다.",
        contents(doc),
        doc.unread.length > 0 && unreadNote(doc),
      ]);
    }
    const parts = partsOf(doc, picked[0]);
    if (part > parts.length) return joinParts([head, `${picked[0].no}번 '${picked[0].title}' 은(는) 모두 ${parts.length}부분이라 ${part}번째 부분은 없습니다.`]);
    const above = doc.sections.filter((s) => s.start < picked[0].start && s.end >= picked[0].end && s.level < picked[0].level).map((s) => s.title);
    return joinParts([
      `${head}\n위치: ${[...above, picked[0].title].join(" > ")} (${picked[0].no}번). 표의 〃 는 앞이나 위 칸과 합쳐진 칸이다.`,
      parts[part - 1].text,
      parts.length > 1 && `> ${part}/${parts.length}부분. ${part < parts.length ? `이어서 보려면 같은 조건에 part=${part + 1} 을 넣어 조회하세요.` : "마지막 부분입니다."}`,
    ]);
  });
}
