import { saveFiling } from "../../lib/opendart/filing-store";

/** 공시 원문을 받아 저장소에 둔다. 부른 쪽에는 바로 202 를 돌려주고 15분까지 돈다. */
export default async (req: Request) => {
  const apiKey = req.headers.get("x-api-key");
  const { rcept_no } = (await req.json().catch(() => ({}))) as { rcept_no?: unknown };
  if (!apiKey || typeof rcept_no !== "string" || !/^\d{14}$/.test(rcept_no)) return;
  await saveFiling(rcept_no, apiKey);
};

export const config = { background: true };
