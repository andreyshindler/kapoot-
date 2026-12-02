'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { validateQuiz } = require('./quiz');

/**
 * Tiny JSON-file quiz store. Good enough for a classroom/office server;
 * swap for a database if you need many concurrent editors.
 */
class QuizStore {
  constructor(file, seedFile) {
    this.file = file;
    this.quizzes = new Map();
    this.writing = Promise.resolve();
    this.load(seedFile);
  }

  load(seedFile) {
    let list = [];
    if (fs.existsSync(this.file)) {
      list = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } else if (seedFile && fs.existsSync(seedFile)) {
      const now = new Date().toISOString();
      list = JSON.parse(fs.readFileSync(seedFile, 'utf8')).map((q) => ({
        id: newId(),
        ...validateQuiz(q),
        createdAt: now,
        updatedAt: now,
      }));
      this.persistSync(list);
    }
    for (const quiz of list) this.quizzes.set(quiz.id, quiz);
  }

  persistSync(list) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(list, null, 2));
  }

  persist() {
    const data = JSON.stringify([...this.quizzes.values()], null, 2);
    const tmp = `${this.file}.${process.pid}.tmp`;
    this.writing = this.writing
      .then(async () => {
        await fs.promises.mkdir(path.dirname(this.file), { recursive: true });
        await fs.promises.writeFile(tmp, data);
        await fs.promises.rename(tmp, this.file);
      })
      .catch((err) => console.error('Failed to save quizzes:', err));
    return this.writing;
  }

  list() {
    return [...this.quizzes.values()]
      .map(({ id, title, description, questions, updatedAt }) => ({
        id,
        title,
        description,
        questionCount: questions.length,
        updatedAt,
      }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  get(id) {
    return this.quizzes.get(id) || null;
  }

  async create(input) {
    const now = new Date().toISOString();
    const quiz = { id: newId(), ...validateQuiz(input), createdAt: now, updatedAt: now };
    this.quizzes.set(quiz.id, quiz);
    await this.persist();
    return quiz;
  }

  async update(id, input) {
    const existing = this.quizzes.get(id);
    if (!existing) return null;
    const quiz = { ...existing, ...validateQuiz(input), id, updatedAt: new Date().toISOString() };
    this.quizzes.set(id, quiz);
    await this.persist();
    return quiz;
  }

  async remove(id) {
    const ok = this.quizzes.delete(id);
    if (ok) await this.persist();
    return ok;
  }
}

function newId() {
  return crypto.randomBytes(6).toString('base64url');
}

module.exports = { QuizStore };
