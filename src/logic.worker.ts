/// <reference lib="webworker" />
import { decodePuzzle } from './codec';
import type { LogicOptions, RuleId } from './logic';
import { runAll, type RunAllResult } from './logic-steps';

/** `segments` and `xs`: the lines and X marks to start from (the editor's logic so far). */
export type LogicRequest = { id: number; code: string; rules: RuleId[]; opts?: LogicOptions; segments: number[]; xs: number[] };
export type LogicReply = RunAllResult & { id: number };

const ctx = self as unknown as DedicatedWorkerGlobalScope;

/** The editor's Run all, off the main thread. */
ctx.onmessage = (ev: MessageEvent<LogicRequest>) => {
  const { id, code, rules, opts, segments, xs } = ev.data;
  const run = runAll(decodePuzzle(code), rules, { segments: new Set(segments), xs: new Set(xs) }, opts);
  ctx.postMessage({ ...run, id } satisfies LogicReply);
};
