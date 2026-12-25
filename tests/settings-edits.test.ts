import { describe, expect, it } from 'vitest';
import { SettingsEdits, isSettingKey } from '../src/settings-edits';

describe('lobby setting autosave', () => {
  it('automatically saves independent effect preferences', () => {
    const edits = new SettingsEdits();
    for (const key of ['displayAnimations', 'gameSoundEffects', 'countdownSoundEffects'] as const) {
      expect(isSettingKey(key)).toBe(true);
      edits.edit(key, false);
    }
    expect(edits.batch().patch).toEqual({
      displayAnimations: false,
      gameSoundEffects: false,
      countdownSoundEffects: false,
    });
    edits.acknowledge(edits.batch());
    expect(edits.pending).toBe(false);
  });
  it('captures only changed fields and preserves an invalid number for editing', () => {
    const edits = new SettingsEdits();
    edits.edit('correctPoints', '');
    edits.edit('mode', 'individual');
    expect(edits.value('correctPoints', '1')).toBe('');
    expect(edits.hasInvalid).toBe(true);
    expect(edits.batch().patch).toEqual({ mode: 'individual' });
    edits.acknowledge(edits.batch());
    expect(edits.pending).toBe(true);
    expect(edits.hasInvalid).toBe(true);
    edits.edit('correctPoints', '15');
    expect(edits.batch().patch).toEqual({ correctPoints: 15 });
    edits.acknowledge(edits.batch());
    expect(edits.pending).toBe(false);
  });
  it('does not discard a newer edit when an older save completes', () => {
    const edits = new SettingsEdits();
    edits.edit('mode', 'individual');
    const first = edits.batch();
    edits.edit('mode', 'teams');
    edits.edit('sound', false);
    edits.acknowledge(first);
    expect(edits.batch().patch).toEqual({ mode: 'teams', sound: false });
    edits.acknowledge(edits.batch());
    expect(edits.pending).toBe(false);
  });
  it.each([
    ['correctPoints', '-1'],
    ['correctPoints', '101'],
    ['correctPoints', '1.5'],
    ['incorrectPoints', '1'],
    ['incorrectPoints', '-101'],
    ['incorrectPoints', '-0.5'],
    ['answerTimeSeconds', '2'],
    ['answerTimeSeconds', '16'],
    ['answerTimeSeconds', '3.5'],
  ] as const)('rejects invalid %s value %s', (key, value) => {
    const edits = new SettingsEdits();
    edits.edit(key, value);
    expect(edits.hasInvalid).toBe(true);
    expect(edits.batch().patch).toEqual({});
  });
  it('explains why positive incorrect-answer points are rejected', () => {
    const edits = new SettingsEdits();
    edits.edit('incorrectPoints', '1');
    expect(edits.validationMessage).toBe('Incorrect answer points cannot be more than 0.');
    edits.edit('incorrectPoints', '-101');
    expect(edits.validationMessage).toBe('Incorrect answer points must be a whole number between -100 and 0.');
    edits.edit('incorrectPoints', '0');
    expect(edits.validationMessage).toBeUndefined();
  });
  it('accepts zero and false without substituting defaults', () => {
    const edits = new SettingsEdits();
    edits.edit('correctPoints', '0');
    edits.edit('incorrectPoints', '0');
    edits.edit('answerTimeSeconds', '0');
    edits.edit('eliminateOnIncorrect', false);
    expect(edits.batch().patch).toEqual({
      correctPoints: 0,
      incorrectPoints: 0,
      answerTimeSeconds: 0,
      eliminateOnIncorrect: false,
    });
    expect(edits.value('eliminateOnIncorrect', true)).toBe(false);
  });
});

it('autosaves the independent question timer and validates the optional maximum', () => {
  const edits = new SettingsEdits();
  expect(isSettingKey('questionTimerEnabled')).toBe(true);
  expect(isSettingKey('questionTimeLimitSeconds')).toBe(true);
  edits.edit('questionTimerEnabled', true);
  for (const value of ['0', '10', '60', '120']) {
    edits.edit('questionTimeLimitSeconds', value);
    expect(edits.batch().patch).toEqual({ questionTimerEnabled: true, questionTimeLimitSeconds: Number(value) });
    expect(edits.validationMessage).toBeUndefined();
  }
  for (const value of ['', '9', '121', '-1', '10.5']) {
    edits.edit('questionTimeLimitSeconds', value);
    expect(edits.hasInvalid).toBe(true);
    expect(edits.batch().patch).toEqual({ questionTimerEnabled: true });
    expect(edits.validationMessage).toContain('10 and 120');
  }
});
