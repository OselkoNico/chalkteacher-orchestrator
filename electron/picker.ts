/**
 * El selector que se mete en la página del navegador de la app para que
 * señales qué quieres cambiar: un clic elige un elemento y un arrastre, una
 * zona. Escape lo cancela.
 *
 * Corre en un mundo aislado (executeJavaScriptInIsolatedWorld): comparte el
 * DOM con la página pero no sus variables, así que la página no puede ver ni
 * cambiar lo que devuelve. Lo que pinta va en un shadow root cerrado, para
 * que los estilos de la página no lo deformen. Se queda con el clic: la
 * página no lo recibe, así que elegir un botón no lo pulsa.
 *
 * Es un texto y no una función porque se manda tal cual a la página: así el
 * empaquetador no puede meterle ayudas suyas que allí no existen. Devuelve una
 * promesa que se resuelve con lo elegido o con null.
 */
export const PICKER_WORLD = 1001;

export const PICKER_SCRIPT = String.raw`(() => {
  if (window.__chalkPick) window.__chalkPick.cancel();
  const MAX_ELEMENTS = 5;
  const DRAG = 6;
  const host = document.createElement('div');
  host.setAttribute('data-chalk-picker', '');
  host.style.cssText = 'all: initial; position: fixed; inset: 0; z-index: 2147483647; cursor: crosshair;';
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML =
    '<style>' +
    '.box{position:fixed;pointer-events:none;border:2px solid #f4e07a;background:rgb(244 224 122 / 12%);border-radius:3px;display:none;box-sizing:border-box}' +
    '.tag{position:fixed;pointer-events:none;display:none;font:12px ui-monospace,Menlo,monospace;color:#0b0f0d;background:#f4e07a;padding:2px 6px;border-radius:3px;max-width:60vw;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '.drag{border-style:dashed}' +
    '</style><div class="box"></div><div class="tag"></div>';
  const box = root.querySelector('.box');
  const tag = root.querySelector('.tag');
  document.documentElement.appendChild(host);

  const ours = (el) => el === host || host.contains(el);
  const under = (x, y) =>
    document.elementsFromPoint(x, y).find((el) => !ours(el) && el !== document.documentElement && el !== document.body) || null;

  const esc = (value) => (window.CSS && CSS.escape ? CSS.escape(value) : String(value).replace(/[^a-zA-Z0-9_-]/g, '\\$&'));
  const unique = (selector) => {
    try { return document.querySelectorAll(selector).length === 1; } catch { return false; }
  };
  const part = (el) => {
    let s = el.tagName.toLowerCase();
    const classes = Array.from(el.classList).filter((c) => /^[a-zA-Z_-][\w-]*$/.test(c) && c.length < 40).slice(0, 2);
    for (const c of classes) s += '.' + esc(c);
    const parent = el.parentElement;
    if (parent) {
      const same = Array.from(parent.children).filter((c) => c.tagName === el.tagName);
      if (same.length > 1 && !classes.length) s += ':nth-of-type(' + (same.indexOf(el) + 1) + ')';
    }
    return s;
  };
  const selectorOf = (el) => {
    if (el.id && unique('#' + esc(el.id))) return '#' + esc(el.id);
    const testId = el.getAttribute('data-testid');
    if (testId && unique('[data-testid="' + testId.replace(/"/g, '\\"') + '"]')) return '[data-testid="' + testId.replace(/"/g, '\\"') + '"]';
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && node !== document.body && parts.length < 4) {
      if (node.id && unique('#' + esc(node.id))) { parts.unshift('#' + esc(node.id)); break; }
      parts.unshift(part(node));
      if (unique(parts.join(' > '))) break;
      node = node.parentElement;
    }
    return parts.join(' > ').slice(0, 300);
  };
  const describe = (el) => {
    const text = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 200);
    let html = el.outerHTML.replace(/\s+/g, ' ');
    if (html.length > 800) html = html.slice(0, 797) + '…';
    return { selector: selectorOf(el), tag: el.tagName.toLowerCase(), text, html };
  };
  const rectOf = (r) => ({ x: r.left, y: r.top, width: r.width, height: r.height });
  const show = (r, label, dashed) => {
    box.style.display = 'block';
    box.className = dashed ? 'box drag' : 'box';
    box.style.left = r.x + 'px';
    box.style.top = r.y + 'px';
    box.style.width = r.width + 'px';
    box.style.height = r.height + 'px';
    if (label) {
      tag.style.display = 'block';
      tag.textContent = label;
      tag.style.left = Math.max(0, r.x) + 'px';
      tag.style.top = (r.y > 24 ? r.y - 22 : r.y + r.height + 4) + 'px';
    } else tag.style.display = 'none';
  };
  const inside = (r) => {
    const found = [];
    for (const el of document.body ? document.body.querySelectorAll('*') : []) {
      if (ours(el)) continue;
      const b = el.getBoundingClientRect();
      if (b.width < 1 || b.height < 1) continue;
      if (b.left >= r.x && b.top >= r.y && b.right <= r.x + r.width && b.bottom <= r.y + r.height) {
        if (!found.some((f) => f.contains(el))) found.push(el);
        if (found.length >= MAX_ELEMENTS) break;
      }
    }
    return found;
  };

  return new Promise((resolve) => {
    let start = null;
    let dragging = false;
    const finish = (value) => {
      host.remove();
      window.removeEventListener('keydown', onKey, true);
      delete window.__chalkPick;
      resolve(value);
    };
    const result = (kind, rect, elements) => ({
      kind,
      url: location.href,
      rect,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      elements: elements.map(describe),
    });
    const onKey = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        finish(null);
      }
    };
    const area = (event) => ({
      x: Math.min(start.x, event.clientX),
      y: Math.min(start.y, event.clientY),
      width: Math.abs(event.clientX - start.x),
      height: Math.abs(event.clientY - start.y),
    });
    host.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      start = { x: event.clientX, y: event.clientY };
      dragging = false;
      host.setPointerCapture(event.pointerId);
    });
    host.addEventListener('pointermove', (event) => {
      if (start && (dragging || Math.hypot(event.clientX - start.x, event.clientY - start.y) > DRAG)) {
        dragging = true;
        const r = area(event);
        show(r, Math.round(r.width) + '×' + Math.round(r.height), true);
        return;
      }
      const el = under(event.clientX, event.clientY);
      if (el) show(rectOf(el.getBoundingClientRect()), selectorOf(el), false);
      else box.style.display = tag.style.display = 'none';
    });
    host.addEventListener('pointerup', (event) => {
      if (!start) return;
      if (dragging) {
        const r = area(event);
        let elements = inside(r);
        if (!elements.length) {
          const center = under(r.x + r.width / 2, r.y + r.height / 2);
          if (center) elements = [center];
        }
        finish(result('zona', r, elements));
        return;
      }
      const el = under(event.clientX, event.clientY);
      if (el) finish(result('elemento', rectOf(el.getBoundingClientRect()), [el]));
      start = null;
    });
    host.addEventListener('click', (event) => { event.preventDefault(); event.stopPropagation(); }, true);
    window.addEventListener('keydown', onKey, true);
    window.__chalkPick = { cancel: () => finish(null) };
  });
})()`;

/** Cancela un selector en marcha (va al mismo mundo aislado). */
export const CANCEL_PICKER_SCRIPT = 'window.__chalkPick && window.__chalkPick.cancel(); true';
