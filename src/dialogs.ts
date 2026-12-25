import { displayPairToken, startDisplayScanner } from './display-scanner';

// Keep dialogs outside #app so realtime game updates cannot destroy their contents or focus.
type DialogField = { label: string; value: string; readOnly?: boolean; maxLength?: number };
interface DialogOptions {
  title: string;
  description?: string;
  confirmLabel: string;
  danger?: boolean;
  field?: DialogField;
  closeOnly?: boolean;
  scannerOrigin?: string;
}

let dismissActive: (() => void) | undefined;
export function dismissDialog() { dismissActive?.(); }

function openDialog(options: DialogOptions): Promise<string | null> {
  if (dismissActive) return Promise.resolve(null);
  return new Promise(resolve => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = document.createElement('dialog');
    dialog.className = 'buzzer-dialog' + (options.danger ? ' is-danger' : '');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', 'dialog-title');
    dialog.setAttribute('aria-describedby', 'dialog-description');
    dialog.innerHTML = `
      <form class="dialog-form" novalidate>
        <div class="dialog-heading">
          <h2 id="dialog-title"></h2>
          <button type="button" class="dialog-close" aria-label="Close dialog">×</button>
        </div>
        <p id="dialog-description" class="dialog-description"></p>
        <div class="dialog-scanner" hidden>
          <div class="scanner-preview" hidden><video autoplay muted playsinline aria-label="QR scanner camera preview"></video></div>
          <p class="scanner-status" role="status"></p>
        </div>
        <label class="dialog-field" hidden>
          <span></span>
          <input type="text" autocomplete="off" aria-describedby="dialog-field-error">
          <span id="dialog-field-error" class="dialog-error" role="alert" hidden></span>
        </label>
        <div class="dialog-actions">
          <button type="button" class="button dialog-cancel">Cancel</button>
          <button type="submit" class="button dialog-confirm"></button>
        </div>
      </form>`;

    const form = dialog.querySelector<HTMLFormElement>('form')!;
    const title = dialog.querySelector<HTMLElement>('#dialog-title')!;
    const description = dialog.querySelector<HTMLElement>('#dialog-description')!;
    const field = dialog.querySelector<HTMLLabelElement>('.dialog-field')!;
    const scanner = dialog.querySelector<HTMLElement>('.dialog-scanner')!;
    const preview = scanner.querySelector<HTMLElement>('.scanner-preview')!;
    const video = scanner.querySelector<HTMLVideoElement>('video')!;
    const scannerStatus = scanner.querySelector<HTMLElement>('.scanner-status')!;
    const input = field.querySelector<HTMLInputElement>('input')!;
    const fieldError = field.querySelector<HTMLElement>('.dialog-error')!;
    const cancel = dialog.querySelector<HTMLButtonElement>('.dialog-cancel')!;
    const confirm = dialog.querySelector<HTMLButtonElement>('.dialog-confirm')!;
    const close = dialog.querySelector<HTMLButtonElement>('.dialog-close')!;
    title.textContent = options.title;
    description.textContent = options.description ?? '';
    description.hidden = !options.description;
    if (!options.description) dialog.removeAttribute('aria-describedby');
    confirm.textContent = options.confirmLabel;
    confirm.classList.add(options.danger ? 'danger' : 'primary');
    cancel.hidden = !!options.closeOnly;
    if (options.field) {
      field.hidden = false;
      field.querySelector('span')!.textContent = options.field.label;
      input.value = options.field.value;
      input.readOnly = !!options.field.readOnly;
      if (options.field.maxLength !== undefined) input.maxLength = options.field.maxLength;
    }

    const app = document.querySelector<HTMLElement>('#app');
    const previousInert = app?.hasAttribute('inert') ?? false;
    const bodyWasLocked = document.body.classList.contains('dialog-open');
    let backdrop: HTMLElement | undefined, finished = false;
    let stopScanner: (() => void) | undefined;
    function finish(value: string | null) {
      if (finished) return;
      finished = true;
      stopScanner?.();
      dismissActive = undefined;
      document.removeEventListener('keydown', onKeyDown);
      if (dialog.open && typeof dialog.close === 'function') dialog.close();
      dialog.remove(); backdrop?.remove();
      if (!previousInert) app?.removeAttribute('inert');
      if (!bodyWasLocked) document.body.classList.remove('dialog-open');
      if (previous?.isConnected) previous.focus({ preventScroll: true });
      resolve(value);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        finish(null);
      } else if (event.key === 'Tab') {
        // Native dialogs trap focus; this also covers older TV browsers using the fallback.
        const controls = [close, ...(options.field ? [input] : []), ...(options.closeOnly ? [] : [cancel]), confirm];
        const index = controls.indexOf(document.activeElement as HTMLInputElement | HTMLButtonElement);
        if (index < 0 || (event.shiftKey && index === 0) || (!event.shiftKey && index === controls.length - 1)) {
          event.preventDefault();
          controls[event.shiftKey ? controls.length - 1 : 0].focus();
        }
      }
    }
    dismissActive = () => finish(null);
    close.addEventListener('click', dismissActive);
    cancel.addEventListener('click', dismissActive);
    dialog.addEventListener('cancel', event => { event.preventDefault(); finish(null); });
    dialog.addEventListener('close', () => finish(null));
    dialog.addEventListener('click', event => {
      if (event.target === dialog) finish(null); // Native backdrop click.
    });
    input.addEventListener('input', () => {
      fieldError.hidden = true; input.removeAttribute('aria-invalid');
    });
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (options.scannerOrigin) {
        const token = displayPairToken(input.value, options.scannerOrigin);
        if (token) { finish(token); return; }
        fieldError.textContent = 'Enter a valid Buzzer display pairing link or token.';
        fieldError.hidden = false; input.setAttribute('aria-invalid', 'true'); input.focus(); return;
      }
      if (options.field && !options.field.readOnly && !input.value.trim()) {
        fieldError.textContent = 'Enter a name to continue.';
        fieldError.hidden = false;
        input.setAttribute('aria-invalid', 'true'); input.focus(); return;
      }
      finish(options.field && !options.field.readOnly ? input.value.trim() : '');
    });

    document.body.append(dialog);
    document.body.classList.add('dialog-open');
    app?.setAttribute('inert', '');
    try {
      if (typeof dialog.showModal !== 'function') throw new Error('Native dialog unavailable');
      dialog.showModal();
    } catch {
      // A fixed modal and backdrop for browsers without showModal support.
      backdrop = document.createElement('div');
      backdrop.className = 'dialog-fallback-backdrop';
      backdrop.addEventListener('click', () => finish(null));
      document.body.insertBefore(backdrop, dialog);
      dialog.dataset.fallback = '';
      dialog.setAttribute('open', '');
    }
    document.addEventListener('keydown', onKeyDown);
    if (options.scannerOrigin) {
      scanner.hidden = false;
      input.autocapitalize = 'none'; input.spellcheck = false;
      cancel.focus();
      stopScanner = startDisplayScanner(video, value => {
        const token = displayPairToken(value, options.scannerOrigin!);
        if (token) finish(token);
        else if (scannerStatus.textContent !== 'That is not a Buzzer display QR code. Keep scanning.') {
          scannerStatus.textContent = 'That is not a Buzzer display QR code. Keep scanning.';
        }
      }, (message, showPreview) => {
        scannerStatus.textContent = message; preview.hidden = !showPreview;
      });
    } else if (options.field) { input.focus(); input.select(); }
    else (options.closeOnly ? confirm : cancel).focus();
  });
}

export function confirmDialog(options: Omit<DialogOptions, 'field' | 'closeOnly' | 'scannerOrigin'>): Promise<boolean> {
  return openDialog(options).then(value => value !== null);
}

export function nameDialog(title: string, label: string, value: string): Promise<string | null> {
  return openDialog({
    title, description: 'Names must be unique within this game.', confirmLabel: 'Save name',
    field: { label, value, maxLength: 32 }
  });
}

export function copyDialog(url: string): Promise<string | null> {
  return openDialog({
    title: 'Copy link', description: 'Select and copy the link below to share it.',
    confirmLabel: 'Done', closeOnly: true, field: { label: 'Link', value: url, readOnly: true }
  });
}

export function scanDisplayDialog(origin: string): Promise<string | null> {
  return openDialog({
    title: 'Scan display QR', description: 'Open Pair with QR code on the TV and scan its code here.',
    confirmLabel: 'Connect display', scannerOrigin: origin,
    field: { label: 'Or paste a pairing link or token', value: '' }
  });
}
