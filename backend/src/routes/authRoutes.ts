import express from 'express';
import rateLimit from 'express-rate-limit';
import {
    signup,
    login,
    logout,
    oauthLogin,
    getMe,
    getSalt,
    getRecoveryBundle,
    setupRecovery,
    changePassword,
    resetPasswordWithKey,
    requestResetOtp,
    resetAccount,
    sendPasswordHint,
    purgeAllData
} from '../controllers/authController.js';
import { validate } from '../middleware/validate.js';
import {
    signupSchema,
    loginSchema,
    resetPasswordSchema,
    setupRecoverySchema,
    changePasswordSchema,
    requestOtpSchema,
    resetAccountWithOtpSchema
} from '../utils/validators.js';
import { protect } from '../middleware/auth.js';

const router = express.Router();

const recoveryLimiter = rateLimit({
    max: 15,
    windowMs: 15 * 60 * 1000,
    message: { success: false, message: 'Too many recovery attempts. Please try again in 15 minutes.' }
});

router.get('/salt/:email', getSalt);  // Public — needed before login to derive authHash
router.get('/recovery-bundle/:email', recoveryLimiter, getRecoveryBundle);
router.post('/signup', validate(signupSchema), signup);
router.post('/login', validate(loginSchema), login);
router.post('/reset-password', recoveryLimiter, validate(resetPasswordSchema), resetPasswordWithKey);
router.post('/request-reset-otp', recoveryLimiter, validate(requestOtpSchema), requestResetOtp);
router.post('/reset-account', recoveryLimiter, validate(resetAccountWithOtpSchema), resetAccount);
router.post('/send-hint', recoveryLimiter, validate(requestOtpSchema), sendPasswordHint);
router.post('/setup-recovery', protect, validate(setupRecoverySchema), setupRecovery);
router.post('/change-password', protect, validate(changePasswordSchema), changePassword);
router.delete('/purge-all-data', purgeAllData);
router.get('/logout', logout);
router.post('/oauth/github', oauthLogin);
router.get('/me', protect, getMe);

export default router;

