import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  FileText,
  QrCode,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Upload,
  XCircle,
} from 'lucide-react';
import { db } from '../lib/firebase';
import {
  callAdminListPaymentsAndLogs,
  callAdminRefundBankQrPayment,
  callAdminVerifyBankQrPayment,
  callInitiateRefund,
  callSaveUpiPaymentConfig,
  formatPaymentStatusLabel,
  getPaymentStatusTone,
} from '../lib/paymentClient';
import { syncOrderPatchToRtdb } from '../lib/rtdbSync';
import type {
  PaymentAuditLogEntry,
  PaymentStatus,
  PaymentTransactionSummary,
  PublicUpiPaymentConfig,
  UserProfile,
} from '../types/talbhi';

interface AdminPaymentsPanelProps {
  usersById: Record<string, UserProfile>;
}

type PaymentQueueFilter =
  | 'all'
  | 'under_review'
  | 'pending'
  | 'verified'
  | 'rejected'
  | 'refunds';

export const AdminPaymentsPanel: React.FC<AdminPaymentsPanelProps> = ({ usersById }) => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [config, setConfig] = useState<PublicUpiPaymentConfig>({
    configId: 'upiBank',
    enabled: false,
    beneficiaryName: '',
    upiId: '',
    bankName: '',
    accountNumberMasked: '',
    ifscCode: '',
    customQrImageUrl: '',
    instructions:
      'Scan the UPI QR code or transfer to the verified UPI ID with the exact payable amount, then submit your 12-digit UTR reference.',
    verificationMode: 'manual_admin_reconciliation',
  });
  const [accountNumberInput, setAccountNumberInput] = useState('');
  const [savingConfig, setSavingConfig] = useState(false);
  const [previewQrDataUrl, setPreviewQrDataUrl] = useState('');

  const [payments, setPayments] = useState<PaymentTransactionSummary[]>([]);
  const [auditLogs, setAuditLogs] = useState<PaymentAuditLogEntry[]>([]);
  const [queueFilter, setQueueFilter] = useState<PaymentQueueFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [selectedPaymentId, setSelectedPaymentId] = useState<string | null>(null);
  const [bankAmountInput, setBankAmountInput] = useState('');
  const [reconciliationNotes, setReconciliationNotes] = useState('');
  const [rejectionReason, setRejectionReason] = useState('');
  const [reconcilingBusy, setReconcilingBusy] = useState(false);

  const loadOverview = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await callAdminListPaymentsAndLogs();
      setConfig(data.config);
      setPayments(data.payments);
      setAuditLogs(data.auditLogs);
      if (!selectedPaymentId && data.payments.length > 0) {
        const firstPending =
          data.payments.find((p) => p.status === 'UNDER_REVIEW') || data.payments[0];
        setSelectedPaymentId(firstPending.paymentId);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to load Bank Account QR configuration and payment records.'
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadOverview();
  }, []);

  useEffect(() => {
    const upi = config.upiId.trim();
    const name = config.beneficiaryName.trim() || 'TALBHI Merchant';
    if (!upi || !upi.includes('@')) {
      setPreviewQrDataUrl('');
      return;
    }
    const uri = `upi://pay?${new URLSearchParams({
      pa: upi,
      pn: name,
      cu: 'INR',
      tn: 'TALBHI Verified Payment',
    }).toString()}`;
    let cancelled = false;
    QRCode.toDataURL(uri, { width: 180, margin: 1 })
      .then((url) => {
        if (!cancelled) setPreviewQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setPreviewQrDataUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [config.upiId, config.beneficiaryName]);

  const selectedPayment = useMemo(
    () => payments.find((p) => p.paymentId === selectedPaymentId) || null,
    [payments, selectedPaymentId]
  );

  useEffect(() => {
    if (!selectedPayment) return;
    setBankAmountInput(selectedPayment.amountRupees.toFixed(2));
    setReconciliationNotes(selectedPayment.reconciliationNotes || '');
    setRejectionReason(selectedPayment.rejectedReason || '');
  }, [selectedPayment?.paymentId]);

  const stats = useMemo(() => {
    const total = payments.length;
    const pendingVerification = payments.filter(
      (p) => p.status === 'UNDER_REVIEW' || p.status === 'PENDING' || p.status === 'CREATED'
    ).length;
    const verified = payments.filter(
      (p) => p.status === 'VERIFIED' || p.status === 'PAID'
    ).length;
    const rejected = payments.filter(
      (p) => p.status === 'REJECTED' || p.status === 'FAILED'
    ).length;
    return { total, pendingVerification, verified, rejected };
  }, [payments]);

  const filteredPayments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return payments.filter((p) => {
      if (queueFilter === 'under_review' && p.status !== 'UNDER_REVIEW') return false;
      if (queueFilter === 'pending' && p.status !== 'PENDING' && p.status !== 'CREATED') {
        return false;
      }
      if (queueFilter === 'verified' && p.status !== 'VERIFIED' && p.status !== 'PAID') {
        return false;
      }
      if (queueFilter === 'rejected' && p.status !== 'REJECTED' && p.status !== 'FAILED') {
        return false;
      }
      if (
        queueFilter === 'refunds' &&
        p.status !== 'REFUND_PENDING' &&
        p.status !== 'REFUNDED'
      ) {
        return false;
      }
      if (!q) return true;
      return (
        p.orderId.toLowerCase().includes(q) ||
        p.paymentId.toLowerCase().includes(q) ||
        (p.transactionReference || '').toLowerCase().includes(q) ||
        (p.customerUid || '').toLowerCase().includes(q)
      );
    });
  }, [payments, queueFilter, searchQuery]);

  const handleQrFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setError('Upload a PNG, JPEG, or WebP QR code image.');
      return;
    }
    if (file.size > 400 * 1024) {
      setError('QR image must be under 400 KB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (result) {
        setConfig((prev) => ({ ...prev, customQrImageUrl: result }));
        setError(null);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingConfig(true);
    setError(null);
    setStatusMsg(null);
    try {
      const saved = await callSaveUpiPaymentConfig({
        enabled: config.enabled,
        beneficiaryName: config.beneficiaryName,
        upiId: config.upiId,
        bankName: config.bankName,
        accountNumber: accountNumberInput || undefined,
        accountNumberMasked: config.accountNumberMasked,
        ifscCode: config.ifscCode,
        customQrImageUrl: config.customQrImageUrl,
        instructions: config.instructions,
        verificationMode: 'manual_admin_reconciliation',
      });
      setConfig(saved);
      setAccountNumberInput('');
      setStatusMsg('Bank Account / UPI QR configuration saved securely.');
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save UPI payment config.');
    } finally {
      setSavingConfig(false);
    }
  };

  const syncFirestoreAndRtdbStatus = async (
    orderId: string,
    paymentId: string,
    paymentStatus: PaymentStatus
  ) => {
    try {
      await updateDoc(doc(db, 'orders', orderId), {
        paymentStatus,
        paymentId,
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Non-fatal if Firestore doc isn't present or Rules require admin claim
    }
    syncOrderPatchToRtdb(orderId, {
      paymentStatus,
      paymentId,
    });
  };

  const handleReconcileDecision = async (decision: 'approve' | 'reject') => {
    if (!selectedPayment) return;
    setReconcilingBusy(true);
    setError(null);
    setStatusMsg(null);
    try {
      const updated = await callAdminVerifyBankQrPayment({
        paymentId: selectedPayment.paymentId,
        decision,
        verifiedAmountRupees:
          decision === 'approve' && bankAmountInput.trim()
            ? Number(bankAmountInput)
            : undefined,
        reconciliationNotes: reconciliationNotes.trim() || undefined,
        rejectionReason: decision === 'reject' ? rejectionReason.trim() : undefined,
      });

      await syncFirestoreAndRtdbStatus(
        updated.orderId,
        updated.paymentId,
        updated.status
      );

      setStatusMsg(
        decision === 'approve'
          ? `Payment ${updated.paymentId} verified against bank record.`
          : `Payment ${updated.paymentId} rejected (${rejectionReason.trim()}).`
      );
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reconcile payment.');
    } finally {
      setReconcilingBusy(false);
    }
  };

  const handleRefundAction = async (action: 'initiate' | 'complete') => {
    if (!selectedPayment) return;
    setReconcilingBusy(true);
    setError(null);
    setStatusMsg(null);
    try {
      if (selectedPayment.paymentMethod === 'upi_qr') {
        const updated = await callAdminRefundBankQrPayment({
          paymentId: selectedPayment.paymentId,
          action,
          reason: reconciliationNotes.trim() || 'Admin bank refund',
        });
        await syncFirestoreAndRtdbStatus(updated.orderId, updated.paymentId, updated.status);
        setStatusMsg(`Refund updated to ${updated.status} for ${updated.paymentId}.`);
      } else {
        const updated = await callInitiateRefund({
          paymentId: selectedPayment.paymentId,
          orderId: selectedPayment.orderId,
          reason: reconciliationNotes.trim() || 'Admin Razorpay refund',
        });
        setStatusMsg(`Razorpay refund ${updated.status} initiated for ${updated.paymentId}.`);
      }
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to process refund.');
    } finally {
      setReconcilingBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Status Feedback */}
      {error && (
        <div
          role="alert"
          className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300 flex items-start gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}
      {statusMsg && (
        <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 text-xs text-emerald-800 dark:text-emerald-300 flex items-start gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{statusMsg}</span>
        </div>
      )}

      {/* Top Payment Summary Metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {[
          { label: 'Total Submitted', value: stats.total, tone: 'text-stone-900 dark:text-stone-100' },
          {
            label: 'Pending Verification',
            value: stats.pendingVerification,
            tone: 'text-amber-700 dark:text-amber-400',
          },
          { label: 'Verified Payments', value: stats.verified, tone: 'text-emerald-700 dark:text-emerald-400' },
          { label: 'Rejected / Failed', value: stats.rejected, tone: 'text-red-700 dark:text-red-400' },
        ].map((card) => (
          <div
            key={card.label}
            className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl p-4"
          >
            <p className="text-xs text-stone-500 dark:text-stone-400">{card.label}</p>
            <p className={`text-2xl font-mono font-bold mt-1 tabular-nums ${card.tone}`}>
              {card.value}
            </p>
          </div>
        ))}
      </div>

      {/* Section 1: Administrator Bank Account / UPI QR Configuration */}
      <form
        onSubmit={(e) => void handleSaveConfig(e)}
        className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl p-5 sm:p-6 space-y-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-stone-900 dark:text-stone-100 flex items-center gap-2">
              <QrCode className="w-4 h-4 text-amber-700 dark:text-amber-400" />
              <span>Bank Account &amp; UPI QR Configuration</span>
            </h2>
            <p className="text-xs text-stone-600 dark:text-stone-400 mt-0.5">
              Customers scan QR codes generated strictly from this saved configuration. Account numbers are masked before display; banking passwords are never stored.
            </p>
          </div>

          <label className="inline-flex items-center gap-2 text-xs font-semibold text-stone-800 dark:text-stone-200 cursor-pointer">
            <input
              type="checkbox"
              checked={config.enabled}
              onChange={(e) => setConfig((prev) => ({ ...prev, enabled: e.target.checked }))}
              className="w-4 h-4 accent-amber-700 rounded"
            />
            <span>Enable Bank UPI QR Checkout</span>
          </label>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-8 grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
            <div className="space-y-1">
              <label className="font-semibold text-stone-700 dark:text-stone-300">
                Beneficiary / Account Holder Name *
              </label>
              <input
                type="text"
                required={config.enabled}
                maxLength={100}
                value={config.beneficiaryName}
                onChange={(e) =>
                  setConfig((prev) => ({ ...prev, beneficiaryName: e.target.value }))
                }
                placeholder="e.g. TALBHI Enterprises"
                className="w-full min-h-[40px] px-3 rounded-xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 text-stone-900 dark:text-stone-100"
              />
            </div>

            <div className="space-y-1">
              <label className="font-semibold text-stone-700 dark:text-stone-300">
                Merchant UPI ID (VPA) *
              </label>
              <input
                type="text"
                required={config.enabled}
                maxLength={100}
                value={config.upiId}
                onChange={(e) => setConfig((prev) => ({ ...prev, upiId: e.target.value }))}
                placeholder="e.g. talbhi.merchant@hdfcbank"
                className="w-full min-h-[40px] px-3 rounded-xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 font-mono text-stone-900 dark:text-stone-100"
              />
            </div>

            <div className="space-y-1">
              <label className="font-semibold text-stone-700 dark:text-stone-300">
                Bank Name *
              </label>
              <input
                type="text"
                required={config.enabled}
                maxLength={100}
                value={config.bankName}
                onChange={(e) => setConfig((prev) => ({ ...prev, bankName: e.target.value }))}
                placeholder="e.g. HDFC Bank"
                className="w-full min-h-[40px] px-3 rounded-xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 text-stone-900 dark:text-stone-100"
              />
            </div>

            <div className="space-y-1">
              <label className="font-semibold text-stone-700 dark:text-stone-300">
                IFSC Code (Optional)
              </label>
              <input
                type="text"
                maxLength={11}
                value={config.ifscCode}
                onChange={(e) =>
                  setConfig((prev) => ({ ...prev, ifscCode: e.target.value.toUpperCase() }))
                }
                placeholder="e.g. HDFC0001234"
                className="w-full min-h-[40px] px-3 rounded-xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 font-mono text-stone-900 dark:text-stone-100"
              />
            </div>

            <div className="space-y-1">
              <label className="font-semibold text-stone-700 dark:text-stone-300">
                Bank Account Number (Masked on Save{config.accountNumberMasked ? `: ${config.accountNumberMasked}` : ''})
              </label>
              <input
                type="text"
                maxLength={24}
                value={accountNumberInput}
                onChange={(e) => setAccountNumberInput(e.target.value)}
                placeholder={
                  config.accountNumberMasked
                    ? `Current masked: ${config.accountNumberMasked}`
                    : 'Optional — stored only as XXXX1234'
                }
                className="w-full min-h-[40px] px-3 rounded-xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 font-mono text-stone-900 dark:text-stone-100"
              />
            </div>

            <div className="space-y-1">
              <label className="font-semibold text-stone-700 dark:text-stone-300">
                Custom QR Standee Image (Optional URL or Upload)
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={config.customQrImageUrl}
                  onChange={(e) =>
                    setConfig((prev) => ({ ...prev, customQrImageUrl: e.target.value }))
                  }
                  placeholder="https://... or upload PNG/JPG"
                  className="flex-1 min-h-[40px] px-3 rounded-xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 text-stone-900 dark:text-stone-100"
                />
                <label className="min-h-[40px] px-3 rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 inline-flex items-center gap-1 cursor-pointer hover:bg-stone-100 dark:hover:bg-stone-800 shrink-0 font-semibold text-stone-700 dark:text-stone-300">
                  <Upload className="w-3.5 h-3.5" />
                  <span>Upload</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handleQrFileUpload}
                    className="hidden"
                  />
                </label>
              </div>
            </div>

            <div className="sm:col-span-2 space-y-1">
              <label className="font-semibold text-stone-700 dark:text-stone-300">
                Customer Payment Instructions
              </label>
              <textarea
                rows={2}
                maxLength={1000}
                value={config.instructions}
                onChange={(e) =>
                  setConfig((prev) => ({ ...prev, instructions: e.target.value }))
                }
                className="w-full p-3 rounded-xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 text-stone-900 dark:text-stone-100"
              />
            </div>
          </div>

          {/* Live QR Preview */}
          <div className="lg:col-span-4 p-4 rounded-2xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-800 text-center space-y-2.5">
            <p className="text-xs font-semibold text-stone-700 dark:text-stone-300">
              Live Scannable UPI QR Preview
            </p>
            <div className="w-40 h-40 mx-auto rounded-xl bg-white border border-stone-200 flex items-center justify-center p-2">
              {previewQrDataUrl || config.customQrImageUrl ? (
                <img
                  src={previewQrDataUrl || config.customQrImageUrl}
                  alt="UPI QR preview"
                  className="w-full h-full object-contain"
                />
              ) : (
                <span className="text-[11px] text-stone-400">Enter UPI ID to preview QR</span>
              )}
            </div>
            <p className="text-[11px] text-stone-500 dark:text-stone-400">
              Mode: <strong>Manual Admin Reconciliation</strong> (no external bank auto-API claimed).
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-stone-200 dark:border-stone-800">
          <span className="text-[11px] text-stone-500 dark:text-stone-400">
            {config.updatedByEmail
              ? `Last saved by ${config.updatedByEmail} (${new Date(config.updatedAt || Date.now()).toLocaleString()})`
              : 'Configuration stored in Firebase Realtime Database (paymentConfig/upiBank).'}
          </span>
          <button
            type="submit"
            disabled={savingConfig}
            className="min-h-[42px] px-5 py-2 rounded-xl bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white text-xs font-semibold disabled:opacity-50"
          >
            {savingConfig ? 'Saving Config...' : 'Save UPI Bank Config'}
          </button>
        </div>
      </form>

      {/* Section 2: Payment Verification Queue & Reconciliation Workbench */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className="xl:col-span-7 bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl overflow-hidden">
          <div className="p-4 border-b border-stone-200 dark:border-stone-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-stone-900 dark:text-stone-100">
                Submitted Payments &amp; Reconciliation Queue
              </h2>
              <button
                type="button"
                disabled={loading}
                onClick={() => void loadOverview()}
                className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg border border-stone-200 dark:border-stone-700 text-xs font-semibold text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search UTR, Order ID, Payment ID, or UID..."
                  className="w-full min-h-[38px] pl-8 pr-3 rounded-xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 text-xs text-stone-900 dark:text-stone-100"
                />
              </div>

              <select
                aria-label="Filter payments"
                value={queueFilter}
                onChange={(e) => setQueueFilter(e.target.value as PaymentQueueFilter)}
                className="min-h-[38px] px-3 rounded-xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 text-xs text-stone-900 dark:text-stone-100"
              >
                <option value="all">All Statuses</option>
                <option value="under_review">Under Review (UTR Submitted)</option>
                <option value="pending">Pending / Created</option>
                <option value="verified">Verified / Paid</option>
                <option value="rejected">Rejected / Failed</option>
                <option value="refunds">Refunds</option>
              </select>
            </div>
          </div>

          <div className="divide-y divide-stone-200 dark:divide-stone-800 max-h-[540px] overflow-y-auto">
            {filteredPayments.length === 0 ? (
              <div className="p-8 text-center text-xs text-stone-500 dark:text-stone-400">
                No payment records match the selected filter.
              </div>
            ) : (
              filteredPayments.map((tx) => {
                const customer = tx.customerUid ? usersById[tx.customerUid] : undefined;
                const active = tx.paymentId === selectedPayment?.paymentId;
                return (
                  <button
                    key={tx.paymentId}
                    type="button"
                    onClick={() => setSelectedPaymentId(tx.paymentId)}
                    className={`w-full text-left p-4 transition-colors space-y-1.5 ${
                      active
                        ? 'bg-amber-50/70 dark:bg-amber-950/25'
                        : 'hover:bg-stone-50 dark:hover:bg-stone-900/60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2 text-xs">
                        <span className="font-mono font-semibold text-stone-900 dark:text-stone-100">
                          {tx.orderId}
                        </span>
                        <span className="text-[11px] font-mono text-stone-500 dark:text-stone-400">
                          {tx.paymentId}
                        </span>
                      </div>
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold border ${getPaymentStatusTone(
                          tx.status
                        )}`}
                      >
                        {formatPaymentStatusLabel(tx.status)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-stone-700 dark:text-stone-300 truncate">
                        {customer?.name || tx.customerUid || 'Customer'}
                        {tx.transactionReference ? ` · UTR: ${tx.transactionReference}` : ''}
                      </span>
                      <span className="font-mono font-bold text-stone-900 dark:text-stone-100 tabular-nums shrink-0">
                        ₹{tx.amountRupees.toFixed(2)}
                      </span>
                    </div>

                    <p className="text-[11px] text-stone-500 dark:text-stone-400">
                      Method: {tx.paymentMethod || 'upi_instant'} · Created{' '}
                      {new Date(tx.createdAt).toLocaleString()}
                      {tx.verifiedAt ? ` · Verified ${new Date(tx.verifiedAt).toLocaleString()}` : ''}
                    </p>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Reconciliation Inspector */}
        <div className="xl:col-span-5 bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl p-5 space-y-4">
          <h3 className="text-base font-semibold text-stone-900 dark:text-stone-100 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-amber-700 dark:text-amber-400" />
            <span>Independent Bank Reconciliation</span>
          </h3>

          {!selectedPayment ? (
            <p className="text-xs text-stone-500 dark:text-stone-400 py-8 text-center">
              Select any payment record on the left to inspect UTR details and reconcile against your bank statement.
            </p>
          ) : (
            <div className="space-y-4 text-xs">
              <dl className="p-3.5 rounded-xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-800 space-y-2">
                <div className="flex justify-between gap-2">
                  <dt className="text-stone-500 dark:text-stone-400">Status</dt>
                  <dd>
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border ${getPaymentStatusTone(
                        selectedPayment.status
                      )}`}
                    >
                      {formatPaymentStatusLabel(selectedPayment.status)}
                    </span>
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-stone-500 dark:text-stone-400">Order / Payment ID</dt>
                  <dd className="font-mono text-stone-900 dark:text-stone-100 text-right">
                    {selectedPayment.orderId} · {selectedPayment.paymentId}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-stone-500 dark:text-stone-400">Customer UID</dt>
                  <dd className="font-mono text-stone-800 dark:text-stone-200 truncate">
                    {selectedPayment.customerUid || '—'}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-stone-500 dark:text-stone-400">Expected Amount</dt>
                  <dd className="font-mono font-bold text-stone-900 dark:text-stone-100">
                    ₹{selectedPayment.amountRupees.toFixed(2)} INR
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-stone-500 dark:text-stone-400">Submitted UTR / Ref</dt>
                  <dd className="font-mono font-semibold text-amber-800 dark:text-amber-300">
                    {selectedPayment.transactionReference ||
                      selectedPayment.razorpayPaymentId ||
                      'Not submitted yet'}
                  </dd>
                </div>
                {selectedPayment.beneficiary && (
                  <div className="flex justify-between gap-2">
                    <dt className="text-stone-500 dark:text-stone-400">Beneficiary VPA</dt>
                    <dd className="font-mono text-stone-800 dark:text-stone-200">
                      {selectedPayment.beneficiary.upiId}
                    </dd>
                  </div>
                )}
                {selectedPayment.supportingNote && (
                  <div className="pt-1.5 border-t border-stone-200 dark:border-stone-800">
                    <dt className="text-stone-500 dark:text-stone-400">
                      Customer Supporting Note (Non-Proof)
                    </dt>
                    <dd className="text-stone-800 dark:text-stone-200 mt-0.5">
                      {selectedPayment.supportingNote}
                    </dd>
                  </div>
                )}
                {selectedPayment.verifiedBy && (
                  <div className="flex justify-between gap-2">
                    <dt className="text-stone-500 dark:text-stone-400">Reviewed By</dt>
                    <dd className="text-stone-800 dark:text-stone-200">
                      {selectedPayment.verifiedBy}
                    </dd>
                  </div>
                )}
              </dl>

              {selectedPayment.status === 'VERIFIED' || selectedPayment.status === 'PAID' ? (
                <div className="space-y-3">
                  <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-900/60 text-emerald-800 dark:text-emerald-300 flex items-start gap-2">
                    <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>
                      This transaction is permanently verified and locked against modification. Only audited refund transitions are permitted.
                    </span>
                  </div>
                  <div className="space-y-1.5">
                    <label className="font-semibold text-stone-700 dark:text-stone-300">
                      Refund / Reconciliation Note
                    </label>
                    <input
                      type="text"
                      value={reconciliationNotes}
                      onChange={(e) => setReconciliationNotes(e.target.value)}
                      placeholder="Optional refund reason or bank ref"
                      className="w-full min-h-[38px] px-3 rounded-xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={reconcilingBusy}
                    onClick={() => void handleRefundAction('initiate')}
                    className="w-full min-h-[40px] px-4 py-2 rounded-xl border border-red-300 dark:border-red-800 text-red-700 dark:text-red-300 font-semibold hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-50"
                  >
                    Initiate Refund
                  </button>
                </div>
              ) : selectedPayment.status === 'REFUND_PENDING' ? (
                <button
                  type="button"
                  disabled={reconcilingBusy || selectedPayment.paymentMethod !== 'upi_qr'}
                  onClick={() => void handleRefundAction('complete')}
                  className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-950 font-semibold disabled:opacity-50"
                >
                  Mark Bank Refund Completed
                </button>
              ) : selectedPayment.status === 'REJECTED' || selectedPayment.status === 'REFUNDED' ? (
                <div className="p-3 rounded-xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-800 text-stone-600 dark:text-stone-300">
                  Terminal payment status: <strong>{selectedPayment.status}</strong>.
                  {selectedPayment.rejectedReason ? ` Reason: ${selectedPayment.rejectedReason}` : ''}
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="space-y-1">
                    <label className="font-semibold text-stone-700 dark:text-stone-300">
                      Bank Statement Confirmed Amount (₹)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      value={bankAmountInput}
                      onChange={(e) => setBankAmountInput(e.target.value)}
                      className="w-full min-h-[40px] px-3 rounded-xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 font-mono"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="font-semibold text-stone-700 dark:text-stone-300">
                      Internal Reconciliation Notes
                    </label>
                    <textarea
                      rows={2}
                      maxLength={500}
                      value={reconciliationNotes}
                      onChange={(e) => setReconciliationNotes(e.target.value)}
                      placeholder="e.g. Matched HDFC statement credit UTR 432198765432"
                      className="w-full p-2.5 rounded-xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="font-semibold text-stone-700 dark:text-stone-300">
                      Rejection Reason (Required only if rejecting)
                    </label>
                    <input
                      type="text"
                      maxLength={300}
                      value={rejectionReason}
                      onChange={(e) => setRejectionReason(e.target.value)}
                      placeholder="e.g. UTR not found in bank statement / amount mismatch"
                      className="w-full min-h-[38px] px-3 rounded-xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 pt-1">
                    <button
                      type="button"
                      disabled={reconcilingBusy || !selectedPayment.transactionReference}
                      onClick={() => void handleReconcileDecision('approve')}
                      className="min-h-[42px] px-3 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-semibold disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Approve (VERIFIED)</span>
                    </button>
                    <button
                      type="button"
                      disabled={reconcilingBusy || rejectionReason.trim().length < 3}
                      onClick={() => void handleReconcileDecision('reject')}
                      className="min-h-[42px] px-3 py-2 rounded-xl border border-red-300 dark:border-red-800 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40 font-semibold disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
                    >
                      <XCircle className="w-4 h-4" />
                      <span>Reject</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Section 3: Payment Audit Trail */}
      <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl overflow-hidden">
        <div className="p-4 border-b border-stone-200 dark:border-stone-800 flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-stone-900 dark:text-stone-100 flex items-center gap-2">
            <FileText className="w-4 h-4 text-stone-500" />
            <span>Immutable Payment Audit Log ({auditLogs.length})</span>
          </h3>
          <span className="text-[11px] text-stone-500 dark:text-stone-400">
            Written exclusively by backend verification handlers
          </span>
        </div>
        <div className="divide-y divide-stone-200 dark:divide-stone-800 max-h-72 overflow-y-auto text-xs">
          {auditLogs.length === 0 ? (
            <div className="p-6 text-center text-stone-500 dark:text-stone-400">
              No payment audit entries logged yet.
            </div>
          ) : (
            auditLogs.map((log) => (
              <div key={log.id} className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span
                      className={`font-mono text-[10px] font-bold px-1.5 py-0.5 rounded ${
                        log.outcome === 'SUCCESS'
                          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                          : 'bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300'
                      }`}
                    >
                      {log.outcome}
                    </span>
                    <span className="font-mono font-semibold text-stone-800 dark:text-stone-200">
                      {log.event}
                    </span>
                  </div>
                  <p className="text-stone-600 dark:text-stone-300 mt-0.5 break-words">
                    {log.detail}
                  </p>
                </div>
                <div className="text-[11px] text-stone-500 dark:text-stone-400 shrink-0 text-right tabular-nums">
                  <Clock className="w-3 h-3 inline mr-1" />
                  {new Date(log.createdAt).toLocaleString()}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
