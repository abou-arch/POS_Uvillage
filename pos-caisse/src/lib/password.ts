// Règles du mot de passe, les mêmes que celles du serveur (server/src/security.js) : affichées pendant la saisie pour que
// personne ne découvre la règle seulement après avoir envoyé le formulaire.
const COMMON = new Set(['password', 'motdepasse', '12345678', '123456789', '1234567890', 'azertyuiop', 'qwertyuiop',
  'azerty123', 'password1', 'iloveyou', '11111111', '00000000', 'caissier', 'superette', 'bienvenue', 'marrakech', 'casablanca']);

export interface PasswordRule { ok: boolean; label: string }

export function passwordRules(password: string, username = ''): PasswordRule[] {
  const lower = password.toLowerCase();
  const name = username.trim().toLowerCase();
  return [
    { ok: password.length >= 8, label: '8 caractères au moins' },
    { ok: password.length > 0 && !COMMON.has(lower) && !/^(.)\1+$/.test(password), label: 'Pas un mot de passe courant' },
    { ok: password.length > 0 && !(name.length >= 3 && lower.includes(name)), label: 'Ne contient pas l’identifiant' },
  ];
}

export const passwordOk = (password: string, username = '') => passwordRules(password, username).every((r) => r.ok);

/** 0 à 3 : longueur et variété (minuscules, majuscules, chiffres, symboles). Indication seulement, jamais bloquante. */
export function passwordStrength(password: string): 0 | 1 | 2 | 3 {
  if (password.length < 8) return 0;
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((re) => re.test(password)).length;
  const score = (password.length >= 12 ? 1 : 0) + (kinds >= 3 ? 1 : 0) + (kinds >= 2 ? 1 : 0);
  return Math.min(3, Math.max(1, score)) as 1 | 2 | 3;
}
