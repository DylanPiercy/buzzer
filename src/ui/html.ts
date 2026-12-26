/** Shared HTML helpers. Escape user-provided values before interpolating them into markup. */
export const esc = (value: unknown) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

export const checked = (v: boolean) => (v ? 'checked' : '');

export const selected = (v: boolean) => (v ? 'selected' : '');

export const disabled = (v: boolean) => (v ? 'disabled' : '');

export const btn = (label: string, action: string, style = '', off = false) =>
  html`<button type="button" data-action="${action}" class="button ${style}" ${disabled(off)}>${label}</button>`;

// Markup composition, not auto-escaping. Use esc() for dynamic text and attributes.
// The tag also lets Prettier format embedded HTML for readability.
export function html(strings: TemplateStringsArray, ...values: unknown[]): string {
  return strings.reduce((result, part, index) => result + (index === 0 ? '' : String(values[index - 1])) + part, '');
}
