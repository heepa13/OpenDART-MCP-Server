import { getJson } from "./client";
import { OpenDartNetworkError } from "./errors";
import { dashDate, reportName } from "./render";

export const REPORTS = { 사업보고서: "11011", 반기보고서: "11012", "1분기보고서": "11013", "3분기보고서": "11014" } as const;
export type ReportName = keyof typeof REPORTS;
const Q1 = REPORTS["1분기보고서"], HALF = REPORTS.반기보고서, Q3 = REPORTS["3분기보고서"], ANNUAL = REPORTS.사업보고서;

export interface Filing {
  year: string;
  code: string;
  /** 기준 연월을 달 수로 센 값(연*12+월). 연도와 보고서를 사용자가 정해 목록을 찾지 않았으면 없다. */
  month?: number;
  /** 접수일 */
  filed?: string;
}

export interface Plan {
  /** 사용자가 정한 것. '2027년 정기보고서', '1분기보고서' 처럼 없다고 알릴 때 쓴다. */
  wanted: string;
  /** 차례로 찾아볼 보고서. 앞의 것에 자료가 없으면 다음 것을 본다. */
  tries: Filing[];
  /** 접수번호가 어느 연월 보고서인지 */
  receipts: Map<string, number>;
  newest?: Filing;
  /** 낸 정기보고서 목록을 찾아보았는지 */
  looked: boolean;
}

/** '2026년 3분기보고서 (2026.09)'. 결산월이 회사마다 달라 기준 연월을 함께 적는다. */
export const filingName = (f: Filing) => reportName(f.year, f.code) + (f.month ? ` (${monthText(f.month)})` : "");

/** '2026.01.01 ~ 2026.09.30', '2026-09-30' 처럼 적힌 글에서 마지막 연월을 달 수로 센다. */
export function monthOf(text: unknown): number | undefined {
  const last = [...String(text ?? "").matchAll(/(\d{4})[.-](\d{2})/g)].at(-1);
  return last && Number(last[1]) * 12 + Number(last[2]);
}
const monthText = (n: number) => `${Math.floor((n - 1) / 12)}.${String(((n - 1) % 12) + 1).padStart(2, "0")}`;

const ymdOf = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, "");
/** 한국 시각의 오늘. 서버는 세계 표준시로 돈다. */
export const today = () => ymdOf(new Date(Date.now() + 9 * 3_600_000));
export const daysBefore = (ymd: string, days: number) => ymdOf(new Date(Date.parse(dashDate(ymd)) - days * 86_400_000));

export const isQuarter = (code: string) => code === Q1 || code === Q3;

/** 분기보고서가 1분기인지 3분기인지. 결산월이 회사마다 달라 앞뒤 사업보고서와의 간격으로 가린다. */
function quarterCode(month: number, annuals: number[]): string {
  const before = Math.max(...annuals.filter((m) => m < month));
  if (Number.isFinite(before)) return (month - before - 1) % 12 < 3 ? Q1 : Q3;
  const after = Math.min(...annuals.filter((m) => m > month));
  if (Number.isFinite(after)) return after - month <= 3 ? Q3 : Q1;
  return month % 12 >= 1 && month % 12 <= 6 ? Q1 : Q3; // 신규 상장사처럼 사업보고서가 아직 없으면 12월 결산으로 본다
}

/**
 * 낸 정기보고서를 최근 것부터 늘어놓는다.
 * 금감원의 사업연도(bsns_year)는 보고서 이름에 적힌 연도와 같다. 3월 결산 회사의 '사업보고서 (2026.03)' 은 2026이다.
 * (2026-12-29에 12월 결산이 아닌 73개 회사의 접수번호로 확인)
 */
async function filedReports(corp_code: string, apiKey: string): Promise<{ filed: Filing[]; receipts: Map<string, number>; cut: boolean }> {
  const data = await getJson("list", { corp_code, bgn_de: "20150101", end_de: today(), pblntf_ty: "A", page_count: "100" }, apiKey);
  const reports = (data.list ?? []).flatMap((r) => {
    const m = String(r.report_nm).match(/(사업|반기|분기)보고서 \((\d{4})\.(\d{2})\)/);
    return m ? [{ kind: m[1], year: m[2], month: Number(m[2]) * 12 + Number(m[3]), filed: String(r.rcept_dt), rcept_no: String(r.rcept_no) }] : [];
  });
  const annuals = reports.filter((r) => r.kind === "사업").map((r) => r.month);
  const codeOf = (r: { kind: string; month: number }) => (r.kind === "사업" ? ANNUAL : r.kind === "반기" ? HALF : quarterCode(r.month, annuals));
  // 정정본이 있으면 같은 보고서가 되풀이된다. 목록이 최신순이라 뒤에 오는 원본의 접수일이 남는다.
  const once = new Map(reports.map((r) => [`${r.kind}${r.month}`, { year: r.year, code: codeOf(r), month: r.month, filed: r.filed }]));
  return {
    filed: [...once.values()].sort((a, b) => b.month - a.month),
    receipts: new Map(reports.map((r) => [r.rcept_no, r.month])),
    cut: Number(data.total_page) > 1,
  };
}

/**
 * 어느 보고서를 볼지 정한다. 비운 것은 낸 보고서 가운데서 고른다.
 * 연도와 보고서를 모두 정했어도 목록을 본다. 한 해에 두 번 결산하는 회사는 그것만으로 하나가 정해지지 않기 때문이다.
 * look 이 false 면 목록을 보지 않는다(회사가 아주 많을 때).
 */
export async function planReports(corp_code: string, want: { year?: number; report?: ReportName }, apiKey: string, look = true): Promise<Plan> {
  const year = want.year && String(want.year);
  const code = want.report && REPORTS[want.report];
  const wanted = [year && `${year}년`, want.report ?? "정기보고서"].filter(Boolean).join(" ");
  const asked = year && code ? [{ year, code }] : [];
  if (asked.length && !look) return { wanted, tries: asked, receipts: new Map(), looked: false };

  const list = await filedReports(corp_code, apiKey).catch((e) => {
    // 무엇을 볼지 이미 정해져 있으면 목록을 못 받아도 조회할 수 있다.
    if (asked.length && e instanceof OpenDartNetworkError) return undefined;
    throw e;
  });
  if (!list) return { wanted, tries: asked, receipts: new Map(), looked: false };
  const { filed, receipts, cut } = list;
  let tries: Filing[];
  if (code) {
    tries = filed.filter((f) => f.code === code && (!year || f.year === year)).slice(0, 1);
    if (!tries.length) tries = asked;
  } else {
    const own = year ? filed.filter((f) => f.year === year) : filed;
    const annual = own.find((f) => f.code === ANNUAL);
    const half = own.find((f) => f.code === HALF && (!annual || f.month! > annual.month!));
    // 분기보고서에는 적지 않는 항목이 많아 반기보고서, 사업보고서로 거슬러 본다. 1분기보고서는 3분기보고서와 적는 범위가 같아 건너뛴다.
    tries = [...new Set(year && annual ? [annual] : [own[0], half, annual])].flatMap((f) => (f ? [f] : []));
    // 정정이 아주 많은 회사는 최근 100건만 받아 예전 해가 빠진다. 없다고 하지 말고 그 해 사업보고서를 바로 묻는다.
    if (year && !tries.length && cut) tries = [{ year, code: ANNUAL }];
  }
  return { wanted, tries, receipts, newest: filed[0], looked: true };
}

export interface Found<T> {
  data: T;
  filing: Filing;
  /** 앞 보고서로 넘어갔거나 금감원이 다른 보고서를 돌려주었으면 그 설명 */
  note: string;
}

export const skippedNote = (skipped: Filing[]) => (skipped.length ? `${skipped.map(filingName).join(", ")}에는 값이 없어 이 보고서에서 찾았습니다.` : "");
/** 한 해에 두 번 이상 결산하는 리츠는 금감원이 그 가운데 하나만 준다. */
export const otherPeriodNote = (filing: Filing, got?: number) =>
  filing.month && got && got !== filing.month ? `금감원이 돌려준 자료는 ${monthText(got)} 기준이라, 찾던 ${monthText(filing.month)} 기준 보고서와 다릅니다. 원문을 확인하세요.` : "";
/** 결산월을 바꾼 회사는 금감원이 1분기와 3분기를 예전 결산월로 매겨 둔 경우가 있다. */
export const otherQuarter = (f: Filing): Filing => ({ ...f, code: f.code === Q1 ? Q3 : Q1 });

/**
 * 회사마다 정해 둔 보고서를 차례로 찾아본다. 같은 보고서를 볼 회사는 한 번에 묻는다.
 * read 는 자료가 있는 회사만 담아 돌려주고, monthIn 은 받은 자료가 어느 연월 보고서인지 알려 준다.
 */
export async function readReports<T>(
  plans: Map<string, Plan>,
  read: (corpCodes: string[], year: string, code: string) => Promise<Map<string, T>>,
  monthIn: (data: T, plan: Plan) => number | undefined,
): Promise<Map<string, Found<T>>> {
  const found = new Map<string, Found<T>>();
  const most = Math.max(0, ...[...plans.values()].map((p) => p.tries.length));
  for (let round = 0; round < most; round++) {
    const waiting = [...plans].filter(([corp, plan]) => !found.has(corp) && plan.tries[round]);
    const groups = [...Map.groupBy(waiting, ([, plan]) => `${plan.tries[round].year} ${plan.tries[round].code}`).values()];
    await Promise.all(groups.map(async (members) => {
      const { year, code } = members[0][1].tries[round];
      const got = await read(members.map(([corp]) => corp), year, code);
      await Promise.all(members.map(async ([corp, plan]) => {
        const filing = plan.tries[round];
        let data = got.get(corp);
        const month = () => (data === undefined ? undefined : monthIn(data, plan));
        if (isQuarter(code) && filing.month && (data === undefined || (month() && month() !== filing.month))) {
          const other = (await read([corp], year, otherQuarter(filing).code)).get(corp);
          if (other !== undefined && monthIn(other, plan) === filing.month) data = other;
        }
        if (data === undefined) return;
        const note = [skippedNote(plan.tries.slice(0, round)), otherPeriodNote(filing, month())].filter(Boolean).join(" ");
        // 금감원이 다른 보고서를 돌려주었으면 실제로 받은 것의 연월을 적는다.
        found.set(corp, { data, filing: { ...filing, month: filing.month && (month() ?? filing.month) }, note });
      }));
    }));
  }
  return found;
}

/** 자료가 없는 까닭과 다음에 할 일 */
export async function whyMissing(corp_code: string, plan: Plan, apiKey: string): Promise<string> {
  let newest = plan.newest;
  if (!plan.looked) {
    try {
      newest = (await filedReports(corp_code, apiKey)).filed[0];
    } catch (e) {
      // 까닭을 찾다가 끊긴 것 때문에 다른 회사의 자료까지 버리지 않는다.
      if (e instanceof OpenDartNetworkError) return `${plan.tries.map(filingName).join(", ")} 자료가 없습니다. 어떤 보고서를 냈는지는 통신 문제로 확인하지 못했습니다.`;
      throw e;
    }
  }
  if (!newest) return "2015년 이후 낸 정기보고서(사업·반기·분기보고서)가 없습니다. 감사보고서만 내는 회사라면 opendart_search_disclosure 에서 type 을 외부감사로 찾으세요.";
  const asked = plan.tries.length ? `${plan.tries.map(filingName).join(", ")}에 자료가 없습니다.` : `${plan.wanted}를 낸 기록이 없습니다.`;
  return `${asked} 가장 최근에 낸 정기보고서: ${filingName(newest)}, ${dashDate(newest.filed)} 접수.`;
}
