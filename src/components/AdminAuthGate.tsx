import React, { useState } from 'react';
import { User } from 'firebase/auth';
import {
  AlertCircle,
  Lock,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import {
  loginAdminSession,
  verifyAdminMfaLogin,
  type AdminSessionStatus,
} from '../lib/adminAuthClient';

interface AdminAuthGateProps {
  user: User | null;
  sessionStatus: AdminSessionStatus | null;
  onVerified: () => Promise<void>;
  onReturnToCatalog: () => void;
}

export const AdminAuthGate: React.FC<AdminAuthGateProps> = ({
  user,
  sessionStatus,
  onVerified,
  onReturnToCatalog,
}) => {
  const [password, setPassword] = useState('');
  const [mfaChallengeId, setMfaChallengeId] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!password) {
      setErrorMsg('Enter your Administrator verification passcode.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await loginAdminSession(password);
      setPassword('');
      if (res.mfaRequired && res.challengeId) {
        setMfaChallengeId(res.challengeId);
      } else if (res.adminSessionActive) {
        await onVerified();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleMfaSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mfaChallengeId) return;
    setErrorMsg(null);
    setSubmitting(true);
    try {
      await verifyAdminMfaLogin(mfaChallengeId, mfaCode);
      setMfaChallengeId(null);
      setMfaCode('');
      await onVerified();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Invalid authenticator code.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="max-w-lg mx-auto px-4 sm:px-6 py-12">
      <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl p-6 sm:p-8 shadow-sm space-y-6">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-950 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <p className="text-xs font-medium text-amber-800 dark:text-amber-400">
              Administrator Step-Up Verification
            </p>
            <h1 className="text-xl sm:text-2xl font-semibold text-stone-900 dark:text-stone-100 mt-0.5">
              {mfaChallengeId
                ? 'Multi-Factor Verification'
                : 'Two-Factor Verification Required'}
            </h1>
            <p className="text-xs text-stone-600 dark:text-stone-400 mt-1">
              {mfaChallengeId
                ? 'Enter the 6-digit TOTP code from your authenticator app to unlock your Admin console.'
                : sessionStatus?.mfaEnabled
                  ? 'Confirm your Administrator verification passcode to receive your 6-digit TOTP challenge.'
                  : 'Confirm your Administrator verification passcode to activate your Admin console session.'}
            </p>
          </div>
        </div>

        {errorMsg && (
          <div
            role="alert"
            className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300 flex items-start gap-2"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        {!user ? (
          <div className="space-y-3">
            <button
              type="button"
              onClick={onReturnToCatalog}
              className="w-full min-h-[42px] px-4 py-2 rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-medium text-stone-600 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800"
            >
              Return to Sign-In
            </button>
          </div>
        ) : mfaChallengeId ? (
          <form onSubmit={(e) => void handleMfaSubmit(e)} className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="admin-mfa-code"
                className="text-xs font-medium text-stone-700 dark:text-stone-300 flex items-center gap-1.5"
              >
                <Smartphone className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400" />
                <span>6-Digit Authenticator Code</span>
              </label>
              <input
                id="admin-mfa-code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                required
                value={mfaCode}
                onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="000000"
                className="w-full min-h-[46px] px-4 py-2.5 text-center font-mono text-lg tracking-[0.35em] bg-stone-50 dark:bg-stone-900 border border-stone-300 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100 focus:outline-none focus:border-amber-700"
              />
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setMfaChallengeId(null);
                  setMfaCode('');
                  setErrorMsg(null);
                }}
                className="min-h-[44px] px-4 rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-medium text-stone-600 dark:text-stone-300"
              >
                Back
              </button>
              <button
                type="submit"
                disabled={submitting || mfaCode.length !== 6}
                className="flex-1 min-h-[44px] px-5 rounded-xl bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white text-sm font-medium disabled:opacity-50"
              >
                {submitting ? 'Verifying...' : 'Verify & Unlock Dashboard'}
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={(e) => void handleLogin(e)} className="space-y-4">
            <div className="p-3 rounded-xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-800 text-xs text-stone-600 dark:text-stone-400">
              Account:{' '}
              <span className="font-medium text-stone-900 dark:text-stone-100">
                {user.email}
              </span>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="admin-login-password"
                className="text-xs font-medium text-stone-700 dark:text-stone-300"
              >
                Administrator Verification Passcode
              </label>
              <input
                id="admin-login-password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter server-verified passcode"
                className="w-full min-h-[44px] px-3.5 py-2 text-sm bg-stone-50 dark:bg-stone-900 border border-stone-300 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100 focus:outline-none focus:border-amber-700"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[46px] px-5 py-3 rounded-xl bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white text-sm font-medium disabled:opacity-50 flex items-center justify-center gap-2"
            >
              <Lock className="w-4 h-4" />
              <span>{submitting ? 'Verifying...' : 'Continue to MFA Verification'}</span>
            </button>
          </form>
        )}
      </div>
    </section>
  );
};
