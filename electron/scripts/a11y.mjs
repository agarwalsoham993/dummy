// Shared by the smoke tests: the controls on a page that have no name a screen reader (VoiceOver, Orca) could speak.
// A form field is named by aria-label, aria-labelledby, a <label> or a title; a button, switch or tab also by its own text.
// A select's option text does not name the select. aria-labelledby must point at elements that really have text.
export const UNNAMED = `(() => {
  // visible text only: aria-hidden and hidden parts (an "×" icon) do not name a control. A label an aria-labelledby points at counts as it is.
  const text = (n, deep) => { const c = n.cloneNode(true); if (!deep) c.querySelectorAll('[aria-hidden="true"], [hidden]').forEach((x) => x.remove()); c.querySelectorAll('img[alt]').forEach((i) => i.replaceWith(i.getAttribute('alt'))); return (c.textContent || '').replace(/\\s+/g, ' ').trim(); };
  const named = (e) => {
    if ((e.getAttribute('aria-label') || '').trim()) return true;
    const ids = (e.getAttribute('aria-labelledby') || '').split(/\\s+/).filter(Boolean);
    if (ids.some((id) => { const t = document.getElementById(id); return t && text(t, true); })) return true;
    const type = (e.getAttribute('type') || '').toLowerCase();
    if (e.tagName === 'INPUT' && ['submit', 'reset'].includes(type)) return true; // the browser's own "Submit"/"Reset" names it when there is no value
    if (e.tagName === 'INPUT' && type === 'button') return Boolean((e.value || '').trim() || (e.getAttribute('title') || '').trim()); // a plain button has no default name
    if (e.tagName === 'INPUT' && type === 'image' && (e.getAttribute('alt') || '').trim()) return true;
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
