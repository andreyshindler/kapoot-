/* Kapoot! solo practice - self-paced, runs entirely in the browser. */
(function () {
  'use strict';
  const { $, h, show, toast, api, answerTile, countdown } = K;
  const INTRO_MS = 2500;

  const quizId = new URLSearchParams(location.search).get('id');
  let quiz;
  let state;
  let stopTimer = () => {};
  let introTimer;

  const bestKey = () => 'kapoot:best:' + quizId;
  function getBest() {
    try { return Number(localStorage.getItem(bestKey())) || 0; } catch { return 0; }
  }
  function setBest(v) {
    try { localStorage.setItem(bestKey(), String(v)); } catch { /* ignore */ }
  }

  async function init() {
    if (!quizId) return (location.href = '/host#solo');
    try {
      quiz = await api('/quizzes/' + encodeURIComponent(quizId));
    } catch (err) {
      toast(err.message, true);
      setTimeout(() => (location.href = '/host#solo'), 1500);
      return;
    }
    document.title = `${quiz.title} · Solo · Kapoot!`;
    $('#meta-title').textContent = quiz.title;
    $('#start-title').textContent = quiz.title;
    $('#start-desc').textContent = quiz.description || `${quiz.questions.length} questions`;
    const best = getBest();
    $('#start-best').textContent = best ? `Your best: ${best.toLocaleString()} pts` : '';
    show('s-start');
  }

  function start() {
    state = { index: -1, score: 0, streak: 0, correct: 0, log: [] };
    $('#meta-score').textContent = '0';
    nextQuestion();
  }

  function nextQuestion() {
    state.index++;
    if (state.index >= quiz.questions.length) return finish();
    const q = quiz.questions[state.index];
    $('#meta-progress').textContent = `${state.index + 1} / ${quiz.questions.length}`;
    $('#intro-num').textContent = `Question ${state.index + 1} of ${quiz.questions.length}`;
    $('#intro-text').textContent = q.text;
    $('#intro-tag').textContent = q.type === 'poll' ? '📊 Poll' : q.points === 'double' ? '⚡ Double points!' : q.type === 'truefalse' ? 'True or false?' : '';
    const bar = $('#intro-progress');
    bar.classList.remove('run');
    bar.style.setProperty('--dur', INTRO_MS + 'ms');
    void bar.offsetWidth;
    bar.classList.add('run');
    show('s-intro');
    clearTimeout(introTimer);
    introTimer = setTimeout(() => openQuestion(q), INTRO_MS);
  }

  function openQuestion(q) {
    const limitMs = q.timeLimit * 1000;
    const openedAt = performance.now();
    let answered = false;
    $('#q-text').textContent = q.text;
    $('#q-media').replaceChildren(
      q.image ? h('img', { class: 'q-image', src: q.image, alt: '' }) : h('div', { class: 'q-image-placeholder', 'aria-hidden': 'true' }, q.type === 'poll' ? '📊' : '🤔')
    );
    $('#q-feedback').textContent = '';
    $('#q-feedback-l').textContent = '';
    $('#q-note').textContent = '';
    $('#btn-next').hidden = true;

    const pick = (choice) => {
      if (answered) return;
      answered = true;
      stopTimer();
      reveal(q, choice, Math.min(performance.now() - openedAt, limitMs));
    };
    $('#q-answers').replaceChildren(...q.answers.map((a, i) => answerTile(i, a.text, { onClick: () => pick(i) })));
    stopTimer = countdown($('#q-timer'), limitMs, limitMs, () => pick(null));
    show('s-question');
  }

  function reveal(q, choice, elapsedMs) {
    const isPoll = q.type === 'poll';
    let correct = null;
    let points = 0;
    if (!isPoll) {
      correct = choice !== null && q.answers[choice].correct;
      if (correct) {
        state.streak++;
        state.correct++;
        points = KapootScoring.computePoints({ correct, elapsedMs, timeLimitMs: q.timeLimit * 1000, pointsMode: q.points, streak: state.streak });
      } else {
        state.streak = 0;
      }
    }
    state.score += points;
    state.log.push({ q, choice, correct, points, elapsedMs });
    $('#meta-score').textContent = state.score.toLocaleString();

    $('#q-answers').replaceChildren(
      ...q.answers.map((a, i) =>
        answerTile(i, a.text, {
          dim: isPoll ? i !== choice : !a.correct,
          mark: isPoll ? (i === choice ? '★' : '') : a.correct ? '✓' : i === choice ? '✗' : '',
        })
      )
    );
    if (isPoll) {
      $('#q-feedback').textContent = choice === null ? '⏰' : '🗳️';
      $('#q-feedback-l').textContent = choice === null ? 'Time’s up' : 'Noted';
    } else {
      $('#q-feedback').textContent = correct ? '+' + points : choice === null ? '⏰' : '✗';
      $('#q-feedback-l').textContent = correct ? 'Correct!' : choice === null ? 'Time’s up' : 'Not quite';
      if (state.streak >= 2) $('#q-note').textContent = `🔥 Streak: ${state.streak}`;
    }
    const last = state.index >= quiz.questions.length - 1;
    $('#btn-next').textContent = last ? 'See results' : 'Next';
    $('#btn-next').hidden = false;
    $('#btn-next').focus();
  }

  function finish() {
    const scored = quiz.questions.filter((q) => q.type !== 'poll').length;
    const best = getBest();
    const isBest = state.score > best;
    if (isBest) setBest(state.score);
    const ratio = scored ? state.correct / scored : 1;
    $('#done-icon').textContent = ratio === 1 ? '🏆' : ratio >= 0.6 ? '🎉' : '💪';
    $('#done-score').textContent = state.score.toLocaleString() + ' pts';
    $('#done-summary').textContent = scored ? `${state.correct} of ${scored} correct` : 'Thanks for playing!';
    $('#done-best').textContent = isBest && best ? 'New personal best!' : !isBest && best ? `Your best: ${best.toLocaleString()} pts` : '';
    $('#meta-progress').textContent = 'Done';

    $('#review').replaceChildren(
      h('thead', null, h('tr', null, h('th', null, '#'), h('th', null, 'Question'), h('th', null, 'Your answer'), h('th', null, 'Correct answer'), h('th', null, 'Points'))),
      h('tbody', null,
        ...state.log.map((r, i) =>
          h('tr', null,
            h('td', null, String(i + 1)),
            h('td', { style: 'white-space:normal; min-width:200px' }, r.q.text),
            h('td', null, (r.correct === true ? '✓ ' : r.correct === false ? '✗ ' : '') + (r.choice === null ? '(no answer)' : r.q.answers[r.choice].text)),
            h('td', null, r.q.type === 'poll' ? '-' : r.q.answers.filter((a) => a.correct).map((a) => a.text).join(', ')),
            h('td', null, String(r.points)))
        ))
    );
    show('s-done');
  }

  $('#btn-go').addEventListener('click', start);
  $('#btn-again').addEventListener('click', start);
  $('#btn-next').addEventListener('click', nextQuestion);

  init();
})();
