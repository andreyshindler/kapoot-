'use strict';

const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const QRCode = require('qrcode');
const { QuizStore } = require('./lib/store');
const { GameManager, GameError } = require('./lib/games');
const { ValidationError } = require('./lib/quiz');

function createServer({
  dataFile = process.env.KAPOOT_DATA || path.join(__dirname, 'data', 'quizzes.json'),
  seedFile = path.join(__dirname, 'data', 'sample-quizzes.json'),
  introMs = Number(process.env.KAPOOT_INTRO_MS) || 4000,
} = {}) {
  const app = express();
  const server = http.createServer(app);
  const io = new Server(server, { maxHttpBufferSize: 1e5 });
  const store = new QuizStore(dataFile, seedFile);
  const games = new GameManager(io, { introMs });

  app.disable('x-powered-by');
  app.get('/healthz', (req, res) => res.json({ ok: true, games: games.games.size }));
  app.use(express.json({ limit: '512kb' }));
  app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

  // ---------- REST: quiz library ----------
  const api = express.Router();
  api.get('/quizzes', (req, res) => res.json(store.list()));
  api.get('/quizzes/:id', (req, res) => {
    const quiz = store.get(req.params.id);
    return quiz ? res.json(quiz) : res.status(404).json({ error: 'Kapoot not found' });
  });
  api.post('/quizzes', async (req, res, next) => {
    try {
      res.status(201).json(await store.create(req.body));
    } catch (err) {
      next(err);
    }
  });
  api.put('/quizzes/:id', async (req, res, next) => {
    try {
      const quiz = await store.update(req.params.id, req.body);
      return quiz ? res.json(quiz) : res.status(404).json({ error: 'Kapoot not found' });
    } catch (err) {
      return next(err);
    }
  });
  api.delete('/quizzes/:id', async (req, res) => {
    const ok = await store.remove(req.params.id);
    return ok ? res.status(204).end() : res.status(404).json({ error: 'Kapoot not found' });
  });
  api.get('/games/:pin', (req, res) => {
    const game = games.get(req.params.pin);
    if (!game || game.state === 'ended') return res.status(404).json({ error: 'No game found with that PIN' });
    return res.json({ pin: game.pin, title: game.quiz.title, state: game.state, locked: game.locked });
  });
  api.get('/qr', async (req, res) => {
    const text = String(req.query.text || '');
    if (!text || text.length > 300) return res.status(400).end();
    const svg = await QRCode.toString(text, { type: 'svg', margin: 1, color: { dark: '#0b1226', light: '#ffffff' } });
    res.type('image/svg+xml').set('Cache-Control', 'public, max-age=3600').send(svg);
  });
  app.use('/api', api);

  app.use((err, req, res, next) => {
    if (err instanceof ValidationError) return res.status(400).json({ error: err.message, errors: err.errors });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON' });
    console.error(err);
    return res.status(500).json({ error: 'Something went wrong' });
  });

  // ---------- Socket.IO: live games ----------
  io.on('connection', (socket) => {
    // Wrap every handler: validate the ack, turn GameErrors into friendly replies.
    const on = (event, handler) => {
      socket.on(event, async (payload, ack) => {
        if (typeof payload === 'function') {
          ack = payload;
          payload = {};
        }
        const reply = typeof ack === 'function' ? ack : () => {};
        try {
          const result = await handler(payload || {});
          reply({ ok: true, ...(result || {}) });
        } catch (err) {
          if (!(err instanceof GameError)) console.error(`Error in ${event}:`, err);
          reply({ ok: false, error: err instanceof GameError ? err.message : 'Something went wrong' });
        }
      });
    };

    const hostGame = () => {
      const game = games.get(socket.data.pin);
      if (!game || socket.data.role !== 'host' || game.hostSocketId !== socket.id) {
        throw new GameError('You are not hosting a game');
      }
      return game;
    };

    const playerGame = () => {
      const game = games.get(socket.data.pin);
      if (!game || socket.data.role !== 'player' || !socket.data.playerId) throw new GameError('You are not in a game');
      return game;
    };

    // Host
    on('host:create', ({ quizId }) => {
      const quiz = store.get(quizId);
      if (!quiz) throw new GameError('Kapoot not found');
      const game = games.create(quiz);
      game.attachHost(socket);
      game.emitLobby();
      return game.hostInfo();
    });
    on('host:rejoin', ({ pin, hostToken }) => {
      const game = games.require(pin);
      if (!hostToken || hostToken !== game.hostToken) throw new GameError('Not allowed');
      if (game.hostSocketId && game.hostSocketId !== socket.id) {
        io.to(game.hostSocketId).emit('game:closed', { reason: 'This game was opened in another window' });
      }
      game.attachHost(socket);
      setImmediate(() => game.replayHost());
      return game.hostInfo();
    });
    on('host:start', () => hostGame().start());
    on('host:next', () => hostGame().next());
    on('host:kick', ({ playerId }) => hostGame().kick(playerId));
    on('host:lock', ({ locked }) => hostGame().setLocked(locked));
    on('host:end', () => hostGame().close('The host ended the game'));

    // Player
    on('player:join', ({ pin, name }) => {
      const game = games.require(pin);
      const player = game.addPlayer(name, socket);
      return { pin: game.pin, playerId: player.id, name: player.name, title: game.quiz.title };
    });
    on('player:rejoin', ({ pin, playerId }) => {
      const game = games.require(pin);
      const player = game.rejoinPlayer(playerId, socket);
      return { pin: game.pin, playerId: player.id, name: player.name, title: game.quiz.title };
    });
    on('player:answer', ({ choice }) => playerGame().submitAnswer(socket.data.playerId, choice));

    socket.on('disconnect', () => {
      const game = games.get(socket.data.pin);
      if (!game) return;
      if (socket.data.role === 'host' && game.hostSocketId === socket.id) game.hostDisconnected();
      if (socket.data.role === 'player' && socket.data.playerId) game.playerDisconnected(socket.data.playerId, socket.id);
    });
  });

  return { app, server, io, store, games };
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const { server, io, games, store } = createServer();
  server.listen(port, () => {
    console.log(`Kapoot! is live on http://localhost:${port}`);
  });

  // `docker stop` sends SIGTERM: finish pending quiz writes, then exit cleanly.
  let stopping = false;
  const shutdown = (signal) => {
    if (stopping) return;
    stopping = true;
    console.log(`${signal} received, shutting down…`);
    games.stop();
    io.close();
    server.close();
    store.writing.finally(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

module.exports = { createServer };
