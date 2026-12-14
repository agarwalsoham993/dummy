// Shared by the smoke tests: the controls on a page that have no name a screen reader (VoiceOver, Orca) could speak.
// A name comes from aria-label, aria-labelledby, a <label>, the visible text, or a title; hidden controls do not count.
export const UNNAMED = `[...document.querySelectorAll('input:not([type=hidden]), select, textarea, button, [role=button], [role=switch], [role=tab]')]
  .filter((e) => !e.closest('[hidden]') && e.getClientRects().length)
  .filter((e) => !(e.getAttribute('aria-label') || e.getAttribute('aria-labelledby') || (e.labels && e.labels.length) || e.closest('label') || (e.textContent || '').trim() || e.getAttribute('title')))
  .map((e) => e.tagName + '#' + (e.id || e.className || e.name || e.type))`;
