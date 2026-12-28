import { version } from "@/package.json";

const SOURCE = "https://raw.githubusercontent.com/procpalee/OpenDART-MCP-Server/master/package.json";
const KEEP_MS = 24 * 3_600_000;

let last: { at: number; newest: Promise<string | undefined> } | undefined;

const newer = (a: string, b: string) => {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  return (x[0] - y[0] || x[1] - y[1] || x[2] - y[2]) > 0;
};

async function fetchNewest(): Promise<string | undefined> {
  try {
    const response = await fetch(SOURCE, { signal: AbortSignal.timeout(1_500) });
    const found = response.ok ? String((await response.json()).version) : "";
    return /^\d+\.\d+\.\d+$/.test(found) ? found : undefined;
  } catch {
    return undefined; // 새 버전을 확인하지 못해도 조회에는 지장이 없다
  }
}

/**
 * 포크해서 띄운 서버에는 원본에서 고친 내용이 저절로 가지 않는다. 하루에 한 번 GitHub 의 버전을 보고 알려 준다.
 * 버전 파일을 읽기만 하고 아무 정보도 보내지 않는다.
 */
export async function newVersionNote(): Promise<string | undefined> {
  if (!last || Date.now() - last.at > KEEP_MS) last = { at: Date.now(), newest: fetchNewest() };
  const found = await last.newest;
  if (!found || !newer(found, version)) return undefined;
  return `서버의 새 버전 ${found}이 나왔습니다(지금 ${version}). 서버를 띄운 사람이 GitHub 의 포크 화면에서 Sync fork 를 누르면 반영됩니다.`;
}
