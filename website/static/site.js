const top = document.querySelector('.top');
const burger = document.querySelector('.burger');
const menu = document.getElementById('menu');
const moved = () => top.classList.toggle('moved', scrollY > 8);
addEventListener('scroll', moved, { passive: true });
moved();
const openMenu = (open) => { menu.classList.toggle('open', open); burger.setAttribute('aria-expanded', String(open)); };
burger.addEventListener('click', () => openMenu(!menu.classList.contains('open')));
menu.addEventListener('click', () => openMenu(false));
addEventListener('keydown', (e) => { if (e.key === 'Escape') openMenu(false); });

// Sections rise in as they arrive; the outline demo starts when it is in view.
const seen = new IntersectionObserver((entries) => {
  for (const entry of entries) if (entry.isIntersecting) { entry.target.classList.add('seen', 'on'); seen.unobserve(entry.target); }
}, { threshold: 0.18, rootMargin: '0px 0px -6% 0px' });
document.querySelectorAll('.rise,.pick').forEach((el) => seen.observe(el));
document.querySelector('.pick')?.addEventListener('click', (e) => { const el = e.currentTarget; el.classList.remove('on'); void el.offsetWidth; el.classList.add('on'); });

for (const box of document.querySelectorAll('.compare')) {
  box.querySelector('input').addEventListener('input', (e) => box.style.setProperty('--at', `${e.target.value}%`));
}

for (const period of document.querySelectorAll('.period')) {
  period.addEventListener('click', (e) => {
    const chosen = e.target.closest('button')?.dataset.period;
    if (!chosen) return;
    period.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.period === chosen)));
    document.querySelectorAll('[data-for]').forEach((el) => { el.hidden = el.dataset.for !== chosen; });
  });
}

const stage = document.querySelector('.stage');
if (stage && 'DecompressionStream' in window) {
  const journey = stage.parentElement;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const begin = async () => {
    try {
      const { startScene } = await import('./scene.js');
      await startScene(stage.querySelector('canvas'), {
        model: '/media/campus.bin', atlas: '/media/campus-atlas.webp', still,
        progress: () => (scrollY - journey.offsetTop) / innerHeight,
        onReady: () => { stage.classList.add('ready'); stage.querySelector('canvas').classList.add('on'); },
      });
    } catch (error) { console.warn('The 3D scene could not start, so its picture stays.', error); }
  };
  // The words and picture come first; 3 MB of model waits until the page has settled.
  if (document.readyState === 'complete') setTimeout(begin, 50); else addEventListener('load', () => setTimeout(begin, 50));
}
