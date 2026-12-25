import { useTranslation } from '../i18n/useTranslation';
import { createContext, useCallback, useContext, useState, useEffect, useRef, ReactNode } from 'react';
import type { User } from '../types';
import { api } from '../api';
import { getDeviceId, getPrivateKeyForCurrentUser, getPrivateKeyForUser, invalidateSession, storePrivateKeyForUser } from '../api/client';
import { requestOwner } from '../utils/requestLifecycle';
import { generateSigningKeyPair, privateKeyMatchesPublicKey, publicKeyFromPrivateKey, signPayloadWithPrivateJwk } from '../utils/signature';
import { startEntryTiming } from '../utils/entryTiming';
import { clearFeishuInvites } from '../utils/feishuMeetingSource';
import { clearFeishuDocumentHosts } from '../utils/feishuDocumentAccess';
import { clearPendingFeishuDocumentOpen } from '../utils/feishuInvitation';

interface AuthContextValue {
  user: User | null;
  token: string | null;
  loading: boolean;
  login: (username: string, password: string, acceptedAgreementVersion?: string) => Promise<void>;
  loginWithDouyin: (username: string, acceptedAgreementVersion?: string) => Promise<void>;
  register: (username: string, password: string, acceptedAgreementVersion: string) => Promise<void>;
  logout: () => Promise<void>;
  /** Sign a payload with the stored private key, returns base64 signature or null */
  signPayload: (payload: string) => Promise<string | null>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children, localOnly = false }: { children: ReactNode; localOnly?: boolean }) {
  const t = useTranslation();
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(!localOnly);
  const authVersion = useRef(0);
  const confirmedOwner = useRef<string>();
  const setAccount = useCallback((account: User | null, nextToken: string | null = null) => {
    confirmedOwner.current = account?.id;
    setUser(account);
    setToken(nextToken);
  }, []);

  useEffect(() => {
    if (localOnly) return;
    let active = true;
    const expired = () => {
      authVersion.current++;
      localStorage.removeItem('user');
      localStorage.removeItem('token');
      setAccount(null);
      setLoading(false);
    };
    async function verify(expected?: string) {
      const version = authVersion.current;
      const current = () => active && version === authVersion.current;
      try {
        const session = await api.getSession();
        if (!current()) return;
        // A storage event is a signal, never proof of the new identity. Only
        // the initial bootstrap may repair the shared record for other tabs.
        if (expected && session?.user.id !== expected) return;
        if (session) {
          if (!expected) localStorage.setItem('user', JSON.stringify(session.user));
          setAccount(session.user, 'session');
        } else {
          localStorage.removeItem('user');
          localStorage.removeItem('token');
        }
      } catch {
        if (current()) setAccount(null);
      } finally {
        if (current()) setLoading(false);
      }
    }
    const changed = (event: StorageEvent) => {
      if (event.key !== 'user' && event.key !== null) return;
      if (event.storageArea && event.storageArea !== localStorage) return;
      const owner = requestOwner();
      if (owner === confirmedOwner.current && event.newValue !== null) return;
      authVersion.current++;
      invalidateSession();
      setAccount(null);
      setLoading(owner !== 'anonymous');
      if (owner !== 'anonymous') void verify(owner);
    };
    window.addEventListener('gonglun:session-expired', expired);
    window.addEventListener('storage', changed);
    const finishSessionTiming = startEntryTiming('session');
    void verify().finally(finishSessionTiming);
    return () => {
      active = false;
      window.removeEventListener('gonglun:session-expired', expired);
      window.removeEventListener('storage', changed);
    };
  }, [localOnly, setAccount]);

  async function authenticateDevice(username: string, startSession: (publicKey: string) => ReturnType<typeof api.login>) {
    const storedPrivateKey = getPrivateKeyForUser(username);
    let privateJwk: JsonWebKey | null = null;
    let publicKey: string;
    if (storedPrivateKey) {
      try {
        publicKey = publicKeyFromPrivateKey(storedPrivateKey);
        privateJwk = JSON.parse(storedPrivateKey) as JsonWebKey;
      } catch {
        publicKey = '';
      }
    } else {
      publicKey = '';
    }
    if (!publicKey) {
      const keyPair = await generateSigningKeyPair();
      privateJwk = await crypto.subtle.exportKey('jwk', keyPair.privateKey);
      const publicJwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);
      publicKey = JSON.stringify(publicJwk);
    }
    const res = await startSession(publicKey);
    if (!privateJwk || !res.user.publicKey || !privateKeyMatchesPublicKey(JSON.stringify(privateJwk), res.user.publicKey)) {
      throw new Error(t('设备签名密钥绑定失败，请重新登录'));
    }
    storePrivateKeyForUser(res.user.username, privateJwk);
    localStorage.setItem('token', res.token);
    localStorage.setItem('user', JSON.stringify(res.user));
    authVersion.current++;
    setAccount(res.user, res.token);
    setLoading(false);
  }

  async function login(username: string, password: string, acceptedAgreementVersion?: string) {
    const finishLoginTiming = startEntryTiming('login');
    try {
      await authenticateDevice(username, publicKey => api.login({ username, password, publicKey, acceptedAgreementVersion }));
    } finally { finishLoginTiming(); }
  }

  async function register(username: string, password: string, acceptedAgreementVersion: string) {
    await authenticateDevice(username, publicKey => api.register({ username, password, publicKey, acceptedAgreementVersion }));
  }

  async function loginWithDouyin(username: string, acceptedAgreementVersion?: string) {
    await authenticateDevice(username, publicKey => api.completeDouyinLogin(username, publicKey, acceptedAgreementVersion));
  }

  async function logout() {
    try { await api.logout(); }
    finally {
      clearFeishuInvites();
      clearFeishuDocumentHosts();
      clearPendingFeishuDocumentOpen();
      authVersion.current++;
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      if (user) localStorage.removeItem(`privateKey:${getDeviceId()}:${user.username}`);
      setAccount(null);
      setLoading(false);
    }
  }

  async function signPayload(payload: string): Promise<string | null> {
    try {
      const rawKey = getPrivateKeyForCurrentUser();
      if (!rawKey) return null;
      const keyData = JSON.parse(rawKey) as JsonWebKey;
      return await signPayloadWithPrivateJwk(payload, keyData);
    } catch {
      return null;
    }
  }

  return (
    <AuthContext.Provider value={{ user, token, loading, login, loginWithDouyin, register, logout, signPayload }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}

export function useOptionalAuth() {
  return useContext(AuthContext);
}
