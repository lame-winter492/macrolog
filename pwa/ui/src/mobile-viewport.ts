export function fitMobileViewport() {
  // Mobile Safari keeps its layout viewport while the software keyboard changes
  // the visible viewport. Keep sheets fitted to the visible area.
  const root = document.documentElement;
  const viewport = window.visualViewport;
  let resizeFrame = 0;
  let lastHeight = Math.round(viewport?.height ?? window.innerHeight);
  const fitViewport = () => {
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() => {
      const height = Math.round(viewport?.height ?? window.innerHeight);
      const top = Math.round(viewport?.offsetTop ?? 0);
      const covered = Math.max(0, Math.round(window.innerHeight - height));
      const shrank = height < lastHeight;
      lastHeight = height;
      root.style.setProperty('--visible-height', `${height}px`);
      root.style.setProperty('--visible-top', `${top}px`);
      root.style.setProperty('--keyboard-inset', `${covered}px`);
      if (!shrank) return;
      const field = document.activeElement;
      if (!(field instanceof HTMLElement) || !field.matches('input, textarea, [contenteditable="true"]')) return;
      const container = field.closest<HTMLElement>('.sheet-body, .ask-box');
      if (!container) return;
      const bounds = container.getBoundingClientRect();
      const focused = field.getBoundingClientRect();
      if (focused.bottom > bounds.bottom - 12) container.scrollTop += focused.bottom - bounds.bottom + 12;
      else if (focused.top < bounds.top + 12) container.scrollTop -= bounds.top + 12 - focused.top;
    });
  };
  window.addEventListener('resize', fitViewport);
  viewport?.addEventListener('resize', fitViewport);
  viewport?.addEventListener('scroll', fitViewport);
  fitViewport();
}
