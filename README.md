# OpenDART MCP Server

한국 금융감독원 [OpenDART API](https://opendart.fss.or.kr/)를 Claude에서 바로 사용할 수 있는 MCP(Model Context Protocol) 서버입니다.

API를 발급받아 Claude 커스텀 커넥터로 바로 연결할 수 있습니다.

## Features

- **OpenDART API 82개 지원**: 금감원이 JSON으로 제공하는 API를 모두 조회합니다. 파일로만 제공되는 공시 원문과 XBRL 원본은 아직 지원하지 않습니다.
- **금감원 명세와 같은 이름**: 표의 칸 이름을 금감원 개발가이드에서 그대로 가져오고, 명세와 다르면 시험에서 걸립니다.
- **Vercel 배포**: ngrok/터널링 없이 커스텀 커넥터로 바로 연결 가능합니다.
- **URL 기반 API 키**: 커넥터 URL에 키를 포함하여 설정 없이 즉시 사용 가능합니다.
- **마크다운 출력**: Claude에서 깔끔하게 렌더링되는 테이블 형태로 출력합니다.
- **회사 찾기**: 회사 12만여 곳을 이름, 옛 이름, 줄임말, 초성, 영문 이름, 종목코드로 찾습니다. 회사 목록은 매주 갱신합니다.

## Quick Start

### 1. OpenDART API 키 발급

[OpenDART](https://opendart.fss.or.kr/)에서 회원가입 후 API 인증키를 발급받으세요.

### 2. Claude에 연결

1. [claude.ai](https://claude.ai) 접속
2. 사용자 지정 > 커넥터 > 사용자 지정 커넥터 추가
3. URL 입력: `https://your-project.vercel.app/api/mcp?opendart_key=YOUR_API_KEY`
4. 연결 완료! 별도 설정 없이 바로 사용 가능

### 3. 고친 내용 받기

포크해서 쓰는 경우 원본에서 고친 내용이 저절로 반영되지 않습니다. GitHub의 내 포크 화면에서 **Sync fork**를 누르면 Vercel이 새로 배포합니다. 회사 목록도 이때 함께 갱신됩니다.

## Tools

### Config (2개)

| Tool | 설명 |
|------|------|
| `set_api_key` | API 키 전달 방법 안내(키는 저장하지 않음. URL `?opendart_key=` 또는 도구별 `api_key` 사용) |
| `get_api_key_status` | API 키 설정 여부 확인 |

### 회사 검색 & 정보 (3개)

| Tool | 설명 |
|------|------|
| `opendart_search_company` | 이름, 옛 이름, 종목코드로 회사를 찾아 고유번호(corp_code)와 상장 여부 확인 |
| `opendart_get_company_info` | 기업 개황 (대표이사, 주소, 업종 등) |
| `opendart_search_disclosure` | 공시 검색 (기간, 유형). 제출인(외부감사 공시는 감사인)과 정정 여부 표시 |

### 재무 정보 (6개)

| Tool | 설명 |
|------|------|
| `opendart_single_financial_accounts` | 단일회사 주요계정 (매출, 영업이익, 자산 등) |
| `opendart_multi_financial_accounts` | 다중회사 주요계정 비교 (최대 100개) |
| `opendart_full_financial_statement` | 전체 재무제표. 분기 손익은 3개월과 누적을 나눠 표시 |
| `opendart_single_financial_index` | 단일회사 재무지표 (수익성, 안정성, 성장성) |
| `opendart_multi_financial_index` | 다중회사 재무지표 비교 |
| `opendart_xbrl_taxonomy` | XBRL 표준 계정과목 분류 |

### 정기보고서 세부 항목 (28개)

| Category | Tools | 설명 |
|----------|-------|------|
| 주주 | 3 | 최대주주, 최대주주 변동, 소액주주 현황 |
| 임원/직원 | 3 | 임원 현황, 직원 현황, 사외이사 |
| 보수 | 6 | 개인별, 상위 5인, 전체, 유형별, 미등기임원, 주주총회 승인금액 |
| 주식 | 4 | 주식의 총수, 증자/감자 현황, 자기주식, 배당 |
| 감사 | 3 | 감사의견, 회계감사 계약, 비감사 서비스 |
| 채무증권 | 6 | 발행실적, 기업어음, 단기사채, 회사채, 신종자본증권, 조건부자본증권 |
| 투자/자금 | 3 | 타법인 출자, 공모자금, 사모자금 사용내역 |

### 주주 보유 보고 (2개)

| Tool | 설명 |
|------|------|
| `opendart_major_stockholding` | 대량보유 상황보고 (5% 이상) |
| `opendart_executive_stockholding` | 임원/주요주주 보유 보고 |

### 주요사항보고서 (36개)

| Category | Tools | 설명 |
|----------|-------|------|
| 자본 변동 | 4 | 유상증자, 무상증자, 유무상증자, 감자 |
| 조직 변경 | 4 | 합병, 분할, 분할합병, 주식교환/이전 |
| 영업/자산 양수도 | 9 | 영업양수, 영업양도, 유형자산 양수/양도, 타법인 주식 양수/양도, 주권 관련 사채권 양수/양도, 자산양수도(기타)·풋백옵션 |
| 자기주식 | 4 | 취득, 처분, 신탁 체결, 신탁 해지 |
| 사채 | 4 | 전환사채, 신주인수권부사채, 교환사채, 조건부자본증권 |
| 해외상장 | 4 | 상장/폐지 결정, 상장/폐지 현황 |
| 법률/경영 | 7 | 채권은행관리 개시/중단, 부도, 소송, 영업정지, 회생절차, 해산 |

### 증권신고서 (6개)

| Tool | 설명 |
|------|------|
| `opendart_equity_securities_reg` | 지분증권 신고서 |
| `opendart_debt_securities_reg` | 채무증권 신고서 |
| `opendart_depositary_receipts_reg` | 예탁증권 신고서 |
| `opendart_merger_reg` | 합병 신고서 |
| `opendart_stock_exchange_reg` | 주식교환 신고서 |
| `opendart_division_reg` | 분할 신고서 |

## Usage Examples

Claude에서 다음과 같이 사용하세요:

- "삼성전자의 20XX년 재무제표를 보여줘"
- "SK하이닉스의 최신 최대주주 현황을 알려줘"
- "카카오의 최근 공시 10개를 검색해줘"
- "현대자동차의 20XX년 임원 보수 현황을 보여줘"
- "LG에너지솔루션에 전환사채 발행 결정이 있었는지 확인해줘"

## Tech Stack

- **Runtime**: Next.js 16 + TypeScript
- **MCP**: mcp-handler 2 + @modelcontextprotocol/server (2026-07-28 규격과 이전 규격 모두 연결)
- **Deploy**: Vercel (Streamable HTTP, Seoul region 권장)
- **자료**: `data/dart-spec.json`(금감원 명세), `data/corp-codes.json`(회사 목록)

## Development

```bash
npm install
npm test                    # 금감원에 묻지 않는 시험
npm run test:live           # 금감원에 실제로 묻는 시험 (OPENDART_API_KEY 필요)
npm run update-spec         # 금감원 개발가이드가 바뀌면 명세 갱신
npm run update-corp-codes   # 회사 목록 갱신 (OPENDART_API_KEY 필요)
```

도구의 주소와 칸 이름은 `data/dart-spec.json`에서 가져옵니다. 코드에 항목 이름을 따로 적지 않습니다.

## License

MIT
