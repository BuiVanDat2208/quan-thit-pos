import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';
import { useAuth } from '../store/auth';
import { handleLocalRequest } from './localDb';

export const API_ROOT = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
export const API_BASE = `${API_ROOT}/api/v1`;
export const IS_STATIC_HOST =
  typeof window !== 'undefined' &&
  window.location.hostname.endsWith('.github.io') &&
  !API_ROOT;

export const api = axios.create({ baseURL: API_BASE, timeout: 10000 });

api.interceptors.request.use((config) => {
  const { accessToken, storeId, standaloneMode } = useAuth.getState();
  if (accessToken) config.headers.Authorization = `Bearer ${accessToken}`;
  if (storeId) config.headers['X-Store-Id'] = storeId;
  if (standaloneMode || IS_STATIC_HOST) {
    config.adapter = async (cfg) => handleLocalRequest(cfg);
  }
  return config;
});

let refreshPromise: Promise<string | null> | null = null;

async function doRefresh(): Promise<string | null> {
  const { refreshToken, setTokens, logoutLocal, standaloneMode } = useAuth.getState();
  if (standaloneMode) return 'local-standalone-token';
  if (!refreshToken) {
    logoutLocal();
    return null;
  }
  try {
    const res = await axios.post(`${API_BASE}/auth/refresh`, { refreshToken });
    const at = res.data.accessToken as string;
    setTokens(at, res.data.refreshToken || refreshToken);
    return at;
  } catch {
    logoutLocal();
    return null;
  }
}

export function isBackendUnreachable(error: unknown): boolean {
  const ax = error as AxiosError;
  if (!ax) return false;
  if (!ax.response) return true;
  const s = ax.response.status;
  return s === 502 || s === 503 || s === 504;
}

function isLocalFallbackRoute(url?: string): boolean {
  if (!url) return false;
  return (
    url.includes('/tables') ||
    url.includes('/einvoices') ||
    url.includes('/kitchen') ||
    url.includes('/orders/takeaway') ||
    url.includes('/notifications') ||
    url.includes('/sync/realtime-state') ||
    url.includes('/auth/verify-owner-password') ||
    url.includes('/auth/change-password') ||
    url.includes('/admin/reset-data') ||
    url.includes('/cashbook') ||
    url.includes('/payroll') ||
    /\/orders\/[^/]+\/items/.test(url)
  );
}

api.interceptors.response.use(
  (r) => r,
  async (error: AxiosError) => {
    const original = error.config as (InternalAxiosRequestConfig & { _retry?: boolean }) | undefined;
    if (original && isBackendUnreachable(error)) {
      if (!useAuth.getState().standaloneMode) {
        useAuth.getState().setStandaloneMode(true);
      }
      return handleLocalRequest(original);
    }
    if (original && error.response?.status === 404 && isLocalFallbackRoute(original.url)) {
      return handleLocalRequest(original);
    }
    if (error.response?.status === 401 && original && !original._retry && !original.url?.includes('/auth/')) {
      original._retry = true;
      refreshPromise = refreshPromise || doRefresh().finally(() => (refreshPromise = null));
      const token = await refreshPromise;
      if (token) {
        original.headers.Authorization = `Bearer ${token}`;
        return api(original);
      }
    }
    return Promise.reject(error);
  },
);

export function errMsg(e: unknown): string {
  const ax = e as AxiosError<{ message?: string | string[] }>;
  const m = ax?.response?.data?.message;
  if (Array.isArray(m)) return m.join(', ');
  if (m) return m;
  if (ax?.message === 'Network Error') return 'Không kết nối được máy chủ';
  return (e as Error)?.message || 'Đã có lỗi xảy ra';
}

export interface Paged<T> { data: T[]; total: number; page: number; limit: number }

/** Chuẩn hoá: API có thể trả mảng hoặc {data:[]} */
export function listOf<T>(d: unknown): T[] {
  if (Array.isArray(d)) return d as T[];
  if (d && Array.isArray((d as Paged<T>).data)) return (d as Paged<T>).data;
  return [];
}
