import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { getJson, isNoData } from "@/lib/opendart/client";
import { someOrThrow, tryEach } from "@/lib/opendart/parallel";
import { cell, dashDate, table, viewerUrl, type Row } from "@/lib/opendart/render";
import { pickCompanies, pickNotes, type Picked } from "@/lib/opendart/resolve";
import { getApi } from "@/lib/opendart/spec";
import { EVENTS, renderEvents } from "../major-events";
import { REGISTRATIONS, renderRegistration } from "../securities-reg";
import { HOLDINGS, holdings } from "../shareholding";
import { registerQuery } from "../shared";
import { checkAmount, company, joinParts, periodInputs, span } from "./common";

type Span = { bgn_de: string; end_de: string };
interface Kind {
  key: string;
  name: string;
  /** 기간 안에 없으면 undefined */
  read: (corp_code: string, period: Span, detailed: number, apiKey: string) => Promise<string | undefined>;
}

const KINDS: Kind[] = [
  ...EVENTS.map(({ key, api }): Kind => ({
    key,
    name: getApi(api).name,
    read: async (corp_code, period, detailed, apiKey) => {
      const data = await getJson(api, { corp_code, ...period }, apiKey);
      return isNoData(data) ? undefined : renderEvents(api, data.list ?? [], detailed);
    },
  })),
  ...HOLDINGS.map(({ key, api }): Kind => ({
    key,
    name: getApi(api).name,
    // 금감원이 최근 것만 주므로 없다고 하지 않고 받은 범위를 알린다.
    read: async (corp_code, period, _, apiKey) => {
      const { text, reason } = await holdings(api, corp_code, period, apiKey);
      return text ?? reason;
    },
  })),
];

const FORMS = REGISTRATIONS.map(({ key, api }): Kind => ({
  key,
  name: `증권신고서(${getApi(api).name})`,
  read: async (corp_code, period, detailed, apiKey) => {
    const data = await getJson(api, { corp_code, ...period }, apiKey);
    return isNoData(data) ? undefined : renderRegistration(api, `증권신고서 - ${getApi(api).name}`, (data.group ?? []) as never, detailed);
  },
}));

/** 회사와 종류를 모두 짝지어 묻고, 없는 것은 한 줄로 모은다. */
async function readKinds(picked: Picked[], kinds: Kind[], period: Span, apiKey: string): Promise<string> {
  checkAmount(picked.length, kinds.length, "종류");
  const jobs = kinds.flatMap((kind) => picked.map((corp) => ({ kind, corp })));
  // 많이 물으면 종류마다 최근 두 건만 펼친다.
  const outcomes = someOrThrow(await tryEach(jobs, ({ kind, corp }) => kind.read(corp.corp_code, period, jobs.length > 3 ? 2 : 5, apiKey)));
  const label = ({ kind, corp }: (typeof jobs)[number]) => kind.name + (picked.length > 1 ? `(${corp.corp_name})` : "");
  const missing = outcomes.filter((o) => !o.result && !o.failed);
  const failed = outcomes.filter((o) => o.failed);
  return joinParts([
    ...pickNotes(picked),
    ...outcomes.map((o) => o.result),
    missing.length > 0 && `이 기간에 없는 공시: ${missing.map((o) => label(o.item)).join(", ")}\n기간(${dashDate(period.bgn_de)} ~ ${dashDate(period.end_de)})은 최초 접수일 기준입니다. 기간 안에 정정공시만 냈다면 나오지 않으니 from 을 앞당겨 보세요.`,
    failed.length > 0 && `조회하지 못한 것: ${failed.map((o) => label(o.item)).join(", ")}. ${failed[0].failed}`,
  ]);
}

const norm = (s: string) => s.replace(/[\s·,ㆍ()]/g, "");
const ETC = "기타자산양수도와풋백옵션";
/** 공시 목록의 보고서 이름 → 자세히 볼 때 쓰는 종류 */
const KEY_BY_REPORT = new Map([...EVENTS.map((e) => [norm(getApi(e.api).name), e.key] as const), ["중요한자산양수도결정기타", ETC], ["풋백옵션등계약체결결정", ETC]]);

/**
 * 낸 주요사항보고서 목록. 어느 종류로 자세히 볼 수 있는지 함께 적는다.
 * 오늘까지 볼 때는 정정할 때마다 되풀이되지 않게 마지막 것만 받는다(final). 지난 기간을 볼 때 그렇게 하면
 * 기간 안에 내고 기간 뒤에 정정한 공시가 빠지므로 모두 받는다.
 */
async function overview(picked: Picked[], period: Span, final: boolean, apiKey: string): Promise<string> {
  const lists = await Promise.all(picked.map((p) => getJson("list", { corp_code: p.corp_code, ...period, pblntf_ty: "B", last_reprt_at: final ? "Y" : undefined, page_count: "100" }, apiKey)));
  const rows = lists.flatMap((d) => d.list ?? []).sort((a, b) => String(b.rcept_no).localeCompare(String(a.rcept_no)));
  const cut = picked.filter((_, i) => Number(lists[i].total_page) > 1).map((p) => p.corp_name);
  const many = picked.length > 1;
  const keyOf = (r: Row) => KEY_BY_REPORT.get(norm(String(r.report_nm).match(/주요사항보고서\((.+)\)\s*$/)?.[1] ?? "")) ?? "-";
  if (!rows.length) return joinParts([...pickNotes(picked), `${picked.map((p) => p.corp_name).join(", ")}: 이 기간에 낸 주요사항보고서가 없습니다.`]);
  return joinParts([
    ...pickNotes(picked),
    `## 주요사항보고서 목록\n${picked.map((p) => p.corp_name).join(", ")}, ${rows.length}건(${final ? "정정했으면 마지막 것만" : "정정한 것도 모두"}). events 칸의 이름을 events 에 넣어 조회하면 자세한 내용이 나옵니다. '-' 는 금감원이 항목별 자료를 주지 않아 원문으로만 볼 수 있습니다. 원문 주소는 ${viewerUrl("")} 뒤에 접수번호를 붙입니다.\n\n${table(
      ["접수일", ...(many ? ["회사"] : []), "보고서명", "events", "접수번호"],
      rows.map((r) => [dashDate(r.rcept_dt), ...(many ? [cell(r.corp_name)] : []), cell(r.report_nm), keyOf(r), cell(r.rcept_no)]),
    )}`,
    cut.length > 0 && `${cut.join(", ")}: 100건이 넘어 최근 것만 보여 줍니다. 기간을 좁혀 조회하세요.`,
  ]);
}

export function registerEvents(server: McpServer) {
  registerQuery(server, "opendart_major_events", {
    title: "주요사항·지분 공시",
    description: "주요사항보고서(유상증자, 감자, 합병, 분할, 자산·주식 양수도, 자기주식, 전환사채, 부도, 영업정지, 회생절차, 소송 등)와 지분공시(5% 대량보유, 임원·주요주주 소유)의 내용을 조회한다. events 를 비우면 낸 주요사항보고서 목록이 나온다",
    input: {
      company,
      events: z.array(z.enum(KINDS.map((k) => k.key) as [string, ...string[]])).optional().describe("볼 종류. 비우면 목록만"),
      ...periodInputs,
    },
    paged: true,
    keyless: true,
  }, async ({ company, events, from, to }, apiKey) => {
    const picked = await pickCompanies(company, 10, apiKey);
    const kinds = KINDS.filter((k) => events?.includes(k.key));
    return kinds.length ? readKinds(picked, kinds, span({ from, to }), apiKey) : overview(picked, span({ from, to }), !to, apiKey);
  });

  registerQuery(server, "opendart_securities_registration", {
    title: "증권신고서",
    description: "공모로 증권을 발행하거나 합병·분할할 때 낸 증권신고서에서 모집가액, 인수인, 자금의 사용목적, 매출인 등을 조회한다. 사모와 소액공모는 신고서를 내지 않는다",
    input: {
      company,
      types: z.array(z.enum(FORMS.map((k) => k.key) as [string, ...string[]])).optional().describe("비우면 모두"),
      ...periodInputs,
    },
    paged: true,
    keyless: true,
  }, async ({ company, types, from, to }, apiKey) => {
    const picked = await pickCompanies(company, 6, apiKey);
    return readKinds(picked, types?.length ? FORMS.filter((k) => types.includes(k.key)) : FORMS, span({ from, to }), apiKey);
  });
}
