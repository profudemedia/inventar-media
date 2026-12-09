import { h } from './dom.js';

// A canvas to sign on with a finger, stylus or mouse.
//   pad.element goes in the page; pad.isEmpty(); pad.clear();
//   await pad.toBlob() -> PNG; pad.onChange is called after each stroke or clear.
//
// Strokes are kept as points relative to the box (0..1), not only as pixels,
// so the signature is redrawn sharply whenever the box changes size: the
// phone rotating, a scrollbar appearing, or the screen being redrawn.
export function signaturePad() {
  const canvas = h('canvas', { class: 'signature-canvas', 'aria-label': 'Semnătura' });
  const ctx = canvas.getContext('2d');
  const strokes = []; // [[{x, y}, ...], ...] with x, y in 0..1
  let current = null;

  function size() {
    const rect = canvas.getBoundingClientRect();
    return { width: rect.width, height: rect.height };
  }

  function setPen(ratio) {
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#111';
    ctx.fillStyle = '#111';
  }

  function drawStroke(stroke, width, height) {
    const [first, ...rest] = stroke;
    ctx.beginPath();
    if (rest.length === 0) {
      ctx.arc(first.x * width, first.y * height, ctx.lineWidth / 2, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    ctx.moveTo(first.x * width, first.y * height);
    for (const p of rest) ctx.lineTo(p.x * width, p.y * height);
    ctx.stroke();
  }

  // Match the canvas pixels to its size on screen (sharp on phones) and
  // redraw every stroke. Does nothing while the box is not on screen.
  function redraw() {
    const { width, height } = size();
    if (!width || !height) return;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    setPen(ratio);
    for (const stroke of strokes) drawStroke(stroke, width, height);
  }

  const point = (event) => {
    const rect = canvas.getBoundingClientRect();
    return { x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height };
  };

  canvas.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    canvas.setPointerCapture(event.pointerId);
    current = [point(event)];
    strokes.push(current);
    const { width, height } = size();
    drawStroke(current, width, height);
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!current) return;
    event.preventDefault();
    const p = point(event);
    const prev = current[current.length - 1];
    current.push(p);
    const { width, height } = size();
    ctx.beginPath();
    ctx.moveTo(prev.x * width, prev.y * height);
    ctx.lineTo(p.x * width, p.y * height);
    ctx.stroke();
  });
  const end = () => {
    if (current) changed();
    current = null;
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);

  function clear() {
    strokes.length = 0;
    current = null;
    redraw();
  }

  const clearButton = h('button', {
    type: 'button', class: 'link-button',
    onclick: () => { clear(); changed(); },
  }, 'Șterge și semnează din nou');

  const element = h('div', { class: 'signature' },
    canvas,
    h('div', { class: 'signature-foot' }, h('span', { class: 'hint' }, 'Semnați cu degetul în chenar.'), clearButton),
  );

  // Redraw whenever the box appears on screen or changes size.
  new ResizeObserver(redraw).observe(canvas);

  const pad = {
    element,
    onChange: null,
    isEmpty: () => strokes.length === 0,
    clear,
    // PNG on a white background, so it reads well anywhere it is shown.
    toBlob: () => new Promise((resolve) => {
      const out = document.createElement('canvas');
      out.width = canvas.width;
      out.height = canvas.height;
      const o = out.getContext('2d');
      o.fillStyle = '#fff';
      o.fillRect(0, 0, out.width, out.height);
      o.drawImage(canvas, 0, 0);
      out.toBlob(resolve, 'image/png');
    }),
  };

  function changed() {
    element.dispatchEvent(new Event('change'));
    pad.onChange?.();
  }

  return pad;
}
