/**
 * Email Delivery Service for Alyra Lock
 *
 * Supports Resend REST API (zero extra npm dependencies) when RESEND_API_KEY is configured.
 * In development (NODE_ENV !== 'production'), falls back to logging the message in the
 * server console so local testing works without external credentials.
 */

export interface EmailSendResult {
    sent: boolean;
    devFallback?: boolean;
    error?: string;
}

const isProduction = () => process.env.NODE_ENV === 'production';

async function sendEmail(params: {
    to: string;
    subject: string;
    text: string;
    html: string;
    devLogValue?: string;
}): Promise<EmailSendResult> {
    const resendApiKey = process.env.RESEND_API_KEY;
    const fromEmail = process.env.EMAIL_FROM || 'Alyra Lock Security <onboarding@resend.dev>';

    if (resendApiKey) {
        try {
            const response = await fetch('https://api.resend.com/emails', {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${resendApiKey}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    from: fromEmail,
                    to: [params.to],
                    subject: params.subject,
                    text: params.text,
                    html: params.html,
                }),
            });

            if (!response.ok) {
                const body = await response.text().catch(() => '');
                console.error('[EmailService] Resend error:', response.status, body);
                return { sent: false, error: 'Failed to send verification email. Please try again later.' };
            }

            return { sent: true };
        } catch (err) {
            console.error('[EmailService] Network error sending email:', err);
            return { sent: false, error: 'Email service temporarily unreachable.' };
        }
    }

    // No email provider configured
    if (!isProduction()) {
        console.log('\n============================================================');
        console.log(`[EmailService DEV FALLBACK] To: ${params.to}`);
        console.log(`Subject: ${params.subject}`);
        if (params.devLogValue) {
            console.log(`Code/Hint: ${params.devLogValue}`);
        } else {
            console.log(params.text);
        }
        console.log('============================================================\n');
        return { sent: true, devFallback: true };
    }

    return {
        sent: false,
        error: 'Email verification service is not configured on the server yet. Set RESEND_API_KEY and EMAIL_FROM to enable Email OTP.',
    };
}

export async function sendResetOtpEmail(to: string, otp: string): Promise<EmailSendResult> {
    const subject = 'Alyra Lock — Your Vault Reset Verification Code';
    const text = [
        'You requested to reset your Alyra Lock vault.',
        '',
        `Your 6-digit verification code is: ${otp}`,
        '',
        'This code expires in 10 minutes.',
        'WARNING: Resetting your vault without your Emergency Recovery Kit will permanently wipe old encrypted passwords.',
        '',
        'If you did not request this, you can safely ignore this email.',
    ].join('\n');

    const html = `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 480px; margin: 0 auto; padding: 24px; color: #192837;">
            <h2 style="margin-bottom: 8px;">Alyra Lock Verification Code</h2>
            <p style="font-size: 14px; color: #475569;">Use this 6-digit code to verify your email and reset your vault:</p>
            <div style="background: #F2F2EE; border: 1px solid #d4d4d0; border-radius: 12px; padding: 18px; text-align: center; font-size: 32px; font-weight: 700; letter-spacing: 8px; margin: 20px 0;">
                ${otp}
            </div>
            <p style="font-size: 12px; color: #64748b;">This code expires in <strong>10 minutes</strong>.</p>
            <p style="font-size: 12px; color: #b91c1c; background: #fee2e2; padding: 10px 12px; border-radius: 8px;">
                Warning: Resetting your vault without your Emergency Recovery Kit permanently deletes old encrypted vault items.
            </p>
            <p style="font-size: 12px; color: #94a3b8; margin-top: 20px;">If you did not request this, ignore this email — your vault remains locked and safe.</p>
        </div>
    `;

    return sendEmail({ to, subject, text, html, devLogValue: otp });
}

export async function sendPasswordHintEmail(to: string, hint: string): Promise<EmailSendResult> {
    const safeHint = hint.replace(/[<>]/g, '');
    const subject = 'Alyra Lock — Your Master Password Hint';
    const text = [
        'Someone requested your Alyra Lock Master Password hint.',
        '',
        `Your hint: ${safeHint}`,
        '',
        'If this was not you, no action is needed — your vault remains protected.',
    ].join('\n');

    const html = `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 480px; margin: 0 auto; padding: 24px; color: #192837;">
            <h2 style="margin-bottom: 8px;">Your Master Password Hint</h2>
            <p style="font-size: 14px; color: #475569;">Here is the hint you saved when setting up Alyra Lock:</p>
            <div style="background: #F2F2EE; border: 1px solid #d4d4d0; border-radius: 12px; padding: 16px; font-size: 15px; font-weight: 600; margin: 16px 0;">
                ${safeHint}
            </div>
            <p style="font-size: 12px; color: #94a3b8;">Remember: Alyra Lock never stores your actual Master Password.</p>
        </div>
    `;

    return sendEmail({ to, subject, text, html, devLogValue: safeHint });
}
