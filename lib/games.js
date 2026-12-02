'use strict';

const crypto = require('crypto');
const { computePoints } = require('../public/js/scoring');

const NAME_MAX = 16;
const MAX_PLAYERS = 250;
const HOST_GRACE_MS = 5 * 60 * 1000; // keep a game alive this long after the host drops
const ENDED_TTL_MS = 30 * 60 * 1000; // keep finished games around for late reconnects
const IDLE_TTL_MS = 3 * 60 * 60 * 1000; // drop abandoned games

class GameError extends Error {}

function cleanName(name) {
  if (typeof name !== 'string') return '';
  // Strip control characters, collapse whitespace.
  return name.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
}

/**
 * One live game. All state is authoritative on the server; clients only render
 * what they're sent. Every view sent to the host or a player is remembered so a
 * reconnecting client lands back on the right screen.
 */
class Game {
  constructor({ pin, quiz, io, introMs, onClose }) {
    this.pin = pin;
    this.quiz = quiz;
    this.io = io;
    this.introMs = introMs;
    this.onClose = onClose;
    this.hostToken = crypto.randomBytes(16).toString('hex');
    this.hostSocketId = null;
    this.hostView = null;
    this.hostLeftAt = null;
    this.players = new Map();
    this.state = 'lobby'; // lobby | intro | question | reveal | leaderboard | ended
    this.locked = false;
    this.qIndex = -1;
    this.answers = new Map();
    this.startedAt = 0;
    this.timer = null;
    this.endedAt = null;
    this.lastActivity = Date.now();
  }

  get question() {
    return this.quiz.questions[this.qIndex];
  }

  get total() {
    return this.quiz.questions.length;
  }

  touch() {
    this.lastActivity = Date.now();
  }

  // ---------- messaging ----------

  sendHost(ev, data, { remember = true } = {}) {
    if (remember) this.hostView = { ev, data };
    if (this.hostSocketId) this.io.to(this.hostSocketId).emit(ev, data);
  }

  sendPlayer(p, ev, data, { remember = true } = {}) {
    if (remember) p.view = { ev, data };
    if (p.socketId) this.io.to(p.socketId).emit(ev, data);
  }

  sendAllPlayers(ev, dataFor) {
    for (const p of this.players.values()) {
      this.sendPlayer(p, ev, typeof dataFor === 'function' ? dataFor(p) : dataFor);
    }
  }

  // ---------- host ----------

  attachHost(socket) {
    this.hostSocketId = socket.id;
    this.hostLeftAt = null;
    socket.data.role = 'host';
    socket.data.pin = this.pin;
    this.touch();
  }

  hostDisconnected() {
    this.hostSocketId = null;
    this.hostLeftAt = Date.now();
  }

  /** Re-send whatever the host should currently be looking on (after reconnect). */
  replayHost() {
    this.sendHost('lobby:update', this.lobbyPayload(), { remember: false });
    if (this.state === 'question') {
      this.sendHost('question:open', this.openPayload());
      this.sendHost('answer:count', this.answerCount(), { remember: false });
    } else if (this.hostView) {
      this.sendHost(this.hostView.ev, this.hostView.data);
    }
  }

  hostInfo() {
    return {
      pin: this.pin,
      hostToken: this.hostToken,
      state: this.state,
      quiz: { id: this.quiz.id, title: this.quiz.title, questionCount: this.total },
    };
  }

  // ---------- players ----------

  lobbyPayload() {
    return {
      locked: this.locked,
      state: this.state,
      players: [...this.players.values()].map((p) => ({ id: p.id, name: p.name, connected: p.connected })),
    };
  }

  emitLobby() {
    this.sendHost('lobby:update', this.lobbyPayload(), { remember: false });
  }

  addPlayer(rawName, socket) {
    if (this.state === 'ended') throw new GameError('This game has already finished');
    if (this.locked) throw new GameError('The host has locked this game');
    const name = cleanName(rawName);
    if (!name) throw new GameError('Pick a nickname');
    const lower = name.toLowerCase();
    for (const p of this.players.values()) {
      if (p.name.toLowerCase() === lower) throw new GameError('That nickname is taken - try another');
    }
    if (this.players.size >= MAX_PLAYERS) throw new GameError('This game is full');

    const player = {
      id: crypto.randomBytes(9).toString('base64url'),
      name,
      score: 0,
      streak: 0,
      lastPoints: 0,
      correctCount: 0,
      history: [],
      socketId: null,
      connected: false,
      view: null,
    };
    this.players.set(player.id, player);
    this.attachPlayer(player, socket);
    if (this.state !== 'lobby') {
      this.sendPlayer(player, 'player:waiting', { message: 'You’re in! You’ll join from the next question.' });
    } else {
      this.sendPlayer(player, 'player:waiting', { message: 'You’re in! Look for your name on the big screen.' });
    }
    this.emitLobby();
    return player;
  }

  attachPlayer(player, socket) {
    player.socketId = socket.id;
    player.connected = true;
    socket.data.role = 'player';
    socket.data.pin = this.pin;
    socket.data.playerId = player.id;
    this.touch();
  }

  rejoinPlayer(playerId, socket) {
    const player = this.players.get(playerId);
    if (!player) throw new GameError('We couldn’t find you in this game');
    if (player.socketId && player.socketId !== socket.id) {
      // Same player opened a new connection: retire the old socket.
      const old = this.io.sockets.sockets.get(player.socketId);
      if (old) {
        old.data.playerId = null;
        old.emit('player:replaced');
      }
    }
    this.attachPlayer(player, socket);
    this.replayPlayer(player);
    this.emitLobby();
    return player;
  }

  replayPlayer(p) {
    if (this.state === 'question') {
      if (this.answers.has(p.id)) this.sendPlayer(p, 'answer:locked', { index: this.qIndex });
      else this.sendPlayer(p, 'question:open', this.openPayload());
    } else if (p.view) {
      this.sendPlayer(p, p.view.ev, p.view.data);
    } else {
      this.sendPlayer(p, 'player:waiting', { message: 'You’re in!' });
    }
  }

  playerDisconnected(playerId, socketId) {
    const p = this.players.get(playerId);
    if (!p || p.socketId !== socketId) return;
    p.connected = false;
    p.socketId = null;
    this.emitLobby();
    if (this.state === 'question') {
      this.sendHost('answer:count', this.answerCount(), { remember: false });
      this.maybeEndEarly();
    }
  }

  kick(playerId) {
    const p = this.players.get(playerId);
    if (!p) return;
    if (p.socketId) {
      const s = this.io.sockets.sockets.get(p.socketId);
      this.io.to(p.socketId).emit('player:kicked');
      if (s) s.data.playerId = null;
    }
    this.players.delete(playerId);
    this.answers.delete(playerId);
    this.emitLobby();
    if (this.state === 'question') {
      this.sendHost('answer:count', this.answerCount(), { remember: false });
      this.maybeEndEarly();
    }
  }

  setLocked(locked) {
    this.locked = !!locked;
    this.emitLobby();
  }

  // ---------- game flow ----------

  start() {
    if (this.state !== 'lobby') throw new GameError('The game has already started');
    if (this.players.size === 0) throw new GameError('Wait for at least one player to join');
    this.beginQuestion(0);
  }

  /** Host pressed "Next" - advance to whatever comes after the current phase. */
  next() {
    this.touch();
    switch (this.state) {
      case 'question':
        return this.endQuestion();
      case 'reveal':
        if (this.qIndex >= this.total - 1) return this.finish();
        return this.showLeaderboard();
      case 'leaderboard':
        return this.beginQuestion(this.qIndex + 1);
      default:
        return undefined;
    }
  }

  questionHeader() {
    const q = this.question;
    return {
      index: this.qIndex,
      total: this.total,
      type: q.type,
      text: q.text,
      image: q.image,
      timeLimit: q.timeLimit,
      points: q.points,
    };
  }

  beginQuestion(index) {
    clearTimeout(this.timer);
    this.qIndex = index;
    this.state = 'intro';
    this.answers = new Map();
    const payload = { ...this.questionHeader(), introMs: this.introMs };
    this.sendHost('question:intro', payload);
    this.sendAllPlayers('question:intro', payload);
    this.timer = setTimeout(() => this.openQuestion(), this.introMs);
  }

  openPayload() {
    const q = this.question;
    const limitMs = q.timeLimit * 1000;
    return {
      ...this.questionHeader(),
      remainingMs: Math.max(0, limitMs - (Date.now() - this.startedAt)),
      answers: q.answers.map((a) => ({ text: a.text })), // never leak correctness
    };
  }

  openQuestion() {
    this.state = 'question';
    this.startedAt = Date.now();
    const payload = this.openPayload();
    this.sendHost('question:open', payload);
    this.sendHost('answer:count', this.answerCount(), { remember: false });
    this.sendAllPlayers('question:open', payload);
    // Small grace period so answers sent right at 0s still count.
    this.timer = setTimeout(() => this.endQuestion(), this.question.timeLimit * 1000 + 300);
  }

  answerCount() {
    let expected = 0;
    for (const p of this.players.values()) if (p.connected || this.answers.has(p.id)) expected++;
    return { count: this.answers.size, total: expected };
  }

  submitAnswer(playerId, choice) {
    if (this.state !== 'question') throw new GameError('Too late - time’s up!');
    const p = this.players.get(playerId);
    if (!p) throw new GameError('You’re not in this game');
    if (this.answers.has(playerId)) throw new GameError('You already answered');
    const q = this.question;
    if (!Number.isInteger(choice) || choice < 0 || choice >= q.answers.length) {
      throw new GameError('That isn’t a valid answer');
    }
    const elapsed = Math.min(Date.now() - this.startedAt, q.timeLimit * 1000);
    this.answers.set(playerId, { choice, elapsed });
    this.sendPlayer(p, 'answer:locked', { index: this.qIndex });
    this.sendHost('answer:count', this.answerCount(), { remember: false });
    this.maybeEndEarly();
  }

  maybeEndEarly() {
    if (this.state !== 'question') return;
    const { count, total } = this.answerCount();
    if (total > 0 && count >= total) {
      // Defer so the answering client's ack arrives before the reveal.
      setImmediate(() => this.endQuestion());
    }
  }

  endQuestion() {
    if (this.state !== 'question') return;
    clearTimeout(this.timer);
    this.state = 'reveal';
    const q = this.question;
    const limitMs = q.timeLimit * 1000;
    const counts = q.answers.map(() => 0);
    const isPoll = q.type === 'poll';

    for (const p of this.players.values()) {
      const a = this.answers.get(p.id);
      if (a) counts[a.choice]++;
      let correct = null;
      let points = 0;
      if (!isPoll) {
        correct = !!a && q.answers[a.choice].correct;
        if (correct) {
          p.streak += 1;
          p.correctCount += 1;
          points = computePoints({ correct, elapsedMs: a.elapsed, timeLimitMs: limitMs, pointsMode: q.points, streak: p.streak });
        } else {
          p.streak = 0;
        }
      }
      p.score += points;
      p.lastPoints = points;
      p.history[this.qIndex] = { choice: a ? a.choice : null, correct, points, elapsedMs: a ? a.elapsed : null };
    }

    const ranks = this.ranks();
    const isLast = this.qIndex >= this.total - 1;
    this.sendHost('question:reveal', {
      ...this.questionHeader(),
      answers: q.answers.map((a) => ({ text: a.text, correct: a.correct })),
      counts,
      answered: this.answers.size,
      isLast,
    });
    const correctAnswers = q.answers.filter((a) => a.correct).map((a) => a.text);
    this.sendAllPlayers('question:result', (p) => {
      const h = p.history[this.qIndex];
      return {
        index: this.qIndex,
        total: this.total,
        type: q.type,
        answered: h.choice !== null,
        choice: h.choice,
        correct: h.correct,
        points: h.points,
        score: p.score,
        streak: p.streak,
        rank: ranks.get(p.id),
        players: this.players.size,
        correctAnswers,
      };
    });
  }

  /** Map of playerId -> rank (1-based, ties share a rank). */
  ranks() {
    const sorted = this.standings();
    const map = new Map();
    sorted.forEach((s) => map.set(s.id, s.rank));
    return map;
  }

  standings() {
    const list = [...this.players.values()].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
    let rank = 0;
    let prev = null;
    return list.map((p, i) => {
      if (p.score !== prev) {
        rank = i + 1;
        prev = p.score;
      }
      return { id: p.id, name: p.name, score: p.score, lastPoints: p.lastPoints, streak: p.streak, correctCount: p.correctCount, rank };
    });
  }

  showLeaderboard() {
    this.state = 'leaderboard';
    this.sendHost('leaderboard', {
      index: this.qIndex,
      total: this.total,
      top: this.standings().slice(0, 5),
    });
  }

  finish() {
    clearTimeout(this.timer);
    this.state = 'ended';
    this.endedAt = Date.now();
    const standings = this.standings();
    const byId = new Map(standings.map((s) => [s.id, s]));
    const scoredQuestions = this.quiz.questions.filter((q) => q.type !== 'poll').length;

    this.sendHost('game:over', {
      title: this.quiz.title,
      standings,
      questions: this.quiz.questions.map((q) => ({
        type: q.type,
        text: q.text,
        answers: q.answers.map((a) => ({ text: a.text, correct: a.correct })),
      })),
      history: Object.fromEntries([...this.players.values()].map((p) => [p.id, p.history])),
    });
    this.sendAllPlayers('game:over', (p) => {
      const s = byId.get(p.id);
      return {
        rank: s.rank,
        score: s.score,
        players: standings.length,
        correctCount: s.correctCount,
        scoredQuestions,
        podium: standings.slice(0, 3).map(({ name, score, rank }) => ({ name, score, rank })),
      };
    });
  }

  close(reason) {
    clearTimeout(this.timer);
    for (const p of this.players.values()) {
      if (p.socketId) this.io.to(p.socketId).emit('game:closed', { reason });
    }
    if (this.hostSocketId) this.io.to(this.hostSocketId).emit('game:closed', { reason });
    this.state = 'ended';
    if (this.onClose) this.onClose(this);
  }
}

class GameManager {
  constructor(io, { introMs = 4000 } = {}) {
    this.io = io;
    this.introMs = introMs;
    this.games = new Map();
    this.sweeper = setInterval(() => this.sweep(), 60 * 1000);
    this.sweeper.unref();
  }

  newPin() {
    for (let i = 0; i < 1000; i++) {
      const pin = String(crypto.randomInt(100000, 1000000));
      if (!this.games.has(pin)) return pin;
    }
    throw new GameError('Server is busy, try again');
  }

  create(quiz) {
    const pin = this.newPin();
    const game = new Game({
      pin,
      quiz: JSON.parse(JSON.stringify(quiz)), // snapshot: edits don't affect a running game
      io: this.io,
      introMs: this.introMs,
      onClose: (g) => this.games.delete(g.pin),
    });
    this.games.set(pin, game);
    return game;
  }

  get(pin) {
    return this.games.get(String(pin || '').trim()) || null;
  }

  require(pin) {
    const game = this.get(pin);
    if (!game) throw new GameError('No game found with that PIN');
    return game;
  }

  sweep(now = Date.now()) {
    for (const game of this.games.values()) {
      if (game.endedAt && now - game.endedAt > ENDED_TTL_MS) game.close('This game has finished');
      else if (!game.endedAt && game.hostLeftAt && now - game.hostLeftAt > HOST_GRACE_MS) game.close('The host left the game');
      else if (now - game.lastActivity > IDLE_TTL_MS) game.close('This game timed out');
    }
  }

  stop() {
    clearInterval(this.sweeper);
    for (const game of this.games.values()) clearTimeout(game.timer);
  }
}

module.exports = { Game, GameManager, GameError, cleanName };
