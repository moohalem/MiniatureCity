/** Tiny DOM helpers so UI modules stay framework-free. */
type Attrs = Record<string, string | number | boolean | ((e: Event) => void) | undefined>;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: (Node | string | null | undefined)[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (typeof v === 'function') el.addEventListener(k.replace(/^on/, '').toLowerCase(), v);
    else if (k === 'class') el.className = String(v);
    else if (k === 'text') el.textContent = String(v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  for (const c of children) if (c !== null && c !== undefined) el.append(c);
  return el;
}

export interface SliderOpts {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  format?: (v: number) => string;
  onInput: (v: number) => void;
  /** Fire on release only (for expensive actions). */
  onChange?: (v: number) => void;
}

export function slider(o: SliderOpts): { root: HTMLElement; input: HTMLInputElement; set(v: number): void } {
  const fmt = o.format ?? ((v: number) => String(v));
  const out = h('output', { text: fmt(o.value) });
  const input = h('input', { type: 'range', min: o.min, max: o.max, step: o.step, value: o.value, 'aria-label': o.label });
  input.addEventListener('input', () => {
    const v = Number(input.value);
    out.textContent = fmt(v);
    o.onInput(v);
  });
  if (o.onChange) input.addEventListener('change', () => o.onChange?.(Number(input.value)));
  const root = h('div', { class: 'field' }, h('div', { class: 'row' }, h('label', { text: o.label }), out), input);
  return {
    root,
    input,
    set(v: number) {
      input.value = String(v);
      out.textContent = fmt(v);
    },
  };
}

export function checkbox(label: string, checked: boolean, onChange: (v: boolean) => void): { root: HTMLElement; input: HTMLInputElement } {
  const input = h('input', { type: 'checkbox' });
  input.checked = checked;
  input.addEventListener('change', () => onChange(input.checked));
  return { root: h('label', { class: 'chk' }, input, label), input };
}

export function buttonRow(items: { label: string; title?: string; onClick: () => void; id?: string }[], cls = 'btns'): { root: HTMLElement; buttons: HTMLButtonElement[] } {
  const buttons = items.map((it) => h('button', { type: 'button', title: it.title, 'data-id': it.id, onclick: it.onClick }, it.label));
  return { root: h('div', { class: cls }, ...buttons), buttons };
}

export function section(title: string, ...children: (Node | null)[]): HTMLElement {
  return h('section', { class: 'sec' }, h('h3', { text: title }), ...children);
}
