'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { io: connect } = require('socket.io-client');
const { createServer } = require('../server');

function once(socket, event) {
  return new Promise((resolve) => socket.once(event, resolve));
}
function emit(socket, event, payload) {
  return new Promise((resolve) => socket.emit(event, payload, resolve));
}

test('full live game: join, answer, reveal, leaderboard, podium', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kapoot-'));
  const { server, games, store } = createServer({ dataFile: path.join(dir, 'q.json'), introMs: 50 });
  await new Promise((r) => server.listen(0, r));
  const url = `http://localhost:${server.address().port}`;
  const sockets = [];
  const client = () => {
    const s = connect(url, { transports: ['websocket'], forceNew: true });
    sockets.push(s);
    return s;
  };
  t.after(() => {
    sockets.forEach((s) => s.close());
    games.stop();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  // REST: create a quiz
  const res = await fetch(url + '/api/quizzes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: 'Test',
      questions: [
        { type: 'quiz', text: '2+2?', timeLimit: 20, answers: [{ text: '3' }, { text: '4', correct: true }] },
        { type: 'poll', text: 'Cats or dogs?', timeLimit: 20, answers: [{ text: 'Cats' }, { text: 'Dogs' }] },
      ],
    }),
  });
  assert.strictEqual(res.status, 201);
  const quiz = await res.json();
  assert.ok(store.get(quiz.id));
  const bad = await fetch(url + '/api/quizzes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"title":""}' });
  assert.strictEqual(bad.status, 400);

  // Host creates a game
  const host = client();
  const created = await emit(host, 'host:create', { quizId: quiz.id });
  assert.ok(created.ok, created.error);
  assert.match(created.pin, /^\d{6}$/);

  // Starting with nobody is refused
  assert.strictEqual((await emit(host, 'host:start', {})).ok, false);

  // Players join
  const alice = client();
  const bob = client();
  const lobby = once(host, 'lobby:update');
  const a = await emit(alice, 'player:join', { pin: created.pin, name: 'Alice' });
  assert.ok(a.ok, a.error);
  assert.strictEqual((await lobby).players.length, 1);
  const b = await emit(bob, 'player:join', { pin: created.pin, name: 'Bob' });
  assert.ok(b.ok);
  const dupe = await emit(client(), 'player:join', { pin: created.pin, name: 'alice' });
  assert.strictEqual(dupe.ok, false, 'nicknames are unique (case-insensitive)');
  const wrongPin = await emit(client(), 'player:join', { pin: '000000', name: 'Zed' });
  assert.strictEqual(wrongPin.ok, false);

  // Question 1
  const aliceOpen = once(alice, 'question:open');
  const bobOpen = once(bob, 'question:open');
  const hostOpen = once(host, 'question:open');
  assert.ok((await emit(host, 'host:start', {})).ok);
  const q1 = await aliceOpen;
  await bobOpen;
  await hostOpen;
  assert.strictEqual(q1.answers.length, 2);
  assert.ok(!('correct' in q1.answers[0]), 'players never see which answer is correct');

  const reveal = once(host, 'question:reveal');
  const aliceResult = once(alice, 'question:result');
  const bobResult = once(bob, 'question:result');
  assert.ok((await emit(alice, 'player:answer', { choice: 1 })).ok);
  assert.strictEqual((await emit(alice, 'player:answer', { choice: 0 })).ok, false, 'one answer per question');
  assert.ok((await emit(bob, 'player:answer', { choice: 0 })).ok);
  // Everyone answered -> question ends early.
  const r = await reveal;
  assert.deepStrictEqual(r.counts, [1, 1]);
  const ar = await aliceResult;
  const br = await bobResult;
  assert.strictEqual(ar.correct, true);
  assert.ok(ar.points > 900 && ar.points <= 1000, `fast answer scores high (${ar.points})`);
  assert.strictEqual(ar.rank, 1);
  assert.strictEqual(br.correct, false);
  assert.strictEqual(br.points, 0);
  assert.strictEqual(br.rank, 2);

  // Leaderboard
  const lb = once(host, 'leaderboard');
  await emit(host, 'host:next', {});
  const board = await lb;
  assert.deepStrictEqual(board.top.map((p) => p.name), ['Alice', 'Bob']);

  // Alice reconnects mid-game and lands on the open question
  const alice2 = client();
  const intro2 = once(bob, 'question:open');
  await emit(host, 'host:next', {});
  await intro2;
  const replay = once(alice2, 'question:open');
  const rejoin = await emit(alice2, 'player:rejoin', { pin: created.pin, playerId: a.playerId });
  assert.ok(rejoin.ok, rejoin.error);
  const q2 = await replay;
  assert.strictEqual(q2.type, 'poll');

  // Poll: no points
  const reveal2 = once(host, 'question:reveal');
  await emit(alice2, 'player:answer', { choice: 1 });
  await emit(bob, 'player:answer', { choice: 1 });
  const r2 = await reveal2;
  assert.deepStrictEqual(r2.counts, [0, 2]);
  assert.strictEqual(r2.isLast, true);

  // Game over
  const over = once(host, 'game:over');
  const bobOver = once(bob, 'game:over');
  await emit(host, 'host:next', {});
  const final = await over;
  assert.strictEqual(final.standings[0].name, 'Alice');
  assert.strictEqual(final.standings[0].rank, 1);
  assert.strictEqual(final.history[a.playerId][0].correct, true);
  const bf = await bobOver;
  assert.strictEqual(bf.rank, 2);
  assert.strictEqual(bf.scoredQuestions, 1);
});

test('time limit ends a question even if nobody answers', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kapoot-'));
  const { server, games, store } = createServer({ dataFile: path.join(dir, 'q.json'), introMs: 10 });
  await new Promise((r) => server.listen(0, r));
  const url = `http://localhost:${server.address().port}`;
  const host = connect(url, { transports: ['websocket'], forceNew: true });
  const p = connect(url, { transports: ['websocket'], forceNew: true });
  t.after(() => {
    host.close();
    p.close();
    games.stop();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const quiz = await store.create({ title: 'T', questions: [{ text: 'Q', timeLimit: 5, answers: [{ text: 'a', correct: true }, { text: 'b' }] }] });
  // Shrink the limit below the validator minimum to keep the test fast.
  quiz.questions[0].timeLimit = 0.2;
  const g = await emit(host, 'host:create', { quizId: quiz.id });
  await emit(p, 'player:join', { pin: g.pin, name: 'Slow' });
  const result = once(p, 'question:result');
  await emit(host, 'host:start', {});
  const r = await result;
  assert.strictEqual(r.answered, false);
  assert.strictEqual(r.correct, false);
  assert.strictEqual(r.points, 0);
});
