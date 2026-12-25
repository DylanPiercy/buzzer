import type { Settings } from './game';
import { minQuestionLimitSeconds, maxQuestionLimitSeconds } from './question-clock';

export type SettingKey = keyof Settings;
export type SettingRaw = string | boolean;
const keys: SettingKey[] = [
  'mode',
  'correctPoints',
  'incorrectPoints',
  'eliminateOnIncorrect',
  'answerTimeSeconds',
  'questionTimerEnabled',
  'questionTimeLimitSeconds',
  'skipFinalBuzz',
  'midGameJoin',
  'sound',
  'displayAnimations',
  'gameSoundEffects',
  'countdownSoundEffects',
];
export function isSettingKey(key: string): key is SettingKey {
  return keys.includes(key as SettingKey);
}

function parse(key: SettingKey, raw: SettingRaw): string | number | boolean | undefined {
  if (key === 'mode') return raw === 'individual' || raw === 'teams' ? raw : undefined;
  if (
    key === 'correctPoints' ||
    key === 'incorrectPoints' ||
    key === 'answerTimeSeconds' ||
    key === 'questionTimeLimitSeconds'
  ) {
    if (typeof raw !== 'string' || !raw.trim()) return undefined;
    const n = Number(raw);
    if (!Number.isInteger(n)) return undefined;
    if (key === 'correctPoints') return n >= 0 && n <= 100 ? n : undefined;
    if (key === 'incorrectPoints') return n >= -100 && n <= 0 ? n : undefined;
    if (key === 'questionTimeLimitSeconds')
      return n === 0 || (n >= minQuestionLimitSeconds && n <= maxQuestionLimitSeconds) ? n : undefined;
    return n === 0 || (n >= 3 && n <= 15) ? n : undefined;
  }
  return typeof raw === 'boolean' ? raw : undefined;
}
interface Edit {
  raw: SettingRaw;
  value: string | number | boolean | undefined;
}
interface Batch {
  patch: Partial<Settings>;
  entries: Map<SettingKey, Edit>;
}

/** Track changes per field. A write acknowledgement cannot discard a newer edit. */
export class SettingsEdits {
  private edits = new Map<SettingKey, Edit>();
  edit(key: SettingKey, raw: SettingRaw) {
    this.edits.set(key, { raw, value: parse(key, raw) });
  }
  value(key: SettingKey, fallback: SettingRaw): SettingRaw {
    return this.edits.get(key)?.raw ?? fallback;
  }
  invalid(key: SettingKey): boolean {
    const edit = this.edits.get(key);
    return !!edit && edit.value === undefined;
  }
  get hasInvalid(): boolean {
    return [...this.edits.values()].some((edit) => edit.value === undefined);
  }
  get validationMessage(): string | undefined {
    if (this.invalid('incorrectPoints')) {
      const raw = this.value('incorrectPoints', '');
      if (typeof raw === 'string' && Number(raw) > 0) return 'Incorrect answer points cannot be more than 0.';
      return 'Incorrect answer points must be a whole number between -100 and 0.';
    }
    if (this.invalid('correctPoints')) return 'Correct answer points must be a whole number between 0 and 100.';
    if (this.invalid('answerTimeSeconds')) return 'Answer countdown must be off or between 3 and 15 seconds.';
    if (this.invalid('questionTimeLimitSeconds'))
      return 'Question time limit must be 0 (stopwatch) or a whole number between 10 and 120 seconds.';
    if (this.hasInvalid) return 'Check the invalid game setting.';
    return undefined;
  }
  discard(key: SettingKey) {
    this.edits.delete(key);
  }
  get pending(): boolean {
    return this.edits.size > 0;
  }
  batch(): Batch {
    const patch: Partial<Settings> = {},
      entries = new Map<SettingKey, Edit>();
    for (const [key, edit] of this.edits) {
      if (edit.value === undefined) continue;
      Object.assign(patch, { [key]: edit.value });
      entries.set(key, edit);
    }
    return { patch, entries };
  }
  acknowledge(batch: Batch) {
    for (const [key, edit] of batch.entries) {
      if (this.edits.get(key) === edit) this.edits.delete(key);
    }
  }
}
