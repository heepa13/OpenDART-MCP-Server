import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { cell, dashDate, table } from "@/lib/opendart/render";
import { daysBefore, today } from "@/lib/opendart/reports";
import { pickCompanies, pickNotes, type Picked } from "@/lib/opendart/resolve";
import { FIRST_DAY, priceOn, pricesBetween, weekday, whyMissing, type Price } from "@/lib/stock-price/client";
import { registerQuery } from "../shared";
import { joinParts, ymd } from "./common";

const MAX_STOCKS = 20;
const MAX_STOCKS_PERIOD = 5;
const MAX_DAYS = 366;
const AT_ONCE = 5;

const SOURCE = "출처: 금융위원회_주식시세정보(공공데이터포털). 한국거래소 정규장 종가이고 수정주가가 아니다";
const won = (n: number) => (Number.isFinite(n) ? n.toLocaleString("en-US") : "-");
const signed = (n: number) => (n > 0 ? `+${won(n)}` : won(n));
const dayText = (day: string) => `${dashDate(day)}(${weekday(day)})`;

interface Stock { code: string; name: string }

/** 종목코드는 그대로 쓰고(우선주는 회사 목록에 없다), 이름은 회사 목록에서 종목코드를 찾는다. */
async function pickStocks(input: string, max: number, apiKey: string): Promise<{ stocks: Stock[]; notes: string[] }> {
  const words = [...new Set(input.split(",").map((s) => s.trim()).filter(Boolean))];
  if (words.length > max) throw new Error(`종목은 한 번에 ${max}개까지 넣을 수 있습니다. 지금은 ${words.length}개이니 나눠서 조회하세요.`);
  const codeIn = (w: string) => w.match(/^A?(\d[0-9A-Z]{5})$/i)?.[1].toUpperCase();
  const names = words.filter((w) => !codeIn(w));
  const picked: Picked[] = names.length ? await pickCompanies(names.join(","), max, apiKey) : [];
  const unlisted = picked.filter((p) => !p.stock_code);
  if (unlisted.length) throw new Error(`종목코드가 없는 비상장사라 주가가 없습니다: ${unlisted.map((p) => p.corp_name).join(", ")}. 최근에 상장했다면 종목코드 6자리를 넣으세요.`);
  const stocks = [...words.flatMap((w) => { const code = codeIn(w); return code ? [{ code, name: code }] : []; }), ...picked.map((p) => ({ code: p.stock_code!, name: p.corp_name }))];
  return { stocks: [...new Map(stocks.map((s) => [s.code, s])).values()], notes: pickNotes(picked) };
}

/** 몇 개씩 차례로 조회한다. 하나라도 실패하면 빠진 종목을 모르고 비교하지 않게 모두 멈춘다. */
async function each<T, R>(items: T[], run: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += AT_ONCE) out.push(...await Promise.all(items.slice(i, i + AT_ONCE).map(run)));
  return out;
}

/** 숫자를 그대로 쓰기 전에 확인할 것 */
function warnings(p: Price): string[] {
  const label = `${p.name}(${p.code})`;
  return [
    ...(p.volume === 0 ? [`${label}: 거래량이 0입니다. 거래정지 중인지 확인하세요.`] : []),
    ...(p.close * p.shares !== p.cap ? [`${label}: 종가 × 상장주식수(${won(p.close * p.shares)}원)가 자료의 시가총액과 다릅니다.`] : []),
  ];
}

async function onDay(stocks: Stock[], wanted: string | undefined): Promise<string> {
  const day = wanted ?? today();
  const found = await each(stocks, async (s) => ({ ...s, price: await priceOn(s.code, day) }));
  const have = found.flatMap((f) => (f.price ? [f.price] : []));
  const notes: string[] = [];
  if (wanted) {
    const late = found.filter((f) => f.price?.day !== wanted);
    if (late.length) {
      const why = await whyMissing(wanted);
      const moved = late.flatMap((f) => (f.price ? [`${f.price.name} ${dayText(f.price.day)}`] : []));
      notes.push(`**${dayText(wanted)} 시세가 없습니다.** ${why}.${moved.length ? ` 대신 그 앞의 가장 가까운 거래일 값을 적었습니다: ${moved.join(", ")}.` : ""}`);
    }
  } else if (have.length) {
    notes.push(`기준일을 정하지 않아 올라온 자료 가운데 가장 최근 것을 적었습니다. 자료는 기준일의 다음 영업일 오후 1시 이후에 올라옵니다.`);
  }
  const none = found.filter((f) => !f.price);
  if (none.length) notes.push(`${dashDate(day)}까지 20일 안에 시세가 없는 종목: ${none.map((f) => (f.name === f.code ? f.code : `${f.name}(${f.code})`)).join(", ")}. 종목코드가 맞는지, 그때 상장돼 있었는지 확인하세요.`);
  if (new Set(have.map((p) => p.day)).size > 1) notes.push("종목마다 기준일이 다릅니다. 비교할 때 기준일 칸을 확인하세요.");
  return joinParts([
    `## 국내 주가\n${SOURCE}.`,
    ...notes,
    have.length > 0 && table(
      ["종목", "종목코드", "시장", "기준일", "종가(원)", "전일 대비(원)", "등락률(%)", "상장주식수(주)", "시가총액(원)", "거래량(주)"],
      have.map((p) => [cell(p.name), p.code, cell(p.market), dashDate(p.day), won(p.close), signed(p.change), signed(p.rate), won(p.shares), won(p.cap), won(p.volume)]),
    ),
    ...have.flatMap(warnings),
    have.length > 0 && "시가총액은 그 종목만의 값이라 우선주를 더하거나 자기주식을 빼지 않았습니다.",
  ]);
}

async function overPeriod(stocks: Stock[], from: string, to: string): Promise<string> {
  const sections = await each(stocks, async (s) => {
    const prices = await pricesBetween(s.code, from, to);
    const period = `${dashDate(from)} ~ ${dashDate(to)}`;
    if (!prices.length) return `## ${cell(s.name)} (${s.code})\n${period}에 시세가 없습니다. 종목코드가 맞는지, 그때 상장돼 있었는지, 휴장 기간인지 확인하세요.`;
    const [last, first] = [prices[0], prices.at(-1)!];
    const mean = prices.reduce((sum, p) => sum + p.close, 0) / prices.length;
    return joinParts([
      `## ${cell(last.name)} (${last.code}, ${cell(last.market)})\n${SOURCE}.`,
      `${period} 가운데 거래일 ${prices.length}일(${dashDate(first.day)} ~ ${dashDate(last.day)}). 종가의 산술평균 ${won(Math.round(mean * 100) / 100)}원.`,
      last.day !== to && `${dayText(to)} 시세가 없습니다. ${await whyMissing(to)}.`,
      new Set(prices.map((p) => p.shares)).size > 1 && "**기간 안에 상장주식수가 바뀌었습니다.** 액면분할, 병합, 무상증자가 있었다면 앞뒤 종가와 평균을 그대로 비교할 수 없습니다.",
      table(["기준일", "종가(원)", "등락률(%)", "상장주식수(주)", "시가총액(원)", "거래량(주)"], prices.map((p) => [dashDate(p.day), won(p.close), signed(p.rate), won(p.shares), won(p.cap), won(p.volume)])),
    ]);
  });
  return sections.join("\n\n");
}

const day = (what: string) => z.string().regex(/^\d{4}-?\d{2}-?\d{2}$/, "2026-01-31 처럼 적어 주세요").optional().describe(what);

function checked(v: string): string {
  const d = ymd(v);
  // 2026-02-30 은 3월로 넘어가고 2026-13-01 은 날짜가 되지 않는다.
  if (Number.isNaN(Date.parse(dashDate(d))) || daysBefore(d, 0) !== d) throw new Error(`${v} 은(는) 없는 날짜입니다.`);
  if (d < FIRST_DAY) throw new Error(`${dashDate(d)} 시세는 이 자료에 없습니다. 2020-01-02 거래분부터 있습니다.`);
  if (d > today()) throw new Error(`${dashDate(d)} 은(는) 아직 오지 않은 날입니다. 오늘은 ${dashDate(today())} 입니다.`);
  return d;
}

export function registerStockPrice(server: McpServer) {
  registerQuery(server, "opendart_stock_price", {
    title: "국내 주가와 시가총액",
    description:
      "국내 상장 종목(유가증권, 코스닥, 코넥스)의 기준일 종가, 시가총액, 상장주식수를 조회한다. 비교회사(Peer)의 PER, PBR 을 계산할 때 순이익은 opendart_financial_statements 로, 시가총액은 이 도구로 본다. " +
      "from 을 넣으면 기간의 날짜별 종가와 산술평균을 준다. 실시간이 아니라 다음 영업일 오후 1시 이후에 올라오는 자료이고, 2020-01-02부터 있다",
    input: {
      company: z.string().min(1).describe(`회사 이름이나 종목코드 6자리(005930). 우선주는 종목코드로 넣는다. 쉼표로 ${MAX_STOCKS}개까지, 기간을 보면 ${MAX_STOCKS_PERIOD}개까지`),
      date: day("기준일(2026-01-31). 거래가 없는 날이면 그 앞의 가장 가까운 거래일 값을 그렇다고 밝혀 준다. 비우면 가장 최근"),
      from: day("날짜별로 볼 때 시작일. date 까지(비우면 오늘까지) 1년 안"),
    },
    paged: true,
    keyless: true,
  }, async ({ company, date, from }, apiKey) => {
    const to = date && checked(date);
    const start = from && checked(from);
    const end = to || today();
    if (start && start > end) throw new Error("from 이 date 보다 늦습니다.");
    if (start && daysBefore(end, MAX_DAYS) > start) throw new Error("기간은 한 번에 1년까지 볼 수 있습니다. 나눠서 조회하세요.");
    const { stocks, notes } = await pickStocks(company, start ? MAX_STOCKS_PERIOD : MAX_STOCKS, apiKey);
    return joinParts([...notes, start ? await overPeriod(stocks, start, end) : await onDay(stocks, to || undefined)]);
  });
}
