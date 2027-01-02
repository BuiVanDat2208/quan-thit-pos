import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';
import { useAuth } from '../store/auth';
import { handleLocalRequest } from './localDb';

export const SERVER_URL_STORAGE_KEY = 'quanthit-server-url';
export const DEFAULT_CLOUD_SERVER_URL = 'https://quan-thit-pos.onrender.com';

export function getSavedServerUrl(): string {
  if (typeof window === 'undefined') return '';
  try {
    return (window.localStorage.getItem(SERVER_URL_STORAGE_KEY) || '').trim().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function getDefaultApiRoot(): string {
  const envUrl = (import.meta.env.VITE_API_URL || '').trim().replace(/\/+$/, '');
  if (envUrl) return envUrl;
  if (typeof window !== 'undefined' && window.location.hostname.endsWith('.github.io')) {
    return DEFAULT_CLOUD_SERVER_URL;
  }
  return '';
}

export function getApiRoot(): string {
  return getSavedServerUrl() || getDefaultApiRoot();
}

export function getApiBase(): string {
  return getApiRoot().replace(/\/api\/v1$/, "") + "/api/v1";
}

export function setSavedServerUrl(url: string): void {
  if (typeof window === 'undefined') return;
  const normalized = url.trim().replace(/\/+$/, '');
  try {
    if (normalized) {
      window.localStorage.setItem(SERVER_URL_STORAGE_KEY, normalized);
    } else {
      window.localStorage.removeItem(SERVER_URL_STORAGE_KEY);
    }
  } catch {
    /* ignore storage quota/privacy errors */
  }
  api.defaults.baseURL = getApiBase();
}

export const API_ROOT = getApiRoot();
export const API_BASE = getApiBase();
export const IS_STATIC_HOST = false;

export const api = axios.create({ baseURL: getApiBase(), timeout: 45000 });

api.interceptors.request.use((config) => {
  const { accessToken, storeId, standaloneMode } = useAuth.getState();
  config.baseURL = getApiBase();
  if (accessToken) config.headers.Authorization = `Bearer ${accessToken}`;
  if (storeId) config.headers['X-Store-Id'] = storeId;
  // ONLY divert to localStorage offline DB when user explicitly chose Offline mode
  if (standaloneMode) {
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
    const res = await axios.post(
      `${getApiBase()}/auth/refresh`,
      { refreshToken },
      { timeout: 45000 },
    );
    if (useAuth.getState().refreshToken !== refreshToken) return null;
    const at = res.data.accessToken as string;
    setTokens(at, res.data.refreshToken || refreshToken);
    return at;
  } catch {
    if (useAuth.getState().refreshToken === refreshToken) logoutLocal();
    return null;
  }
}

export function isBackendUnreachable(error: unknown): boolean {
  const ax = error as AxiosError;
  if (!ax) return false;
  if (ax.code === 'ECONNABORTED' || ax.code === 'ERR_NETWORK') return true;
  if (!ax.response) return true;
  const s = ax.response.status;
  return s === 502 || s === 503 || s === 504 || s === 505;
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
    url.includes('/admin/backup') ||
    url.includes('/admin/restore') ||
    url.includes('/health') ||
    url.includes('/cashbook') ||
    url.includes('/payroll') ||
    /\/orders\/[^/]+\/items/.test(url)
  );
}

api.interceptors.response.use(
  (r) => r,
  async (error: AxiosError) => {
    const original = error.config as
      | (InternalAxiosRequestConfig & { _retry?: boolean; _transientRetries?: number })
      | undefined;

    // Tự động thử lại tối đa 3 lần khi gặp lỗi 502/503/504/505 hoặc rớt mạng ngắn trên iOS Safari / 4G
    const status = error.response?.status;
    const method = (original?.method || 'get').toLowerCase();
    const isTransient =
      !error.response ||
      error.code === 'ECONNABORTED' ||
      error.code === 'ERR_NETWORK' ||
      status === 502 ||
      status === 503 ||
      status === 504 ||
      status === 505;
    const isSafeToRetry =
      method === 'get' ||
      method === 'head' ||
      Boolean(original?.url?.includes('/auth/login')) ||
      Boolean(original?.url?.includes('/auth/me'));

    if (original && !useAuth.getState().standaloneMode && isTransient && isSafeToRetry) {
      const retries = original._transientRetries || 0;
      if (retries < 3) {
        original._transientRetries = retries + 1;
        const delayMs = retries === 0 ? 600 : retries === 1 ? 1400 : 2500;
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        return api(original);
      }
    }

    // NEVER automatically flip standaloneMode=true on transient errors or timeouts!
    // Only allow local fallback routes when the user explicitly entered standaloneMode.
    if (
      original &&
      useAuth.getState().standaloneMode &&
      error.response?.status === 404 &&
      isLocalFallbackRoute(original.url)
    ) {
      return handleLocalRequest(original);
    }
    if (error.response?.status === 401 && original && !original._retry && (!original.url?.includes('/auth/') || original.url==='/auth/me')) {
      const current = useAuth.getState().accessToken;
      if (!current || original.headers.Authorization !== `Bearer ${current}`) return Promise.reject(error);
      original._retry = true;
      refreshPromise = refreshPromise || doRefresh().finally(() => (refreshPromise = null));
      const token = await refreshPromise;
      if (token && token === useAuth.getState().accessToken) {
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
  const st = ax?.response?.status;
  if (st && st >= 500) {
    return 'Máy chủ đang đồng bộ lại — vui lòng thử lại sau vài giây';
  }
  if (ax?.code === 'ECONNABORTED') {
    return 'Máy chủ đang khởi động hoặc phản hồi chậm — vui lòng bấm Thử lại';
  }
  if (ax?.message === 'Network Error' || (ax?.isAxiosError && !ax?.response)) {
    return 'Không kết nối được máy chủ chung — hãy kiểm tra mạng hoặc bấm Thử lại';
  }
  return (e as Error)?.message || 'Đã có lỗi xảy ra';
}

export interface Paged<T> { data: T[]; total: number; page: number; limit: number }

/** Chuẩn hoá: API có thể trả mảng hoặc {data:[]} */
export function listOf<T>(d: unknown): T[] {
  if (Array.isArray(d)) return d as T[];
  if (d && Array.isArray((d as Paged<T>).data)) return (d as Paged<T>).data;
  return [];
}
