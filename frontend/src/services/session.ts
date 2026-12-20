/**
 * 簡單的 session 管理：取得/設定用戶 ID 與 token。
 * - 尚未登入時，會回傳預設用戶 ID。
 * - 若未來有登入流程，可在登入後呼叫 setSession，登出時呼叫 clearSession。
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

export const DEFAULT_USER_ID = '11111111-1111-1111-1111-111111111111';
const AUTH_TOKEN_CACHE_KEY = 'authTokenCacheV1';
const AUTH_TOKEN_EXP_KEY = 'authTokenExpV1';
const USER_ID_CACHE_KEY = 'authUserIdCacheV1';
const GOOGLE_ID_CACHE_KEY = 'authGoogleIdCacheV1';
const DEMO_SESSION_KEY = 'authDemoSessionV1';
const TOKEN_EXPIRY_SKEW_MS = 30_000;
const DISCOVER_DAILY_FIRST_LOGIN_KEY_PREFIX = 'discoverDailyFirstLoginDateV1:';

let currentUserId: string | undefined;
let currentToken: string | undefined;
let currentTokenExpiresAt: number | undefined;
let needsRegistration = false;
let currentGoogleId: string | undefined;
let demoMode = false;
let needsDiscoverRefresh = false;
let needsProfileRefresh = false;

function getLocalDateKey(date: Date = new Date()): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function base64UrlDecode(value: string): string {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(normalized.length + (4 - (normalized.length % 4)) % 4, '=');
  if (typeof globalThis.atob === 'function') {
    return globalThis.atob(padded);
  }
  const bufferCtor = (globalThis as any).Buffer as { from?: (value: string, encoding: string) => any } | undefined;
  if (bufferCtor?.from) {
    return bufferCtor.from(padded, 'base64').toString('utf-8');
  }
  return '';
}

function getTokenExpiry(token: string): number | undefined {
  const parts = token.split('.');
  if (parts.length < 2) return undefined;
  try {
    const payload = JSON.parse(base64UrlDecode(parts[1])) as { exp?: number };
    if (typeof payload.exp === 'number') {
      return payload.exp * 1000;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function isTokenExpired(token: string, expiresAt?: number): boolean {
  const expiry = expiresAt ?? getTokenExpiry(token);
  if (!expiry) return false;
  return Date.now() + TOKEN_EXPIRY_SKEW_MS >= expiry;
}

async function persistAuthToken(token?: string, expiresAt?: number): Promise<void> {
  if (!token) {
    await AsyncStorage.multiRemove([AUTH_TOKEN_CACHE_KEY, AUTH_TOKEN_EXP_KEY]);
    return;
  }
  await AsyncStorage.multiSet([
    [AUTH_TOKEN_CACHE_KEY, token],
    [AUTH_TOKEN_EXP_KEY, expiresAt ? String(expiresAt) : ''],
  ]);
}

async function persistUserInfo(userId?: string, googleId?: string): Promise<void> {
  const entries: [string, string][] = [];
  if (typeof userId === 'string') {
    entries.push([USER_ID_CACHE_KEY, userId]);
  }
  if (typeof googleId === 'string') {
    entries.push([GOOGLE_ID_CACHE_KEY, googleId]);
  }
  if (entries.length === 0) {
    await AsyncStorage.multiRemove([USER_ID_CACHE_KEY, GOOGLE_ID_CACHE_KEY]);
    return;
  }
  await AsyncStorage.multiSet(entries);
}

async function readPersistedToken(): Promise<{ token?: string; expiresAt?: number }> {
  try {
    const entries = await AsyncStorage.multiGet([AUTH_TOKEN_CACHE_KEY, AUTH_TOKEN_EXP_KEY]);
    const token = entries[0][1]?.trim();
    const expRaw = entries[1][1]?.trim();
    const expiresAt = expRaw ? Number(expRaw) : undefined;
    if (!token) return {};
    return {
      token,
      expiresAt: Number.isFinite(expiresAt ?? NaN) ? expiresAt : getTokenExpiry(token),
    };
  } catch {
    return {};
  }
}

/** 設定目前的用戶 ID 與 token（登入後呼叫） */
export function setSession(userId: string, token?: string, googleId?: string) {
  console.log('[Session] setSession called with userId:', userId);
  demoMode = false;
  void AsyncStorage.removeItem(DEMO_SESSION_KEY);
  currentUserId = userId;
  currentToken = token;
  currentTokenExpiresAt = token ? getTokenExpiry(token) : undefined;
  void persistAuthToken(token, currentTokenExpiresAt);
  currentGoogleId = googleId;
  void persistUserInfo(userId, googleId);
}

/** 設定是否需要註冊流程 */
export function setNeedsRegistration(value: boolean) {
  needsRegistration = value;
}

/** 取出註冊狀態並重置標記，避免重複跳轉 */
export function consumeNeedsRegistration(): boolean {
  const current = needsRegistration;
  needsRegistration = false;
  return current;
}

/** 設定是否需要刷新 Discover 頁面 */
export function setNeedsDiscoverRefresh(value: boolean) {
  needsDiscoverRefresh = value;
}

/** 設定是否需要刷新 Profile 頁面 */
export function setNeedsProfileRefresh(value: boolean) {
  needsProfileRefresh = value;
}

/**
 * 每日第一次登入/進入 App 時，才標記需要刷新 Discover。
 * - 以 userId 分開記錄，避免不同帳號互相影響。
 * - 若 AsyncStorage 讀寫失敗，保守地仍會觸發刷新（避免卡在舊資料）。
 */
export async function setNeedsDiscoverRefreshOnDailyFirstLogin(userId: string): Promise<boolean> {
  const trimmed = userId?.trim();
  if (!trimmed) return false;

  const todayKey = getLocalDateKey();
  const storageKey = `${DISCOVER_DAILY_FIRST_LOGIN_KEY_PREFIX}${trimmed}`;
  try {
    const lastKey = await AsyncStorage.getItem(storageKey);
    if (lastKey === todayKey) {
      return false;
    }
    await AsyncStorage.setItem(storageKey, todayKey);
    needsDiscoverRefresh = true;
    return true;
  } catch (error) {
    console.warn('[Session] setNeedsDiscoverRefreshOnDailyFirstLogin failed', error);
    needsDiscoverRefresh = true;
    return true;
  }
}

/** 取出刷新狀態並重置標記 */
export function consumeNeedsDiscoverRefresh(): boolean {
  const current = needsDiscoverRefresh;
  needsDiscoverRefresh = false;
  return current;
}

/** 取出 Profile 刷新狀態並重置標記 */
export function consumeNeedsProfileRefresh(): boolean {
  const current = needsProfileRefresh;
  needsProfileRefresh = false;
  return current;
}

/** 清除 session（登出時呼叫） */
export function clearSession() {
  demoMode = false;
  void AsyncStorage.removeItem(DEMO_SESSION_KEY);
  currentUserId = undefined;
  currentToken = undefined;
  currentTokenExpiresAt = undefined;
  needsRegistration = false;
  currentGoogleId = undefined;
  needsDiscoverRefresh = false;
  needsProfileRefresh = false;
  void persistAuthToken(undefined, undefined);
  void persistUserInfo();
}

/** 取得用戶 ID；沒有登入時使用預設 ID */
export function getUserId(): string {
  return currentUserId?.trim() || DEFAULT_USER_ID;
}

/** 取得 auth token（若未登入則為 undefined） */
export function getAuthToken(): string | undefined {
  return currentToken;
}

/**
 * 取得 auth token（async）。
 * 優先記憶體，再讀快取；若提供 getToken，必要時會向 Clerk 取新 token。
 */
export async function getAuthTokenAsync(options?: {
  getToken?: () => Promise<string | null>;
}): Promise<string | undefined> {
  if (currentToken && !isTokenExpired(currentToken, currentTokenExpiresAt)) {
    return currentToken;
  }

  const cached = await readPersistedToken();
  if (cached.token && !isTokenExpired(cached.token, cached.expiresAt)) {
    currentToken = cached.token;
    currentTokenExpiresAt = cached.expiresAt ?? getTokenExpiry(cached.token);
    return cached.token;
  }

  if (options?.getToken) {
    const fresh = await options.getToken().catch(() => null);
    if (fresh) {
      currentToken = fresh;
      currentTokenExpiresAt = getTokenExpiry(fresh);
      await persistAuthToken(fresh, currentTokenExpiresAt);
      return fresh;
    }
  }

  return undefined;
}

/** 取得當前的 Google/Clerk 識別 ID（若有） */
export function getGoogleId(): string | undefined {
  return currentGoogleId;
}

/** 進入 demo 模式，並記住這次選擇（重新整理後不需再點一次） */
export async function enterDemoSession(): Promise<void> {
  demoMode = true;
  try {
    await AsyncStorage.setItem(DEMO_SESSION_KEY, '1');
  } catch (error) {
    console.warn('[Session] enterDemoSession persist failed', error);
  }
}

/** 是否在 demo session 中（記憶體或 AsyncStorage） */
export async function hasDemoSession(): Promise<boolean> {
  if (demoMode) return true;
  try {
    demoMode = (await AsyncStorage.getItem(DEMO_SESSION_KEY)) === '1';
  } catch {
    demoMode = false;
  }
  return demoMode;
}

/** 從 AsyncStorage 恢復先前的 session（userId/googleId/demo） */
export async function restoreSession(): Promise<void> {
  try {
    const entries = await AsyncStorage.multiGet([USER_ID_CACHE_KEY, GOOGLE_ID_CACHE_KEY]);
    const storedUserId = entries[0]?.[1]?.trim();
    const storedGoogleId = entries[1]?.[1]?.trim();
    if (storedUserId) {
      currentUserId = storedUserId;
    }
    if (storedGoogleId) {
      currentGoogleId = storedGoogleId;
    }
  } catch {
    // ignore
  }
}
