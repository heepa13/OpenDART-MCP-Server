/**
 * 재무제표 계정의 표시 순서를 금감원의 XBRL 표준계정 목록(xbrlTaxonomy)에서 받아 data/account-order.json 으로 저장한다.
 *
 *   OPENDART_API_KEY=발급키 npm run update-accounts
 *
 * 표준계정 목록은 몇 해에 한 번 바뀐다. 매주 돌릴 필요는 없다.
 */
import { existsSync, writeFileSync } from "node:fs";
import { getJson } from "../lib/opendart/client";

if (existsSync(".env")) process.loadEnvFile(".env");
const key = process.env.OPENDART_API_KEY;
if (!key) throw new Error("OPENDART_API_KEY 가 없습니다.");

/** 연결재무제표 양식. 별도 양식은 비지배지분만 빠지고 차례가 같다. */
const FORMS = ["BS1", "BS3", "IS1", "IS3", "CIS1", "CIS3", "DCIS1", "DCIS3", "DCIS5", "DCIS7", "CF1", "CF3"];

async function main(apiKey: string) {
  const orders: Record<string, string[]> = {};
  for (const sj_div of FORMS) {
    const { list = [] } = await getJson("xbrlTaxonomy", { sj_div }, apiKey);
    // 목차 줄([abstract])은 금액이 없다. 예전 표기 ifrs_ 는 지금 쓰는 ifrs-full_ 로 맞춘다.
    const ids = list.filter((r) => String(r.data_tp).trim() !== "[abstract]").map((r) => String(r.account_id).replace(/^ifrs_/, "ifrs-full_"));
    if (ids.length < 20) throw new Error(`${sj_div} 양식의 계정이 ${ids.length}개뿐입니다. 저장하지 않습니다.`);
    orders[sj_div] = [...new Set(ids)];
    console.log(sj_div, orders[sj_div].length);
  }
  writeFileSync("data/account-order.json", `{\n${FORMS.map((f) => `${JSON.stringify(f)}: ${JSON.stringify(orders[f])}`).join(",\n")}\n}\n`);
}

main(key).catch((e) => {
  console.error(e.message);
  process.exit(1);
});
