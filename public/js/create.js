/* Kapoot! quiz editor */
(function () {
  'use strict';
  const { $, h, toast, api, LETTERS, download } = K;

  const TIME_OPTIONS = [5, 10, 20, 30, 45, 60, 90, 120, 240];
  let quizId = new URLSearchParams(location.search).get('id');
  let quiz = { title: '', description: '', questions: [] };
  let dirty = false;

  function blankQuestion(type) {
    if (type === 'truefalse') {
      return { type, text: '', image: '', timeLimit: 20, points: 'standard', answers: [{ text: 'True', correct: true }, { text: 'False', correct: false }] };
    }
    return {
      type,
      text: '',
      image: '',
      timeLimit: 20,
      points: type === 'poll' ? 'none' : 'standard',
      answers: [0, 1, 2, 3].map((i) => ({ text: '', correct: type === 'quiz' && i === 0 })),
    };
  }

  function changeType(q, type) {
    if (q.type === type) return;
    if (type === 'truefalse') {
      Object.assign(q, { answers: blankQuestion('truefalse').answers });
    } else if (q.type === 'truefalse') {
      q.answers = blankQuestion(type).answers;
    } else {
      q.answers = q.answers.map((a, i) => ({ text: a.text, correct: type === 'quiz' ? (q.answers.some((x) => x.correct) ? a.correct : i === 0) : false }));
    }
    while (q.answers.length < (type === 'truefalse' ? 2 : 4)) q.answers.push({ text: '', correct: false });
    q.points = type === 'poll' ? 'none' : q.type === 'poll' ? 'standard' : q.points;
    q.type = type;
  }

  const mark = () => { dirty = true; };

  // ---------- rendering ----------

  function render() {
    $('#title').value = quiz.title;
    $('#description').value = quiz.description;
    renderQuestions();
  }

  function renderQuestions() {
    const root = $('#questions');
    if (!quiz.questions.length) {
      root.replaceChildren(h('div', { class: 'card empty' }, 'No questions yet - add one below.'));
      return;
    }
    root.replaceChildren(...quiz.questions.map(questionCard));
  }

  function select(options, value, onchange, label) {
    return h('select', { class: 'input', 'aria-label': label, onchange: (e) => onchange(e.target.value) },
      ...options.map(([v, text]) => h('option', { value: String(v), selected: String(v) === String(value) }, text)));
  }

  function questionCard(q, idx) {
    const n = quiz.questions.length;
    const move = (delta) => {
      const j = idx + delta;
      if (j < 0 || j >= n) return;
      [quiz.questions[idx], quiz.questions[j]] = [quiz.questions[j], quiz.questions[idx]];
      mark();
      renderQuestions();
    };

    const times = TIME_OPTIONS.includes(q.timeLimit) ? TIME_OPTIONS : [...TIME_OPTIONS, q.timeLimit].sort((a, b) => a - b);

    return h('section', { class: 'card q-card', 'aria-label': `Question ${idx + 1}` },
      h('div', { class: 'q-top' },
        h('span', { class: 'q-num' }, String(idx + 1)),
        h('span', { class: 'spacer' }),
        h('button', { class: 'icon-btn', type: 'button', title: 'Move up', 'aria-label': 'Move up', disabled: idx === 0, onclick: () => move(-1) }, '↑'),
        h('button', { class: 'icon-btn', type: 'button', title: 'Move down', 'aria-label': 'Move down', disabled: idx === n - 1, onclick: () => move(1) }, '↓'),
        h('button', { class: 'icon-btn', type: 'button', title: 'Duplicate', 'aria-label': 'Duplicate', onclick: () => {
          quiz.questions.splice(idx + 1, 0, JSON.parse(JSON.stringify(q)));
          mark(); renderQuestions();
        } }, '⧉'),
        h('button', { class: 'icon-btn', type: 'button', title: 'Delete', 'aria-label': 'Delete question', onclick: () => {
          if ((q.text || q.answers.some((a) => a.text)) && !confirm('Delete this question?')) return;
          quiz.questions.splice(idx, 1);
          mark(); renderQuestions();
        } }, '🗑')
      ),
      h('textarea', { class: 'input', rows: 2, maxlength: 240, placeholder: 'Type your question', value: q.text, 'aria-label': 'Question text', oninput: (e) => { q.text = e.target.value; mark(); } }),
      h('div', { class: 'settings' },
        h('label', { class: 'field' }, 'Type',
          select([['quiz', 'Multiple choice'], ['truefalse', 'True / false'], ['poll', 'Poll (no right answer)']], q.type, (v) => { changeType(q, v); mark(); renderQuestions(); }, 'Question type')),
        h('label', { class: 'field' }, 'Time limit',
          select(times.map((t) => [t, t < 60 ? `${t} seconds` : `${t / 60} minute${t === 60 ? '' : 's'}`]), q.timeLimit, (v) => { q.timeLimit = Number(v); mark(); }, 'Time limit')),
        q.type === 'poll' ? null : h('label', { class: 'field' }, 'Points',
          select([['standard', 'Standard'], ['double', 'Double points'], ['none', 'No points']], q.points, (v) => { q.points = v; mark(); }, 'Points')),
        h('label', { class: 'field' }, 'Image URL (optional)',
          h('input', { class: 'input', type: 'url', placeholder: 'https://…', value: q.image || '', maxlength: 500, oninput: (e) => { q.image = e.target.value.trim(); mark(); } }))
      ),
      answersEditor(q, idx)
    );
  }

  function answersEditor(q, qIdx) {
    if (q.type === 'truefalse') {
      return h('div', { class: 'edit-answers' },
        ...q.answers.map((a, i) =>
          h('div', { class: 'edit-answer', dataset: { i: String(i) } },
            h('span', { class: 'badge' }, LETTERS[i]),
            h('span', { style: 'flex:1; font-weight:800; font-size:1.1rem' }, a.text),
            h('label', null,
              h('input', { type: 'radio', name: 'tf-' + qIdx, checked: a.correct, onchange: () => { q.answers.forEach((x, j) => (x.correct = j === i)); mark(); } }),
              'Correct'))
        ));
    }
    return h('div', { class: 'edit-answers' },
      ...q.answers.map((a, i) =>
        h('div', { class: 'edit-answer', dataset: { i: String(i) } },
          h('span', { class: 'badge' }, LETTERS[i]),
          h('input', { type: 'text', maxlength: 90, value: a.text, placeholder: i < 2 ? `Answer ${i + 1}` : `Answer ${i + 1} (optional)`, 'aria-label': `Answer ${LETTERS[i]}`, oninput: (e) => { a.text = e.target.value; mark(); } }),
          q.type === 'quiz'
            ? h('label', { title: 'Mark as correct' },
                h('input', { type: 'checkbox', checked: a.correct, onchange: (e) => { a.correct = e.target.checked; mark(); } }),
                'Correct')
            : null)
      ));
  }

  // ---------- events ----------

  $('#title').addEventListener('input', (e) => { quiz.title = e.target.value; mark(); });
  $('#description').addEventListener('input', (e) => { quiz.description = e.target.value; mark(); });

  function addQuestion(type) {
    quiz.questions.push(blankQuestion(type));
    mark();
    renderQuestions();
    const cards = document.querySelectorAll('.q-card');
    const last = cards[cards.length - 1];
    if (last) {
      last.scrollIntoView({ behavior: 'smooth', block: 'center' });
      last.querySelector('textarea').focus({ preventScroll: true });
    }
  }
  $('#add-quiz').addEventListener('click', () => addQuestion('quiz'));
  $('#add-tf').addEventListener('click', () => addQuestion('truefalse'));
  $('#add-poll').addEventListener('click', () => addQuestion('poll'));

  function showErrors(errors) {
    const box = $('#errors');
    if (!errors || !errors.length) {
      box.hidden = true;
      return;
    }
    box.replaceChildren(h('strong', null, 'Almost there - fix these first:'), h('ul', null, ...errors.map((e) => h('li', null, e))));
    box.hidden = false;
    box.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  async function save() {
    const body = {
      title: quiz.title,
      description: quiz.description,
      questions: quiz.questions,
    };
    try {
      const saved = quizId
        ? await api('/quizzes/' + encodeURIComponent(quizId), { method: 'PUT', body })
        : await api('/quizzes', { method: 'POST', body });
      quizId = saved.id;
      history.replaceState(null, '', '/create?id=' + encodeURIComponent(quizId));
      $('#heading').textContent = 'Edit kapoot';
      dirty = false;
      showErrors(null);
      toast('Saved!');
      return true;
    } catch (err) {
      showErrors(err.errors || [err.message]);
      return false;
    }
  }

  $('#save').addEventListener('click', save);
  $('#save-host').addEventListener('click', async () => {
    if (await save()) location.href = '/host#library';
  });

  $('#export').addEventListener('click', () => {
    const data = { title: quiz.title, description: quiz.description, questions: quiz.questions };
    const name = (quiz.title || 'kapoot').replace(/[^\w-]+/g, '-').replace(/^-|-$/g, '') || 'kapoot';
    download(name + '.json', JSON.stringify(data, null, 2), 'application/json');
  });

  $('#import').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!data || !Array.isArray(data.questions)) throw new Error('Missing "questions" list');
      quiz = normalise(data);
      mark();
      render();
      toast(`Imported ${quiz.questions.length} questions - remember to save`);
    } catch (err) {
      toast('That file isn’t a Kapoot! JSON export: ' + err.message, true);
    }
  });

  function normalise(data) {
    return {
      title: String(data.title || ''),
      description: String(data.description || ''),
      questions: data.questions.map((q) => {
        const type = ['quiz', 'truefalse', 'poll'].includes(q.type) ? q.type : 'quiz';
        const base = blankQuestion(type);
        const answers = Array.isArray(q.answers) ? q.answers : [];
        if (type === 'truefalse') {
          const trueCorrect = !(answers[0] && answers[0].correct === false);
          base.answers = [{ text: 'True', correct: trueCorrect }, { text: 'False', correct: !trueCorrect }];
        } else {
          base.answers = [0, 1, 2, 3].map((i) => ({ text: String((answers[i] && answers[i].text) || ''), correct: type === 'quiz' && !!(answers[i] && answers[i].correct) }));
        }
        return {
          ...base,
          text: String(q.text || ''),
          image: String(q.image || ''),
          timeLimit: Number(q.timeLimit) || 20,
          points: type === 'poll' ? 'none' : ['standard', 'double', 'none'].includes(q.points) ? q.points : 'standard',
        };
      }),
    };
  }

  window.addEventListener('beforeunload', (e) => {
    if (dirty) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  // ---------- load ----------

  (async function init() {
    if (quizId) {
      try {
        quiz = normalise(await api('/quizzes/' + encodeURIComponent(quizId)));
        $('#heading').textContent = 'Edit kapoot';
      } catch (err) {
        toast(err.message, true);
        quizId = null;
        history.replaceState(null, '', '/create');
      }
    }
    if (!quiz.questions.length) quiz.questions.push(blankQuestion('quiz'));
    render();
  })();
})();
