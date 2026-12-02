'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { computePoints, streakBonus } = require('../public/js/scoring');

test('wrong answers score nothing', () => {
  assert.strictEqual(computePoints({ correct: false, elapsedMs: 0, timeLimitMs: 20000 }), 0);
});

test('instant correct answer earns full base points', () => {
  assert.strictEqual(computePoints({ correct: true, elapsedMs: 0, timeLimitMs: 20000, streak: 1 }), 1000);
});

test('last-second correct answer earns half', () => {
  assert.strictEqual(computePoints({ correct: true, elapsedMs: 20000, timeLimitMs: 20000, streak: 1 }), 500);
});

test('double and no-points modes', () => {
  assert.strictEqual(computePoints({ correct: true, elapsedMs: 0, timeLimitMs: 10000, pointsMode: 'double', streak: 1 }), 2000);
  assert.strictEqual(computePoints({ correct: true, elapsedMs: 0, timeLimitMs: 10000, pointsMode: 'none', streak: 5 }), 0);
});

test('streak bonus grows and caps', () => {
  assert.strictEqual(streakBonus(1), 0);
  assert.strictEqual(streakBonus(2), 100);
  assert.strictEqual(streakBonus(4), 300);
  assert.strictEqual(streakBonus(50), 500);
  assert.strictEqual(computePoints({ correct: true, elapsedMs: 0, timeLimitMs: 20000, streak: 3 }), 1200);
});
