# OpenDART MCP Server

한국 금융감독원 [OpenDART API](https://opendart.fss.or.kr/)를 Claude에서 바로 사용할 수 있는 MCP(Model Context Protocol) 서버입니다.

API를 발급받아 Claude 커스텀 커넥터로 바로 연결할 수 있습니다.

## Features

- **도구 13개로 OpenDART API 83개, 국내 주가, 국내 임상시험 조회**: 금감원이 JSON으로 제공하는 API를 모두 조회하고, 공시 원문을 목차와 낱말로 찾아 읽습니다. XBRL 원본 파일은 아직 지원하지 않습니다.
- **회사 이름을 바로 입력**: 고유번호를 먼저 찾지 않아도 됩니다. 회사 12만여 곳을 이름, 옛 이름, 줄임말, 초성, 영문 이름, 종목코드로 찾습니다. 회사 목록은 매주 갱신합니다.
- **최신 보고서 조회**: 연도를 비우면 그 회사가 가장 최근에 낸 보고서를 조회합니다. 3월이나 6월에 결산하는 회사도 같습니다.
- **여러 회사와 여러 항목을 한 번에**: 회사마다 한 줄로 비교하고, 주주·배당·감사인 같은 항목을 함께 조회합니다.
- **금감원 명세와 같은 이름**: 표의 칸 이름을 금감원 개발가이드에서 그대로 가져오고, 명세와 다르면 시험에서 걸립니다.
- **Vercel 배포**: ngrok/터널링 없이 커스텀 커넥터로 바로 연결 가능합니다.
- **마크다운 출력**: Claude에서 깔끔하게 렌더링되는 테이블 형태로 출력합니다.

## Quick Start

### 1. OpenDART API 키 발급

[OpenDART](https://opendart.fss.or.kr/)에서 회원가입 후 API 인증키를 발급받으세요.

### 2. Claude에 연결

1. [claude.ai](https://claude.ai) 접속
2. 사용자 지정 > 커넥터 > 사용자 지정 커넥터 추가
3. URL 입력: `https://your-project.vercel.app/api/mcp`
4. 인증 방식에서 **API key**를 고르고 발급받은 키를 넣습니다. 키를 보낼 머리글(Send as)은 `x-api-key`로 정합니다.
5. 추가를 누르면 바로 사용할 수 있습니다.

**API key**를 고를 수 없는 화면이면 요청 머리글(Request headers)에 `x-api-key`를 추가하거나, 주소 끝에 키를 붙입니다: `https://your-project.vercel.app/api/mcp?opendart_key=YOUR_API_KEY`

Claude Code에서는 다음 명령으로 연결합니다.

```bash
claude mcp add --transport http opendart https://your-project.vercel.app/api/mcp --header "x-api-key: YOUR_API_KEY"
```

### 3. 국내 주가와 임상시험 조회(선택)

주가는 금감원 자료가 아니라 공공데이터포털의 [금융위원회_주식시세정보](https://www.data.go.kr/data/15094808/openapi.do)에서 가져옵니다. 활용신청으로 받은 인증키를 서버를 띄운 곳(Netlify, Vercel)의 환경변수 `DATA_GO_KR_KEY`에 넣고 다시 배포하면 됩니다. 키를 저장소에 올리거나 대화에 적지 마세요.

서버 주소를 아는 사람은 이 키의 하루 조회 건수를 함께 쓰게 되므로 주소를 공개하지 않는 편이 좋습니다. 자료는 2020년 1월 2일 거래분부터 있고, 기준일의 다음 영업일 오후 1시 이후에 올라오며, 수정주가가 아닙니다.

국내 임상시험은 같은 인증키로 식약처의 [의약품 임상시험 계획 상세정보](https://www.data.go.kr/data/15090589/openapi.do)와 [의약품 임상시험 정보](https://www.data.go.kr/data/15056835/openapi.do)를 봅니다. 활용신청은 자료마다 따로 해야 합니다. 키가 이미 서버에 있으면 신청만 더 하면 되고 다시 배포하지 않아도 됩니다. 식약처 자료에는 국내에서 승인된 시험이나 변경승인이 빠진 것도 있으니 회사 공시와 함께 보세요.

### 4. 고친 내용 받기

포크해서 쓰는 경우 원본에서 고친 내용이 저절로 반영되지 않습니다. GitHub의 내 포크 화면에서 **Sync fork**를 누르면 Vercel이 새로 배포합니다. 회사 목록도 이때 함께 갱신됩니다.

새 버전이 나오면 회사 찾기와 연결 상태의 결과에 알림이 나옵니다. 서버가 하루에 한 번 GitHub에서 버전 번호를 읽어 비교하며, 보내는 정보는 없습니다.

## Tools

| Tool | 하는 일 |
|------|------|
| `opendart_financial_statements` | 재무제표 조회. 회사 하나는 주요 계정이나 모든 계정, 여러 회사는 한 표로 비교 |
| `opendart_financial_ratios` | 수익성, 안정성, 성장성, 활동성 지표 비교 |
| `opendart_report_items` | 사업·반기·분기보고서의 세부 항목 28가지 조회 |
| `opendart_major_events` | 주요사항보고서 36가지와 지분공시 2가지 조회. 지분공시는 금감원이 최근 2년쯤의 보고만 제공 |
| `opendart_securities_registration` | 증권신고서 6가지 조회 |
| `opendart_search_disclosure` | 공시 검색. 제출인(외부감사 공시는 감사인)과 정정 여부 표시 |
| `opendart_get_company_info` | 기업 개황(대표자, 주소, 결산월)과 어떤 보고서를 내는 회사인지 확인 |
| `opendart_search_company` | 이름이 분명하지 않은 회사 찾기 |
| `opendart_xbrl_taxonomy` | XBRL 표준 계정 목록 조회 |
| `opendart_read_document` | 공시 원문을 목차와 낱말로 찾아 읽기 |
| `opendart_stock_price` | 국내 종목의 기준일 종가, 시가총액, 상장주식수. 아래 인증키가 따로 필요 |
| `opendart_clinical_trials` | 식약처가 승인한 국내 임상시험의 단계, 진행 상태, 대상질환, 시험대상자 수. 아래 인증키가 따로 필요 |
| `opendart_status` | 인증키와 서버 버전 확인 |

### 정기보고서 세부 항목

| 분류 | 항목 |
|------|------|
| 주주 | 최대주주, 최대주주 변동, 소액주주 |
| 임원·직원 | 임원, 직원, 사외이사 |
| 보수 | 이사·감사 개인별, 상위 5인, 전체, 유형별, 주주총회 승인금액, 미등기임원 |
| 주식 | 주식의 총수, 증자·감자, 자기주식, 배당 |
| 감사 | 감사인과 감사의견, 감사용역(보수, 시간), 비감사용역 |
| 투자·자금 | 타법인 출자, 공모자금 사용, 사모자금 사용 |
| 채무증권 | 발행실적, 기업어음, 단기사채, 회사채, 신종자본증권, 조건부자본증권 |

### 주요사항보고서와 지분공시

| 분류 | 종류 |
|------|------|
| 자본 | 유상증자, 무상증자, 유무상증자, 감자 |
| 합병·분할 | 합병, 분할, 분할합병, 주식의 포괄적 교환·이전 |
| 양수도 | 영업, 유형자산, 타법인 주식, 주권 관련 사채권의 양수와 양도, 기타 자산양수도와 풋백옵션 |
| 자기주식 | 취득, 처분, 신탁계약 체결, 신탁계약 해지 |
| 사채 | 전환사채, 신주인수권부사채, 교환사채, 상각형 조건부자본증권 |
| 해외 상장 | 상장 결정, 상장, 상장폐지 결정, 상장폐지 |
| 부실·분쟁 | 부도, 영업정지, 회생절차, 해산, 채권은행 관리절차 개시와 중단, 소송 |
| 지분공시 | 5% 대량보유, 임원·주요주주 소유 |

### 증권신고서

지분증권, 채무증권, 증권예탁증권, 합병, 주식의 포괄적 교환·이전, 분할

### 예전 도구 83개를 쓰려면

2.0에서 도구 83개를 10개로 묶었습니다. 예전 도구 이름을 적어 둔 설정이 있으면 주소에 `tools=all`을 붙여 그대로 쓸 수 있습니다: `https://your-project.vercel.app/api/mcp?tools=all`

## Usage Examples

Claude에서 다음과 같이 사용하세요:

- "삼성전자 3분기 누적 매출과 영업이익을 알려줘"
- "NAVER, 카카오, 엔씨소프트의 최근 실적을 비교해줘"
- "현대자동차의 감사인, 감사보수, 감사시간을 알려줘"
- "HLB가 발행한 전환사채의 전환가액과 만기를 찾아줘"
- "야놀자가 낸 감사보고서를 찾아줘"

## Tech Stack

- **Runtime**: Next.js 16 + TypeScript
- **MCP**: mcp-handler 2 + @modelcontextprotocol/server (2026-07-28 규격과 이전 규격 모두 연결)
- **Deploy**: Vercel (Streamable HTTP, Seoul region 권장)
- **자료**: `data/dart-spec.json`(금감원 명세), `data/corp-codes.json`(회사 목록), `data/account-order.json`(재무제표 계정 순서)

## Development

```bash
npm install
npm test                    # 금감원에 묻지 않는 시험
npm run test:live           # 금감원에 실제로 묻는 시험 (OPENDART_API_KEY 필요)
npm run update-spec         # 금감원 개발가이드가 바뀌면 명세 갱신
npm run update-corp-codes   # 회사 목록 갱신 (OPENDART_API_KEY 필요)
npm run update-accounts     # 재무제표 계정 순서 갱신 (OPENDART_API_KEY 필요)
```

도구의 주소와 칸 이름은 `data/dart-spec.json`에서 가져옵니다. 코드에 항목 이름을 따로 적지 않습니다.

금감원은 짧은 시간에 조회가 몰리면 접속을 끊습니다. 서버는 요청 하나에서 동시에 4건, 모두 150건까지만 조회합니다.

## License

MIT
