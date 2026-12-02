/* Kapoot! player (phone) screen */
(function () {
  'use strict';
  const { $, h, show, toast, emit, store, answerTile, countdown, ordinal } = K;

  const socket = io();
  const urlPin = new URLSearchParams(location.search).get('pin') || '';
  let session = store.get('player'); // { pin, playerId, name }
  if (session && urlPin && session.pin !== urlPin) session = null;
  let stopTimer = () => {};
  let answering = false;

  // ---------- join ----------

  if (urlPin) $('#join-pin').value = urlPin;
  (urlPin ? $('#join-name') : $('#join-pin')).focus();

  $('#join-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const pin = $('#join-pin').value.replace(/\D/g, '');
    const name = $('#join-name').value.trim();
    if (pin.length !== 6) return toast('A game PIN has 6 digits', true);
    if (!name) return toast('Pick a nickname', true);
    const btn = e.submitter || $('#join-form button');
    btn.disabled = true;
    const res = await emit(socket, 'player:join', { pin, name });
    btn.disabled = false;
    if (!res.ok) return toast(res.error, true);
    session = { pin: res.pin, playerId: res.playerId, name: res.name };
    store.set('player', session);
    history.replaceState(null, '', '/play?pin=' + res.pin);
    joined(res);
  });

  function joined(info) {
    $('#bar').hidden = false;
    $('#bar-name').textContent = info.name;
    document.title = `${info.title} · Kapoot!`;
  }

  // ---------- game events ----------

  socket.on('player:waiting', (d) => {
    stopTimer();
    $('#wait-msg').textContent = d.message || 'You’re in!';
    $('#wait-sub').textContent = 'Hang tight - the game will start soon.';
    show('s-wait');
  });

  socket.on('question:intro', (d) => {
    stopTimer();
    $('#bar-progress').textContent = `${d.index + 1} / ${d.total}`;
    $('#intro-num').textContent = `Question ${d.index + 1} of ${d.total}`;
    $('#intro-text').textContent = d.text;
    $('#intro-tag').textContent = d.type === 'poll' ? '📊 Poll' : d.points === 'double' ? '⚡ Double points!' : d.type === 'truefalse' ? 'True or false?' : '';
    const bar = $('#intro-progress');
    bar.classList.remove('run');
    bar.style.setProperty('--dur', d.introMs + 'ms');
    void bar.offsetWidth;
    bar.classList.add('run');
    show('s-intro');
  });

  socket.on('question:open', (d) => {
    stopTimer();
    answering = false;
    $('#bar-progress').textContent = `${d.index + 1} / ${d.total}`;
    $('#a-text').textContent = d.text;
    const grid = $('#a-answers');
    grid.classList.toggle('two', d.answers.length === 2);
    grid.replaceChildren(...d.answers.map((a, i) => answerTile(i, a.text, { onClick: () => answer(i) })));
    stopTimer = countdown($('#a-timer'), d.remainingMs, d.timeLimit * 1000, () => {
      grid.querySelectorAll('button').forEach((b) => (b.disabled = true));
    });
    show('s-answer');
  });

  async function answer(choice) {
    if (answering) return;
    answering = true;
    $('#a-answers').querySelectorAll('button').forEach((b, i) => {
      b.disabled = true;
      if (i !== choice) b.classList.add('dim');
    });
    if (navigator.vibrate) navigator.vibrate(30);
    const res = await emit(socket, 'player:answer', { choice });
    if (!res.ok) {
      toast(res.error, true);
      answering = false;
    }
  }

  socket.on('answer:locked', () => {
    stopTimer();
    show('s-locked');
  });

  socket.on('question:result', (d) => {
    stopTimer();
    const screen = $('#s-result');
    screen.classList.remove('correct', 'wrong');
    $('#bar-score').textContent = d.score.toLocaleString();
    $('#r-points').hidden = false;
    $('#r-streak').textContent = '';
    $('#r-correct').textContent = '';

    if (d.type === 'poll') {
      $('#r-icon').textContent = d.answered ? '🗳️' : '⏰';
      $('#r-title').textContent = d.answered ? 'Thanks for voting!' : 'Time’s up';
      $('#r-points').hidden = true;
    } else if (d.correct) {
      screen.classList.add('correct');
      $('#r-icon').textContent = '🎉';
      $('#r-title').textContent = 'Correct!';
      $('#r-points').textContent = '+' + d.points.toLocaleString();
      if (d.streak >= 2) $('#r-streak').textContent = `🔥 Answer streak: ${d.streak}`;
      if (navigator.vibrate) navigator.vibrate([40, 40, 40]);
    } else {
      screen.classList.add('wrong');
      $('#r-icon').textContent = d.answered ? '😬' : '⏰';
      $('#r-title').textContent = d.answered ? 'Not quite' : 'Time’s up';
      $('#r-points').textContent = '+0';
      if (d.correctAnswers.length) {
        $('#r-correct').textContent = `Correct answer${d.correctAnswers.length > 1 ? 's' : ''}: ${d.correctAnswers.join(', ')}`;
      }
      if (navigator.vibrate) navigator.vibrate(200);
    }
    $('#r-rank').textContent = `You’re in ${ordinal(d.rank)} place`;
    show('s-result');
  });

  socket.on('game:over', (d) => {
    stopTimer();
    $('#bar-score').textContent = d.score.toLocaleString();
    $('#bar-progress').textContent = 'Finished';
    $('#o-icon').textContent = d.rank === 1 ? '🏆' : d.rank <= 3 ? '🥳' : '👏';
    $('#o-rank').textContent = d.rank <= 3 ? `${ordinal(d.rank)} place!` : `You finished ${ordinal(d.rank)}`;
    $('#o-score').textContent = d.score.toLocaleString() + ' pts';
    $('#o-correct').textContent = d.scoredQuestions
      ? `${d.correctCount} of ${d.scoredQuestions} correct · ${d.players} players`
      : `${d.players} players`;
    $('#o-podium').replaceChildren(
      ...d.podium.map((p) => h('li', null, h('span', { class: 'rk' }, String(p.rank)), h('span', { class: 'nm' }, p.name), h('span', null, p.score.toLocaleString())))
    );
    show('s-over');
  });

  function gone(message) {
    stopTimer();
    store.del('player');
    session = null;
    $('#bar').hidden = true;
    $('#gone-msg').textContent = message;
    show('s-gone');
  }

  socket.on('player:kicked', () => gone('The host removed you from the game'));
  socket.on('player:replaced', () => gone('You opened this game somewhere else'));
  socket.on('game:closed', (d) => gone((d && d.reason) || 'The game has ended'));

  // ---------- connection ----------

  socket.on('connect', async () => {
    if (!session) {
      if (!document.querySelector('.screen.active')) show('s-join');
      return;
    }
    const res = await emit(socket, 'player:rejoin', session);
    if (!res.ok) {
      store.del('player');
      session = null;
      $('#bar').hidden = true;
      show('s-join');
      toast(res.error, true);
      return;
    }
    joined(res);
  });

  socket.on('disconnect', () => {
    if (session) toast('Connection lost - reconnecting…', true);
  });

  if (session) {
    $('#wait-msg').textContent = 'Reconnecting…';
    show('s-wait');
  } else {
    show('s-join');
  }
})();
