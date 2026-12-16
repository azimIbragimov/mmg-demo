// Uploads files one by one (3 at a time) into a batch, then asks the server to group them into cases.
(function () {
  const drop = document.getElementById('drop');
  const progress = document.getElementById('progress');
  const label = document.getElementById('progress-label');
  const count = document.getElementById('progress-count');
  const fill = document.getElementById('bar-fill');
  const fileErrors = document.getElementById('file-errors');
  const result = document.getElementById('result');
  let busy = false;

  const t = window.t || (s => s);
  const fmt = (s, o) => t(s).replace(/\{(\w+)\}/g, (_, k) => o[k]);
  // Ukrainian plural forms for 'case'
  const ukCases = n => { const a = n % 10, b = n % 100; return a === 1 && b !== 11 ? 'випадок' : (a >= 2 && a <= 4 && (b < 12 || b > 14)) ? 'випадки' : 'випадків'; };
  const uk = document.documentElement.lang === 'uk';
  const cases = n => uk ? ukCases(n) : (n === 1 ? 'case' : 'cases');
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const skip = f => f.name.startsWith('.') || /\.(txt|json|csv|xml|pdf|jpg|jpeg|png|zip)$/i.test(f.name);

  document.getElementById('pick-files').addEventListener('change', e => start([...e.target.files]));
  document.getElementById('pick-folder').addEventListener('change', e => start([...e.target.files]));

  ['dragenter', 'dragover'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', async e => {
    const entries = [...e.dataTransfer.items].map(i => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
    const files = [];
    for (const entry of entries) await walk(entry, files);
    start(files);
  });

  async function walk(entry, out) {
    if (entry.isFile) {
      out.push(await new Promise((res, rej) => entry.file(res, rej)));
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      let batch;
      do {
        batch = await new Promise((res, rej) => reader.readEntries(res, rej));
        for (const child of batch) await walk(child, out);
      } while (batch.length);
    }
  }

  async function start(all) {
    if (busy) return;
    const files = all.filter(f => !skip(f));
    if (!files.length) return;
    busy = true;
    result.hidden = true;
    progress.hidden = false;
    fileErrors.innerHTML = '';
    const batch = crypto.randomUUID().replace(/-/g, '');
    let done = 0, failed = 0;
    const update = () => {
      count.textContent = fmt('{done} of {total} files', { done, total: files.length }) + (failed ? fmt(', {n} skipped', { n: failed }) : '');
      fill.style.width = (100 * done / files.length) + '%';
    };
    label.textContent = t('Uploading…');
    update();

    const queue = files.slice();
    async function worker() {
      while (queue.length) {
        const f = queue.shift();
        const fd = new FormData();
        fd.append('file', f, f.webkitRelativePath || f.name);
        try {
          const r = await fetch(`/api/upload/${batch}/file`, { method: 'POST', body: fd });
          const d = await r.json().catch(() => ({}));
          if (!r.ok || !d.ok) {
            failed++;
            fileErrors.insertAdjacentHTML('beforeend', `<li><span class="id">${esc(f.name)}</span> ${esc(d.error || d.detail || r.statusText)}</li>`);
          }
        } catch (err) {
          failed++;
          fileErrors.insertAdjacentHTML('beforeend', `<li><span class="id">${esc(f.name)}</span> ${t("didn't reach the server. Check your connection and upload it again.")}</li>`);
        }
        done++;
        update();
      }
    }
    await Promise.all([worker(), worker(), worker()]);

    label.textContent = t('Creating cases…');
    let d;
    try {
      const r = await fetch(`/api/upload/${batch}/finalize`, { method: 'POST' });
      d = await r.json();
      if (!r.ok) throw new Error(d.detail || r.statusText);
    } catch (err) {
      label.textContent = t('Upload failed');
      result.hidden = false;
      result.innerHTML = `<p class="notice error">${t("Cases couldn't be created:")} ${esc(err.message)}</p>`;
      busy = false;
      return;
    }
    label.textContent = t('Upload finished');
    result.hidden = false;
    let html = '';
    if (d.created.length) {
      html += `<h2>${d.created.length} ${cases(d.created.length)} ${t('uploaded')}</h2>`;
      html += `<p class="quiet">${t('They\'re with the analysis team now. Results will appear in your <a href="/review">worklist</a>.')}</p>`;
      html += `<p class="id-list">${d.created.map(c => `<span>${esc(c)}</span>`).join('')}</p>`;
    } else {
      html += `<h2>${t('No cases uploaded')}</h2>`;
    }
    if (d.errors.length) {
      html += `<h3>${d.errors.length} ${cases(d.errors.length)} ${d.errors.length === 1 ? t('needs attention') : t('need attention')}</h3><ul class="errors">` +
        d.errors.map(e => `<li><span class="id">${esc(e.case)}</span> ${esc(e.error)}</li>`).join('') + '</ul>';
    }
    if (d.warnings.length) {
      html += `<h3>${t('Check de-identification')}</h3><ul class="errors warn">` +
        d.warnings.map(w => `<li><span class="id">${esc(w.case)}</span> ${esc(w.warning)}</li>`).join('') + '</ul>';
    }
    result.innerHTML = html;
    busy = false;
    document.getElementById('pick-files').value = '';
    document.getElementById('pick-folder').value = '';
  }
})();
