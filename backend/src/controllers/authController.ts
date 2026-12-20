import { Request, Response, NextFunction } from 'express';
import User from '../models/User.js';
import VaultEntry from '../models/VaultEntry.js';
import Share from '../models/Share.js';
import { AppError } from '../utils/AppError.js';
import { createSendToken } from '../utils/authUtils.js';
import { sendResetOtpEmail, sendPasswordHintEmail } from '../services/emailService.js';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';

const MAX_OTP_ATTEMPTS = 5;
const OTP_EXPIRY_MS = 10 * 60 * 1000; // 10 minutes

const buildSafeUser = (user: any) => ({
    _id: user._id,
    email: user.email,
    authProvider: user.authProvider,
    vaultSalt: user.vaultSalt,
    recoveryKeyEnabled: Boolean(user.recoveryKeyEnabled || user.recoveryHash),
    recoveryKeyUpdatedAt: user.recoveryKeyUpdatedAt,
    hasEnvelopeKey: Boolean(user.encryptedVaultKey && user.vaultKeyIv),
    hasPasswordHint: Boolean(user.passwordHint),
    encryptedVaultKey: user.encryptedVaultKey,
    vaultKeyIv: user.vaultKeyIv,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt
});

export const signup = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const {
            email,
            authHash,
            password,
            vaultSalt,
            recoveryKey,
            recoveryAuthHash,
            encryptedVaultKey,
            vaultKeyIv,
            encryptedVaultKeyByRecovery,
            recoveryKeyIv,
            recoveryKeySalt,
            passwordHint
        } = req.body;

        let recoveryHash: string | undefined;
        const recoveryCredential = recoveryAuthHash || recoveryKey;
        if (recoveryCredential) {
            recoveryHash = await bcrypt.hash(recoveryCredential, 12);
        }

        const hasRecovery = Boolean(recoveryHash);

        const newUser = await User.create({
            email,
            password: authHash || password, // accept authHash (ZK) or legacy password
            vaultSalt,
            recoveryHash,
            encryptedVaultKey,
            vaultKeyIv,
            encryptedVaultKeyByRecovery,
            recoveryKeyIv,
            recoveryKeySalt,
            recoveryKeyEnabled: hasRecovery,
            recoveryKeyUpdatedAt: hasRecovery ? new Date() : undefined,
            passwordHint: passwordHint ? String(passwordHint).trim() : undefined
        });

        createSendToken(newUser, 201, req, res);
    } catch (err: any) {
        if (err.code === 11000) {
            return next(new AppError('Email already exists', 400));
        }
        next(err);
    }
};

/**
 * GET /auth/salt/:email
 * Returns the vaultSalt (and wrapped DEK metadata if present) so the client
 * can derive the authHash and unwrap the Vault Key locally.
 */
export const getSalt = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { email } = req.params;
        const emailStr = String(email || '');
        if (!emailStr) return next(new AppError('Email is required', 400));

        if (emailStr.toLowerCase() === 'ping') {
            return res.status(200).json({ success: true, message: 'pong' });
        }

        const user = await User.findOne({ email: emailStr.toLowerCase().trim() })
            .select('+vaultSalt +encryptedVaultKey +vaultKeyIv');

        if (!user || !user.vaultSalt) {
            // Return a generic error to avoid user enumeration
            return next(new AppError('Invalid credentials', 401));
        }

        res.status(200).json({
            success: true,
            vaultSalt: user.vaultSalt,
            hasEnvelopeKey: Boolean(user.encryptedVaultKey && user.vaultKeyIv),
            encryptedVaultKey: user.encryptedVaultKey || null,
            vaultKeyIv: user.vaultKeyIv || null
        });
    } catch (err) {
        next(err);
    }
};

/**
 * GET /auth/recovery-bundle/:email
 * Returns only public/ciphertext recovery metadata so the browser can
 * unwrap the Vault Key (DEK) locally using the user's Emergency Recovery Kit.
 */
export const getRecoveryBundle = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const emailStr = String(req.params.email || '').toLowerCase().trim();
        if (!emailStr) return next(new AppError('Email is required', 400));

        const user = await User.findOne({ email: emailStr })
            .select('+recoveryHash +recoveryKeySalt +encryptedVaultKeyByRecovery +recoveryKeyIv +passwordHint');

        // Neutral response prevents account enumeration while helping UX guide users without a kit
        if (!user || !user.recoveryHash) {
            return res.status(200).json({
                success: true,
                hasRecoveryKey: false,
                hasEnvelopeRecovery: false,
                hasPasswordHint: false
            });
        }

        const hasEnvelopeRecovery = Boolean(
            user.recoveryKeySalt &&
            user.encryptedVaultKeyByRecovery &&
            user.recoveryKeyIv
        );

        res.status(200).json({
            success: true,
            hasRecoveryKey: true,
            hasEnvelopeRecovery,
            hasPasswordHint: Boolean(user.passwordHint),
            recoveryKeySalt: hasEnvelopeRecovery ? user.recoveryKeySalt : null,
            encryptedVaultKeyByRecovery: hasEnvelopeRecovery ? user.encryptedVaultKeyByRecovery : null,
            recoveryKeyIv: hasEnvelopeRecovery ? user.recoveryKeyIv : null
        });
    } catch (err) {
        next(err);
    }
};

export const login = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { email, password, authHash } = req.body;
        const credential = authHash || password; // prefer ZK authHash

        // 1) Check if email and credential exist
        if (!email || !credential) {
            return next(new AppError('Please provide email and password!', 400));
        }

        // 2) Check if user exists && password is correct
        const user = await User.findOne({ email: String(email).toLowerCase().trim() })
            .select('+password +vaultSalt +encryptedVaultKey +vaultKeyIv +recoveryHash +passwordHint');

        if (!user || !user.password || !(await (user as any).correctPassword(credential, user.password))) {
            return next(new AppError('Incorrect email or password', 401));
        }

        // 3) If everything ok, send token to client
        createSendToken(user, 200, req, res);
    } catch (err) {
        next(err);
    }
};

export const logout = (req: Request, res: Response) => {
    res.cookie('jwt', 'loggedout', {
        expires: new Date(Date.now() + 10 * 1000),
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production' || req.headers['x-forwarded-proto'] === 'https',
        sameSite: 'none'
    });
    res.status(200).json({ success: true, message: 'Logged out successfully' });
};

export const oauthLogin = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { accessToken } = req.body;
        if (!accessToken) {
            return next(new AppError('No access token provided', 400));
        }

        // 1. Validate token with GitHub
        const githubResponse = await fetch('https://api.github.com/user', {
            headers: {
                Authorization: `Bearer ${accessToken}`,
                Accept: 'application/json'
            }
        });

        if (!githubResponse.ok) {
            return next(new AppError('Invalid GitHub token', 401));
        }

        const githubUser = await githubResponse.json();
        const githubId = githubUser.id.toString();
        let email = githubUser.email;

        // 2. Fetch email if private
        if (!email) {
            const emailResponse = await fetch('https://api.github.com/user/emails', {
                headers: {
                    Authorization: `Bearer ${accessToken}`,
                    Accept: 'application/vnd.github+json'
                }
            });
            const emails = await emailResponse.json();
            const primaryEmail = emails.find((e: any) => e.primary && e.verified);
            if (primaryEmail) email = primaryEmail.email;
        }

        if (!email) {
            return next(new AppError('Could not retrieve a valid email from GitHub', 400));
        }

        // 3. Find or Create User
        let user = await User.findOne({ email }).select('+vaultSalt +encryptedVaultKey +vaultKeyIv +recoveryHash');

        if (user) {
            // Link account if not linked
            if ((user as any).authProvider !== 'github' || !(user as any).githubId) {
                (user as any).authProvider = 'github';
                (user as any).githubId = githubId;
                await user.save({ validateBeforeSave: false });
            }
        } else {
            // New user via OAuth
            const vaultSalt = crypto.randomBytes(16).toString('base64');
            user = await User.create({
                email,
                authProvider: 'github',
                githubId,
                vaultSalt
            });
        }

        // 4. Send standard token and set cookie directly!
        createSendToken(user, 200, req, res);

    } catch (err) {
        next(err);
    }
};

export const getMe = async (req: Request, res: Response, next: NextFunction) => {
    try {
        if (!req.user) {
             return next(new AppError('Not authenticated', 401));
        }
        
        const user = await User.findById(req.user.id)
            .select('+vaultSalt +encryptedVaultKey +vaultKeyIv +recoveryHash +passwordHint');
        if (!user) {
             return next(new AppError('User not found', 404));
        }
        
        res.status(200).json({
            success: true,
            data: { user: buildSafeUser(user) }
        });
    } catch(err) {
        next(err);
    }
};

/**
 * POST /auth/setup-recovery (authenticated)
 * Enables or regenerates the Emergency Recovery Kit (and upgrades legacy v1 users
 * to DEK envelope encryption) right from the Dashboard.
 */
export const setupRecovery = async (req: Request, res: Response, next: NextFunction) => {
    try {
        if (!req.user) return next(new AppError('Not authenticated', 401));

        const {
            recoveryAuthHash,
            encryptedVaultKey,
            vaultKeyIv,
            encryptedVaultKeyByRecovery,
            recoveryKeyIv,
            recoveryKeySalt,
            passwordHint
        } = req.body;

        const user = await User.findById(req.user.id).select('+password +vaultSalt');
        if (!user) return next(new AppError('User not found', 404));

        user.recoveryHash = await bcrypt.hash(recoveryAuthHash, 12);
        user.encryptedVaultKey = encryptedVaultKey;
        user.vaultKeyIv = vaultKeyIv;
        user.encryptedVaultKeyByRecovery = encryptedVaultKeyByRecovery;
        user.recoveryKeyIv = recoveryKeyIv;
        user.recoveryKeySalt = recoveryKeySalt;
        user.recoveryKeyEnabled = true;
        user.recoveryKeyUpdatedAt = new Date();
        if (passwordHint !== undefined) {
            user.passwordHint = String(passwordHint).trim() || undefined;
        }

        await user.save({ validateBeforeSave: false });

        res.status(200).json({
            success: true,
            message: 'Emergency Recovery Kit saved securely.',
            data: { user: buildSafeUser(user) }
        });
    } catch (err) {
        next(err);
    }
};

/**
 * POST /auth/change-password (authenticated)
 * Verifies current master password authHash and updates login hash + re-wrapped DEK.
 */
export const changePassword = async (req: Request, res: Response, next: NextFunction) => {
    try {
        if (!req.user) return next(new AppError('Not authenticated', 401));

        const {
            currentAuthHash,
            newAuthHash,
            newVaultSalt,
            encryptedVaultKey,
            vaultKeyIv,
            passwordHint
        } = req.body;

        const user = await User.findById(req.user.id)
            .select('+password +vaultSalt +encryptedVaultKey +vaultKeyIv +recoveryHash +passwordHint');
        if (!user) return next(new AppError('User not found', 404));

        if (user.password) {
            const isCorrect = await (user as any).correctPassword(currentAuthHash, user.password);
            if (!isCorrect) {
                return next(new AppError('Current master password is incorrect.', 401));
            }
        }

        user.password = newAuthHash;
        user.vaultSalt = newVaultSalt;
        if (encryptedVaultKey && vaultKeyIv) {
            user.encryptedVaultKey = encryptedVaultKey;
            user.vaultKeyIv = vaultKeyIv;
        }
        if (passwordHint !== undefined) {
            user.passwordHint = String(passwordHint).trim() || undefined;
        }

        await user.save();

        createSendToken(user, 200, req, res);
    } catch (err) {
        next(err);
    }
};

export const resetPasswordWithKey = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const {
            email,
            recoveryKey,
            recoveryAuthHash,
            newAuthHash,
            newVaultSalt,
            encryptedVaultKey,
            vaultKeyIv,
            newRecoveryAuthHash,
            newEncryptedVaultKeyByRecovery,
            newRecoveryKeyIv,
            newRecoveryKeySalt
        } = req.body;

        const candidate = recoveryAuthHash || recoveryKey;
        if (!email || !candidate || !newAuthHash || !newVaultSalt) {
            return next(new AppError('Please provide email, recovery key, new auth hash, and vault salt', 400));
        }

        const user = await User.findOne({ email: String(email).toLowerCase().trim() })
            .select('+recoveryHash +encryptedVaultKey +vaultKeyIv +recoveryKeySalt +encryptedVaultKeyByRecovery +recoveryKeyIv +passwordHint');
        if (!user || !user.recoveryHash) {
            return next(new AppError('No Emergency Recovery Kit is registered for this account. Use "Reset Vault" with Email OTP instead.', 401));
        }

        const isValidKey = await (user as any).correctRecoveryKey(candidate, user.recoveryHash);
        if (!isValidKey) {
            return next(new AppError('Invalid Recovery Key. Please upload your AlyraLock-Recovery-Kit.txt file or check the code carefully.', 401));
        }

        user.password = newAuthHash;
        user.vaultSalt = newVaultSalt;

        // Preserve vault data by storing the re-wrapped DEK
        if (encryptedVaultKey && vaultKeyIv) {
            user.encryptedVaultKey = encryptedVaultKey;
            user.vaultKeyIv = vaultKeyIv;
        }

        // Optional recovery key rotation during reset
        if (newRecoveryAuthHash && newEncryptedVaultKeyByRecovery && newRecoveryKeyIv && newRecoveryKeySalt) {
            user.recoveryHash = await bcrypt.hash(newRecoveryAuthHash, 12);
            user.encryptedVaultKeyByRecovery = newEncryptedVaultKeyByRecovery;
            user.recoveryKeyIv = newRecoveryKeyIv;
            user.recoveryKeySalt = newRecoveryKeySalt;
            user.recoveryKeyEnabled = true;
            user.recoveryKeyUpdatedAt = new Date();
        }

        // Clear any pending reset OTP
        user.resetOtpHash = undefined;
        user.resetOtpExpires = undefined;
        user.resetOtpAttempts = 0;

        await user.save();

        createSendToken(user, 200, req, res);
    } catch (err) {
        next(err);
    }
};

/**
 * POST /auth/request-reset-otp
 * Sends a 6-digit verification code to the account email before allowing
 * destructive vault reset (prevents unauthenticated account takeover).
 */
export const requestResetOtp = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const email = String(req.body.email || '').toLowerCase().trim();
        if (!email) return next(new AppError('Email is required', 400));

        const user = await User.findOne({ email }).select('+resetOtpHash +resetOtpExpires +resetOtpAttempts');

        // Always return generic message to avoid user enumeration
        if (!user) {
            return res.status(200).json({
                success: true,
                message: 'If an account exists for this email, a 6-digit verification code has been sent.'
            });
        }

        const otp = crypto.randomInt(100000, 1000000).toString();
        user.resetOtpHash = await bcrypt.hash(otp, 10);
        user.resetOtpExpires = new Date(Date.now() + OTP_EXPIRY_MS);
        user.resetOtpAttempts = 0;
        await user.save({ validateBeforeSave: false });

        const mailResult = await sendResetOtpEmail(email, otp);
        if (!mailResult.sent) {
            // Clear OTP if delivery failed so it isn't dangling
            user.resetOtpHash = undefined;
            user.resetOtpExpires = undefined;
            await user.save({ validateBeforeSave: false });
            return next(new AppError(mailResult.error || 'Could not send verification email.', 503));
        }

        res.status(200).json({
            success: true,
            devFallback: Boolean(mailResult.devFallback),
            message: mailResult.devFallback
                ? 'Development mode: 6-digit verification code logged in backend server console.'
                : 'A 6-digit verification code has been sent to your email address.'
        });
    } catch (err) {
        next(err);
    }
};

/**
 * POST /auth/reset-account
 * OTP-protected destructive vault reset for users who lost BOTH their
 * Master Password AND their Emergency Recovery Kit.
 */
export const resetAccount = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const {
            email,
            otp,
            newAuthHash,
            newVaultSalt,
            recoveryAuthHash,
            encryptedVaultKey,
            vaultKeyIv,
            encryptedVaultKeyByRecovery,
            recoveryKeyIv,
            recoveryKeySalt,
            passwordHint
        } = req.body;

        if (!email || !otp || !newAuthHash || !newVaultSalt) {
            return next(new AppError('Email, 6-digit verification code, and new master password are required.', 400));
        }

        const user = await User.findOne({ email: String(email).toLowerCase().trim() })
            .select('+resetOtpHash +resetOtpExpires +resetOtpAttempts');
        if (!user || !user.resetOtpHash || !user.resetOtpExpires) {
            return next(new AppError('Invalid or expired verification code. Please request a new code.', 401));
        }

        if (user.resetOtpExpires.getTime() < Date.now()) {
            user.resetOtpHash = undefined;
            user.resetOtpExpires = undefined;
            user.resetOtpAttempts = 0;
            await user.save({ validateBeforeSave: false });
            return next(new AppError('Verification code has expired. Please request a new code.', 401));
        }

        if ((user.resetOtpAttempts || 0) >= MAX_OTP_ATTEMPTS) {
            user.resetOtpHash = undefined;
            user.resetOtpExpires = undefined;
            user.resetOtpAttempts = 0;
            await user.save({ validateBeforeSave: false });
            return next(new AppError('Too many invalid attempts. Please request a new verification code.', 429));
        }

        const isValidOtp = await bcrypt.compare(String(otp).trim(), user.resetOtpHash);
        if (!isValidOtp) {
            user.resetOtpAttempts = (user.resetOtpAttempts || 0) + 1;
            await user.save({ validateBeforeSave: false });
            const remaining = Math.max(0, MAX_OTP_ATTEMPTS - user.resetOtpAttempts);
            return next(new AppError(`Incorrect verification code. ${remaining} attempt(s) remaining.`, 401));
        }

        // OTP verified — wipe unreadable old vault entries and reinitialize user cleanly
        await VaultEntry.deleteMany({ userId: user._id });

        user.password = newAuthHash;
        user.vaultSalt = newVaultSalt;
        user.encryptedVaultKey = encryptedVaultKey || undefined;
        user.vaultKeyIv = vaultKeyIv || undefined;

        if (recoveryAuthHash && encryptedVaultKeyByRecovery && recoveryKeyIv && recoveryKeySalt) {
            user.recoveryHash = await bcrypt.hash(recoveryAuthHash, 12);
            user.encryptedVaultKeyByRecovery = encryptedVaultKeyByRecovery;
            user.recoveryKeyIv = recoveryKeyIv;
            user.recoveryKeySalt = recoveryKeySalt;
            user.recoveryKeyEnabled = true;
            user.recoveryKeyUpdatedAt = new Date();
        } else {
            user.recoveryHash = undefined;
            user.encryptedVaultKeyByRecovery = undefined;
            user.recoveryKeyIv = undefined;
            user.recoveryKeySalt = undefined;
            user.recoveryKeyEnabled = false;
            user.recoveryKeyUpdatedAt = undefined;
        }

        if (passwordHint !== undefined) {
            user.passwordHint = String(passwordHint).trim() || undefined;
        }

        user.resetOtpHash = undefined;
        user.resetOtpExpires = undefined;
        user.resetOtpAttempts = 0;

        await user.save();

        createSendToken(user, 200, req, res);
    } catch (err) {
        next(err);
    }
};

/**
 * POST /auth/send-hint
 * Emails the user's optional password hint to their own email address.
 * Never returns the hint in the API response to protect privacy.
 */
export const sendPasswordHint = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const email = String(req.body.email || '').toLowerCase().trim();
        if (!email) return next(new AppError('Email is required', 400));

        const user = await User.findOne({ email }).select('+passwordHint');
        if (user && user.passwordHint) {
            const mailResult = await sendPasswordHintEmail(email, user.passwordHint);
            if (!mailResult.sent) {
                return next(new AppError(mailResult.error || 'Could not send password hint email.', 503));
            }
            return res.status(200).json({
                success: true,
                devFallback: Boolean(mailResult.devFallback),
                message: mailResult.devFallback
                    ? 'Development mode: password hint logged in backend server console.'
                    : 'If a hint is configured for this account, it has been sent to your email.'
            });
        }

        res.status(200).json({
            success: true,
            message: 'If a hint is configured for this account, it has been sent to your email.'
        });
    } catch (err) {
        next(err);
    }
};

export const purgeAllData = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const adminSecret = process.env.ADMIN_PURGE_SECRET;
        const providedSecret = String(req.headers['x-admin-secret'] || '');

        if (process.env.NODE_ENV === 'production' || !adminSecret || providedSecret !== adminSecret) {
            return next(new AppError('Forbidden: This destructive endpoint is disabled.', 403));
        }

        await User.deleteMany({});
        await VaultEntry.deleteMany({});
        await Share.deleteMany({});

        res.status(200).json({
            success: true,
            message: 'All past user accounts, keys, passwords, and vault entries have been permanently purged.'
        });
    } catch (err) {
        next(err);
    }
};
