import { expect, it } from 'vitest';
import fixture from '../../testing/extracted-documents.json';
import { mentionsCalculation } from './calculation';

it.each([
  'E = (ΔQ / Q) / (ΔP / P)',
  'x=2',
  'Σ xᵢ',
  '√2',
  '3 × 4',
  '2 + 2',
  '$\\frac{a}{b}$',
  'Wzór na medianę',
  'Podstaw do wzoru',
  'Oblicz średnią',
  'Suma równa się sto',
  'Równania różniczkowe',
  'The formula for the mean',
  'Calculate the mean',
  ...fixture.pdf.pages.map(({ text }) => text).filter((text) => text.includes('Wzór')),
])('finds a calculation in %j', (text) => {
  expect(mentionsCalculation(text)).toBe(true);
});

it.each([
  ...fixture.pptx.pages.map(({ text }) => text),
  ...fixture.markdown.pages.map(({ text }) => text),
  ...fixture.text.pages.map(({ text }) => text),
  'Ustawa z 14 czerwca 1960 r., art. 127 § 1, Dz.U. 2024 poz. 572',
  'Nagłówek\n=======\n\nStrona -> organ => sąd',
  'Większość 2/3 głosów, kworum 50%',
  'Wzorowy uczeń i wzorzec projektowy',
])('finds none in %j', (text) => {
  expect(mentionsCalculation(text)).toBe(false);
});
