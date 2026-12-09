import { h } from './dom.js';

// A canvas to sign on with a finger, stylus or mouse.
// pad.element goes in the page; pad.isEmpty(); pad.clear(); await pad.toBlob() -> PNG.
export function signaturePad() {
  const canvas = h('canvas', { class: 'signature-canvas', 'aria-label': 'Semnătura' });
  const ctx = canvas.getContext('2d');
  let strokes = 0;
  let drawing = false;
  let last = null;

  // Match the canvas pixels to its size on screen (sharp on phones).
  // keep: redraw what was signed, scaled to the new size (a scrollbar
  // appearing or the phone rotating must not wipe a signature).
  function resize({ keep = false } = {}) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width) return;
    let copy = null;
    if (keep && strokes > 0 && canvas.width && canvas.height) {
      copy = document.createElement('canvas');
      copy.width = canvas.width;
      copy.height = canvas.height;
      copy.getContext('2d').drawImage(canvas, 0, 0);
    }
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(rect.width * ratio);
    canvas.height = Math.round(rect.height * ratio);
    if (copy) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(copy, 0, 0, canvas.width, canvas.height);
    } else {
      strokes = 0;
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#111';
  }

  const point = (event) => {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };

  canvas.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    canvas.setPointerCapture(event.pointerId);
    drawing = true;
    last = point(event);
    ctx.beginPath();
    ctx.arc(last.x, last.y, ctx.lineWidth / 2, 0, Math.PI * 2);
    ctx.fillStyle = ctx.strokeStyle;
    ctx.fill();
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!drawing) return;
    event.preventDefault();
    const p = point(event);
    ctx.beginPath();
    ctx.moveTo(last.x, last.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    last = p;
  });
  const end = () => {
    if (drawing) {
      strokes += 1;
      element.dispatchEvent(new Event('change'));
    }
    drawing = false;
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);

  const clearButton = h('button', {
    type: 'button', class: 'link-button',
    onclick: () => { resize(); element.dispatchEvent(new Event('change')); },
  }, 'Șterge și semnează din nou');

  const element = h('div', { class: 'signature' },
    canvas,
    h('div', { class: 'signature-foot' }, h('span', { class: 'hint' }, 'Semnați cu degetul în chenar.'), clearButton),
  );

  // Size the canvas once it is on screen, and again if the phone is rotated.
  new ResizeObserver(() => {
    if (canvas.width !== Math.round(canvas.getBoundingClientRect().width * (window.devicePixelRatio || 1))) {
      resize({ keep: true });
    }
  }).observe(canvas);

  return {
    element,
    isEmpty: () => strokes === 0,
    clear: resize,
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
}
