import { OpenDartNetworkError } from "./errors";

export interface Outcome<T, R> {
  item: T;
  result?: R;
  /** 통신 문제로 받지 못한 까닭 */
  failed?: string;
}

/**
 * 여러 건을 함께 조회한다. 몇 건씩 묻는지와 언제 멈추는지는 getJson 이 맡는다.
 * 통신 문제로 일부만 실패하면 성공한 것과 실패한 까닭을 함께 돌려주고, 인증키 같은 다른 오류는 그대로 던진다.
 */
export async function tryEach<T, R>(items: readonly T[], run: (item: T) => Promise<R>): Promise<Outcome<T, R>[]> {
  return Promise.all(items.map(async (item): Promise<Outcome<T, R>> => {
    try {
      return { item, result: await run(item) };
    } catch (e) {
      if (e instanceof OpenDartNetworkError) return { item, failed: e.message };
      throw e;
    }
  }));
}

/** 하나도 받지 못했으면 오류로 알린다. */
export function someOrThrow<T, R>(outcomes: Outcome<T, R>[]): Outcome<T, R>[] {
  if (outcomes.length && outcomes.every((o) => o.failed)) throw new Error(outcomes[0].failed);
  return outcomes;
}
