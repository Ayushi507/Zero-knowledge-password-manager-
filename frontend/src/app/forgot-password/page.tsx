'use client';

import { useState, useRef } from 'react';
import {
    Key,
    RefreshCw,
    ArrowLeft,
    AlertTriangle,
    Upload,
    Mail,
    HelpCircle,
    Loader2,
    CheckCircle2,
    Info,
} from 'lucide-react';
import { Input } from '@/components/Input';
import { Logo } from '@/components/Logo';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { motion } from 'framer-motion';
import api from '@/services/api';
import {
    generateSalt,
    encodeBinary,
    deriveAuthHash,
    deriveKey,
    deriveRecoveryWrappingKey,
    deriveRecoveryAuthHash,
    unwrapVaultKey,
    wrapVaultKey,
    generateVaultKey,
} from '@/utils/crypto';
import {
    normalizeRecoveryKey,
    isValidRecoveryKeyFormat,
    parseRecoveryKitFile,
    generateRecoveryKey,
} from '@/utils/recoveryKit';
import { RecoveryKitModal } from '@/components/RecoveryKitModal';
import { useCrypto } from '@/components/CryptoContext';

export default function ForgotPassword() {
    const [mode, setMode] = useState<'recovery_key' | 'account_reset'>('recovery_key');
    const [formData, setFormData] = useState({
        email: '',
        recoveryKey: '',
        newPassword: '',
        confirmPassword: '',
        otp: '',
    });
    const [otpSent, setOtpSent] = useState(false);
    const [sendingOtp, setSendingOtp] = useState(false);
    const [sendingHint, setSendingHint] = useState(false);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [success, setSuccess] = useState<string | null>(null);
    const [infoNote, setInfoNote] = useState<string | null>(null);
    const [noKitDetected, setNoKitDetected] = useState(false);
    const [newKitAfterReset, setNewKitAfterReset] = useState<string | null>(null);
    const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const router = useRouter();
    const { setSessionKey } = useCrypto();

    const clearAlerts = () => {
        setError(null);
        setSuccess(null);
        setInfoNote(null);
        setNoKitDetected(false);
    };

    const handleKitUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        clearAlerts();

        try {
            const parsed = await parseRecoveryKitFile(file);
            setFormData((prev) => ({
                ...prev,
                email: parsed.email || prev.email,
                recoveryKey: parsed.recoveryKey,
            }));
            setUploadedFileName(file.name);
            setInfoNote(`Loaded Recovery Key from ${file.name}. Now choose your new Master Password below.`);
        } catch (err: any) {
            setError(err?.message || 'Could not read Recovery Kit file.');
        } finally {
            if (fileInputRef.current) fileInputRef.current.value = '';
        }
    };

    const handleRecoveryReset = async (e: React.FormEvent) => {
        e.preventDefault();
        clearAlerts();

        if (!formData.email.trim()) {
            setError('Please enter your account email address.');
            return;
        }
        if (formData.newPassword.length < 8) {
            setError('New Master Password must be at least 8 characters long.');
            return;
        }
        if (formData.newPassword !== formData.confirmPassword) {
            setError('New passwords do not match.');
            return;
        }

        const normalizedKey = normalizeRecoveryKey(formData.recoveryKey);
        if (!isValidRecoveryKeyFormat(normalizedKey)) {
            setError(
                'That does not look like an Alyra Lock Recovery Key. Upload your AlyraLock-Recovery-Kit.txt file or enter the key starting with ALYRA-...'
            );
            return;
        }

        setLoading(true);
        try {
            // 1. Check whether this account has a Recovery Kit (v2 envelope or legacy v1)
            const bundleRes = await api.get(
                `/auth/recovery-bundle/${encodeURIComponent(formData.email.trim())}`
            );
            const bundle = bundleRes.data;

            if (!bundle?.hasRecoveryKey) {
                setNoKitDetected(true);
                setError(
                    'No Emergency Recovery Kit is registered for this email. If you used GitHub sign-in or created this account earlier, use "Reset Vault" with Email OTP instead.'
                );
                return;
            }

            const newSaltBytes = generateSalt();
            const newVaultSalt = encodeBinary(newSaltBytes.buffer as ArrayBuffer);
            const newAuthHash = await deriveAuthHash(formData.newPassword, newVaultSalt);

            if (bundle.hasEnvelopeRecovery && bundle.recoveryKeySalt && bundle.encryptedVaultKeyByRecovery && bundle.recoveryKeyIv) {
                // v2 Zero-Knowledge DEK recovery — preserves 100% of old vault passwords!
                const recoveryWrappingKey = await deriveRecoveryWrappingKey(normalizedKey, bundle.recoveryKeySalt);
                let restoredDEK: CryptoKey;
                try {
                    restoredDEK = await unwrapVaultKey(
                        bundle.encryptedVaultKeyByRecovery,
                        bundle.recoveryKeyIv,
                        recoveryWrappingKey
                    );
                } catch {
                    setError('Invalid Recovery Key. Please check the file or characters and try again.');
                    return;
                }

                const recoveryAuthHash = await deriveRecoveryAuthHash(normalizedKey, bundle.recoveryKeySalt);
                const newPasswordWrappingKey = await deriveKey(formData.newPassword, newSaltBytes.buffer as ArrayBuffer);
                const newPasswordWrapped = await wrapVaultKey(restoredDEK, newPasswordWrappingKey);

                await api.post('/auth/reset-password', {
                    email: formData.email.trim(),
                    recoveryAuthHash,
                    newAuthHash,
                    newVaultSalt,
                    encryptedVaultKey: newPasswordWrapped.wrappedKey,
                    vaultKeyIv: newPasswordWrapped.iv,
                });

                localStorage.setItem('zk_vault_salt', newVaultSalt);
                localStorage.removeItem('zk_verify_token');
                setSessionKey(restoredDEK, true);

                setSuccess('Master Password restored! All of your saved passwords are intact. Redirecting...');
                setTimeout(() => router.push('/dashboard'), 1600);
            } else {
                // Legacy v1 recovery fallback (no DEK existed when account was created)
                await api.post('/auth/reset-password', {
                    email: formData.email.trim(),
                    recoveryKey: normalizedKey,
                    newAuthHash,
                    newVaultSalt,
                });

                localStorage.setItem('zk_vault_salt', newVaultSalt);
                localStorage.removeItem('zk_verify_token');

                setSuccess(
                    'Login password reset! Note: because this was an older v1 account without a Recovery Envelope, please set up a new Recovery Kit inside Dashboard Security Settings.'
                );
                setTimeout(() => router.push('/dashboard'), 2200);
            }
        } catch (err: any) {
            setError(typeof err === 'string' ? err : err?.message || 'Failed to reset master password.');
        } finally {
            setLoading(false);
        }
    };

    const handleSendOtp = async () => {
        clearAlerts();
        if (!formData.email.trim()) {
            setError('Please enter your account email address first.');
            return;
        }
        setSendingOtp(true);
        try {
            const res = await api.post('/auth/request-reset-otp', { email: formData.email.trim() });
            setOtpSent(true);
            setInfoNote(res.data?.message || 'Verification code sent to your email.');
        } catch (err: any) {
            setError(typeof err === 'string' ? err : err?.message || 'Could not send verification code.');
        } finally {
            setSendingOtp(false);
        }
    };

    const handleAccountReset = async (e: React.FormEvent) => {
        e.preventDefault();
        clearAlerts();

        if (!otpSent || !/^\d{6}$/.test(formData.otp.trim())) {
            setError('Please enter the 6-digit verification code sent to your email.');
            return;
        }
        if (formData.newPassword.length < 8) {
            setError('New Master Password must be at least 8 characters long.');
            return;
        }
        if (formData.newPassword !== formData.confirmPassword) {
            setError('New passwords do not match.');
            return;
        }

        setLoading(true);
        try {
            const newSaltBytes = generateSalt();
            const newVaultSalt = encodeBinary(newSaltBytes.buffer as ArrayBuffer);
            const newAuthHash = await deriveAuthHash(formData.newPassword, newVaultSalt);

            // Generate a fresh DEK + Emergency Recovery Kit immediately so the user is protected
            const freshVaultKey = await generateVaultKey();
            const newPasswordWrappingKey = await deriveKey(formData.newPassword, newSaltBytes.buffer as ArrayBuffer);
            const passwordWrapped = await wrapVaultKey(freshVaultKey, newPasswordWrappingKey);

            const freshRecoveryKey = generateRecoveryKey();
            const recoverySaltBytes = generateSalt();
            const recoveryKeySalt = encodeBinary(recoverySaltBytes.buffer as ArrayBuffer);
            const recoveryWrappingKey = await deriveRecoveryWrappingKey(freshRecoveryKey, recoveryKeySalt);
            const recoveryWrapped = await wrapVaultKey(freshVaultKey, recoveryWrappingKey);
            const recoveryAuthHash = await deriveRecoveryAuthHash(freshRecoveryKey, recoveryKeySalt);

            await api.post('/auth/reset-account', {
                email: formData.email.trim(),
                otp: formData.otp.trim(),
                newAuthHash,
                newVaultSalt,
                recoveryAuthHash,
                encryptedVaultKey: passwordWrapped.wrappedKey,
                vaultKeyIv: passwordWrapped.iv,
                encryptedVaultKeyByRecovery: recoveryWrapped.wrappedKey,
                recoveryKeyIv: recoveryWrapped.iv,
                recoveryKeySalt,
            });

            localStorage.setItem('zk_vault_salt', newVaultSalt);
            localStorage.removeItem('zk_verify_token');
            setSessionKey(freshVaultKey, true);
            setNewKitAfterReset(freshRecoveryKey);
        } catch (err: any) {
            setError(typeof err === 'string' ? err : err?.message || 'Account reset failed.');
        } finally {
            setLoading(false);
        }
    };

    const handleSendHint = async () => {
        clearAlerts();
        if (!formData.email.trim()) {
            setError('Enter your email address first to receive your password hint.');
            return;
        }
        setSendingHint(true);
        try {
            const res = await api.post('/auth/send-hint', { email: formData.email.trim() });
            setInfoNote(res.data?.message || 'If a hint is configured, it has been sent to your email.');
        } catch (err: any) {
            setError(typeof err === 'string' ? err : err?.message || 'Could not send password hint.');
        } finally {
            setSendingHint(false);
        }
    };

    return (
        <div className="min-h-screen bg-white text-[#192837] flex flex-col items-center justify-center p-6 font-sans selection:bg-[#7342E2]/20">
            <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                className="w-full max-w-md space-y-6 relative z-10"
            >
                {/* Header */}
                <div className="text-center space-y-3">
                    <div className="inline-flex items-center justify-center">
                        <Logo size={44} color="#192837" />
                    </div>
                    <div>
                        <h1 className="font-heading text-3xl font-bold text-[#192837] tracking-tight">Account Recovery</h1>
                        <p className="text-[#192837]/60 text-xs font-mono uppercase tracking-widest mt-1">
                            Zero-Knowledge Master Password Reset
                        </p>
                    </div>
                </div>

                {/* Mode Selector Tabs */}
                <div className="flex p-1.5 bg-[#F2F2EE] border border-[#192837]/10 rounded-2xl">
                    <button
                        type="button"
                        onClick={() => { setMode('recovery_key'); clearAlerts(); }}
                        className={`flex-1 py-2.5 text-xs font-bold rounded-xl transition-all flex items-center justify-center gap-2 ${
                            mode === 'recovery_key' ? 'bg-[#7342E2] text-white shadow-md' : 'text-[#192837]/70 hover:text-[#192837]'
                        }`}
                    >
                        <Key size={14} />
                        Recovery Kit
                    </button>
                    <button
                        type="button"
                        onClick={() => { setMode('account_reset'); clearAlerts(); }}
                        className={`flex-1 py-2.5 text-xs font-bold rounded-xl transition-all flex items-center justify-center gap-2 ${
                            mode === 'account_reset' ? 'bg-rose-600 text-white shadow-md' : 'text-[#192837]/70 hover:text-[#192837]'
                        }`}
                    >
                        <RefreshCw size={14} />
                        Reset Vault
                    </button>
                </div>

                {/* Card */}
                <div className="bg-[#F2F2EE] border border-[#192837]/10 p-7 rounded-[24px] shadow-[0_10px_30px_-10px_rgba(25,40,55,0.08)]">
                    {mode === 'recovery_key' ? (
                        <form onSubmit={handleRecoveryReset} className="space-y-4">
                            {/* Friendly Explainer + Upload Kit */}
                            <div className="p-3.5 bg-white border border-[#192837]/10 rounded-xl space-y-2.5">
                                <div className="flex items-start gap-2 text-[11px] text-[#192837]/75 leading-relaxed">
                                    <Info size={15} className="text-[#7342E2] shrink-0 mt-0.5" />
                                    <span>
                                        Don&rsquo;t know your Recovery Key? It&rsquo;s inside the{' '}
                                        <code className="font-mono text-[#192837] font-semibold">AlyraLock-Recovery-Kit.txt</code>{' '}
                                        file you downloaded at signup. Restoring with it keeps <strong>all saved passwords intact</strong>.
                                    </span>
                                </div>
                                <input
                                    type="file"
                                    ref={fileInputRef}
                                    accept=".txt"
                                    onChange={handleKitUpload}
                                    className="hidden"
                                />
                                <button
                                    type="button"
                                    onClick={() => fileInputRef.current?.click()}
                                    className="w-full h-9 text-xs font-semibold bg-[#7342E2]/10 hover:bg-[#7342E2]/20 text-[#7342E2] border border-[#7342E2]/25 rounded-full flex items-center justify-center gap-2 transition-all"
                                >
                                    <Upload size={14} />
                                    {uploadedFileName ? `Loaded: ${uploadedFileName}` : 'Upload Recovery Kit (.txt)'}
                                </button>
                            </div>

                            <Input
                                label="Email Address"
                                type="email"
                                placeholder="name@example.com"
                                required
                                value={formData.email}
                                onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                            />
                            <Input
                                label="Emergency Recovery Key"
                                type="text"
                                placeholder="ALYRA-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
                                required
                                value={formData.recoveryKey}
                                onChange={(e) => setFormData({ ...formData, recoveryKey: e.target.value })}
                            />
                            <Input
                                label="New Master Password"
                                type="password"
                                placeholder="Min 8 characters (12+ recommended)"
                                required
                                value={formData.newPassword}
                                onChange={(e) => setFormData({ ...formData, newPassword: e.target.value })}
                            />
                            <Input
                                label="Confirm New Master Password"
                                type="password"
                                placeholder="Repeat new master password"
                                required
                                value={formData.confirmPassword}
                                onChange={(e) => setFormData({ ...formData, confirmPassword: e.target.value })}
                            />

                            {infoNote && (
                                <div className="p-3 bg-indigo-50 border border-indigo-200 rounded-xl flex items-start gap-2">
                                    <CheckCircle2 size={15} className="text-indigo-700 shrink-0 mt-0.5" />
                                    <p className="text-xs text-indigo-900 font-medium">{infoNote}</p>
                                </div>
                            )}

                            {error && (
                                <div className="p-3 bg-rose-100 border border-rose-300 rounded-xl space-y-2">
                                    <p className="text-xs text-rose-800 font-mono text-center font-semibold">{error}</p>
                                    {noKitDetected && (
                                        <button
                                            type="button"
                                            onClick={() => { setMode('account_reset'); clearAlerts(); }}
                                            className="w-full py-1.5 text-[11px] font-bold text-rose-900 bg-white/80 hover:bg-white rounded-full border border-rose-300 transition-all"
                                        >
                                            Switch to Reset Vault (Email OTP) &rarr;
                                        </button>
                                    )}
                                </div>
                            )}

                            {success && (
                                <div className="p-3 bg-emerald-100 border border-emerald-300 rounded-xl">
                                    <p className="text-xs text-emerald-800 font-mono text-center font-semibold">{success}</p>
                                </div>
                            )}

                            <button
                                type="submit"
                                className="w-full h-11 text-sm font-semibold bg-[#7342E2] hover:bg-[#6836D1] text-white rounded-full shadow-md transition-all active:scale-95 flex items-center justify-center gap-2"
                                disabled={loading}
                            >
                                {loading ? <><Loader2 size={16} className="animate-spin" /> Restoring Vault...</> : 'Restore Master Password'}
                            </button>

                            <div className="flex items-center justify-between pt-1 text-[11px]">
                                <button
                                    type="button"
                                    disabled={sendingHint}
                                    onClick={handleSendHint}
                                    className="inline-flex items-center gap-1 text-[#7342E2] font-semibold hover:underline"
                                >
                                    <HelpCircle size={13} />
                                    {sendingHint ? 'Sending hint...' : 'Email my password hint'}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => { setMode('account_reset'); clearAlerts(); }}
                                    className="text-[#192837]/65 hover:text-rose-700 font-semibold hover:underline"
                                >
                                    Lost Recovery Kit?
                                </button>
                            </div>
                        </form>
                    ) : (
                        <form onSubmit={handleAccountReset} className="space-y-4">
                            <div className="p-4 bg-rose-100 border border-rose-300 rounded-xl space-y-1.5">
                                <div className="flex items-center gap-2 text-rose-800 font-bold text-xs">
                                    <AlertTriangle size={16} />
                                    <span>Zero-Knowledge Protection Warning</span>
                                </div>
                                <p className="text-[11px] text-rose-900/80 leading-relaxed font-body">
                                    Without your Recovery Kit, old encrypted passwords cannot be decrypted. We&rsquo;ll send a <strong>6-digit Email OTP</strong> to confirm you own this account, wipe the old vault, and give you a fresh Master Password &amp; new Recovery Kit.
                                </p>
                            </div>

                            <div className="space-y-2">
                                <Input
                                    label="Email Address"
                                    type="email"
                                    placeholder="name@example.com"
                                    required
                                    value={formData.email}
                                    onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                                />
                                <button
                                    type="button"
                                    disabled={sendingOtp}
                                    onClick={handleSendOtp}
                                    className="w-full h-10 text-xs font-semibold bg-white hover:bg-slate-50 text-[#192837] border border-[#192837]/15 rounded-full flex items-center justify-center gap-2 transition-all"
                                >
                                    {sendingOtp ? <Loader2 size={14} className="animate-spin" /> : <Mail size={14} />}
                                    {otpSent ? 'Resend 6-Digit Verification Code' : 'Send 6-Digit Verification Code'}
                                </button>
                            </div>

                            {otpSent && (
                                <>
                                    <Input
                                        label="6-Digit Email Verification Code"
                                        type="text"
                                        placeholder="123456"
                                        maxLength={6}
                                        required
                                        value={formData.otp}
                                        onChange={(e) => setFormData({ ...formData, otp: e.target.value.replace(/\D/g, '') })}
                                    />
                                    <Input
                                        label="New Master Password"
                                        type="password"
                                        placeholder="Min 8 characters (12+ recommended)"
                                        required
                                        value={formData.newPassword}
                                        onChange={(e) => setFormData({ ...formData, newPassword: e.target.value })}
                                    />
                                    <Input
                                        label="Confirm New Master Password"
                                        type="password"
                                        placeholder="Repeat new master password"
                                        required
                                        value={formData.confirmPassword}
                                        onChange={(e) => setFormData({ ...formData, confirmPassword: e.target.value })}
                                    />
                                </>
                            )}

                            {infoNote && (
                                <div className="p-3 bg-indigo-50 border border-indigo-200 rounded-xl flex items-start gap-2">
                                    <CheckCircle2 size={15} className="text-indigo-700 shrink-0 mt-0.5" />
                                    <p className="text-xs text-indigo-900 font-medium">{infoNote}</p>
                                </div>
                            )}

                            {error && (
                                <div className="p-3 bg-rose-100 border border-rose-300 rounded-xl">
                                    <p className="text-xs text-rose-800 font-mono text-center font-semibold">{error}</p>
                                </div>
                            )}

                            {success && (
                                <div className="p-3 bg-emerald-100 border border-emerald-300 rounded-xl">
                                    <p className="text-xs text-emerald-800 font-mono text-center font-semibold">{success}</p>
                                </div>
                            )}

                            <button
                                type="submit"
                                className="w-full h-11 text-sm font-semibold bg-rose-600 hover:bg-rose-700 disabled:opacity-45 text-white rounded-full shadow-md transition-all active:scale-95 flex items-center justify-center gap-2"
                                disabled={loading || !otpSent}
                            >
                                {loading ? <><Loader2 size={16} className="animate-spin" /> Resetting Vault...</> : 'Verify Code & Reset Vault'}
                            </button>
                        </form>
                    )}
                </div>

                <div className="text-center">
                    <Link href="/login" className="inline-flex items-center gap-2 text-xs text-[#192837]/70 hover:text-[#192837] font-semibold transition-colors">
                        <ArrowLeft size={14} />
                        Back to Vault Login
                    </Link>
                </div>
            </motion.div>

            {/* New Recovery Kit after Vault Reset */}
            <RecoveryKitModal
                isOpen={Boolean(newKitAfterReset)}
                email={formData.email}
                recoveryKey={newKitAfterReset || ''}
                title="Save Your New Recovery Kit"
                description="Your vault has been reset cleanly. Download this new Emergency Recovery Kit right now so you never lose access to your passwords again."
                ctaLabel="Proceed to My Vault"
                onComplete={() => router.push('/dashboard')}
            />
        </div>
    );
}
