// Runs MMG's real templates in the browser, with made-up cases kept in localStorage.
// This file stands in for app/main.py: same pages and rules, no server, no real data.
(function () {
  // Salted PBKDF2 hashes: this file is public, so the passwords themselves must never appear here.
  const DEMO_USERS = {
    hospital: ['fcb7e94d37e17bc574d2a28b7a1a2cbd', 'cb6855b8d3c2471d08f075db34ae7290feef11586a9409718f286511b51b1cdd'],
    team: ['57f0dc3e61b72b8d6399c70be961cdae', 'f9b39a431759f3f56a7a5adc0b39ec0254b43b4cf064e875ff1bfea5a096805d'],
  };
  const hex = s => Uint8Array.from(s.match(/../g), x => parseInt(x, 16));
  async function passwordOk(name, password) {
    if (!Object.keys(DEMO_USERS).includes(name)) return false;
    const [salt, hash] = DEMO_USERS[name];
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: hex(salt), iterations: 300000 }, key, 256);
    return [...new Uint8Array(bits)].map(b => b.toString(16).padStart(2, '0')).join('') === hash;
  }
  const B = window.MMG, KEY = 'mmg-demo-1';
  const PRIO = B.priorities, PRED = B.predictions;
  const qs = new URLSearchParams(location.search);
  const now = () => new Date().toISOString();
  const clone = o => JSON.parse(JSON.stringify(o));

  // ---------------------------------------------------------------- store
  let db = null;
  // If the browser blocks localStorage, window.name carries the state from page to page in this tab
  const TAG = KEY + ':';
  const inTab = () => (window.name.startsWith(TAG) ? window.name.slice(TAG.length) : null);
  try { db = JSON.parse(localStorage.getItem(KEY)); } catch (e) { /* blocked */ }
  try { db = db || JSON.parse(inTab()); } catch (e) { /* start fresh */ }
  if (!db) {
    db = clone(B.seed);
    db.lang = (navigator.language || '').startsWith('uk') ? 'uk' : 'en';
    db.role = null;
    const t0 = Date.now();   // seed times are stored as minutes before the first visit
    const at = m => (m == null ? null : new Date(t0 - m * 60000).toISOString());
    db.cases.forEach(c => ['uploaded_at', 'classified_at', 'reviewed_at'].forEach(k => { c[k] = at(c[k]); }));
    [...db.events, ...db.audit].forEach(e => { e.created_at = at(e.created_at); });
    save();
  }
  function save() {
    const s = JSON.stringify(db);
    try { localStorage.setItem(KEY, s); } catch (e) { window.name = TAG + s; }
  }

  const user = () => (db.role ? { username: db.role, role: db.role } : null);
  const byId = id => db.cases.find(c => c.id === +id);
  const audit = (action, caseId, detail) => db.audit.push({
    id: db.audit.length + 1, username: db.role, action, case_id: caseId ?? null,
    detail: detail ? JSON.stringify(detail) : null, created_at: now() });
  const event = (type, c, payload) => db.events.push({
    id: db.events.length + 1, type, case_id: c.id, payload, created_at: now(), read: 0 });

  // ---------------------------------------------------------------- text
  const { SafeString } = nunjucks.runtime;
  const escape = v => (v instanceof SafeString ? String(v) : nunjucks.lib.escape(String(v ?? '')));
  const gettext = s => (db.lang === 'uk' ? (B.uk[s] ?? s) : s);
  const fill = (s, kw, f) => s.replace(/\{(\w+)\}/g, (m, k) => (k in kw ? f(kw[k]) : m));
  const tr = (s, kw) => new SafeString(fill(gettext(String(s)), kw || {}, escape));
  function plural(n, one, other) {
    const f = db.lang === 'uk' && B.plurals[one];
    if (!f) return n === 1 ? one : other;
    const a = n % 10, b = n % 100;
    return a === 1 && b !== 11 ? f[0] : a >= 2 && a <= 4 && !(b >= 12 && b <= 14) ? f[1] : f[2];
  }
  function dt(v) {
    if (!v) return '—';
    const d = new Date(v), p = x => String(x).padStart(2, '0');
    const months = db.lang === 'uk' ? B.months_uk
      : ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return `${d.getUTCDate()} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
  }

  // ---------------------------------------------------------------- templates
  nunjucks.installJinjaCompat();
  String.prototype.startswith = String.prototype.startsWith;   // templates call the Python method
  const Loader = nunjucks.Loader.extend({
    getSource: name => ({ src: B.templates[name], path: name, noCache: false }) });
  const env = new nunjucks.Environment(new Loader(), { autoescape: true });
  Object.entries({
    _: tr, plural, LANGS: B.langs, VIEWS: B.views, PRIORITIES: PRIO, PREDICTIONS: PRED,
    PRIORITY_LABELS: B.priority_labels, PREDICTION_LABELS: B.prediction_labels, STATUS_LABELS: B.status_labels,
    current_lang: () => db.lang,
    js_strings: () => (db.lang === 'uk' ? Object.fromEntries(B.js_keys.map(k => [k, B.uk[k]])) : {}),
  }).forEach(([k, v]) => env.addGlobal(k, v));
  env.addFilter('dt', dt);
  env.addFilter('tojson', v => new SafeString(JSON.stringify(v instanceof SafeString ? String(v) : v)
    .replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/'/g, '\\u0027')));

  // ---------------------------------------------------------------- rules (mirror main.py)
  const rank = c => { const i = PRIO.indexOf(c.priority); return i < 0 ? 9 : i; };
  const queue = () => db.cases.filter(c => c.status === 'awaiting_review')
    .sort((a, b) => rank(a) - rank(b) || a.uploaded_at.localeCompare(b.uploaded_at) || a.id - b.id);
  const counts = () => db.cases.reduce((o, c) => { o[c.status] = (o[c.status] || 0) + 1; return o; }, {});

  function classify(code, { prediction, priority, votes, model_version }, overwrite) {
    const c = db.cases.find(x => x.case_code === code);
    if (!c) throw new Error(`no case with ID '${code}'`);
    if (c.status === 'reviewed' && !overwrite) throw new Error(`case ${code} was already reviewed by the hospital`);
    if (votes) {
      const v = Object.values(votes);
      if (!v.length || v.some(x => !PRED.includes(x))) throw new Error("votes must be 'cancer' or 'no_cancer'");
      const share = v.filter(x => x === 'cancer').length / v.length;
      prediction = prediction || (share >= 0.5 ? 'cancer' : 'no_cancer');
      priority = priority || (share >= 0.75 ? 'high' : share >= 0.5 ? 'medium' : share >= 0.25 ? 'low' : 'very_low');
    }
    if (!PRED.includes(prediction)) throw new Error(`prediction must be one of ${PRED.join(', ')}`);
    if (!PRIO.includes(priority)) throw new Error(`priority must be one of ${PRIO.join(', ')}`);
    Object.assign(c, { status: 'awaiting_review', prediction, priority, votes: votes || null,
      model_version: model_version || null, classified_at: now(), decision: null, hospital_label: null,
      review_comment: null, reviewed_by: null, reviewed_at: null });
    audit('classify', c.id, { prediction, priority, model_version: model_version || null });
    event('case_classified', c, { case_code: code, prediction, priority });
  }

  function review(c, decision, comment) {
    const changed = c.status === 'reviewed';
    const label = decision === 'agree' ? c.prediction : c.prediction === 'cancer' ? 'no_cancer' : 'cancer';
    Object.assign(c, { status: 'reviewed', decision, hospital_label: label, review_comment: comment.trim() || null,
      reviewed_by: db.role, reviewed_at: now() });
    event('case_reviewed', c, { case_code: c.case_code, prediction: c.prediction, priority: c.priority, decision,
      hospital_label: label, changed_previous_review: changed });
    audit(changed ? 'change_review' : 'review', c.id, { decision, comment: comment.trim() || null });
    const q = queue();
    return changed ? `/cases/${c.id}?saved=1` : q.length ? `/cases/${q[0].id}?saved=1` : '/review?tab=todo&done=1';
  }

  function parseCsv(text) {
    const rows = [[]]; let cell = '', quoted = false;
    text = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (quoted) { if (ch !== '"') cell += ch; else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
      else if (ch === '"') quoted = true;
      else if (ch === ',') { rows.at(-1).push(cell); cell = ''; }
      else if (ch === '\n') { rows.at(-1).push(cell); cell = ''; rows.push([]); }
      else cell += ch;
    }
    rows.at(-1).push(cell);
    const [head, ...body] = rows.filter(r => r.some(x => x.trim()));
    return body.map(r => Object.fromEntries((head || []).map((h, i) => [h.trim().toLowerCase(), (r[i] || '').trim()])));
  }

  function importCsv(text, overwrite) {
    return parseCsv(text).map((row, i) => {
      const line = i + 2, code = row.case_id || row.case_code || '';
      if (!code) return { line, case: '', ok: false, error: gettext('no case_id') };
      let votes = null;
      if (row.votes) {
        try { votes = JSON.parse(row.votes); } catch (e) { return { line, case: code, ok: false, error: gettext('votes is not valid JSON') }; }
      }
      try { classify(code, { ...row, votes }, overwrite); return { line, case: code, ok: true }; }
      catch (e) { return { line, case: code, ok: false, error: e.message }; }
    });
  }

  function download(name, type, text) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function exportLabels(format) {
    const rows = db.cases.filter(c => c.status === 'reviewed').map(c => ({
      case_id: c.case_code, prediction: c.prediction, priority: c.priority, model_version: c.model_version,
      decision: c.decision, hospital_label: c.hospital_label, model_correct: c.decision === 'agree',
      review_comment: c.review_comment, reviewed_by: c.reviewed_by, reviewed_at: c.reviewed_at,
      classified_at: c.classified_at, uploaded_at: c.uploaded_at, votes: c.votes ? JSON.stringify(c.votes) : null }));
    if (format === 'json') return download('labels_demo.json', 'application/json', JSON.stringify(rows, null, 2));
    const q = v => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const keys = Object.keys(rows[0] || { case_id: 0 });
    download('labels_demo.csv', 'text/csv', [keys.join(','), ...rows.map(r => keys.map(k => q(r[k])).join(','))].join('\n'));
  }

  // ---------------------------------------------------------------- pages
  const withCode = rows => rows.map(r => ({ ...r, case_code: byId(r.case_id)?.case_code }));

  function page(path, query, extra) {
    const u = user();
    if (path === '/login' || !u) return ['login.html', { next: '/', error: null, hint: true, ...extra }];
    if (path === '/') path = u.role === 'team' ? '/team' : '/review';
    const isTeam = u.role === 'team';
    if (path.startsWith('/team') && !isTeam) path = '/review';

    let m = path.match(/^\/cases\/(\d+)$/);
    const c = m && byId(m[1]);
    if (c) {
      const history = db.audit.filter(a => a.case_id === c.id).reverse().slice(0, 20);
      audit('view_case', c.id); save();
      const ids = queue().map(x => x.id), pos = ids.indexOf(c.id);
      const nav = { position: pos < 0 ? null : pos + 1, total: ids.length, prev: pos > 0 ? ids[pos - 1] : null,
        next: pos < 0 ? ids[0] ?? null : ids[pos + 1] ?? null };
      const images = Object.fromEntries(B.views.map(v => [v, { id: `${c.image_set}-${v}`, view: v }]));
      return ['case.html', { case: c, images, nav, votes: c.votes, history }, path];
    }
    if (path === '/upload') return ['upload.html', {}, path];
    if (path === '/team') {
      const done = db.cases.filter(x => x.status === 'reviewed');
      const cm = {};
      done.forEach(x => { const k = `${x.prediction}|${x.hospital_label}`; cm[k] = (cm[k] || 0) + 1; });
      return ['team.html', {
        counts: counts(), unread: db.events.filter(e => !e.read).length,
        events: withCode(db.events).reverse().slice(0, 60),
        cm,
        by_priority: PRIO.map(p => { const r = done.filter(x => x.priority === p);
          return { priority: p, n: r.length, agree: r.filter(x => x.decision === 'agree').length }; }).filter(r => r.n),
      }, path];
    }
    if (path === '/team/cases') {
      const status = query.get('status') || '', q = query.get('q') || '';
      const rows = db.cases.filter(x => (!status || x.status === status) && x.case_code.toLowerCase().includes(q.toLowerCase())).reverse();
      return ['team_cases.html', { rows, status, q }, path];
    }
    if (path === '/team/import') return ['import.html', { results: extra || null }, path];
    if (path === '/team/audit') return ['audit.html', { rows: withCode(db.audit).reverse().slice(0, 500) }, path];

    let tab = query.get('tab');
    const rows = tab === 'done' ? db.cases.filter(x => x.status === 'reviewed').sort((a, b) => b.reviewed_at.localeCompare(a.reviewed_at))
      : tab === 'pending' ? db.cases.filter(x => x.status === 'awaiting_classification').reverse()
      : (tab = 'todo', queue());
    return ['review_list.html', { tab, rows, counts: counts() }, '/review'];
  }

  function banner() {
    const reset = `<form method="post" action="/reset"><button>${gettext('Start over')}</button></form>`;
    return `<div class="demo-bar"><p>${gettext('This is a demo.')}</p>${db.role ? reset : ''}</div>`;
  }

  // Server paths in the templates -> files and ?p= links on the static site
  const toUrl = p => '?p=' + encodeURIComponent(p);
  function rewrite(html) {
    return html.replace(/\b(href|src|data-full)="(\/[^"]*)"/g, (m, attr, raw) => {
      const p = raw.replace(/&amp;/g, '&');
      if (p.startsWith('/static/')) return `${attr}="${p.slice(1)}?v=${B.version}"`;
      const img = p.match(/^\/images\/(.+)\.png\?size=(\w+)/);
      if (img) return `${attr}="images/${img[1]}${img[2] === 'thumb' ? '-thumb' : ''}.jpg"`;
      return attr === 'href' && !p.startsWith('/api/') ? `${attr}="${toUrl(p)}"` : m;
    });
  }

  function show(full, extra) {
    const url = new URL(full, 'https://demo.invalid');
    let [name, ctx, path] = page(url.pathname, url.searchParams, extra);
    ctx.user = name === 'login.html' ? null : user();
    ctx.request = { url: { path: path || '/', query: url.search.slice(1) },
      query_params: Object.fromEntries(url.searchParams) };
    const html = rewrite(env.render(name, ctx))
      .replace('</head>', `<link rel="stylesheet" href="static/demo.css?v=${B.version}"><link rel="icon" type="image/svg+xml" href="static/icon.svg"></head>`)
      .replace(/<body[^>]*>/, m => m + banner());
    const next = new DOMParser().parseFromString(html, 'text/html');
    const scripts = [...next.querySelectorAll('script')];
    scripts.forEach(x => x.remove());
    document.documentElement.lang = db.lang;
    document.head.replaceChildren(...next.head.childNodes);
    document.body.replaceWith(next.body);
    scripts.forEach(old => {   // parsed scripts don't run; fresh copies do, in order
      const el = document.createElement('script');
      if (old.hasAttribute('src')) { el.src = old.getAttribute('src'); el.async = false; } else el.textContent = old.textContent;
      document.body.append(el);
    });
    document.querySelector('[autofocus]')?.focus();
  }
  const go = path => { save(); location.assign(toUrl(path)); };

  function toast(text) {
    document.querySelector('.demo-toast')?.remove();
    const el = document.createElement('div');
    el.className = 'demo-toast'; el.setAttribute('role', 'status'); el.textContent = gettext(text);
    document.body.append(el); setTimeout(() => el.remove(), 4000);
  }

  // ---------------------------------------------------------------- clicks and forms
  function onLink(e) {
    const sample = e.target.closest('[data-sample]');
    if (sample) return uploadSample(sample.dataset.sample);
    const a = e.target.closest('a[href^="/"]');   // links that are not rewritten: API files, script-made links
    if (!a) return;
    e.preventDefault();
    const href = a.getAttribute('href');
    if (href.startsWith('/api/export')) exportLabels(href.includes('json') ? 'json' : 'csv');
    else if (href.startsWith('/api/')) toast('DICOM downloads are not part of the demo.');
    else go(href);
  }

  async function onSubmit(e) {
    const form = e.target, action = form.getAttribute('action');
    e.preventDefault();
    const data = new FormData(form);
    if (e.submitter?.name) data.set(e.submitter.name, e.submitter.value);
    const get = k => String(data.get(k) || '');
    let m;
    if (action === '/login') {
      // phones capitalise the first letter of a username, and copying often adds spaces
      const name = get('username').trim().toLowerCase();
      if (!await passwordOk(name, get('password').trim())) {
        return show('/login', { error: gettext('Wrong username or password.') });
      }
      db.role = name; audit('login'); return go('/');
    }
    if (action === '/logout') { db.role = null; return go('/login'); }
    if (action === '/reset') { try { localStorage.removeItem(KEY); } catch (err) { /* blocked */ } window.name = ''; return location.assign(location.pathname); }
    if (action === '/team/events/read') { db.events.forEach(x => { x.read = 1; }); return go('/team'); }
    if ((m = action?.match(/^\/cases\/(\d+)\/review$/))) return go(review(byId(m[1]), get('decision'), get('comment')));
    if ((m = action?.match(/^\/team\/cases\/(\d+)\/classify$/))) {
      classify(byId(m[1]).case_code, { prediction: get('prediction'), priority: get('priority'), model_version: get('model_version') }, true);
      return go(`/cases/${m[1]}?saved=1`);
    }
    if (form.querySelector('input[type=file]')) {
      const results = importCsv(await data.get('file').text(), data.has('overwrite'));
      save(); return show('/team/import', results);
    }
    go('/team/cases?' + new URLSearchParams(data));
  }

  // ---------------------------------------------------------------- sample uploads (no real files are ever read)
  function uploadSample(kind) {
    const dt = new DataTransfer();
    const add = (id, views) => views.forEach(v => dt.items.add(new File(['sample'], `${id}_${v}.dcm`)));
    const first = 1001 + db.next;
    if (kind === 'one') add(`DEMO-${first}`, B.views);
    else for (let i = 0; i < 6; i++) add(`DEMO-${first + i}`, i === 4 ? B.views.slice(0, 3) : B.views);
    const input = document.getElementById('pick-files');
    input.files = dt.files;
    input.dispatchEvent(new Event('change'));
  }

  const batches = {};
  const reply = body => ({ ok: true, status: 200, json: async () => body });
  window.fetch = async (url, opts) => {
    const path = String(url);
    if (path === '/api/unread_count') return reply({ unread: db.events.filter(e => !e.read).length });
    const m = path.match(/^\/api\/upload\/(\w+)\/(file|finalize)$/);
    if (!m) throw new Error('not available in the demo');
    const groups = (batches[m[1]] = batches[m[1]] || {});
    if (m[2] === 'file') {
      await new Promise(r => setTimeout(r, 150 + Math.random() * 250));
      const [, id, view] = opts.body.get('file').name.match(/^(.+)_(.+)\.dcm$/);
      (groups[id] = groups[id] || []).push(view);
      return reply({ ok: true });
    }
    await new Promise(r => setTimeout(r, 500));
    const created = [], errors = [];
    Object.keys(groups).sort().forEach(id => {
      const missing = B.views.filter(v => !groups[id].includes(v));
      db.next++;
      if (missing.length) return errors.push({ case: id, error: fill(gettext('missing {views}'), { views: missing.join(', ') }, String) });
      const c = { id: Math.max(...db.cases.map(x => x.id)) + 1, case_code: id, status: 'awaiting_classification',
        uploaded_by: db.role, uploaded_at: now(), prediction: null, priority: null, votes: null, model_version: null,
        decision: null, image_set: db.next % B.image_sets };
      db.cases.push(c);
      event('case_uploaded', c, { case_code: id });
      audit('upload_case', c.id, { case_code: id });
      created.push(id);
    });
    save();
    return reply({ created, errors, warnings: [] });
  };
  HTMLFormElement.prototype.submit = HTMLFormElement.prototype.requestSubmit;   // the status filter calls form.submit()

  function listen() {
    document.addEventListener('click', onLink);
    document.addEventListener('submit', onSubmit);
    window.addEventListener('dragover', e => e.preventDefault(), true);
    window.addEventListener('drop', e => {
      e.preventDefault(); e.stopPropagation();
      document.getElementById('drop')?.classList.remove('over');
      toast('The demo never opens your files. Use the sample buttons instead.');
    }, true);
  }

  const here = qs.get('p')?.startsWith('/') ? qs.get('p') : '/';
  const lang = here.match(/^\/lang\/(\w+)\?next=(.*)$/);
  if (lang) {
    if (B.langs[lang[1]]) db.lang = lang[1];
    save();
    location.replace(toUrl(decodeURIComponent(lang[2])));
  } else {
    listen();
    addEventListener('DOMContentLoaded', () => show(here), { once: true });
  }
})();
