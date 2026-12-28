/** 재무제표 계정을 읽기 좋은 순서로 늘어놓는지 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { inOrder } from "@/lib/opendart/account-order";

const rows = (...ids: string[]) => ids.map((account_id) => ({ account_id }));
const ids = (list: object[]) => list.map((r) => (r as { account_id: string }).account_id.replace(/^(ifrs-full|dart)_/, ""));
const f = (s: string) => `ifrs-full_${s}`;

test("알파벳순으로 온 손익계산서를 매출액부터 주당이익까지 차례로 놓는다", () => {
  // 삼성전자 2025년 사업보고서가 온 순서
  const got = inOrder("IS", rows("dart_OperatingIncomeLoss", "dart_OtherGains", "dart_OtherLosses", "dart_TotalSellingGeneralAdministrativeExpenses", f("CostOfSales"), f("BasicEarningsLossPerShare"), f("FinanceCosts"), f("FinanceIncome"), f("GrossProfit"), f("IncomeTaxExpenseContinuingOperations"), f("ProfitLoss"), f("ProfitLossBeforeTax"), f("Revenue")));
  assert.deepEqual(ids(got), ["Revenue", "CostOfSales", "GrossProfit", "TotalSellingGeneralAdministrativeExpenses", "OperatingIncomeLoss", "OtherGains", "OtherLosses", "FinanceIncome", "FinanceCosts", "ProfitLossBeforeTax", "IncomeTaxExpenseContinuingOperations", "ProfitLoss", "BasicEarningsLossPerShare"]);
});

test("재무상태표의 합계 줄은 그 묶음 뒤에, 회사가 만든 계정은 속한 묶음의 끝에 둔다", () => {
  const own = "-표준계정코드 미사용-";
  const list = [f("Assets"), f("CurrentAssets"), own, f("CashAndCashEquivalents"), f("Inventories"), f("NoncurrentAssets"), f("PropertyPlantAndEquipment"), f("EquityAndLiabilities"), f("CurrentLiabilities"), own, f("ShorttermBorrowings"), f("Liabilities"), f("Equity"), f("EquityAttributableToOwnersOfParent"), f("IssuedCapital")].map((account_id, i) => ({ account_id, account_nm: `${i}` }));
  const got = inOrder("BS", list);
  assert.deepEqual(ids(got), ["CurrentAssets", "CashAndCashEquivalents", "Inventories", own, "NoncurrentAssets", "PropertyPlantAndEquipment", "Assets", "CurrentLiabilities", "ShorttermBorrowings", own, "Liabilities", "EquityAttributableToOwnersOfParent", "IssuedCapital", "Equity", "EquityAndLiabilities"]);
  assert.deepEqual(got.filter((r) => r.account_id === own).map((r) => r.account_nm), ["2", "9"], "유동자산에 있던 계정이 유동부채로 가지 않는다");
});

test("현금흐름표는 영업·투자·재무 차례로, 기말현금은 맨 끝에 둔다", () => {
  const got = inOrder("CF", rows("dart_CashAndCashEquivalentsAtBeginningOfPeriodCf", "dart_CashAndCashEquivalentsAtEndOfPeriodCf", f("CashFlowsFromUsedInFinancingActivities"), "entity_사채", f("CashFlowsFromUsedInInvestingActivities"), f("CashFlowsFromUsedInOperatingActivities")));
  assert.deepEqual(ids(got), ["CashFlowsFromUsedInOperatingActivities", "CashFlowsFromUsedInInvestingActivities", "CashFlowsFromUsedInFinancingActivities", "entity_사채", "CashAndCashEquivalentsAtBeginningOfPeriodCf", "CashAndCashEquivalentsAtEndOfPeriodCf"]);
});

test("2018년까지 쓰던 계정ID(ifrs_)도 알아보고, 자본변동표는 그대로 두며, 줄을 잃지 않는다", () => {
  assert.deepEqual(inOrder("IS", rows("ifrs_CostOfSales", "ifrs_Revenue")).map((r) => r.account_id), ["ifrs_Revenue", "ifrs_CostOfSales"]);
  const sce = rows("b", "a");
  assert.equal(inOrder("SCE", sce), sce);
  const twice = rows(f("Revenue"), f("Revenue"), "x", "x");
  assert.equal(inOrder("IS", twice).length, 4);
});

test("금융회사처럼 표준계정이 절반이 안 되는 표는 받은 순서를 그대로 둔다", () => {
  // 억지로 옮기면 순이익 뒤에 이자비용과 영업이익이 몰려 더 헷갈린다(KB금융 2025년 사업보고서로 확인).
  const bank = rows("dart_순이자손익", "dart_순수수료손익", "dart_보험서비스결과", f("ProfitLoss"), f("IncomeTaxExpenseContinuingOperations"));
  assert.deepEqual(inOrder("CIS", bank), bank);
});
