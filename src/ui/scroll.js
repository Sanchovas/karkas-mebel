let cancelScroll;

export function stopPageScroll() {
  cancelScroll?.();
}

export function scrollPageTo(target) {
  stopPageScroll();
  const root = document.documentElement;
  const offset = target
    ? parseFloat(getComputedStyle(root).scrollPaddingBlockStart) + parseFloat(getComputedStyle(target).scrollMarginBlockStart)
    : 0;
  const start = window.scrollY;
  const requested = target ? start + target.getBoundingClientRect().top - offset : 0;
  const end = Math.max(0, Math.min(requested, root.scrollHeight - root.clientHeight));
  const timing = getComputedStyle(root).getPropertyValue('--motion-scroll').trim();
  const duration = parseFloat(timing) * (timing.endsWith('ms') ? 1 : 1000);
  if (!duration || Math.abs(end - start) < 1) {
    window.scrollTo({ top: end, behavior: 'instant' });
    return;
  }

  const time = performance.now();
  const interruptEvents = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
  let frame;
  function stop() {
    cancelAnimationFrame(frame);
    interruptEvents.forEach((event) => window.removeEventListener(event, stop, true));
    cancelScroll = undefined;
  }
  function animate(now) {
    const progress = Math.max(0, Math.min(1, (now - time) / duration));
    const eased = 1 - (1 - progress) ** 3;
    window.scrollTo({ top: start + (end - start) * eased, behavior: 'instant' });
    if (progress < 1) frame = requestAnimationFrame(animate);
    else stop();
  }

  interruptEvents.forEach((event) => window.addEventListener(event, stop, { capture: true, passive: true }));
  cancelScroll = stop;
  frame = requestAnimationFrame(animate);
}
