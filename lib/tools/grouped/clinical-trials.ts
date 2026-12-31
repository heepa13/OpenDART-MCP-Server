import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { all, BASIC, dayOf, DETAIL, mergeTrials, plain, serialOf, spellings, wider } from "@/lib/clinical-trials/client";
import type { Dataset } from "@/lib/data-go-kr/client";
import { formatApiError } from "@/lib/opendart/errors";
import { cell, dashDate, isBlank, table, type Row } from "@/lib/opendart/render";
import { daysBefore, today } from "@/lib/opendart/reports";
import { registerQuery } from "../shared";
import { joinParts, ymd } from "./common";

const MAX_NAMES = 5;
const MAX_SERIALS = 5;
/** 상세정보는 한 건이 길어 더 적게 받는다. */
const MAX_DETAIL = 500;
const MAX_BASIC = 1_000;
const AT_ONCE = 6;
const FIRST_DAY = "19900101";

const LIMITS =
  "식약처가 공개한 승인 목록이라 해외에서만 하는 시험이나 아직 승인되지 않은 신청은 없습니다. 국내에서 승인된 시험도 이 자료에 빠져 있거나 변경승인이 반영되지 않은 것이 있어(2026-12-31 공시와 대조해 확인) 전체 목록으로 쓰지 말고 회사 공시와 함께 보세요. " +
  "자료의 '진행 상태'는 식약처에 보고된 상태이고 시험 결과가 아닙니다.";

/** 상세정보에서 보여 줄 칸. 이름은 포털 명세와 한국임상시험참여포털의 이름을 따른다. */
const FIELDS: [string, string][] = [
  ["CLNC_TEST_TITLE", "임상시험 제목"], ["CLNC_TEST_ENG_TITLE", "영문 제목"], ["CLNC_TEST_SN", "임상시험정보일련번호"],
  ["CLST_APRV_DT", "승인일"], ["HIST_REG_DT", "최근 변경일"], ["STATUS", "진행 상태"],
  ["CLINIC_STEP_NM", "임상시험 단계"], ["CLINIC_TYPE_CD_NM", "임상시험 종류"],
  ["PRDT_NM", "제품명(코드명)"], ["GNRL_CD_NM", "성분명(코드명)"], ["SHAPE_CD", "제형"],
  ["ORGN_DEV_BSSH_NM", "원개발사"], ["ORGN_DEV_NATN_CD_NM", "원개발사 국가"], ["DMINT_DIVS_CD_NM", "국내/국외개발"], ["CLNC_TEST_DTL_CD_NM", "상세구분(다국가)"], ["ADDR", "임상시험 소재지"],
  ["TRGT_DISS_CD_NM", "대상질환 분류"], ["TRGT_DISS_DTL_CD_NM", "대상질환 상세분류"], ["TRGT_DISS_DTL_ETC", "대상질환 상세분류(기타)"], ["TRGT_DISS_NM", "대상질환명"],
  ["IVSGT_PURPS", "시험 목적"], ["CLST_PRPOS_CD_NM", "시험 목적 구분"],
  ["TESTEE_CNT_INFO", "시험대상자 수"], ["CLINICAL_PERIOD", "임상시험 기간"],
  ["RNDM_ASSG_CD_NM", "배정 방식"], ["BLND_CD_NM", "눈가림"], ["ARBTR_GRP_NUM", "중재군 수"],
  ["FRST_INDV_TRGT_IVSGT_YN", "최초 사람대상 연구 여부"], ["DMST_PRMSN_YN", "국내 허가 여부"],
  ["COMP_DRUG_YN", "활성대조약 여부"], ["CPDR_YN", "대조약 여부"], ["COMP_DRUG_NM", "대조약 제품명"], ["PLCB_YN", "위약 여부"],
  ["DOSAGE_TERM_TS", "투여 기간"], ["CLST_MTH_INFO", "투여 방법"],
  ["PRIM_EVL_VAR", "1차 유효성 평가변수"], ["SCND_EVL_VAR", "2차 유효성 평가변수"],
  ["CLST_BGNG_DT", "최초 시험대상자 선정일"], ["LAST_TRGTER_SLCTN_DT", "최종 시험대상자 선정일"], ["CLST_END_DT", "최종 시험대상자 관찰 종료일"],
  ["TEST_COMPLETION_DT", "실제 시험 완료일"], ["RESULT_REPORT_SUBMIT_DT", "결과보고서 제출일"],
];

/** 날짜로 읽히면 2026-01-31 로, 아니면 온 그대로 */
const dayText = (v: unknown) => dashDate(dayOf(v)) || cell(v);
const value = (r: Row, key: string) => (/_DT$/.test(key) ? dayText(r[key]) : cell(r[key]));

const names = (what: string, input?: string) => {
  const list = [...new Set((input ?? "").split(",").map((s) => s.trim()).filter(Boolean))];
  if (list.length > MAX_NAMES) throw new Error(`${what} 은(는) 한 번에 ${MAX_NAMES}개까지 넣을 수 있습니다.`);
  return list;
};

/** 자료에 '(주)'가 앞에 붙기도 뒤에 붙기도 하고 없기도 해서 떼고 찾는다. */
const bare = (name: string) => name.replace(/\(주\)|㈜|주식회사/g, "").trim() || name;

const inPeriod = (day: string, from?: string, to?: string) => (!from && !to) || (day !== "" && day >= (from ?? FIRST_DAY) && day <= (to ?? today()));
const newestFirst = (key: string) => (a: Row, b: Row) => dayOf(b[key]).localeCompare(dayOf(a[key]));

interface Ask { company?: string; product?: string; title?: string; from?: string; to?: string }

const conditions = ({ company, product, title, from, to }: Ask) => [
  company && `원개발사 '${company}'`, product && `제품명이나 성분명 '${product}'`, title && `제목이나 대상질환 '${title}'`,
  (from || to) && `승인일 ${from ? dashDate(from) : "처음"} ~ ${dashDate(to ?? today())}`,
].filter(Boolean).join(", ");

/** 덧붙인 표기 가운데 받지 못한 것이 있으면 알린다. */
const MISSED = "띄어쓰기나 대소문자가 다른 표기 가운데 일부는 걸리는 것이 너무 많거나 응답이 없어 확인하지 못했습니다. 빠진 시험이 있을 수 있습니다.";

const nothing = (ask: Ask, missed = false) => joinParts([
  `## 국내 임상시험 0건\n조건에 맞는 임상시험이 자료에 없습니다(${conditions(ask)}). 임상시험이 없다는 뜻이 아닙니다. 이름이 자료에 다르게 적혔는지, 그 이름의 회사나 제품이 아예 없는지, 시험이 자료에서 빠졌는지는 이 결과로 가릴 수 없으니 없다고 단정하지 말고 다시 찾으세요.`,
  "- 띄어쓰기, 하이픈, 대소문자, (주) 표시가 다른 흔한 표기는 함께 찾았습니다.",
  missed && `- ${MISSED}`,
  "- 원개발사 칸은 회사가 적은 대로라 영문 이름이거나 기술을 처음 개발한 다른 회사일 수 있습니다. 한글 이름과 영문 이름을 쉼표로 함께 넣거나, 제품의 코드명이나 성분명으로 찾으세요.",
  "- 상장회사라면 opendart_search_disclosure 로 임상시험계획 승인 공시를 찾아 확인하세요.",
  `- ${LIMITS}`,
]);

/** 다른 표기로 차례로 찾는다. 한꺼번에 몰리면 포털이 막는다. */
async function widen(dataset: Dataset, asks: Record<string, string>[]): Promise<{ rows: Row[]; missed: boolean }> {
  const got: (Row[] | undefined)[] = [];
  for (let i = 0; i < asks.length; i += AT_ONCE) got.push(...(await Promise.all(asks.slice(i, i + AT_ONCE).map((p) => wider(dataset, p)))));
  return { rows: got.flatMap((r) => r ?? []), missed: got.includes(undefined) };
}

/** 원개발사, 제품명, 성분명, 승인일로 찾는다. */
async function byDetail(ask: Ask): Promise<string> {
  const { from, to } = ask;
  const period: Record<string, string> = from || to
    ? { clst_aprv_start_dt: `${dashDate(from ?? FIRST_DAY)} 00:00:00`, clst_aprv_end_dt: `${dashDate(to ?? today())} 00:00:00` }
    : {};
  const companies = names("company", ask.company).map(bare);
  const products = names("product", ask.product);
  const byCompany: Record<string, string>[] = companies.length ? companies.map((orgn_dev_bssh_nm) => ({ orgn_dev_bssh_nm })) : [{}];
  const byProduct: Record<string, string>[] = products.length ? products.flatMap((p) => ["prdt_nm", "gnrl_cd_nm"].map((key) => ({ [key]: p }))) : [{}];
  const rows: Row[] = [];
  for (const c of byCompany) rows.push(...(await Promise.all(byProduct.map((p) => all(DETAIL, { ...period, ...c, ...p }, MAX_DETAIL)))).flat());

  // 회사가 있으면 회사 이름의 다른 표기로, 없으면 제품의 다른 표기로 더 찾고 나머지 조건은 받은 뒤에 거른다.
  const more: Record<string, string>[] = companies.length
    ? [...new Set(companies.flatMap(spellings))].map((orgn_dev_bssh_nm) => ({ orgn_dev_bssh_nm }))
    : [...new Set(products.flatMap(spellings))].flatMap((p) => ["prdt_nm", "gnrl_cd_nm"].map((key) => ({ [key]: p })));
  // 회사와 제품을 함께 적었으면 적은 회사 이름에서도 제품의 다른 표기를 찾는다.
  if (companies.length && products.length) more.push(...companies.map((orgn_dev_bssh_nm) => ({ orgn_dev_bssh_nm })));
  const has = (r: Row, keys: string[], wanted: string[]) => !wanted.length || wanted.some((w) => plain(w) && keys.some((k) => plain(r[k]).includes(plain(w))));
  const { rows: extra, missed } = await widen(DETAIL, more.map((p) => ({ ...period, ...p })));
  rows.push(...extra.filter((r) => has(r, ["ORGN_DEV_BSSH_NM"], companies) && has(r, ["PRDT_NM", "GNRL_CD_NM"], products)));

  const words = names("title", ask.title).map(plain);
  const trials = mergeTrials(rows)
    .filter((r) => inPeriod(dayOf(r.CLST_APRV_DT), from, to))
    .filter((r) => !words.length || words.some((w) => ["CLNC_TEST_TITLE", "CLNC_TEST_ENG_TITLE", "TRGT_DISS_NM", "TRGT_DISS_CD_NM", "TRGT_DISS_DTL_CD_NM", "TRGT_DISS_DTL_ETC"].some((k) => plain(r[k]).includes(w))))
    .sort(newestFirst("CLST_APRV_DT"));
  if (!trials.length) return nothing(ask, missed);
  const disease = (r: Row) => (isBlank(r.TRGT_DISS_NM) ? [r.TRGT_DISS_CD_NM, r.TRGT_DISS_DTL_CD_NM].filter((v) => !isBlank(v)).join(", ") : r.TRGT_DISS_NM);
  return joinParts([
    `## 국내 임상시험 ${trials.length}건\n출처: ${DETAIL.name}(공공데이터포털), 조회일 ${dashDate(today())}. 조건: ${conditions(ask)}. 승인일이 최근인 것부터 적었습니다.`,
    table(
      ["승인일", "단계", "진행 상태", "임상시험 제목", "제품명(코드명)", "성분명(코드명)", "대상질환", "원개발사", "시험대상자 수", "일련번호"],
      trials.map((r) => [dayText(r.CLST_APRV_DT), ...["CLINIC_STEP_NM", "STATUS", "CLNC_TEST_TITLE", "PRDT_NM", "GNRL_CD_NM"].map((k) => cell(r[k], 300)), cell(disease(r), 200), cell(r.ORGN_DEV_BSSH_NM, 200), cell(r.TESTEE_CNT_INFO), serialOf(r) || "-"]),
    ),
    `${LIMITS} 원개발사는 임상시험을 신청한 회사와 다를 수 있습니다. 신청자, 평가변수, 시험대상자 선정일과 완료일은 serial 에 일련번호를 넣어 봅니다.`,
    missed && MISSED,
  ]);
}

/** 시험 제목의 낱말로 찾는다. 신청자가 나온다. */
async function byTitle(ask: Ask): Promise<string> {
  const titles = names("title", ask.title);
  const rows = (await Promise.all(titles.map((clinic_exam_title) => all(BASIC, { clinic_exam_title }, MAX_BASIC)))).flat();
  // 제목은 문장이라 코드명(GI-102)처럼 영문이 든 낱말만 다른 표기로 더 찾는다.
  const { rows: extra, missed } = await widen(BASIC, [...new Set(titles.filter((t) => /[a-z]/i.test(t)).flatMap(spellings))].map((clinic_exam_title) => ({ clinic_exam_title })));
  rows.push(...extra.filter((r) => titles.some((t) => plain(t) && plain(r.CLINIC_EXAM_TITLE).includes(plain(t)))));
  const trials = mergeTrials(rows).filter((r) => inPeriod(dayOf(r.APPROVAL_TIME), ask.from, ask.to)).sort(newestFirst("APPROVAL_TIME"));
  if (!trials.length) return nothing(ask, missed);
  return joinParts([
    `## 국내 임상시험 ${trials.length}건\n출처: ${BASIC.name}(공공데이터포털), 조회일 ${dashDate(today())}. 시험 제목에 '${ask.title}' 이(가) 든 것이고, 승인일이 최근인 것부터 적었습니다.`,
    table(
      ["승인일", "단계", "신청자", "시험 제목", "제품명", "일련번호"],
      trials.map((r) => [dayText(r.APPROVAL_TIME), cell(r.CLINIC_STEP_NAME), cell(r.APPLY_ENTP_NAME, 200), cell(r.CLINIC_EXAM_TITLE, 300), cell(r.GOODS_NAME, 200), serialOf(r) || "-"]),
    ),
    `${LIMITS} 신청자는 개발사가 아니라 임상시험수탁기관(CRO)일 수 있습니다. 원개발사, 대상질환, 진행 상태는 serial 에 일련번호를 넣어 봅니다.`,
    missed && MISSED,
  ]);
}

/** 일련번호 하나를 두 자료에서 모두 찾아 세워 보여 준다. 한쪽만 되면 되는 쪽을 주고 안 된 까닭을 적는다. */
async function bySerial(serial: string): Promise<string> {
  const [detail, basic] = await Promise.allSettled([DETAIL, BASIC].map((d) => all(d, { clnc_test_sn: serial }, MAX_DETAIL)));
  if (detail.status === "rejected" && basic.status === "rejected") throw detail.reason;
  const pick = (r: PromiseSettledResult<Row[]>) => (r.status === "fulfilled" ? mergeTrials(r.value.filter((v) => serialOf(v) === serial))[0] : undefined);
  const [d, b] = [pick(detail), pick(basic)];
  const failed = [detail, basic].flatMap((r) => (r.status === "rejected" ? [`일부 칸은 받지 못했습니다. ${formatApiError(r.reason)}`] : []));
  if (!d && !b) return joinParts([`## 임상시험 ${serial}\n이 일련번호의 임상시험이 자료에 없습니다. 번호를 확인하세요.`, ...failed]);
  const lines: string[][] = [
    ...(b ? [["신청자", cell(b.APPLY_ENTP_NAME)], ["실시기관", cell(b.LAB_NAME)]] : []),
    ...(d ? FIELDS.map(([key, label]) => [label, value(d, key)])
      : [["임상시험 제목", cell(b!.CLINIC_EXAM_TITLE)], ["승인일", dayText(b!.APPROVAL_TIME)], ["임상시험 단계", cell(b!.CLINIC_STEP_NAME)], ["제품명(코드명)", cell(b!.GOODS_NAME)]]),
  ].filter(([, v]) => v !== "-");
  return joinParts([
    `## 임상시험 ${serial}\n출처: ${[d && DETAIL.name, b && BASIC.name].filter(Boolean).join(", ")}(공공데이터포털), 조회일 ${dashDate(today())}.`,
    table(["항목", "내용"], lines),
    ...failed,
    LIMITS,
  ]);
}

function checked(v: string): string {
  const d = ymd(v);
  // 2026-02-30 은 3월로 넘어가고 2026-13-01 은 날짜가 되지 않는다.
  if (Number.isNaN(Date.parse(dashDate(d))) || daysBefore(d, 0) !== d) throw new Error(`${v} 은(는) 없는 날짜입니다.`);
  return d;
}

const day = (what: string) => z.string().regex(/^\d{4}-?\d{2}-?\d{2}$/, "2026-01-31 처럼 적어 주세요").optional().describe(what);
const word = (what: string) => z.string().min(1).optional().describe(what);

export function registerClinicalTrials(server: McpServer) {
  registerQuery(server, "opendart_clinical_trials", {
    title: "국내 임상시험 승인 현황",
    description:
      "식약처가 승인한 국내 의약품 임상시험을 원개발사, 제품·성분(코드명), 시험 제목이나 질환, 승인일로 찾는다. 단계, 진행 상태, 대상질환, 시험대상자 수가 나온다. " +
      "신약 회사의 파이프라인이나 경쟁 약물을 확인할 때 쓴다. 해외에서만 하는 시험은 없고 국내 승인 시험도 빠진 것이 있어, 0건이어도 임상이 없다고 말하지 않는다. serial 을 넣으면 신청자, 평가변수, 완료일까지 한 건을 자세히 본다",
    input: {
      company: word(`원개발사 이름의 일부. 한글과 영문 이름을 쉼표로 함께 넣는다(알테오젠,Alteogen). ${MAX_NAMES}개까지`),
      product: word(`제품명, 성분명 또는 코드명(ALT-L9). 쉼표로 ${MAX_NAMES}개까지`),
      title: word("시험 제목이나 대상질환의 낱말(비소세포폐암). 이것만 넣으면 제목에서만 찾고 신청자를 보여 준다"),
      from: day("승인일의 시작(2026-01-31)"),
      to: day("승인일의 끝. 비우면 오늘"),
      serial: z.string().regex(/^\s*\d+(\s*,\s*\d+)*\s*$/, "숫자만 적어 주세요").optional().describe(`임상시험정보일련번호(202500500). 쉼표로 ${MAX_SERIALS}건까지. 다른 조건과 함께 넣지 않는다`),
    },
    paged: true,
    keyless: true,
  }, async ({ serial, from, to, ...words }) => {
    const ask: Ask = { ...words, from: from && checked(from), to: to && checked(to) };
    const given = Object.values(ask).some(Boolean);
    if (serial) {
      if (given) throw new Error("serial 은 다른 조건과 함께 넣을 수 없습니다. 하나만 남기세요.");
      const serials = [...new Set(serial.split(",").map((s) => s.trim()))];
      if (serials.length > MAX_SERIALS) throw new Error(`serial 은 한 번에 ${MAX_SERIALS}건까지 넣을 수 있습니다.`);
      return (await Promise.all(serials.map(bySerial))).join("\n\n");
    }
    if (!given) throw new Error("company, product, title, from, serial 가운데 하나는 넣어야 합니다.");
    if (ask.from && ask.from > (ask.to ?? today())) throw new Error("from 이 to(비우면 오늘)보다 늦습니다.");
    return ask.title && !ask.company && !ask.product ? byTitle(ask) : byDetail(ask);
  });
}
