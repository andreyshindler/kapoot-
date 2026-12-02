/* Kapoot! shared browser helpers. Exposes window.K */
(function () {
  'use strict';

  const LETTERS = ['A', 'B', 'C', 'D'];

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  /** Tiny element builder. Text is always set via textContent (no HTML injection). */
  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'dataset') Object.assign(el.dataset, v);
        else if (k === 'style') el.style.cssText = v;
        else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
        else if (k in el && (typeof v !== 'string' || k === 'value')) el[k] = v;
        else el.setAttribute(k, v === true ? '' : v);
      }
    }
    for (const c of children.flat()) {
      if (c === undefined || c === null || c === false) continue;
      el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return el;
  }

  function show(id) {
    $$('.screen').forEach((s) => s.classList.toggle('active', s.id === id));
    window.scrollTo(0, 0);
  }

  let toastTimer;
  function toast(message, isError) {
    let el = $('#toast');
    if (!el) {
      el = h('div', { id: 'toast', role: 'status', 'aria-live': 'polite' });
      document.body.append(el);
    }
    el.textContent = message;
    el.classList.toggle('error', !!isError);
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
  }

  function ordinal(n) {
    const s = ['th', 'st', 'nd', 'rd'];
    const v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  }

  function answerTile(i, text, opts = {}) {
    const tag = opts.onClick ? 'button' : 'div';
    return h(
      tag,
      { class: 'answer' + (opts.dim ? ' dim' : ''), dataset: { i: String(i) }, onclick: opts.onClick, type: opts.onClick ? 'button' : undefined, 'aria-label': `Answer ${LETTERS[i]}: ${text}` },
      h('span', { class: 'badge', 'aria-hidden': 'true' }, LETTERS[i]),
      h('span', { class: 'txt' }, text),
      opts.mark ? h('span', { class: 'mark', 'aria-hidden': 'true' }, opts.mark) : null
    );
  }

  /**
   * Drive a .timer ring element. Returns a stop() function.
   * onDone fires once when it reaches zero.
   */
  function countdown(el, remainingMs, totalMs, onDone) {
    const end = performance.now() + remainingMs;
    const span = el.querySelector('span') || el.appendChild(document.createElement('span'));
    let raf;
    let done = false;
    const tick = () => {
      const left = Math.max(0, end - performance.now());
      el.style.setProperty('--p', String(totalMs > 0 ? left / totalMs : 0));
      span.textContent = String(Math.ceil(left / 1000));
      el.classList.toggle('urgent', left <= 5000);
      if (left <= 0) {
        if (!done && onDone) onDone();
        done = true;
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }

  async function api(path, options = {}) {
    const res = await fetch('/api' + path, {
      ...options,
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      body: options.body && typeof options.body !== 'string' ? JSON.stringify(options.body) : options.body,
    });
    if (res.status === 204) return null;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `Request failed (${res.status})`);
      err.errors = data.errors;
      throw err;
    }
    return data;
  }

  /** socket.emit wrapped as a promise that resolves with the server's ack. */
  function emit(socket, event, payload) {
    return new Promise((resolve) => {
      socket.timeout(8000).emit(event, payload || {}, (err, res) => {
        resolve(err ? { ok: false, error: 'The server didn’t answer - check your connection' } : res);
      });
    });
  }

  const store = {
    get(key) {
      try { return JSON.parse(sessionStorage.getItem('kapoot:' + key)); } catch { return null; }
    },
    set(key, value) {
      try { sessionStorage.setItem('kapoot:' + key, JSON.stringify(value)); } catch { /* private mode */ }
    },
    del(key) {
      try { sessionStorage.removeItem('kapoot:' + key); } catch { /* ignore */ }
    },
  };

  const LOGO_SVG =
    '<svg viewBox="0 0 64 64" aria-hidden="true"><path fill="#ffd23f" d="M32 2l6.5 13.3L53 9.6l-4.3 14.6L62 32l-13.3 6.5 4.3 14.6-14.5-5.7L32 62l-6.5-14.6L11 53.1l4.3-14.6L2 32l13.3-7.8L11 9.6l14.5 5.7z"/><circle cx="32" cy="32" r="11" fill="#0b1226"/><circle cx="32" cy="32" r="5" fill="#ec5aad"/></svg>';

  /** Fill every [data-logo] element with the Kapoot! wordmark. */
  function mountLogos() {
    $$('[data-logo]').forEach((el) => {
      el.classList.add('logo');
      el.innerHTML = LOGO_SVG + '<span>Kapoot<span class="bang">!</span></span>';
    });
  }
  document.addEventListener('DOMContentLoaded', mountLogos);

  function csvCell(v) {
    const s = String(v === null || v === undefined ? '' : v);
    // Neutralise spreadsheet formula injection, then quote.
    const safe = /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
    return '"' + safe.replace(/"/g, '""') + '"';
  }

  function download(filename, text, type = 'text/plain') {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = h('a', { href: url, download: filename });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  window.K = { $, $$, h, show, toast, ordinal, answerTile, countdown, api, emit, store, LETTERS, csvCell, download };
})();
