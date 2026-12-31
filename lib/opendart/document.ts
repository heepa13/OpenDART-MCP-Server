import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { getZip, onNetlify } from "./client";
import { fetchThroughStore } from "./filing-store";
import { cell, table } from "./render";

/**
 * 공시 원문(공시서류원본파일)을 읽어 글과 표로 푼다.
 * 원문은 XML 꼴이지만 본문에 '<주1>' 이나 'R&D' 를 그대로 적은 공시가 있어 XML 해석기로는 읽다가 멈춘다.
 * 아는 꼬리표만 가려내고 나머지는 모두 글로 본다.
 */

export interface Section {
  /** 목차 번호. 첨부 문서까지 이어서 매긴다. */
  no: number;
  level: number;
  title: string;
  /** 줄 번호. 아래 항목까지 포함해 start 부터 end 앞까지 */
  start: number;
  end: number;
}

export interface DartDocument {
  company: string;
  name: string;
  lines: string[];
  sections: Section[];
  /** 압축 파일에 들어 있지만 글로 풀지 못한 파일(PDF, 그림) */
  unread: string[];
}

const TAGS = new Set((
  "DOCUMENT DOCUMENT-HEADER DOCUMENT-NAME FORMULA-VERSION COMPANY-NAME SUMMARY EXTRACTION BODY COVER COVER-TITLE TOC PART TITLE LIBRARY CORRECTION INSERTION FINANCE WARNING " +
  "TABLE-GROUP TABLE COLGROUP COL THEAD TBODY TFOOT TR TH TD TE TU P SPAN PGBRK IMAGE IMG IMG-CAPTION A " +
  "HTML HEAD META LINK STYLE SCRIPT DIV BR HR B I U S STRONG EM FONT CENTER H1 H2 H3 H4 H5 H6 UL OL LI DL DT DD PRE SUP SUB CAPTION INPUT LABEL FORM NOBR"
).split(" "));
const isKnown = (name: string) => TAGS.has(name) || /^SECTION-\d$/.test(name);
/** 화면에 보이지 않는 내용. 금감원이 따로 뽑아 쓰는 값과 HTML 의 머리 부분이다. */
const HIDDEN = new Set(["DOCUMENT-HEADER", "FORMULA-VERSION", "SUMMARY", "HEAD", "STYLE", "SCRIPT"]);
const CONTAINER = /^(PART|SECTION-\d)$/;
const CELL = /^T[HDEU]$/;
/** 앞뒤로 줄이 바뀌는 꼬리표 */
const BLOCK = /^(P|DIV|BR|HR|LI|DT|DD|PRE|H\d|CAPTION|PGBRK|TABLE-GROUP|TITLE|COVER-TITLE|IMAGE|IMG-CAPTION|BODY|COVER|CORRECTION|INSERTION|LIBRARY|PART|SECTION-\d)$/;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", middot: "·", bull: "•", hellip: "…", ndash: "–", mdash: "—", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", times: "×", divide: "÷", deg: "°", plusmn: "±", copy: "©", reg: "®", trade: "™" };

/** &cr; 은 금감원 편집기의 줄바꿈이다. 한 번 더 감싼 &amp;cr; 도 있다. */
function decode(s: string): string {
  if (!s.includes("&")) return s;
  return s
    .replace(/&(?:amp;)*cr;/gi, "\n")
    .replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]+));/gi, (all, hex, dec, name) => {
      if (name) return ENTITIES[name.toLowerCase()] ?? all;
      const code = hex ? parseInt(hex, 16) : Number(dec);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
    });
}

interface Cell { text: string; cols: number; rows: number; head: boolean }

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
const paragraphs = (s: string) => s.split("\n").map(oneLine).filter(Boolean)
  // 글이 제목이나 표로 읽히지 않게 한다.
  .map((l) => l.replace(/^(?=[#|])/, "\\"));

/** 합쳐진 칸의 두 번째부터 적는 표시. 비우면 값이 없는 칸과, 값을 되풀이하면 따로 적힌 금액과 헷갈린다. */
export const MERGED = "〃";

/** 합쳐진 칸을 풀어 표로 만든다. 머리글이 여러 줄이면 '2025년 / 매출액' 처럼 한 줄로 잇는다. */
function tableLines(rows: Cell[][], headRows: number): string[] {
  const all = rows.filter((r) => r.length);
  if (!all.length) return [];
  // 한 칸짜리 상자와 한 줄짜리 표(단위 표시, 서명)는 글로 적는다.
  if (all.every((r) => r.length === 1 && !r[0].head)) return all.flatMap((r) => paragraphs(r[0].text));
  if (all.length === 1) return paragraphs(all[0].map((c) => oneLine(c.text)).filter(Boolean).join(" / "));

  const grid: string[][] = [];
  const first: string[][] = []; // 머리글에는 합쳐진 칸에도 값을 되풀이한다
  all.forEach((row, y) => {
    let x = 0;
    for (const c of row) {
      while (grid[y]?.[x] !== undefined) x++;
      const text = oneLine(c.text);
      for (let dy = 0; dy < Math.min(c.rows, all.length - y); dy++) for (let dx = 0; dx < c.cols; dx++) {
        (grid[y + dy] ??= [])[x + dx] = dy || dx ? (text ? MERGED : "") : text;
        (first[y + dy] ??= [])[x + dx] = text;
      }
      x += c.cols;
    }
    grid[y] ??= [];
    first[y] ??= [];
  });
  const width = Math.max(...grid.map((r) => r.length));

  let heads = headRows;
  if (!heads) while (heads < all.length && all[heads].every((c) => c.head)) heads++;
  // 머리글 표시가 없어도 첫 줄에 세로로 합친 칸과 가로로 합친 칸이 함께 있으면 여러 줄짜리 머리글이다.
  if (!heads && all[0].some((c) => c.rows > 1) && all[0].some((c) => c.cols > 1)) heads = Math.max(...all[0].map((c) => c.rows));
  if (!heads || heads >= all.length) heads = 1;

  const head = Array.from({ length: width }, (_, x) => {
    const names = first.slice(0, heads).map((r) => r[x] ?? "").filter(Boolean);
    return names.filter((n, i) => n !== names[i - 1]).join(" / ");
  });
  const body = grid.slice(heads);
  const used = head.map((h, x) => x).filter((x) => head[x] || body.some((r) => r[x] && r[x] !== MERGED));
  const show = (v: string | undefined) => (v ? cell(v, Infinity) : "");
  const filled = body.filter((r) => r.some((v) => v && v !== MERGED));
  if (!used.length) return [];
  return ["", ...table(used.map((x) => show(head[x])), filled.map((r) => used.map((x) => show(r[x])))).split("\n"), ""];
}

const TOKEN = /<!--[\s\S]*?-->|<[?!][^>]*>|<(\/?)([A-Za-z][A-Za-z0-9-]*)((?:\s+[\w:.-]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>]+))?)*)\s*\/?>/g;

/** 원문 파일 하나를 줄과 목차로 푼다. */
export function parseDocument(xml: string): DartDocument {
  const lines: string[] = [];
  const marks: { level: number; title: string; start: number }[] = [];
  const doc = { company: "", name: "" };
  let depth = 0;          // 지금 속한 부·절의 깊이
  let hidden = "";        // 보이지 않는 묶음의 이름
  let buffer = "";        // 아직 줄로 만들지 않은 글
  let caught: { tag: string; toc: boolean; text: string } | undefined; // 제목, 회사명처럼 따로 모으는 글
  let tables = 0;         // 표 안의 표까지 센 깊이
  let rows: Cell[][] = [];
  let headRows = 0;
  let inHead = false;
  let open: Cell | undefined;

  const push = (text: string) => { if (text || (lines.length && lines.at(-1) !== "")) lines.push(text); };
  const flush = () => { paragraphs(buffer).forEach(push); buffer = ""; };
  const add = (text: string) => {
    if (caught) caught.text += text;
    else if (!tables) buffer += text;
    else if (open) open.text += text;
    else if (text.trim()) buffer += text; // 칸 밖에 적힌 글(표 제목)도 버리지 않는다
  };
  const heading = (title: string, toc: boolean) => {
    if (!title) return;
    flush();
    if (!toc) return push(title);
    const level = Math.max(depth, 1);
    push("");
    marks.push({ level, title, start: lines.length });
    lines.push(`${"#".repeat(Math.min(level + 1, 6))} ${title}`, "");
  };
  const span = (attrs: string, name: string) => {
    const n = Number(attrs.match(new RegExp(`\\s${name}\\s*=\\s*["']?(\\d+)`, "i"))?.[1] ?? 1);
    return Math.min(Math.max(n, 1), 200);
  };

  let at = 0;
  for (const m of xml.matchAll(TOKEN)) {
    const tag = m[2]?.toUpperCase();
    // 모르는 이름이면 본문에 꺾쇠로 적은 글이다('<RTX>'). 속성이 있으면 새로 생긴 꼬리표로 보고 뺀다.
    if (tag && !isKnown(tag) && !m[3].includes("=")) continue;
    if (!hidden) add(decode(xml.slice(at, m.index).replace(/\s+/g, " ")));
    at = m.index + m[0].length;
    if (!tag || !isKnown(tag)) continue;
    const closing = m[1] === "/";
    const attrs = m[3];
    if (hidden) { if (closing && tag === hidden) hidden = ""; continue; }
    if (HIDDEN.has(tag)) { if (!closing && !m[0].endsWith("/>")) hidden = tag; continue; }

    if (tag === "COMPANY-NAME" || tag === "DOCUMENT-NAME" || ((tag === "TITLE" || tag === "COVER-TITLE") && !tables)) {
      if (!closing) caught = { tag, toc: !/\sATOC\s*=\s*["']?N/i.test(attrs), text: "" };
      else if (caught) {
        const { text, toc } = caught;
        caught = undefined;
        if (tag === "COMPANY-NAME") doc.company ||= oneLine(text);
        else if (tag === "DOCUMENT-NAME") doc.name ||= oneLine(text);
        else heading(oneLine(text), toc);
      }
      continue;
    }
    if (caught) { if (tag === "BR") caught.text += " "; continue; }

    if (CONTAINER.test(tag)) { depth = Math.max(0, depth + (closing ? -1 : 1)); }
    if (tag === "TABLE") {
      if (!closing) {
        if (tables++) add(" ");
        else { flush(); rows = []; headRows = 0; inHead = false; open = undefined; }
      } else if (tables && --tables === 0) {
        flush();
        tableLines(rows, headRows).forEach(push);
        rows = []; open = undefined;
      }
      continue;
    }
    if (tables === 1) {
      if (tag === "THEAD") { inHead = !closing; continue; }
      if (tag === "TR") {
        open = undefined;
        if (!closing) { rows.push([]); if (inHead) headRows++; }
        continue;
      }
      if (CELL.test(tag)) {
        if (closing) open = undefined;
        else {
          open = { text: "", cols: span(attrs, "COLSPAN"), rows: span(attrs, "ROWSPAN"), head: tag === "TH" };
          if (!rows.length) rows.push([]);
          rows.at(-1)!.push(open);
        }
        continue;
      }
    } else if (tables > 1 && CELL.test(tag)) { add(" "); continue; }
    if (tag === "IMG" && !closing) add(" [그림] ");
    if (BLOCK.test(tag)) add("\n");
  }
  if (!hidden) add(decode(xml.slice(at).replace(/\s+/g, " ")));
  flush();
  if (tables) tableLines(rows, headRows).forEach(push); // 닫히지 않은 표도 버리지 않는다
  while (lines.at(-1) === "") lines.pop();

  if (lines.length && (marks[0]?.start ?? Infinity) > 0) marks.unshift({ level: 1, title: marks.length ? "앞부분(제목 전)" : doc.name || "본문", start: 0 });
  const sections = marks.map((s, i) => ({ ...s, no: i + 1, end: marks.slice(i + 1).find((n) => n.level <= s.level)?.start ?? lines.length }));
  return { ...doc, lines, sections, unread: [] };
}

/** 인코딩 선언이 실제와 다른 공시가 있어 선언을 믿지 않고 읽어 본다. */
function textOf(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("euc-kr").decode(bytes);
  }
}

const MAX_BYTES = 80_000_000;

/** 줄인 압축 파일에 읽지 못한 파일의 이름을 적어 두는 자리 */
const UNREAD = "_unread.json";

/** 압축 파일에서 글이 든 문서만 꺼낸다. 그림과 PDF 는 이름만 남긴다. */
function textFiles(zip: Uint8Array): { files: Record<string, Uint8Array>; unread: string[] } {
  let total = 0;
  const unread: string[] = [];
  const files = unzipSync(zip, {
    filter: (f) => {
      if (f.name !== UNREAD && !/\.(xml|html?|txt)$/i.test(f.name)) {
        if (!f.name.endsWith("/")) unread.push(f.name);
        return false;
      }
      if ((total += f.originalSize) > MAX_BYTES) throw new Error("[OpenDART] 원문 파일이 너무 커서 이 서버에서는 열지 못합니다. DART 화면에서 확인하세요.");
      return true;
    },
  });
  if (files[UNREAD]) {
    unread.push(...(JSON.parse(strFromU8(files[UNREAD])) as string[]));
    delete files[UNREAD];
  }
  return { files, unread };
}

/** 그림을 뺀 작은 압축 파일로 다시 만든다. 보관해 두고 되풀이해 읽을 때 쓴다. */
export function slimZip(zip: Uint8Array): Uint8Array {
  const { files, unread } = textFiles(zip);
  return zipSync({ ...files, [UNREAD]: strToU8(JSON.stringify(unread)) });
}

/** 압축 파일에 든 문서를 하나로 잇는다. 본문(접수번호.xml)을 앞에 두고 첨부 문서는 한 단계 아래에 둔다. */
export function readZip(zip: Uint8Array, rcept_no: string): DartDocument {
  const { files: found, unread } = textFiles(zip);
  const files = Object.entries(found);
  const rank = (name: string) => (name.split("/").at(-1)!.startsWith(`${rcept_no}.`) ? 0 : 1);
  files.sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b));
  const docs = files.map(([, bytes]) => parseDocument(textOf(bytes))).filter((d) => d.lines.length);
  if (!docs.length) throw new Error("[OpenDART] 원문 파일에 읽을 수 있는 글이 없습니다. DART 화면에서 확인하세요.");

  const whole: DartDocument = { company: docs[0].company, name: docs[0].name, lines: [], sections: [], unread };
  docs.forEach((d, i) => {
    const attached = i > 0;
    if (attached) {
      const title = `첨부: ${d.name || "문서"}`;
      const start = whole.lines.length + 1;
      whole.lines.push("", `## ${title}`, "");
      whole.sections.push({ no: whole.sections.length + 1, level: 1, title, start, end: start + 2 + d.lines.length });
    }
    const base = whole.lines.length;
    const down = attached ? 1 : 0;
    whole.lines.push(...d.lines.map((l) => (down ? l.replace(/^(#{1,5})(?= )/, "$1#") : l)));
    whole.sections.push(...d.sections.map((s, n) => ({ ...s, no: whole.sections.length + 1 + n, level: s.level + down, start: s.start + base, end: s.end + base })));
  });
  return whole;
}

/**
 * 목차를 보고, 찾고, 읽는 동안 같은 원문을 되풀이해 받지 않게 몇 개만 잠시 들고 있는다.
 * 누구에게나 공개된 문서이고, 접수번호가 같으면 내용이 바뀌지 않는다. 인증키는 들고 있지 않는다.
 */
const KEEP = 3;
const kept = new Map<string, DartDocument>();

export async function getDocument(rcept_no: string, apiKey: string): Promise<DartDocument> {
  const had = kept.get(rcept_no);
  if (had) return had;
  // 증권신고서는 받는 데 30초가 넘어 Netlify 에서는 함수가 먼저 끊긴다. 시간 제한이 긴 함수가 받아 두게 한다.
  const zip = onNetlify() ? await fetchThroughStore(rcept_no, apiKey) : await getZip("document", { rcept_no }, apiKey);
  const doc = readZip(zip, rcept_no);
  kept.set(rcept_no, doc);
  if (kept.size > KEEP) kept.delete(kept.keys().next().value!);
  return doc;
}
