import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type Role = 'OWNER' | 'MANAGER' | 'CASHIER';
export interface User { id: string; name?: string; email?: string; phone?: string; role: Role; storeIds?: string[]; tenantId?: string }
export interface Store { id: string; name: string; address?: string; phone?: string }

interface AuthState {
  accessToken: string | null;
  refreshToken: string | null;
  user: User | null;
  storeId: string | null;
  stores: Store[];
  standaloneMode: boolean;
  setSession: (a: string, r: string, u: User) => void;
  setTokens: (a: string, r: string) => void;
  setUser: (u: User) => void;
  setStores: (s: Store[]) => void;
  setStoreId: (id: string) => void;
  setStandaloneMode: (v: boolean) => void;
  logoutLocal: () => void;
}

export const useAuth = create<AuthState>()(
  persist(
    (set, get) => ({
      accessToken: null,
      refreshToken: null,
      user: null,
      storeId: null,
      stores: [],
      standaloneMode: false,
      setSession: (accessToken, refreshToken, user) => set({ accessToken, refreshToken, user }),
      setTokens: (accessToken, refreshToken) => set({ accessToken, refreshToken }),
      setUser: (user) => set({ user }),
      setStores: (stores) => {
        const cur = get().storeId;
        set({ stores, storeId: cur && stores.some((s) => s.id === cur) ? cur : stores[0]?.id ?? null });
      },
      setStoreId: (storeId) => set({ storeId }),
      setStandaloneMode: (standaloneMode) => set({ standaloneMode }),
      logoutLocal: () => set({ stores: [], storeId: null, accessToken: null, refreshToken: null, user: null, standaloneMode: false }),
    }),
    { name: 'quanthit-auth' },
  ),
);

interface SettingsState {
  speakerEnabled: boolean;
  speakerVolume: number;
  speakerRate: number;
  paperSize: '80' | '58';
  autoPrint: boolean;
  toggleSpeaker: () => void;
  setSpeakerVolume: (v: number) => void;
  setSpeakerRate: (v: number) => void;
  setPaperSize: (p: '80' | '58') => void;
  setAutoPrint: (v: boolean) => void;
}

export const useSettings = create<SettingsState>()(
  persist(
    (set) => ({
      speakerEnabled: true,
      speakerVolume: 1,
      speakerRate: 1,
      paperSize: '80',
      autoPrint: false,
      toggleSpeaker: () => set((s) => ({ speakerEnabled: !s.speakerEnabled })),
      setSpeakerVolume: (speakerVolume) => set({ speakerVolume }),
      setSpeakerRate: (speakerRate) => set({ speakerRate }),
      setPaperSize: (paperSize) => set({ paperSize }),
      setAutoPrint: (autoPrint) => set({ autoPrint }),
    }),
    { name: 'quanthit-settings' },
  ),
);
