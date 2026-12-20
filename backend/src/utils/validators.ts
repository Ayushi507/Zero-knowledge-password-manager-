import { z } from 'zod';

export const signupSchema = z.object({
    body: z.object({
        email: z.string().email('Invalid email address'),
        password: z.string().min(8, 'Password must be at least 8 characters long').optional(),
        authHash: z.string().min(8, 'Auth hash must be at least 8 characters').optional(),
        vaultSalt: z.string().min(1, 'Vault salt is required').optional(),
        recoveryKey: z.string().min(8).max(128).optional(),
        recoveryAuthHash: z.string().min(8).max(256).optional(),
        encryptedVaultKey: z.string().min(1).optional(),
        vaultKeyIv: z.string().min(1).optional(),
        encryptedVaultKeyByRecovery: z.string().min(1).optional(),
        recoveryKeyIv: z.string().min(1).optional(),
        recoveryKeySalt: z.string().min(1).optional(),
        passwordHint: z.string().max(120, 'Password hint cannot exceed 120 characters').optional()
    }).refine((data) => data.password || data.authHash, {
        message: 'Either password or authHash must be provided'
    })
});

export const loginSchema = z.object({
    body: z.object({
        email: z.string().email('Invalid email address'),
        password: z.string().min(1, 'Password is required').optional(),
        authHash: z.string().min(1, 'Auth hash is required').optional()
    }).refine((data) => data.password || data.authHash, {
        message: 'Either password or authHash must be provided'
    })
});

export const resetPasswordSchema = z.object({
    body: z.object({
        email: z.string().email('Invalid email address'),
        recoveryKey: z.string().min(8).max(128).optional(),
        recoveryAuthHash: z.string().min(8).max(256).optional(),
        newAuthHash: z.string().min(8, 'New auth hash is required'),
        newVaultSalt: z.string().min(1, 'New vault salt is required'),
        encryptedVaultKey: z.string().min(1).optional(),
        vaultKeyIv: z.string().min(1).optional(),
        // Optional rotation of recovery kit during reset
        newRecoveryAuthHash: z.string().min(8).max(256).optional(),
        newEncryptedVaultKeyByRecovery: z.string().min(1).optional(),
        newRecoveryKeyIv: z.string().min(1).optional(),
        newRecoveryKeySalt: z.string().min(1).optional()
    }).refine((data) => data.recoveryAuthHash || data.recoveryKey, {
        message: 'Recovery key or recoveryAuthHash is required'
    })
});

export const setupRecoverySchema = z.object({
    body: z.object({
        recoveryAuthHash: z.string().min(8, 'Recovery auth hash is required'),
        encryptedVaultKey: z.string().min(1, 'Wrapped vault key is required'),
        vaultKeyIv: z.string().min(1, 'Vault key IV is required'),
        encryptedVaultKeyByRecovery: z.string().min(1, 'Recovery-wrapped vault key is required'),
        recoveryKeyIv: z.string().min(1, 'Recovery key IV is required'),
        recoveryKeySalt: z.string().min(1, 'Recovery key salt is required'),
        passwordHint: z.string().max(120, 'Password hint cannot exceed 120 characters').optional()
    })
});

export const changePasswordSchema = z.object({
    body: z.object({
        currentAuthHash: z.string().min(8, 'Current auth hash is required'),
        newAuthHash: z.string().min(8, 'New auth hash is required'),
        newVaultSalt: z.string().min(1, 'New vault salt is required'),
        encryptedVaultKey: z.string().min(1).optional(),
        vaultKeyIv: z.string().min(1).optional(),
        passwordHint: z.string().max(120, 'Password hint cannot exceed 120 characters').optional()
    })
});

export const requestOtpSchema = z.object({
    body: z.object({
        email: z.string().email('Invalid email address')
    })
});

export const resetAccountWithOtpSchema = z.object({
    body: z.object({
        email: z.string().email('Invalid email address'),
        otp: z.string().regex(/^\d{6}$/, 'Verification code must be 6 digits'),
        newAuthHash: z.string().min(8, 'New auth hash is required'),
        newVaultSalt: z.string().min(1, 'New vault salt is required'),
        recoveryAuthHash: z.string().min(8).max(256).optional(),
        encryptedVaultKey: z.string().min(1).optional(),
        vaultKeyIv: z.string().min(1).optional(),
        encryptedVaultKeyByRecovery: z.string().min(1).optional(),
        recoveryKeyIv: z.string().min(1).optional(),
        recoveryKeySalt: z.string().min(1).optional(),
        passwordHint: z.string().max(120).optional()
    })
});

export const vaultEntrySchema = z.object({
    body: z.object({
        encryptedData: z.string().min(1, 'Encrypted data blob is required'),
        iv: z.string().min(1, 'Encryption IV is required'),
        salt: z.string().min(1, 'Encryption salt is required'),
        version: z.number().optional(),
        encryptionScheme: z.number().int().min(1).max(2).optional(),
        favorite: z.boolean().optional()
    })
});


