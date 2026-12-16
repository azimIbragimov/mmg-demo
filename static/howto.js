// Looping how-to animations on the upload page.
// Each demo steps through classes s1..s4 on a timer; CSS transitions do the movement.
(function () {
  const STEPS = [
    { cls: null, ms: 900 },    // idle
    { cls: 's1', ms: 1300 },   // select
    { cls: 's2', ms: 1400 },   // drag onto the upload area
    { cls: 's3', ms: 2200 },   // uploading
    { cls: 's4', ms: 3600 },   // done
  ];
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  document.querySelectorAll('.demo').forEach(demo => {
    const counter = demo.querySelector('.counter');
    const total = +counter.dataset.total;
    let step = 0, timer = null, countTimer = null, paused = false, visible = true;

    function showFinal() {
      demo.classList.add('s1', 's2', 's3', 's4', 'static');
      counter.textContent = total;
    }

    function countUp(ms) {
      const start = performance.now();
      clearInterval(countTimer);
      countTimer = setInterval(() => {
        const t = Math.min(1, (performance.now() - start) / ms);
        counter.textContent = Math.round(t * total);
        if (t >= 1) clearInterval(countTimer);
      }, 40);
    }

    function go(i) {
      step = i;
      if (i === 0) {
        demo.classList.remove('s1', 's2', 's3', 's4');
        counter.textContent = 0;
      } else {
        demo.classList.add(STEPS[i].cls);
      }
      if (STEPS[i].cls === 's3') countUp(STEPS[i].ms - 300);
      timer = setTimeout(() => { if (!paused && visible) go((i + 1) % STEPS.length); else timer = null; }, STEPS[i].ms);
    }

    function resume() { if (!timer && !paused && visible) go((step + 1) % STEPS.length); }

    const btn = demo.querySelector('.demo-toggle');
    if (reduced) { showFinal(); btn.hidden = true; return; }

    btn.addEventListener('click', () => {
      paused = !paused;
      btn.textContent = (window.t || (s => s))(paused ? 'Play' : 'Pause');
      btn.setAttribute('aria-pressed', paused);
      demo.classList.toggle('paused', paused);
      if (paused) { clearTimeout(timer); timer = null; clearInterval(countTimer); } else resume();
    });

    // only run while on screen
    new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) resume(); }, { threshold: 0.2 }).observe(demo);
    go(0);
  });
})();
