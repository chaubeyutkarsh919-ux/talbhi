import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Building2, Check, Copy, ExternalLink, QrCode, ShieldCheck } from 'lucide-react';
import { formatPaymentStatusLabel, getPaymentStatusTone } from '../lib/paymentClient';
import type { PaymentStatus, UpiBeneficiarySnapshot } from '../types/talbhi';

interface UpiQrCodeCardProps {
  orderId: string;
  paymentId: string;
  amountRupees: number;
  status: PaymentStatus;
  upiIntentUri: string;
  beneficiary: UpiBeneficiarySnapshot;
}

export const UpiQrCodeCard: React.FC<UpiQrCodeCardProps> = ({
  orderId,
  paymentId,
  amountRupees,
  status,
  upiIntentUri,
  beneficiary,
}) => {
  const [generatedQrDataUrl, setGeneratedQrDataUrl] = useState<string>('');
  const [showCustomStandee, setShowCustomStandee] = useState(false);
  const [copiedField, setCopiedField] = useState<'upi' | 'amount' | 'order' | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!upiIntentUri) return;
    QRCode.toDataURL(upiIntentUri, {
      width: 260,
      margin: 2,
      color: {
        dark: '#141413',
        light: '#FFFFFF',
      },
      errorCorrectionLevel: 'M',
    })
      .then((url) => {
        if (!cancelled) setGeneratedQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setGeneratedQrDataUrl('');
      });

    return () => {
      cancelled = true;
    };
  }, [upiIntentUri]);

  const copyText = async (text: string, field: 'upi' | 'amount' | 'order') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 1800);
    } catch {
      // Clipboard blocked in some embedded contexts
    }
  };

  const hasCustomQr = Boolean(beneficiary.customQrImageUrl);
  const displayedQrSrc =
    showCustomStandee && hasCustomQr
      ? beneficiary.customQrImageUrl!
      : generatedQrDataUrl || beneficiary.customQrImageUrl || '';

  return (
    <div className="bg-white dark:bg-[#1A1918] rounded-2xl border border-stone-200 dark:border-stone-800 p-4 sm:p-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-stone-200 dark:border-stone-800">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-800 dark:text-amber-400">
            Verified Merchant Bank Account / UPI QR
          </p>
          <h2 className="font-display text-xl sm:text-2xl font-bold text-stone-900 dark:text-stone-100 mt-0.5">
            Pay ₹{amountRupees.toFixed(2)} via UPI
          </h2>
          <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">
            Order Ref: <span className="font-mono font-semibold text-stone-800 dark:text-stone-200">{orderId}</span> · Tx: <span className="font-mono">{paymentId}</span>
          </p>
        </div>

        <span
          className={`inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-semibold border ${getPaymentStatusTone(
            status
          )}`}
        >
          {formatPaymentStatusLabel(status)}
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-12 gap-5 items-center">
        {/* Scannable QR Display */}
        <div className="sm:col-span-5 flex flex-col items-center space-y-2.5">
          <div className="p-3 rounded-2xl bg-white border border-stone-200 shadow-xs w-52 h-52 flex items-center justify-center">
            {displayedQrSrc ? (
              <img
                src={displayedQrSrc}
                alt={`UPI payment QR code for ${beneficiary.beneficiaryName} (${orderId})`}
                className="w-full h-full object-contain rounded-lg"
              />
            ) : (
              <div className="text-center space-y-1.5 text-stone-400">
                <QrCode className="w-10 h-10 mx-auto" />
                <p className="text-xs">Generating QR...</p>
              </div>
            )}
          </div>

          {hasCustomQr && generatedQrDataUrl && (
            <button
              type="button"
              onClick={() => setShowCustomStandee((prev) => !prev)}
              className="text-[11px] font-medium text-amber-800 dark:text-amber-400 hover:underline"
            >
              {showCustomStandee
                ? 'Show Order-Locked Dynamic QR (Auto Amount)'
                : 'Show Bank Standee QR Image'}
            </button>
          )}

          {upiIntentUri && (
            <a
              href={upiIntentUri}
              className="sm:hidden inline-flex items-center justify-center gap-1.5 w-full max-w-[208px] min-h-[40px] px-3 py-2 rounded-xl bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-950 text-xs font-semibold"
            >
              <span>Open in UPI App</span>
              <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
            </a>
          )}
        </div>

        {/* Beneficiary & Bank Details */}
        <div className="sm:col-span-7 space-y-3 text-xs sm:text-sm">
          <div className="p-3.5 rounded-xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-800 space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-[11px] text-stone-500 dark:text-stone-400">Beneficiary Name</p>
                <p className="font-semibold text-stone-900 dark:text-stone-100">
                  {beneficiary.beneficiaryName}
                </p>
              </div>
              <ShieldCheck className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-1" />
            </div>

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-stone-200 dark:border-stone-800">
              <div className="min-w-0">
                <p className="text-[11px] text-stone-500 dark:text-stone-400">UPI ID</p>
                <p className="font-mono font-semibold text-stone-900 dark:text-stone-100 truncate">
                  {beneficiary.upiId}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void copyText(beneficiary.upiId, 'upi')}
                className="min-h-[36px] px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#141413] text-xs font-medium text-stone-800 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 inline-flex items-center gap-1 shrink-0"
              >
                {copiedField === 'upi' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy UPI ID</span>
                  </>
                )}
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-2 border-t border-stone-200 dark:border-stone-800">
              <div>
                <p className="text-[11px] text-stone-500 dark:text-stone-400 flex items-center gap-1">
                  <Building2 className="w-3 h-3" aria-hidden="true" />
                  <span>Bank</span>
                </p>
                <p className="font-medium text-stone-800 dark:text-stone-200 truncate">
                  {beneficiary.bankName}
                </p>
              </div>
              {beneficiary.accountNumberMasked && (
                <div>
                  <p className="text-[11px] text-stone-500 dark:text-stone-400">Account Ref</p>
                  <p className="font-mono text-stone-800 dark:text-stone-200 truncate">
                    {beneficiary.accountNumberMasked}
                    {beneficiary.ifscCode ? ` · ${beneficiary.ifscCode}` : ''}
                  </p>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-stone-200 dark:border-stone-800">
              <div>
                <p className="text-[11px] text-stone-500 dark:text-stone-400">Exact Payable Amount</p>
                <p className="font-mono font-bold text-base text-stone-900 dark:text-stone-100 tabular-nums">
                  ₹{amountRupees.toFixed(2)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void copyText(amountRupees.toFixed(2), 'amount')}
                className="min-h-[34px] px-2.5 py-1 rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#141413] text-xs font-medium text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 inline-flex items-center gap-1 shrink-0"
              >
                {copiedField === 'amount' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy Amount</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {beneficiary.instructions && (
            <p className="text-xs text-stone-600 dark:text-stone-400 leading-relaxed bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-900/50 rounded-xl p-3">
              {beneficiary.instructions}
            </p>
          )}
        </div>
      </div>
    </div>
  );
};
