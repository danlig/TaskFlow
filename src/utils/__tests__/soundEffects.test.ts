import { describe, expect, it } from 'vitest';
import {
  isSoundEnabled,
  playPomodoroCompleteSound,
  playTaskCompleteSound,
  setSoundEnabledCache,
  triggerHaptic,
} from '../soundEffects';

describe('soundEffects', () => {
  it('toggles cached sound preference safely', () => {
    setSoundEnabledCache(false);
    expect(isSoundEnabled()).toBe(false);

    setSoundEnabledCache(true);
    expect(isSoundEnabled()).toBe(true);
  });

  it('is safe to invoke in Node/SSR environments without window or AudioContext', () => {
    expect(() => playTaskCompleteSound()).not.toThrow();
    expect(() => playTaskCompleteSound(true)).not.toThrow();
    expect(() => playPomodoroCompleteSound('focus')).not.toThrow();
    expect(() => playPomodoroCompleteSound('shortBreak', true)).not.toThrow();
    expect(() => playPomodoroCompleteSound('longBreak')).not.toThrow();
    expect(() => triggerHaptic(15)).not.toThrow();
  });
});
