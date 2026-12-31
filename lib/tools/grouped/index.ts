import type { McpServer } from "@modelcontextprotocol/server";
import { BASIC, countAll, DETAIL } from "@/lib/clinical-trials/client";
import { portalKey, type Dataset } from "@/lib/data-go-kr/client";
import { apiKeySource, getJson, resolveApiKey } from "@/lib/opendart/client";
import { listAsOf } from "@/lib/opendart/corp";
import { formatApiError } from "@/lib/opendart/errors";
import { dashDate } from "@/lib/opendart/render";
import { today } from "@/lib/opendart/reports";
import { spec } from "@/lib/opendart/spec";
import { priceOn } from "@/lib/stock-price/client";
import { newVersionNote } from "@/lib/version";
import { version } from "@/package.json";
import { registerXbrlTaxonomy } from "../financial";
import { toolInput } from "../shared";
import { registerSearchCompany } from "../workflows";
import { registerClinicalTrials } from "./clinical-trials";
import { registerCompany } from "./company";
import { registerDocument } from "./document";
import { registerEvents } from "./events";
import { registerReportItems } from "./items";
import { registerStatements } from "./statements";
import { registerStockPrice } from "./stock-price";

/**
 * 연결할 때 AI 에게 한 번 보내는 사용 안내. 도구를 찾는 단서이기도 해서 앞부분에 무엇을 조회하는 서버인지 적는다.
 * 예전 Claude Code 는 2,048자에서 자르므로 그보다 짧게 쓴다.
 */
export const INSTRUCTIONS = `한국 금융감독원 전자공시(DART, OpenDART)를 조회하는 서버다. 한국 회사의 공시, 재무제표, 사업보고서 내용(주주, 임원, 직원, 보수, 배당, 감사의견, 감사보수), 유상증자·전환사채·합병 같은 주요사항, 지분공시, 증권신고서를 물으면 이 서버의 도구를 쓴다.

쓰는 법
- company 에 회사 이름이나 종목코드를 바로 넣는다. 회사가 하나로 정해지지 않으면 조회하지 않고 후보를 준다. 후보 가운데 맞는 회사가 분명하지 않으면 사용자에게 묻는다.
- 연도를 말하지 않은 질문이면 year 와 report 를 비운다. 가장 최근에 낸 보고서를 본다. 한 해 전체의 수치(연간 매출, 배당, 보수, 감사보수)를 물을 때만 report 를 사업보고서로 정한다.
- year 는 보고서 이름에 적힌 해다. '2025년 사업보고서' 는 2025이고, 제출한 해가 아니므로 1을 빼지 않는다.
- 여러 항목이나 여러 회사는 한 번에 넣는다. 결과가 나뉘어 오면 part 로 이어 보고, 앞부분만 보고 합계나 건수를 말하지 않는다.
- 항목 조회로 나오지 않는 본문(공모가 산정, 비교회사 선정 사유, 사업의 내용, 위험요소, 주석)은 opendart_search_disclosure 로 접수번호를 찾아 opendart_read_document 로 읽는다.
- 국내 종목의 종가, 시가총액, 상장주식수는 opendart_stock_price 로 본다. 답에 기준일과 출처를 적는다.
- 신약 회사의 국내 임상시험 승인, 단계, 진행 상태는 opendart_clinical_trials 로 본다.

답할 때 지킬 것
- 어느 보고서의 값인지와 연결·별도를 밝히고, 결과에 있는 DART 원문 주소를 붙인다.
- 분기·반기 손익은 3개월과 누적이 다르다. 현금흐름표와 자본변동표는 누적이다.
- 외화로 공시하는 회사가 있다. 표 머리의 통화를 확인하고, 환산한 값으로 말하지 않는다.
- '발행할 주식의 총수' 는 정관상 한도다. 실제 발행주식수는 '발행주식의 총수' 다.
- 감사보수의 단위는 자료에 없다. 원문에서 확인하라고 한다.
- 자료가 없다고 나오면 없는 사실로 단정하지 말고, 함께 나온 까닭을 전한다.`;

const SOURCES = { url: "서버 주소의 opendart_key", header: "요청 머리글(x-api-key 또는 authorization)", env: "서버 환경변수 OPENDART_API_KEY" };

/** 인증키가 실제로 되는지 삼성전자 기업개황을 한 번 조회해 본다. */
async function keyStatus(): Promise<string> {
  const source = apiKeySource();
  if (!source) return "없음. 아래 방법으로 넣어야 조회할 수 있습니다.";
  try {
    await getJson("company", { corp_code: "00126380" }, resolveApiKey());
    return `정상 (${SOURCES[source]})`;
  } catch (e) {
    return `조회 실패 (${SOURCES[source]}): ${formatApiError(e)}`;
  }
}

/** 주가 조회 인증키가 실제로 되는지 삼성전자의 최근 시세를 한 번 조회해 본다. */
async function stockStatus(): Promise<string> {
  if (!portalKey()) return "없음. 주가를 조회하려면 서버 환경변수 DATA_GO_KR_KEY 에 공공데이터포털 인증키를 넣고 다시 배포합니다.";
  try {
    const last = await priceOn("005930", today());
    return last ? `정상. 올라온 자료 가운데 가장 최근 기준일 ${dashDate(last.day)}` : "연결됐지만 최근 시세가 없습니다.";
  } catch (e) {
    return `조회 실패: ${formatApiError(e)}`;
  }
}

/** 임상시험 자료 두 가지는 활용신청이 따로라 하나씩 확인한다. */
async function trialStatus(dataset: Dataset): Promise<string> {
  if (!portalKey()) return "인증키 없음(주가와 같은 키를 씁니다)";
  try {
    return `정상. 모두 ${(await countAll(dataset)).toLocaleString("en-US")}건`;
  } catch (e) {
    return `조회 실패: ${formatApiError(e)}`;
  }
}

function registerStatus(server: McpServer) {
  server.registerTool("opendart_status", {
    title: "연결 상태",
    description: "인증키가 작동하는지, 서버 버전과 새 버전이 있는지, 자료 기준일을 확인한다. 인증키 오류가 나거나 연결 방법을 물을 때 쓴다",
    inputSchema: toolInput({}),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  }, async () => {
    const [key, stock, detail, basic, note] = await Promise.all([keyStatus(), stockStatus(), trialStatus(DETAIL), trialStatus(BASIC), newVersionNote()]);
    const text = `## 연결 상태
- 인증키: ${key}
- 주가 조회 인증키: ${stock}
- ${DETAIL.label}: ${detail}
- ${BASIC.label}: ${basic}
- 서버 버전: ${version}${note ? `. ${note}` : ""}
- 회사 목록 기준일 ${listAsOf()}, 금감원 명세 기준일 ${spec.asOf}

인증키를 넣는 방법(발급: https://opendart.fss.or.kr)
- 커넥터를 추가할 때 요청 머리글 x-api-key 에 키를 넣거나, authorization 에 'Bearer 키' 를 넣습니다. 주소에 키가 남지 않아 이 방법을 권합니다.
- 서버 주소 끝에 ?opendart_key=키 를 붙입니다.

예전 도구 83개를 그대로 쓰려면 서버 주소에 tools=all 을 붙입니다(예: /api/mcp?tools=all).`;
    return { content: [{ type: "text" as const, text }] };
  });
}

/** 기본으로 보여 주는 도구 13개 */
export function registerTools(server: McpServer) {
  registerSearchCompany(server, {
    title: "회사 찾기",
    description: "이름이 분명하지 않은 회사를 찾는다. 다른 도구의 company 에 이름을 바로 넣을 수 있으므로 꼭 먼저 부를 필요는 없다. 옛 이름(두산중공업), 줄임말(삼전), 초성(ㅅㅅㅈㅈ), 영문 이름, 종목코드로 찾는다",
    footer: newVersionNote,
  });
  registerCompany(server);
  registerStatements(server);
  registerReportItems(server);
  registerEvents(server);
  registerDocument(server);
  registerStockPrice(server);
  registerClinicalTrials(server);
  registerXbrlTaxonomy(server, true);
  registerStatus(server);
}
