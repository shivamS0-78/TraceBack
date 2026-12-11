export const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000/api/v1';
export const BACKEND_URL =
  import.meta.env.VITE_BACKEND_URL ||
  API_URL.replace(/\/api\/v1\/?$/, '').replace(/\/$/, '');
export const ROLES = {
  ADMIN: 'admin',
  KEEPER: 'keeper',
  USER: 'user',
};
