// Tiny element builder. Text always goes in as text nodes, never as HTML,
// so names and notes typed by users can't inject markup.
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs ?? {})) {
    if (value === false || value == null) continue;
    if (key.startsWith('on') && typeof value === 'function') {
      el.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (key === 'class') {
      el.className = value;
    } else if (value === true) {
      el.setAttribute(key, '');
    } else {
      el.setAttribute(key, value);
    }
  }
  for (const child of children.flat(Infinity)) {
    if (child == null || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

// A status line under a form: kind is 'error', 'ok' or 'info'.
export function message(el, text, kind = 'error') {
  el.textContent = text ?? '';
  el.className = `message ${text ? kind : ''}`;
  el.setAttribute('role', kind === 'error' ? 'alert' : 'status');
}

export function formatDate(iso) {
  return new Date(iso).toLocaleString('ro-RO', {
    day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

// Disable a form's controls while a request runs.
export async function busy(form, fn) {
  const controls = form.querySelectorAll('input, button, select, textarea');
  controls.forEach((c) => (c.disabled = true));
  try {
    return await fn();
  } finally {
    controls.forEach((c) => (c.disabled = false));
  }
}
