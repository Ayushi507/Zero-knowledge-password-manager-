'use client';

import React, { useState } from 'react';
import { Copy, Check, Download, Printer, ShieldCheck, AlertTriangle } from 'lucide-react';
import { downloadRecoveryKit } from '@/utils/recoveryKit';

interface RecoveryKitModalProps {
    isOpen: boolean;
    email: string;
    recoveryKey: string;
    title?: string;
    description?: string;
    ctaLabel?: string;
    onComplete: () => void;
    onClose?: () => void;
}

export const RecoveryKitModal: React.FC<RecoveryKitModalProps> = ({
    isOpen,
    email,
    recoveryKey,
    title = 'Save Your Emergency Recovery Kit',
    description = 'Because Alyra Lock is Zero-Knowledge, we never see or store your Master Password. Download this kit and keep it somewhere safe — it is the only way to restore your saved passwords if you forget your Master Password.',
    ctaLabel = 'Continue to Vault',
    onComplete,
    onClose,
}) => {
    const [copied, setCopied] = useState(false);
    const [downloaded, setDownloaded] = useState(false);
    const [confirmed, setConfirmed] = useState(false);
    const [lastFourInput, setLastFourInput] = useState('');

    if (!isOpen || !recoveryKey) return null;

    const cleanKey = recoveryKey.replace(/-/g, '').toUpperCase();
    const expectedLastFour = cleanKey.slice(-4);
    const lastFourMatches = lastFourInput.trim().toUpperCase() === expectedLastFour;
    const canProceed = confirmed && (downloaded || copied || lastFourMatches);

    const handleCopy = async () => {
        try {
            await navigator.clipboard.writeText(recoveryKey);
            setCopied(true);
            setTimeout(() => setCopied(false), 2500);
        } catch {
            // Fallback silently; user can still select-all
        }
    };

    const handleDownload = () => {
        downloadRecoveryKit({ email, recoveryKey });
        setDownloaded(true);
    };

    const handlePrint = () => {
        const printWindow = window.open('', '_blank', 'width=680,height=520');
        if (!printWindow) return;
        printWindow.document.write(`
            <html>
                <head><title>Alyra Lock — Emergency Recovery Kit</title></head>
                <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; padding: 40px; color: #192837;">
                    <h1 style="margin-bottom: 4px;">Alyra Lock — Emergency Recovery Kit</h1>
                    <p style="color: #64748b; margin-top: 0;">Account: <strong>${email.replace(/[<>]/g, '')}</strong></p>
                    <div style="margin: 24px 0; padding: 20px; border: 2px dashed #7342E2; border-radius: 12px; font-family: monospace; font-size: 16px; font-weight: 700; word-break: break-all; background: #f8f7ff;">
                        ${recoveryKey}
                    </div>
                    <p style="font-size: 13px; line-height: 1.6;">
                        Store this page in a secure physical location. To recover your vault if you forget your Master Password,
                        go to <strong>Forgot Master Password? &rarr; Restore with Recovery Kit</strong> and enter or upload this key.
                    </p>
                </body>
            </html>
        `);
        printWindow.document.close();
        printWindow.focus();
        printWindow.print();
    };

    return (
        <div className="fixed inset-0 z-[120] bg-[#192837]/65 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white border border-[#192837]/10 max-w-lg w-full rounded-[24px] p-7 space-y-5 shadow-2xl max-h-[92vh] overflow-y-auto">
                <div className="text-center space-y-2">
                    <div className="w-12 h-12 rounded-2xl bg-[#7342E2]/10 text-[#7342E2] mx-auto flex items-center justify-center">
                        <ShieldCheck size={24} />
                    </div>
                    <h2 className="font-heading text-2xl font-bold text-[#192837] tracking-tight">{title}</h2>
                    <p className="text-xs text-[#192837]/70 leading-relaxed font-body">{description}</p>
                </div>

                {/* Recovery Key Display */}
                <div className="space-y-2">
                    <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-widest text-[#192837]/60 font-semibold">
                        <span>Your Emergency Recovery Key</span>
                        <span className="text-[#7342E2]">128-bit</span>
                    </div>
                    <div className="bg-[#F2F2EE] border border-[#192837]/15 p-4 rounded-xl text-center font-mono text-xs sm:text-sm tracking-wider text-[#192837] font-bold select-all break-all leading-relaxed">
                        {recoveryKey}
                    </div>
                </div>

                {/* Primary Actions: Download (Recommended) + Copy + Print */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <button
                        type="button"
                        onClick={handleDownload}
                        className="sm:col-span-2 h-11 font-semibold text-xs gap-2 bg-[#7342E2] hover:bg-[#6836D1] text-white rounded-full shadow-md flex items-center justify-center transition-all active:scale-95"
                    >
                        {downloaded ? <Check size={15} /> : <Download size={15} />}
                        {downloaded ? 'Recovery Kit Downloaded' : 'Download .txt Kit (Recommended)'}
                    </button>
                    <div className="grid grid-cols-2 gap-2">
                        <button
                            type="button"
                            onClick={handleCopy}
                            className="h-11 font-mono text-[11px] font-semibold bg-[#F2F2EE] hover:bg-[#E6E6E0] text-[#192837] border border-[#192837]/10 rounded-full flex items-center justify-center gap-1 transition-all"
                            title="Copy Recovery Key"
                        >
                            {copied ? <Check size={14} className="text-emerald-600" /> : <Copy size={14} />}
                            {copied ? 'Copied' : 'Copy'}
                        </button>
                        <button
                            type="button"
                            onClick={handlePrint}
                            className="h-11 font-mono text-[11px] font-semibold bg-[#F2F2EE] hover:bg-[#E6E6E0] text-[#192837] border border-[#192837]/10 rounded-full flex items-center justify-center gap-1 transition-all"
                            title="Print Recovery Kit"
                        >
                            <Printer size={14} />
                            Print
                        </button>
                    </div>
                </div>

                {/* Helpful Notice */}
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl flex items-start gap-2.5">
                    <AlertTriangle size={15} className="text-amber-700 shrink-0 mt-0.5" />
                    <p className="text-[11px] text-amber-900 leading-relaxed">
                        Later, if you forget your Master Password, just <strong>upload the downloaded .txt file</strong> on the Forgot Password page — you don&rsquo;t need to memorize it!
                    </p>
                </div>

                {/* Quick Verification + Confirmation */}
                <div className="space-y-3 pt-1">
                    {!downloaded && !copied && (
                        <div>
                            <label className="block text-[11px] font-mono text-[#192837]/70 mb-1">
                                Type the last 4 characters to verify (or download/copy above):
                            </label>
                            <input
                                type="text"
                                maxLength={4}
                                value={lastFourInput}
                                onChange={(e) => setLastFourInput(e.target.value)}
                                placeholder={expectedLastFour.replace(/./g, 'X')}
                                className="w-full h-9 px-3 rounded-xl border border-[#192837]/15 bg-white font-mono text-xs tracking-widest uppercase text-[#192837] outline-none focus:border-[#7342E2]"
                            />
                        </div>
                    )}

                    <label className="flex items-start gap-2.5 cursor-pointer select-none">
                        <input
                            type="checkbox"
                            checked={confirmed}
                            onChange={(e) => setConfirmed(e.target.checked)}
                            className="mt-0.5 accent-[#7342E2] w-4 h-4 rounded"
                        />
                        <span className="text-xs text-[#192837]/80 leading-snug">
                            I have saved my Emergency Recovery Kit somewhere safe and understand that Alyra Lock cannot recover my passwords without it.
                        </span>
                    </label>
                </div>

                <div className="flex gap-2">
                    {onClose && (
                        <button
                            type="button"
                            onClick={onClose}
                            className="h-11 px-5 text-xs font-semibold bg-[#F2F2EE] hover:bg-[#E6E6E0] text-[#192837] rounded-full transition-all"
                        >
                            Close
                        </button>
                    )}
                    <button
                        type="button"
                        disabled={!canProceed}
                        onClick={onComplete}
                        className="flex-1 h-11 font-semibold text-sm bg-[#192837] hover:bg-[#192837]/90 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-full shadow-md transition-all"
                    >
                        {ctaLabel}
                    </button>
                </div>
            </div>
        </div>
    );
};
