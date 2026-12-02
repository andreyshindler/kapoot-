/* Kapoot! host screen: library -> lobby -> questions -> podium */
(function () {
  'use strict';
  const { $, h, show, toast, emit, api, store, answerTile, countdown, ordinal } = K;

  const socket = io();
  let session = store.get('host'); // { pin, hostToken, quizId }
  let players = [];
  let locked = false;
  let stopTimer = () => {};
  let lastOver = null;

  /** Game events only matter while this tab is hosting a game. */
  const onGame = (ev, fn) => socket.on(ev, (d) => { if (session) fn(d); });

  // ---------- library ----------

  async function showLibrary() {
    setMeta('', '');
    $('#btn-end').hidden = true;
    show('s-library');
    $('#solo-hint').hidden = location.hash !== '#solo';
    const root = $('#library');
    root.replaceChildren(h('p', { class: 'muted' }, 'Loading…'));
    try {
      const list = await api('/quizzes');
      if (!list.length) {
        root.replaceChildren(
          h('div', { class: 'card empty' }, h('p', null, 'No kapoots yet.'), h('a', { class: 'btn btn-pop', href: '/create' }, 'Create your first kapoot'))
        );
        return;
      }
      root.replaceChildren(...list.map(quizCard));
    } catch (err) {
      root.replaceChildren(h('p', { class: 'muted' }, 'Could not load kapoots: ' + err.message));
    }
  }

  function quizCard(q) {
    return h(
      'article',
      { class: 'card quiz-card' },
      h('span', { class: 'count' }, `${q.questionCount} question${q.questionCount === 1 ? '' : 's'}`),
      h('h3', null, q.title),
      h('p', null, q.description || ''),
      h(
        'div',
        { class: 'row' },
        h('button', { class: 'btn btn-pop btn-sm', type: 'button', onclick: () => hostQuiz(q.id) }, '▶ Host live'),
        h('a', { class: 'btn btn-sm', href: '/solo?id=' + encodeURIComponent(q.id) }, '🎯 Solo'),
        h('a', { class: 'btn btn-ghost btn-sm', href: '/create?id=' + encodeURIComponent(q.id) }, 'Edit'),
        h('button', {
          class: 'icon-btn', type: 'button', title: 'Delete', 'aria-label': 'Delete ' + q.title,
          onclick: async () => {
            if (!confirm(`Delete "${q.title}"? This can't be undone.`)) return;
            try { await api('/quizzes/' + encodeURIComponent(q.id), { method: 'DELETE' }); showLibrary(); } catch (err) { toast(err.message, true); }
          },
        }, '🗑')
      )
    );
  }

  async function hostQuiz(quizId) {
    const res = await emit(socket, 'host:create', { quizId });
    if (!res.ok) return toast(res.error, true);
    session = { pin: res.pin, hostToken: res.hostToken, quizId };
    store.set('host', session);
    enterGame(res);
    showLobby();
  }

  function enterGame(info) {
    setMeta(info.quiz.title, '');
    $('#btn-end').hidden = false;
    const url = `${location.origin}/play?pin=${info.pin}`;
    $('#lobby-pin').textContent = info.pin.replace(/(\d{3})(\d{3})/, '$1 $2');
    $('#join-host').textContent = location.host;
    $('#lobby-qr').src = '/api/qr?text=' + encodeURIComponent(url);
  }

  function setMeta(title, progress) {
    $('#meta-title').textContent = title;
    $('#meta-progress').textContent = progress;
  }

  // ---------- lobby ----------

  function showLobby() {
    renderLobby();
    show('s-lobby');
  }

  function renderLobby() {
    $('#lobby-count').textContent = players.length;
    $('#lobby-empty').hidden = players.length > 0;
    $('#btn-start').disabled = players.length === 0;
    $('#btn-lock').textContent = locked ? '🔒 Locked' : '🔓 Lock';
    $('#lobby-players').replaceChildren(
      ...players.map((p) =>
        h('button', {
          class: 'chip' + (p.connected ? '' : ' offline'), type: 'button', title: 'Remove ' + p.name,
          onclick: () => { if (confirm(`Remove ${p.name} from the game?`)) emit(socket, 'host:kick', { playerId: p.id }); },
        }, p.name)
      )
    );
  }

  $('#btn-start').addEventListener('click', async () => {
    const res = await emit(socket, 'host:start');
    if (!res.ok) toast(res.error, true);
  });
  $('#btn-lock').addEventListener('click', () => emit(socket, 'host:lock', { locked: !locked }));

  // ---------- game flow ----------

  async function next() {
    const res = await emit(socket, 'host:next');
    if (!res.ok) toast(res.error, true);
  }
  document.querySelectorAll('.next-btn').forEach((b) => b.addEventListener('click', next));
  $('#btn-skip').addEventListener('click', next);

  document.addEventListener('keydown', (e) => {
    if (e.target.matches('input, textarea, select') || e.repeat) return;
    if (e.key !== ' ' && e.key !== 'Enter' && e.key.toLowerCase() !== 'n') return;
    const active = document.querySelector('.screen.active');
    const btn = active && active.querySelector('.next-btn');
    if (btn) { e.preventDefault(); btn.click(); }
  });

  function progressLabel(d) {
    return `Question ${d.index + 1} of ${d.total}`;
  }

  function typeTag(d) {
    if (d.type === 'poll') return '📊 Poll - no wrong answers';
    if (d.points === 'double') return '⚡ Double points!';
    if (d.points === 'none') return 'No points for this one';
    if (d.type === 'truefalse') return 'True or false?';
    return '';
  }

  onGame('lobby:update', (d) => {
    players = d.players;
    locked = d.locked;
    renderLobby();
  });

  onGame('question:intro', (d) => {
    stopTimer();
    setMeta(metaTitle(), progressLabel(d));
    $('#intro-num').textContent = progressLabel(d);
    $('#intro-text').textContent = d.text;
    $('#intro-tag').textContent = typeTag(d);
    const bar = $('#intro-progress');
    bar.classList.remove('run');
    bar.style.setProperty('--dur', d.introMs + 'ms');
    void bar.offsetWidth; // restart animation
    bar.classList.add('run');
    show('s-intro');
  });

  onGame('question:open', (d) => {
    stopTimer();
    setMeta(metaTitle(), progressLabel(d));
    $('#q-text').textContent = d.text;
    $('#q-media').replaceChildren(
      d.image ? h('img', { class: 'q-image', src: d.image, alt: '' }) : h('div', { class: 'q-image-placeholder', 'aria-hidden': 'true' }, d.type === 'poll' ? '📊' : '🤔')
    );
    $('#q-answers').replaceChildren(...d.answers.map((a, i) => answerTile(i, a.text)));
    $('#q-count').textContent = '0';
    stopTimer = countdown($('#q-timer'), d.remainingMs, d.timeLimit * 1000);
    show('s-question');
  });

  onGame('answer:count', (d) => {
    $('#q-count').textContent = d.count;
  });

  onGame('question:reveal', (d) => {
    stopTimer();
    setMeta(metaTitle(), progressLabel(d));
    $('#r-text').textContent = d.text;
    const isPoll = d.type === 'poll';
    const max = Math.max(1, ...d.counts);
    const chart = $('#r-chart');
    chart.replaceChildren(
      ...d.answers.map((a, i) => {
        const bar = h('div', { class: 'bar' });
        requestAnimationFrame(() => requestAnimationFrame(() => { bar.style.height = Math.max(3, (d.counts[i] / max) * 100) + '%'; }));
        return h('div', { class: 'bar-col' + (!isPoll && !a.correct ? ' dim' : ''), dataset: { i: String(i) } },
          h('div', { class: 'n' }, !isPoll && a.correct ? '✓ ' : '', String(d.counts[i])),
          bar);
      })
    );
    $('#r-answers').replaceChildren(
      ...d.answers.map((a, i) => answerTile(i, a.text, { dim: !isPoll && !a.correct, mark: isPoll ? '' : a.correct ? '✓' : '✗' }))
    );
    const correctCount = isPoll ? 0 : d.answers.reduce((n, a, i) => n + (a.correct ? d.counts[i] : 0), 0);
    $('#r-summary').textContent = isPoll
      ? `${d.answered} of ${players.length} voted`
      : `${correctCount} of ${players.length} got it right`;
    $('#s-reveal .next-btn').textContent = d.isLast ? 'Final results 🏆' : 'Next';
    show('s-reveal');
  });

  onGame('leaderboard', (d) => {
    setMeta(metaTitle(), progressLabel(d));
    $('#lb-list').replaceChildren(
      ...d.top.map((p, i) =>
        h('li', { style: `animation-delay:${i * 90}ms` },
          h('span', { class: 'rk' }, String(p.rank)),
          h('span', { class: 'nm' }, p.name),
          p.lastPoints ? h('span', { class: 'gain' }, '+' + p.lastPoints) : null,
          h('span', null, p.score.toLocaleString()))
      )
    );
    show('s-leaderboard');
  });

  onGame('game:over', (d) => {
    stopTimer();
    lastOver = d;
    setMeta(d.title, 'Final results');
    const top = d.standings.slice(0, 3);
    const order = [1, 0, 2]; // 2nd, 1st, 3rd
    $('#podium').replaceChildren(
      ...order.map((idx) => {
        const p = top[idx];
        return h('div', { class: 'step p' + (idx + 1) + (p ? '' : ' empty') },
          h('span', { class: 'who' }, p ? p.name : ''),
          h('span', { class: 'pts' }, p ? p.score.toLocaleString() + ' pts' : ''),
          h('div', { class: 'block' }, p ? String(idx + 1) : ''));
      })
    );
    renderResultsTable(d);
    show('s-over');
  });

  onGame('game:closed', (d) => {
    stopTimer();
    if (d && d.reason) toast(d.reason);
    leaveGame();
  });

  function metaTitle() {
    return $('#meta-title').textContent;
  }

  function renderResultsTable(d) {
    const scored = d.questions.filter((q) => q.type !== 'poll').length;
    $('#results').replaceChildren(
      h('thead', null, h('tr', null, h('th', null, 'Rank'), h('th', null, 'Player'), h('th', null, 'Score'), h('th', null, 'Correct'), h('th', null, 'Accuracy'))),
      h('tbody', null,
        ...d.standings.map((p) =>
          h('tr', null,
            h('td', null, ordinal(p.rank)),
            h('td', null, p.name),
            h('td', null, p.score.toLocaleString()),
            h('td', null, `${p.correctCount} / ${scored}`),
            h('td', null, scored ? Math.round((p.correctCount / scored) * 100) + '%' : '-'))
        ))
    );
  }

  $('#btn-csv').addEventListener('click', () => {
    if (!lastOver) return;
    const d = lastOver;
    const head = ['Rank', 'Player', 'Score', 'Correct'];
    d.questions.forEach((q, i) => head.push(`Q${i + 1}: ${q.text}`, `Q${i + 1} result`, `Q${i + 1} points`, `Q${i + 1} seconds`));
    const rows = d.standings.map((p) => {
      const hist = d.history[p.id] || [];
      const row = [p.rank, p.name, p.score, p.correctCount];
      d.questions.forEach((q, i) => {
        const r = hist[i];
        const answer = r && r.choice !== null ? q.answers[r.choice].text : '(no answer)';
        const result = !r || r.choice === null ? 'no answer' : q.type === 'poll' ? 'poll' : r.correct ? 'correct' : 'incorrect';
        row.push(answer, result, r ? r.points : 0, r && r.elapsedMs !== null ? (r.elapsedMs / 1000).toFixed(1) : '');
      });
      return row;
    });
    const csv = [head, ...rows].map((r) => r.map(K.csvCell).join(',')).join('\r\n');
    const safeTitle = d.title.replace(/[^\w-]+/g, '-').replace(/^-|-$/g, '') || 'kapoot';
    K.download(`${safeTitle}-results.csv`, '﻿' + csv, 'text/csv');
  });

  $('#btn-again').addEventListener('click', () => {
    const quizId = session && session.quizId;
    leaveGame(true);
    if (quizId) hostQuiz(quizId);
  });
  $('#btn-library').addEventListener('click', () => leaveGame());
  $('#btn-end').addEventListener('click', async () => {
    if (!session) return;
    if (lastOver || confirm('End this game for everyone?')) {
      await emit(socket, 'host:end');
      leaveGame();
    }
  });

  function leaveGame(silent) {
    store.del('host');
    session = null;
    players = [];
    lastOver = null;
    if (!silent) showLibrary();
  }

  $('#btn-fullscreen').addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {});
  });

  // ---------- connection ----------

  socket.on('connect', async () => {
    if (!session) return;
    const res = await emit(socket, 'host:rejoin', session);
    if (res.ok && res.state === 'ended' && /^#(library|solo)$/.test(location.hash)) {
      leaveGame(); // finished game + explicit trip to the library: don't resurrect the podium
      return;
    }
    if (!res.ok) {
      toast('That game is no longer running');
      leaveGame();
      return;
    }
    enterGame(res);
    if (!document.querySelector('.screen.active') || $('#s-library').classList.contains('active')) showLobby();
  });
  socket.on('disconnect', () => {
    if (session) toast('Connection lost - reconnecting…', true);
  });

  if (session) show('s-lobby');
  else showLibrary();
  window.addEventListener('hashchange', () => { if (!session) showLibrary(); });
})();
