'use client';

import React, { useState } from 'react';
import { X, ShieldCheck, KeyRound, AlertTriangle, Loader2, CheckCircle2 } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { Input } from './Input';
import api from '@/services/api';
import { useCrypto } from './CryptoContext';
import {
    generateSalt,
    encodeBinary,
    deriveAuthHash,
    deriveWrappingKey,
    generateVaultKey,
    wrapVaultKey,
    deriveRecoveryWrappingKey,
    deriveRecoveryAuthHash,
    encryptData,
    decodeBinary,
} from '@/utils/crypto';
import { generateRecoveryKey } from '@/utils/recoveryKit';
import { RecoveryKitModal } from './RecoveryKitModal';

interface RecoverySettingsModalProps {
    isOpen: boolean;
    onClose: () => void;
    user: any;
    entries: any[];
    onUserUpdated: (updatedUser: any) => void;
    onVaultMigrated: () => Promise<void>;
}

export const RecoverySettingsModal: React.FC<RecoverySettingsModalProps> = ({
    isOpen,
    onClose,
    user,
    entries,
    onUserUpdated,
    onVaultMigrated,
}) => {
    const { key: activeVaultKey, hasEnvelopeKey, setSessionKey } = useCrypto();
    const [tab, setTab] = useState<'recovery' | 'password'>('recovery');
    const [password, setPassword] = useState('');
    const [newPassword, setNewPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [passwordHint, setPasswordHint] = useState('');
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [success, setSuccess] = useState<string | null>(null);
    const [generatedKit, setGeneratedKit] = useState<string | null>(null);

    if (!isOpen) return null;

    const resetFeedback = () => {
        setError(null);
        setSuccess(null);
    };

    const handleSetupOrRotateRecovery = async (e: React.FormEvent) => {
        e.preventDefault();
        resetFeedback();
        setLoading(true);

        try {
            if (!user?.email) throw new Error('Account information not loaded yet.');
            const currentSalt = user.vaultSalt || localStorage.getItem('zk_vault_salt');
            if (!currentSalt) throw new Error('Vault salt missing. Please log in again.');

            // Verify user knows their current Master Password for local accounts
            if (user.authProvider !== 'github') {
                const authHash = await deriveAuthHash(password, currentSalt);
                await api.post('/auth/login', { email: user.email, authHash });
            }

            // Use existing DEK if already upgraded, otherwise generate a fresh 256-bit DEK
            let vaultKeyToWrap: CryptoKey;
            const needsLegacyUpgrade = !hasEnvelopeKey;

            if (hasEnvelopeKey && activeVaultKey) {
                vaultKeyToWrap = activeVaultKey;
            } else {
                vaultKeyToWrap = await generateVaultKey();
            }

            const passwordWrappingKey = await deriveWrappingKey(password, currentSalt);
            const passwordWrapped = await wrapVaultKey(vaultKeyToWrap, passwordWrappingKey);

            // Generate full 128-bit Recovery Kit key & separate recovery salt
            const newRecoveryKey = generateRecoveryKey();
            const recoverySaltBytes = generateSalt();
            const recoveryKeySalt = encodeBinary(recoverySaltBytes.buffer as ArrayBuffer);

            const recoveryWrappingKey = await deriveRecoveryWrappingKey(newRecoveryKey, recoveryKeySalt);
            const recoveryWrapped = await wrapVaultKey(vaultKeyToWrap, recoveryWrappingKey);
            const recoveryAuthHash = await deriveRecoveryAuthHash(newRecoveryKey, recoveryKeySalt);

            // If upgrading a legacy v1 vault, re-encrypt existing entries with the new DEK
            if (needsLegacyUpgrade && entries.length > 0) {
                const saltBuffer = decodeBinary(currentSalt);
                for (const entry of entries) {
                    if (entry.encryptionScheme === 2 || !entry._id) continue;
                    // Strip server metadata before encrypting
                    const { _id, userId, createdAt, updatedAt, __v, encryptedData, iv, salt, version, encryptionScheme, favorite, ...plaintext } = entry;
                    if (!plaintext || Object.keys(plaintext).length === 0) continue;
                    const reEncrypted = await encryptData(plaintext, vaultKeyToWrap, saltBuffer);
                    await api.patch(`/vault/${_id}`, {
                        ...reEncrypted,
                        version,
                        encryptionScheme: 2,
                        favorite,
                    });
                }
            }

            const res = await api.post('/auth/setup-recovery', {
                recoveryAuthHash,
                encryptedVaultKey: passwordWrapped.wrappedKey,
                vaultKeyIv: passwordWrapped.iv,
                encryptedVaultKeyByRecovery: recoveryWrapped.wrappedKey,
                recoveryKeyIv: recoveryWrapped.iv,
                recoveryKeySalt,
                passwordHint: passwordHint.trim() || undefined,
            });

            if (res.data?.data?.user) {
                onUserUpdated(res.data.data.user);
            }
            setSessionKey(vaultKeyToWrap, true);
            await onVaultMigrated();
            setPassword('');
            setGeneratedKit(newRecoveryKey);
        } catch (err: any) {
            setError(typeof err === 'string' ? err : err?.message || 'Failed to configure recovery kit.');
        } finally {
            setLoading(false);
        }
    };

    const handleChangePassword = async (e: React.FormEvent) => {
        e.preventDefault();
        resetFeedback();
        if (newPassword.length < 8) {
            setError('New Master Password must be at least 8 characters long.');
            return;
        }
        if (newPassword !== confirmPassword) {
            setError('New passwords do not match.');
            return;
        }
        setLoading(true);

        try {
            const currentSalt = user.vaultSalt || localStorage.getItem('zk_vault_salt');
            if (!currentSalt) throw new Error('Vault salt missing.');

            const currentAuthHash = await deriveAuthHash(password, currentSalt);

            const newSaltBytes = generateSalt();
            const newVaultSalt = encodeBinary(newSaltBytes.buffer as ArrayBuffer);
            const newAuthHash = await deriveAuthHash(newPassword, newVaultSalt);

            let vaultKeyToWrap = activeVaultKey;
            const needsLegacyUpgrade = !hasEnvelopeKey;

            if (needsLegacyUpgrade || !vaultKeyToWrap) {
                vaultKeyToWrap = await generateVaultKey();
            }

            const newPasswordWrappingKey = await deriveWrappingKey(newPassword, newVaultSalt);
            const wrapped = await wrapVaultKey(vaultKeyToWrap, newPasswordWrappingKey);

            // If legacy v1, re-encrypt entries once so future changes are instant
            if (needsLegacyUpgrade && entries.length > 0) {
                const newSaltBuffer = decodeBinary(newVaultSalt);
                for (const entry of entries) {
                    if (entry.encryptionScheme === 2 || !entry._id) continue;
                    const { _id, userId, createdAt, updatedAt, __v, encryptedData, iv, salt, version, encryptionScheme, favorite, ...plaintext } = entry;
                    if (!plaintext || Object.keys(plaintext).length === 0) continue;
                    const reEncrypted = await encryptData(plaintext, vaultKeyToWrap, newSaltBuffer);
                    await api.patch(`/vault/${_id}`, {
                        ...reEncrypted,
                        version,
                        encryptionScheme: 2,
                        favorite,
                    });
                }
            }

            const res = await api.post('/auth/change-password', {
                currentAuthHash,
                newAuthHash,
                newVaultSalt,
                encryptedVaultKey: wrapped.wrappedKey,
                vaultKeyIv: wrapped.iv,
                passwordHint: passwordHint.trim() || undefined,
            });

            localStorage.setItem('zk_vault_salt', newVaultSalt);
            localStorage.removeItem('zk_verify_token');
            setSessionKey(vaultKeyToWrap, true);

            if (res.data?.data?.user) {
                onUserUpdated(res.data.data.user);
            }
            await onVaultMigrated();

            setPassword('');
            setNewPassword('');
            setConfirmPassword('');
            setSuccess('Master Password changed! All saved passwords remain encrypted and intact.');
        } catch (err: any) {
            setError(typeof err === 'string' ? err : err?.message || 'Failed to change master password.');
        } finally {
            setLoading(false);
        }
    };

    return (
        <>
            <AnimatePresence>
                <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#192837]/45 backdrop-blur-md"
                    onClick={onClose}
                >
                    <motion.div
                        initial={{ scale: 0.95, y: 16 }}
                        animate={{ scale: 1, y: 0 }}
                        exit={{ scale: 0.95, y: 16 }}
                        onClick={(e) => e.stopPropagation()}
                        className="bg-white border border-[#192837]/10 rounded-[24px] max-w-md w-full p-7 shadow-2xl space-y-5"
                    >
                        <div className="flex items-start justify-between">
                            <div>
                                <h2 className="font-heading text-xl font-bold text-[#192837]">Security &amp; Recovery</h2>
                                <p className="text-xs text-[#192837]/60 mt-0.5">{user?.email}</p>
                            </div>
                            <button
                                type="button"
                                onClick={onClose}
                                className="p-2 rounded-full hover:bg-[#F2F2EE] text-[#192837]/60 hover:text-[#192837] transition-all"
                            >
                                <X size={18} />
                            </button>
                        </div>

                        {/* Status Badge */}
                        <div className={`p-3 rounded-xl border flex items-center gap-2.5 text-xs font-semibold ${
                            user?.recoveryKeyEnabled && hasEnvelopeKey
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                                : 'bg-amber-50 border-amber-200 text-amber-900'
                        }`}>
                            {user?.recoveryKeyEnabled && hasEnvelopeKey ? (
                                <>
                                    <CheckCircle2 size={16} className="shrink-0" />
                                    <span>Emergency Recovery Kit is active &amp; vault-preserving (DEK v2).</span>
                                </>
                            ) : (
                                <>
                                    <AlertTriangle size={16} className="shrink-0" />
                                    <span>Recovery Kit not fully set up yet. Generate one now so you can recover your passwords anytime.</span>
                                </>
                            )}
                        </div>

                        {/* Tabs */}
                        <div className="flex p-1 bg-[#F2F2EE] rounded-2xl border border-[#192837]/10">
                            <button
                                type="button"
                                onClick={() => { setTab('recovery'); resetFeedback(); }}
                                className={`flex-1 py-2 text-xs font-bold rounded-xl flex items-center justify-center gap-1.5 transition-all ${
                                    tab === 'recovery' ? 'bg-[#7342E2] text-white shadow-sm' : 'text-[#192837]/70'
                                }`}
                            >
                                <ShieldCheck size={14} /> Recovery Kit
                            </button>
                            <button
                                type="button"
                                onClick={() => { setTab('password'); resetFeedback(); }}
                                className={`flex-1 py-2 text-xs font-bold rounded-xl flex items-center justify-center gap-1.5 transition-all ${
                                    tab === 'password' ? 'bg-[#7342E2] text-white shadow-sm' : 'text-[#192837]/70'
                                }`}
                            >
                                <KeyRound size={14} /> Change Password
                            </button>
                        </div>

                        {tab === 'recovery' ? (
                            <form onSubmit={handleSetupOrRotateRecovery} className="space-y-4">
                                <p className="text-[11px] text-[#192837]/70 leading-relaxed">
                                    {user?.recoveryKeyEnabled
                                        ? 'Generating a new Recovery Kit replaces your old one immediately. Your saved passwords stay untouched.'
                                        : 'Set up your Emergency Recovery Kit so if you ever forget your Master Password, you can upload your .txt kit and restore 100% of your vault.'}
                                </p>

                                <Input
                                    label={user?.authProvider === 'github' ? 'Choose a Vault Password (for Kit wrapping)' : 'Confirm Current Master Password'}
                                    type="password"
                                    placeholder="Enter your master password"
                                    required
                                    value={password}
                                    onChange={(e) => setPassword(e.target.value)}
                                />

                                <Input
                                    label="Optional Password Hint"
                                    type="text"
                                    placeholder="e.g. Childhood street + favorite number"
                                    maxLength={120}
                                    value={passwordHint}
                                    onChange={(e) => setPasswordHint(e.target.value)}
                                />

                                {error && (
                                    <div className="p-3 bg-rose-100 border border-rose-300 rounded-xl text-xs text-rose-800 font-mono text-center font-semibold">
                                        {error}
                                    </div>
                                )}

                                <button
                                    type="submit"
                                    disabled={loading}
                                    className="w-full h-11 bg-[#7342E2] hover:bg-[#6836D1] text-white text-xs font-semibold rounded-full shadow-md flex items-center justify-center gap-2 transition-all"
                                >
                                    {loading ? <><Loader2 size={15} className="animate-spin" /> Securing Kit...</> : (user?.recoveryKeyEnabled ? 'Generate New Recovery Kit' : 'Create Emergency Recovery Kit')}
                                </button>
                            </form>
                        ) : (
                            <form onSubmit={handleChangePassword} className="space-y-3.5">
                                <Input
                                    label="Current Master Password"
                                    type="password"
                                    placeholder="Current master password"
                                    required
                                    value={password}
                                    onChange={(e) => setPassword(e.target.value)}
                                />
                                <Input
                                    label="New Master Password"
                                    type="password"
                                    placeholder="Min 8 characters (12+ recommended)"
                                    required
                                    value={newPassword}
                                    onChange={(e) => setNewPassword(e.target.value)}
                                />
                                <Input
                                    label="Confirm New Master Password"
                                    type="password"
                                    placeholder="Repeat new master password"
                                    required
                                    value={confirmPassword}
                                    onChange={(e) => setConfirmPassword(e.target.value)}
                                />
                                <Input
                                    label="Optional Password Hint"
                                    type="text"
                                    placeholder="Leave blank to keep or clear"
                                    maxLength={120}
                                    value={passwordHint}
                                    onChange={(e) => setPasswordHint(e.target.value)}
                                />

                                {error && (
                                    <div className="p-3 bg-rose-100 border border-rose-300 rounded-xl text-xs text-rose-800 font-mono text-center font-semibold">
                                        {error}
                                    </div>
                                )}
                                {success && (
                                    <div className="p-3 bg-emerald-100 border border-emerald-300 rounded-xl text-xs text-emerald-800 font-mono text-center font-semibold">
                                        {success}
                                    </div>
                                )}

                                <button
                                    type="submit"
                                    disabled={loading}
                                    className="w-full h-11 bg-[#7342E2] hover:bg-[#6836D1] text-white text-xs font-semibold rounded-full shadow-md flex items-center justify-center gap-2 transition-all"
                                >
                                    {loading ? <><Loader2 size={15} className="animate-spin" /> Updating Key...</> : 'Update Master Password'}
                                </button>
                            </form>
                        )}
                    </motion.div>
                </motion.div>
            </AnimatePresence>

            <RecoveryKitModal
                isOpen={Boolean(generatedKit)}
                email={user?.email || ''}
                recoveryKey={generatedKit || ''}
                title="Your New Recovery Kit is Ready"
                ctaLabel="Done"
                onComplete={() => {
                    setGeneratedKit(null);
                    setSuccess('Emergency Recovery Kit configured successfully!');
                }}
            />
        </>
    );
};
