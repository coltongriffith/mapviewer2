// "Test yourself" quiz on the world map pages (markup from quizHtml in lib.mjs). A separate file, not an
// inline script: the site's Content-Security-Policy allows scripts from 'self' only.
for (const z of document.querySelectorAll('[data-quiz]')) {
  const qs = [...z.querySelectorAll('.qz-q')], sc = z.querySelector('.qz-score');
  let right = 0, done = 0;
  const verdict = (r, n) => (r === n ? 'Perfect score.' : r >= n - 1 ? 'Nearly perfect.' : r >= n / 2 ? 'Not bad.' : 'Now you know.');
  for (const q of qs) {
    const a = Number(q.dataset.answer);
    for (const b of q.querySelectorAll('button')) {
      b.addEventListener('click', () => {
        if (q.classList.contains('done')) return;
        q.classList.add('done');
        const ok = Number(b.dataset.i) === a;
        if (ok) right++;
        done++;
        b.classList.add(ok ? 'ok' : 'no');
        q.querySelectorAll('button')[a].classList.add('ok');
        q.querySelector('.qz-why').hidden = false;
        if (done === qs.length) {
          sc.hidden = false;
          sc.querySelector('b').textContent = `${right} / ${qs.length}`;
          sc.querySelector('span').textContent = verdict(right, qs.length);
        }
      });
    }
  }
  sc.querySelector('[data-again]').addEventListener('click', () => {
    right = 0; done = 0; sc.hidden = true;
    for (const q of qs) {
      q.classList.remove('done');
      q.querySelector('.qz-why').hidden = true;
      for (const b of q.querySelectorAll('button')) b.classList.remove('ok', 'no');
    }
    qs[0].scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
}
