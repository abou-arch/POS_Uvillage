import { describe, expect, it } from 'vitest';
import { passwordOk, passwordRules, passwordStrength } from './password';

describe('mot de passe', () => {
  it('mêmes règles que le serveur', () => {
    expect(passwordOk('court')).toBe(false);
    expect(passwordOk('azertyuiop')).toBe(false);
    expect(passwordOk('yassine2026', 'yassine')).toBe(false);
    expect(passwordOk('Thé-à-la-menthe7', 'yassine')).toBe(true);
    expect(passwordRules('', 'x').every((r) => !r.ok)).toBe(true);
  });
  it('force indicative', () => {
    expect(passwordStrength('abc')).toBe(0);
    expect(passwordStrength('abcdefgh')).toBe(1);
    expect(passwordStrength('Thé-à-la-menthe7')).toBe(3);
  });
});
