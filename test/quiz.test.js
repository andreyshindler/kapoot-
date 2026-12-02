'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { validateQuiz, ValidationError } = require('../lib/quiz');

const good = {
  title: '  Planets  ',
  questions: [
    { type: 'quiz', text: 'Biggest planet?', timeLimit: 3, answers: [{ text: 'Mars' }, { text: 'Jupiter', correct: true }, { text: '' }] },
    { type: 'truefalse', text: 'Pluto is a planet', answers: [{ text: 'True', correct: false }, { text: 'False', correct: true }] },
    { type: 'poll', text: 'Favourite?', points: 'double', answers: [{ text: 'Saturn', correct: true }, { text: 'Venus' }] },
  ],
};

test('normalises a valid quiz', () => {
  const q = validateQuiz(good);
  assert.strictEqual(q.title, 'Planets');
  assert.strictEqual(q.questions[0].answers.length, 2, 'blank answers dropped');
  assert.strictEqual(q.questions[0].timeLimit, 5, 'time limit clamped');
  assert.deepStrictEqual(q.questions[1].answers.map((a) => a.correct), [false, true]);
  assert.strictEqual(q.questions[2].points, 'none', 'polls never score');
  assert.ok(q.questions[2].answers.every((a) => !a.correct), 'polls have no correct answer');
});

test('rejects bad quizzes with every problem listed', () => {
  assert.throws(
    () => validateQuiz({ title: '', questions: [{ type: 'quiz', text: '', answers: [{ text: 'only one', correct: true }] }, { text: 'x', answers: [{ text: 'a' }, { text: 'b' }] }] }),
    (err) => {
      assert.ok(err instanceof ValidationError);
      assert.ok(err.errors.some((e) => /title/i.test(e)));
      assert.ok(err.errors.some((e) => /Question 1: write/.test(e)));
      assert.ok(err.errors.some((e) => /Question 1: needs at least two/.test(e)));
      assert.ok(err.errors.some((e) => /Question 2: mark at least one/.test(e)));
      return true;
    }
  );
});

test('drops non-http image URLs', () => {
  const q = validateQuiz({ title: 't', questions: [{ text: 'q', image: 'javascript:alert(1)', answers: [{ text: 'a', correct: true }, { text: 'b' }] }] });
  assert.strictEqual(q.questions[0].image, '');
});
