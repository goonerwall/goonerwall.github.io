import { el } from './util.js';

export function toast(message, ms = 4200) {
  const host = document.getElementById('toasts');
  if (!host) return;
  const node = el('div', { class: 'toast' }, message);
  host.append(node);
  setTimeout(() => {
    node.classList.add('out');
    setTimeout(() => node.remove(), 320);
  }, ms);
}

/**
 * Generic form modal. `fields` is an array of
 *   { name, label, type: text|textarea|select|number, value, placeholder, options }
 * Resolves with a values object, or null when cancelled.
 */
export function openModal({ title, hint, fields = [], submit = 'add', validate }) {
  return new Promise((resolve) => {
    const host = document.getElementById('modal-host');
    if (!host) return resolve(null);

    // One modal at a time — a second open would stack forms and submit the wrong one.
    host.innerHTML = '';

    const form = el('form', { class: 'modal' });
    form.append(el('h3', {}, title));
    if (hint) form.append(el('p', { class: 'modal-hint' }, hint));

    const inputs = new Map();

    for (const f of fields) {
      const field = el('div', { class: 'field' });
      field.append(el('label', { for: `f-${f.name}` }, f.label));

      let input;
      if (f.type === 'select') {
        input = el('select', { id: `f-${f.name}`, name: f.name, autocomplete: 'off' });
        for (const opt of f.options || []) {
          const value = typeof opt === 'string' ? opt : opt.value;
          const label = typeof opt === 'string' ? opt : opt.label;
          const o = el('option', { value }, label);
          if (String(f.value ?? '') === String(value)) o.selected = true;
          input.append(o);
        }
      } else if (f.type === 'textarea') {
        input = el('textarea', {
          id: `f-${f.name}`,
          name: f.name,
          placeholder: f.placeholder || '',
          spellcheck: false,
          autocomplete: 'off',
        });
        input.value = f.value || '';
      } else {
        input = el('input', {
          id: `f-${f.name}`,
          name: f.name,
          type: f.type || 'text',
          placeholder: f.placeholder || '',
          autocomplete: 'off',
          spellcheck: false,
        });
        input.value = f.value ?? '';
      }

      inputs.set(f.name, input);
      field.append(input);
      form.append(field);
    }

    const actions = el('div', { class: 'modal-actions' });
    const cancel = el('button', { type: 'button' }, 'cancel');
    const ok = el('button', { type: 'submit', class: 'primary' }, submit);
    actions.append(cancel, ok);
    form.append(actions);

    const scrim = el('div', { class: 'modal-scrim' });
    host.append(scrim, form);
    host.classList.add('open');

    const cleanup = () => {
      host.classList.remove('open');
      host.innerHTML = '';
      document.removeEventListener('keydown', onKey, true);
    };

    const close = (value) => {
      cleanup();
      resolve(value);
    };

    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close(null);
      }
    };
    document.addEventListener('keydown', onKey, true);

    scrim.addEventListener('click', () => close(null));
    cancel.addEventListener('click', () => close(null));

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const values = {};
      for (const [name, input] of inputs) values[name] = input.value;
      if (validate) {
        const problem = validate(values);
        if (problem) {
          toast(problem, 3200);
          return;
        }
      }
      close(values);
    });

    requestAnimationFrame(() => {
      const first = fields.length ? inputs.get(fields[0].name) : null;
      first?.focus();
    });
  });
}
