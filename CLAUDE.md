# OpenDART MCP Server - AI 도구 사용 가이드

## 기본 워크플로우

1. **회사 찾기**: `opendart_search_company`로 corp_code를 먼저 조회
2. **정보 조회**: corp_code를 사용하여 원하는 도구 호출

## 상황별 도구 선택

### 회사 찾기
| 상황 | 도구 |
|------|------|
| 회사명/종목코드로 기업코드 찾기 | `opendart_search_company` |
| 기업 기본정보 (대표이사, 주소, 업종 등) | `opendart_get_company_info` |
| 공시 검색 | `opendart_search_disclosure` |

### 재무 정보
| 상황 | 도구 | 파라미터 참고 |
|------|------|-------------|
| 매출/영업이익/순이익 등 주요 계정 | `opendart_single_financial_accounts` | fs_div를 비우면 연결과 별도를 모두 보여 줌 |
| 전체 재무제표 (BS/IS/CF 모든 항목) | `opendart_full_financial_statement` | |
| 여러 회사 재무 비교 (최대 100개) | `opendart_multi_financial_accounts` | corp_code를 콤마로 구분 |
| 수익성/안정성/성장성/활동성 지표 | `opendart_single_financial_index` | idx_cl_code를 비우면 네 분류 모두 |
| 여러 회사 지표 비교 | `opendart_multi_financial_index` | |
| XBRL 계정 분류 체계 | `opendart_xbrl_taxonomy` | sj_div: BS1, IS1, CF1 등 |
| 배당 정보 | `opendart_dividend_info` | |

### 주주/임원 정보
| 상황 | 도구 |
|------|------|
| 최대주주 현황 | `opendart_largest_shareholder` |
| 최대주주 변동 | `opendart_largest_shareholder_change` |
| 소액주주 현황 | `opendart_minority_shareholder` |
| 임원 현황 (직위, 담당업무) | `opendart_executive_status` |
| 직원 현황 (인원, 급여) | `opendart_employee_status` |
| 보수 상위 5인 | `opendart_top5_compensation` |
| 이사/감사 개인별 보수 | `opendart_individual_compensation` |
| 이사/감사 전체 보수 | `opendart_total_compensation` |
| 이사/감사 유형별 보수 | `opendart_compensation_by_type` |
| 주주총회 승인 보수한도 | `opendart_compensation_approval` |
| 사외이사 현황 | `opendart_outside_director` |

### 주식/자본 정보
| 상황 | 도구 |
|------|------|
| 발행주식 총수 | `opendart_total_shares` |
| 증자/감자 현황 | `opendart_stock_issuance_status` |
| 자기주식 취득/처분 | `opendart_treasury_stock` |

### 대량보유/임원 보유
| 상황 | 도구 |
|------|------|
| 대량보유 (5%+ 지분) | `opendart_major_stockholding` |
| 임원 주식 보유 | `opendart_executive_stockholding` |

### 주요사항보고서 (기간 검색: bgn_de ~ end_de)
| 상황 | 도구 |
|------|------|
| 유상증자 결정 | `opendart_capital_increase` |
| 무상증자 결정 | `opendart_free_capital_increase` |
| 감자 결정 | `opendart_capital_decrease` |
| 합병 결정 | `opendart_merger` |
| 회사분할 | `opendart_division` |
| 전환사채(CB) 발행 | `opendart_convertible_bond` |
| 신주인수권부사채(BW) | `opendart_bond_with_warrant` |
| 교환사채(EB) | `opendart_exchangeable_bond` |
| 자기주식 취득 결정 | `opendart_treasury_acquisition_decision` |
| 자기주식 처분 결정 | `opendart_disposal_treasury_stock` |
| 영업양수 | `opendart_business_acquisition` |
| 영업양도 | `opendart_business_transfer` |
| 소송 | `opendart_lawsuit` |
| 회생절차 | `opendart_rehabilitation` |

### 감사/채무
| 상황 | 도구 |
|------|------|
| 감사인/감사의견 | `opendart_auditor_opinion` |
| 회계감사 계약 | `opendart_audit_service_contract` |
| 채무증권 발행실적 | `opendart_debt_securities` |
| 회사채 잔액 | `opendart_corporate_bond` |
| 타법인 출자 현황 | `opendart_investment_in_others` |

## ⚠️ 연도 해석 규칙 (중요)

`bsns_year`는 보고서가 **다루는 사업연도**이며, 제출 연도가 아닙니다.
- "2025년 사업보고서" → `bsns_year: "2025"` (O)
- "2025년 사업보고서" → `bsns_year: "2024"` (X, 절대 1을 빼지 마세요)
- 2025년 사업보고서는 2025 사업연도를 다루며, 2026년 3월경에 제출됩니다.

## 파라미터 참고

### reprt_code (보고서 구분)
| 코드 | 의미 |
|------|------|
| 11011 | 사업보고서 (연간) |
| 11012 | 반기보고서 |
| 11013 | 1분기보고서 |
| 11014 | 3분기보고서 |

### fs_div (재무제표 구분)
| 코드 | 의미 |
|------|------|
| CFS | 연결재무제표 (전체 재무제표의 기본값) |
| OFS | 별도재무제표 |

### 날짜 형식
- `bgn_de`, `end_de`: YYYYMMDD (예: "20240101")
- `bsns_year`: YYYY (예: "2024")

## 값을 읽을 때 주의할 것

- **주요사항보고서와 증권신고서의 조회 기간은 최초 접수일 기준입니다.** 기간 안에 정정공시만 있으면 나오지 않으므로, 자료가 없다고 나오면 `bgn_de`를 앞당겨 다시 조회합니다.
- **분기·반기 손익계산서는 3개월과 누적이 다른 칸입니다.** 현금흐름표와 자본변동표는 누적만 있습니다.
- **결과가 길면 나눠서 옵니다.** 끝에 `(1/3)`처럼 적혀 있으면 같은 조건에 `part`를 2, 3으로 넣어 이어서 봅니다. 앞부분만 보고 합계나 건수를 말하지 않습니다.
- **외화로 공시하는 회사가 있습니다.** 표 머리의 통화를 확인합니다. 환산한 값이 아닙니다.
- **감사보수와 비감사보수의 단위는 금감원 자료에 없습니다.** 원문에서 확인합니다.
- **"발행할 주식의 총수"는 정관상 한도입니다.** 실제 발행주식수는 "발행주식의 총수"입니다.

## 이 저장소를 고칠 때

- 도구의 주소와 칸 이름은 `data/dart-spec.json`에서 가져옵니다. 이 파일은 손으로 고치지 않고 `npm run update-spec`으로 만듭니다.
- 새 도구는 `lib/tools/`의 목록에 한 줄을 더합니다. `test/contract.test.ts`가 주소, 필수 인자, 빠진 항목을 검사합니다.
- 고치기 전에 실패하는 시험을 먼저 쓰고, 끝나면 `npm test`와 `npm run test:live`를 모두 돌립니다.
