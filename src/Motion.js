// The artwork rests in its final state. Only a change made in this tab plays a cue.
const buttonMotion = (() => {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const live = new Set();
  const ease = 'cubic-bezier(.22,.8,.25,1)';
  const cues = {
    ink: [240, { strokeDasharray: ['1 1', '1 1'], strokeDashoffset: [1, 0] }],
    gather: [250, { transform: ['translateX(3px)', 'translateX(0)'], opacity: [0.35, 1] }],
    page: [280, { transform: ['scaleX(.18) skewY(-9deg)', 'none'] }],
    handle: [250, { transform: ['scaleY(.25)', 'none'] }],
    gear: [280, { transform: ['rotate(-58deg)', 'rotate(0deg)'] }],
    download: [270, { transform: ['translateY(-3px)', 'translateY(1px)', 'translateY(0)'] }],
    sun: [240, { transform: ['scale(.6)', 'scale(1.1)', 'scale(1)'] }],
    rays: [360, { transform: ['rotate(-34deg) scale(.65)', 'rotate(0deg) scale(1)'] }],
    moon: [330, { transform: ['rotate(-24deg) scale(.84)', 'none'] }],
    star: [410, { opacity: [0, 1, 0], transform: ['scale(.25)', 'scale(1)', 'scale(.55)'] }],
    scan: [300, { opacity: [0, 0.85, 0], transform: ['translateY(0)', 'translateY(6px)'] }],
    ripple: [360, { opacity: [0, 0.7, 0], transform: ['scale(.88)', 'scale(1.16)', 'scale(1.46)'] }]
  };
  function stop(group) {
    for (const animation of live) {
      if (!group || group === animation.id) {
        live.delete(animation);
        animation.cancel();
      }
    }
  }
  reduced.addEventListener('change', () => {
    if (reduced.matches) stop();
  });
  function play(node, frames, duration, group, delay = 0) {
    if (reduced.matches || typeof node.animate !== 'function') return;
    const animation = node.animate(frames, { duration, delay, easing: ease, fill: 'backwards' });
    animation.id = group;
    live.add(animation);
    animation.onfinish = animation.oncancel = () => live.delete(animation);
  }
  function illustrate(control, group) {
    stop(group);
    if (reduced.matches) return;
    for (const part of control.querySelectorAll('[data-cue]')) {
      const [duration, frames] = cues[part.dataset.cue];
      play(part, frames, duration, group, Number(part.dataset.delay || 0));
    }
  }

  const marker = document.createElement('span');
  marker.className = 'tab-indicator';
  marker.setAttribute('aria-hidden', 'true');
  function selectTab(nav, page) {
    const previous = marker.parentElement;
    let next;
    for (const button of nav.querySelectorAll('[data-page]')) {
      const selected = button.dataset.page === page;
      button.setAttribute('aria-current', selected ? 'page' : 'false');
      if (selected) next = button;
    }
    if (!next || previous === next) return;
    // Read the moving underline first, so a second click continues from its visible position.
    const from = previous && !reduced.matches ? marker.getBoundingClientRect() : null;
    stop('tab-underline');
    stop('tab-icon');
    next.append(marker);
    nav.classList.add('has-indicator');
    if (!from?.width) return;
    const to = marker.getBoundingClientRect();
    if (to.width)
      play(
        marker,
        [
          { transform: `translateX(${from.left - to.left}px) scaleX(${from.width / to.width})` },
          { transform: 'none' }
        ],
        230,
        'tab-underline'
      );
    if (next.querySelector('.ui-icon')?.getClientRects().length) illustrate(next, 'tab-icon');
  }
  return { illustrate, selectTab };
})();
