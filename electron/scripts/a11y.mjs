// Shared by the smoke tests: the controls on a page that have no name a screen reader (VoiceOver, Orca) could speak.
// A form field is named by aria-label, aria-labelledby, a <label> or a title; a button, switch or tab also by its own text.
// A select's option text does not name the select. aria-labelledby must point at elements that really have text.
export const UNNAMED = `(() => {
  const text = (n) => (n.textContent || '').replace(/\\s+/g, ' ').trim();
  const named = (e) => {
    if ((e.getAttribute('aria-label') || '').trim()) return true;
    const ids = (e.getAttribute('aria-labelledby') || '').split(/\\s+/).filter(Boolean);
    if (ids.some((id) => { const t = document.getElementById(id); return t && text(t); })) return true;
    const field = /^(INPUT|SELECT|TEXTAREA)$/.test(e.tagName);
    if (field) {
      const labels = [...(e.labels || [])];
      const own = e.closest('label');
      if (own && !labels.includes(own)) labels.push(own);
      const tx = labels.map((l) => { const c = l.cloneNode(true); c.querySelectorAll('select, input, textarea, option').forEach((x) => x.remove()); return text(c); }).join('');
      return Boolean(tx || (e.getAttribute('title') || '').trim());
    }
    return Boolean(text(e) || (e.getAttribute('title') || '').trim());
  };
  return [...document.querySelectorAll('input:not([type=hidden]), select, textarea, button, [role=button], [role=switch], [role=tab]')]
    .filter((e) => !e.closest('[hidden]') && e.getClientRects().length)
    .filter((e) => !named(e))
    .map((e) => e.tagName + '#' + (e.id || e.className || e.name || e.type));
})()`;
