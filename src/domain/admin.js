const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const maxPasswordBytes = 128;

export function safeAdminRedirect(target, fallback = '/admin') {
  if (typeof target !== 'string' || !target || target.length > 2048) return fallback;
  if (!target.startsWith('/admin') || target.startsWith('//') ||
      target.includes('\\') || /[\u0000-\u001f]/.test(target)) return fallback;

  let url;
  try {
    url = new URL(target, 'http://karkas.invalid');
  } catch {
    return fallback;
  }
  if (url.origin !== 'http://karkas.invalid') return fallback;
  const pathname = url.pathname.toLowerCase();
  if (!(pathname === '/admin' || pathname.startsWith('/admin/')) ||
      pathname === '/admin/login' || pathname.startsWith('/admin/login/')) {
    return fallback;
  }
  return `${url.pathname}${url.search}${url.hash}`;
}

export function adminLoginPath(from) {
  const target = safeAdminRedirect(from);
  return target === '/admin' ? '/admin/login' : `/admin/login?next=${encodeURIComponent(target)}`;
}

export function validateLoginForm({ email, password }) {
  const errors = {};
  const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (!normalizedEmail) errors.email = 'Введите e-mail.';
  else if (normalizedEmail.length > 254 || !emailPattern.test(normalizedEmail)) {
    errors.email = 'Укажите корректный e-mail.';
  }

  if (typeof password !== 'string' || password.length === 0) errors.password = 'Введите пароль.';
  else if (new TextEncoder().encode(password).length > maxPasswordBytes) {
    errors.password = 'Пароль слишком длинный.';
  }

  return { errors, values: { email: normalizedEmail, password: password ?? '' } };
}
