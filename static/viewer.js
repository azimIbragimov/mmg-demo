// Four-view mammogram viewer: zoom, pan, flip, brightness/contrast, enlarge one view, keyboard shortcuts.
(function () {
  const grid = document.getElementById('grid');
  if (!grid) return;
  const cells = [...grid.querySelectorAll('.cell')];
  const state = new Map();   // cell -> {scale, x, y, flip}
  const filt = { brightness: 100, contrast: 100, invert: false };

  const fresh = () => ({ scale: 1, x: 0, y: 0, flip: false });

  function apply(cell) {
    const img = cell.querySelector('img');
    if (!img) return;
    const s = state.get(cell);
    img.style.transform = `translate(${s.x}px, ${s.y}px) scale(${s.flip ? -s.scale : s.scale}, ${s.scale})`;
  }
  function applyFilter() {
    grid.style.setProperty('--filter',
      `brightness(${filt.brightness}%) contrast(${filt.contrast}%)` + (filt.invert ? ' invert(1)' : ''));
    document.getElementById('invert').setAttribute('aria-pressed', filt.invert);
  }

  cells.forEach(cell => {
    state.set(cell, fresh());
    const img = cell.querySelector('img');
    if (!img) return;
    const loading = cell.querySelector('.loading');

    // Show thumbnail first, then swap in the full-resolution image
    const full = new Image();
    full.onload = () => { img.src = full.src; loading && loading.remove(); };
    full.onerror = () => { if (loading) loading.textContent = (window.t || (s => s))('Could not load image'); };
    full.src = img.dataset.full;

    cell.addEventListener('wheel', e => {
      e.preventDefault();
      const s = state.get(cell);
      const rect = cell.getBoundingClientRect();
      const cx = e.clientX - rect.left - rect.width / 2, cy = e.clientY - rect.top - rect.height / 2;
      const factor = Math.exp(-e.deltaY * 0.0015);
      const next = Math.min(20, Math.max(1, s.scale * factor));
      const k = next / s.scale;
      s.x = cx - (cx - s.x) * k;
      s.y = cy - (cy - s.y) * k;
      s.scale = next;
      if (next === 1) { s.x = 0; s.y = 0; }
      apply(cell);
    }, { passive: false });

    let drag = null;
    cell.addEventListener('pointerdown', e => {
      if (e.target.closest('button')) return;
      drag = { px: e.clientX, py: e.clientY };
      cell.setPointerCapture(e.pointerId);
      cell.classList.add('dragging');
    });
    cell.addEventListener('pointermove', e => {
      if (!drag) return;
      const s = state.get(cell);
      s.x += e.clientX - drag.px; s.y += e.clientY - drag.py;
      drag = { px: e.clientX, py: e.clientY };
      apply(cell);
    });
    const end = () => { drag = null; cell.classList.remove('dragging'); };
    cell.addEventListener('pointerup', end);
    cell.addEventListener('pointercancel', end);
    cell.addEventListener('dblclick', e => { if (!e.target.closest('button')) toggleMax(cell); });
  });

  grid.addEventListener('click', e => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const cell = btn.closest('.cell');
    if (btn.dataset.act === 'flip') { state.get(cell).flip = !state.get(cell).flip; apply(cell); }
    if (btn.dataset.act === 'max') toggleMax(cell);
  });

  function toggleMax(cell) {
    const isMax = cell.classList.contains('max');
    cells.forEach(c => c.classList.remove('max'));
    grid.classList.toggle('single', !isMax);
    if (!isMax) cell.classList.add('max');
  }
  function showAll() { cells.forEach(c => c.classList.remove('max')); grid.classList.remove('single'); }

  function resetAll() {
    cells.forEach(c => { state.set(c, fresh()); apply(c); });
    filt.brightness = 100; filt.contrast = 100; filt.invert = false;
    document.getElementById('brightness').value = 100;
    document.getElementById('contrast').value = 100;
    applyFilter();
  }

  document.getElementById('brightness').addEventListener('input', e => { filt.brightness = +e.target.value; applyFilter(); });
  document.getElementById('contrast').addEventListener('input', e => { filt.contrast = +e.target.value; applyFilter(); });
  document.getElementById('invert').addEventListener('click', () => { filt.invert = !filt.invert; applyFilter(); });
  document.getElementById('reset').addEventListener('click', resetAll);

  document.addEventListener('keydown', e => {
    if (e.target.matches('input, textarea, select') || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    const form = document.getElementById('review-form');
    if (k === 'a' && form) { e.preventDefault(); form.querySelector('[value=agree]').click(); }
    else if (k === 'd' && form) { e.preventDefault(); form.querySelector('[value=disagree]').click(); }
    else if (['1', '2', '3', '4'].includes(k)) toggleMax(cells[+k - 1]);
    else if (k === 'escape') showAll();
    else if (k === 'i') { filt.invert = !filt.invert; applyFilter(); }
    else if (k === 'r') resetAll();
    else if (k === 'arrowleft') document.getElementById('prev')?.click();
    else if (k === 'arrowright') document.getElementById('next')?.click();
  });

  applyFilter();
})();
