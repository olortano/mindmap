import { describe, expect, it } from 'vitest';
import { exerciseWith } from '../../testing/sample-subject';
import type { Exercise } from '../knowledge/subject';
import { gradeAnswer, parseAnswer } from './answer';
import { drawTask } from './task';

const polish = (text: string) => parseAnswer(text, { commaGroupsThousands: false });
const english = (text: string) => parseAnswer(text, { commaGroupsThousands: true });

describe('parseAnswer', () => {
  it.each([
    ['19,29', 19.29],
    ['19.29', 19.29],
    [' 7 ', 7],
    ['-0,5', -0.5],
    ['−0,5', -0.5],
    ['+3', 3],
    ['1 234,5', 1234.5],
    ['1\u00a0234\u202f567', 1_234_567],
    ['Ed = -0.50', -0.5],
    ['P=19,29', 19.29],
    ['σ_1 = 2', 2],
    ['1,5e3', 1500],
    ['2E−2', 0.02],
    ['0', 0],
  ])('reads %j as %d', (text, value) => {
    expect(polish(text)).toEqual({ value, unit: '' });
    expect(english(text)).toEqual({ value, unit: '' });
  });

  it.each([
    ['19,29 PLN', 19.29, 'PLN'],
    ['19,29zł', 19.29, 'zł'],
    ['12 kg^2', 12, 'kg^2'],
    ['12 PLN / kg', 12, 'PLN / kg'],
    ['5 1/PLN', 5, '1/PLN'],
    ['41 %', 41, '%'],
    ['3 szt.', 3, 'szt.'],
    ['2 exp', 2, 'exp'],
  ])('reads the unit in %j', (text, value, unit) => {
    expect(polish(text)).toEqual({ value, unit });
  });

  it.each([
    '',
    '   ',
    'PLN',
    'około trzech',
    '1,234.5',
    '1.234,5',
    '1,5,2',
    '1 23',
    '1234 567',
    '12 / 5',
    '2 + 3',
    '3 lub 4',
    '5,',
    ',5',
    '1e999',
    'Infinity',
    'NaN',
    'a = b = 2',
    '--2',
  ])('does not guess what %j means', (text) => {
    expect(polish(text)).toBeNull();
    expect(english(text)).toBeNull();
  });

  it('asks again when an English comma could group thousands', () => {
    expect(english('1,234')).toBeNull();
    expect(english('-12,500 PLN')).toBeNull();
    expect(english('1,23')).toEqual({ value: 1.23, unit: '' });
    expect(english('1.234')).toEqual({ value: 1.234, unit: '' });
    expect(polish('1,234')).toEqual({ value: 1.234, unit: '' });
  });

  it('has no negative zero, which SQLite and JSON would not keep', () => {
    expect(Object.is(polish('-0')?.value, 0)).toBe(true);
  });
});

describe('gradeAnswer', () => {
  function grade(text: string, result: number, answer: Partial<Exercise['answer']> = {}) {
    const task = drawTask(exerciseWith('a', { a: result }, answer), 1);
    const typed = polish(text);
    if (task === null || typed === null) throw new Error('expected a task and an answer');
    return gradeAnswer(task, typed);
  }

  it('includes both ends of the tolerance', () => {
    const relative = { tolerance: { type: 'relative', value: 0.01 } } as const;
    for (const text of ['198', '200', '202']) expect(grade(text, 200, relative)).toBe('correct');
    for (const text of ['197,9', '202,1', '-200']) {
      expect(grade(text, 200, relative)).toBe('wrong-value');
    }
    for (const text of ['-198', '-202']) expect(grade(text, -200, relative)).toBe('correct');
    const absolute = { tolerance: { type: 'absolute', value: 0.02 } } as const;
    // 0.1 + 0.02 is a little more than 0.12 in binary, and 0.3 - 0.02 a little more than 0.28.
    for (const text of ['0,08', '0,12']) expect(grade(text, 0.1, absolute)).toBe('correct');
    for (const text of ['0,28', '0,32']) expect(grade(text, 0.3, absolute)).toBe('correct');
    expect(grade('0,121', 0.1, absolute)).toBe('wrong-value');
  });

  it.each([
    ['PLN', '20', 'correct'],
    ['PLN', '20 PLN', 'correct'],
    ['PLN', '20 zł', 'correct'],
    ['PLN', '20 pln', 'correct'],
    ['PLN', '20 złom', 'wrong-unit'],
    ['PLN', '20 kg', 'wrong-unit'],
    ['PLN', '20 %', 'wrong-unit'],
    ['PLN', '30 kg', 'wrong-value'],
    ['PLN/kg²', '20 PLN/kg^2', 'correct'],
    ['PLN/kg²', '20 zł / kg2', 'correct'],
    ['PLN/kg²', '20 PLN/kg', 'wrong-unit'],
    ['szt.', '20 szt', 'correct'],
    ['g', '20 G', 'wrong-unit'],
  ])('compares the unit %s with %s: %s', (unit, text, expected) => {
    expect(grade(text, 20, { unit })).toBe(expected);
  });

  it('reads percent only where the result is a plain number', () => {
    expect(grade('41%', 0.41, { unit: '1' })).toBe('correct');
    expect(grade('0,41', 0.41, { unit: '1' })).toBe('correct');
    expect(grade('0,41%', 0.41, { unit: '1' })).toBe('wrong-value');
    expect(grade('0,41 PLN', 0.41, { unit: '1' })).toBe('wrong-unit');
    expect(grade('41 %', 41, { unit: '%' })).toBe('correct');
  });
});
