/*
 * Kapoot! scoring rules - shared by the server (live games) and the browser (solo practice).
 *
 *  - A correct answer is worth up to the question's base points (1000, or 2000 for "double").
 *  - Speed matters: answering at the last moment still earns half the base points.
 *  - Streaks: every consecutive correct answer after the first adds +100 (capped at +500).
 */
(function (root) {
  'use strict';

  var BASE_POINTS = { standard: 1000, double: 2000, none: 0 };
  var STREAK_STEP = 100;
  var STREAK_CAP = 500;

  function basePoints(mode) {
    return Object.prototype.hasOwnProperty.call(BASE_POINTS, mode) ? BASE_POINTS[mode] : BASE_POINTS.standard;
  }

  function streakBonus(streak) {
    return Math.min(Math.max(streak - 1, 0) * STREAK_STEP, STREAK_CAP);
  }

  /**
   * @param {object} o
   * @param {boolean} o.correct
   * @param {number} o.elapsedMs   time from question open to answer
   * @param {number} o.timeLimitMs question time limit
   * @param {string} [o.pointsMode] 'standard' | 'double' | 'none'
   * @param {number} [o.streak]    streak INCLUDING this answer (1 = first correct in a row)
   */
  function computePoints(o) {
    if (!o || !o.correct) return 0;
    var base = basePoints(o.pointsMode || 'standard');
    if (!base) return 0;
    var limit = o.timeLimitMs > 0 ? o.timeLimitMs : 1;
    var ratio = Math.min(Math.max((o.elapsedMs || 0) / limit, 0), 1);
    return Math.round(base * (1 - ratio / 2)) + streakBonus(o.streak || 0);
  }

  var api = { computePoints: computePoints, streakBonus: streakBonus, basePoints: basePoints };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.KapootScoring = api;
})(this);
