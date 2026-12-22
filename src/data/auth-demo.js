const demoSession = Object.freeze({
  authenticated: true,
  demo: true,
  admin: Object.freeze({ id: 'demo-admin', email: 'demo@example.invalid' }),
});

export const initialSession = demoSession;

/** @type {import('./auth-contract.js').AuthAdapter} */
export const auth = {
  async getSession() {
    return structuredClone(demoSession);
  },
  async login() {
    return structuredClone(demoSession);
  },
  async logout() {
    return { expired: false };
  },
};
