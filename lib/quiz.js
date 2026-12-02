'use strict';

const TYPES = ['quiz', 'truefalse', 'poll'];
const POINTS = ['standard', 'double', 'none'];
const MIN_TIME = 5;
const MAX_TIME = 240;
const MAX_QUESTIONS = 100;

class ValidationError extends Error {
  constructor(errors) {
    super(errors.join('; '));
    this.errors = errors;
  }
}

function cleanText(value, max) {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, max);
}

function cleanImage(value) {
  const url = cleanText(value, 500);
  if (!url) return '';
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : '';
  } catch {
    return '';
  }
}

function clampTime(value) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return 20;
  return Math.min(MAX_TIME, Math.max(MIN_TIME, n));
}

/**
 * Validate and normalise a quiz coming from a client. Returns a clean copy
 * (without id/timestamps) or throws ValidationError listing every problem.
 */
function validateQuiz(input) {
  if (!input || typeof input !== 'object') throw new ValidationError(['Quiz must be an object']);
  const errors = [];

  const title = cleanText(input.title, 80);
  if (!title) errors.push('Give your kapoot a title');
  const description = cleanText(input.description, 300);

  const rawQuestions = Array.isArray(input.questions) ? input.questions : [];
  if (rawQuestions.length === 0) errors.push('Add at least one question');
  if (rawQuestions.length > MAX_QUESTIONS) errors.push(`A kapoot can have at most ${MAX_QUESTIONS} questions`);

  const questions = rawQuestions.slice(0, MAX_QUESTIONS).map((q, i) => {
    const n = i + 1;
    q = q && typeof q === 'object' ? q : {};
    const type = TYPES.includes(q.type) ? q.type : 'quiz';
    const text = cleanText(q.text, 240);
    if (!text) errors.push(`Question ${n}: write the question`);
    const rawAnswers = Array.isArray(q.answers) ? q.answers : [];

    let answers;
    if (type === 'truefalse') {
      const trueIsCorrect = !(rawAnswers[0] && rawAnswers[0].correct === false);
      answers = [
        { text: 'True', correct: trueIsCorrect },
        { text: 'False', correct: !trueIsCorrect },
      ];
    } else {
      answers = rawAnswers
        .slice(0, 4)
        .map((a) => ({
          text: cleanText(a && a.text, 90),
          correct: type === 'quiz' && !!(a && a.correct),
        }))
        .filter((a) => a.text);
      if (answers.length < 2) errors.push(`Question ${n}: needs at least two answers`);
      else if (type === 'quiz' && !answers.some((a) => a.correct)) {
        errors.push(`Question ${n}: mark at least one answer as correct`);
      }
    }

    return {
      type,
      text,
      image: cleanImage(q.image),
      timeLimit: clampTime(q.timeLimit),
      points: type === 'poll' ? 'none' : POINTS.includes(q.points) ? q.points : 'standard',
      answers,
    };
  });

  if (errors.length) throw new ValidationError(errors);
  return { title, description, questions };
}

module.exports = { validateQuiz, ValidationError, TYPES, POINTS, MIN_TIME, MAX_TIME };
