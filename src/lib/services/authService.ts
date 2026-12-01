import { Profile } from '@/types';
import { createClient, isSupabaseConfigured } from '@/lib/supabase/client';
import { isValidUuid, toValidUuid } from '@/lib/utils/uuidUtils';

export interface RegisteredAccount extends Profile {
  email: string;
  password_hash?: string;
  password_salt?: string;
  password?: string;
}

const USERS_STORAGE_KEY = 'dardcor_registered_users';
const CURRENT_USER_KEY = 'dardcor_current_user';
const PBKDF2_ITERATIONS = 210000;
const SAFE_PROFILE_COLUMNS =
  'id, username, display_name, avatar_url, about, is_online, last_seen, created_at, updated_at';

export function sanitizeProfile(raw: Record<string, unknown>): Profile {
  const avatarRaw = typeof raw.avatar_url === 'string' ? raw.avatar_url : null;
  const avatar = avatarRaw && avatarRaw.includes('unsplash.com') ? null : avatarRaw;
  return {
    id: toValidUuid(String(raw.id || '')),
    username: String(raw.username || 'user'),
    display_name: String(raw.display_name || raw.username || 'Pengguna'),
    avatar_url: avatar,
    about: typeof raw.about === 'string' ? raw.about : 'Ada! Menggunakan Dardcor Media.',
    is_online: Boolean(raw.is_online),
    last_seen: typeof raw.last_seen === 'string' ? raw.last_seen : undefined,
    created_at:
      typeof raw.created_at === 'string' ? raw.created_at : new Date().toISOString(),
    updated_at:
      typeof raw.updated_at === 'string' ? raw.updated_at : new Date().toISOString(),
  };
}

export function setAuthCookie(userId: string) {
  if (typeof document === 'undefined') return;
  const safeId = toValidUuid(userId);
  const secure = window.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `dardcor_auth_token=${encodeURIComponent(
    safeId
  )}; path=/; max-age=2592000; SameSite=Lax${secure}`;
}

export function clearAuthCookie() {
  if (typeof document === 'undefined') return;
  const secure = window.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `dardcor_auth_token=; path=/; max-age=0; SameSite=Lax${secure}`;
}

export function getAuthCookie(): string | null {
  if (typeof document === 'undefined') return null;
  const match = document.cookie.match(new RegExp('(^| )dardcor_auth_token=([^;]+)'));
  return match ? decodeURIComponent(match[2]) : null;
}

export function getRegisteredUsers(): RegisteredAccount[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(USERS_STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function setStoredCurrentUser(user: Profile | null) {
  if (typeof window === 'undefined') return;
  if (!user) {
    localStorage.removeItem(CURRENT_USER_KEY);
  } else {
    localStorage.setItem(
      CURRENT_USER_KEY,
      JSON.stringify(sanitizeProfile(user as unknown as Record<string, unknown>))
    );
  }
}

export function getStoredCurrentUser(): Profile | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(CURRENT_USER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return sanitizeProfile(parsed as Record<string, unknown>);
  } catch {
    return null;
  }
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(hex.length / 2));
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = parseInt(hex.substring(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function createSalt(): string {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  return bytesToHex(salt);
}

async function derivePassword(password: string, saltHex: string): Promise<string> {
  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );

  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: hexToBytes(saltHex),
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );

  return bytesToHex(new Uint8Array(bits));
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i += 1) {
    result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return result === 0;
}

export function saveRegisteredUser(account: RegisteredAccount) {
  if (typeof window === 'undefined') return;
  const existing = getRegisteredUsers();
  const filtered = existing.filter(
    (user) =>
      user.id !== account.id &&
      user.email !== account.email &&
      user.username !== account.username
  );
  filtered.push(account);
  localStorage.setItem(USERS_STORAGE_KEY, JSON.stringify(filtered));
}

export async function saveLocalAccount(
  profile: Profile,
  email: string,
  password: string
): Promise<RegisteredAccount> {
  const cleanProfile = sanitizeProfile(profile as unknown as Record<string, unknown>);
  const salt = createSalt();
  const hash = await derivePassword(password, salt);
  const account: RegisteredAccount = {
    ...cleanProfile,
    email: email.trim().toLowerCase(),
    password_hash: hash,
    password_salt: salt,
  };

  if (typeof window !== 'undefined') {
    const existing = getRegisteredUsers();
    const filtered = existing.filter(
      (user) =>
        user.id !== account.id &&
        user.email.toLowerCase() !== account.email &&
        user.username.toLowerCase() !== account.username.toLowerCase()
    );
    filtered.push(account);
    localStorage.setItem(USERS_STORAGE_KEY, JSON.stringify(filtered));
  }
  return account;
}

export async function verifyLocalAccount(
  identifier: string,
  password: string
): Promise<RegisteredAccount | null> {
  const clean = identifier.trim().toLowerCase();
  const users = getRegisteredUsers();
  const found = users.find(
    (user) =>
      user.email?.toLowerCase() === clean || user.username?.toLowerCase() === clean
  );
  if (!found) return null;

  if (found.password_hash && found.password_salt) {
    const hash = await derivePassword(password, found.password_salt);
    return constantTimeEqual(hash, found.password_hash) ? found : null;
  }

  if (found.password && found.password === password) {
    const { password: legacyPassword, ...rest } = found;
    void legacyPassword;
    const upgraded = await saveLocalAccount(rest, found.email, password);
    return upgraded;
  }

  return null;
}

export async function checkEmailAvailable(email: string): Promise<boolean> {
  if (!isSupabaseConfigured()) return true;
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc('email_available', {
      p_email: email.trim().toLowerCase(),
    });
    if (!error && typeof data === 'boolean') {
      return data;
    }
  } catch {}
  return true;
}

export async function resolveLoginEmail(identifier: string): Promise<string | null> {
  const clean = identifier.trim().toLowerCase();
  if (!clean) return null;

  if (isSupabaseConfigured()) {
    try {
      const supabase = createClient();
      const { data, error } = await supabase.rpc('resolve_login_email', {
        p_identifier: clean,
      });
      if (!error && typeof data === 'string' && data.includes('@')) {
        return data.trim().toLowerCase();
      }

      if (!clean.includes('@')) {
        const { data: profileRow } = await supabase
          .from('profiles')
          .select('email')
          .ilike('username', clean)
          .maybeSingle();
        if (profileRow && typeof profileRow.email === 'string' && profileRow.email.includes('@')) {
          return profileRow.email.trim().toLowerCase();
        }
      }
    } catch {}
  }

  return clean.includes('@') ? clean : null;
}

export async function authenticateWithCloudProfile(
  identifier: string,
  password: string
): Promise<Profile | null> {
  const clean = identifier.trim().toLowerCase();
  if (!clean || !password || !isSupabaseConfigured()) return null;

  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc('authenticate_profile_login', {
      p_identifier: clean,
      p_password: password,
    });

    if (!error && data && typeof data === 'object' && 'id' in data) {
      return sanitizeProfile(data as Record<string, unknown>);
    }

    if (error && (error.code === 'PGRST202' || error.message?.includes('Could not find the function'))) {
      let matched: Record<string, unknown> | null = null;
      const byOr = await supabase
        .from('profiles')
        .select('*')
        .or(`email.ilike.${clean},username.ilike.${clean}`)
        .maybeSingle();

      if (!byOr.error && byOr.data) {
        matched = byOr.data as Record<string, unknown>;
      } else if (!clean.includes('@')) {
        const byUsername = await supabase
          .from('profiles')
          .select('*')
          .ilike('username', clean)
          .maybeSingle();
        if (!byUsername.error && byUsername.data) {
          matched = byUsername.data as Record<string, unknown>;
        }
      }

      if (matched) {
        const storedHash =
          typeof matched.password_hash === 'string' ? matched.password_hash : null;
        const storedSalt =
          typeof matched.password_salt === 'string' ? matched.password_salt : null;
        if (storedHash && storedSalt) {
          const derived = await derivePassword(password, storedSalt);
          if (constantTimeEqual(derived, storedHash)) {
            return sanitizeProfile(matched);
          }
        }
        const legacyPhone =
          typeof matched.phone_number === 'string' ? matched.phone_number : null;
        if (legacyPhone && (legacyPhone === password || legacyPhone === password.trim())) {
          return sanitizeProfile(matched);
        }
      }
    }
  } catch (err) {
    console.error('Cloud profile authentication error:', err);
  }

  return null;
}

export async function saveRegisteredUserToCloud(
  profile: Profile,
  email?: string,
  password?: string
): Promise<boolean> {
  if (!profile) return false;
  const safeId = toValidUuid(profile.id);
  profile.id = safeId;

  if (!isSupabaseConfigured()) return false;

  const cleanEmail = email ? email.trim().toLowerCase() : undefined;

  try {
    const supabase = createClient();

    const { data: rpcData, error: rpcError } = await supabase.rpc(
      'save_profile_credentials',
      {
        p_user_id: safeId,
        p_username: profile.username,
        p_display_name: profile.display_name,
        p_email: cleanEmail || null,
        p_password: password || null,
        p_avatar_url: profile.avatar_url || null,
        p_about: profile.about || 'Ada! Menggunakan Dardcor Media.',
      }
    );

    if (!rpcError && rpcData) {
      return true;
    }

    const basePayload: Record<string, unknown> = {
      id: safeId,
      username: profile.username,
      display_name: profile.display_name,
      avatar_url: profile.avatar_url,
      about: profile.about || 'Ada! Menggunakan Dardcor Media.',
      is_online: true,
      updated_at: new Date().toISOString(),
    };

    const extendedPayload: Record<string, unknown> = { ...basePayload };
    if (cleanEmail) {
      extendedPayload.email = cleanEmail;
    }
    if (password && typeof crypto !== 'undefined' && crypto.subtle) {
      const salt = createSalt();
      const hash = await derivePassword(password, salt);
      extendedPayload.password_hash = hash;
      extendedPayload.password_salt = salt;
    }

    const { error: extError } = await supabase.from('profiles').upsert(extendedPayload);
    if (!extError) return true;

    const missingCol =
      extError.code === '42703' ||
      extError.code === 'PGRST204' ||
      extError.message?.toLowerCase().includes('schema cache') ||
      extError.message?.toLowerCase().includes('does not exist');

    if (missingCol) {
      const { error: baseError } = await supabase.from('profiles').upsert(basePayload);
      if (!baseError) return true;
      console.warn('Base upsert to profiles warning:', baseError.message);
    } else {
      console.warn('Upsert to profiles warning:', extError.message);
    }
  } catch (e) {
    console.error('Error saving user to Supabase profiles:', e);
  }

  return false;
}

export async function fetchCloudProfiles(): Promise<Profile[]> {
  if (isSupabaseConfigured()) {
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from('profiles')
        .select(SAFE_PROFILE_COLUMNS)
        .order('display_name', { ascending: true });

      if (!error && data) {
        return data.map((p) => sanitizeProfile(p as unknown as Record<string, unknown>));
      }
    } catch (e) {
      console.error('Error fetching cloud profiles:', e);
    }
  }

  if (isSupabaseConfigured()) return [];
  return getRegisteredUsers();
}

export async function getCurrentUser(): Promise<Profile | null> {
  if (isSupabaseConfigured()) {
    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (user) {
        const { data: profile } = await supabase
          .from('profiles')
          .select(SAFE_PROFILE_COLUMNS)
          .eq('id', user.id)
          .maybeSingle();

        if (profile) {
          const clean = sanitizeProfile(profile as unknown as Record<string, unknown>);
          setAuthCookie(clean.id);
          setStoredCurrentUser(clean);
          return clean;
        }

        const meta = user.user_metadata || {};
        const fallbackProfile: Profile = {
          id: user.id,
          username: meta.username || user.email?.split('@')[0] || 'user',
          display_name: meta.display_name || meta.username || 'Pengguna',
          avatar_url:
            meta.avatar_url && !meta.avatar_url.includes('unsplash.com')
              ? meta.avatar_url
              : null,
          about: meta.about || 'Ada! Menggunakan Dardcor Media.',
          is_online: true,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };

        await saveRegisteredUserToCloud(fallbackProfile, user.email);
        setAuthCookie(fallbackProfile.id);
        setStoredCurrentUser(fallbackProfile);
        return fallbackProfile;
      }
    } catch (err) {
      console.error('Error reading Supabase session:', err);
    }
  }

  const cookieUserId = getAuthCookie();
  const storedUser = getStoredCurrentUser();
  const candidateId =
    (cookieUserId && isValidUuid(cookieUserId) ? cookieUserId : null) ||
    (storedUser?.id && isValidUuid(storedUser.id) ? storedUser.id : null);

  if (candidateId && isSupabaseConfigured()) {
    try {
      const supabase = createClient();
      const { data: dbProfile } = await supabase
        .from('profiles')
        .select(SAFE_PROFILE_COLUMNS)
        .eq('id', candidateId)
        .maybeSingle();

      if (dbProfile) {
        const clean = sanitizeProfile(dbProfile as unknown as Record<string, unknown>);
        setStoredCurrentUser(clean);
        setAuthCookie(clean.id);
        return clean;
      }
    } catch (err) {
      console.warn('Error fetching cloud profile by candidate ID:', err);
    }
  }

  if (storedUser) {
    if (!isValidUuid(storedUser.id)) {
      storedUser.id = toValidUuid(storedUser.id);
      setStoredCurrentUser(storedUser);
    }
    const localAcc = getRegisteredUsers().find((u) => u.id === storedUser.id);
    if (isSupabaseConfigured()) {
      saveRegisteredUserToCloud(storedUser, localAcc?.email);
    }
    setAuthCookie(storedUser.id);
    return storedUser;
  }

  if (cookieUserId) {
    const found = getRegisteredUsers().find((user) => user.id === cookieUserId);
    if (found) {
      const clean = sanitizeProfile(found as unknown as Record<string, unknown>);
      setStoredCurrentUser(clean);
      return clean;
    }
  }

  clearAuthCookie();
  return null;
}

export async function logoutUser(): Promise<void> {
  if (isSupabaseConfigured()) {
    try {
      const supabase = createClient();
      await supabase.auth.signOut();
    } catch (err) {
      console.error('Supabase sign out error:', err);
    }
  }

  clearAuthCookie();
  setStoredCurrentUser(null);

  if (typeof window !== 'undefined') {
    try {
      const keysToRemove = Object.keys(localStorage).filter(
        (key) =>
          key.startsWith('dardcor_chats_') ||
          key.startsWith('dardcor_messages_') ||
          key.startsWith('dardcor_starred_') ||
          key === 'dardcor_local_statuses'
      );
      keysToRemove.forEach((key) => localStorage.removeItem(key));
    } catch {}
  }
}
