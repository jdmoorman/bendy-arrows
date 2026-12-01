/// <reference lib="webworker" />
import { decodePuzzle } from './codec';
import type { LogicOptions, RuleId } from './logic';
import { logicStep, type LogicStep } from './logic-steps';
import { edgeCount, isOneShot } from './model';

/** The editor's step slider: every Step from the drawn lines, worked out ahead. */
export type StepsRequest = { code: string; rules: RuleId[]; opts: LogicOptions; segments: number[] };
/** Each step as it's found, the last one being where the steps end (solved, stuck or a mistake). */
export type StepsMessage = { step: LogicStep; done: boolean };

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = (ev: MessageEvent<StepsRequest>) => {
  const { code, rules, opts, segments } = ev.data;
  const p = decodePuzzle(code);
  let logic = { segments: new Set(segments), xs: new Set<number>() };
  for (let i = 0; i <= 4 * edgeCount(p); i++) {
    // A one-shot's histogram shows only each step's own difficulty: no other moves needed.
    const step = logicStep(p, logic, rules, opts, !isOneShot(p));
    ctx.postMessage({ step, done: step.kind !== 'step' } satisfies StepsMessage);
    if (step.kind !== 'step') return;
    logic = { segments: new Set(step.segments), xs: new Set(step.xs) };
  }
  ctx.postMessage({ step: { kind: 'none' }, done: true } satisfies StepsMessage);
};
