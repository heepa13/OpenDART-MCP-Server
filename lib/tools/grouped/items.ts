import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { someOrThrow, tryEach } from "@/lib/opendart/parallel";
import { cell, fieldTable } from "@/lib/opendart/render";
import { filingName, isQuarter, monthOf, otherPeriodNote, otherQuarter, planReports, skippedNote, whyMissing, type Filing, type Found, type Plan } from "@/lib/opendart/reports";
import { pickCompanies, pickNotes, type Picked } from "@/lib/opendart/resolve";
import type { Field } from "@/lib/opendart/spec";
import { fetchPeriodic, hasFigures, isReported, PERIODIC, periodicFields, periodicName, periodicSource, type PeriodicData, type PeriodicTool } from "../disclosure";
import { registerQuery } from "../shared";
import { checkAmount, company, joinParts, reportInputs } from "./common";

interface Item {
  tool: PeriodicTool;
  corp: Picked;
  found?: Found<PeriodicData>;
  /** 줄은 있는데 값이 모두 '-' 인 보고서 */
  blank: Filing[];
  failed?: string;
}

/** 한 회사의 여러 항목을 정해 둔 보고서에서 차례로 찾는다. */
async function readItems(corp: Picked, plan: Plan, tools: PeriodicTool[], apiKey: string): Promise<Item[]> {
  const items: Item[] = tools.map((tool) => ({ tool, corp, blank: [] }));
  const skip = (tool: PeriodicTool, f: Filing) => Boolean(tool.noQuarter) && isQuarter(f.code) && plan.tries.length > 1;

  for (const [round, filing] of plan.tries.entries()) {
    const left = items.filter((i) => !i.found && !i.failed && !skip(i.tool, filing));
    if (!left.length) continue;
    const read = (code: string, some = left) => tryEach(some, ({ tool }) => fetchPeriodic(tool.api, { corp_code: corp.corp_code, bsns_year: filing.year, reprt_code: code }, apiKey));
    const monthIn = (d?: PeriodicData) => d && monthOf(d.info.stlm_dt);
    let got = await read(filing.code);
    // 한 항목도 그 달의 자료가 아니면 분기 코드가 거꾸로 매겨진 회사일 수 있다. 한 항목만 물어보고 맞으면 모두 다시 묻는다.
    if (isQuarter(filing.code) && filing.month && got.every((o) => !o.failed && monthIn(o.result) !== filing.month)) {
      const { code } = otherQuarter(filing);
      const [probe] = await read(code, left.slice(0, 1));
      if (monthIn(probe.result) === filing.month) got = left.length > 1 ? await read(code) : [probe];
    }
    for (const { item, result, failed } of got) {
      if (failed) item.failed = failed;
      else if (result && isReported(item.tool, result)) {
        const before = plan.tries.slice(0, round);
        const note = [
          skippedNote(before.filter((f) => !skip(item.tool, f))),
          before.some((f) => skip(item.tool, f)) && "분기보고서에는 보통 적지 않는 항목이라 이 보고서에서 찾았습니다.",
          otherPeriodNote(filing, monthIn(result)),
        ].filter(Boolean).join(" ");
        // 금감원이 다른 보고서를 돌려주었으면 실제로 받은 것의 연월을 적는다.
        item.found = { data: result, filing: { ...filing, month: filing.month && (monthIn(result) ?? filing.month) }, note };
      } else if (result) item.blank.push(filing);
    }
  }
  return items;
}

/** 여러 회사를 한 표에 담을 때 앞에 붙이는 칸. 결과를 나눠 봐도 줄마다 어느 회사의 언제 것인지 알 수 있다. */
const WHOSE: Field[] = [["__company", "회사"], ["__asof", "기준일"]];

export function registerReportItems(server: McpServer) {
  registerQuery(server, "opendart_report_items", {
    title: "정기보고서 항목",
    description: "사업·반기·분기보고서의 세부 항목을 조회한다. 주주, 임직원, 보수, 배당, 감사인과 감사보수, 타법인 출자, 채무증권 등 28가지. 여러 항목과 여러 회사를 한 번에 넣을 수 있다",
    input: {
      company,
      items: z.array(z.enum(PERIODIC.map((t) => t.key) as [string, ...string[]])).min(1).describe("볼 항목. 감사보수와 감사시간은 감사용역, 감사인과 핵심감사사항은 감사의견, 발행주식수와 자기주식 수는 주식총수에 있다"),
      ...reportInputs,
    },
    paged: true,
    keyless: true,
  }, async ({ company, items: keys, year, report }, apiKey) => {
    const tools = PERIODIC.filter((t) => keys.includes(t.key));
    const picked = await pickCompanies(company, 20, apiKey);
    checkAmount(picked.length, tools.length, "항목");
    const plans = new Map(await Promise.all(picked.map(async (p) => [p.corp_code, await planReports(p.corp_code, { year, report }, apiKey)] as const)));
    const items = (await Promise.all(picked.map((p) => readItems(p, plans.get(p.corp_code)!, tools, apiKey)))).flat();
    someOrThrow(items.map((item) => ({ item, failed: item.failed })));

    const many = picked.length > 1;
    const sections = tools.flatMap((tool) => {
      const own = items.flatMap((i) => (i.tool === tool && i.found ? [{ corp: i.corp, ...i.found }] : []));
      // 새 임원 보수 서식은 칸이 달라 표를 나눈다.
      return [...Map.groupBy(own, (o) => o.data.endpoint)].map(([endpoint, group]) => [
        `## ${periodicName(tool)}`,
        ...group.flatMap((o) => [periodicSource(o.data.info, filingName(o.filing)), ...(o.note ? [o.note] : [])]),
        "",
        ...group.filter((o) => !hasFigures(o.data)).map((o) => `${many ? `${o.corp.corp_name}: ` : ""}값이 모두 '-' 입니다. 이 항목에서는 보통 해당하는 잔액이나 발행, 변동이 없다는 뜻입니다.\n`),
        ...(group.some((o) => hasFigures(o.data)) ? [fieldTable(
          group.filter((o) => hasFigures(o.data)).flatMap((o) => o.data.rows.map((r) => ({ ...r, [WHOSE[0][0]]: o.corp.corp_name, [WHOSE[1][0]]: cell(o.data.info.stlm_dt) }))),
          [...(many ? WHOSE : []), ...periodicFields(endpoint)],
        )] : []),
        ...(tool.note ? ["", `> ${tool.note}`] : []),
      ].join("\n").trimEnd());
    });

    const names = (list: Item[]) => list.map((i) => periodicName(i.tool) + (many ? `(${i.corp.corp_name})` : "")).join(", ");
    const missing = items.filter((i) => !i.found && !i.failed && !i.blank.length);
    const blank = items.filter((i) => !i.found && !i.failed && i.blank.length);
    const failed = items.filter((i) => i.failed);
    // 한 항목도 받지 못한 회사는 보고서 자체가 없을 수 있어 까닭을 찾아본다.
    const nothing = picked.filter((p) => items.every((i) => i.corp !== p || missing.includes(i)));
    const reasons = await Promise.all(nothing.map(async (p) => `${p.corp_name}: ${await whyMissing(p.corp_code, plans.get(p.corp_code)!, apiKey)}`));
    return joinParts([
      ...pickNotes(picked),
      ...sections,
      missing.length > 0 && `자료 없음: ${names(missing)}`,
      blank.length > 0 && `값이 비어 있음: ${names(blank)}\n${[...new Set(blank.flatMap((i) => i.blank.map(filingName)))].join(", ")}에 '-' 로만 적혀 있습니다. 해당 사항이 없다는 뜻일 수 있으니 원문에서 확인하세요.`,
      ...reasons,
      failed.length > 0 && `조회하지 못한 것: ${names(failed)}. ${failed[0].failed}`,
    ]);
  });
}
