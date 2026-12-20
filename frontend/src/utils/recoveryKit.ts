/**
 * Alyra Lock Emergency Recovery Kit Utility
 *
 * Generates full 128-bit entropy Recovery Keys formatted cleanly as:
 * ALYRA-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX
 * (32 hex chars / 16 random bytes, zero discarded entropy)
 */

const KEY_PREFIX = 'ALYRA';

/**
 * Generates a cryptographically strong 128-bit recovery key.
 */
export function generateRecoveryKey(): string {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    const hex = Array.from(bytes)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('')
        .toUpperCase();

    const groups = hex.match(/.{1,4}/g) || [];
    return `${KEY_PREFIX}-${groups.join('-')}`;
}

/**
 * Normalizes user input (ignores spaces, lowercase, and optional dashes)
 * so copy/paste or typing differences don't cause false failures.
 */
export function normalizeRecoveryKey(input: string): string {
    const cleaned = input.trim().toUpperCase().replace(/\s+/g, '');
    // Preserve legacy keys (e.g. ALYRA-XXXX-XXXX-XXXX-XXXX) without breaking format
    if (/^ALYRA(-[0-9A-F]{4}){4}$/.test(cleaned)) {
        return cleaned;
    }

    const stripped = cleaned.replace(/-/g, '');
    const body = stripped.startsWith(KEY_PREFIX) ? stripped.slice(KEY_PREFIX.length) : stripped;

    if (/^[0-9A-F]{32}$/.test(body)) {
        const groups = body.match(/.{1,4}/g) || [];
        return `${KEY_PREFIX}-${groups.join('-')}`;
    }

    // Fallback for legacy 16-hex recovery keys typed without dashes
    if (/^[0-9A-F]{16}$/.test(body)) {
        const groups = body.match(/.{1,4}/g) || [];
        return `${KEY_PREFIX}-${groups.join('-')}`;
    }

    return cleaned;
}

/**
 * Checks if a key matches the expected modern 128-bit or legacy 64-bit format.
 */
export function isValidRecoveryKeyFormat(input: string): boolean {
    const normalized = normalizeRecoveryKey(input);
    return /^ALYRA(-[0-9A-F]{4}){8}$/.test(normalized) || /^ALYRA(-[0-9A-F]{4}){4}$/.test(normalized);
}

/**
 * Downloads a human-readable Emergency Recovery Kit (.txt file).
 */
export function downloadRecoveryKit(params: { email: string; recoveryKey: string; createdAt?: Date }) {
    const dateStr = (params.createdAt || new Date()).toLocaleString();
    const safeEmail = params.email.replace(/[^a-zA-Z0-9._-]/g, '_');

    const content = [
        '============================================================',
        '              ALYRA LOCK — EMERGENCY RECOVERY KIT',
        '============================================================',
        '',
        `Account Email : ${params.email}`,
        `Generated On  : ${dateStr}`,
        '',
        'RECOVERY KEY:',
        params.recoveryKey,
        '',
        '------------------------------------------------------------',
        'HOW TO USE THIS FILE IF YOU FORGET YOUR MASTER PASSWORD:',
        '1. Open Alyra Lock -> Click "Forgot Master Password?"',
        '2. Choose "Restore with Recovery Kit".',
        '3. Upload this .txt file (or copy-paste the Recovery Key above).',
        '4. Set your new Master Password — ALL saved passwords stay safe!',
        '',
        'IMPORTANT SECURITY NOTICE:',
        '- Alyra Lock is Zero-Knowledge and CANNOT see or reset your',
        '  Master Password for you.',
        '- Store this file somewhere safe and private (e.g. printed copy,',
        '  encrypted USB drive, or trusted cloud vault).',
        '- Anyone with this Recovery Key AND your email can reset your',
        '  Master Password. Never share it with anyone.',
        '============================================================',
        '',
    ].join('\n');

    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `AlyraLock-Recovery-Kit-${safeEmail}.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
}

/**
 * Parses an uploaded Alyra Lock Recovery Kit (.txt) file.
 */
export async function parseRecoveryKitFile(file: File): Promise<{ email?: string; recoveryKey: string }> {
    const text = await file.text();

    const emailMatch = text.match(/Account Email\s*:\s*([^\r\n]+)/i);
    const keyMatch = text.match(/ALYRA(?:-[0-9A-Fa-f]{4}){4,8}/i);

    if (!keyMatch) {
        throw new Error('Could not find a valid Alyra Lock Recovery Key in this file.');
    }

    return {
        email: emailMatch ? emailMatch[1].trim() : undefined,
        recoveryKey: normalizeRecoveryKey(keyMatch[0]),
    };
}
