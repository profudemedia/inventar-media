import { h, message } from './dom.js';

// A small modal form.
//   const saved = await formDialog({
//     title: 'Categorie nouă',
//     fields: [{ name: 'name', label: 'Nume', required: true }],
//     submitLabel: 'Salvează',
//     onSubmit: async (values) => null | 'error text',   // null closes the dialog
//     extra: (dialog, close) => element,                 // optional, e.g. a delete button
//   });
// Field types: text (default), number, select ({ options: [[value, label]] }),
// textarea, checkbox, info ({ text }), element ({ element }). onInput(value, inputs) on any
// input field runs as the person types. Resolves true if saved, false if cancelled.
export function formDialog({ title, intro, fields, submitLabel = 'Salvează', onSubmit, extra }) {
  return new Promise((resolve) => {
    const status = h('p', { class: 'message' });
    const inputs = {};

    const rows = fields.map((f) => {
      if (f.type === 'info') return h('p', { class: 'hint' }, f.text);
      if (f.type === 'element') return f.element;
      let input;
      if (f.type === 'select') {
        input = h('select', { name: f.name, disabled: f.disabled },
          f.options.map(([value, label]) =>
            h('option', { value: String(value), selected: String(value) === String(f.value ?? '') }, label)));
      } else if (f.type === 'textarea') {
        input = h('textarea', { name: f.name, rows: f.rows ?? '3', placeholder: f.placeholder }, f.value ?? '');
      } else if (f.type === 'checkbox') {
        input = h('input', { type: 'checkbox', name: f.name, checked: !!f.value });
        inputs[f.name] = input;
        return h('label', { class: 'check' }, input, f.label);
      } else {
        input = h('input', {
          type: f.type ?? 'text', name: f.name, value: f.value ?? '', required: f.required,
          min: f.min, max: f.max, placeholder: f.placeholder, autocomplete: 'off',
          readonly: f.readonly, inputmode: f.inputmode,
        });
      }
      if (f.onInput) input.addEventListener('input', () => f.onInput(input.value, inputs));
      inputs[f.name] = input;
      return h('label', {}, f.label, input, f.hint ? h('span', { class: 'hint' }, f.hint) : null);
    });

    const values = () => Object.fromEntries(Object.entries(inputs).map(([k, el]) =>
      [k, el.type === 'checkbox' ? el.checked : el.value]));

    let done = false;
    const close = (saved) => {
      if (done) return;
      done = true;
      dialog.close();
      dialog.remove();
      resolve(saved);
    };

    const submit = h('button', { type: 'submit', class: 'button primary' }, submitLabel);
    const form = h('form', {
      class: 'stack',
      onsubmit: async (event) => {
        event.preventDefault();
        submit.disabled = true;
        message(status, '');
        const error = await onSubmit(values(), inputs);
        submit.disabled = false;
        if (error) return message(status, error);
        close(true);
      },
    },
      h('h2', {}, title),
      intro ? h('p', {}, intro) : null,
      rows,
      status,
      h('div', { class: 'button-row' },
        h('button', { type: 'button', class: 'button', onclick: () => close(false) }, 'Renunță'),
        submit),
      extra ? extra(close) : null,
    );

    const dialog = h('dialog', { class: 'dialog' }, form);
    dialog.addEventListener('cancel', (event) => { event.preventDefault(); close(false); });
    document.body.append(dialog);
    dialog.showModal();
    form.querySelector('input:not([type=checkbox]):not([readonly]), select, textarea')?.focus();
  });
}
