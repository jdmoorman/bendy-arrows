import { describe, expect, it } from 'vitest';
import { HINT_ORDER } from '../src/logic';
import { logicStep, moveText, nearEasiest, optionsText } from '../src/logic-steps';
import { createPuzzle, portEnd, portId } from '../src/model';

describe('logicStep with options', () => {
  it('lists every move the rules find, cheapest first, the step among them', () => {
    const p = createPuzzle(4, 4);
    p.endpoints = [portEnd(portId(p, 'top', 0)), portEnd(portId(p, 'bottom', 3))];
    const step = logicStep(p, { segments: new Set(), xs: new Set() }, HINT_ORDER, {}, true);
    expect(step.kind).toBe('step');
    if (step.kind !== 'step') return;
    const options = step.options!;
    expect(options.length).toBeGreaterThan(0);
    expect(options.some((o) => o.rule === step.rule)).toBe(true);
    for (let i = 1; i < options.length; i++) expect(options[i].points).toBeGreaterThanOrEqual(options[i - 1].points);
    // Without asking, none.
    const plain = logicStep(p, { segments: new Set(), xs: new Set() }, HINT_ORDER, {});
    expect(plain.kind === 'step' && plain.options).toBeFalsy();
  });
});

describe('nearEasiest, optionsText and moveText', () => {
  const o = (rule: 'continue' | 'corners' | 'bottlenecks', points: number, cell = 0) => ({ rule, points, cell, lines: 2, xs: 0 });
  it('keeps the moves as easy as the easiest, and counts the rest as harder', () => {
    const options = [o('continue', 0), o('corners', 0), o('corners', 0), o('bottlenecks', 1)];
    expect(nearEasiest(options)).toHaveLength(3);
    expect(optionsText(options)).toBe('3 moves: Continue, Corners ×2 (1 harder)');
  });
  it('names the tile as the grid coordinates do', () => {
    expect(moveText({ w: 8, h: 8 }, { ...o('continue', 1, 8 * 2 + 4), xs: 1 })).toBe('Continue at E3: 2 lines, 1 X (1 point)');
    // An area rule's: the border it marks (horizontal edge 0: A1–B1; vertical 56 + 4: E1–E2).
    expect(moveText({ w: 8, h: 8 }, { ...o('bottlenecks', 1), lines: 1, edge: 0, area: 12 })).toBe('Bottlenecks at A1–B1: 1 line, area of 12 tiles (1 point)');
    expect(moveText({ w: 8, h: 8 }, { ...o('bottlenecks', 1), lines: 1, edge: 56 + 4, area: 5 })).toBe('Bottlenecks at E1–E2: 1 line, area of 5 tiles (1 point)');
  });
});
