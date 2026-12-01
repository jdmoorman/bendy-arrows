import { describe, expect, it } from 'vitest';
import { decodePuzzle } from '../src/codec';
import { boardProblem, criterionScore, scoreText, turnShare } from '../src/magic';
import { createPuzzle, portEnd, portId } from '../src/model';

describe('turnShare', () => {
  it('is 0 for a straight line and counts turns where the two ways out are not opposite', () => {
    // 1×3, left port to right port: straight through.
    const line = createPuzzle(3, 1);
    line.endpoints = [portEnd(portId(line, 'left', 0)), portEnd(portId(line, 'right', 0))];
    expect(turnShare(line)).toBe(0);
    // 2×1 column, top port to the right port of the bottom tile: the bottom tile turns.
    const bend = createPuzzle(1, 2);
    bend.endpoints = [portEnd(portId(bend, 'top', 0)), portEnd(portId(bend, 'right', 1))];
    expect(turnShare(bend)).toBe(50);
  });
});

describe('criterionScore', () => {
  it('counts obstacles, and straight as minus bendy', () => {
    const p = createPuzzle(1, 2);
    p.endpoints = [portEnd(portId(p, 'top', 0)), portEnd(portId(p, 'right', 1))];
    expect(criterionScore(p, 'sparse')).toBe(-0);
    expect(criterionScore(p, 'bendy')).toBe(50);
    expect(criterionScore(p, 'straight')).toBe(-50);
    expect(scoreText('straight', -50)).toBe('turns at 50% of tiles');
    expect(criterionScore(p, 'diverse')).toBeGreaterThanOrEqual(0);
  });
});

describe('boardProblem', () => {
  it('refuses a board that already has a unique solution', () => {
    const p = createPuzzle(3, 1);
    p.endpoints = [portEnd(portId(p, 'left', 0)), portEnd(portId(p, 'right', 0))];
    expect(boardProblem(p)).toBe('It already has a unique solution.');
    // One end only: more than one path.
    p.endpoints = p.endpoints.slice(0, 1);
    expect(boardProblem(p)).toBeNull();
  });

  it('gives up within a few seconds on an open board whose ends the solver can’t settle', () => {
    // 10×10, no ends: hundreds of pairs, nearly all past the solver's step limit (once 2 minutes).
    const t = performance.now();
    expect(boardProblem(decodePuzzle('BwlIhf2qVLwrAA'))).toBeNull();
    expect(performance.now() - t).toBeLessThan(6000);
  }, 20000);
});
