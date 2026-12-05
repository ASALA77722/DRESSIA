const COMMON_PASSWORDS = new Set([
  '1234567890',
  '123456789',
  '0123456789',
  'azertyuiop',
  'azerty1234',
  'qwertyuiop',
  'motdepasse',
  'motdepasse1',
  'password',
  'password1',
  'password123',
  'iloveyou123',
  'admin12345',
  'welcome123',
  'bonjour123',
  'dressia123',
  'ourlet1234',
  'letmein123',
  'soleil1234',
  'chocolat1',
]);

export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;

/** Renvoie un message d'erreur, ou null si le mot de passe est acceptable. */
export function validatePassword(password: string, email?: string): string | null {
  if (typeof password !== 'string' || password.length < PASSWORD_MIN_LENGTH) {
    return `Le mot de passe doit contenir au moins ${PASSWORD_MIN_LENGTH} caractères.`;
  }
  if (password.length > PASSWORD_MAX_LENGTH) {
    return `Le mot de passe ne doit pas dépasser ${PASSWORD_MAX_LENGTH} caractères.`;
  }
  const normalized = password.toLowerCase();
  if (COMMON_PASSWORDS.has(normalized)) {
    return 'Ce mot de passe est trop courant. Choisissez-en un plus unique.';
  }
  if (email) {
    const local = email.split('@')[0]?.toLowerCase() ?? '';
    if (local.length >= 3 && normalized.includes(local)) {
      return 'Le mot de passe ne doit pas contenir votre adresse e-mail.';
    }
  }
  return null;
}
