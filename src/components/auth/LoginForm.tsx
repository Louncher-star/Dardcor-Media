'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Eye, EyeOff, Lock, Mail, ArrowRight } from 'lucide-react';
import { createClient, isSupabaseConfigured } from '@/lib/supabase/client';
import { useAuthStore } from '@/lib/store/useAuthStore';
import { Profile } from '@/types';
import {
  setAuthCookie,
  verifyLocalAccount,
  setStoredCurrentUser,
  saveLocalAccount,
  saveRegisteredUserToCloud,
  resolveLoginEmail,
  authenticateWithCloudProfile,
  sanitizeProfile,
} from '@/lib/services/authService';

export function LoginForm() {
  const { setUser } = useAuthStore();

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const completeLogin = async (profile: Profile, emailForCache: string, rawPassword: string) => {
    const cleanProfile = sanitizeProfile(profile as unknown as Record<string, unknown>);
    setAuthCookie(cleanProfile.id);
    setStoredCurrentUser(cleanProfile);
    setUser(cleanProfile);
    await saveLocalAccount(cleanProfile, emailForCache, rawPassword);
    setIsLoading(false);
    window.location.href = '/chat';
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setErrorMessage(null);

    const cleanIdentifier = identifier.trim().toLowerCase();

    if (!cleanIdentifier || !password) {
      setErrorMessage('Masukkan email/username dan kata sandi Anda.');
      setIsLoading(false);
      return;
    }

    if (isSupabaseConfigured()) {
      try {
        const supabase = createClient();
        const resolvedEmail = await resolveLoginEmail(cleanIdentifier);

        if (resolvedEmail) {
          const { data, error } = await supabase.auth.signInWithPassword({
            email: resolvedEmail,
            password,
          });

          if (!error && data?.user) {
            let profile: Profile | null = null;
            const { data: dbProfile } = await supabase
              .from('profiles')
              .select('id, username, display_name, avatar_url, about, is_online, last_seen, created_at, updated_at')
              .eq('id', data.user.id)
              .maybeSingle();

            if (dbProfile) {
              profile = sanitizeProfile(dbProfile as unknown as Record<string, unknown>);
            } else {
              const meta = data.user.user_metadata || {};
              profile = {
                id: data.user.id,
                username: meta.username || resolvedEmail.split('@')[0],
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
            }

            await saveRegisteredUserToCloud(profile, resolvedEmail, password);
            await completeLogin(profile, resolvedEmail, password);
            return;
          }
        }

        const cloudProfile = await authenticateWithCloudProfile(cleanIdentifier, password);
        if (cloudProfile) {
          await completeLogin(cloudProfile, resolvedEmail || cleanIdentifier, password);
          return;
        }
      } catch (err) {
        console.warn('Supabase login error, checking fallback:', err);
      }
    }

    const found = await verifyLocalAccount(cleanIdentifier, password);
    if (found) {
      if (isSupabaseConfigured()) {
        await saveRegisteredUserToCloud(found, found.email, password);
      }
      await completeLogin(found, found.email, password);
      return;
    }

    setErrorMessage(
      'Akun tidak ditemukan atau kata sandi salah. Silakan periksa kembali email/username dan kata sandi Anda.'
    );
    setIsLoading(false);
  };

  return (
    <div className="w-full">
      <form onSubmit={handleSubmit} className="space-y-4">
        {errorMessage && (
          <div className="p-3 bg-red-500/10 border border-red-500/20 text-red-400 text-sm rounded-xl">
            {errorMessage}
          </div>
        )}

        <div>
          <label className="block text-xs font-semibold text-purple-300 mb-1.5 uppercase tracking-wider">
            Email atau Username
          </label>
          <div className="relative">
            <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-purple-400/60">
              <Mail size={18} />
            </div>
            <input
              type="text"
              required
              autoComplete="username"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder="nama@email.com atau username"
              className="w-full pl-10 pr-4 py-2.5 bg-[#120f1f] border border-purple-500/25 rounded-xl text-white placeholder:text-purple-300/40 text-sm focus:outline-none focus:border-[#8b5cf6] focus:ring-1 focus:ring-[#8b5cf6] transition"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-purple-300 mb-1.5 uppercase tracking-wider">
            Kata Sandi
          </label>
          <div className="relative">
            <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-purple-400/60">
              <Lock size={18} />
            </div>
            <input
              type={showPassword ? 'text' : 'password'}
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full pl-10 pr-10 py-2.5 bg-[#120f1f] border border-purple-500/25 rounded-xl text-white placeholder:text-purple-300/40 text-sm focus:outline-none focus:border-[#8b5cf6] focus:ring-1 focus:ring-[#8b5cf6] transition"
            />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-purple-400/60 hover:text-purple-300"
            >
              {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between text-xs text-purple-300/70 pt-1">
          <label className="flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={rememberMe}
              onChange={(e) => setRememberMe(e.target.checked)}
              className="rounded accent-[#7c3aed] w-3.5 h-3.5"
            />
            <span>Ingat sesi saya</span>
          </label>
        </div>

        <button
          type="submit"
          disabled={isLoading}
          className="w-full py-3 px-4 bg-gradient-to-r from-[#7c3aed] to-[#6d28d9] hover:from-[#8b5cf6] hover:to-[#7c3aed] text-white font-medium rounded-xl text-sm transition flex items-center justify-center gap-2 shadow-lg shadow-purple-900/30 disabled:opacity-50 disabled:cursor-not-allowed mt-2"
        >
          {isLoading ? (
            <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
          ) : (
            <>
              <span>Masuk ke Dardcor Media</span>
              <ArrowRight size={16} />
            </>
          )}
        </button>
      </form>

      <div className="mt-6 text-center text-xs text-purple-300/70 space-y-3">
        <div>
          Belum memiliki akun?{' '}
          <Link href="/register" className="text-[#a78bfa] font-semibold hover:underline">
            Daftar sekarang
          </Link>
        </div>
        <div>
          <Link href="/" className="text-purple-400/60 hover:text-purple-300 transition text-[11px]">
            ← Kembali ke Halaman Utama
          </Link>
        </div>
      </div>
    </div>
  );
}
